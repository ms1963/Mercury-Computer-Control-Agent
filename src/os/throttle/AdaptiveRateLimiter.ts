export type AppResponsivenessProfile = 'modern-local' | 'legacy-desktop' | 'virtualized-remote';

export interface RateLimiterConfig {
  profile?: AppResponsivenessProfile;
  customInterKeyDelayMs?: number;
  minClickSettleMs?: number;
}

/**
 * Dynamic Rate-Limiter & Concurrency Throttler.
 * Eliminates keystroke dropping and race condition crashes in legacy desktop applications
 * (e.g. SAP GUI, Citrix, Remote Desktop) by pacing synthetic OS inputs adaptively.
 */
export class AdaptiveRateLimiter {
  private profile: AppResponsivenessProfile;
  private interKeyDelayMs: number;
  private minClickSettleMs: number;

  constructor(config: RateLimiterConfig = {}) {
    this.profile = config.profile || 'modern-local';

    switch (this.profile) {
      case 'virtualized-remote':
        this.interKeyDelayMs = config.customInterKeyDelayMs ?? 60;
        this.minClickSettleMs = config.minClickSettleMs ?? 200;
        break;
      case 'legacy-desktop':
        this.interKeyDelayMs = config.customInterKeyDelayMs ?? 35;
        this.minClickSettleMs = config.minClickSettleMs ?? 100;
        break;
      case 'modern-local':
      default:
        this.interKeyDelayMs = config.customInterKeyDelayMs ?? 8;
        this.minClickSettleMs = config.minClickSettleMs ?? 30;
        break;
    }
  }

  public getProfile(): AppResponsivenessProfile {
    return this.profile;
  }

  public getInterKeyDelayMs(): number {
    return this.interKeyDelayMs;
  }

  public getMinClickSettleMs(): number {
    return this.minClickSettleMs;
  }

  public setProfile(profile: AppResponsivenessProfile): void {
    this.profile = profile;
    if (profile === 'virtualized-remote') {
      this.interKeyDelayMs = 60;
      this.minClickSettleMs = 200;
    } else if (profile === 'legacy-desktop') {
      this.interKeyDelayMs = 35;
      this.minClickSettleMs = 100;
    } else {
      this.interKeyDelayMs = 8;
      this.minClickSettleMs = 30;
    }
  }

  /**
   * Paces typing by applying inter-key delay.
   */
  public async paceKeystroke(): Promise<void> {
    if (this.interKeyDelayMs > 0) {
      await new Promise(r => setTimeout(r, this.interKeyDelayMs));
    }
  }

  /**
   * Paces clicks by applying settle delay.
   */
  public async paceClick(): Promise<void> {
    if (this.minClickSettleMs > 0) {
      await new Promise(r => setTimeout(r, this.minClickSettleMs));
    }
  }
}
