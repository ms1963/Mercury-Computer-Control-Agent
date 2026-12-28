import type { IOSController } from '../os/IOSController.ts';
import { DisplayManager } from '../os/display/DisplayManager.ts';
import type { ActionValidator } from '../safety/ActionValidator.ts';
import { EmergencyKillSwitch } from '../safety/EmergencyKillSwitch.ts';
import type { AuditLogger } from '../safety/AuditLogger.ts';
import { GoalSafetyGate } from '../safety/guardrails/GoalSafetyGate.ts';
import type { ScreenshotRedactor } from '../safety/vault/ScreenshotRedactor.ts';
import { prepareScreenshotForModel } from '../perception/image/ScreenshotScaler.ts';
import { isPng } from '../perception/image/PngCodec.ts';
import { CostTracker, costSettingsFromEnv, formatUsage, pricesConfigured, type CostSettings } from '../planner/UsageMeter.ts';
import type { ActionPrimitive } from '../types/action.ts';
import type { ScreenCapture } from '../types/perception.ts';
import type { TaskContext, TaskEvent, TaskResult } from '../types/task.ts';
import { ReadOnlyOSController } from './ReadOnlyOSController.ts';
import { ScreenChangeDetector } from './ScreenChangeDetector.ts';
import { layoutFrame, monitorBoundsFor, ringRects, targetToScreen, type OverlayFrame, type Rect } from './GuidanceGeometry.ts';
import type { GuidanceDecision, GuidanceHistoryEntry, IGuidancePlanner } from './GuidancePlanner.ts';
import { createGuidanceOverlay, type IGuidanceOverlay } from './overlay/GuidanceOverlay.ts';

/** Manual controls while a step is shown: next (re-plan now), repeat (show the step again), quit. */
export type GuidanceCommand = 'next' | 'repeat' | 'quit';

export interface GuidanceLoopOptions {
  planner?: IGuidancePlanner | null;
  /** Default: the native overlay for this platform. */
  overlayFactory?: () => IGuidanceOverlay;
  /** Monitor layout for label placement. undefined = detect; null = treat the captured screen as one monitor. */
  displays?: DisplayManager | null;
  screenshotRedactor?: ScreenshotRedactor | null;
  costSettings?: CostSettings;
  maxModelEdge?: number;
  /** Screen polling interval while waiting for the user (ms). Default 700. Polling is local: no model calls. */
  pollMs?: number;
  /** How long one step may stay undone before guidance ends (ms). Default 300000 (5 min). */
  stepTimeoutMs?: number;
  /** Longest wait for the screen to settle after a change (ms). Default 2500. */
  settleMaxMs?: number;
  changeDetector?: ScreenChangeDetector;
}

export interface GuideRunOptions {
  stepTimeoutMs?: number;
}

/**
 * On-screen guidance: MCCA looks at the screen, highlights the next control and tells the user what to do;
 * the USER acts. The loop only ever sees a ReadOnlyOSController, so no input can be sent even by mistake.
 *
 *   goal gate -> [hide overlay -> capture -> (redact) -> model -> safety check of the proposed step
 *                 -> show highlight -> wait locally for a meaningful screen change / next / repeat / quit] * N
 *
 * Model calls happen only after the screen changed or the user asked for the next step, never while idle.
 */
export class GuidanceLoop {
  private readonly os: ReadOnlyOSController;
  private readonly validator: ActionValidator;
  private readonly killSwitch: EmergencyKillSwitch;
  private readonly audit: AuditLogger;
  private readonly options: GuidanceLoopOptions;
  private readonly goalGate = new GoalSafetyGate();
  private readonly detector: ScreenChangeDetector;
  private commands: GuidanceCommand[] = [];
  private wake: (() => void) | null = null;
  private active = false;

  constructor(os: IOSController, validator: ActionValidator, killSwitch: EmergencyKillSwitch, audit: AuditLogger, options: GuidanceLoopOptions = {}) {
    this.os = new ReadOnlyOSController(os);
    this.validator = validator;
    this.killSwitch = killSwitch;
    this.audit = audit;
    this.options = options;
    this.detector = options.changeDetector ?? new ScreenChangeDetector();
  }

  /** The controller guidance works with (read-only). */
  public getController(): IOSController {
    return this.os;
  }

  public setPlanner(planner: IGuidancePlanner | null | undefined): void {
    this.options.planner = planner;
  }

  public getPlanner(): IGuidancePlanner | null | undefined {
    return this.options.planner;
  }

