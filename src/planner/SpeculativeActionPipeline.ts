export interface PipelineAction {
  id: string;
  type: 'mouse_click' | 'key_type_text' | 'key_press' | 'mouse_scroll';
  params: Record<string, any>;
  description: string;
}

export interface VerificationGuard {
  /** Stop the chunk once it has run longer than this (ms). */
  maxExecutionTimeMs?: number;
  /** Called after every action; returning false stops the chunk (e.g. the screen did not show the expected result). */
  verifyAfterEach?: (action: PipelineAction) => Promise<boolean>;
}

export interface PipelineExecutionResult {
  totalActions: number;
  executedActions: number;
  success: boolean;
  durationMs: number;
  failureReason?: string;
}

/**
 * Library module: runs a batch of already-decided actions without asking the model between them,
 * and stops at the first failed action, failed verification or exceeded time budget.
 * It is not wired into the agent loop (each step there is decided by the model).
 */
export class SpeculativeActionPipeline {
  private queue: PipelineAction[] = [];

  public addAction(action: PipelineAction): this {
    this.queue.push(action);
    return this;
  }

  public clear(): void {
    this.queue = [];
  }

  public getQueueLength(): number {
    return this.queue.length;
  }

  public async executeChunk(executor: (action: PipelineAction) => Promise<boolean>, guard: VerificationGuard = {}): Promise<PipelineExecutionResult> {
    const startTime = performance.now();
    const elapsed = () => Math.round((performance.now() - startTime) * 100) / 100;
    let executedCount = 0;
    const fail = (failureReason: string): PipelineExecutionResult => ({
      totalActions: this.queue.length,
      executedActions: executedCount,
      success: false,
      durationMs: elapsed(),
      failureReason,
    });

    for (const action of this.queue) {
      if (guard.maxExecutionTimeMs !== undefined && elapsed() > guard.maxExecutionTimeMs) {
        return fail(`Time budget of ${guard.maxExecutionTimeMs} ms exceeded before step ${executedCount + 1}`);
      }
      try {
        if (!(await executor(action))) return fail(`Action failed at step ${executedCount + 1}: ${action.description}`);
        executedCount++;
        if (guard.verifyAfterEach && !(await guard.verifyAfterEach(action))) {
          return fail(`Verification failed after step ${executedCount}: ${action.description}`);
        }
      } catch (err: any) {
        return fail(err?.message || 'Execution error during pipeline chunk');
      }
    }
    return { totalActions: this.queue.length, executedActions: executedCount, success: true, durationMs: elapsed() };
  }
}
