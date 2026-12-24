import { describe, test } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CostTracker, costSettingsFromEnv, extractUsage, formatUsage, type CostSettings } from '../../src/planner/UsageMeter.ts';
import { VLMActionPlanner } from '../../src/planner/VLMActionPlanner.ts';
import { WaylandController } from '../../src/os/WaylandController.ts';
import type { CommandResult } from '../../src/os/native/CommandRunner.ts';
import { createAgentRuntime } from '../../src/runtime/AgentRuntime.ts';
import { AuditLogger } from '../../src/safety/AuditLogger.ts';
import { printResult } from '../../src/cli/commands/CliArgs.ts';
import { checkCost } from '../../src/cli/commands/doctor.ts';
import { WebConsoleServer } from '../../src/cli/commands/web.ts';
import type { ResolvedConfig } from '../../src/config/ConfigLoader.ts';
import type { TaskEvent } from '../../src/types/task.ts';
import { ScreenshotRedactor } from '../../src/safety/vault/ScreenshotRedactor.ts';
import { decodePng } from '../../src/perception/image/PngCodec.ts';

const PNG = fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'pii_screen.png'));
const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';
const LOCAL = 'http://127.0.0.1:11434/v1/chat/completions';

/** Wayland controller on faked commands: real PNG screenshots, input commands are recorded but not run. */
async function fakeDesktop() {
  const tree = { type: 'root', nodes: [{ type: 'output', nodes: [{ type: 'workspace', nodes: [{ type: 'con', id: 7, name: 'Calc', pid: 999999, app_id: 'xcalc', focused: true, rect: { x: 0, y: 0, width: 1280, height: 800 } }] }] }] };
  const exec = async (cmd: string, args: string[]): Promise<CommandResult> => {
    const ok = (stdout = ''): CommandResult => ({ stdout, stderr: '', exitCode: 0 });
    if (cmd === 'swaymsg' && args[1] === 'get_outputs') return ok(JSON.stringify([{ active: true, rect: { width: 1280, height: 800 } }]));
    if (cmd === 'swaymsg' && args[1] === 'get_tree') return ok(JSON.stringify(tree));
    if (cmd === 'grim') return { ...ok(), stdoutBuffer: PNG };
    return ok();
  };
  const osc = new WaylandController(exec, { SWAYSOCK: 's', WAYLAND_DISPLAY: 'w' });
  await osc.initialize();
  return osc;
}

/** fetch double that answers like a chat-completions endpoint with a click action and the given usage block. */
function chatEndpoint(usage: Record<string, unknown> | null) {
  let calls = 0;
  const bodies: any[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    calls++;
    bodies.push(JSON.parse(String(init.body)));
    const reply = { reasoning: 'press a digit', status: 'continue', actions: [{ type: 'click', x: 10 + calls, y: 20 }] };
    const data: any = { choices: [{ message: { content: JSON.stringify(reply) } }] };
    if (usage) data.usage = usage;
    return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls: () => calls, bodies };
}

async function runWith(baseUrl: string, usage: Record<string, unknown> | null, costSettings: CostSettings, maxIterations = 6) {
  const ep = chatEndpoint(usage);
  const planner = new VLMActionPlanner({ provider: 'test', baseUrl, model: 'test-model', apiKey: 'k', fetchImpl: ep.fetchImpl });
  const audit = new AuditLogger();
  const rt = await createAgentRuntime({ os: await fakeDesktop(), planner, audit, costSettings, screenshotRedactor: null, killSwitch: { handleSignals: false, stopFile: null, hotkey: null }, settleMs: 0 });
  const events: TaskEvent[] = [];
  const res = await rt.loop.executeTask({ taskId: 't-cost', goal: 'compute 2+3 in the calculator', maxIterations, environment: 'desktop' }, (e) => events.push(e));
  return { res, events, audit, ep };
}

