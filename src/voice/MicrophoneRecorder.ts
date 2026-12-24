import { spawn, type ChildProcess } from 'node:child_process';
import { commandExists } from '../os/native/CommandRunner.ts';

export interface RecorderCommand {
  cmd: string;
  args: string[];
}

/**
 * Candidate recorders that write raw signed 16-bit little-endian mono PCM to stdout.
 * MCCA_MIC_COMMAND (whitespace-separated, no shell) overrides auto-detection; it must emit the same format.
 */
export function recorderCandidates(sampleRate: number, platform: string = process.platform): RecorderCommand[] {
  const sr = String(sampleRate);
  const sox = { cmd: 'sox', args: ['-q', '-d', '-t', 'raw', '-b', '16', '-e', 'signed-integer', '-c', '1', '-r', sr, '-'] };
  const list: RecorderCommand[] = [];
  if (platform === 'linux') {
    list.push({ cmd: 'arecord', args: ['-q', '-f', 'S16_LE', '-r', sr, '-c', '1', '-t', 'raw'] });
    list.push({ cmd: 'parec', args: ['--format=s16le', `--rate=${sr}`, '--channels=1', '--raw'] });
    list.push(sox);
    list.push({ cmd: 'ffmpeg', args: ['-loglevel', 'error', '-f', 'pulse', '-i', 'default', '-ac', '1', '-ar', sr, '-f', 's16le', '-'] });
  } else if (platform === 'darwin') {
    list.push(sox);
    list.push({ cmd: 'ffmpeg', args: ['-loglevel', 'error', '-f', 'avfoundation', '-i', ':0', '-ac', '1', '-ar', sr, '-f', 's16le', '-'] });
  } else if (platform === 'win32') {
    list.push({ cmd: 'sox', args: ['-q', '-t', 'waveaudio', 'default', '-t', 'raw', '-b', '16', '-e', 'signed-integer', '-c', '1', '-r', sr, '-'] });
  }
  return list;
}

export async function detectRecorder(sampleRate: number, env: NodeJS.ProcessEnv = process.env): Promise<RecorderCommand | null> {
  if (env.MCCA_MIC_COMMAND) {
    const [cmd, ...args] = env.MCCA_MIC_COMMAND.trim().split(/\s+/);
    return { cmd, args };
  }
  for (const c of recorderCandidates(sampleRate)) {
    if (await commandExists(c.cmd)) return c;
  }
  return null;
}

/** Streams microphone audio from an external recorder process. */
export class MicrophoneRecorder {
  private proc: ChildProcess | null = null;
  private carry: Buffer | null = null;
  private command: RecorderCommand;

  constructor(command: RecorderCommand) {
    this.command = command;
  }

  public describe(): string {
    return `${this.command.cmd} ${this.command.args.join(' ')}`;
  }

  /** Starts recording; `onChunk` receives PCM chunks with an even byte length. */
  public start(onChunk: (pcm: Buffer) => void, onError?: (err: Error) => void): void {
    if (this.proc) return;
    const proc = spawn(this.command.cmd, this.command.args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    let stderr = '';
    proc.stderr?.on('data', (d) => {
      stderr = (stderr + d.toString()).slice(-500);
    });
    proc.stdout?.on('data', (data: Buffer) => {
      let buf = this.carry ? Buffer.concat([this.carry, data]) : data;
      this.carry = null;
      if (buf.length % 2 === 1) {
        this.carry = buf.subarray(buf.length - 1);
        buf = buf.subarray(0, buf.length - 1);
      }
      if (buf.length) onChunk(buf);
    });
    proc.on('error', (err) => onError?.(err));
    proc.on('close', (code) => {
      const wasRunning = this.proc === proc;
      this.proc = null;
      if (wasRunning && code !== 0 && code !== null) onError?.(new Error(`Recorder exited with code ${code}: ${stderr.trim()}`));
    });
  }

  public stop(): void {
    const p = this.proc;
    this.proc = null;
    p?.kill('SIGTERM');
  }

  public isRecording(): boolean {
    return this.proc !== null;
  }
}
