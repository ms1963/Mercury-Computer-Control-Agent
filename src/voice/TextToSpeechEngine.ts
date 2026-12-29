import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export type TTSProviderType = 'silent' | 'native-os' | 'neural-cloud';

export interface TTSConfig {
  provider?: TTSProviderType;
  voiceName?: string;
  speedRate?: number; // 0.8 to 1.5, default: 1.0
  allowBargeIn?: boolean; // default: true
  /** neural-cloud: OpenAI-compatible base URL (default MCCA_TTS_BASE_URL or https://api.openai.com/v1). */
  baseUrl?: string;
  /** neural-cloud: API key (default MCCA_TTS_API_KEY or OPENAI_API_KEY). */
  apiKey?: string;
  /** neural-cloud: model (default MCCA_TTS_MODEL or 'gpt-4o-mini-tts'). */
  model?: string;
  fetchImpl?: typeof fetch;
}

export interface SpeechUtterance {
  id: string;
  text: string;
  priority: 'normal' | 'urgent';
  spokenAt?: number;
}

/**
 * Text-To-Speech (TTS) Engine.
 * - 'native-os' (default): `say` (macOS), System.Speech (Windows), `espeak`/`espeak-ng` (Linux).
 * - 'neural-cloud': OpenAI-compatible POST /audio/speech, played with afplay/aplay/SoundPlayer.
 * - 'silent': no audio output; used by `mcca listen --no-speech`.
 * Failures (missing synthesizer, HTTP error) are thrown, never silently swallowed.
 */
export class TextToSpeechEngine {
  private config: Required<Omit<TTSConfig, 'baseUrl' | 'apiKey' | 'model' | 'fetchImpl'>>;
  private cloud: { baseUrl: string; apiKey?: string; model: string; fetchImpl: typeof fetch };
  private isSpeakingNow: boolean = false;
  private activePlaybackProcess: ChildProcess | null = null;
  private history: SpeechUtterance[] = [];

  constructor(config: TTSConfig = {}) {
    this.config = {
      provider: config.provider || 'native-os',
      voiceName: config.voiceName || 'default',
      speedRate: config.speedRate ?? 1.0,
      allowBargeIn: config.allowBargeIn ?? true,
    };
    this.cloud = {
      baseUrl: (config.baseUrl || process.env.MCCA_TTS_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      apiKey: config.apiKey || process.env.MCCA_TTS_API_KEY || process.env.OPENAI_API_KEY,
      model: config.model || process.env.MCCA_TTS_MODEL || 'gpt-4o-mini-tts',
      fetchImpl: config.fetchImpl || fetch,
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

    try {
      if (this.config.provider === 'native-os') {
        await this.speakNativeOS(utterance.text);
      } else if (this.config.provider === 'neural-cloud') {
        await this.speakNeuralCloud(utterance.text);
      } // 'silent': the utterance is only recorded in the history
    } finally {
      this.isSpeakingNow = false;
    }
    return utterance;
  }

  /** Synthesizes speech with an OpenAI-compatible /audio/speech endpoint and returns the WAV bytes. */
  public async synthesizeCloud(text: string): Promise<Buffer> {
    if (!this.cloud.apiKey) throw new Error('neural-cloud TTS needs MCCA_TTS_API_KEY or OPENAI_API_KEY');
    const voice = this.config.voiceName === 'default' ? 'alloy' : this.config.voiceName;
    const res = await this.cloud.fetchImpl(`${this.cloud.baseUrl}/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.cloud.apiKey}` },
      body: JSON.stringify({ model: this.cloud.model, voice, input: text, speed: this.config.speedRate, response_format: 'wav' }),
      // Body reads are covered too: a server that sends headers and then stalls cannot hang the task.
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`TTS request failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return Buffer.from(await res.arrayBuffer());
  }

  private async speakNeuralCloud(text: string): Promise<void> {
    const audio = await this.synthesizeCloud(text);
    const file = path.join(os.tmpdir(), `mcca-tts-${process.pid}-${Date.now()}.wav`);
    fs.writeFileSync(file, audio);
    try {
      let command: string; let args: string[];
      if (process.platform === 'darwin') { command = 'afplay'; args = [file]; }
      else if (process.platform === 'win32') { command = 'powershell'; args = ['-NoProfile', '-Command', '(New-Object Media.SoundPlayer $env:MCCA_TTS_FILE).PlaySync()']; }
      else { command = 'aplay'; args = ['-q', file]; }
      await this.runPlayback(command, args, { ...process.env, MCCA_TTS_FILE: file });
    } finally {
      try { fs.unlinkSync(file); } catch {}
    }
  }

  private runPlayback(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
    return new Promise((resolve, reject) => {
      const proc = spawn(command, args, { stdio: 'ignore', env });
      this.activePlaybackProcess = proc;
      proc.on('close', (code, signal) => {
        this.activePlaybackProcess = null;
        if (code === 0 || signal) resolve();
        else reject(new Error(`${command} exited with code ${code}`));
      });
      proc.on('error', (e) => {
        this.activePlaybackProcess = null;
        reject(new Error(`Speech output '${command}' unavailable: ${e.message}`));
      });
    });
  }

  private async speakNativeOS(text: string): Promise<void> {
    // Text is passed as an argument or environment variable, never interpolated into a shell/script.
    const env = { ...process.env, MCCA_TTS_TEXT: text };
    if (process.platform === 'darwin') return this.runPlayback('say', ['--', text], env);
    if (process.platform === 'win32') {
      return this.runPlayback('powershell', ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak($env:MCCA_TTS_TEXT)'], env);
    }
    try {
      await this.runPlayback('espeak', ['--', text], env);
    } catch (e) {
      if (!/unavailable/.test((e as Error).message)) throw e;
      await this.runPlayback('espeak-ng', ['--', text], env);
    }
  }
}
