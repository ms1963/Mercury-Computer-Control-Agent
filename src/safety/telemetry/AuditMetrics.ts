import * as fs from 'node:fs';
import { AuditLogger } from '../AuditLogger.ts';
import { PrometheusMetricsExporter } from './PrometheusMetricsExporter.ts';

export interface AuditMetricsOptions {
  /** Audit log to read. Default: ~/.mcca/audit/audit.jsonl */
  filePath?: string;
  /** Verify chain + signatures with this public key (PEM). Default: the key stored next to the default log. */
  verify?: boolean;
}

/**
 * Prometheus metrics computed from the persistent, signed audit log. Every `mcca run`, `mcca shell`
 * and MCP task appends to this log, so the web console's /metrics endpoint reports real activity
 * even though it runs in a different process.
 */
export function auditMetricsText(opts: AuditMetricsOptions = {}): string {
  const file = opts.filePath ?? AuditLogger.defaultLogFile();
  // Only metrics that are actually derived from the log are exported (no static placeholders).
  const exp = new PrometheusMetricsExporter(false);
  exp.registerCounter('mcca_tasks_total', 'Tasks recorded in the audit log, by outcome');
  exp.registerCounter('mcca_action_count_total', 'OS actions executed, by action type');
  exp.registerCounter('mcca_risk_events_total', 'Guardrail verdicts recorded in the audit log');
  exp.registerCounter('mcca_action_blocked_total', 'Actions blocked by the safety guardrails, by action type');
  exp.registerCounter('mcca_action_errors_total', 'Actions that failed while executing, by action type');
  exp.registerGauge('mcca_audit_entries', 'Number of entries in the persistent audit log', 0);
  exp.registerGauge('mcca_audit_log_valid', '1 if the audit log hash chain and Ed25519 signatures verify, else 0', 0);
  exp.registerGauge('mcca_process_resident_memory_bytes', 'Resident memory of the process serving the metrics', process.memoryUsage().rss);
  exp.registerGauge('mcca_process_uptime_seconds', 'Uptime of the process serving the metrics', Math.round(process.uptime()));

  let entries = 0;
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      let e: any;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      entries++;
      const type = String(e.details?.type ?? 'unknown');
      switch (e.eventType) {
        case 'TASK_STARTED':
          exp.incrementCounter('mcca_tasks_total', { outcome: 'started' });
          break;
        case 'TASK_COMPLETED':
          exp.incrementCounter('mcca_tasks_total', { outcome: 'completed' });
          break;
        case 'TASK_FAILED':
          exp.incrementCounter('mcca_tasks_total', { outcome: 'failed' });
          break;
        case 'ACTION_EXECUTED':
          exp.incrementCounter('mcca_action_count_total', { type });
          break;
        case 'ACTION_BLOCKED':
          exp.incrementCounter('mcca_action_blocked_total', { type });
          exp.incrementCounter('mcca_risk_events_total', { verdict: 'blocked' });
          break;
        case 'ACTION_ERROR':
          exp.incrementCounter('mcca_action_errors_total', { type });
          break;
      }
    }
  }
  exp.setGauge('mcca_audit_entries', entries);

  if (opts.verify !== false && entries > 0) {
    const pubPath = file.replace(/audit[\\/]audit\.jsonl$/, 'audit-key.pub.pem');
    try {
      const report = AuditLogger.verifyFile(file, fs.readFileSync(pubPath, 'utf8'));
      exp.setGauge('mcca_audit_log_valid', report.ok ? 1 : 0);
    } catch {
      exp.setGauge('mcca_audit_log_valid', 0);
    }
  } else if (entries === 0) {
    exp.setGauge('mcca_audit_log_valid', 1);
  }
  return exp.generatePrometheusText();
}