  public isActive(): boolean {
    return this.active;
  }

  /** Sends a manual control to the running session. Returns false when no guidance is running. */
  public command(cmd: GuidanceCommand): boolean {
    if (!this.active) return false;
    this.commands.push(cmd);
    this.wake?.();
    return true;
  }

  public async guide(context: TaskContext, onEvent?: (event: TaskEvent) => void, run: GuideRunOptions = {}): Promise<TaskResult> {
    if (this.active) throw new Error('A guidance session is already running.');
    this.active = true;
    this.commands = [];
    let overlay: IGuidanceOverlay | null = null;
    const onKill = () => overlay?.kill();
    this.killSwitch.on('kill', onKill);
    try {
      return await this.run(context, onEvent, run, (o) => { overlay = o; });
    } finally {
      this.killSwitch.removeListener('kill', onKill);
      if (overlay) {
        try { await (overlay as IGuidanceOverlay).close(); } catch { (overlay as IGuidanceOverlay).kill(); }
      }
      this.killSwitch.disarm();
      this.active = false;
      this.commands = [];
    }
  }

  private async run(
    context: TaskContext,
    onEvent: ((event: TaskEvent) => void) | undefined,
    run: GuideRunOptions,
    registerOverlay: (o: IGuidanceOverlay) => void
  ): Promise<TaskResult> {
    let eventsCount = 0;
    let shownSteps = 0;
    let costSettings: CostSettings = {};
    let costSettingsError: string | null = null;
    try {
      costSettings = this.options.costSettings ?? costSettingsFromEnv();
    } catch (err: any) {
      costSettingsError = err.message;
    }
    const costs = new CostTracker(costSettings);
    const emit = (event: Omit<TaskEvent, 'taskId' | 'timestamp'>) => {
      eventsCount++;
      onEvent?.({ taskId: context.taskId, timestamp: Date.now(), ...event });
    };
    const finish = (success: boolean, message: string, iterations: number, extra: Partial<TaskResult> = {}): TaskResult => {
      const totals = costs.get();
      const usage = totals.calls > 0 ? totals : undefined;
      emit({ eventType: success ? 'COMPLETED' : 'FAILED', description: message, isTerminal: true, error: success ? undefined : message, usage });
      this.audit.log(success ? 'GUIDE_COMPLETED' : 'GUIDE_FAILED', { taskId: context.taskId, message, iterations, steps: shownSteps, usage });
      return {
        success,
        taskId: context.taskId,
        message,
        iterations,
        auditSignature: this.audit.getLedger().slice(-1)[0]?.signature,
        eventsCount,
        simulated: false,
        usage,
        guidanceSteps: shownSteps,
        ...extra,
      };
    };
    const stopped = (iterations: number): TaskResult => {
      const reason = this.killSwitch.getKillReason();
      return finish(false, `Guidance stopped by emergency kill switch.${reason ? ` ${reason}` : ''}`, iterations, { aborted: true });
    };

    this.killSwitch.arm();
    this.killSwitch.assertAlive();
    emit({ eventType: 'STARTED', description: `Guidance started: ${context.goal} (you perform every step; MCCA only shows them)` });
    this.audit.log('GUIDE_STARTED', { taskId: context.taskId, goal: context.goal });

    if (this.os.isSimulated()) return finish(false, 'On-screen guidance needs a real desktop; the simulated desktop has no screen to draw on.', 0);
    const hk = await this.killSwitch.hotkeyReady();
    if (hk.combo) {
      emit({ eventType: 'MILESTONE', description: EmergencyKillSwitch.describeHotkey(hk) });
      this.audit.log('STOP_HOTKEY', { taskId: context.taskId, ...hk });
    }
    if (costSettingsError) return finish(false, costSettingsError, 0);

    const gate = this.goalGate.assess(context.goal);
    if (gate.verdict === 'block') return finish(false, `Blocked by safety policy: ${gate.reason}`, 0, { blocked: true });
    if (gate.verdict === 'needs_approval') {
      emit({ eventType: 'HUMAN_APPROVAL_REQUIRED', description: `Goal requires approval: ${gate.reason}` });
      const approved = await this.validator.getGuardrailsEngine().requestApproval({ reason: `Guidance for "${context.goal}": ${gate.reason}` });
      if (!approved) return finish(false, `Goal not approved by operator: ${gate.reason}`, 0, { blocked: true });
    }

    const planner = this.options.planner;
    if (!planner) {
      return finish(false, 'No AI provider configured. Run "mcca start" (guided setup in the browser) or "mcca setup" (or set MCCA_LLM_PROVIDER / MCCA_LLM_API_KEY) so a vision model can find the controls.', 0);
    }
    planner.reset?.(context.goal);
    planner.drainUsage?.();
    if (costs.maxCostUsd !== undefined && planner.drainUsage && !planner.reportsCost && !pricesConfigured(costSettings)) {
      return finish(false, `MCCA_MAX_COST_USD is set, but the cost of ${planner.name} calls cannot be determined. Set MCCA_PRICE_INPUT_PER_MTOK / MCCA_PRICE_OUTPUT_PER_MTOK or remove the limit.`, 0, { costLimited: true });
    }
    const account = (iteration: number): string | null => {
      for (const reason of planner.drainRetries?.() ?? []) {
        this.audit.log('MODEL_REPLY_RETRY', { taskId: context.taskId, iteration, reason: reason.slice(0, 300) });
        emit({ eventType: 'MILESTONE', description: `Step ${iteration}: the model reply could not be used (${reason.slice(0, 160)}); asked the model once more.` });
      }
      const records = planner.drainUsage?.() ?? [];
      if (records.length === 0) return null;
      for (const raw of records) {
        const u = costs.add(raw);
        this.audit.log('MODEL_USAGE', { taskId: context.taskId, iteration, inputTokens: u?.inputTokens ?? null, outputTokens: u?.outputTokens ?? null, costUsd: u?.costUsd ?? null, costSource: u ? u.costSource : 'no usage data' });
      }
      const usage = costs.get();
      emit({ eventType: 'USAGE', description: `Step ${iteration}: ${formatUsage(usage)}`, usage });
      return costs.limitReason();
    };

    const redactor = this.options.screenshotRedactor ?? null;
    if (redactor) {
      try {
        await redactor.assertReady();
      } catch (err: any) {
        return finish(false, err.message, 0);
      }
      emit({ eventType: 'MILESTONE', description: `Screenshot redaction on: ${redactor.types.join(', ')} are masked before images are sent to the model.` });
    }

    // The overlay: fails loudly with install instructions, never falls back to "no overlay".
    let overlay: IGuidanceOverlay;
    try {
      overlay = (this.options.overlayFactory ?? (() => createGuidanceOverlay(this.os.getPlatform())))();
      registerOverlay(overlay);
      await overlay.start();
    } catch (err: any) {
      return finish(false, `On-screen overlay unavailable: ${err.message}`, 0);
    }
    if (this.killSwitch.isEmergencyStopped()) return stopped(0);

    let displays: DisplayManager | null = null;
    if (this.options.displays !== undefined) displays = this.options.displays;
    else {
      try { displays = await DisplayManager.detect(); } catch { displays = null; }
    }

    const stepTimeoutMs = run.stepTimeoutMs ?? this.options.stepTimeoutMs ?? 300000;
    const history: GuidanceHistoryEntry[] = [];
    let consecutiveBlocked = 0;
    const pii = this.validator.getGuardrailsEngine().getPIIScanner();

    for (let iteration = 1; iteration <= context.maxIterations; iteration++) {
      if (this.killSwitch.isEmergencyStopped()) return stopped(iteration - 1);

      // 1. Observe without the overlay, so it never reaches the model.
      let observed: Awaited<ReturnType<IOSController['captureActiveWindow']>>;
      try {
        await overlay.hide();
        observed = await this.os.captureActiveWindow();
      } catch (err: any) {
        if (this.killSwitch.isEmergencyStopped()) return stopped(iteration - 1);
        return finish(false, `Could not capture the screen: ${err.message}`, iteration - 1);
      }
      const { capture, window } = observed;
      emit({ eventType: 'SCREEN_CAPTURED', description: `Step ${iteration}: "${window.title}"`, activeWindow: window });
      if (!isPng(capture.buffer)) return finish(false, 'Guidance needs real PNG screenshots from the controller.', iteration - 1);

      let modelCapture = capture;
      if (redactor) {
        try {
          const red = await this.untilKilled(redactor.redact(capture.buffer));
          modelCapture = { ...capture, buffer: red.buffer };
          if (red.masked > 0) {
            this.audit.log('SCREENSHOT_REDACTED', { taskId: context.taskId, iteration, masked: red.masked, types: red.types });
            emit({ eventType: 'MILESTONE', description: `Step ${iteration}: masked ${red.masked} sensitive text region(s) (${red.types.join(', ')}) before sending the screenshot.` });
          }
        } catch (err: any) {
          if (this.killSwitch.isEmergencyStopped()) return stopped(iteration);
          return finish(false, `Screenshot redaction failed, nothing was sent to the model: ${err.message}`, iteration);
        }
      }
      const prepared = prepareScreenshotForModel(modelCapture, this.options.maxModelEdge ?? 1366);

      // 2. Plan the user's next step.
      let decision: GuidanceDecision;
      try {
        decision = await this.untilKilled(planner.decide({
          goal: context.goal,
          step: iteration,
          maxSteps: context.maxIterations,
          screenshot: prepared.buffer,
          mimeType: prepared.mimeType,
          width: prepared.width,
          height: prepared.height,
          window,
          history: [...history],
          platform: this.os.getPlatform(),
        }));
      } catch (err: any) {
        account(iteration);
        if (this.killSwitch.isEmergencyStopped()) return stopped(iteration);
        return finish(false, `Planner error (${planner.name}): ${err.message}`, iteration);
      }
      const limit = account(iteration);
      if (decision.kind === 'done') return finish(true, pii.redact(decision.summary).redactedText, iteration);
      if (decision.kind === 'fail') return finish(false, pii.redact(decision.reason).redactedText, iteration);
      if (limit) return finish(false, limit, iteration, { costLimited: true });

      // 3. Map to screen coordinates and run the proposed step through the same guardrails as agent mode.
      const box = targetToScreen(decision.target, prepared, { width: capture.width, height: capture.height });
      const verdict = await this.validator.getGuardrailsEngine().evaluateAction(GuidanceLoop.proposedAction(decision, box), {
        windowTitle: window.title,
        targetElementLabel: decision.target.label,
      });
      if (!verdict.allowed) {
        consecutiveBlocked++;
        this.audit.log('GUIDE_STEP_BLOCKED', { taskId: context.taskId, iteration, label: decision.target.label ?? null, reason: verdict.reason });
        emit({ eventType: 'MILESTONE', description: `Step not shown: ${verdict.reason}` });
        history.push({ step: iteration, instruction: pii.redact(decision.instruction).redactedText, target: decision.target.label, outcome: 'blocked', detail: verdict.reason });
        if (consecutiveBlocked >= 3) return finish(false, 'Guidance ended: the model kept proposing steps blocked by the safety policy.', iteration, { blocked: true });
        continue;
      }
      consecutiveBlocked = 0;

      // 4. Instruction text: secrets never reach the screen.
      const red = pii.redact(decision.instruction);
      if (red.findingsCount > 0) this.audit.log('GUIDE_INSTRUCTION_REDACTED', { taskId: context.taskId, iteration, findings: red.findings.map((f) => f.type) });
      const instruction = red.redactedText;
      const frame = layoutFrame(box, monitorBoundsFor(box, capture, displays), instruction, iteration);

      // 5. Show the highlight and wait for the user.
      let mask: Rect[];
      let baseline: ScreenCapture;
      let deadline: number;
      const present = async (): Promise<void> => {
        const shown = await overlay.show(frame);
        shownSteps = Math.max(shownSteps, iteration);
        mask = [...ringRects(frame.box), shown.label.w > 0 ? shown.label : { x: frame.label.x, y: frame.label.y, w: frame.label.w, h: 120 }];
        emit({
          eventType: 'GUIDANCE_STEP',
          description: `Step ${iteration}: ${instruction}`,
          guidance: { step: iteration, instruction, label: decision.target.label, box: frame.box, screen: { width: capture.width, height: capture.height }, clickThrough: shown.clickThrough },
        });
        this.audit.log('GUIDE_STEP_SHOWN', { taskId: context.taskId, iteration, instruction, label: decision.target.label ?? null, box: frame.box });
        baseline = await this.os.captureScreen();
        deadline = Date.now() + stepTimeoutMs;
      };
      let outcome: 'changed' | 'next' | 'quit' | 'timeout' | 'killed';
      try {
        await present();
        for (;;) {
          const r = await this.waitForUser(() => baseline, () => mask!, () => deadline);
          if (r !== 'repeat') { outcome = r; break; }
          await present();
        }
      } catch (err: any) {
        if (this.killSwitch.isEmergencyStopped()) return stopped(iteration);
        return finish(false, `Guidance failed while showing step ${iteration}: ${err.message}`, iteration);
      }
      if (outcome === 'killed') return stopped(iteration);
      if (outcome === 'quit') {
        this.audit.log('GUIDE_QUIT', { taskId: context.taskId, iteration });
        return finish(false, 'Guidance ended by the user.', iteration, { userQuit: true });
      }
      if (outcome === 'timeout') {
        return finish(false, `No screen change for ${Math.round(stepTimeoutMs / 1000)} s after step ${iteration}; guidance ended (no further model calls were made while waiting).`, iteration, { timedOut: true });
      }
      history.push({ step: iteration, instruction, target: decision.target.label, outcome: outcome === 'changed' ? 'screen_changed' : 'manual_next' });
      emit({ eventType: 'MILESTONE', description: outcome === 'changed' ? `Step ${iteration}: screen changed, checking the result` : `Step ${iteration}: next step requested` });
      if (outcome === 'changed') await this.settle(mask!);
    }
    return finish(false, `Reached the step limit (${context.maxIterations}) before the goal was confirmed as reached.`, context.maxIterations);
  }

