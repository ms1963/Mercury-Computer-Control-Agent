import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createAgentRuntime, type AgentRuntime } from '../../runtime/AgentRuntime.ts';
import { createOSController } from '../../os/OSControllerFactory.ts';
import type { IOSController } from '../../os/IOSController.ts';
import { loadConfig } from '../../config/ConfigLoader.ts';
import { mccaHome } from '../../config/paths.ts';
import { AuditLogger } from '../../safety/AuditLogger.ts';
import { auditMetricsText } from '../../safety/telemetry/AuditMetrics.ts';
import type { UserApprovalRequest } from '../../safety/guardrails/EnterpriseSafetyGuardrailsEngine.ts';
import { describeAction } from '../../types/describeAction.ts';
import { MCCA_VERSION } from '../../version.ts';
import type { TaskEvent, TaskResult } from '../../types/task.ts';
import type { UsageTotals } from '../../planner/UsageMeter.ts';
import { prepareScreenshotForModel } from '../../perception/image/ScreenshotScaler.ts';
import type { ScreenCapture } from '../../types/perception.ts';
import { listLearnedProcedures } from './observe.ts';
import { checkPermissions, openMacSettings, saveSetup, SetupInputError, setupState, testModelConnection, type PermissionReport } from '../../setup/FirstRun.ts';
import { REAL_DEMO_GOAL } from './run.ts';
import type { CliArgs } from './CliArgs.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..', '..', '..');
const DEFAULT_HTML = path.join(ROOT, 'web', 'index.html');
const START_HTML = path.join(ROOT, 'web', 'start.html');
const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
};
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
const STATIC_ASSETS: Record<string, string> = {
  '/assets/logo.png': path.join(ROOT, 'assets', 'logo.png'),
  '/assets/favicon.png': path.join(ROOT, 'assets', 'favicon.png'),
};
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const HISTORY_LIMIT = 50;

export interface WebConsoleOptions {
  port?: number;
  /** Access token required for every /api call (default: random per start). */
  token?: string;
  htmlPath?: string;
  /** Audit log shown in the console and used for /metrics (default ~/.mcca/audit/audit.jsonl). */
  auditFile?: string;
  /** Override runtime creation (tests, embedding). The console installs its own approval handler on it. */
  createRuntime?: () => Promise<AgentRuntime>;
  /** Controller used for /api/screenshot before a runtime exists (default: the real desktop controller). */
  createController?: () => Promise<IOSController>;
  /** Pending approvals are DENIED after this many ms without an operator decision (default 120 s). */
  approvalTimeoutMs?: number;
  /** Task history file (default $MCCA_HOME/web/history.json). Set to null to keep history in memory only. */
  historyFile?: string | null;
  /** Guided first run (`mcca start`): overrides for tests. Defaults are the real setup, model test and permission checks. */
  setup?: {
    save?: typeof saveSetup;
    testModel?: typeof testModelConnection;
    permissions?: () => Promise<PermissionReport>;
    openSettings?: (pane: unknown) => Promise<void>;
  };
}

interface TaskState {
  taskId: string;
  goal: string;
  /** 'agent': MCCA operates the desktop. 'guide': MCCA highlights the steps and the user performs them. */
  mode: 'agent' | 'guide';
  startedAt: number;
  finishedAt?: number;
  running: boolean;
  events: TaskEvent[];
  result?: TaskResult;
  error?: string;
  /** Latest token/cost totals reported by the execution loop. */
  usage?: UsageTotals;
  /** Small previews of the images sent to the model, per step (memory only, never written to disk). */
  previews: Map<number, { png: Buffer; redacted: boolean }>;
}

/** Longest edge of a step preview, and how many previews a task keeps. */
const PREVIEW_EDGE = 240;
const PREVIEW_LIMIT = 60;

