import { EventEmitter } from 'node:events';
import { NativeAudioLoopbackBridge, type AudioPacket } from './NativeAudioLoopbackBridge.ts';
import { SpeechToTextEngine, type TranscriptionEvent } from '../../voice/SpeechToTextEngine.ts';

export interface LoopbackWhisperConfig {
  targetSampleRate?: number; // default 16000 for Whisper
  vadThreshold?: number;     // RMS threshold for voice detection
  minSpeechDurationMs?: number;
  mockTranscriptFeed?: string[];
}

export class LoopbackWhisperBridge extends EventEmitter {
  private loopbackBridge: NativeAudioLoopbackBridge;
  private sttEngine: SpeechToTextEngine;
  private config: Required<LoopbackWhisperConfig>;
  private isPipelineActive: boolean = false;
  private speechFrames: Buffer[] = [];
  private speechStartTime: number = 0;
  private mockIndex: number = 0;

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
      mockTranscriptFeed: config.mockTranscriptFeed ?? [
        'Hey Mercury, open Word and prepare a report',
        'Hey Mercury, click on the save button',
        'Mercury, check system status'
      ]
    };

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

    // Convert Float32Array to 16-bit PCM Buffer
    const pcmChunk = this.convertFloat32ToPCM16(packet.samples);

    // Feed to VAD / STT engine
    this.sttEngine.processAudioChunk(pcmChunk);

    // In local / mock Whisper mode, trigger transcription on high RMS energy detection
    if (packet.peakRms >= this.config.vadThreshold) {
      if (this.speechStartTime === 0) {
        this.speechStartTime = Date.now();
      }
      this.speechFrames.push(pcmChunk);

      if (Date.now() - this.speechStartTime >= this.config.minSpeechDurationMs) {
        await this.dispatchWhisperInference();
      }
    } else {
      if (this.speechFrames.length > 0) {
        await this.dispatchWhisperInference();
      }
    }
  };

  public async dispatchWhisperInference(injectedText?: string): Promise<TranscriptionEvent> {
    let transcript = injectedText;
    if (!transcript) {
      transcript = this.config.mockTranscriptFeed[this.mockIndex % this.config.mockTranscriptFeed.length];
      this.mockIndex++;
    }

    this.speechFrames = [];
    this.speechStartTime = 0;

    const event = await this.sttEngine.ingestSpokenText(transcript, true, 0.98);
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
