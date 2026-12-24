import type { Transcriber } from './WhisperTranscriber.ts';

/** 'text' = transcripts are pushed in via ingestSpokenText(); 'whisper-api' = microphone audio is transcribed. */
export type STTProviderType = 'text' | 'whisper-api';

export interface STTConfig {
  provider?: STTProviderType;
  /** Required for audio input: turns finished utterances (PCM) into text. */
  transcriber?: Transcriber;
  /** Utterances shorter than this are ignored (ms). Default 300. */
  minUtteranceMs?: number;
  /** Utterances are cut after this length (ms). Default 30000. */
  maxUtteranceMs?: number;
  wakeWords?: string[];
  sampleRate?: number;
  vadEnergyThreshold?: number;
  silenceTimeoutMs?: number;
}

export interface TranscriptionEvent {
  text: string;
  isFinal: boolean;
  confidence: number;
  hasWakeWord: boolean;
  timestamp: number;
}

export class SpeechToTextEngine {
  private config: Required<Omit<STTConfig, 'transcriber'>>;
  private transcriber?: Transcriber;
  private bufferedBytes = 0;
  private errorListeners: Array<(err: Error) => void> = [];
  private pending: Promise<void> = Promise.resolve();
  private isListening: boolean = false;
  private currentUtteranceBuffer: Buffer[] = [];
  private lastVoiceTimestamp: number = 0;
  private listeners: Array<(event: TranscriptionEvent) => Promise<void> | void> = [];

  constructor(config: STTConfig = {}) {
    this.transcriber = config.transcriber;
    this.config = {
      provider: config.provider || (config.transcriber ? 'whisper-api' : 'text'),
      minUtteranceMs: config.minUtteranceMs ?? 300,
      maxUtteranceMs: config.maxUtteranceMs ?? 30000,
      wakeWords: (config.wakeWords || ['mercury', 'hey mercury', 'mcca']).map(w => w.toLowerCase()),
      sampleRate: config.sampleRate ?? 16000,
      vadEnergyThreshold: config.vadEnergyThreshold ?? 0.02,
      silenceTimeoutMs: config.silenceTimeoutMs ?? 800,
    };
  }

  public startListening(): void {
    this.isListening = true;
    this.currentUtteranceBuffer = [];
    this.bufferedBytes = 0;
  }

  public stopListening(): void {
    this.isListening = false;
    this.currentUtteranceBuffer = [];
    this.bufferedBytes = 0;
  }

  public isActive(): boolean {
    return this.isListening;
  }

  public onTranscript(listener: (event: TranscriptionEvent) => Promise<void> | void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  public onError(listener: (err: Error) => void): void {
    this.errorListeners.push(listener);
  }

  public hasTranscriber(): boolean {
    return !!this.transcriber;
  }

  /** Resolves when all utterances handed to the transcriber so far have been processed. */
  public async flush(): Promise<void> {
    await this.pending;
  }

  /**
   * Feeds raw 16-bit mono PCM. Energy-based voice activity detection groups speech into utterances;
   * after `silenceTimeoutMs` of silence the utterance is transcribed and dispatched like typed text.
   */
  public processAudioChunk(chunk: Buffer): void {
    if (!this.isListening) return;

    const rms = this.calculateRMS(chunk);
    const now = Date.now();
    const bytesPerMs = (this.config.sampleRate * 2) / 1000;

    if (rms >= this.config.vadEnergyThreshold) {
      this.lastVoiceTimestamp = now;
      this.currentUtteranceBuffer.push(chunk);
      this.bufferedBytes += chunk.length;
      if (this.bufferedBytes / bytesPerMs >= this.config.maxUtteranceMs) this.finalizeUtterance();
    } else if (this.currentUtteranceBuffer.length > 0) {
      // keep trailing silence so word endings are not clipped
      this.currentUtteranceBuffer.push(chunk);
      this.bufferedBytes += chunk.length;
      if (now - this.lastVoiceTimestamp >= this.config.silenceTimeoutMs) {
        this.finalizeUtterance();
      }
    }
  }

  public async ingestSpokenText(rawTranscript: string, isFinal: boolean = true, confidence: number = 0.95): Promise<TranscriptionEvent> {
    let hasWakeWord = false;
    let cleanText = rawTranscript.trim();

    // Sort wake words by length descending so multi-word wake phrases take precedence
    const sortedWakeWords = [...this.config.wakeWords].sort((a, b) => b.length - a.length);

    for (const wake of sortedWakeWords) {
      // Whole words only: "mercury" must not match inside "mercurybank".
      const match = new RegExp(`(^|[^\\p{L}\\p{N}])${wake.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').exec(cleanText);
      if (!match) continue;
      hasWakeWord = true;
      const start = match.index + match[1].length;
      const end = match.index + match[0].length;
      cleanText = `${cleanText.slice(0, start)} ${cleanText.slice(end)}`.replace(/^[,.:;!?\s]+/, '').replace(/\s+/g, ' ').trim();
      break;
    }

    const event: TranscriptionEvent = {
      text: cleanText,
      isFinal,
      confidence,
      hasWakeWord,
      timestamp: Date.now(),
    };

    for (const listener of this.listeners) {
      await listener(event);
    }

    return event;
  }

  private finalizeUtterance(): void {
    const pcm = Buffer.concat(this.currentUtteranceBuffer);
    this.currentUtteranceBuffer = [];
    this.bufferedBytes = 0;
    const durationMs = pcm.length / ((this.config.sampleRate * 2) / 1000);
    if (!this.transcriber || durationMs < this.config.minUtteranceMs) return;
    const transcriber = this.transcriber;
    this.pending = this.pending.then(async () => {
      try {
        const text = await transcriber.transcribe(pcm, this.config.sampleRate);
        if (text) await this.ingestSpokenText(text, true, 0.9);
      } catch (err: any) {
        for (const l of this.errorListeners) l(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private calculateRMS(buffer: Buffer): number {
    if (buffer.length < 2) return 0;
    let sum = 0;
    const sampleCount = Math.floor(buffer.length / 2);
    for (let i = 0; i < buffer.length - 1; i += 2) {
      const sample = buffer.readInt16LE(i) / 32768.0;
      sum += sample * sample;
    }
    return Math.sqrt(sum / sampleCount);
  }
}
