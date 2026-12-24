import * as fs from 'node:fs';
import * as path from 'node:path';
import { mccaHome } from '../../config/paths.ts';
import type { IUIWorldModelStorage, StoredTransition } from './IUIWorldModelStorage.ts';
import type { UIStateNode } from '../UIStateGraph.ts';
import type { AppProfile } from '../AppProfiler.ts';

/** AppProfile contains Maps; store them as tagged objects so they survive a JSON round-trip. */
function mapReplacer(_k: string, v: unknown): unknown {
  return v instanceof Map ? { __map: [...v.entries()] } : v;
}
function mapReviver(_k: string, v: any): unknown {
  return v && typeof v === 'object' && Array.isArray(v.__map) ? new Map(v.__map) : v;
}

export interface SQLiteStorageConfig {
  dbPath?: string; // Default: $MCCA_HOME/memory/world_model.sqlite (in-memory fallback with a warning if SQLite is unavailable)
}

export class SQLiteWorldModelStorage implements IUIWorldModelStorage {
  private db: any = null;
  private dbPath: string;
  private isMemoryFallback: boolean = false;
  private memoryFallbackStore = {
    states: new Map<string, UIStateNode>(),
    transitions: new Map<string, StoredTransition>(),
    qValues: new Map<string, number>(),
    profiles: new Map<string, AppProfile>(),
  };

  constructor(config: SQLiteStorageConfig = {}) {
    this.dbPath = config.dbPath || path.join(mccaHome(), 'memory', 'world_model.sqlite');
  }

  public async initialize(): Promise<void> {
    try {
      // Use Node 22 native node:sqlite DatabaseSync
      const sqlite = await import('node:sqlite');
      if (sqlite?.DatabaseSync) {
        if (this.dbPath !== ':memory:') fs.mkdirSync(path.dirname(this.dbPath), { recursive: true, mode: 0o700 });
        this.db = new sqlite.DatabaseSync(this.dbPath);
        this.db.exec('PRAGMA busy_timeout = 5000;');
        this.createSchema();
        return;
      }
      throw new Error('node:sqlite DatabaseSync not available');
    } catch (e) {
      try {
        this.db?.close();
      } catch {
        // The handle is discarded either way.
      }
      this.db = null;
      this.isMemoryFallback = true;
      console.warn(`[MCCA] SQLiteWorldModelStorage: SQLite unavailable (${(e as Error).message}); the world model is kept IN MEMORY ONLY and will be lost on exit.`);
    }
  }

  /** True when the world model is written to SQLite on disk; false in the in-memory fallback. */
  public isPersistent(): boolean {
    return !!this.db && !this.isMemoryFallback;
  }

