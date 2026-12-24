import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createAgentRuntime, type AgentRuntime } from '../../runtime/AgentRuntime.ts';
import { loadConfig, describeConfig } from '../../config/ConfigLoader.ts';
import { AuditLogger } from '../../safety/AuditLogger.ts';
import { auditMetricsText } from '../../safety/telemetry/AuditMetrics.ts';
import { MCCA_VERSION } from '../../version.ts';
import type { TaskEvent, TaskResult } from '../../types/task.ts';
import { listLearnedProcedures } from './observe.ts';
import type { CliArgs } from './CliArgs.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_HTML = path.join(HERE, '..', '..', '..', 'web', 'index.html');

export interface WebConsoleOptions {
  port?: number;
  /** Access token required for every /api call (default: random per start). */
  token?: string;
  simulate?: boolean;
  htmlPath?: string;
  /** Audit log shown in the console and used for /metrics (default ~/.mcca/audit/audit.jsonl). */
  auditFile?: string;
  /** Override runtime creation (tests). */
  createRuntime?: () => Promise<AgentRuntime>;
}

interface TaskState {
  taskId: string;
  goal: string;
  startedAt: number;
  running: boolean;
  events: TaskEvent[];
  result?: TaskResult;
  error?: string;
}

/**
 * Local operator console. Listens on 127.0.0.1 only. Every /api request must carry the
 * per-start token (X-MCCA-Token header), and the Host header must be a loopback name, so other
 * websites in the browser cannot drive the desktop (CSRF / DNS rebinding). /metrics is read-only.
 */
export class WebConsoleServer {
  readonly token: string;
  private readonly opts: WebConsoleOptions;
  private server: http.Server | null = null;
  private runtime: AgentRuntime | null = null;
  private task: TaskState | null = null;

  constructor(opts: WebConsoleOptions = {}) {
    this.opts = opts;
    this.token = opts.token ?? crypto.randomBytes(18).toString('base64url');
  }

