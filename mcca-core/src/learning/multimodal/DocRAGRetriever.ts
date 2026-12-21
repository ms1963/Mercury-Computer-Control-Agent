export interface DocumentChunk {
  chunkId: string;
  docId: string;
  title: string;
  section: string;
  text: string;
  termVector: Map<string, number>;
}

export interface DocRAGSearchResult {
  chunk: DocumentChunk;
  score: number;
  extractedSOPSteps: string[];
}

/**
 * DocRAGRetriever enables MCCA to ingest corporate user guides, product manuals,
 * and help documentation (e.g. Industrial ERP Portal or SAP manuals), chunking them into
 * a searchable index and retrieving procedural guidance when the agent is stuck.
 */
export class DocRAGRetriever {
  private chunks: DocumentChunk[] = [];

  /**
   * Ingests a raw text/Markdown document, splits it by sections, and indexes term vectors.
   */
  public async ingestManual(docId: string, title: string, rawContent: string): Promise<number> {
    const rawSections = rawContent.split(/(?=^#{1,3}\s)/gm);
    let chunkCounter = 0;

    for (let i = 0; i < rawSections.length; i++) {
      const secText = rawSections[i].trim();
      if (!secText) continue;

      const lines = secText.split('\n');
      const heading = lines[0].replace(/^#+\s*/, '').trim() || `Section ${i + 1}`;
      const body = lines.slice(1).join('\n').trim() || secText;

      const chunkId = `${docId}-chunk-${++chunkCounter}`;
      const termVector = this.computeTermVector(heading + ' ' + body);

      this.chunks.push({
        chunkId,
        docId,
        title,
        section: heading,
        text: secText,
        termVector,
      });
    }

    return chunkCounter;
  }

  /**
   * Queries the indexed documentation for relevant guidance and procedural steps.
   */
  public async queryManual(query: string, topK: number = 3): Promise<DocRAGSearchResult[]> {
    const queryVector = this.computeTermVector(query);
    const scored: Array<{ chunk: DocumentChunk; score: number }> = [];

    for (const chunk of this.chunks) {
      const score = this.computeCosineSimilarity(queryVector, chunk.termVector);
      if (score > 0) {
        scored.push({ chunk, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);

    const topResults = scored.slice(0, topK);

    return topResults.map(item => ({
      chunk: item.chunk,
      score: item.score,
      extractedSOPSteps: this.extractStepsFromText(item.chunk.text),
    }));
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
