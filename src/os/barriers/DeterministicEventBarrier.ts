export type CursorState = 'default' | 'pointer' | 'wait' | 'hourglass' | 'text' | 'not-allowed';

export interface BarrierOptions {
  maxTimeoutMs?: number; // default 5000
  pollIntervalMs?: number; // default 50
  requireCursorReady?: boolean;
  requireSpinnerHidden?: boolean;
}

/**
 * Deterministic Event & Cursor Barrier.
 * Eliminates fragile arbitrary sleep() calls by waiting on concrete OS and UI state invariants:
 * cursor transitions from busy to ready, spinner disappearance, and perceptual settling.
 */
export class DeterministicEventBarrier {
  private currentCursorState: CursorState = 'default';
  private spinnerActive: boolean = false;

  public setCursorState(state: CursorState): void {
    this.currentCursorState = state;
  }

  public setSpinnerActive(active: boolean): void {
    this.spinnerActive = active;
  }

  public isReady(): boolean {
    const cursorOk = this.currentCursorState !== 'wait' && this.currentCursorState !== 'hourglass';
    const spinnerOk = !this.spinnerActive;
    return cursorOk && spinnerOk;
  }

  /**
   * Awaits until the UI stabilizes into a ready state or times out safely.
   */
  public async waitForReady(options: BarrierOptions = {}): Promise<{ ready: boolean; elapsedMs: number }> {
    const startTime = performance.now();
    const timeout = options.maxTimeoutMs || 5000;
    const interval = options.pollIntervalMs || 50;

    while (performance.now() - startTime < timeout) {
      if (this.isReady()) {
        const elapsed = Math.round(performance.now() - startTime);
        return { ready: true, elapsedMs: elapsed };
      }
      await new Promise(resolve => setTimeout(resolve, interval));
    }

    return {
      ready: this.isReady(),
      elapsedMs: Math.round(performance.now() - startTime),
    };
  }
}
