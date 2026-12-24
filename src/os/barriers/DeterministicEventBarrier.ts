export type CursorState = 'default' | 'pointer' | 'wait' | 'hourglass' | 'text' | 'not-allowed';

export interface BarrierOptions {
  maxTimeoutMs?: number; // default 5000
  pollIntervalMs?: number; // default 50
  requireCursorReady?: boolean;
  requireSpinnerHidden?: boolean;
}

/**
 * Deterministic Event & Cursor Barrier.
 * Waits on UI state instead of fixed sleeps:
 * - `waitForReady()` polls cursor/spinner state that the CALLER reports via
 *   setCursorState()/setSpinnerActive() (MCCA does not read the OS cursor shape itself).
 * - `waitForVisualSettle()` really captures the screen repeatedly until consecutive frames are identical.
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

  /**
   * Captures frames with `capture` until `stableFrames` consecutive frames are byte-identical
   * (SHA-256), or the timeout elapses.
   */
  public async waitForVisualSettle(
    capture: () => Promise<Buffer>,
    options: BarrierOptions & { stableFrames?: number } = {}
  ): Promise<{ ready: boolean; elapsedMs: number; framesCaptured: number }> {
    const { createHash } = await import('node:crypto');
    const startTime = performance.now();
    const timeout = options.maxTimeoutMs || 5000;
    const interval = options.pollIntervalMs || 100;
    const needed = Math.max(2, options.stableFrames ?? 2);
    let last = '';
    let streak = 0;
    let frames = 0;
    while (performance.now() - startTime < timeout) {
      const h = createHash('sha256').update(await capture()).digest('hex');
      frames++;
      streak = h === last ? streak + 1 : 1;
      last = h;
      if (streak >= needed) return { ready: true, elapsedMs: Math.round(performance.now() - startTime), framesCaptured: frames };
      await new Promise(resolve => setTimeout(resolve, interval));
    }
    return { ready: false, elapsedMs: Math.round(performance.now() - startTime), framesCaptured: frames };
  }
}
