import { SpeechToTextEngine } from './SpeechToTextEngine.ts';
import type { TranscriptionEvent } from './SpeechToTextEngine.ts';
import { TextToSpeechEngine } from './TextToSpeechEngine.ts';
import type { SpeechUtterance } from './TextToSpeechEngine.ts';

export interface VoiceDialogTurn {
  id: string;
  speaker: 'user' | 'agent';
  transcript: string;
  timestamp: number;
}

export interface VoiceBridgeConfig {
  autoSpeakStatusUpdates?: boolean;
  wakeWordRequired?: boolean;
  voiceTone?: 'professional' | 'concise' | 'friendly';
}

export class ConversationalVoiceBridge {
  private stt: SpeechToTextEngine;
  private tts: TextToSpeechEngine;
  private config: Required<VoiceBridgeConfig>;
  private dialogHistory: VoiceDialogTurn[] = [];
  private isMuted: boolean = false;
  // biome-ignore lint/suspicious/noConfusingVoidType: handlers may return nothing
  private userCommandHandlers: Array<(command: string) => Promise<string | void>> = [];

  constructor(
    stt?: SpeechToTextEngine,
    tts?: TextToSpeechEngine,
    config: VoiceBridgeConfig = {}
  ) {
    this.stt = stt || new SpeechToTextEngine();
    this.tts = tts || new TextToSpeechEngine();
    this.config = {
      autoSpeakStatusUpdates: config.autoSpeakStatusUpdates ?? true,
      wakeWordRequired: config.wakeWordRequired ?? false,
      voiceTone: config.voiceTone || 'professional',
    };

    this.initializeBridge();
  }

  private initializeBridge(): void {
    this.stt.onTranscript(async (event: TranscriptionEvent) => {
      if (this.isMuted || !event.isFinal || !event.text) return;

      if (this.config.wakeWordRequired && !event.hasWakeWord) {
        return;
      }

      if (this.tts.isSpeaking()) {
        this.tts.stopSpeaking();
      }

      this.recordTurn('user', event.text);

      for (const handler of this.userCommandHandlers) {
        try {
          const response = await handler(event.text);
          if (response && typeof response === 'string') {
            await this.say(response);
          }
        } catch (err: any) {
          try {
            await this.say(`Sorry, I encountered an error: ${err.message || 'unknown error'}`);
          } catch (ttsErr: any) {
            console.error(`[MCCA Voice] ${err.message || err}; speech output also failed: ${ttsErr.message}`);
          }
        }
      }
    });
  }

  // biome-ignore lint/suspicious/noConfusingVoidType: handlers may return nothing
  public onUserCommand(handler: (command: string) => Promise<string | void>): () => void {
    this.userCommandHandlers.push(handler);
    return () => {
      this.userCommandHandlers = this.userCommandHandlers.filter(h => h !== handler);
    };
  }

  public async say(text: string, priority: 'normal' | 'urgent' = 'normal'): Promise<SpeechUtterance> {
    this.recordTurn('agent', text);
    return await this.tts.speak(text, priority);
  }

  public mute(): void {
    this.isMuted = true;
    this.stt.stopListening();
    this.tts.stopSpeaking();
  }

  public unmute(): void {
    this.isMuted = false;
    this.stt.startListening();
  }

  public isVoiceActive(): boolean {
    return !this.isMuted && this.stt.isActive();
  }

  public getDialogHistory(): VoiceDialogTurn[] {
    return [...this.dialogHistory];
  }

  public getSTT(): SpeechToTextEngine {
    return this.stt;
  }

  public getTTS(): TextToSpeechEngine {
    return this.tts;
  }

  private recordTurn(speaker: 'user' | 'agent', transcript: string): void {
    this.dialogHistory.push({
      id: `turn_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      speaker,
      transcript,
      timestamp: Date.now(),
    });
  }
}
