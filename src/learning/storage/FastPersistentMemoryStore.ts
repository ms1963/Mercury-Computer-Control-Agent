import * as path from 'node:path';
import * as fs from 'node:fs';
import { mccaHome } from '../../config/paths.ts';

export interface MemoryEntry<T = any> {
  key: string;
  namespace: string;
  content: string;
  data?: T;
  importance?: number;     // 0.0 to 1.0 (higher = remembered longer)
  decayRate?: number;      // lambda factor for forgetting curve
  ttlMs?: number;          // optional time-to-live
  metadata?: Record<string, any>;
  tags?: string[];
  accessCount?: number;
  lastAccessedAt?: number;
  createdAt?: number;
  updatedAt?: number;
  expiresAt?: number | null;
}

export interface ScoredMemoryEntry<T = any> extends MemoryEntry<T> {
  score: number;
}

export interface MemoryQueryOptions {
  namespace?: string;
  limit?: number;
  tags?: string[];
  minImportance?: number;
}

export class FastPersistentMemoryStore {
  private db: any = null;
  private dbPath: string;
  private isMemoryFallback: boolean = false;
  private memoryMap = new Map<string, MemoryEntry>();

  constructor(dbPath?: string) {
    // Default: $MCCA_HOME/memory/mcca_memory.sqlite (never the current working directory).
    this.dbPath = dbPath || path.join(mccaHome(), 'memory', 'mcca_memory.sqlite');
  }

  public async initialize(): Promise<void> {
    try {
      const sqlite = await import('node:sqlite');
      if (sqlite?.DatabaseSync) {
        // Ensure directory exists if path contains directories
        const dir = path.dirname(this.dbPath);
        if (dir && !fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }

        this.db = new sqlite.DatabaseSync(this.dbPath);
        // Another process (or a parallel test file) may hold the write lock briefly: wait instead of failing.
        this.db.exec('PRAGMA busy_timeout = 5000;');
        this.db.exec(`
          PRAGMA journal_mode = WAL;
          PRAGMA synchronous = NORMAL;

          CREATE TABLE IF NOT EXISTS memories (
            key TEXT PRIMARY KEY,
            namespace TEXT NOT NULL,
            content TEXT NOT NULL,
            data_json TEXT,
            importance REAL NOT NULL DEFAULT 0.5,
            decay_rate REAL NOT NULL DEFAULT 0.01,
            metadata_json TEXT,
            tags_json TEXT,
            access_count INTEGER NOT NULL DEFAULT 0,
            last_accessed_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            expires_at INTEGER
          );

          CREATE INDEX IF NOT EXISTS idx_memories_ns ON memories(namespace);
          CREATE INDEX IF NOT EXISTS idx_memories_expires ON memories(expires_at);
          CREATE INDEX IF NOT EXISTS idx_memories_importance ON memories(importance);
        `);
        return;
      }
      throw new Error('node:sqlite DatabaseSync not available');
    } catch (e) {
      // Never keep a half-initialized handle: every method must then use the in-memory map.
      try {
        this.db?.close();
      } catch {
        // The handle is discarded either way.
      }
      this.db = null;
      this.isMemoryFallback = true;
      console.warn(`[MCCA] FastPersistentMemoryStore: SQLite unavailable (${(e as Error).message}); memories are kept IN MEMORY ONLY and will be lost on exit.`);
    }
  }

  /** True when entries are written to SQLite on disk; false in the in-memory fallback. */
  public isPersistent(): boolean {
    return !!this.db && !this.isMemoryFallback;
  }

  /* -------------------------------------------------------------------------- */
  /*                             1. LEARN (Store)                               */
  /* -------------------------------------------------------------------------- */

  public async learn<T = any>(entry: MemoryEntry<T>): Promise<void> {
    const now = Date.now();
    const expiresAt = entry.ttlMs ? now + entry.ttlMs : (entry.expiresAt || null);
    const importance = entry.importance !== undefined ? Math.max(0, Math.min(1, entry.importance)) : 0.5;
    const decayRate = entry.decayRate !== undefined ? entry.decayRate : 0.01;
    const tags = entry.tags || [];
    const metadata = entry.metadata || {};
    const accessCount = entry.accessCount || 0;
    const createdAt = entry.createdAt || now;

    if (this.db) {
      const stmt = this.db.prepare(`
        INSERT INTO memories (
          key, namespace, content, data_json, importance, decay_rate,
          metadata_json, tags_json, access_count, last_accessed_at,
          created_at, updated_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          namespace = excluded.namespace,
          content = excluded.content,
          data_json = excluded.data_json,
          importance = excluded.importance,
          decay_rate = excluded.decay_rate,
          metadata_json = excluded.metadata_json,
          tags_json = excluded.tags_json,
          updated_at = excluded.updated_at,
          expires_at = excluded.expires_at
      `);

      stmt.run(
        entry.key,
        entry.namespace,
        entry.content,
        entry.data !== undefined ? JSON.stringify(entry.data) : null,
        importance,
        decayRate,
        JSON.stringify(metadata),
        JSON.stringify(tags),
        accessCount,
        now,
        createdAt,
        now,
        expiresAt
      );
    } else {
      this.memoryMap.set(entry.key, {
        ...entry,
        importance,
        decayRate,
        metadata,
        tags,
        accessCount,
        lastAccessedAt: now,
        createdAt,
        updatedAt: now,
        expiresAt
      });
    }
  }

