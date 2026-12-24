import { spawn, ChildProcess } from 'node:child_process';

export type TTSProviderType = 'mock' | 'native-os' | 'neural-cloud';

export interface TTSConfig {
  provider?: TTSProviderType;
  voiceName?: string;
  speedRate?: number; // 0.8 to 1.5, default: 1.0
  allowBargeIn?: boolean; // default: true
}

export interface SpeechUtterance {
  id: string;
  text: string;
  priority: 'normal' | 'urgent';
  spokenAt?: number;
}

/**
 * Text-To-Speech (TTS) Engine.
 * Enables MCCA to converse audibly with human operators using native OS speech synthesizers
 * or neural cloud models, with full barge-in interruption capability.
 */
export class TextToSpeechEngine {
  private config: Required<TTSConfig>;
  private isSpeakingNow: boolean = false;
  private activePlaybackProcess: ChildProcess | null = null;
  private speechQueue: SpeechUtterance[] = [];
  private history: SpeechUtterance[] = [];

  constructor(config: TTSConfig = {}) {
    this.config = {
      provider: config.provider || 'mock',
      voiceName: config.voiceName || 'default',
      speedRate: config.speedRate ?? 1.0,
      allowBargeIn: config.allowBargeIn ?? true,
    };
  }

  public isSpeaking(): boolean {
    return this.isSpeakingNow;
  }

  public getSpeechHistory(): SpeechUtterance[] {
    return [...this.history];
  }

  /**
   * Immediately stops active speech playback (Barge-In support).
   */
  public stopSpeaking(): void {
    if (this.activePlaybackProcess) {
      try {
        this.activePlaybackProcess.kill('SIGTERM');
      } catch {}
      this.activePlaybackProcess = null;
    }
    this.isSpeakingNow = false;
    this.speechQueue = [];
  }

  /**
   * Speaks the given text to the user.
   */
  public async speak(text: string, priority: 'normal' | 'urgent' = 'normal'): Promise<SpeechUtterance> {
    const utterance: SpeechUtterance = {
      id: `utt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      text: text.trim(),
      priority,
    };

    if (priority === 'urgent' && this.config.allowBargeIn) {
      this.stopSpeaking();
    }

    this.isSpeakingNow = true;
    utterance.spokenAt = Date.now();
    this.history.push(utterance);

    if (this.config.provider === 'native-os') {
      await this.speakNativeOS(utterance.text);
    } else {
      // Mock / neural simulated delay
      await new Promise(r => setTimeout(r, 20));
    }

    this.isSpeakingNow = false;
    return utterance;
  }

  private async speakNativeOS(text: string): Promise<void> {
    return new Promise((resolve) => {
      // Text is passed as an argument or environment variable, never interpolated into a shell/script.
      let command = '';
      let args: string[] = [];
      const env = { ...process.env, MCCA_TTS_TEXT: text };
      if (process.platform === 'darwin') {
        command = 'say';
        args = ['--', text];
      } else if (process.platform === 'win32') {
        command = 'powershell';
        args = ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak($env:MCCA_TTS_TEXT)'];
      } else {
        command = 'espeak';
        args = ['--', text];
      }

      try {
        const proc = spawn(command, args, { stdio: 'ignore', env });
        this.activePlaybackProcess = proc;
        proc.on('close', () => {
          this.activePlaybackProcess = null;
          resolve();
        });
        proc.on('error', () => {
          this.activePlaybackProcess = null;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }
}
