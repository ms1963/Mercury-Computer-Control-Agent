export type FailureMode = 'TARGET_SHIFTED' | 'OBSTRUCTED_MODAL' | 'STALE_HANDLE' | 'TIMEOUT' | 'UNKNOWN';

export interface SelfHealingOptions {
  maxRetries?: number; // default: 3
  backoffFactorMs?: number; // default: 100
  allowBackdropDismissal?: boolean;
}

export interface SelfHealingResult<T> {
  success: boolean;
  value?: T;
  attempts: number;
  diagnosedFailureMode?: FailureMode;
  remedyApplied?: string;
  durationMs: number;
}

/**
 * Self-Healing Action Recovery Engine.
 * Enhances execution reliability by diagnosing failure modes (shifted coordinates,
 * modal dialogs blocking input, stale handles) and applying automated recovery remedies.
 *
 * Note: diagnosis returns the NAME of the selected remedy; carrying out the remedy (re-grounding,
 * dismissing a dialog, ...) is the caller's job. Library component, not wired into the default runtime.
 */
export class SelfHealingExecutionEngine {
  private options: Required<SelfHealingOptions>;

  constructor(options: SelfHealingOptions = {}) {
    this.options = {
      maxRetries: options.maxRetries ?? 3,
      backoffFactorMs: options.backoffFactorMs ?? 100,
      allowBackdropDismissal: options.allowBackdropDismissal ?? true,
    };
  }

  /**
   * Executes an action with automatic failure diagnosis and self-healing retries.
   */
  public async executeWithSelfHealing<T>(
    actionFn: (attempt: number) => Promise<T>,
    failureDiagnoser?: (error: any) => FailureMode
  ): Promise<SelfHealingResult<T>> {
    const startTime = performance.now();
    let attempt = 0;
    let lastError: any;
    let lastDiagnosedMode: FailureMode = 'UNKNOWN';
    let remedy = 'NONE';

    while (attempt < this.options.maxRetries) {
      attempt++;
      try {
        const value = await actionFn(attempt);
        const duration = Math.round((performance.now() - startTime) * 100) / 100;
        return {
          success: true,
          value,
          attempts: attempt,
          diagnosedFailureMode: attempt > 1 ? lastDiagnosedMode : undefined,
          remedyApplied: attempt > 1 ? remedy : 'FIRST_PASS_SUCCESS',
          durationMs: duration,
        };
      } catch (err: any) {
        lastError = err;
        lastDiagnosedMode = failureDiagnoser ? failureDiagnoser(err) : this.inferFailureMode(err);

        // Apply remedy based on diagnosed mode
        remedy = this.determineRemedy(lastDiagnosedMode);

        if (attempt < this.options.maxRetries) {
          const delay = this.options.backoffFactorMs * 2 ** (attempt - 1);
          await new Promise(r => setTimeout(r, delay));
        }
      }
    }

    const duration = Math.round((performance.now() - startTime) * 100) / 100;
    return {
      success: false,
      attempts: attempt,
      diagnosedFailureMode: lastDiagnosedMode,
      remedyApplied: `EXHAUSTED_RETRIES (${remedy}): ${lastError?.message || 'Unknown error'}`,
      durationMs: duration,
    };
  }

  private inferFailureMode(err: any): FailureMode {
    const msg = (err?.message || '').toLowerCase();
    if (msg.includes('obscured') || msg.includes('blocked') || msg.includes('dialog')) {
      return 'OBSTRUCTED_MODAL';
    }
    if (msg.includes('not found') || msg.includes('shifted') || msg.includes('moved')) {
      return 'TARGET_SHIFTED';
    }
    if (msg.includes('stale') || msg.includes('detached')) {
      return 'STALE_HANDLE';
    }
    if (msg.includes('timeout') || msg.includes('timed out')) {
      return 'TIMEOUT';
    }
    return 'UNKNOWN';
  }

  private determineRemedy(mode: FailureMode): string {
    switch (mode) {
      case 'OBSTRUCTED_MODAL':
        return 'SEND_ESCAPE_DISMISS_BACKDROP';
      case 'TARGET_SHIFTED':
        return 'RE_ANCHOR_EXPANDED_SEARCH';
      case 'STALE_HANDLE':
        return 'REFRESH_ACCESSIBILITY_TREE';
      case 'TIMEOUT':
        return 'EXTEND_SETTLE_TIMEOUT';
      default:
        return 'EXPONENTIAL_BACKOFF_RETRY';
    }
  }
}