  /* -------------------------------------------------------------------------- */
  /*                            2. REMEMBER (Recall)                            */
  /* -------------------------------------------------------------------------- */

  public async remember<T = any>(key: string): Promise<MemoryEntry<T> | null> {
    const now = Date.now();

    if (this.db) {
      const stmt = this.db.prepare('SELECT * FROM memories WHERE key = ?');
      const row = stmt.get(key) as any;
      if (!row) return null;

      // Check expiration
      if (row.expires_at && row.expires_at <= now) {
        await this.delete(key);
        return null;
      }

      // Increment access count & update last_accessed_at
      const updateStmt = this.db.prepare(`
        UPDATE memories
        SET access_count = access_count + 1, last_accessed_at = ?
        WHERE key = ?
      `);
      updateStmt.run(now, key);

      return this.rowToEntry<T>(row, now, row.access_count + 1);
    } else {
      const mem = this.memoryMap.get(key);
      if (!mem) return null;
      if (mem.expiresAt && mem.expiresAt <= now) {
        this.memoryMap.delete(key);
        return null;
      }
      mem.accessCount = (mem.accessCount || 0) + 1;
      mem.lastAccessedAt = now;
      return mem as MemoryEntry<T>;
    }
  }

  public async rememberByNamespace<T = any>(namespace: string, limit: number = 50): Promise<MemoryEntry<T>[]> {
    const now = Date.now();
    if (this.db) {
      const stmt = this.db.prepare(`
        SELECT * FROM memories
        WHERE namespace = ? AND (expires_at IS NULL OR expires_at > ?)
        ORDER BY importance DESC, updated_at DESC
        LIMIT ?
      `);
      const rows = stmt.all(namespace, now, limit) as any[];
      return rows.map(r => this.rowToEntry<T>(r, r.last_accessed_at, r.access_count));
    } else {
      const list: MemoryEntry<T>[] = [];
      for (const m of this.memoryMap.values()) {
        if (m.namespace === namespace && (!m.expiresAt || m.expiresAt > now)) {
          list.push(m as MemoryEntry<T>);
        }
      }
      return list.sort((a, b) => (b.importance || 0.5) - (a.importance || 0.5)).slice(0, limit);
    }
  }

