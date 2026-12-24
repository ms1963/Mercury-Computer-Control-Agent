/** Turns texts into dense vectors for semantic search. */
export interface EmbeddingProvider {
  readonly name: string;
  embed(texts: string[]): Promise<number[][]>;
}

export interface OpenAIEmbeddingsConfig {
  baseUrl?: string; // default https://api.openai.com/v1 (Ollama: http://localhost:11434/v1)
  apiKey?: string;
  model?: string; // default text-embedding-3-small
  timeoutMs?: number;
  batchSize?: number;
  fetchImpl?: typeof fetch;
}

/** Any OpenAI-compatible POST /embeddings endpoint (OpenAI, OpenRouter, Ollama, LM Studio, vLLM, ...). */
export class OpenAICompatibleEmbeddings implements EmbeddingProvider {
  public readonly name: string;
  private baseUrl: string;
  private apiKey?: string;
  private model: string;
  private timeoutMs: number;
  private batchSize: number;
  private fetchImpl: typeof fetch;

  constructor(cfg: OpenAIEmbeddingsConfig = {}) {
    this.baseUrl = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '').replace(/\/embeddings$/, '');
    this.apiKey = cfg.apiKey;
    this.model = cfg.model || 'text-embedding-3-small';
    this.timeoutMs = cfg.timeoutMs ?? 30000;
    this.batchSize = cfg.batchSize ?? 64;
    this.fetchImpl = cfg.fetchImpl || fetch;
    this.name = `embeddings (${this.model} @ ${this.baseUrl})`;
  }

  /** MCCA_EMBEDDINGS_BASE_URL / MCCA_EMBEDDINGS_API_KEY (or OPENAI_API_KEY) / MCCA_EMBEDDINGS_MODEL; null if unset. */
  public static fromEnv(env: NodeJS.ProcessEnv = process.env): OpenAICompatibleEmbeddings | null {
    const baseUrl = env.MCCA_EMBEDDINGS_BASE_URL;
    const apiKey = env.MCCA_EMBEDDINGS_API_KEY || env.OPENAI_API_KEY;
    if (!baseUrl && !apiKey) return null;
    return new OpenAICompatibleEmbeddings({ baseUrl, apiKey, model: env.MCCA_EMBEDDINGS_MODEL });
  }

  public async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += this.batchSize) {
      out.push(...(await this.embedBatch(texts.slice(i, i + this.batchSize))));
    }
    return out;
  }

  private async embedBatch(input: string[]): Promise<number[][]> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/embeddings`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: this.model, input }),
        signal: ctrl.signal,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`Embedding request failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
      const data = JSON.parse(text)?.data;
      if (!Array.isArray(data) || data.length !== input.length) throw new Error('Embedding response has an unexpected shape');
      return [...data].sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0)).map((d: any) => d.embedding as number[]);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  if (a.length !== b.length) return 0; // vectors from different embedding spaces are not comparable
  const n = a.length;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}
