import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mccaPath } from '../config/paths.ts';

export interface AuditEntry {
  sequenceNumber: number;
  timestamp: string;
  action: any;
  eventType?: string;
  details?: any;
  screenshotHash: string;
  previousEntryHash: string;
  /** SHA-256 over the canonical entry body (chain link). */
  hash: string;
  /** Ed25519 signature (base64) over `hash`. */
  signature: string;
}

export interface AuditLoggerOptions {
  /** JSONL file to append to. Omit for an in-memory ledger. */
  filePath?: string;
  /** PEM private key file (created with mode 0600 if missing). Default: <dir of filePath>/../audit-key.pem or ~/.mcca/audit-key.pem. */
  keyPath?: string;
}

export interface AuditVerificationReport {
  ok: boolean;
  file: string | null;
  entries: number;
  brokenAt?: number;
  error?: string;
}

const GENESIS = 'GENESIS_HASH_BLOCK';

function bodyOf(e: Omit<AuditEntry, 'hash' | 'signature'> | AuditEntry): string {
  // Fixed field order so the hash is reproducible from the stored JSON.
  return JSON.stringify({
    sequenceNumber: e.sequenceNumber,
    timestamp: e.timestamp,
    eventType: e.eventType ?? null,
    action: e.action ?? null,
    details: e.details ?? null,
    screenshotHash: e.screenshotHash,
    previousEntryHash: e.previousEntryHash,
  });
}

function sha256(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** Loads or creates the Ed25519 signing key. The public key is written next to it for third-party verification. */
function loadOrCreateKey(keyPath: string): { privateKey: crypto.KeyObject; publicKey: crypto.KeyObject } {
  if (fs.existsSync(keyPath)) {
    const privateKey = crypto.createPrivateKey(fs.readFileSync(keyPath, 'utf8'));
    return { privateKey, publicKey: crypto.createPublicKey(privateKey) };
  }
  fs.mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  fs.writeFileSync(`${keyPath.replace(/\.pem$/, '')}.pub.pem`, publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o644 });
  return { privateKey, publicKey };
}

/**
 * Tamper-evident audit log: every entry is hash-chained to its predecessor and signed with Ed25519.
 * With a filePath the log is persisted as JSONL and continues across runs; `verifyLog()` re-checks
 * the whole file. In-memory loggers sign with an ephemeral key (integrity within one process only).
 *
 * Limits (stated honestly): whoever holds the private key can rewrite the whole log; truncating the
 * tail is only detectable by comparing with an externally kept head hash.
 */
export class AuditLogger {
  private inMemoryLedger: AuditEntry[] = [];
  private lastHash: string = GENESIS;
  private sequenceCounter = 0;
  private logFilePath?: string;
  private privateKey: crypto.KeyObject;
  private publicKey: crypto.KeyObject;
  private persistError: string | null = null;

  constructor(options?: string | AuditLoggerOptions) {
    const opts: AuditLoggerOptions = typeof options === 'string' ? { filePath: options } : options || {};
    this.logFilePath = opts.filePath;
    if (this.logFilePath) {
      const keyPath = opts.keyPath || path.join(path.dirname(path.dirname(path.resolve(this.logFilePath))), 'audit-key.pem');
      ({ privateKey: this.privateKey, publicKey: this.publicKey } = loadOrCreateKey(keyPath));
      this.resumeFromFile();
    } else if (opts.keyPath) {
      ({ privateKey: this.privateKey, publicKey: this.publicKey } = loadOrCreateKey(opts.keyPath));
    } else {
      ({ privateKey: this.privateKey, publicKey: this.publicKey } = crypto.generateKeyPairSync('ed25519'));
    }
  }

  /** Default persistent log: ~/.mcca/audit/audit.jsonl signed with ~/.mcca/audit-key.pem. */
  public static persistent(dir: string = mccaPath('audit')): AuditLogger {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return new AuditLogger({ filePath: path.join(dir, 'audit.jsonl'), keyPath: path.join(path.dirname(dir), 'audit-key.pem') });
  }

  public static defaultLogFile(): string {
    return mccaPath('audit', 'audit.jsonl');
  }

