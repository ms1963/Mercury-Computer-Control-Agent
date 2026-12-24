import { AuditLogger } from '../../safety/AuditLogger.ts';

/** mcca audit: verifies hash chain + Ed25519 signatures of the persistent audit log. */
export async function cmdAudit(): Promise<void> {
  const report = AuditLogger.persistent().verifyLog();
  console.log(`[MCCA Audit] Log: ${report.file ?? '(in-memory only)'}`);
  console.log(
    `[MCCA Audit] Entries: ${report.entries} | Hash chain + Ed25519 signatures: ${report.ok ? 'PASS' : 'FAIL'}${report.error ? ` (${report.error})` : ''}`
  );
  process.exitCode = report.ok ? 0 : 3;
}
