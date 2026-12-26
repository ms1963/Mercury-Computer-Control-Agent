import type { IOSController } from '../os/IOSController.ts';
import type { ActionPrimitive } from '../types/action.ts';
import type { WindowInfo } from '../types/perception.ts';
import type { ModelUsage } from './UsageMeter.ts';

/** What happened to one action the planner proposed in the previous step. */
export interface ActionOutcome {
  action: ActionPrimitive;
  status: 'executed' | 'blocked' | 'error' | 'skipped';
  detail?: string;
}

export interface PlannerHistoryEntry {
  step: number;
  reasoning?: string;
  outcomes: ActionOutcome[];
}

/** Everything the planner sees before it chooses the next action(s). */
export interface PlannerObservation {
  goal: string;
  step: number;
  maxSteps: number;
  /** Screenshot as sent to the model (PNG for real desktops; JSON UI description for the simulated desktop). */
  screenshot: Buffer;
  mimeType: string;
  /** Size of `screenshot` in pixels. Coordinates returned by the planner refer to this space. */
  width: number;
  height: number;
  window: WindowInfo;
  history: PlannerHistoryEntry[];
  parameters?: Record<string, string>;
  /** Platform of the controlled desktop ("linux", "win32", "darwin"), so the model picks fitting program names. */
  platform?: string;
}

export type PlannerDecision =
  | { kind: 'actions'; actions: ActionPrimitive[]; reasoning?: string; targetLabel?: string }
  | { kind: 'done'; summary: string; artifactPath?: string }
  | { kind: 'fail'; reason: string };

/**
 * A planner decides, after looking at the current screen, which action(s) to run next.
 * The ExecutionLoop runs: observe -> planner.decide -> safety check -> execute -> repeat.
 */
export interface IActionPlanner {
  readonly name: string;
  /** True for planners that need real pixels (vision models); false for the scripted demo. */
  readonly needsImage: boolean;
  /** True when the endpoint reports a per-call cost in its responses (OpenRouter). */
  readonly reportsCost?: boolean;
  reset(goal: string): void;
  /** Optional one-time setup before the first observation (e.g. launching the demo app). */
  prepare?(os: IOSController, goal: string): Promise<void>;
  decide(observation: PlannerObservation): Promise<PlannerDecision>;
  /** Usage of the model calls made since the last drain (null entries: the response had no usage fields). */
  drainUsage?(): Array<ModelUsage | null>;
  /** Reasons of automatic retries after unusable model replies since the last drain (one retry per step at most). */
  drainRetries?(): string[];
}

export class PlannerError extends Error {
  public readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.cause = cause;
    this.name = 'PlannerError';
  }
}
