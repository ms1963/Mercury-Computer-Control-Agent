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
  eventType: 'STARTED' | 'ACTION_EXECUTED' | 'SCREEN_CAPTURED' | 'HUMAN_APPROVAL_REQUIRED' | 'MILESTONE' | 'USAGE' | 'COMPLETED' | 'FAILED';
  description: string;
  screenshotBase64?: string;
  activeWindow?: WindowInfo;
  isTerminal?: boolean;
  error?: string;
  /** Running token/cost totals of the task (USAGE events and the terminal event). */
  usage?: UsageTotals;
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
}
