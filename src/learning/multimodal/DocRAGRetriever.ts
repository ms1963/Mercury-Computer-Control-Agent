import { cosine, type EmbeddingProvider } from '../embeddings/EmbeddingProvider.ts';

export type RetrievalMethod = 'embedding' | 'lexical';

export interface DocumentChunk {
  chunkId: string;
  docId: string;
  title: string;
  section: string;
  text: string;
  termVector: Map<string, number>;
  /** Dense vector when an embedding provider is configured and the call succeeded. */
  embedding?: number[];
}

export interface DocRAGSearchResult {
  chunk: DocumentChunk;
  score: number;
  extractedSOPSteps: string[];
  /** How this result was ranked: semantic embeddings, or the lexical (TF-IDF cosine) fallback. */
  method: RetrievalMethod;
}

export interface DocRAGOptions {
  /** Semantic search provider. Without one (or when it fails) retrieval is lexical TF-IDF, labelled as such. */
  embeddings?: EmbeddingProvider | null;
}

/**
 * DocRAGRetriever ingests user guides and manuals (Markdown/text), chunks them by heading and
 * retrieves procedural guidance. With an EmbeddingProvider it ranks by semantic similarity;
 * otherwise (or if the provider fails) it uses lexical TF-IDF cosine and says so in `method`.
 */
export class DocRAGRetriever {
  private chunks: DocumentChunk[] = [];
  private embeddings: EmbeddingProvider | null;
  private lastError: string | null = null;

  constructor(options: DocRAGOptions = {}) {
    this.embeddings = options.embeddings ?? null;
  }

  public getEmbeddingProvider(): EmbeddingProvider | null {
    return this.embeddings;
  }

  /** Last embedding error (retrieval then fell back to lexical search). */
  public getLastError(): string | null {
    return this.lastError;
  }

  /**
   * Ingests a raw text/Markdown document, splits it by sections, and indexes term vectors.
   */
  public async ingestManual(docId: string, title: string, rawContent: string): Promise<number> {
    const rawSections = rawContent.split(/(?=^#{1,3}\s)/gm);
    let chunkCounter = 0;
    const added: DocumentChunk[] = [];

    for (let i = 0; i < rawSections.length; i++) {
      const secText = rawSections[i].trim();
      if (!secText) continue;

      const lines = secText.split('\n');
      const heading = lines[0].replace(/^#+\s*/, '').trim() || `Section ${i + 1}`;
      const body = lines.slice(1).join('\n').trim() || secText;

      const chunkId = `${docId}-chunk-${++chunkCounter}`;
      const termVector = this.computeTermVector(heading + ' ' + body);

      const chunk: DocumentChunk = { chunkId, docId, title, section: heading, text: secText, termVector };
      this.chunks.push(chunk);
      added.push(chunk);
    }

    if (this.embeddings && added.length) {
      try {
        const vectors = await this.embeddings.embed(added.map((c) => `${c.title}\n${c.text}`));
        added.forEach((c, i) => {
          c.embedding = vectors[i];
        });
        this.lastError = null;
      } catch (err: any) {
        this.lastError = err?.message || String(err);
      }
    }

    return chunkCounter;
  }

  /**
   * Queries the indexed documentation for relevant guidance and procedural steps.
   */
  public async queryManual(query: string, topK: number = 3): Promise<DocRAGSearchResult[]> {
    let method: RetrievalMethod = 'lexical';
    let scored: Array<{ chunk: DocumentChunk; score: number }> = [];

    if (this.embeddings && this.chunks.length && this.chunks.every((c) => c.embedding)) {
      try {
        const [qv] = await this.embeddings.embed([query]);
        scored = this.chunks.map((chunk) => ({ chunk, score: cosine(qv, chunk.embedding!) }));
        method = 'embedding';
        this.lastError = null;
      } catch (err: any) {
        this.lastError = err?.message || String(err);
      }
    }

    if (method === 'lexical') {
      const idf = this.inverseDocumentFrequency();
      const queryVector = this.weight(this.computeTermVector(query), idf);
      for (const chunk of this.chunks) {
        const score = this.computeCosineSimilarity(queryVector, this.weight(chunk.termVector, idf));
        if (score > 0) scored.push({ chunk, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK).map((item) => ({
      chunk: item.chunk,
      score: item.score,
      extractedSOPSteps: this.extractStepsFromText(item.chunk.text),
      method,
    }));
  }

  private inverseDocumentFrequency(): Map<string, number> {
    const df = new Map<string, number>();
    for (const c of this.chunks) for (const term of c.termVector.keys()) df.set(term, (df.get(term) || 0) + 1);
    const n = this.chunks.length;
    const idf = new Map<string, number>();
    for (const [term, count] of df) idf.set(term, Math.log(1 + n / count));
    return idf;
  }

  private weight(tf: Map<string, number>, idf: Map<string, number>): Map<string, number> {
    const out = new Map<string, number>();
    for (const [term, count] of tf) out.set(term, count * (idf.get(term) ?? Math.log(1 + this.chunks.length)));
    return out;
  }

  public getIndexedChunkCount(): number {
    return this.chunks.length;
  }

  public clear(): void {
    this.chunks = [];
  }

  private computeTermVector(text: string): Map<string, number> {
    const tokens = text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(t => t.length > 2);

    const counts = new Map<string, number>();
    for (const t of tokens) {
      counts.set(t, (counts.get(t) || 0) + 1);
    }
    return counts;
  }

  private computeCosineSimilarity(vecA: Map<string, number>, vecB: Map<string, number>): number {
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (const val of vecA.values()) normA += val * val;
    for (const val of vecB.values()) normB += val * val;

    if (normA === 0 || normB === 0) return 0;

    for (const [term, countA] of vecA.entries()) {
      const countB = vecB.get(term);
      if (countB) {
        dotProduct += countA * countB;
      }
    }

    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  private extractStepsFromText(text: string): string[] {
    const steps: string[] = [];
    const lines = text.split('\n');

    for (const line of lines) {
      const trimmed = line.trim();
      if (/^(\d+\.|\*|-)\s+/.test(trimmed)) {
        steps.push(trimmed.replace(/^(\d+\.|\*|-)\s+/, ''));
      }
    }

    return steps;
  }
}