describe('Usage extraction from real provider response shapes', () => {
  test('OpenAI chat, OpenRouter with cost, Anthropic with cache tokens, OpenAI Responses, native Ollama, none', () => {
    assert.deepStrictEqual(extractUsage({ usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 } }), { inputTokens: 1200, outputTokens: 80, costSource: 'unknown' });
    assert.deepStrictEqual(extractUsage({ usage: { prompt_tokens: 1000, completion_tokens: 50, cost: 0.00123 } }), { inputTokens: 1000, outputTokens: 50, costUsd: 0.00123, costSource: 'provider' });
    assert.deepStrictEqual(extractUsage({ usage: { input_tokens: 900, output_tokens: 40, cache_creation_input_tokens: 100, cache_read_input_tokens: 10 } }), { inputTokens: 1010, outputTokens: 40, costSource: 'unknown' });
    assert.deepStrictEqual(extractUsage({ usage: { input_tokens: 700, output_tokens: 30, total_tokens: 730 } }), { inputTokens: 700, outputTokens: 30, costSource: 'unknown' });
    assert.deepStrictEqual(extractUsage({ prompt_eval_count: 300, eval_count: 25 }), { inputTokens: 300, outputTokens: 25, costSource: 'unknown' });
    assert.strictEqual(extractUsage({ choices: [] }), null);
    assert.strictEqual(extractUsage({ usage: { prompt_tokens: 'many' } }), null);
  });

  test('environment validation: clear errors for bad values, both prices or neither', () => {
    assert.deepStrictEqual(costSettingsFromEnv({}), { inputPerMTok: undefined, outputPerMTok: undefined, maxCostUsd: undefined });
    assert.deepStrictEqual(costSettingsFromEnv({ MCCA_PRICE_INPUT_PER_MTOK: '3', MCCA_PRICE_OUTPUT_PER_MTOK: '15.5', MCCA_MAX_COST_USD: '0.50' }), { inputPerMTok: 3, outputPerMTok: 15.5, maxCostUsd: 0.5 });
    assert.throws(() => costSettingsFromEnv({ MCCA_MAX_COST_USD: 'ten' }), /MCCA_MAX_COST_USD must be a positive number in US dollars \(got "ten"\)/);
    assert.throws(() => costSettingsFromEnv({ MCCA_MAX_COST_USD: '0' }), /MCCA_MAX_COST_USD must be a positive number/);
    assert.throws(() => costSettingsFromEnv({ MCCA_MAX_COST_USD: '-1' }), /positive number/);
    assert.throws(() => costSettingsFromEnv({ MCCA_PRICE_INPUT_PER_MTOK: '1e3', MCCA_PRICE_OUTPUT_PER_MTOK: '1' }), /MCCA_PRICE_INPUT_PER_MTOK must be a non-negative number/);
    assert.throws(() => costSettingsFromEnv({ MCCA_PRICE_INPUT_PER_MTOK: '3' }), /Set both MCCA_PRICE_INPUT_PER_MTOK and MCCA_PRICE_OUTPUT_PER_MTOK, or neither/);
  });

  test('CostTracker: configured prices, provider cost wins, unknown cost, limit', () => {
    const t = new CostTracker({ inputPerMTok: 2, outputPerMTok: 10, maxCostUsd: 0.01 });
    assert.deepStrictEqual(t.add({ inputTokens: 1000, outputTokens: 100, costSource: 'unknown' }), { inputTokens: 1000, outputTokens: 100, costUsd: 0.003, costSource: 'configured' });
    assert.strictEqual(t.add({ inputTokens: 10, outputTokens: 1, costUsd: 0.002, costSource: 'provider' })?.costSource, 'provider');
    assert.strictEqual(t.limitReason(), null);
    t.add({ inputTokens: 2000, outputTokens: 100, costSource: 'unknown' });
    assert.match(t.limitReason() ?? '', /Cost limit reached: \$0\.0100 of MCCA_MAX_COST_USD \$0\.0100 spent/);
    assert.strictEqual(formatUsage(t.get()), '3 model calls, 3,010 input + 201 output tokens, cost $0.0100');

    const u = new CostTracker({ maxCostUsd: 1 });
    u.add(null);
    assert.strictEqual(u.get().costKnown, false);
    assert.match(u.limitReason() ?? '', /cannot be determined/);
    assert.strictEqual(formatUsage(u.get()), '1 model call, 0 input + 0 output tokens (1 call(s) without usage data), cost unknown');
    assert.strictEqual(formatUsage(new CostTracker().get()), 'no model calls');
  });
});