  private resumeFromFile(): void {
    if (!this.logFilePath || !fs.existsSync(this.logFilePath)) return;
    const lines = fs.readFileSync(this.logFilePath, 'utf8').split('\n').filter(Boolean);
    const last = lines[lines.length - 1];
    if (!last) return;
    try {
      const entry = JSON.parse(last) as AuditEntry;
      this.sequenceCounter = entry.sequenceNumber;
      this.lastHash = entry.hash;
    } catch {
      this.persistError = 'last line of the audit log is not valid JSON';
    }
  }

  public getLogFilePath(): string | null {
    return this.logFilePath ?? null;
  }

  public getPublicKeyPem(): string {
    return this.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  }

  /** Last error while appending to the file (the in-memory entry is still kept). */
  public getPersistError(): string | null {
    return this.persistError;
  }

  private append(fields: { action: any; eventType?: string; details?: any }, screenshotBuffer: Buffer): AuditEntry {
    this.sequenceCounter++;
    const base = {
      sequenceNumber: this.sequenceCounter,
      timestamp: new Date().toISOString(),
      eventType: fields.eventType,
      action: fields.action,
      details: fields.details,
      screenshotHash: sha256(screenshotBuffer),
      previousEntryHash: this.lastHash,
    };
    const hash = sha256(bodyOf(base));
    const signature = crypto.sign(null, Buffer.from(hash), this.privateKey).toString('base64');
    const entry: AuditEntry = { ...base, hash, signature };
    this.lastHash = hash;
    this.inMemoryLedger.push(entry);
    if (this.logFilePath) {
      try {
        fs.appendFileSync(this.logFilePath, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
      } catch (err: any) {
        this.persistError = err?.message || String(err);
      }
    }
    return entry;
  }

  public logAction(action: any, screenshotBuffer: Buffer): AuditEntry {
    return this.append({ action }, screenshotBuffer);
  }

  public log(eventType: string, details: any, screenshotBuffer: Buffer = Buffer.from('guardrail_event')): AuditEntry {
    return this.append({ action: { eventType, ...details }, eventType, details }, screenshotBuffer);
  }

  public getLedger(): AuditEntry[] {
    return [...this.inMemoryLedger];
  }

  /** Verifies the entries written by this instance (chain + signatures). */
  public verifyIntegrity(): boolean {
    if (this.inMemoryLedger.length === 0) return true;
    const first = this.inMemoryLedger[0];
    return AuditLogger.verifyEntries(this.inMemoryLedger, this.publicKey, first.previousEntryHash).ok;
  }

  /** Verifies the complete persisted log file (or the in-memory ledger if there is no file). */
  public verifyLog(): AuditVerificationReport {
    if (!this.logFilePath) {
      return { ok: this.verifyIntegrity(), file: null, entries: this.inMemoryLedger.length };
    }
    return AuditLogger.verifyFile(this.logFilePath, this.publicKey);
  }

  public static verifyFile(filePath: string, publicKey: crypto.KeyObject | string): AuditVerificationReport {
    if (!fs.existsSync(filePath)) return { ok: true, file: filePath, entries: 0 };
    const key = typeof publicKey === 'string' ? crypto.createPublicKey(publicKey) : publicKey;
    const entries: AuditEntry[] = [];
    const lines = fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      try {
        entries.push(JSON.parse(lines[i]));
      } catch {
        return { ok: false, file: filePath, entries: i, brokenAt: i + 1, error: `line ${i + 1} is not valid JSON` };
      }
    }
    return { ...AuditLogger.verifyEntries(entries, key, GENESIS), file: filePath };
  }

  private static verifyEntries(entries: AuditEntry[], key: crypto.KeyObject, genesis: string): AuditVerificationReport {
    let prev = genesis;
    let seq = entries[0]?.sequenceNumber ?? 0;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const fail = (error: string): AuditVerificationReport => ({ ok: false, file: null, entries: entries.length, brokenAt: e.sequenceNumber, error });
      if (e.sequenceNumber !== seq + (i === 0 ? 0 : 1)) return fail('sequence gap');
      seq = e.sequenceNumber;
      if (e.previousEntryHash !== prev) return fail('broken hash chain');
      if (sha256(bodyOf(e)) !== e.hash) return fail('entry content was modified');
      let valid = false;
      try {
        valid = crypto.verify(null, Buffer.from(e.hash), key, Buffer.from(e.signature, 'base64'));
      } catch {
        valid = false;
      }
      if (!valid) return fail('invalid signature');
      prev = e.hash;
    }
    return { ok: true, file: null, entries: entries.length };
  }
}
