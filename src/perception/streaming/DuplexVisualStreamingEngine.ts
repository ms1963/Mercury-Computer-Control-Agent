import { EventEmitter } from 'node:events';

export interface VisualFrameToken {
  frameId: number;
  timestamp: number;
  isKeyframe: boolean;
  deltaScore: number;
  width: number;
  height: number;
  compressedPayload: string; // Base64 or tokenized vector
  dirtyRegions: Array<{ x: number; y: number; width: number; height: number }>;
}

export interface StreamingConfig {
  targetFps: number;
  keyframeIntervalMs: number;
  motionSensitivity: number; // 0.0 to 1.0
  bargeInThreshold: number;  // abrupt visual change triggering mid-trajectory abort
}

export class DuplexVisualStreamingEngine extends EventEmitter {
  private config: StreamingConfig;
  private isStreaming: boolean = false;
  private frameCounter: number = 0;
  private lastKeyframeTime: number = 0;
  private previousFrameHash: string = '';
  private streamIntervalTimer: NodeJS.Timeout | null = null;
  private currentEffectiveFps: number;

  constructor(config?: Partial<StreamingConfig>) {
    super();
    this.config = {
      targetFps: config?.targetFps ?? 30,
      keyframeIntervalMs: config?.keyframeIntervalMs ?? 1000,
      motionSensitivity: config?.motionSensitivity ?? 0.05,
      bargeInThreshold: config?.bargeInThreshold ?? 0.65
    };
    this.currentEffectiveFps = this.config.targetFps;
  }

  public startStream(frameProvider: () => { base64: string; width: number; height: number; hash: string }): void {
    if (this.isStreaming) return;
    this.isStreaming = true;
    this.frameCounter = 0;
    this.lastKeyframeTime = Date.now();

    const intervalMs = Math.floor(1000 / this.config.targetFps);
    this.streamIntervalTimer = setInterval(() => {
      try {
        const frameData = frameProvider();
        this.processNextFrame(frameData);
      } catch (err: any) {
        this.emit('error', err);
      }
    }, intervalMs);

    this.emit('stream_started', { fps: this.config.targetFps });
  }

  public stopStream(): void {
    if (!this.isStreaming) return;
    if (this.streamIntervalTimer) {
      clearInterval(this.streamIntervalTimer);
      this.streamIntervalTimer = null;
    }
    this.isStreaming = false;
    this.emit('stream_stopped', { totalFrames: this.frameCounter });
  }

  public processNextFrame(frame: { base64: string; width: number; height: number; hash: string }): VisualFrameToken {
    this.frameCounter++;
    const now = Date.now();
    const timeSinceLastKeyframe = now - this.lastKeyframeTime;

    const deltaScore = this.computeDelta(this.previousFrameHash, frame.hash);
    const isKeyframe = this.frameCounter === 1 || timeSinceLastKeyframe >= this.config.keyframeIntervalMs || deltaScore > 0.8;

    if (isKeyframe) {
      this.lastKeyframeTime = now;
    }

    // Adapt FPS based on motion energy
    if (deltaScore < this.config.motionSensitivity) {
      this.currentEffectiveFps = Math.max(10, Math.floor(this.config.targetFps * 0.4)); // idle slowdown
    } else {
      this.currentEffectiveFps = this.config.targetFps;
    }

    // Check for barge-in abrupt UI interrupt (modal opened, crash dialog, sudden screen wipe)
    if (deltaScore >= this.config.bargeInThreshold && this.frameCounter > 1) {
      this.emit('visual_barge_in', {
        frameId: this.frameCounter,
        deltaScore,
        message: 'Abrupt screen change detected. Interrupted in-flight trajectory.'
      });
    }

    const token: VisualFrameToken = {
      frameId: this.frameCounter,
      timestamp: now,
      isKeyframe,
      deltaScore,
      width: frame.width,
      height: frame.height,
      compressedPayload: isKeyframe ? frame.base64 : `delta:${deltaScore.toFixed(4)}:${frame.hash.substring(0, 8)}`,
      dirtyRegions: deltaScore > 0 ? [{ x: 0, y: 0, width: frame.width, height: frame.height }] : []
    };

    this.previousFrameHash = frame.hash;
    this.emit('frame_token', token);
    return token;
  }

  public computeDelta(hashA: string, hashB: string): number {
    if (!hashA || !hashB) return 1.0;
    if (hashA === hashB) return 0.0;
    let diff = 0;
    const len = Math.min(hashA.length, hashB.length);
    for (let i = 0; i < len; i++) {
      if (hashA[i] !== hashB[i]) diff++;
    }
    return diff / len;
  }

  public getStats() {
    return {
      isStreaming: this.isStreaming,
      framesProcessed: this.frameCounter,
      effectiveFps: this.currentEffectiveFps
    };
  }
}
