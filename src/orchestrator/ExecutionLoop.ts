import type { IOSController } from '../os/IOSController.ts';
import type { VisualGrounder } from '../perception/VisualGrounder.ts';
import type { ScreenCapturer } from '../perception/ScreenCapturer.ts';
import type { ActionValidator } from '../safety/ActionValidator.ts';
import { EmergencyKillSwitch } from '../safety/EmergencyKillSwitch.ts';
import type { AuditLogger } from '../safety/AuditLogger.ts';
import { GoalSafetyGate } from '../safety/guardrails/GoalSafetyGate.ts';
import { ReinforcementLearningEngine } from '../learning/ReinforcementLearningEngine.ts';
import { ScriptedDemoPlanner } from '../planner/ScriptedDemoPlanner.ts';
import type { ActionOutcome, IActionPlanner, PlannerDecision, PlannerHistoryEntry } from '../planner/IActionPlanner.ts';
import type { TaskContext, TaskEvent, TaskResult } from '../types/task.ts';
import type { ActionPrimitive } from '../types/action.ts';
import type { ScreenCapture } from '../types/perception.ts';
import { describeAction } from '../types/describeAction.ts';
import { UISettleDetector } from '../perception/motion/UISettleDetector.ts';
import { isSimulatedController } from '../os/IOSController.ts';
import { prepareScreenshotForModel, type PreparedScreenshot } from '../perception/image/ScreenshotScaler.ts';
import { isPng } from '../perception/image/PngCodec.ts';
import type { ScreenshotRedactor } from '../safety/vault/ScreenshotRedactor.ts';

export interface ExecutionLoopOptions {
  /** Model-driven planner. Without one, only the simulated desktop demo can run. */
  planner?: IActionPlanner;
  /** Fixed pause after each step (ms). Default: 0 simulated; on a real desktop, wait until the screen stops changing (max 1.5 s). */
  settleMs?: number;
  /** Longest screenshot edge sent to the model (pixels). Default 1366. */
  maxModelEdge?: number;
  /** Masks sensitive text in screenshots before they reach the model (MCCA_REDACT_SCREENSHOTS). */
  screenshotRedactor?: ScreenshotRedactor | null;
}

/**
 * The agent loop:
 *   goal safety gate -> [observe screen -> planner picks next action(s) -> guardrails -> execute] * N
 * A task only reports success when the planner explicitly declares the goal done.
 */
export class ExecutionLoop {
  private os: IOSController;
  private grounder: VisualGrounder;
  private capturer: ScreenCapturer;
  private validator: ActionValidator;
  private killSwitch: EmergencyKillSwitch;
  private audit: AuditLogger;
  private rlEngine: ReinforcementLearningEngine;
  private options: ExecutionLoopOptions;
  private goalGate = new GoalSafetyGate();

  constructor(
    os: IOSController,
    grounder: VisualGrounder,
    capturer: ScreenCapturer,
    validator: ActionValidator,
    killSwitch: EmergencyKillSwitch,
    audit: AuditLogger,
    rlEngine?: ReinforcementLearningEngine,
    options: ExecutionLoopOptions = {}
  ) {
    this.os = os;
    this.grounder = grounder;
    this.capturer = capturer;
    this.validator = validator;
    this.killSwitch = killSwitch;
    this.audit = audit;
    this.rlEngine = rlEngine || new ReinforcementLearningEngine();
    this.options = options;
  }

  public getRLEngine(): ReinforcementLearningEngine {
    return this.rlEngine;
  }

  public setPlanner(planner: IActionPlanner | undefined): void {
    this.options.planner = planner;
  }

  public getPlanner(): IActionPlanner | undefined {
    return this.options.planner;
  }

  public isSimulated(): boolean {
    return isSimulatedController(this.os);
  }

  private resolvePlanner(): IActionPlanner | null {
    if (this.options.planner) return this.options.planner;
    if (this.isSimulated()) return new ScriptedDemoPlanner(this.grounder);
    return null;
  }