describe('ExecutionLoop cost accounting and MCCA_MAX_COST_USD stop (vision planner, injected HTTP)', () => {
  test('OpenRouter-reported cost: the call that reaches the limit stops the task before its actions run', async () => {
    const { res, events, audit, ep } = await runWith(OPENROUTER, { prompt_tokens: 1500, completion_tokens: 60, cost: 0.004 }, { maxCostUsd: 0.01 });
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.costLimited, true);
    assert.match(res.message, /Cost limit reached: \$0\.0120 of MCCA_MAX_COST_USD \$0\.0100 spent/);
    assert.strictEqual(ep.calls(), 3);
    assert.strictEqual(res.iterations, 3);
    assert.strictEqual(events.filter((e) => e.eventType === 'ACTION_EXECUTED').length, 2, 'actions of call 3 must not run');
    assert.deepStrictEqual(ep.bodies[0].usage, { include: true }, 'OpenRouter usage accounting requested');
    assert.strictEqual(res.usage?.calls, 3);
    assert.strictEqual(res.usage?.inputTokens, 4500);
    assert.strictEqual(res.usage?.outputTokens, 180);
    assert.ok(Math.abs((res.usage?.costUsd ?? 0) - 0.012) < 1e-12);
    const usageEvents = events.filter((e) => e.eventType === 'USAGE');
    assert.strictEqual(usageEvents.length, 3);
    assert.match(usageEvents[2].description, /Step 3: 3 model calls, 4,500 input \+ 180 output tokens, cost \$0\.0120/);
    const ledger = audit.getLedger();
    const usageEntries = ledger.filter((e) => e.eventType === 'MODEL_USAGE');
    assert.strictEqual(usageEntries.length, 3);
    assert.strictEqual((usageEntries[0].details as any).costSource, 'provider');
    assert.strictEqual((usageEntries[0].details as any).inputTokens, 1500);
    const failed = ledger.find((e) => e.eventType === 'TASK_FAILED');
    assert.ok(failed, 'TASK_FAILED audited');
    assert.strictEqual((failed.details as any).usage.calls, 3);
    assert.strictEqual(audit.verifyIntegrity(), true, 'usage entries are part of the signed chain');
  });

  test('configured prices on a local endpoint: tokens priced, task completes under the limit without the limit firing', async () => {
    const { res, events } = await runWith(LOCAL, { prompt_tokens: 1000, completion_tokens: 100 }, { inputPerMTok: 1, outputPerMTok: 2, maxCostUsd: 5 }, 2);
    assert.strictEqual(res.costLimited, undefined);
    assert.strictEqual(res.success, false, 'the step budget ends this endless planner, not the cost limit');
    assert.strictEqual(res.usage?.calls, 2);
    assert.ok(Math.abs((res.usage?.costUsd ?? 0) - 0.0024) < 1e-12);
    assert.strictEqual(events.filter((e) => e.eventType === 'ACTION_EXECUTED').length, 2);
  });

  test('limit set, provider reports no cost and no prices: fails at once, no model call is made', async () => {
    const { res, ep } = await runWith(LOCAL, { prompt_tokens: 1000, completion_tokens: 100 }, { maxCostUsd: 1 });
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.costLimited, true);
    assert.match(res.message, /MCCA_MAX_COST_USD is set, but the cost of vision-json \(test\/test-model\) calls cannot be determined/);
    assert.strictEqual(ep.calls(), 0);
  });

  test('limit set on OpenRouter, but a response carries no usage: stops instead of ignoring the limit', async () => {
    const { res, events, ep } = await runWith(OPENROUTER, null, { maxCostUsd: 1 });
    assert.strictEqual(res.costLimited, true);
    assert.match(res.message, /cost of the model calls cannot be determined/);
    assert.strictEqual(ep.calls(), 1);
    assert.strictEqual(events.filter((e) => e.eventType === 'ACTION_EXECUTED').length, 0);
  });

  test('no limit, no prices: tokens are tracked and cost is unknown; invalid env fails the task with the message', async () => {
    const { res } = await runWith(LOCAL, { prompt_tokens: 10, completion_tokens: 5 }, {}, 1);
    assert.strictEqual(res.usage?.costKnown, false);
    assert.match(formatUsage(res.usage!), /1 model call, 10 input \+ 5 output tokens, cost unknown/);

    const prev = process.env.MCCA_MAX_COST_USD;
    process.env.MCCA_MAX_COST_USD = 'lots';
    try {
      const planner = new VLMActionPlanner({ provider: 'test', baseUrl: LOCAL, model: 'm', fetchImpl: chatEndpoint(null).fetchImpl });
      const rt = await createAgentRuntime({ os: await fakeDesktop(), planner, audit: new AuditLogger(), screenshotRedactor: null, killSwitch: { handleSignals: false, stopFile: null, hotkey: null }, settleMs: 0 });
      const r = await rt.loop.executeTask({ taskId: 't-env', goal: 'compute 2+3', maxIterations: 2, environment: 'desktop' });
      assert.strictEqual(r.success, false);
      assert.match(r.message, /MCCA_MAX_COST_USD must be a positive number in US dollars \(got "lots"\)/);
    } finally {
      if (prev === undefined) delete process.env.MCCA_MAX_COST_USD;
      else process.env.MCCA_MAX_COST_USD = prev;
    }
  });

  test('CLI result line shows the usage', () => {
    const lines: string[] = [];
    const orig = console.log;
    console.log = (...a: unknown[]) => lines.push(a.join(' '));
    try {
      printResult({ success: true, taskId: 't', message: 'done', iterations: 2, eventsCount: 3, usage: { calls: 2, inputTokens: 4210, outputTokens: 380, costUsd: 0.0123, costKnown: true, callsWithoutUsage: 0 } } as any);
      printResult({ success: true, taskId: 't2', message: 'done', iterations: 1, eventsCount: 1 } as any);
    } finally {
      console.log = orig;
    }
    assert.ok(lines.includes('Model usage: 2 model calls, 4,210 input + 380 output tokens, cost $0.0123'), lines.join('\n'));
    assert.strictEqual(lines.filter((l) => l.startsWith('Model usage')).length, 1, 'no usage line without model calls');
  });
});