  /** The action the user is asked to perform, for the guardrails (evaluated, never executed). */
  public static proposedAction(decision: Extract<GuidanceDecision, { kind: 'step' }>, box: Rect): ActionPrimitive {
    const x = Math.round(box.x + box.w / 2), y = Math.round(box.y + box.h / 2);
    switch (decision.gesture) {
      case 'type':
        return { type: 'key_type_text', text: decision.text ?? decision.instruction };
      case 'key':
        return { type: 'key_press', key: decision.text ?? 'enter' };
      case 'double_click':
        return { type: 'mouse_click', button: 'left', count: 2, x, y };
      case 'right_click':
        return { type: 'mouse_click', button: 'right', count: 1, x, y };
      case 'scroll':
        return { type: 'mouse_scroll', deltaY: 3, x, y };
      default:
        return { type: 'mouse_click', button: 'left', count: 1, x, y };
    }
  }

  /** Polls the screen locally (no model calls) until it changes outside the overlay, a command arrives, or time runs out. */
  private async waitForUser(
    baseline: () => ScreenCapture,
    mask: () => Rect[],
    deadline: () => number
  ): Promise<'changed' | 'next' | 'repeat' | 'quit' | 'timeout' | 'killed'> {
    const pollMs = this.options.pollMs ?? 700;
    for (;;) {
      if (this.killSwitch.isEmergencyStopped()) return 'killed';
      const cmd = this.commands.shift();
      if (cmd) return cmd;
      if (Date.now() >= deadline()) return 'timeout';
      await this.pause(pollMs);
      if (this.killSwitch.isEmergencyStopped()) return 'killed';
      if (this.commands.length) continue;
      const current = await this.os.captureScreen();
      if (this.detector.compare(baseline(), current, mask()).changed) return 'changed';
    }
  }

