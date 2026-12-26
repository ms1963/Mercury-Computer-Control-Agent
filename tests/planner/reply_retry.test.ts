import { describe, test } from 'node:test';
import assert from 'node:assert';
import { VLMActionPlanner } from '../../src/planner/VLMActionPlanner.ts';
import { GuidancePlanner } from '../../src/guide/GuidancePlanner.ts';
import { decideWithOneRetry, MalformedReplyError, retryNote } from '../../src/planner/ReplyRetry.ts';
import { PlannerError } from '../../src/planner/IActionPlanner.ts';
import { encodePng } from '../../src/perception/image/PngCodec.ts';

const png = encodePng({ width: 8, height: 8, data: Buffer.alloc(8 * 8 * 4, 200) } as any);
const obs = () => ({ goal: 'g', step: 1, maxSteps: 3, screenshot: png, mimeType: 'image/png', width: 8, height: 8, window: { id: '1', title: 't', bounds: { x: 0, y: 0, width: 8, height: 8 } }, history: [] }) as any;
const chat = (content: string, finish = 'stop') => ({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5 } });

/** Injected fetch that answers with the given replies in order and records every request body. */
function seqFetch(...replies: any[]) {
  const bodies: any[] = [];
  const fetchImpl = (async (_url: any, init: any) => {
    bodies.push(JSON.parse(init.body));
    const r = replies[Math.min(bodies.length - 1, replies.length - 1)];
    return new Response(JSON.stringify(r), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { fetchImpl, bodies };
}
const userText = (body: any): string => body.messages.find((m: any) => m.role === 'user').content.find((c: any) => c.type === 'text').text;
const planner = (fetchImpl: typeof fetch, provider = 'custom') =>
  new VLMActionPlanner({ provider, baseUrl: provider === 'anthropic' ? 'http://x/v1/messages' : 'http://x/v1/chat/completions', model: 'm', fetchImpl });

describe('One automatic retry after an unusable model reply (JSON planner)', () => {
  test('a reply without JSON is retried once with a correction note; the second reply is used', async () => {
    const f = seqFetch(chat('   '), chat('{"status":"done","summary":"ok"}'));
    const p = planner(f.fetchImpl);
    assert.deepStrictEqual(await p.decide(obs()), { kind: 'done', summary: 'ok' });
    assert.strictEqual(f.bodies.length, 2);
    assert.doesNotMatch(userText(f.bodies[0]), /previous reply/);
    assert.match(userText(f.bodies[1]), /Your previous reply could not be used: Model returned an empty reply\./);
    assert.deepStrictEqual(p.drainRetries(), ['Model returned an empty reply.']);
    assert.deepStrictEqual(p.drainRetries(), []);
    assert.strictEqual(p.drainUsage().length, 2, 'both calls are booked for cost tracking');
  });
  test('an invalid action field ("x" not a number) is retried', async () => {
    const f = seqFetch(chat('{"status":"continue","actions":[{"type":"click","x":"left","y":3}]}'), chat('{"status":"continue","actions":[{"type":"click","x":4,"y":3}]}'));
    const p = planner(f.fetchImpl);
    const d = await p.decide(obs());
    assert.strictEqual(d.kind, 'actions');
    assert.strictEqual(f.bodies.length, 2);
    assert.match(p.drainRetries()[0], /Action field "x" must be a number/);
  });
  test('when the retry fails too, the error names both attempts and no third call is made', async () => {
    const f = seqFetch(chat('no json here'), chat('{"status":'));
    const p = planner(f.fetchImpl);
    await assert.rejects(p.decide(obs()), /unterminated JSON object\. \(also after one automatic retry; the first reply failed with: Model reply contained no JSON object: no json here\)/);
    assert.strictEqual(f.bodies.length, 2);
  });
  test('a good first reply makes exactly one call', async () => {
    const f = seqFetch(chat('{"status":"done","summary":"ok"}'));
    const p = planner(f.fetchImpl);
    await p.decide(obs());
    assert.strictEqual(f.bodies.length, 1);
    assert.deepStrictEqual(p.drainRetries(), []);
  });
  test('a reply cut off at the output limit is NOT retried', async () => {
    const f = seqFetch(chat('{"reasoning":"half', 'length'));
    await assert.rejects(planner(f.fetchImpl).decide(obs()), /reply was cut off/);
    assert.strictEqual(f.bodies.length, 1);
  });
  test('HTTP errors are NOT retried by this mechanism', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response('{"error":{"message":"bad key"}}', { status: 401, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    await assert.rejects(planner(fetchImpl).decide(obs()));
    assert.strictEqual(calls, 1);
  });
  test('Anthropic Messages: the note reaches the retry request', async () => {
    const f = seqFetch({ content: [{ type: 'text', text: 'Sure!' }], stop_reason: 'end_turn' }, { content: [{ type: 'text', text: '{"status":"fail","summary":"nope"}' }], stop_reason: 'end_turn' });
    const p = planner(f.fetchImpl, 'anthropic');
    assert.deepStrictEqual(await p.decide(obs()), { kind: 'fail', reason: 'nope' });
    assert.match(f.bodies[1].messages[0].content.find((c: any) => c.type === 'text').text, /previous reply could not be used: Model reply contained no JSON object: Sure!/);
  });
});

describe('One automatic retry in guidance mode', () => {
  test('a guidance reply without a target is retried once', async () => {
    const f = seqFetch(chat('{"status":"continue","instruction":"Click 9."}'), chat('{"status":"continue","instruction":"Click 9.","target":{"x":1,"y":1,"w":3,"h":3,"label":"9"}}'));
    const p = new GuidancePlanner({ provider: 'custom', baseUrl: 'http://x/v1/chat/completions', model: 'm', fetchImpl: f.fetchImpl });
    const d = await p.decide(obs());
    assert.strictEqual(d.kind, 'step');
    assert.strictEqual(f.bodies.length, 2);
    assert.match(userText(f.bodies[1]), /Guidance reply had no target box/);
    assert.deepStrictEqual(p.drainRetries(), ['Guidance reply had no target box.']);
  });
});

describe('decideWithOneRetry helper', () => {
  test('non-planner errors from the parser are not retried', async () => {
    let calls = 0;
    const call = async () => { calls++; return { text: 'x', cutOff: false, data: {} }; };
    await assert.rejects(decideWithOneRetry(call, () => { throw new TypeError('bug'); }, 100, () => {}), TypeError);
    assert.strictEqual(calls, 1);
  });
  test('MalformedReplyError is a PlannerError and the note is bounded', () => {
    assert.ok(new MalformedReplyError('m') instanceof PlannerError);
    assert.ok(retryNote('y'.repeat(1000)).length < 450);
  });
});

describe('ExecutionLoop records the retry (audit + event) and books both calls', () => {
  test('MODEL_REPLY_RETRY audit entry, MILESTONE event, two MODEL_USAGE entries, task completes', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { WaylandController } = await import('../../src/os/WaylandController.ts');
    const { createAgentRuntime } = await import('../../src/runtime/AgentRuntime.ts');
    const { AuditLogger } = await import('../../src/safety/AuditLogger.ts');
    const PNG = fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'pii_screen.png'));
    const tree = { type: 'root', nodes: [{ type: 'output', nodes: [{ type: 'workspace', nodes: [{ type: 'con', id: 7, name: 'Calc', pid: 999999, app_id: 'xcalc', focused: true, rect: { x: 0, y: 0, width: 1280, height: 800 } }] }] }] };
    const exec = async (cmd: string, args: string[]) => {
      const ok = (stdout = '') => ({ stdout, stderr: '', exitCode: 0 });
      if (cmd === 'swaymsg' && args[1] === 'get_outputs') return ok(JSON.stringify([{ active: true, rect: { width: 1280, height: 800 } }]));
      if (cmd === 'swaymsg' && args[1] === 'get_tree') return ok(JSON.stringify(tree));
      if (cmd === 'grim') return { ...ok(), stdoutBuffer: PNG };
      return ok();
    };
    const osc = new WaylandController(exec as any, { SWAYSOCK: 's', WAYLAND_DISPLAY: 'w' });
    await osc.initialize();
    const f = seqFetch(chat('I think the answer is 5.'), chat('{"status":"done","summary":"5 shown"}'));
    const p = planner(f.fetchImpl);
    const audit = new AuditLogger();
    const rt = await createAgentRuntime({ os: osc, planner: p, audit, screenshotRedactor: null, killSwitch: { handleSignals: false, stopFile: null, hotkey: null }, settleMs: 0 });
    const events: any[] = [];
    const res = await rt.loop.executeTask({ taskId: 't-retry', goal: 'compute 2+3 in the calculator', maxIterations: 3, environment: 'desktop' }, (e) => events.push(e));
    assert.strictEqual(res.success, true, res.message);
    const ledger = audit.getLedger();
    const retry = ledger.filter((e) => e.eventType === 'MODEL_REPLY_RETRY');
    assert.strictEqual(retry.length, 1);
    assert.match((retry[0].details as any).reason, /no JSON object: I think the answer is 5\./);
    assert.strictEqual(ledger.filter((e) => e.eventType === 'MODEL_USAGE').length, 2);
    assert.ok(events.some((e) => e.eventType === 'MILESTONE' && /could not be used .*asked the model once more/.test(e.description)));
    assert.strictEqual(res.usage?.calls, 2);
    assert.strictEqual(audit.verifyIntegrity(), true);
  });
});
