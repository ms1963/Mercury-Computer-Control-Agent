import { EventEmitter } from 'node:events';
import type { NativeAudioLoopbackBridge, AudioPacket } from './NativeAudioLoopbackBridge.ts';
import type { SpeechToTextEngine, TranscriptionEvent } from '../../voice/SpeechToTextEngine.ts';
import { WhisperApiTranscriber, type Transcriber } from '../../voice/WhisperTranscriber.ts';

export interface LoopbackWhisperConfig {
  targetSampleRate?: number; // default 16000 for Whisper
  vadThreshold?: number;     // RMS threshold for voice detection
  minSpeechDurationMs?: number;
  /** Speech-to-text backend; defaults to WhisperApiTranscriber.fromEnv() (MCCA_STT_* / OPENAI_API_KEY). */
  transcriber?: Transcriber | null;
}

export class LoopbackWhisperBridge extends EventEmitter {
  private loopbackBridge: NativeAudioLoopbackBridge;
  private sttEngine: SpeechToTextEngine;
  private config: Required<Omit<LoopbackWhisperConfig, 'transcriber'>>;
  private transcriber: Transcriber | null;
  private speechSampleRate = 16000;
  private inFlight = false;
  private isPipelineActive: boolean = false;
  private speechFrames: Buffer[] = [];
  private speechStartTime: number = 0;

  constructor(
    loopbackBridge: NativeAudioLoopbackBridge,
    sttEngine: SpeechToTextEngine,
    config: LoopbackWhisperConfig = {}
  ) {
    super();
    this.loopbackBridge = loopbackBridge;
    this.sttEngine = sttEngine;
    this.config = {
      targetSampleRate: config.targetSampleRate ?? 16000,
      vadThreshold: config.vadThreshold ?? 0.015,
      minSpeechDurationMs: config.minSpeechDurationMs ?? 200,
    };
    this.transcriber = config.transcriber !== undefined ? config.transcriber : WhisperApiTranscriber.fromEnv();

    // Forward transcripts from STT engine
    this.sttEngine.onTranscript((event: TranscriptionEvent) => {
      this.emit('transcription', event);
    });
  }

  public async startPipeline(): Promise<boolean> {
    if (this.isPipelineActive) return true;
    this.isPipelineActive = true;

    this.sttEngine.startListening();
    this.loopbackBridge.on('audio_packet', this.handleAudioPacket);
    await this.loopbackBridge.startCapture();

    this.emit('pipeline_started');
    return true;
  }

  public stopPipeline(): void {
    if (!this.isPipelineActive) return;
    this.loopbackBridge.off('audio_packet', this.handleAudioPacket);
    this.loopbackBridge.stopCapture();
    this.sttEngine.stopListening();
    this.isPipelineActive = false;
    this.emit('pipeline_stopped');
  }

  private handleAudioPacket = async (packet: AudioPacket): Promise<void> => {
    if (!this.isPipelineActive) return;

    // Down-mix to mono and convert to 16-bit PCM
    const mono = packet.channels > 1 ? this.downmix(packet.samples, packet.channels) : packet.samples;
    const pcmChunk = this.convertFloat32ToPCM16(mono);
    this.speechSampleRate = packet.sampleRate;

    // Feed to VAD / STT engine
    this.sttEngine.processAudioChunk(pcmChunk);

    // Energy VAD: collect speech frames, transcribe when the utterance ends (silence after speech)
    if (packet.peakRms >= this.config.vadThreshold) {
      if (this.speechStartTime === 0) {
        this.speechStartTime = Date.now();
      }
      this.speechFrames.push(pcmChunk);
    } else if (this.speechFrames.length > 0) {
      const long = Date.now() - this.speechStartTime >= this.config.minSpeechDurationMs;
      if (long && !this.inFlight) {
        try {
          await this.dispatchWhisperInference();
        } catch (err) {
          this.emit('error', err);
        }
      } else if (!long) {
        this.speechFrames = [];
        this.speechStartTime = 0;
      }
    }
  };

  private downmix(samples: Float32Array, channels: number): Float32Array {
    const out = new Float32Array(Math.floor(samples.length / channels));
    for (let i = 0; i < out.length; i++) {
      let sum = 0;
      for (let c = 0; c < channels; c++) sum += samples[i * channels + c];
      out[i] = sum / channels;
    }
    return out;
  }

  /**
   * Transcribes the collected speech frames with the configured transcriber.
   * `injectedText` bypasses transcription (text from another recogniser, or tests).
   * Throws when there is no transcriber - no text is ever invented.
   */
  public async dispatchWhisperInference(injectedText?: string): Promise<TranscriptionEvent> {
    const frames = this.speechFrames;
    this.speechFrames = [];
    this.speechStartTime = 0;
    let transcript = injectedText;
    let confidence = 1.0;
    if (transcript === undefined) {
      if (!this.transcriber) {
        throw new Error('LoopbackWhisperBridge: no transcriber configured (set MCCA_STT_BASE_URL / MCCA_STT_API_KEY or pass one).');
      }
      if (frames.length === 0) throw new Error('LoopbackWhisperBridge: no speech captured to transcribe.');
      this.inFlight = true;
      try {
        transcript = (await this.transcriber.transcribe(Buffer.concat(frames), this.speechSampleRate)).trim();
      } finally {
        this.inFlight = false;
      }
      confidence = 0.9; // Whisper-compatible APIs do not return a calibrated confidence
    }

    const event = await this.sttEngine.ingestSpokenText(transcript, true, confidence);
    this.emit('whisper_transcription', event);
    return event;
  }

  public convertFloat32ToPCM16(floatSamples: Float32Array): Buffer {
    const pcmBuffer = Buffer.alloc(floatSamples.length * 2);
    for (let i = 0; i < floatSamples.length; i++) {
      const s = Math.max(-1, Math.min(1, floatSamples[i]));
      const val = s < 0 ? s * 0x8000 : s * 0x7fff;
      pcmBuffer.writeInt16LE(Math.floor(val), i * 2);
    }
    return pcmBuffer;
  }

  public isActive(): boolean {
    return this.isPipelineActive;
  }
}
