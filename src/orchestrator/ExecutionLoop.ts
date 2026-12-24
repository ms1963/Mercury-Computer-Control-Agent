import type { IOSController } from '../os/IOSController.ts';
import { VisualGrounder } from '../perception/VisualGrounder.ts';
import { ScreenCapturer } from '../perception/ScreenCapturer.ts';
import { ActionValidator } from '../safety/ActionValidator.ts';
import { EmergencyKillSwitch } from '../safety/EmergencyKillSwitch.ts';
import { AuditLogger } from '../safety/AuditLogger.ts';
import { GoalSafetyGate } from '../safety/guardrails/GoalSafetyGate.ts';
import { ReinforcementLearningEngine } from '../learning/ReinforcementLearningEngine.ts';
import { ScriptedDemoPlanner } from '../planner/ScriptedDemoPlanner.ts';
import type { ActionOutcome, IActionPlanner, PlannerHistoryEntry } from '../planner/IActionPlanner.ts';
import type { TaskContext, TaskEvent, TaskResult } from '../types/task.ts';
import type { ActionPrimitive } from '../types/action.ts';
import type { ScreenCapture } from '../types/perception.ts';
import { isSimulatedController } from '../os/IOSController.ts';
import { prepareScreenshotForModel, type PreparedScreenshot } from '../perception/image/ScreenshotScaler.ts';

export interface ExecutionLoopOptions {
  /** Model-driven planner. Without one, only the simulated desktop demo can run. */
  planner?: IActionPlanner;
  /** Pause after each executed action so the UI can react (ms). Default: 0 simulated, 700 real. */
  settleMs?: number;
  /** Longest screenshot edge sent to the model (pixels). Default 1366. */
  maxModelEdge?: number;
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

    this.killSwitch.assertAlive();
    this.killSwitch.arm();
    emit({ eventType: 'STARTED', description: `Task started: ${context.goal}${simulated ? ' [SIMULATED DESKTOP]' : ''}` });
    this.audit.log('TASK_STARTED', { taskId: context.taskId, goal: context.goal, simulated });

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
        'No AI provider configured. Run "mcca setup" (or set MCCA_LLM_PROVIDER / MCCA_LLM_API_KEY) so a model can plan the steps, or use --simulate for the offline demo.',
        0
      );
    }
    planner.reset(context.goal);
    await planner.prepare?.(this.os, context.goal);

    const history: PlannerHistoryEntry[] = [];
    let previousStateId: string | null = null;
    let lastAction: ActionPrimitive | null = null;
    let consecutiveBlocked = 0;
    const settleMs = this.options.settleMs ?? (simulated ? 0 : 700);

    for (let iteration = 1; iteration <= context.maxIterations; iteration++) {
      if (this.killSwitch.isEmergencyStopped()) return finish(false, 'Stopped by emergency kill switch.', iteration - 1, { aborted: true });

      // 3. Observe
      const { capture, window } = await this.os.captureActiveWindow();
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

      // 4. Decide
      const prepared: PreparedScreenshot = planner.needsImage
        ? prepareScreenshotForModel(capture, this.options.maxModelEdge ?? 1366)
        : { buffer: capture.buffer, mimeType: 'application/json', width: capture.width, height: capture.height, scaleX: 1, scaleY: 1 };

      let decision;
      try {
        decision = await planner.decide({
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
        });
      } catch (err: any) {
        if (this.killSwitch.isEmergencyStopped()) return finish(false, 'Stopped by emergency kill switch.', iteration, { aborted: true });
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
        if (this.killSwitch.isEmergencyStopped()) return finish(false, 'Stopped by emergency kill switch.', iteration, { aborted: true });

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
          await this.os.executeAction(verdict.sanitizedAction);
          this.audit.log('ACTION_EXECUTED', { iteration, type: verdict.sanitizedAction.type, action: describeAction(verdict.sanitizedAction) }, capture.buffer);
          outcomes.push({ action: proposed, status: 'executed' });
          lastAction = verdict.sanitizedAction;
          emit({ eventType: 'ACTION_EXECUTED', description: describeAction(verdict.sanitizedAction) });
        } catch (err: any) {
          if (this.killSwitch.isEmergencyStopped()) return finish(false, 'Stopped by emergency kill switch.', iteration, { aborted: true });
          this.audit.log('ACTION_ERROR', { iteration, type: action.type, error: err.message }, capture.buffer);
          outcomes.push({ action: proposed, status: 'error', detail: err.message });
          halt = true;
        }
      }
      history.push({ step: iteration, reasoning: decision.reasoning, outcomes });

      consecutiveBlocked = outcomes.some((o) => o.status === 'blocked') ? consecutiveBlocked + 1 : 0;
      if (consecutiveBlocked >= 3) return finish(false, 'Aborted: the planner kept proposing actions blocked by the safety policy.', iteration, { blocked: true });
      if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs));
    }

    return finish(false, `Reached the step limit (${context.maxIterations}) before the goal was confirmed as done.`, context.maxIterations);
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

export function describeAction(a: ActionPrimitive): string {
  switch (a.type) {
    case 'mouse_click':
      return `${a.count === 2 ? 'double-' : ''}${a.button} click${a.x !== undefined ? ` at (${a.x}, ${a.y})` : ''}`;
    case 'mouse_move':
      return `move mouse to (${a.x}, ${a.y})`;
    case 'mouse_drag':
      return `drag (${a.fromX}, ${a.fromY}) -> (${a.toX}, ${a.toY})`;
    case 'mouse_scroll':
      return `scroll ${a.deltaY > 0 ? 'down' : 'up'} ${Math.abs(a.deltaY)}`;
    case 'key_press':
      return `press ${[...(a.modifiers || []), a.key].join('+')}`;
    case 'key_type_text':
      return `type ${a.text.length} characters`;
    case 'wait':
      return `wait ${a.durationMs} ms`;
    default:
      return a.type;
  }
}

export type { ScreenCapture };
