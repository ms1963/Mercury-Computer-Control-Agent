export type STTProviderType = 'mock' | 'whisper-local' | 'whisper-api' | 'native-os';

export interface STTConfig {
  provider?: STTProviderType;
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
  private config: Required<STTConfig>;
  private isListening: boolean = false;
  private currentUtteranceBuffer: Buffer[] = [];
  private lastVoiceTimestamp: number = 0;
  private listeners: Array<(event: TranscriptionEvent) => Promise<void> | void> = [];

  constructor(config: STTConfig = {}) {
    this.config = {
      provider: config.provider || 'mock',
      wakeWords: (config.wakeWords || ['mercury', 'hey mercury', 'mcca']).map(w => w.toLowerCase()),
      sampleRate: config.sampleRate ?? 16000,
      vadEnergyThreshold: config.vadEnergyThreshold ?? 0.02,
      silenceTimeoutMs: config.silenceTimeoutMs ?? 800,
    };
  }

  public startListening(): void {
    this.isListening = true;
    this.currentUtteranceBuffer = [];
  }

  public stopListening(): void {
    this.isListening = false;
    this.currentUtteranceBuffer = [];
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

  public processAudioChunk(chunk: Buffer): void {
    if (!this.isListening) return;

    const rms = this.calculateRMS(chunk);
    const now = Date.now();

    if (rms >= this.config.vadEnergyThreshold) {
      this.lastVoiceTimestamp = now;
      this.currentUtteranceBuffer.push(chunk);
    } else if (this.currentUtteranceBuffer.length > 0) {
      if (now - this.lastVoiceTimestamp >= this.config.silenceTimeoutMs) {
        this.finalizeUtterance();
      }
    }
  }

  public async ingestSpokenText(rawTranscript: string, isFinal: boolean = true, confidence: number = 0.95): Promise<TranscriptionEvent> {
    const lower = rawTranscript.toLowerCase().trim();
    let hasWakeWord = false;
    let cleanText = rawTranscript.trim();

    // Sort wake words by length descending so multi-word wake phrases take precedence
    const sortedWakeWords = [...this.config.wakeWords].sort((a, b) => b.length - a.length);

    for (const wake of sortedWakeWords) {
      if (lower.startsWith(wake)) {
        hasWakeWord = true;
        cleanText = rawTranscript.slice(wake.length).replace(/^[,.:\s]+/, '').trim();
        break;
      } else if (lower.includes(wake)) {
        hasWakeWord = true;
        const idx = lower.indexOf(wake);
        cleanText = (rawTranscript.slice(0, idx) + ' ' + rawTranscript.slice(idx + wake.length)).replace(/^[,.:\s]+/, '').trim();
        break;
      }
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
    this.currentUtteranceBuffer = [];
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
