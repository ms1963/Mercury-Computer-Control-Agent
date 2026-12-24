import { describe, test, before, after } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { WebConsoleServer } from '../../src/cli/commands/web.ts';
import { createAgentRuntime, type AgentRuntime } from '../../src/runtime/AgentRuntime.ts';
import { createOSController } from '../../src/os/OSControllerFactory.ts';
import { AuditLogger } from '../../src/safety/AuditLogger.ts';
import type { IActionPlanner, PlannerDecision, PlannerObservation } from '../../src/planner/IActionPlanner.ts';

const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mcca-web-${name}-`));
const TOKEN = crypto.randomBytes(12).toString('hex');

/** Planner test double: replays a fixed list of decisions (no model involved). */
class FixedPlanner implements IActionPlanner {
  readonly name = 'fixed-test-planner';
  readonly needsImage = false;
  private i = 0;
  private readonly decisions: PlannerDecision[];
  constructor(decisions: PlannerDecision[]) {
    this.decisions = decisions;
  }
  reset(): void {
    this.i = 0;
  }
  async decide(_o: PlannerObservation): Promise<PlannerDecision> {
    return this.decisions[Math.min(this.i++, this.decisions.length - 1)];
  }
}

function makeServer(home: string, extra: Partial<ConstructorParameters<typeof WebConsoleServer>[0]> = {}) {
  let created = 0;
  const server = new WebConsoleServer({
    port: 0,
    token: TOKEN,
    auditFile: path.join(home, 'audit', 'audit.jsonl'),
    historyFile: path.join(home, 'web', 'history.json'),
    createRuntime: async (): Promise<AgentRuntime> => {
      created++;
      await new Promise((r) => setTimeout(r, 50)); // widen the race window for concurrent POSTs
      return createAgentRuntime({
        simulate: true,
        planner: new FixedPlanner([{ kind: 'done', summary: 'nothing left to do' }]),
        audit: AuditLogger.persistent(path.join(home, 'audit')),
        killSwitch: { handleSignals: false, stopFile: null },
        settleMs: 0,
      });
    },
    ...extra,
  });
  return { server, createdCount: () => created };
}

async function startedApi(server: WebConsoleServer) {
  const base = `http://127.0.0.1:${await server.listen()}`;
  const api = (p: string, init: RequestInit = {}) =>
    fetch(base + p, { ...init, headers: { 'X-MCCA-Token': TOKEN, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const waitIdle = async () => {
    for (let i = 0; i < 200; i++) {
      const t = await (await api('/api/task')).json();
      if (t.taskId && !t.running) return t;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('task did not finish');
  };
  const waitApproval = async () => {
    for (let i = 0; i < 200; i++) {
      const a = (await (await api('/api/approval')).json()).approvals;
      if (a.length) return a[0];
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('no approval request appeared');
  };
  return { base, api, waitIdle, waitApproval };
}

describe('Web console backend (real HTTP on 127.0.0.1)', () => {
  const home = tmp('home');
  const prevHome = process.env.MCCA_HOME;
  const { server, createdCount } = makeServer(home, { approvalTimeoutMs: 400 });
  let h: Awaited<ReturnType<typeof startedApi>>;
  before(async () => {
    process.env.MCCA_HOME = home;
    h = await startedApi(server);
  });
  after(async () => {
    await server.close();
    if (prevHome === undefined) delete process.env.MCCA_HOME;
    else process.env.MCCA_HOME = prevHome;
  });

  test('two concurrent POST /api/task: one is accepted, the other gets 409, one runtime is created', async () => {
    const body = JSON.stringify({ goal: 'open the calculator', steps: 3 });
    const [a, b] = await Promise.all([h.api('/api/task', { method: 'POST', body }), h.api('/api/task', { method: 'POST', body })]);
    assert.deepStrictEqual([a.status, b.status].sort(), [202, 409]);
    const t = await h.waitIdle();
    assert.strictEqual(t.result.success, true);
    assert.strictEqual(createdCount(), 1);
  });

  test('approval in the browser: approve lets the goal run, the decision is audited', async () => {
    assert.strictEqual((await h.api('/api/task', { method: 'POST', body: JSON.stringify({ goal: 'delete the file notes.txt' }) })).status, 202);
    const pending = await h.waitApproval();
    assert.match(pending.reason, /Deleting/);
    assert.ok(pending.expiresAt > Date.now());
    const status = await (await h.api('/api/status')).json();
    assert.strictEqual(status.approvals.length, 1);
    const r = await h.api('/api/approval', { method: 'POST', body: JSON.stringify({ requestId: pending.requestId, approve: true }) });
    assert.deepStrictEqual(await r.json(), { requestId: pending.requestId, approved: true });
    const t = await h.waitIdle();
    assert.strictEqual(t.result.success, true);
    assert.ok(!t.result.blocked);
    // Deciding twice is impossible.
    assert.strictEqual((await h.api('/api/approval', { method: 'POST', body: JSON.stringify({ requestId: pending.requestId, approve: false }) })).status, 404);
  });

  test('approval in the browser: deny blocks the goal', async () => {
    await h.api('/api/task', { method: 'POST', body: JSON.stringify({ goal: 'uninstall the old printer driver' }) });
    const pending = await h.waitApproval();
    assert.strictEqual((await h.api('/api/approval', { method: 'POST', body: JSON.stringify({ requestId: pending.requestId, approve: 'yes' }) })).status, 400);
    await h.api('/api/approval', { method: 'POST', body: JSON.stringify({ requestId: pending.requestId, approve: false }) });
    const t = await h.waitIdle();
    assert.strictEqual(t.result.success, false);
    assert.strictEqual(t.result.blocked, true);
  });

  test('approval without an answer is denied after the timeout', async () => {
    const started = Date.now();
    await h.api('/api/task', { method: 'POST', body: JSON.stringify({ goal: 'remove the temp folder' }) });
    await h.waitApproval();
    const t = await h.waitIdle();
    assert.strictEqual(t.result.blocked, true);
    assert.ok(Date.now() - started >= 350, 'denied only after the configured timeout');
    assert.strictEqual((await (await h.api('/api/approval')).json()).approvals.length, 0);
  });

  test('history lists finished tasks newest first and is persisted', async () => {
    const { history } = await (await h.api('/api/history')).json();
    assert.deepStrictEqual(
      history.slice(0, 4).map((e: any) => [e.goal, e.outcome]),
      [
        ['remove the temp folder', 'blocked'],
        ['uninstall the old printer driver', 'blocked'],
        ['delete the file notes.txt', 'completed'],
        ['open the calculator', 'completed'],
      ]
    );
    const saved = JSON.parse(fs.readFileSync(path.join(home, 'web', 'history.json'), 'utf8'));
    assert.strictEqual(saved.length, history.length);
    const again = new WebConsoleServer({ port: 0, token: TOKEN, historyFile: path.join(home, 'web', 'history.json') });
    const h2 = await startedApi(again);
    assert.strictEqual((await (await h2.api('/api/history')).json()).history.length, history.length);
    await again.close();
  });

  test('audit verification is cached until the log file changes', async () => {
    const orig = AuditLogger.verifyFile;
    let calls = 0;
    (AuditLogger as any).verifyFile = (...args: Parameters<typeof orig>) => {
      calls++;
      return orig.apply(AuditLogger, args);
    };
    try {
      const s1 = await (await h.api('/api/status')).json();
      await h.api('/api/status');
      await h.api('/api/status');
      assert.ok(calls <= 1, `verified ${calls} times for an unchanged file`);
      assert.strictEqual(s1.audit.ok, true);
      assert.ok(s1.audit.entries > 0);
      const before = calls;
      const file = path.join(home, 'audit', 'audit.jsonl');
      fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
      const s2 = await (await h.api('/api/status')).json();
      assert.strictEqual(calls, before + 1, 'a changed file is verified again');
      assert.strictEqual(s2.audit.ok, true);
    } finally {
      (AuditLogger as any).verifyFile = orig;
    }
  });

  test('screenshot of a simulated desktop is refused with 409 (no fake image)', async () => {
    const r = await h.api('/api/screenshot');
    assert.strictEqual(r.status, 409);
    assert.match((await r.json()).error, /did not return a PNG/);
    assert.strictEqual((await fetch(`${h.base}/api/screenshot`)).status, 401);
  });

  test('page, logo and security headers; bad JSON and long goals are rejected', async () => {
    const page = await fetch(`${h.base}/`);
    assert.strictEqual(page.status, 200);
    assert.match(page.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    assert.strictEqual(page.headers.get('x-frame-options'), 'DENY');
    const logo = await fetch(`${h.base}/assets/logo.png`);
    assert.strictEqual(logo.headers.get('content-type'), 'image/png');
    assert.deepStrictEqual([...Buffer.from(await logo.arrayBuffer()).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    assert.strictEqual((await h.api('/api/task', { method: 'POST', body: '{nope' })).status, 400);
    assert.strictEqual((await h.api('/api/task', { method: 'POST', body: JSON.stringify({ goal: 'x'.repeat(2001) }) })).status, 400);
  });

  test('a second server on the same port fails with a readable EADDRINUSE message', async () => {
    const port = Number(new URL(h.base).port);
    const other = new WebConsoleServer({ port, token: TOKEN, historyFile: null });
    await assert.rejects(other.listen(), /Port \d+ on 127\.0\.0\.1 is already in use/);
    await other.close();
  });
});

describe('Web console screenshot on the real desktop', () => {
  const canRun = process.platform === 'linux' && !!process.env.DISPLAY;
  test('GET /api/screenshot returns a real PNG from the X server', { skip: canRun ? false : 'needs Linux with DISPLAY' }, async () => {
    const server = new WebConsoleServer({ port: 0, token: TOKEN, historyFile: null, createController: () => createOSController({}) });
    const h = await startedApi(server);
    try {
      const r = await h.api('/api/screenshot');
      assert.strictEqual(r.status, 200, await r.clone().text());
      assert.strictEqual(r.headers.get('content-type'), 'image/png');
      const png = Buffer.from(await r.arrayBuffer());
      assert.deepStrictEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
      assert.ok(png.readUInt32BE(16) > 100 && png.readUInt32BE(20) > 100, 'real screen dimensions');
    } finally {
      await server.close();
    }
  });
});