describe('mcca doctor: Cost check', () => {
  const cfg = (provider: string, baseUrl?: string): ResolvedConfig => ({ provider, apiKey: 'k', baseUrl, model: 'm', agentMode: 'json', locale: 'en', configured: true, sources: [] });
  test('states: invalid value, unenforceable limit, provider cost, configured prices, cost unknown', () => {
    assert.deepStrictEqual(checkCost(cfg('openrouter'), { MCCA_MAX_COST_USD: 'x' }).status, 'fail');
    const bad = checkCost(cfg('ollama', 'http://127.0.0.1:11434'), { MCCA_MAX_COST_USD: '2' });
    assert.strictEqual(bad.status, 'fail');
    assert.match(bad.detail, /cannot be enforced/);
    const or = checkCost(cfg('openrouter'), { MCCA_MAX_COST_USD: '2' });
    assert.strictEqual(or.status, 'ok', or.detail);
    assert.match(or.detail, /limit \$2\.0000 per task; cost reported by the provider/);
    const priced = checkCost(cfg('ollama', 'http://127.0.0.1:11434'), { MCCA_MAX_COST_USD: '2', MCCA_PRICE_INPUT_PER_MTOK: '0', MCCA_PRICE_OUTPUT_PER_MTOK: '0' });
    assert.strictEqual(priced.status, 'ok');
    assert.match(priced.detail, /configured prices/);
    assert.match(checkCost(cfg('ollama', 'http://127.0.0.1:11434'), {}).detail, /cost unknown/);
  });
});

