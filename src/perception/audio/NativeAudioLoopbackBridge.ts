import { EventEmitter } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';

/**
 * 'feed' (alias 'mock') = no device; samples arrive only through pushSamples() (tests, custom sources).
 */
export type LoopbackDriverBackend = 'wasapi' | 'coreaudio' | 'pulseaudio' | 'pipewire' | 'feed' | 'mock';

export interface LoopbackDeviceConfig {
  sampleRate: number; // e.g. 16000, 44100, 48000
  channels: number; // 1 (mono), 2 (stereo)
  backend?: LoopbackDriverBackend;
  deviceIndex?: number;
  bufferSizeFrames?: number;
  /** Device name override (PulseAudio source, avfoundation device such as "BlackHole 2ch", dshow device). */
  deviceName?: string;
}

export interface AudioPacket {
  timestamp: number;
  samples: Float32Array; // interleaved when channels > 1
  sampleRate: number;
  channels: number;
  peakRms: number;
}

export interface LoopbackCommand {
  cmd: string;
  args: string[];
}

/**
 * Builds the capture command for the system-output ("what you hear") stream. Every command writes raw
 * signed 16-bit little-endian PCM to stdout. MCCA_LOOPBACK_COMMAND (whitespace-separated, no shell)
 * overrides the choice and must emit the same format.
 *  - Linux (PulseAudio / PipeWire-pulse): parec on the default sink monitor
 *  - macOS: ffmpeg avfoundation on a loopback device (BlackHole / Loopback; macOS has no built-in one)
 *  - Windows: ffmpeg dshow on a loopback device ("Stereo Mix" or virtual-audio-capturer)
 */
export function loopbackCommand(
  backend: LoopbackDriverBackend,
  cfg: { sampleRate: number; channels: number; deviceName?: string },
  env: NodeJS.ProcessEnv = process.env
): LoopbackCommand | null {
  if (env.MCCA_LOOPBACK_COMMAND) {
    const [cmd, ...args] = env.MCCA_LOOPBACK_COMMAND.trim().split(/\s+/);
    return { cmd, args };
  }
  const sr = String(cfg.sampleRate);
  const ch = String(cfg.channels);
  switch (backend) {
    case 'pulseaudio':
    case 'pipewire':
      return {
        cmd: 'parec',
        args: [`--device=${cfg.deviceName ?? '@DEFAULT_MONITOR@'}`, '--format=s16le', `--rate=${sr}`, `--channels=${ch}`, '--raw'],
      };
    case 'coreaudio':
      return {
        cmd: 'ffmpeg',
        args: ['-loglevel', 'error', '-f', 'avfoundation', '-i', `:${cfg.deviceName ?? 'BlackHole 2ch'}`, '-ac', ch, '-ar', sr, '-f', 's16le', '-'],
      };
    case 'wasapi':
      return {
        cmd: 'ffmpeg',
        args: ['-loglevel', 'error', '-f', 'dshow', '-i', `audio=${cfg.deviceName ?? 'Stereo Mix'}`, '-ac', ch, '-ar', sr, '-f', 's16le', '-'],
      };
    default:
      return null;
  }
}

/** Captures real system audio output (loopback) and emits Float32 packets. */
export class NativeAudioLoopbackBridge extends EventEmitter {
  private config: Required<Omit<LoopbackDeviceConfig, 'deviceName'>> & { deviceName?: string };
  private isCapturing: boolean = false;
  private activeBackend: LoopbackDriverBackend;
  private proc: ChildProcess | null = null;
  private pending: Buffer = Buffer.alloc(0);
  private lastPacket: AudioPacket | null = null;

  constructor(config?: Partial<LoopbackDeviceConfig>) {
    super();
    this.activeBackend = config?.backend || this.detectDefaultBackend();
    this.config = {
      sampleRate: config?.sampleRate ?? 16000,
      channels: config?.channels ?? 1,
      backend: this.activeBackend,
      deviceIndex: config?.deviceIndex ?? 0,
      bufferSizeFrames: config?.bufferSizeFrames ?? 1024,
      deviceName: config?.deviceName,
    };
  }

