import type { IOSController } from '../os/IOSController.ts';
import type { BoundingBox } from '../types/action.ts';
import type { ScreenCapture } from '../types/perception.ts';
import { WorkerPool } from '../workers/WorkerPool.ts';

export class ScreenCapturer {
  private lastCapture: ScreenCapture | null = null;

  private osController: IOSController;
  private workerPool?: WorkerPool;

  constructor(
    osController: IOSController,
    workerPool?: WorkerPool
  ) {
    this.osController = osController;
    this.workerPool = workerPool;
  }

  public async capture(region?: BoundingBox): Promise<ScreenCapture> {
    const rawCapture = await this.osController.captureScreen(region);

    let perceptualHash = rawCapture.perceptualHash;
    if (this.workerPool) {
      try {
        const hashResult = await this.workerPool.dispatch<{ hash: string }, { hash: string }>(
          'perceptual_hash',
          rawCapture.buffer
        );
        if (hashResult && hashResult.hash) {
          perceptualHash = hashResult.hash;
        }
      } catch {
        // Retain controller's hash on worker fallback
      }
    }

    const capture: ScreenCapture = {
      ...rawCapture,
      perceptualHash
    };

    this.lastCapture = capture;
    return capture;
  }

  /** Records a capture obtained elsewhere (e.g. captureActiveWindow) as the latest observation. */
  public recordCapture(capture: ScreenCapture): void {
    this.lastCapture = capture;
  }

  public hasScreenChanged(newCapture: ScreenCapture): boolean {
    if (!this.lastCapture) return true;
    return this.lastCapture.perceptualHash !== newCapture.perceptualHash;
  }

  public getLastCapture(): ScreenCapture | null {
    return this.lastCapture;
  }
}