  public async rememberQuery<T = any>(searchTerms: string, options: MemoryQueryOptions = {}): Promise<ScoredMemoryEntry<T>[]> {
    const now = Date.now();
    const tokens = searchTerms.toLowerCase().split(/\s+/).filter(Boolean);
    const limit = options.limit || 20;

    let entries: MemoryEntry<T>[] = [];

    if (this.db) {
      let query = 'SELECT * FROM memories WHERE (expires_at IS NULL OR expires_at > ?)';
      const params: any[] = [now];

      if (options.namespace) {
        query += ' AND namespace = ?';
        params.push(options.namespace);
      }
      if (options.minImportance !== undefined) {
        query += ' AND importance >= ?';
        params.push(options.minImportance);
      }

      const stmt = this.db.prepare(query);
      const rows = stmt.all(...params) as any[];
      entries = rows.map(r => this.rowToEntry<T>(r, r.last_accessed_at, r.access_count));
    } else {
      entries = Array.from(this.memoryMap.values()).filter(m => {
        if (m.expiresAt && m.expiresAt <= now) return false;
        if (options.namespace && m.namespace !== options.namespace) return false;
        if (options.minImportance !== undefined && (m.importance || 0.5) < options.minImportance) return false;
        return true;
      }) as MemoryEntry<T>[];
    }

    // Score based on token matches, importance, and recency
    const scored: ScoredMemoryEntry<T>[] = [];

    for (const entry of entries) {
      const target = `${entry.key} ${entry.content} ${(entry.tags || []).join(' ')}`.toLowerCase();
      let matchCount = 0;
      for (const token of tokens) {
        if (target.includes(token)) matchCount++;
      }

      if (matchCount > 0 || tokens.length === 0) {
        const textRelevance = tokens.length > 0 ? matchCount / tokens.length : 1.0;
        const imp = entry.importance || 0.5;
        const daysOld = (now - (entry.lastAccessedAt || entry.updatedAt || now)) / (1000 * 3600 * 24);
        const recencyBonus = Math.exp(-0.1 * daysOld);

        const score = textRelevance * 0.6 + imp * 0.3 + recencyBonus * 0.1;
        scored.push({ ...entry, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  /* -------------------------------------------------------------------------- */
  /*                             3. FORGET (Decay)                              */
  /* -------------------------------------------------------------------------- */

  /**
   * Forgets memories based on the Ebbinghaus Cognitive Retention Curve:
   * Retention = Importance * exp(-lambda * deltaDays) * (1 + ln(1 + accessCount))
   * If Retention < threshold (default 0.15), memory is purged.
   */
  public async forgetDecayed(retentionThreshold: number = 0.15): Promise<number> {
    const now = Date.now();
    let forgottenCount = 0;

    if (this.db) {
      // First clean up hard expired
      const expiredStmt = this.db.prepare('DELETE FROM memories WHERE expires_at IS NOT NULL AND expires_at <= ?');
      const expiredInfo = expiredStmt.run(now);
      forgottenCount += (expiredInfo?.changes || 0);

      // Now query candidates for cognitive decay
      const stmt = this.db.prepare('SELECT key, importance, decay_rate, access_count, last_accessed_at, updated_at FROM memories');
      const candidates = stmt.all() as any[];

      const toDeleteKeys: string[] = [];
      for (const c of candidates) {
        const lastSeen = c.last_accessed_at || c.updated_at || now;
        const deltaDays = Math.max(0, (now - lastSeen) / (1000 * 3600 * 24));
        const retention = c.importance * Math.exp(-c.decay_rate * deltaDays) * (1 + Math.log(1 + c.access_count));

        if (retention < retentionThreshold) {
          toDeleteKeys.push(c.key);
        }
      }

      if (toDeleteKeys.length > 0) {
        const deleteStmt = this.db.prepare('DELETE FROM memories WHERE key = ?');
        for (const k of toDeleteKeys) {
          deleteStmt.run(k);
          forgottenCount++;
        }
      }
    } else {
      const keysToDelete: string[] = [];
      for (const [k, m] of this.memoryMap.entries()) {
        if (m.expiresAt && m.expiresAt <= now) {
          keysToDelete.push(k);
          continue;
        }
        const lastSeen = m.lastAccessedAt || m.updatedAt || now;
        const deltaDays = Math.max(0, (now - lastSeen) / (1000 * 3600 * 24));
        const retention = (m.importance || 0.5) * Math.exp(-(m.decayRate || 0.01) * deltaDays) * (1 + Math.log(1 + (m.accessCount || 0)));

        if (retention < retentionThreshold) {
          keysToDelete.push(k);
        }
      }

      for (const k of keysToDelete) {
        this.memoryMap.delete(k);
        forgottenCount++;
      }
    }

    return forgottenCount;
  }

  /* -------------------------------------------------------------------------- */
  /*                             4. DELETE (Purge)                              */
  /* -------------------------------------------------------------------------- */

  public async delete(key: string): Promise<boolean> {
    if (this.db) {
      const stmt = this.db.prepare('DELETE FROM memories WHERE key = ?');
      const res = stmt.run(key);
      return (res?.changes || 0) > 0;
    } else {
      return this.memoryMap.delete(key);
    }
  }

  public async deleteNamespace(namespace: string): Promise<number> {
    if (this.db) {
      const stmt = this.db.prepare('DELETE FROM memories WHERE namespace = ?');
      const res = stmt.run(namespace);
      return res?.changes || 0;
    } else {
      let count = 0;
      for (const [k, m] of this.memoryMap.entries()) {
        if (m.namespace === namespace) {
          this.memoryMap.delete(k);
          count++;
        }
      }
      return count;
    }
  }

  public async clear(): Promise<void> {
    if (this.db) {
      this.db.exec('DELETE FROM memories;');
      this.db.exec('VACUUM;');
    } else {
      this.memoryMap.clear();
    }
  }

  public async count(): Promise<number> {
    if (this.db) {
      const stmt = this.db.prepare('SELECT COUNT(*) as cnt FROM memories');
      const row = stmt.get() as any;
      return row ? row.cnt : 0;
    }
    return this.memoryMap.size;
  }

  public async close(): Promise<void> {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore
      }
      this.db = null;
    }
  }

  private rowToEntry<T>(row: any, lastAccessedAt: number, accessCount: number): MemoryEntry<T> {
    return {
      key: row.key,
      namespace: row.namespace,
      content: row.content,
      data: row.data_json ? JSON.parse(row.data_json) : undefined,
      importance: row.importance,
      decayRate: row.decay_rate,
      metadata: row.metadata_json ? JSON.parse(row.metadata_json) : {},
      tags: row.tags_json ? JSON.parse(row.tags_json) : [],
      accessCount,
      lastAccessedAt,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      expiresAt: row.expires_at
    };
  }
}