  private detectDefaultBackend(): LoopbackDriverBackend {
    const platform = process.platform;
    if (platform === 'win32') return 'wasapi';
    if (platform === 'darwin') return 'coreaudio';
    if (platform === 'linux') return 'pulseaudio';
    return 'feed';
  }

  private isFeedBackend(): boolean {
    return this.activeBackend === 'feed' || this.activeBackend === 'mock';
  }

  /** Starts capture. For device backends this spawns the recorder; resolves false if it cannot start. */
  public async startCapture(): Promise<boolean> {
    if (this.isCapturing) return true;
    if (!this.isFeedBackend()) {
      const cmd = loopbackCommand(this.activeBackend, this.config);
      if (!cmd) throw new Error(`No loopback capture command for backend ${this.activeBackend}.`);
      const proc = spawn(cmd.cmd, cmd.args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const ok = await new Promise<boolean>((resolve) => {
        let stderr = '';
        proc.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
        proc.once('error', (err: NodeJS.ErrnoException) => {
          this.emit('error', new Error(`Loopback capture '${cmd.cmd}' failed: ${err.code === 'ENOENT' ? 'not installed' : err.message}`));
          resolve(false);
        });
        proc.once('exit', (code) => {
          if (!this.isCapturing) {
            this.emit('error', new Error(`Loopback capture '${cmd.cmd}' exited (${code}): ${stderr.trim().slice(0, 300)}`));
            resolve(false);
          }
        });
        proc.stdout?.once('data', () => resolve(true));
        setTimeout(() => resolve(proc.exitCode === null && !proc.killed), 1500);
      });
      if (!ok) {
        proc.kill();
        return false;
      }
      this.proc = proc;
      proc.stdout?.on('data', (chunk: Buffer) => this.pushPcm16(chunk));
      proc.on('exit', () => {
        if (this.isCapturing) this.stopCapture();
      });
    }
    this.isCapturing = true;
    this.emit('capture_started', {
      backend: this.config.backend,
      sampleRate: this.config.sampleRate,
      channels: this.config.channels,
    });
    return true;
  }

  public stopCapture(): void {
    if (!this.isCapturing) return;
    this.isCapturing = false;
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
    this.pending = Buffer.alloc(0);
    this.emit('capture_stopped');
  }

  /** Feeds raw s16le PCM (from the recorder or a custom source) and emits fixed-size packets. */
  public pushPcm16(chunk: Buffer): void {
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    const bytesPerPacket = this.config.bufferSizeFrames * this.config.channels * 2;
    while (this.pending.length >= bytesPerPacket) {
      const slice = this.pending.subarray(0, bytesPerPacket);
      this.pending = this.pending.subarray(bytesPerPacket);
      const samples = new Float32Array(slice.length / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = slice.readInt16LE(i * 2) / 32768;
      this.emitPacket(samples);
    }
  }

  /** Feeds Float32 samples directly (feed backend / tests). */
  public pushSamples(samples: Float32Array): AudioPacket {
    return this.emitPacket(samples);
  }

  private emitPacket(samples: Float32Array): AudioPacket {
    let sumSquares = 0;
    for (let i = 0; i < samples.length; i++) sumSquares += samples[i] * samples[i];
    const packet: AudioPacket = {
      timestamp: Date.now(),
      samples,
      sampleRate: this.config.sampleRate,
      channels: this.config.channels,
      peakRms: samples.length ? Math.sqrt(sumSquares / samples.length) : 0,
    };
    this.lastPacket = packet;
    if (this.isCapturing) this.emit('audio_packet', packet);
    return packet;
  }

  /** Returns the most recent captured packet. Throws if nothing has been captured yet. */
  public readNativeHardwareBuffer(): AudioPacket {
    if (!this.lastPacket) {
      throw new Error('No loopback audio captured yet (start capture and wait for data, or push samples).');
    }
    return this.lastPacket;
  }

  public getStatus() {
    return {
      isCapturing: this.isCapturing,
      backend: this.config.backend,
      sampleRate: this.config.sampleRate,
      channels: this.config.channels,
      bufferSizeFrames: this.config.bufferSizeFrames,
    };
  }
}
