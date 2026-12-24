/** Speech-to-text over any OpenAI-compatible /audio/transcriptions endpoint (OpenAI, Groq, local whisper servers). */
export interface Transcriber {
  readonly name: string;
  transcribe(pcm16Mono: Buffer, sampleRate: number): Promise<string>;
}

export interface WhisperApiConfig {
  baseUrl?: string; // default https://api.openai.com/v1
  apiKey?: string;
  model?: string; // default whisper-1
  language?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Wraps raw signed 16-bit little-endian mono PCM in a WAV container. */
export function pcmToWav(pcm: Buffer, sampleRate: number, channels = 1): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export class WhisperApiTranscriber implements Transcriber {
  public readonly name: string;
  private cfg: Required<Omit<WhisperApiConfig, 'language' | 'apiKey'>> & { language?: string; apiKey?: string };

  constructor(config: WhisperApiConfig = {}) {
    this.cfg = {
      baseUrl: (config.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      apiKey: config.apiKey,
      model: config.model || 'whisper-1',
      language: config.language,
      timeoutMs: config.timeoutMs ?? 60000,
      fetchImpl: config.fetchImpl || fetch,
    };
    this.name = `whisper-api (${this.cfg.model} @ ${this.cfg.baseUrl})`;
  }

  /** Builds a transcriber from MCCA_STT_* environment variables; null when no endpoint/key is configured. */
  public static fromEnv(env: NodeJS.ProcessEnv = process.env): WhisperApiTranscriber | null {
    const baseUrl = env.MCCA_STT_BASE_URL;
    const apiKey = env.MCCA_STT_API_KEY || env.OPENAI_API_KEY;
    if (!baseUrl && !apiKey) return null;
    return new WhisperApiTranscriber({ baseUrl, apiKey, model: env.MCCA_STT_MODEL, language: env.MCCA_STT_LANGUAGE });
  }

  public async transcribe(pcm16Mono: Buffer, sampleRate: number): Promise<string> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(pcmToWav(pcm16Mono, sampleRate))], { type: 'audio/wav' }), 'utterance.wav');
    form.append('model', this.cfg.model);
    form.append('response_format', 'json');
    if (this.cfg.language) form.append('language', this.cfg.language);
    const headers: Record<string, string> = {};
    if (this.cfg.apiKey) headers.Authorization = `Bearer ${this.cfg.apiKey}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs);
    try {
      const res = await this.cfg.fetchImpl(`${this.cfg.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers,
        body: form,
        signal: ctrl.signal,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`Transcription failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
      try {
        return String(JSON.parse(text).text ?? '').trim();
      } catch {
        return text.trim();
      }
    } finally {
      clearTimeout(timer);
    }
  }
}
