import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mccaPath } from '../../config/paths.ts';
import type { IOSController } from '../../os/IOSController.ts';

export interface VaultSecretEntry {
  key: string;
  encryptedData: string;
  iv: string;
  tag: string;
  updatedAt: number;
}

/**
 * CredentialVault handles encrypted storage of corporate secrets (API keys, SSO passwords)
 * and keystroke injection of secrets into native windows without echoing them to logs or the audit trail.
 */
export class CredentialVault {
  private masterKey: Buffer;
  private entries: Map<string, VaultSecretEntry> = new Map();
  private readonly storageFile?: string;

  /** With `storageFile` the encrypted entries (never plaintext) survive restarts; otherwise they live in memory. */
  constructor(masterSecret?: string, storageFile?: string) {
    const rawSecret = masterSecret || process.env.MCCA_VAULT_KEY || CredentialVault.loadOrCreateKeyFile();
    this.masterKey = crypto.createHash('sha256').update(rawSecret).digest();
    this.storageFile = storageFile;
    if (storageFile && fs.existsSync(storageFile)) {
      let stored: VaultSecretEntry[];
      try {
        stored = JSON.parse(fs.readFileSync(storageFile, 'utf8'));
      } catch (err) {
        throw new Error(`Vault file ${storageFile} is not readable: ${(err as Error).message}`);
      }
      for (const entry of stored) this.entries.set(entry.key, entry);
    }
  }

  /**
   * There is deliberately no built-in default key. Without an explicit secret or
   * MCCA_VAULT_KEY, a random 256-bit key is generated once and stored in
   * ~/.mcca/vault.key with permissions 0600.
   */
  public static loadOrCreateKeyFile(keyFile: string = mccaPath('vault.key')): string {
    const readExisting = (): string => {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
      throw new Error(`Vault key file ${keyFile} is too short or corrupt; delete it or set MCCA_VAULT_KEY.`);
    };
    if (fs.existsSync(keyFile)) return readExisting();
    // Write the complete key to a private temp file, then hard-link it into place: the link
    // either appears fully written or fails with EEXIST, so concurrent MCCA processes never
    // see a half-written key and all end up using the same one.
    const generated = crypto.randomBytes(32).toString('hex');
    const tmp = `${keyFile}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, `${generated}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    try {
      fs.linkSync(tmp, keyFile);
      return generated;
    } catch (e: any) {
      if (e?.code === 'EEXIST') return readExisting();
      throw e;
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  public storeSecret(key: string, plainTextValue: string): void {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);

    let encrypted = cipher.update(plainTextValue, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const tag = cipher.getAuthTag().toString('hex');

    this.entries.set(key, {
      key,
      encryptedData: encrypted,
      iv: iv.toString('hex'),
      tag,
      updatedAt: Date.now(),
    });
    this.persist();
  }

  public deleteSecret(key: string): boolean {
    const removed = this.entries.delete(key);
    if (removed) this.persist();
    return removed;
  }

  /** Writes a temporary file and renames it, so a crash never leaves a half-written vault. */
  private persist(): void {
    if (!this.storageFile) return;
    fs.mkdirSync(path.dirname(this.storageFile), { recursive: true, mode: 0o700 });
    const tmp = `${this.storageFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify([...this.entries.values()], null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.storageFile);
  }

  public retrieveSecret(key: string): string | null {
    const entry = this.entries.get(key);
    if (!entry) return null;

    try {
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.masterKey,
        Buffer.from(entry.iv, 'hex')
      );
      decipher.setAuthTag(Buffer.from(entry.tag, 'hex'));

      let decrypted = decipher.update(entry.encryptedData, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      return decrypted;
    } catch {
      // A wrong key or a modified entry must not look like a missing secret.
      throw new Error(`Vault secret "${key}" cannot be decrypted: wrong vault key (MCCA_VAULT_KEY / ~/.mcca/vault.key) or modified vault file.`);
    }
  }

  public getSecretCount(): number {
    return this.entries.size;
  }

  public listKeys(): string[] {
    return Array.from(this.entries.keys());
  }

  public hasSecret(key: string): boolean {
    return this.entries.has(key);
  }

  /**
   * Types the decrypted secret directly into the active OS window without echoing
   * the plaintext secret to telemetry, logs, or audit records.
   */
  public async injectSecretSecurely(os: IOSController, key: string): Promise<boolean> {
    const secret = this.retrieveSecret(key);
    if (!secret) return false;

    await os.executeAction({
      type: 'key_type_text',
      text: secret,
    });

    return true;
  }

  /**
   * Masks any known secrets if they appear in text strings or logs.
   */
  public maskText(text: string): string {
    let sanitized = text;
    for (const key of this.entries.keys()) {
      let val: string | null = null;
      try {
        val = this.retrieveSecret(key);
      } catch {
        continue; // an entry that cannot be decrypted cannot appear in the text either
      }
      if (val && val.length > 2) {
        sanitized = sanitized.replaceAll(val, `***REDACTED_${key.toUpperCase()}***`);
      }
    }
    return sanitized;
  }
}
