import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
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

  constructor(masterSecret?: string) {
    const rawSecret = masterSecret || process.env.MCCA_VAULT_KEY || CredentialVault.loadOrCreateKeyFile();
    this.masterKey = crypto.createHash('sha256').update(rawSecret).digest();
  }

  /**
   * There is deliberately no built-in default key. Without an explicit secret or
   * MCCA_VAULT_KEY, a random 256-bit key is generated once and stored in
   * ~/.mcca/vault.key with permissions 0600.
   */
  public static loadOrCreateKeyFile(keyFile: string = mccaPath('vault.key')): string {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
      throw new Error(`Vault key file ${keyFile} is too short or corrupt; delete it or set MCCA_VAULT_KEY.`);
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, generated + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return generated;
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
      return null;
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
      const val = this.retrieveSecret(key);
      if (val && val.length > 2) {
        sanitized = sanitized.replaceAll(val, `***REDACTED_${key.toUpperCase()}***`);
      }
    }
    return sanitized;
  }
}
