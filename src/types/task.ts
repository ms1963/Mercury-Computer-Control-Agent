import type { ActionPrimitive } from './action.ts';
import type { WindowInfo } from './perception.ts';
import type { UsageTotals } from '../planner/UsageMeter.ts';

export interface SOPStep {
  stepNumber: number;
  instruction: string;
  expectedUIAnchor: string;
  actionSequence: ActionPrimitive[];
}

export interface TaskContext {
  taskId: string;
  goal: string;
  maxIterations: number;
  environment: 'desktop' | 'cli' | 'hybrid';
  parameters?: Record<string, string>;
}

export interface TaskEvent {
  taskId: string;
  timestamp: number;
  eventType: 'STARTED' | 'ACTION_EXECUTED' | 'SCREEN_CAPTURED' | 'HUMAN_APPROVAL_REQUIRED' | 'MILESTONE' | 'USAGE' | 'GUIDANCE_STEP' | 'COMPLETED' | 'FAILED';
  description: string;
  screenshotBase64?: string;
  activeWindow?: WindowInfo;
  isTerminal?: boolean;
  error?: string;
  /** Running token/cost totals of the task (USAGE events and the terminal event). */
  usage?: UsageTotals;
  /** GUIDANCE_STEP events: the step shown to the user (screen coordinates of the highlighted control). */
  guidance?: GuidanceStepInfo;
}

export interface GuidanceStepInfo {
  step: number;
  instruction: string;
  label?: string;
  box: { x: number; y: number; w: number; h: number };
  screen: { width: number; height: number };
  /** How the overlay lets clicks through (input-shape, ignoresMouseEvents, WS_EX_TRANSPARENT, geometry). */
  clickThrough?: string;
}

export interface TaskResult {
  success: boolean;
  taskId: string;
  message: string;
  iterations: number;
  auditSignature?: string;
  generatedArtifactPath?: string;
  eventsCount: number;
  /** True when the task ran against the simulated (virtual) desktop, not a real one. */
  simulated?: boolean;
  /** True when the safety policy or the operator refused the goal or its actions. */
  blocked?: boolean;
  /** True when the emergency kill switch stopped the task. */
  aborted?: boolean;
  /** True when MCCA_MAX_COST_USD stopped the task (limit reached, or cost not determinable). */
  costLimited?: boolean;
  /** Tokens and cost of the model calls (from the providers' usage fields). */
  usage?: UsageTotals;
  /** Guidance mode: number of steps shown to the user. */
  guidanceSteps?: number;
  /** Guidance mode: the user ended the session (quit) or no step was done before the timeout. */
  userQuit?: boolean;
  timedOut?: boolean;
}