export interface TaskHistoryEntry {
  taskId: string;
  goal: string;
  startedAt: number;
  finishedAt: number;
  success: boolean;
  /** 'completed' | 'failed' | 'blocked' | 'stopped' | 'error' */
  outcome: string;
  message: string;
  iterations: number;
  usage?: UsageTotals;
}

interface PendingApproval {
  request: UserApprovalRequest;
  description: string;
  createdAt: number;
  expiresAt: number;
  resolve: (approved: boolean) => void;
  timer: NodeJS.Timeout;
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
  private runtimePromise: Promise<AgentRuntime> | null = null;
  private controller: Promise<IOSController> | null = null;
  private screenshotInFlight: Promise<Buffer> | null = null;
  private task: TaskState | null = null;
  private history: TaskHistoryEntry[] = [];
  private pending = new Map<string, PendingApproval>();
  private auditCache: { key: string; value: unknown } | null = null;

  constructor(opts: WebConsoleOptions = {}) {
    this.opts = opts;
    this.token = opts.token ?? crypto.randomBytes(18).toString('base64url');
    this.history = this.loadHistory();
  }

  /** Starts listening on 127.0.0.1. Rejects with a readable message when the port is taken. */
  async listen(): Promise<number> {
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((err) => {
        if (!res.headersSent) this.json(res, err?.status ?? 500, { error: err?.message || String(err) });
        else res.end();
      });
    });
    this.server = server;
    const port = this.opts.port ?? 3000;
    await new Promise<void>((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        this.server = null;
        if (err.code === 'EADDRINUSE') reject(new Error(`Port ${port} on 127.0.0.1 is already in use. Stop the other process or start with --port <n>.`));
        else if (err.code === 'EACCES') reject(new Error(`No permission to listen on port ${port}. Use a port above 1024 (--port <n>).`));
        else reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
    return (server.address() as { port: number }).port;
  }

  async close(): Promise<void> {
    this.denyAllPending('Web console closed');
    if (this.runtime) this.runtime.killSwitch.disarm();
    const server = this.server;
    this.server = null;
    if (!server) return;
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private json(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  private async readBody(req: http.IncomingMessage): Promise<any> {
    let data = '';
    for await (const chunk of req) {
      data += chunk;
      if (data.length > 64_000) throw Object.assign(new Error('Request body too large'), { status: 413 });
    }
    try {
      return data ? JSON.parse(data) : {};
    } catch {
      throw Object.assign(new Error('Request body is not valid JSON'), { status: 400 });
    }
  }

  /** Creates the runtime once; concurrent callers share the same promise (no double creation). */
  private getRuntime(): Promise<AgentRuntime> {
    if (!this.runtimePromise) {
      this.runtimePromise = (async () => {
        const rt = this.opts.createRuntime
          ? await this.opts.createRuntime()
          : await createAgentRuntime({ killSwitch: { handleSignals: false } });
        rt.validator.getGuardrailsEngine().setApprovalHandler((req) => this.awaitOperatorApproval(req));
        rt.client.onEvent((e) => {
          if (this.task && e.taskId === this.task.taskId) {
            this.task.events.push({ ...e, screenshotBase64: undefined });
            if (e.usage) this.task.usage = e.usage;
          }
        });
        // Step previews are made from the image the model received (redacted when redaction is on), so they
        // never show more than was sent; they stay in memory and are served only behind the token check.
        rt.loop.setModelImageSink((img) => {
          const t = this.task;
          if (!t || img.taskId !== t.taskId || t.previews.size >= PREVIEW_LIMIT) return;
          const small = prepareScreenshotForModel({ buffer: img.png, width: img.width, height: img.height } as ScreenCapture, PREVIEW_EDGE);
          t.previews.set(img.step, { png: small.buffer, redacted: img.redacted });
        });
        this.runtime = rt;
        return rt;
      })();
      // A failed creation (e.g. no model configured) may be retried after the operator fixes it.
      this.runtimePromise.catch(() => {
        this.runtimePromise = null;
      });
    }
    return this.runtimePromise;
  }

  /** Drops the runtime so the next task uses a configuration saved from the start page. */
  private resetRuntime(): void {
    if (this.runtime) this.runtime.killSwitch.disarm();
    this.runtime = null;
    this.runtimePromise = null;
  }

  // ---------- approvals ----------

  /** Approval handler installed on the runtime: waits for the browser, denies on timeout or stop. */
  private awaitOperatorApproval(request: UserApprovalRequest): Promise<boolean> {
    const timeoutMs = this.opts.approvalTimeoutMs ?? 120_000;
    return new Promise<boolean>((resolve) => {
      const done = (approved: boolean) => {
        const p = this.pending.get(request.requestId);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(request.requestId);
        resolve(approved);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      timer.unref?.();
      let description = request.reason;
      try {
        if (request.action && request.action.type !== 'wait') description = `${describeAction(request.action)} — ${request.reason}`;
      } catch {
        // describeAction only formats text; keep the plain reason if the action is unusual.
      }
      this.pending.set(request.requestId, { request, description, createdAt: Date.now(), expiresAt: Date.now() + timeoutMs, resolve: done, timer });
    });
  }

  private denyAllPending(_why: string): void {
    for (const p of [...this.pending.values()]) p.resolve(false);
  }

  private pendingList() {
    return [...this.pending.values()].map((p) => ({
      requestId: p.request.requestId,
      category: p.request.category ?? null,
      reason: p.request.reason,
      description: p.description,
      windowTitle: p.request.context?.windowTitle ?? null,
      actionType: p.request.action?.type ?? null,
      // Program starts show exactly what would run, argument by argument.
      launch: p.request.action?.type === 'launch_app' ? { app: p.request.action.app, args: p.request.action.args ?? [] } : null,
      createdAt: p.createdAt,
      expiresAt: p.expiresAt,
    }));
  }

  // ---------- history ----------

  private historyPath(): string | null {
    if (this.opts.historyFile === null) return null;
    return this.opts.historyFile ?? path.join(mccaHome(), 'web', 'history.json');
  }

  private loadHistory(): TaskHistoryEntry[] {
    const file = this.historyPath();
    if (!file || !fs.existsSync(file)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(parsed) ? parsed.slice(0, HISTORY_LIMIT) : [];
    } catch (err: any) {
      console.warn(`[MCCA Web] Ignoring unreadable task history ${file}: ${err.message}`);
      return [];
    }
  }

  private recordHistory(state: TaskState): void {
    const entry: TaskHistoryEntry = {
      taskId: state.taskId,
      goal: state.goal,
      startedAt: state.startedAt,
      finishedAt: state.finishedAt ?? Date.now(),
      success: !!state.result?.success,
      outcome: state.error
        ? 'error'
        : state.result?.aborted
          ? 'stopped'
          : state.result?.blocked
            ? 'blocked'
            : state.result?.success
              ? 'completed'
              : 'failed',
      message: state.error ?? state.result?.message ?? '',
      iterations: state.result?.iterations ?? 0,
      usage: state.result?.usage ?? state.usage,
    };
    this.history = [entry, ...this.history].slice(0, HISTORY_LIMIT);
    const file = this.historyPath();
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, JSON.stringify(this.history, null, 2), { mode: 0o600 });
    } catch (err: any) {
      console.warn(`[MCCA Web] Could not save task history to ${file}: ${err.message}`);
    }
  }

  // ---------- audit ----------

  /** Verifies the signed audit log; re-verifies only when the file (or its key) changed. */
  private auditStatus(): unknown {
    const file = this.opts.auditFile ?? AuditLogger.defaultLogFile();
    const pub = file.replace(/audit[\\/]audit\.jsonl$/, 'audit-key.pub.pem');
    if (!fs.existsSync(file) || !fs.existsSync(pub)) return { file, entries: 0, ok: true };
    const a = fs.statSync(file);
    const b = fs.statSync(pub);
    const key = `${a.size}:${a.mtimeMs}:${b.size}:${b.mtimeMs}`;
    if (this.auditCache?.key !== key) {
      this.auditCache = { key, value: AuditLogger.verifyFile(file, fs.readFileSync(pub, 'utf8')) };
    }
    return this.auditCache.value;
  }

  // ---------- screenshot ----------

  private async screenshotPng(): Promise<Buffer> {
    if (!this.screenshotInFlight) {
      this.screenshotInFlight = (async () => {
        let os: IOSController;
        if (this.runtime) os = this.runtime.os;
        else {
          if (!this.controller) {
            this.controller = this.opts.createController ? this.opts.createController() : createOSController({});
            this.controller.catch(() => {
              this.controller = null;
            });
          }
          os = await this.controller;
        }
        const cap = await os.captureScreen();
        if (!cap.buffer.subarray(0, 4).equals(PNG_MAGIC)) {
          throw Object.assign(new Error('The active desktop controller did not return a PNG image (simulated desktop?).'), { status: 409 });
        }
        return cap.buffer;
      })().finally(() => {
        this.screenshotInFlight = null;
      });
    }
    return this.screenshotInFlight;
  }

  // ---------- routing ----------

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const hostHeader = String(req.headers.host || '');
    const host = hostHeader.replace(/:\d+$/, '');
    if (!LOOPBACK_HOSTS.includes(host)) return this.json(res, 403, { error: 'Forbidden host' });
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    const page = req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html') ? (this.opts.htmlPath ?? DEFAULT_HTML) : req.method === 'GET' && url.pathname === '/start' ? START_HTML : null;
    if (page) {
      if (!fs.existsSync(page)) return this.json(res, 404, { error: `${path.basename(page)} not found` });
      res.writeHead(200, PAGE_HEADERS);
      res.end(fs.readFileSync(page));
      return;
    }
    if (req.method === 'GET' && STATIC_ASSETS[url.pathname]) {
      const file = STATIC_ASSETS[url.pathname];
      if (!fs.existsSync(file)) return this.json(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=3600' });
      res.end(fs.readFileSync(file));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
      res.end(auditMetricsText({ filePath: this.opts.auditFile }));
      return;
    }
    if (!url.pathname.startsWith('/api/')) return this.json(res, 404, { error: 'Not found' });

    // Requests from other websites (CSRF) are refused even before the token check: a browser always sends Origin
    // on cross-site POSTs, and Sec-Fetch-Site marks cross-site requests in current browsers.
    const origin = req.headers.origin;
    if (origin !== undefined && !LOOPBACK_HOSTS.some((h) => origin === `http://${h}${hostHeader.slice(host.length)}`)) {
      return this.json(res, 403, { error: 'Forbidden origin' });
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') return this.json(res, 403, { error: 'Cross-site requests are not allowed' });
    const given = String(req.headers['x-mcca-token'] || '');
    const ok = given.length === this.token.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(this.token));
    if (!ok) return this.json(res, 401, { error: 'Missing or invalid X-MCCA-Token' });
    // A JSON body can only be sent cross-origin after a CORS preflight, which this server never answers.
    if (req.method === 'POST' && !/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) {
      return this.json(res, 415, { error: 'Content-Type must be application/json' });
    }

    if (url.pathname.startsWith('/api/setup/')) return this.handleSetup(req, res, url);

    if (req.method === 'GET' && url.pathname === '/api/status') {
      return this.json(res, 200, {
        version: MCCA_VERSION,
        platform: process.platform,
        runtime: this.runtime
          ? { desktop: this.runtime.simulated ? 'simulated' : `real ${this.runtime.os.getPlatform()}`, planner: this.runtime.planner?.name ?? null }
          : null,
        config: (() => {
          // No part of the API key leaves the process, not even a prefix.
          const c = loadConfig();
          return { provider: c.provider ?? null, model: c.model ?? null, agentMode: c.agentMode, configured: c.configured, apiKeySet: !!c.apiKey, sources: c.sources };
        })(),
        audit: this.auditStatus(),
        task: this.taskSummary(),
        approvals: this.pendingList(),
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
      const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
      return this.json(res, 200, this.task ? { ...this.taskSummary(), events: this.task.events.slice(since), approvals: this.pendingList() } : { task: null, approvals: this.pendingList() });
    }
    if (req.method === 'GET' && url.pathname === '/api/history') {
      return this.json(res, 200, { history: this.history });
    }
    if (req.method === 'GET' && url.pathname === '/api/learned') {
      return this.json(res, 200, { procedures: listLearnedProcedures() });
    }
    if (req.method === 'GET' && url.pathname === '/api/screenshot') {
      try {
        const png = await this.screenshotPng();
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'Content-Length': png.length });
        res.end(png);
      } catch (err: any) {
        this.json(res, err.status ?? 503, { error: err.message || String(err) });
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/preview') {
      const p = this.task?.previews.get(Number(url.searchParams.get('step')));
      if (!p) return this.json(res, 404, { error: 'No preview for this step' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'Content-Length': p.png.length });
      res.end(p.png);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/approval') {
      return this.json(res, 200, { approvals: this.pendingList() });
    }
    if (req.method === 'POST' && url.pathname === '/api/approval') {
      const body = await this.readBody(req);
      const p = this.pending.get(String(body.requestId || ''));
      if (!p) return this.json(res, 404, { error: 'No pending approval with this requestId (already decided or expired)' });
      if (typeof body.approve !== 'boolean') return this.json(res, 400, { error: 'approve must be true or false' });
      p.resolve(body.approve);
      return this.json(res, 200, { requestId: p.request.requestId, approved: body.approve });
    }
    if (req.method === 'POST' && url.pathname === '/api/task') {
      if (this.task?.running) return this.json(res, 409, { error: 'A task is already running' });
      const body = await this.readBody(req);
      const goal = body.testTask === true ? REAL_DEMO_GOAL : String(body.goal || '').trim();
      if (!goal) return this.json(res, 400, { error: 'goal is required' });
      if (goal.length > 2000) return this.json(res, 400, { error: 'goal is too long (max 2000 characters)' });
      const steps = Math.max(1, Math.min(200, Number(body.steps) || 25));
      if (body.mode !== undefined && body.mode !== 'agent' && body.mode !== 'guide') return this.json(res, 400, { error: "mode must be 'agent' or 'guide'" });
      const mode: 'agent' | 'guide' = body.mode === 'guide' ? 'guide' : 'agent';
      // Claim the slot before awaiting runtime creation so a second POST gets 409 instead of racing.
      const state: TaskState = { taskId: `web-${mode === 'guide' ? 'guide-' : ''}${Date.now()}-${crypto.randomBytes(3).toString('hex')}`, goal, mode, startedAt: Date.now(), running: true, events: [], previews: new Map() };
      const previous = this.task;
      this.task = state;
      let runtime: AgentRuntime;
      try {
        runtime = await this.getRuntime();
      } catch (err: any) {
        this.task = previous;
        return this.json(res, 503, { error: err.message });
      }
      runtime.killSwitch.reset();
      const ctx = { taskId: state.taskId, goal, maxIterations: steps, environment: 'desktop' as const };
      const run =
        mode === 'guide'
          ? runtime.guide.guide(ctx, (e) => {
              state.events.push({ ...e, screenshotBase64: undefined });
              if (e.usage) state.usage = e.usage;
            })
          : runtime.client.submitTask(ctx);
      run
        .then((r) => {
          state.result = r;
        })
        .catch((err) => {
          state.error = err?.message || String(err);
        })
        .finally(() => {
          state.running = false;
          state.finishedAt = Date.now();
          this.denyAllPending('Task finished');
          this.recordHistory(state);
        });
      return this.json(res, 202, this.taskSummary());
    }
    if (req.method === 'POST' && url.pathname === '/api/guide/command') {
      const body = await this.readBody(req);
      const cmd = String(body.cmd || '');
      if (cmd !== 'next' && cmd !== 'repeat' && cmd !== 'quit') return this.json(res, 400, { error: "cmd must be 'next', 'repeat' or 'quit'" });
      if (!this.runtime || !this.task?.running || this.task.mode !== 'guide') return this.json(res, 409, { error: 'No guidance session is running' });
      return this.json(res, 200, { cmd, accepted: this.runtime.guide.command(cmd) });
    }
    if (req.method === 'POST' && url.pathname === '/api/stop') {
      if (!this.runtime || !this.task?.running) return this.json(res, 200, { stopped: false, message: 'No task running' });
      this.runtime.killSwitch.triggerKill('Stopped from the web console');
      this.denyAllPending('Stopped from the web console');
      return this.json(res, 200, { stopped: true });
    }
    return this.json(res, 404, { error: 'Not found' });
  }

  /** Guided first run (`mcca start`). Token-protected like every /api call; the key never leaves the process. */
  private async handleSetup(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
    const s = this.opts.setup ?? {};
    try {
      if (req.method === 'GET' && url.pathname === '/api/setup/state') {
        return this.json(res, 200, { ...setupState(), testGoal: REAL_DEMO_GOAL });
      }
      if (req.method === 'POST' && url.pathname === '/api/setup/config') {
        if (this.task?.running) return this.json(res, 409, { error: 'A task is running. Wait until it has finished, then save again.' });
        const body = await this.readBody(req);
        const state = (s.save ?? saveSetup)({ provider: body.provider, apiKey: body.apiKey, model: body.model, baseUrl: body.baseUrl });
        this.resetRuntime();
        return this.json(res, 200, state);
      }
      if (req.method === 'POST' && url.pathname === '/api/setup/test-model') {
        return this.json(res, 200, await (s.testModel ?? testModelConnection)());
      }
      if (req.method === 'GET' && url.pathname === '/api/setup/permissions') {
        return this.json(res, 200, await (s.permissions ?? (() => checkPermissions()))());
      }
      if (req.method === 'POST' && url.pathname === '/api/setup/open-settings') {
        const body = await this.readBody(req);
        await (s.openSettings ?? openMacSettings)(body.pane);
        return this.json(res, 200, { opened: true });
      }
    } catch (err: any) {
      if (err instanceof SetupInputError || err?.status === 400) return this.json(res, 400, { error: err.message });
      throw err;
    }
    return this.json(res, 404, { error: 'Not found' });
  }

  private taskSummary() {
    const t = this.task;
    if (!t) return null;
    return {
      taskId: t.taskId,
      goal: t.goal,
      mode: t.mode,
      startedAt: t.startedAt,
      finishedAt: t.finishedAt ?? null,
      running: t.running,
      eventCount: t.events.length,
      result: t.result ?? null,
      error: t.error ?? null,
      usage: t.result?.usage ?? t.usage ?? null,
      previews: [...t.previews.entries()].map(([step, p]) => ({ step, redacted: p.redacted })),
    };
  }
}

/** mcca web [--port 3000]: always the real desktop (simulation is only for tests and `mcca demo --simulate`). */
export async function cmdWeb(cli: CliArgs): Promise<void> {
  const server = new WebConsoleServer({ port: parseInt(cli.flag('--port') || '3000', 10) || 3000 });
  let port: number;
  try {
    port = await server.listen();
  } catch (err: any) {
    console.error(`[MCCA Web] ${err.message}`);
    process.exitCode = 1;
    return;
  }
  console.log(`MCCA Web Console (local only): http://127.0.0.1:${port}/#token=${server.token}`);
  console.log(`Prometheus metrics: http://127.0.0.1:${port}/metrics`);
  console.log('Open the URL above in a browser on this machine. Press Ctrl+C to stop.');
  process.once('SIGINT', () => server.close().then(() => process.exit(0)));
}
