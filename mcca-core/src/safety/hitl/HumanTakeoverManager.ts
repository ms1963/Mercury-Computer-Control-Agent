export type TakeoverTriggerType =
  | '2fa_mfa'
  | 'captcha'
  | 'sensitive_auth'
  | 'high_stakes_action'
  | 'ambiguous_dialog'
  | 'manual_user_interrupt';

export interface TakeoverRequest {
  reason: string;
  triggerType: TakeoverTriggerType;
  timeoutMs?: number; // Default: 300,000 ms (5 mins)
  metadata?: Record<string, any>;
}

export interface TakeoverResolution {
  status: 'resolved' | 'timed_out' | 'rejected' | 'aborted';
  notes?: string;
  durationMs: number;
}

/**
 * HumanTakeoverManager coordinates structured handovers between MCCA
 * and human operators for MFA/2FA, CAPTCHA, or destructive confirmation screens.
 */
export class HumanTakeoverManager {
  private activeRequest: TakeoverRequest | null = null;
  private takeoverStartTime: number = 0;
  private resolvePromise: ((res: TakeoverResolution) => void) | null = null;
  private timer: NodeJS.Timeout | null = null;

  public isTakeoverActive(): boolean {
    return this.activeRequest !== null;
  }

  public getActiveRequest(): TakeoverRequest | null {
    return this.activeRequest;
  }

  /**
   * Pause automated agent actions and request human intervention.
   */
  public requestTakeover(request: TakeoverRequest): Promise<TakeoverResolution> {
    if (this.activeRequest) {
      return Promise.resolve({
        status: 'rejected',
        notes: 'Another takeover request is already in progress.',
        durationMs: 0,
      });
    }

    this.activeRequest = request;
    this.takeoverStartTime = Date.now();
    const timeoutMs = request.timeoutMs || 300_000;

    return new Promise<TakeoverResolution>(resolve => {
      this.resolvePromise = resolve;

      this.timer = setTimeout(() => {
        this.finishTakeover({
          status: 'timed_out',
          notes: `Human takeover timed out after ${timeoutMs} ms.`,
          durationMs: Date.now() - this.takeoverStartTime,
        });
      }, timeoutMs);
    });
  }

  /**
   * Called when the human user indicates they have completed the intervention.
   */
  public resolveTakeover(notes?: string): boolean {
    if (!this.activeRequest) return false;

    this.finishTakeover({
      status: 'resolved',
      notes: notes || 'Human intervention completed successfully.',
      durationMs: Date.now() - this.takeoverStartTime,
    });
    return true;
  }

  /**
   * Called if the human or system rejects the task during handover.
   */
  public rejectTakeover(reason?: string): boolean {
    if (!this.activeRequest) return false;

    this.finishTakeover({
      status: 'rejected',
      notes: reason || 'Human rejected action during handover.',
      durationMs: Date.now() - this.takeoverStartTime,
    });
    return true;
  }

  private finishTakeover(resolution: TakeoverResolution): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const callback = this.resolvePromise;
    this.resolvePromise = null;
    this.activeRequest = null;

    if (callback) {
      callback(resolution);
    }
  }
}