  private createSchema(): void {
    if (!this.db) return;

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ui_states (
        state_id TEXT PRIMARY KEY,
        app_id TEXT,
        window_title TEXT,
        archetype TEXT,
        visit_count INTEGER,
        data TEXT,
        updated_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_ui_states_app ON ui_states(app_id);

      CREATE TABLE IF NOT EXISTS ui_transitions (
        from_state TEXT,
        action_key TEXT,
        to_state TEXT,
        count INTEGER,
        PRIMARY KEY (from_state, action_key, to_state)
      );

      CREATE INDEX IF NOT EXISTS idx_transitions_from ON ui_transitions(from_state);

      CREATE TABLE IF NOT EXISTS q_values (
        state_id TEXT,
        action_key TEXT,
        q_value REAL,
        PRIMARY KEY (state_id, action_key)
      );

      CREATE TABLE IF NOT EXISTS app_profiles (
        app_id TEXT PRIMARY KEY,
        app_name TEXT,
        data TEXT,
        updated_at INTEGER
      );
    `);
  }

  public async saveStateNode(node: UIStateNode): Promise<void> {
    if (this.db) {
      const stmt = this.db.prepare(`
        INSERT INTO ui_states (state_id, app_id, window_title, archetype, visit_count, data, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(state_id) DO UPDATE SET
          visit_count = excluded.visit_count,
          data = excluded.data,
          updated_at = excluded.updated_at
      `);
      stmt.run(
        node.stateId,
        node.appId,
        node.windowTitle,
        node.isModal ? 'modal' : 'window',
        node.visitCount,
        JSON.stringify(node),
        Date.now()
      );
    } else {
      this.memoryFallbackStore.states.set(node.stateId, node);
    }
  }

  public async getStateNode(stateId: string): Promise<UIStateNode | null> {
    if (this.db) {
      const stmt = this.db.prepare('SELECT data FROM ui_states WHERE state_id = ?');
      const row = stmt.get(stateId) as any;
      if (row?.data) {
        return JSON.parse(row.data) as UIStateNode;
      }
      return null;
    }
    return this.memoryFallbackStore.states.get(stateId) || null;
  }

  public async recordTransition(fromState: string, actionKey: string, toState: string): Promise<void> {
    if (this.db) {
      const stmt = this.db.prepare(`
        INSERT INTO ui_transitions (from_state, action_key, to_state, count)
        VALUES (?, ?, ?, 1)
        ON CONFLICT(from_state, action_key, to_state) DO UPDATE SET
          count = count + 1
      `);
      stmt.run(fromState, actionKey, toState);
    } else {
      const key = `${fromState}|${actionKey}|${toState}`;
      const existing = this.memoryFallbackStore.transitions.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        this.memoryFallbackStore.transitions.set(key, { fromState, actionKey, toState, count: 1 });
      }
    }
  }

  public async getTransitions(fromState: string): Promise<StoredTransition[]> {
    if (this.db) {
      const stmt = this.db.prepare(
        'SELECT from_state AS fromState, action_key AS actionKey, to_state AS toState, count FROM ui_transitions WHERE from_state = ?'
      );
      return (stmt.all(fromState) as StoredTransition[]) || [];
    }
    return Array.from(this.memoryFallbackStore.transitions.values()).filter(t => t.fromState === fromState);
  }

  public async saveQValue(stateId: string, actionKey: string, qValue: number): Promise<void> {
    if (this.db) {
      const stmt = this.db.prepare(`
        INSERT INTO q_values (state_id, action_key, q_value)
        VALUES (?, ?, ?)
        ON CONFLICT(state_id, action_key) DO UPDATE SET
          q_value = excluded.q_value
      `);
      stmt.run(stateId, actionKey, qValue);
    } else {
      this.memoryFallbackStore.qValues.set(`${stateId}|${actionKey}`, qValue);
    }
  }

  public async getQValues(stateId: string): Promise<Record<string, number>> {
    if (this.db) {
      const stmt = this.db.prepare('SELECT action_key, q_value FROM q_values WHERE state_id = ?');
      const rows = (stmt.all(stateId) as Array<{ action_key: string; q_value: number }>) || [];
      const res: Record<string, number> = {};
      for (const r of rows) {
        res[r.action_key] = r.q_value;
      }
      return res;
    }
    const res: Record<string, number> = {};
    for (const [key, val] of this.memoryFallbackStore.qValues.entries()) {
      if (key.startsWith(`${stateId}|`)) {
        const actionKey = key.slice(stateId.length + 1);
        res[actionKey] = val;
      }
    }
    return res;
  }

  public async saveAppProfile(profile: AppProfile): Promise<void> {
    if (this.db) {
      const stmt = this.db.prepare(`
        INSERT INTO app_profiles (app_id, app_name, data, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(app_id) DO UPDATE SET
          data = excluded.data,
          updated_at = excluded.updated_at
      `);
      stmt.run(profile.appIdentifier, profile.processName, JSON.stringify(profile, mapReplacer), Date.now());
    } else {
      this.memoryFallbackStore.profiles.set(profile.appIdentifier, profile);
    }
  }

  public async getAppProfile(appId: string): Promise<AppProfile | null> {
    if (this.db) {
      const stmt = this.db.prepare('SELECT data FROM app_profiles WHERE app_id = ?');
      const row = stmt.get(appId) as any;
      if (row?.data) {
        return JSON.parse(row.data, mapReviver) as AppProfile;
      }
      return null;
    }
    return this.memoryFallbackStore.profiles.get(appId) || null;
  }

  public async close(): Promise<void> {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore close issues
      }
      this.db = null;
    }
  }
}