describe('Web console: usage and step previews', () => {
  test('previews are the redacted model image, served only with the token; usage in /api/task and history', async (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcca-web-usage-'));
    const prevHome = process.env.MCCA_HOME;
    process.env.MCCA_HOME = home;
    const token = 'tok-usage-test';
    const ep = chatEndpoint({ prompt_tokens: 800, completion_tokens: 40, cost: 0.001 });
    const server = new WebConsoleServer({
      port: 0,
      token,
      auditFile: path.join(home, 'audit', 'audit.jsonl'),
      historyFile: path.join(home, 'web', 'history.json'),
      createRuntime: async () =>
        createAgentRuntime({
          os: await fakeDesktop(),
          planner: new VLMActionPlanner({ provider: 'test', baseUrl: OPENROUTER, model: 'm', apiKey: 'k', fetchImpl: ep.fetchImpl }),
          audit: AuditLogger.persistent(path.join(home, 'audit')),
          costSettings: {},
          screenshotRedactor: null,
          killSwitch: { handleSignals: false, stopFile: null, hotkey: null },
          settleMs: 0,
        }),
    });
    const base = `http://127.0.0.1:${await server.listen()}`;
    t.after(async () => {
      await server.close();
      if (prevHome === undefined) delete process.env.MCCA_HOME;
      else process.env.MCCA_HOME = prevHome;
    });
    const api = (p: string, init: RequestInit = {}) => fetch(base + p, { ...init, headers: { 'X-MCCA-Token': token, 'Content-Type': 'application/json' } });
    assert.strictEqual((await api('/api/task', { method: 'POST', body: JSON.stringify({ goal: 'compute 2+3', steps: 2 }) })).status, 202);
    let task: any = null;
    for (let i = 0; i < 200; i++) {
      task = await (await api('/api/task')).json();
      if (task.taskId && !task.running) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.strictEqual(task.usage.calls, 2);
    assert.strictEqual(task.usage.inputTokens, 1600);
    assert.ok(Math.abs(task.usage.costUsd - 0.002) < 1e-12);
    assert.deepStrictEqual(task.previews, [{ step: 1, redacted: false }, { step: 2, redacted: false }]);

    assert.strictEqual((await fetch(`${base}/api/preview?step=1`)).status, 401, 'no token, no preview');
    assert.strictEqual((await api('/api/preview?step=9')).status, 404);
    const r = await api('/api/preview?step=1');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get('content-type'), 'image/png');
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
    const img = Buffer.from(await r.arrayBuffer());
    assert.strictEqual(img.subarray(1, 4).toString(), 'PNG');
    assert.ok(img.readUInt32BE(16) <= 240 && img.readUInt32BE(20) <= 240, 'preview is small');

    const hist = await (await api('/api/history')).json();
    const entry = (hist.history ?? hist)[0];
    assert.strictEqual(entry.usage.calls, 2);
    assert.ok(!fs.readFileSync(path.join(home, 'web', 'history.json'), 'utf8').includes('iVBOR'), 'previews never reach the disk');
  });
});

describe('Step preview sink respects screenshot redaction', () => {
  test('the sink gets the image the model got: masked region black, flagged redacted', async () => {
    const items = ['Card:', '4111', '1111', '1111', '1111'].map((w, i) => ({ text: w, box: { xmin: i * 60, ymin: 60, xmax: i * 60 + 50, ymax: 80 }, confidence: 90 }));
    const redactor = new ScreenshotRedactor({ ocr: { recognize: async () => ({ items, fullText: '' }), isAvailable: async () => true } });
    const ep = chatEndpoint({ prompt_tokens: 5, completion_tokens: 1 });
    const planner = new VLMActionPlanner({ provider: 'test', baseUrl: LOCAL, model: 'm', fetchImpl: ep.fetchImpl });
    const rt = await createAgentRuntime({ os: await fakeDesktop(), planner, audit: new AuditLogger(), costSettings: {}, screenshotRedactor: redactor, killSwitch: { handleSignals: false, stopFile: null, hotkey: null }, settleMs: 0 });
    const seen: Array<{ png: Buffer; redacted: boolean; step: number }> = [];
    rt.loop.setModelImageSink((img) => seen.push(img));
    await rt.loop.executeTask({ taskId: 't-prev', goal: 'read the card number', maxIterations: 1, environment: 'desktop' });
    assert.strictEqual(seen.length, 1);
    assert.strictEqual(seen[0].redacted, true);
    assert.strictEqual(seen[0].step, 1);
    const sent = Buffer.from(String(ep.bodies[0].messages[1].content[1].image_url.url).split(',')[1], 'base64');
    assert.ok(seen[0].png.equals(sent), 'preview source is byte-identical to the image sent to the model');
    const img = decodePng(seen[0].png);
    const b = items[1].box;
    assert.strictEqual(img.data[((b.ymin + 5) * img.width + b.xmin + 5) * 4], 0, 'masked pixel is black');
  });
});
