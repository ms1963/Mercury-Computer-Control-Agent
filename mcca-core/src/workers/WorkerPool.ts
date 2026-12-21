import { Worker } from 'node:worker_threads';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WorkerTaskMessage, WorkerTaskResult, WorkerTaskType } from './WorkerTask.ts';
import { processPerceptionTask } from './PerceptionWorker.ts';

export interface QueuedTask {
  message: WorkerTaskMessage;
  resolve: (val: any) => void;
  reject: (err: Error) => void;
  timeoutTimer: NodeJS.Timeout;
}

export class WorkerPool {
  private workers: Worker[] = [];
  private idleWorkers: Worker[] = [];
  private taskQueue: QueuedTask[] = [];
  private activeJobs: Map<string, QueuedTask> = new Map();
  private isTerminated: boolean = false;
  private useInlineFallback: boolean = false;

  private poolSize: number;
  private taskTimeoutMs: number;

  constructor(
    poolSize: number = 2,
    taskTimeoutMs: number = 10000,
    forceInline: boolean = false
  ) {
    this.poolSize = poolSize;
    this.taskTimeoutMs = taskTimeoutMs;
    this.useInlineFallback = forceInline;
  }

  public async initialize(): Promise<void> {
    if (this.useInlineFallback) {
      return;
    }

    try {
      const currentDir = path.dirname(fileURLToPath(import.meta.url));
      const workerPath = path.resolve(currentDir, './PerceptionWorker.js');

      for (let i = 0; i < this.poolSize; i++) {
        const worker = new Worker(workerPath, {
          execArgv: process.execArgv
        });

        worker.on('message', (result: WorkerTaskResult) => {
          this.handleTaskResult(worker, result);
        });

        worker.on('error', (err) => {
          this.handleWorkerCrash(worker, err);
        });

        this.workers.push(worker);
        this.idleWorkers.push(worker);
      }
    } catch {
      // Fall back to fast in-process execution if worker file resolution is constrained
      this.useInlineFallback = true;
    }
  }

  public dispatch<TPayload, TResult>(type: WorkerTaskType, payload: TPayload): Promise<TResult> {
    if (this.isTerminated) {
      return Promise.reject(new Error('WorkerPool is already terminated.'));
    }

    const taskId = 'task-' + crypto.randomUUID();
    const message: WorkerTaskMessage<TPayload> = { id: taskId, type, payload };

    if (this.useInlineFallback) {
      return new Promise<TResult>((resolve, reject) => {
        const result = processPerceptionTask(message);
        if (result.success) {
          resolve(result.data as TResult);
        } else {
          reject(new Error(result.error || 'Task failed in worker fallback'));
        }
      });
    }

    return new Promise<TResult>((resolve, reject) => {
      const timeoutTimer = setTimeout(() => {
        this.activeJobs.delete(taskId);
        reject(new Error(`Worker task timed out after ${this.taskTimeoutMs}ms`));
      }, this.taskTimeoutMs);

      const queued: QueuedTask = {
        message,
        resolve,
        reject,
        timeoutTimer
      };

      const worker = this.idleWorkers.pop();
      if (worker) {
        this.runTask(worker, queued);
      } else {
        this.taskQueue.push(queued);
      }
    });
  }

  private runTask(worker: Worker, task: QueuedTask): void {
    this.activeJobs.set(task.message.id, task);
    worker.postMessage(task.message);
  }

  private handleTaskResult(worker: Worker, result: WorkerTaskResult): void {
    const job = this.activeJobs.get(result.id);
    if (!job) return;

    clearTimeout(job.timeoutTimer);
    this.activeJobs.delete(result.id);

    if (result.success) {
      job.resolve(result.data);
    } else {
      job.reject(new Error(result.error || 'Worker task failed'));
    }

    const nextJob = this.taskQueue.shift();
    if (nextJob) {
      this.runTask(worker, nextJob);
    } else {
      this.idleWorkers.push(worker);
    }
  }

  private handleWorkerCrash(worker: Worker, err: Error): void {
    // Evict crashed worker
    this.workers = this.workers.filter((w) => w !== worker);
    this.idleWorkers = this.idleWorkers.filter((w) => w !== worker);

    // Fail any task assigned to this worker
    for (const [id, job] of this.activeJobs.entries()) {
      clearTimeout(job.timeoutTimer);
      job.reject(new Error(`Worker crashed: ${err.message}`));
      this.activeJobs.delete(id);
    }
  }

  public async terminate(): Promise<void> {
    this.isTerminated = true;
    for (const job of this.taskQueue) {
      clearTimeout(job.timeoutTimer);
      job.reject(new Error('Worker pool terminated before task could run'));
    }
    this.taskQueue = [];

    await Promise.all(this.workers.map((w) => w.terminate()));
    this.workers = [];
    this.idleWorkers = [];
  }

  public getPoolSize(): number {
    return this.workers.length;
  }

  public isUsingFallback(): boolean {
    return this.useInlineFallback;
  }
}
