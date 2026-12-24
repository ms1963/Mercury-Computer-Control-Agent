import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mccaHome } from '../../config/paths.ts';

export interface StoredChunk {
  chunkId: string;
  docId: string;
  title: string;
  section: string;
  text: string;
  contentHash: string;
  /** Embedding space the vector belongs to (provider name incl. model and endpoint); null = not embedded yet. */
  model: string | null;
  vector: Float32Array | null;
}

/** Hash of the text that is embedded for a chunk; a change means the vector must be recomputed. */
export function chunkContentHash(title: string, text: string): string {
  return createHash('sha256').update(title).update('\n').update(text).digest('hex');
}

/** Default location: $MCCA_HOME/memory/rag.sqlite (override with MCCA_RAG_DB). */
export function defaultRagDbPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.MCCA_RAG_DB || path.join(mccaHome(), 'memory', 'rag.sqlite');
}

/**
 * Persistent document-chunk and embedding store on node:sqlite (no extra dependency).
 * Vectors are stored as little-endian Float32 BLOBs together with their model id and dimension;
 * similarity is computed in JS by the retriever. Throws when SQLite cannot be opened – there is no
 * silent in-memory substitute.
 */
export class DocVectorStore {
  private readonly db: any;
  public readonly dbPath: string;

  constructor(dbPath: string = defaultRagDbPath()) {
    this.dbPath = dbPath;
    const sqlite = process.getBuiltinModule?.('node:sqlite') as typeof import('node:sqlite') | undefined;
    if (!sqlite?.DatabaseSync) throw new Error('node:sqlite is not available in this Node.js version (22.13+ or --experimental-sqlite is required).');
    if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    this.db = new sqlite.DatabaseSync(dbPath);
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rag_chunks (
        chunk_id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL,
        title TEXT NOT NULL,
        section TEXT NOT NULL,
        text TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        model TEXT,
        dim INTEGER,
        vector BLOB,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rag_doc ON rag_chunks(doc_id);
    `);
  }

  public all(): StoredChunk[] {
    return this.db.prepare('SELECT * FROM rag_chunks ORDER BY doc_id, rowid').all().map(rowToChunk);
  }

  public get(chunkId: string): StoredChunk | null {
    const row = this.db.prepare('SELECT * FROM rag_chunks WHERE chunk_id = ?').get(chunkId);
    return row ? rowToChunk(row) : null;
  }

  /** Inserts or replaces a chunk. Pass vector=null to store the text without an embedding. */
  public upsert(c: StoredChunk): void {
    if (c.vector && !c.model) throw new Error('A stored vector needs its model id.');
    const blob = c.vector ? Buffer.from(c.vector.buffer, c.vector.byteOffset, c.vector.byteLength) : null;
    this.db
      .prepare(
        `INSERT INTO rag_chunks (chunk_id, doc_id, title, section, text, content_hash, model, dim, vector, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(chunk_id) DO UPDATE SET doc_id=excluded.doc_id, title=excluded.title, section=excluded.section,
           text=excluded.text, content_hash=excluded.content_hash, model=excluded.model, dim=excluded.dim,
           vector=excluded.vector, updated_at=excluded.updated_at`
      )
      .run(c.chunkId, c.docId, c.title, c.section, c.text, c.contentHash, c.vector ? c.model : null, c.vector ? c.vector.length : null, blob, Date.now());
  }

  /** Removes chunks of `docId` that are not in `keep` (sections deleted from a re-ingested document). */
  public pruneDocument(docId: string, keep: Set<string>): number {
    let removed = 0;
    for (const row of this.db.prepare('SELECT chunk_id FROM rag_chunks WHERE doc_id = ?').all(docId)) {
      if (!keep.has(row.chunk_id)) {
        this.db.prepare('DELETE FROM rag_chunks WHERE chunk_id = ?').run(row.chunk_id);
        removed++;
      }
    }
    return removed;
  }

  public transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public count(): number {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM rag_chunks').get().n);
  }

  public clear(): void {
    this.db.exec('DELETE FROM rag_chunks');
  }

  public close(): void {
    this.db.close();
  }
}

function rowToChunk(r: any): StoredChunk {
  let vector: Float32Array | null = null;
  if (r.vector && r.dim) {
    const bytes = r.vector as Uint8Array;
    // Copy into an aligned buffer: the BLOB view may start at an offset that is not a multiple of 4.
    vector = new Float32Array(new Uint8Array(bytes).buffer, 0, r.dim);
  }
  return {
    chunkId: r.chunk_id,
    docId: r.doc_id,
    title: r.title,
    section: r.section,
    text: r.text,
    contentHash: r.content_hash,
    model: r.model ?? null,
    vector,
  };
}
