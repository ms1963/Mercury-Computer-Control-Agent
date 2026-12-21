import type { TaskContext, TaskEvent, TaskResult } from '../types/task.ts';

export interface IMercuryTaskChannel {
  submitTask(context: TaskContext): Promise<TaskResult>;
  abortTask(taskId: string, reason: string): Promise<boolean>;
  onEvent(handler: (event: TaskEvent) => void): void;
}