  public async executeTask(context: TaskContext, onEvent?: (event: TaskEvent) => void): Promise<TaskResult> {
    try {
      return await this.runTask(context, onEvent);
    } finally {
      this.killSwitch.disarm();
    }
  }

  private async runTask(context: TaskContext, onEvent?: (event: TaskEvent) => void): Promise<TaskResult> {
    let eventsCount = 0;
    const simulated = this.isSimulated();
    const emit = (event: Omit<TaskEvent, 'taskId' | 'timestamp'>) => {
      eventsCount++;
      onEvent?.({ taskId: context.taskId, timestamp: Date.now(), ...event });
    };
    const finish = (success: boolean, message: string, iterations: number, extra: Partial<TaskResult> = {}): TaskResult => {
      emit({ eventType: success ? 'COMPLETED' : 'FAILED', description: message, isTerminal: true, error: success ? undefined : message });
      this.audit.log(success ? 'TASK_COMPLETED' : 'TASK_FAILED', { taskId: context.taskId, message, iterations });
      return {
        success,
        taskId: context.taskId,
        message,
        iterations,
        auditSignature: this.audit.getLedger().slice(-1)[0]?.signature,
        eventsCount,
        simulated,
        ...extra,
      };
    };

    const stopped = (iterations: number): TaskResult => {
      const reason = this.killSwitch.getKillReason();
      return finish(false, `Stopped by emergency kill switch.${reason ? ` ${reason}` : ''}`, iterations, { aborted: true });
    };

    // arm() first: it removes a stale stop file from an earlier session, which assertAlive() would trip over.
    this.killSwitch.arm();
    this.killSwitch.assertAlive();
    emit({ eventType: 'STARTED', description: `Task started: ${context.goal}${simulated ? ' [SIMULATED DESKTOP]' : ''}` });
    this.audit.log('TASK_STARTED', { taskId: context.taskId, goal: context.goal, simulated });
    if (!simulated) {
      const hk = await this.killSwitch.hotkeyReady();
      if (hk.combo) {
        emit({ eventType: 'MILESTONE', description: EmergencyKillSwitch.describeHotkey(hk) });
        this.audit.log('STOP_HOTKEY', { taskId: context.taskId, ...hk });
      }
    }

    // 1. Goal-level safety gate (before anything is planned or executed)
    const gate = this.goalGate.assess(context.goal);
    if (gate.verdict === 'block') {
      return finish(false, `Blocked by safety policy: ${gate.reason}`, 0, { blocked: true });
    }
    if (gate.verdict === 'needs_approval') {
      emit({ eventType: 'HUMAN_APPROVAL_REQUIRED', description: `Goal requires approval: ${gate.reason}` });
      const approved = await this.validator
        .getGuardrailsEngine()
        .requestApproval({ reason: `Goal "${context.goal}": ${gate.reason}` });
      if (!approved) return finish(false, `Goal not approved by operator: ${gate.reason}`, 0, { blocked: true });
    }

    // 2. Planner selection
    const planner = this.resolvePlanner();
    if (!planner) {
      return finish(
        false,
        'No AI provider configured. Run "mcca setup" (or set MCCA_LLM_PROVIDER / MCCA_LLM_API_KEY) so a model can plan the steps.',
        0
      );
    }
    planner.reset(context.goal);
    try {
      if (planner.prepare) await this.untilKilled(planner.prepare(this.os, context.goal));
    } catch (err: any) {
      if (this.killSwitch.isEmergencyStopped()) return stopped(0);
      return finish(false, `Planner could not start (${planner.name}): ${err.message}`, 0);
    }

    const redactor = planner.needsImage && !simulated ? this.options.screenshotRedactor ?? null : null;
    if (redactor) {
      try {
        await redactor.assertReady();
      } catch (err: any) {
        return finish(false, err.message, 0);
      }
      emit({ eventType: 'MILESTONE', description: `Screenshot redaction on: ${redactor.types.join(', ')} are masked before images are sent to the model.` });
    }

    const history: PlannerHistoryEntry[] = [];
    let previousStateId: string | null = null;
    let lastAction: ActionPrimitive | null = null;
    let consecutiveBlocked = 0;

    for (let iteration = 1; iteration <= context.maxIterations; iteration++) {
      if (this.killSwitch.isEmergencyStopped()) return stopped(iteration - 1);

      // 3. Observe
      let observed: Awaited<ReturnType<IOSController['captureActiveWindow']>>;
      try {
        observed = await this.os.captureActiveWindow();
      } catch (err: any) {
        return finish(false, `Could not capture the screen: ${err.message}`, iteration - 1);
      }
      const { capture, window } = observed;
      this.capturer.recordCapture(capture);
      this.audit.logAction({ iteration, windowTitle: window.title }, capture.buffer);
      emit({ eventType: 'SCREEN_CAPTURED', description: `Step ${iteration}: "${window.title}"`, activeWindow: window });

      const stateNode = this.rlEngine.getGraph().registerState({
        stateId: this.rlEngine.getProfiler().profileWindow(window, capture).archetypeId,
        appId: window.processName || window.ownerProcess || 'unknown',
        windowTitle: window.title,
        pHash: capture.pHash || capture.perceptualHash || '00000000',
        isModal: false,
      });
      if (previousStateId && lastAction) {
        this.rlEngine.recordExperience({
          stateId: previousStateId,
          action: lastAction,
          reward: this.rlEngine.computeReward(1.0, stateNode.visitCount, false),
          nextStateId: stateNode.stateId,
          isTerminal: false,
        });
      }
      previousStateId = stateNode.stateId;

      // 4. Decide (optionally mask sensitive text first; a failed redaction stops the task, it is never skipped)
      let modelCapture = capture;
      if (redactor && isPng(capture.buffer)) {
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
      const prepared: PreparedScreenshot = planner.needsImage
        ? prepareScreenshotForModel(modelCapture, this.options.maxModelEdge ?? 1366)
        : { buffer: capture.buffer, mimeType: 'application/json', width: capture.width, height: capture.height, scaleX: 1, scaleY: 1 };

      let decision: PlannerDecision;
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
          history,
          parameters: context.parameters,
          platform: this.os.getPlatform(),
        }));
      } catch (err: any) {
        if (this.killSwitch.isEmergencyStopped()) return stopped(iteration);
        return finish(false, `Planner error (${planner.name}): ${err.message}`, iteration);
      }

      if (decision.kind === 'done') {
        if (lastAction && previousStateId) {
          this.rlEngine.recordExperience({ stateId: previousStateId, action: lastAction, reward: 10.0, nextStateId: 'TERMINAL_SUCCESS', isTerminal: true });
        }
        return finish(true, decision.summary, iteration, { generatedArtifactPath: decision.artifactPath });
      }
      if (decision.kind === 'fail') return finish(false, decision.reason, iteration);

      // 5. Guard + execute every proposed action
      const outcomes: ActionOutcome[] = [];
      let halt = false;
      for (const proposed of decision.actions) {
        if (halt) {
          outcomes.push({ action: proposed, status: 'skipped', detail: 'Not executed: an earlier action in this step failed or was blocked.' });
          continue;
        }
        if (this.killSwitch.isEmergencyStopped()) return stopped(iteration);

        const action = this.toScreenSpace(proposed, prepared);
        const verdict = await this.validator.getGuardrailsEngine().evaluateAction(action, {
          windowTitle: window.title,
          targetElementLabel: decision.targetLabel,
        });
        if (!verdict.allowed) {
          this.audit.log('ACTION_BLOCKED', { iteration, type: action.type, reason: verdict.reason }, capture.buffer);
          outcomes.push({ action: proposed, status: 'blocked', detail: verdict.reason });
          emit({ eventType: 'MILESTONE', description: `Action blocked: ${verdict.reason}` });
          halt = true;
          continue;
        }
        try {
          await this.killSwitch.beforeAction();
          await this.untilKilled(this.os.executeAction(verdict.sanitizedAction));
          this.audit.log('ACTION_EXECUTED', { iteration, type: verdict.sanitizedAction.type, action: describeAction(verdict.sanitizedAction) }, capture.buffer);
          outcomes.push({
            action: proposed,
            status: 'executed',
            detail: verdict.piiRedacted ? 'Sensitive data was masked before typing.' : undefined,
          });
          lastAction = verdict.sanitizedAction;
          emit({ eventType: 'ACTION_EXECUTED', description: describeAction(verdict.sanitizedAction) });
        } catch (err: any) {
          if (this.killSwitch.isEmergencyStopped()) return stopped(iteration);
          this.audit.log('ACTION_ERROR', { iteration, type: action.type, error: err.message }, capture.buffer);
          outcomes.push({ action: proposed, status: 'error', detail: err.message });
          halt = true;
        }
      }
      history.push({ step: iteration, reasoning: decision.reasoning, outcomes });

      consecutiveBlocked = outcomes.some((o) => o.status === 'blocked') ? consecutiveBlocked + 1 : 0;
      if (consecutiveBlocked >= 3) return finish(false, 'Aborted: the planner kept proposing actions blocked by the safety policy.', iteration, { blocked: true });
      if (iteration < context.maxIterations) await this.settle(simulated);
    }

    return finish(false, `Reached the step limit (${context.maxIterations}) before the goal was confirmed as done.`, context.maxIterations);
  }

  /** Rejects as soon as the kill switch fires, so a slow model request cannot delay an emergency stop. */
  private async untilKilled<T>(work: Promise<T>): Promise<T> {
    work.catch(() => {}); // the loser of the race must not surface as an unhandled rejection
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

  /** Lets the UI react: a fixed pause if configured, otherwise until two consecutive frames match. */
  private async settle(simulated: boolean): Promise<void> {
    const fixedMs = this.options.settleMs ?? (simulated ? 0 : undefined);
    try {
      if (fixedMs !== undefined) {
        if (fixedMs > 0) await this.untilKilled(new Promise<void>((r) => setTimeout(r, fixedMs)));
        return;
      }
      await this.untilKilled(new Promise<void>((r) => setTimeout(r, 150)));
      await this.untilKilled(
        new UISettleDetector().waitForSettle(this.os, { maxWaitMs: 1500, pollIntervalMs: 150, pHashDistanceThreshold: 2, stableFrameCount: 1 })
      );
    } catch {
      // A stop or a capture failure is reported by the next loop iteration.
    }
  }

  /** Maps coordinates from the (possibly downscaled) model image back to real screen pixels. */
  private toScreenSpace(action: ActionPrimitive, shot: PreparedScreenshot): ActionPrimitive {
    if (shot.scaleX === 1 && shot.scaleY === 1) return action;
    const sx = (v: number) => Math.round(v * shot.scaleX);
    const sy = (v: number) => Math.round(v * shot.scaleY);
    switch (action.type) {
      case 'mouse_move':
        return { ...action, x: sx(action.x), y: sy(action.y) };
      case 'mouse_click':
        return action.x !== undefined && action.y !== undefined ? { ...action, x: sx(action.x), y: sy(action.y) } : action;
      case 'mouse_drag':
        return { ...action, fromX: sx(action.fromX), fromY: sy(action.fromY), toX: sx(action.toX), toY: sy(action.toY) };
      case 'mouse_scroll':
        return action.x !== undefined && action.y !== undefined ? { ...action, x: sx(action.x), y: sy(action.y) } : action;
      default:
        return action;
    }
  }
}

export { describeAction } from '../types/describeAction.ts';
export type { ScreenCapture };