  async listen(): Promise<number> {
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch((err) => this.json(res, 500, { error: err?.message || String(err) }));
    });
    await new Promise<void>((resolve) => this.server!.listen(this.opts.port ?? 3000, '127.0.0.1', resolve));
    return (this.server.address() as { port: number }).port;
  }

  async close(): Promise<void> {
    if (this.runtime) this.runtime.killSwitch.disarm();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  private json(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  private async readBody(req: http.IncomingMessage): Promise<any> {
    let data = '';
    for await (const chunk of req) {
      data += chunk;
      if (data.length > 64_000) throw new Error('Request body too large');
    }
    return data ? JSON.parse(data) : {};
  }

  private async getRuntime(): Promise<AgentRuntime> {
    if (!this.runtime) {
      this.runtime = this.opts.createRuntime
        ? await this.opts.createRuntime()
        : await createAgentRuntime({
            simulate: this.opts.simulate,
            // No interactive approvals in the browser yet: actions that need confirmation are refused.
            approvalHandler: async () => false,
            killSwitch: { handleSignals: false },
          });
      this.runtime.client.onEvent((e) => {
        if (this.task && e.taskId === this.task.taskId) this.task.events.push({ ...e, screenshotBase64: undefined });
      });
    }
    return this.runtime;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return this.json(res, 403, { error: 'Forbidden host' });
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = this.opts.htmlPath ?? DEFAULT_HTML;
      if (!fs.existsSync(html)) return this.json(res, 404, { error: 'web/index.html not found' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(fs.readFileSync(html));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
      res.end(auditMetricsText({ filePath: this.opts.auditFile }));
      return;
    }
    if (!url.pathname.startsWith('/api/')) return this.json(res, 404, { error: 'Not found' });

    const given = String(req.headers['x-mcca-token'] || '');
    const ok = given.length === this.token.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(this.token));
    if (!ok) return this.json(res, 401, { error: 'Missing or invalid X-MCCA-Token' });

    if (req.method === 'GET' && url.pathname === '/api/status') {
      const cfg = loadConfig();
      const file = this.opts.auditFile ?? AuditLogger.defaultLogFile();
      const pub = file.replace(/audit[\\/]audit\.jsonl$/, 'audit-key.pub.pem');
      let audit: unknown = { file, entries: 0, ok: true };
      if (fs.existsSync(file) && fs.existsSync(pub)) audit = AuditLogger.verifyFile(file, fs.readFileSync(pub, 'utf8'));
      return this.json(res, 200, {
        version: MCCA_VERSION,
        platform: process.platform,
        simulate: !!this.opts.simulate,
        runtime: this.runtime
          ? { desktop: this.runtime.simulated ? 'simulated' : `real ${this.runtime.os.getPlatform()}`, planner: this.runtime.planner?.name ?? null }
          : null,
        config: describeConfig(cfg),
        audit,
        task: this.taskSummary(),
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/audit') {
      const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit')) || 50));
      const file = this.opts.auditFile ?? AuditLogger.defaultLogFile();
      const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
      const entries = lines.slice(-limit).reverse().map((l) => {
        try {
          const e = JSON.parse(l);
          return { seq: e.sequenceNumber, time: e.timestamp, event: e.eventType ?? 'ACTION', details: e.details ?? e.action, hash: e.hash };
        } catch {
          return { event: 'UNPARSEABLE' };
        }
      });
      return this.json(res, 200, { file, total: lines.length, entries });
    }
    if (req.method === 'GET' && url.pathname === '/api/task') {
      const since = Number(url.searchParams.get('since')) || 0;
      return this.json(res, 200, this.task ? { ...this.taskSummary(), events: this.task.events.slice(since) } : { task: null });
    }
    if (req.method === 'GET' && url.pathname === '/api/learned') {
      return this.json(res, 200, { procedures: listLearnedProcedures() });
    }
    if (req.method === 'POST' && url.pathname === '/api/task') {
      if (this.task?.running) return this.json(res, 409, { error: 'A task is already running' });
      const body = await this.readBody(req);
      const goal = String(body.goal || '').trim();
      if (!goal) return this.json(res, 400, { error: 'goal is required' });
      const steps = Math.max(1, Math.min(200, Number(body.steps) || 25));
      let runtime: AgentRuntime;
      try {
        runtime = await this.getRuntime();
      } catch (err: any) {
        return this.json(res, 503, { error: err.message });
      }
      runtime.killSwitch.reset();
      const state: TaskState = { taskId: `web-${Date.now()}`, goal, startedAt: Date.now(), running: true, events: [] };
      this.task = state;
      runtime.client
        .submitTask({ taskId: state.taskId, goal, maxIterations: steps, environment: 'desktop' })
        .then((r) => (state.result = r))
        .catch((err) => (state.error = err?.message || String(err)))
        .finally(() => (state.running = false));
      return this.json(res, 202, this.taskSummary());
    }
    if (req.method === 'POST' && url.pathname === '/api/stop') {
      if (!this.runtime || !this.task?.running) return this.json(res, 200, { stopped: false, message: 'No task running' });
      this.runtime.killSwitch.triggerKill('Stopped from the web console');
      return this.json(res, 200, { stopped: true });
    }
    return this.json(res, 404, { error: 'Not found' });
  }

  private taskSummary() {
    const t = this.task;
    if (!t) return null;
    return { taskId: t.taskId, goal: t.goal, startedAt: t.startedAt, running: t.running, eventCount: t.events.length, result: t.result ?? null, error: t.error ?? null };
  }
}

/** mcca web [--port 3000] [--simulate] */
export async function cmdWeb(cli: CliArgs): Promise<void> {
  const server = new WebConsoleServer({ port: parseInt(cli.flag('--port') || '3000', 10) || 3000, simulate: cli.simulate });
  const port = await server.listen();
  console.log(`MCCA Web Console (local only): http://127.0.0.1:${port}/#token=${server.token}`);
  console.log(`Prometheus metrics: http://127.0.0.1:${port}/metrics`);
  console.log('Open the URL above in a browser on this machine. Press Ctrl+C to stop.');
  process.once('SIGINT', () => server.close().then(() => process.exit(0)));
}
