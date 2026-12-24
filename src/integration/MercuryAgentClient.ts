import { EventEmitter } from 'node:events';
import type { TaskContext, TaskEvent, TaskResult } from '../types/task.ts';
import type { ExecutionLoop } from '../orchestrator/ExecutionLoop.ts';
import type { IMercuryTaskChannel } from './MercuryProtocol.ts';

export class MercuryAgentClient extends EventEmitter implements IMercuryTaskChannel {
  private executionLoop: ExecutionLoop;

  constructor(executionLoop: ExecutionLoop) {
    super();
    this.executionLoop = executionLoop;
  }

  public async submitTask(context: TaskContext): Promise<TaskResult> {
    this.emit('task_submitted', { taskId: context.taskId, goal: context.goal });

    return await this.executionLoop.executeTask(context, (event: TaskEvent) => {
      this.emit('task_event', event);
    });
  }

  public async abortTask(taskId: string, reason: string): Promise<boolean> {
    this.emit('task_aborted', { taskId, reason });
    return true;
  }

  public onEvent(handler: (event: TaskEvent) => void): void {
    this.on('task_event', handler);
  }
}
