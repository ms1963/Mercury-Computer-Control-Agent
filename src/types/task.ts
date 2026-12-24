import type { ActionPrimitive } from './action.ts';
import type { WindowInfo } from './perception.ts';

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
  eventType: 'STARTED' | 'ACTION_EXECUTED' | 'SCREEN_CAPTURED' | 'HUMAN_APPROVAL_REQUIRED' | 'MILESTONE' | 'COMPLETED' | 'FAILED';
  description: string;
  screenshotBase64?: string;
  activeWindow?: WindowInfo;
  isTerminal?: boolean;
  error?: string;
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
}
