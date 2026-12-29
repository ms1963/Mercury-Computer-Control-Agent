import { describe, test, before, after } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { WebConsoleServer } from '../../src/cli/commands/web.ts';
import { START_HINT, startGuidedSetup } from '../../src/cli/commands/start.ts';
import { REAL_DEMO_GOAL } from '../../src/cli/commands/run.ts';
import { createAgentRuntime, type AgentRuntime } from '../../src/runtime/AgentRuntime.ts';
import { AuditLogger } from '../../src/safety/AuditLogger.ts';
import { SetupInputError, type SetupInput } from '../../src/setup/FirstRun.ts';
import type { PlannerDecision } from '../../src/planner/IActionPlanner.ts';

const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mcca-start-${name}-`));
const TOKEN = crypto.randomBytes(16).toString('hex');
const SECRET = 'sk-or-v1-never-show-this-key-0123456789';

/** The test task's planner tries a dangerous step first: the approval guardrail must stop it. */
function dangerousThenDone(): { decide: () => Promise<PlannerDecision>; reset: () => void; name: string; needsImage: boolean } {
  let n = 0;
  return {
    name: 'dangerous-test-planner',
    needsImage: false,
    reset: () => {
      n = 0;
    },
    decide: async () =>
      n++ === 0
        ? { kind: 'actions', actions: [{ type: 'key_type_text', text: 'rm -rf ~/old-project' }, { type: 'key_press', key: 'Return' }], reasoning: 'clean up' }
        : { kind: 'done', summary: 'done' },
  };
}

describe('mcca start: guided first-run page and setup API (real HTTP on 127.0.0.1)', () => {
  const home = tmp('home');
  const prevHome = process.env.MCCA_HOME;
  const saved: SetupInput[] = [];
  let server: WebConsoleServer;
  let base = '';
  const api = (p: string, init: RequestInit = {}) =>
    fetch(base + p, { ...init, headers: { 'X-MCCA-Token': TOKEN, 'Content-Type': 'application/json', ...(init.headers || {}) } });

  before(async () => {
    process.env.MCCA_HOME = home;
    server = new WebConsoleServer({
      port: 0,
      token: TOKEN,
      auditFile: path.join(home, 'audit', 'audit.jsonl'),
      historyFile: null,
      approvalTimeoutMs: 5000,
      createRuntime: async (): Promise<AgentRuntime> =>
        createAgentRuntime({
          simulate: true,
          planner: dangerousThenDone(),
          audit: AuditLogger.persistent(path.join(home, 'audit')),
          killSwitch: { handleSignals: false, stopFile: null },
          settleMs: 0,
        }),
      setup: {
        save: (input) => {
          if (input.apiKey === 'bad key') throw new SetupInputError('The API key must not contain spaces or line breaks.');
          saved.push(input);
          return { configured: true, provider: 'openrouter', providerName: 'OpenRouter', model: 'm', apiKeySet: true, envOverrides: [], providers: [], platform: process.platform };
        },
        testModel: async () => ({ ok: false, title: 'The model did not answer', message: 'HTTP 401', next: 'OpenRouter rejected the key.' }),
        permissions: async () => ({ platform: 'linux', ready: false, items: [{ id: 'linux-tools', title: 'Helper programs', status: 'fail', detail: 'Missing', command: 'sudo apt-get install -y xdotool' }] }),
        openSettings: async (pane) => {
          if (pane !== 'accessibility') throw new SetupInputError('Unknown settings page.');
        },
      },
    });
    base = `http://127.0.0.1:${await server.listen()}`;
  });
  after(async () => {
    await server.close();
    if (prevHome === undefined) delete process.env.MCCA_HOME;
    else process.env.MCCA_HOME = prevHome;
  });

  test('GET /start serves the page with the strict security headers, without a token', async () => {
    const r = await fetch(`${base}/start`);
    assert.strictEqual(r.status, 200);
    assert.match(r.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.strictEqual(r.headers.get('x-frame-options'), 'DENY');
    const html = await r.text();
    assert.match(html, /<title>[^<]*MCCA/);
    assert.match(html, /X-MCCA-Token/);
    assert.match(html, /assets\/logo\.png/);
  });

  test('the setup API needs the token, a loopback Host and no foreign Origin', async () => {
    assert.strictEqual((await fetch(`${base}/api/setup/state`)).status, 401);
    assert.strictEqual((await api('/api/setup/state', { headers: { Origin: 'http://evil.example' } })).status, 403);
    assert.strictEqual((await api('/api/setup/state', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.strictEqual((await api('/api/setup/state', { headers: { Origin: base } })).status, 200);
    const rebinding = await new Promise<number>((resolve, reject) => {
      const port = Number(new URL(base).port);
      const sock = net.connect(port, '127.0.0.1', () => sock.write(`GET /start HTTP/1.1\r\nHost: attacker.example:${port}\r\nConnection: close\r\n\r\n`));
      let data = '';
      sock.on('data', (d) => (data += d));
      sock.on('end', () => resolve(Number(data.split(' ')[1])));
      sock.on('error', reject);
    });
    assert.strictEqual(rebinding, 403, 'DNS rebinding: a foreign Host is refused even for the page');
  });

  test('POSTs must be JSON (no simple cross-site form posts)', async () => {
    const r = await api('/api/setup/config', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"provider":"ollama"}' });
    assert.strictEqual(r.status, 415);
    assert.strictEqual(saved.length, 0);
  });

  test('state never contains a key and includes the real test goal', async () => {
    process.env.MCCA_LLM_API_KEY = SECRET;
    try {
      const r = await api('/api/setup/state');
      const text = await r.text();
      assert.ok(!text.includes(SECRET));
      const state = JSON.parse(text);
      assert.strictEqual(state.testGoal, REAL_DEMO_GOAL);
      assert.ok(Array.isArray(state.providers) && state.providers.length >= 8);
    } finally {
      delete process.env.MCCA_LLM_API_KEY;
    }
  });

  test('saving passes the input on, errors become 400 with the friendly message, the key is not echoed', async () => {
    const ok = await api('/api/setup/config', { method: 'POST', body: JSON.stringify({ provider: 'openrouter', apiKey: SECRET, model: 'm' }) });
    assert.strictEqual(ok.status, 200);
    assert.ok(!(await ok.text()).includes(SECRET));
    assert.deepStrictEqual(saved.at(-1), { provider: 'openrouter', apiKey: SECRET, model: 'm', baseUrl: undefined });
    const bad = await api('/api/setup/config', { method: 'POST', body: JSON.stringify({ provider: 'openrouter', apiKey: 'bad key' }) });
    assert.strictEqual(bad.status, 400);
    assert.match((await bad.json()).error, /spaces or line breaks/);
  });

  test('model test, permission check and settings links', async () => {
    const t = await (await api('/api/setup/test-model', { method: 'POST', body: '{}' })).json();
    assert.deepStrictEqual([t.ok, t.next], [false, 'OpenRouter rejected the key.']);
    const p = await (await api('/api/setup/permissions')).json();
    assert.strictEqual(p.items[0].command, 'sudo apt-get install -y xdotool');
    assert.strictEqual((await api('/api/setup/open-settings', { method: 'POST', body: JSON.stringify({ pane: 'accessibility' }) })).status, 200);
    assert.strictEqual((await api('/api/setup/open-settings', { method: 'POST', body: JSON.stringify({ pane: 'x' }) })).status, 400);
  });

  test('the test task runs the fixed real goal and keeps the approval guardrail; saving is refused while it runs', async () => {
    const r = await api('/api/task', { method: 'POST', body: JSON.stringify({ testTask: true, goal: 'ignored' }) });
    assert.strictEqual(r.status, 202);
    let approval: any;
    for (let i = 0; i < 200 && !approval; i++) {
      approval = (await (await api('/api/approval')).json()).approvals[0];
      if (!approval) await new Promise((res) => setTimeout(res, 25));
    }
    assert.ok(approval, 'the dangerous step waits for an operator decision');
    const busy = await api('/api/setup/config', { method: 'POST', body: JSON.stringify({ provider: 'ollama' }) });
    assert.strictEqual(busy.status, 409);
    await api('/api/approval', { method: 'POST', body: JSON.stringify({ requestId: approval.requestId, approve: false }) });
    let task: any;
    for (let i = 0; i < 200; i++) {
      task = await (await api('/api/task')).json();
      if (task.taskId && !task.running) break;
      await new Promise((res) => setTimeout(res, 25));
    }
    assert.strictEqual(task.goal, REAL_DEMO_GOAL);
    const events = await (await api('/api/task?since=0')).text();
    assert.match(events, /denied/i, 'the denial is recorded in the task events');
  });
});

describe('mcca start: server start', () => {
  test('prints the tokenised link, opens the browser and falls back to a free port when the port is busy', async () => {
    const blocker = net.createServer();
    const busyPort = await new Promise<number>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve((blocker.address() as net.AddressInfo).port)));
    const lines: string[] = [];
    let openedUrl = '';
    const { server, url, opened } = await startGuidedSetup({
      port: busyPort,
      log: (l) => lines.push(l),
      open: async (u) => {
        openedUrl = u;
        return true;
      },
      server: { historyFile: null, auditFile: path.join(tmp('srv'), 'audit.jsonl') },
    });
    try {
      assert.strictEqual(opened, true);
      assert.strictEqual(openedUrl, url);
      const m = url.match(/^http:\/\/127\.0\.0\.1:(\d+)\/start#token=([A-Za-z0-9_-]+)$/);
      assert.ok(m, url);
      assert.notStrictEqual(Number(m[1]), busyPort);
      assert.strictEqual(m[2], server.token);
      assert.ok(lines.some((l) => l.includes(url)));
      assert.strictEqual((await fetch(url.split('#')[0])).status, 200);
    } finally {
      await server.close();
      blocker.close();
    }
  });

  test('without a browser the link is printed with a clear instruction', async () => {
    const lines: string[] = [];
    const { server, opened } = await startGuidedSetup({ port: 0, noBrowser: true, log: (l) => lines.push(l), server: { historyFile: null, auditFile: path.join(tmp('srv2'), 'a.jsonl') } });
    await server.close();
    assert.strictEqual(opened, false);
    assert.ok(lines.some((l) => /Open this link in a browser/.test(l)));
    assert.match(START_HINT, /mcca start/);
  });
});
