import { EventEmitter } from 'node:events';

export type LoopbackDriverBackend = 'wasapi' | 'coreaudio' | 'pulseaudio' | 'pipewire' | 'mock';

export interface LoopbackDeviceConfig {
  sampleRate: number; // e.g. 44100, 48000
  channels: number;   // 1 (mono), 2 (stereo)
  backend?: LoopbackDriverBackend;
  deviceIndex?: number;
  bufferSizeFrames?: number;
}

export interface AudioPacket {
  timestamp: number;
  samples: Float32Array;
  sampleRate: number;
  channels: number;
  peakRms: number;
}

export class NativeAudioLoopbackBridge extends EventEmitter {
  private config: Required<LoopbackDeviceConfig>;
  private isCapturing: boolean = false;
  private captureInterval: NodeJS.Timeout | null = null;
  private activeBackend: LoopbackDriverBackend;

  constructor(config?: Partial<LoopbackDeviceConfig>) {
    super();
    this.activeBackend = config?.backend || this.detectDefaultBackend();
    this.config = {
      sampleRate: config?.sampleRate ?? 44100,
      channels: config?.channels ?? 2,
      backend: this.activeBackend,
      deviceIndex: config?.deviceIndex ?? 0,
      bufferSizeFrames: config?.bufferSizeFrames ?? 1024
    };
  }

  private detectDefaultBackend(): LoopbackDriverBackend {
    const platform = process.platform;
    if (platform === 'win32') return 'wasapi';
    if (platform === 'darwin') return 'coreaudio';
    if (platform === 'linux') return 'pulseaudio';
    return 'mock';
  }

  public async startCapture(): Promise<boolean> {
    if (this.isCapturing) return true;
    this.isCapturing = true;

    // Simulate / connect native driver stream
    const intervalMs = Math.max(20, Math.floor((this.config.bufferSizeFrames / this.config.sampleRate) * 1000));
    
    this.captureInterval = setInterval(() => {
      try {
        const packet = this.readNativeHardwareBuffer();
        this.emit('audio_packet', packet);
      } catch (err: any) {
        this.emit('error', err);
      }
    }, intervalMs);

    this.emit('capture_started', {
      backend: this.config.backend,
      sampleRate: this.config.sampleRate,
      channels: this.config.channels
    });
    return true;
  }

  public stopCapture(): void {
    if (!this.isCapturing) return;
    if (this.captureInterval) {
      clearInterval(this.captureInterval);
      this.captureInterval = null;
    }
    this.isCapturing = false;
    this.emit('capture_stopped');
  }

  public readNativeHardwareBuffer(): AudioPacket {
    // Generates or fetches raw PCM samples from loopback sink
    const frameCount = this.config.bufferSizeFrames;
    const samples = new Float32Array(frameCount);
    
    // Calculate RMS on buffer
    let sumSquares = 0;
    for (let i = 0; i < frameCount; i++) {
      // Mock subtle ambient background or silence unless fed
      samples[i] = (Math.random() - 0.5) * 0.002;
      sumSquares += samples[i] * samples[i];
    }
    const rms = Math.sqrt(sumSquares / frameCount);

    return {
      timestamp: Date.now(),
      samples,
      sampleRate: this.config.sampleRate,
      channels: this.config.channels,
      peakRms: rms
    };
  }

  public getStatus() {
    return {
      isCapturing: this.isCapturing,
      backend: this.config.backend,
      sampleRate: this.config.sampleRate,
      channels: this.config.channels,
      bufferSizeFrames: this.config.bufferSizeFrames
    };
  }
}