  /** Waits until two consecutive frames match (the UI finished reacting), at most settleMaxMs. */
  private async settle(mask: Rect[]): Promise<void> {
    const end = Date.now() + (this.options.settleMaxMs ?? 2500);
    try {
      let prev = await this.os.captureScreen();
      while (Date.now() < end && !this.killSwitch.isEmergencyStopped()) {
        await this.pause(Math.min(300, this.options.pollMs ?? 700));
        const cur = await this.os.captureScreen();
        if (!this.detector.compare(prev, cur, mask).changed) return;
        prev = cur;
      }
    } catch {
      // The next capture reports real problems.
    }
  }

  /** Sleeps, but wakes up early for a manual command or an emergency stop. */
  private async pause(ms: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const onKill = () => this.wake?.();
    this.killSwitch.once('kill', onKill);
    try {
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        timer = setTimeout(resolve, ms);
      });
    } finally {
      if (timer) clearTimeout(timer);
      this.wake = null;
      this.killSwitch.removeListener('kill', onKill);
    }
  }

  private async untilKilled<T>(work: Promise<T>): Promise<T> {
    work.catch(() => {});
    if (this.killSwitch.isEmergencyStopped()) throw new Error('Emergency stop');
    let onKill: () => void = () => {};
    const killed = new Promise<never>((_, reject) => {
      onKill = () => reject(new Error('Emergency stop'));
      this.killSwitch.once('kill', onKill);
    });
    try {
      return await Promise.race([work, killed]);
    } finally {
      this.killSwitch.removeListener('kill', onKill);
    }
  }
}

export type { OverlayFrame };
