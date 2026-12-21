import * as crypto from 'node:crypto';
import * as fs from 'node:fs';

export interface AuditEntry {
  sequenceNumber: number;
  timestamp: string;
  action: any;
  eventType?: string;
  details?: any;
  screenshotHash: string;
  previousEntryHash: string;
  signature: string;
}

export class AuditLogger {
  private inMemoryLedger: AuditEntry[] = [];
  private lastHash: string = 'GENESIS_HASH_BLOCK';
  private sequenceCounter: number = 0;

  private logFilePath?: string;

  constructor(logFilePath?: string) {
    this.logFilePath = logFilePath;
  }

  public logAction(action: any, screenshotBuffer: Buffer): AuditEntry {
    this.sequenceCounter++;
    const screenshotHash = crypto.createHash('sha256').update(screenshotBuffer).digest('hex');

    const entryData = {
      sequenceNumber: this.sequenceCounter,
      timestamp: new Date().toISOString(),
      action,
      screenshotHash,
      previousEntryHash: this.lastHash,
    };

    const signature = crypto.createHash('sha256').update(JSON.stringify(entryData)).digest('hex');
    this.lastHash = signature;

    const fullRecord: AuditEntry = {
      ...entryData,
      signature,
    };

    this.inMemoryLedger.push(fullRecord);

    if (this.logFilePath) {
      try {
        fs.appendFileSync(this.logFilePath, JSON.stringify(fullRecord) + '\n');
      } catch {
        // Fallback to in-memory ledger
      }
    }

    return fullRecord;
  }

  public log(eventType: string, details: any, screenshotBuffer: Buffer = Buffer.from('guardrail_event')): AuditEntry {
    this.sequenceCounter++;
    const screenshotHash = crypto.createHash('sha256').update(screenshotBuffer).digest('hex');

    const entryData = {
      sequenceNumber: this.sequenceCounter,
      timestamp: new Date().toISOString(),
      action: { eventType, ...details },
      eventType,
      details,
      screenshotHash,
      previousEntryHash: this.lastHash,
    };

    const signature = crypto.createHash('sha256').update(JSON.stringify(entryData)).digest('hex');
    this.lastHash = signature;

    const fullRecord: AuditEntry = {
      ...entryData,
      signature,
    };

    this.inMemoryLedger.push(fullRecord);

    if (this.logFilePath) {
      try {
        fs.appendFileSync(this.logFilePath, JSON.stringify(fullRecord) + '\n');
      } catch {
        // Fallback to in-memory ledger
      }
    }

    return fullRecord;
  }

  public getLedger(): AuditEntry[] {
    return [...this.inMemoryLedger];
  }

  public verifyIntegrity(): boolean {
    let currentExpectedPrev = 'GENESIS_HASH_BLOCK';
    for (const entry of this.inMemoryLedger) {
      if (entry.previousEntryHash !== currentExpectedPrev) {
        return false;
      }
      const entryData = {
        sequenceNumber: entry.sequenceNumber,
        timestamp: entry.timestamp,
        action: entry.action,
        screenshotHash: entry.screenshotHash,
        previousEntryHash: entry.previousEntryHash,
      };
      const recalculated = crypto.createHash('sha256').update(JSON.stringify(entryData)).digest('hex');
      if (recalculated !== entry.signature) {
        return false;
      }
      currentExpectedPrev = entry.signature;
    }
    return true;
  }
}
