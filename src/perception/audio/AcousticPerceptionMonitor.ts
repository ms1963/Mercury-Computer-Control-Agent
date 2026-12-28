import { EventEmitter } from 'node:events';

export type AcousticEventType = 'CHIME_SUCCESS' | 'ERROR_ALERT' | 'WARNING_BEEP' | 'VOIP_RING' | 'KEYBOARD_TYPING' | 'SILENCE';

export interface AcousticEvent {
  timestamp: number;
  type: AcousticEventType;
  confidence: number;
  energyDb: number;
  dominantFrequencyHz: number;
  durationMs: number;
}

export class AcousticPerceptionMonitor extends EventEmitter {
  private isListening: boolean = false;
  private recentEvents: AcousticEvent[] = [];

  constructor() {
    super();
  }

  public startListening(): void {
    this.isListening = true;
    this.emit('listening_started');
  }

  public stopListening(): void {
    this.isListening = false;
    this.emit('listening_stopped');
  }

  public processAudioBuffer(samples: Float32Array, sampleRate: number = 44100): AcousticEvent {
    if (!this.isListening) {
      throw new Error('AcousticPerceptionMonitor is not active.');
    }

    // Calculate RMS energy
    let sumSquares = 0;
    let zeroCrossings = 0;
    for (let i = 0; i < samples.length; i++) {
      sumSquares += samples[i] * samples[i];
      if (i > 0 && ((samples[i] >= 0 && samples[i - 1] < 0) || (samples[i] < 0 && samples[i - 1] >= 0))) {
        zeroCrossings++;
      }
    }

    const rms = Math.sqrt(sumSquares / (samples.length || 1));
    const energyDb = 20 * Math.log10(Math.max(rms, 1e-5));
    const dominantFreq = (zeroCrossings * sampleRate) / (2 * samples.length);
    const durationMs = Math.round((samples.length / sampleRate) * 1000);

    let eventType: AcousticEventType = 'SILENCE';
    let confidence = 0.5;

    if (energyDb > -40) {
      if (dominantFreq > 1200 && dominantFreq < 2500) {
        // High crisp chime
        eventType = 'CHIME_SUCCESS';
        confidence = 0.92;
      } else if (dominantFreq > 400 && dominantFreq <= 1000) {
        // Warning or error buzz
        eventType = 'ERROR_ALERT';
        confidence = 0.88;
      } else if (dominantFreq > 2500) {
        eventType = 'WARNING_BEEP';
        confidence = 0.85;
      } else {
        eventType = 'KEYBOARD_TYPING';
        confidence = 0.75;
      }
    }

    const event: AcousticEvent = {
      timestamp: Date.now(),
      type: eventType,
      confidence,
      energyDb: Math.round(energyDb * 10) / 10,
      dominantFrequencyHz: Math.round(dominantFreq),
      durationMs
    };

    if (eventType !== 'SILENCE') {
      this.recentEvents.push(event);
      if (this.recentEvents.length > 50) this.recentEvents.shift();
      this.emit('acoustic_event', event);
    }

    return event;
  }

  public getRecentEvents(): AcousticEvent[] {
    return [...this.recentEvents];
  }

  public clearHistory(): void {
    this.recentEvents = [];
  }
}
