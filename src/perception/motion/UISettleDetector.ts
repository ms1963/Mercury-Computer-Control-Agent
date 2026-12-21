import type { IOSController } from '../../os/IOSController.ts';

export interface UISettleConfig {
  maxWaitMs: number; // e.g. 2000 ms
  pollIntervalMs: number; // e.g. 100 ms
  pHashDistanceThreshold: number; // Hamming distance <= 2 indicates settled UI
  stableFrameCount: number; // Consecutive stable frames required
}

export interface UISettleResult {
  isSettled: boolean;
  elapsedMs: number;
  finalPHash: string;
}

/**
 * UISettleDetector eliminates race conditions by detecting when animations,
 * network spinners, and modal dialogs have stopped rendering before taking action.
 */
export class UISettleDetector {
  private defaultConfig: UISettleConfig = {
    maxWaitMs: 1500,
    pollIntervalMs: 100,
    pHashDistanceThreshold: 2,
    stableFrameCount: 2,
  };

  /**
   * Compute Hamming distance between two binary hash strings.
   */
  public computeHammingDistance(hashA: string, hashB: string): number {
    if (hashA.length !== hashB.length) {
      return Math.abs(hashA.length - hashB.length) + 10;
    }

    let dist = 0;
    for (let i = 0; i < hashA.length; i++) {
      if (hashA[i] !== hashB[i]) {
        dist++;
      }
    }
    return dist;
  }

  /**
   * Poll active window captures until successive frames have stabilized.
   */
  public async waitForSettle(
    os: IOSController,
    customConfig?: Partial<UISettleConfig>
  ): Promise<UISettleResult> {
    const config: UISettleConfig = { ...this.defaultConfig, ...customConfig };
    const startTime = Date.now();

    let consecutiveStable = 0;
    let previousHash = '';

    while (Date.now() - startTime < config.maxWaitMs) {
      const { capture } = await os.captureActiveWindow();
      const currentHash = capture.perceptualHash || capture.pHash || '0000000000000000';

      if (previousHash) {
        const distance = this.computeHammingDistance(previousHash, currentHash);
        if (distance <= config.pHashDistanceThreshold) {
          consecutiveStable++;
          if (consecutiveStable >= config.stableFrameCount) {
            return {
              isSettled: true,
              elapsedMs: Date.now() - startTime,
              finalPHash: currentHash,
            };
          }
        } else {
          consecutiveStable = 0;
        }
      }

      previousHash = currentHash;

      // Yield control for poll interval
      await new Promise(r => setTimeout(r, config.pollIntervalMs));
    }

    return {
      isSettled: false,
      elapsedMs: Date.now() - startTime,
      finalPHash: previousHash || '0000000000000000',
    };
  }
}
