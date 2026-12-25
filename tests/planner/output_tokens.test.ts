import { describe, test } from 'node:test';
import assert from 'node:assert';
import { DEFAULT_MAX_OUTPUT_TOKENS, maxOutputTokensFromEnv, maxOutputTokensSet } from '../../src/planner/OutputTokens.ts';
import { VLMActionPlanner } from '../../src/planner/VLMActionPlanner.ts';
import { createPlannerFromConfig } from '../../src/planner/PlannerFactory.ts';
import { checkReplyLength } from '../../src/cli/commands/doctor.ts';
import { encodePng } from '../../src/perception/image/PngCodec.ts';
import type { ResolvedConfig } from '../../src/config/ConfigLoader.ts';

const png = encodePng({ width: 8, height: 8, data: Buffer.alloc(8 * 8 * 4, 200) } as any);
const obs = () => ({ goal: 'g', step: 1, maxSteps: 3, screenshot: png, mimeType: 'image/png', width: 8, height: 8, window: { id: '1', title: 't', bounds: { x: 0, y: 0, width: 8, height: 8 } }, history: [] }) as any;

/** Injected fetch that records the request body and answers with a fixed provider reply. */
function fakeFetch(reply: any) {
  const bodies: any[] = [];
  const fetchImpl = (async (_url: any, init: any) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { fetchImpl, bodies };
}

describe('MCCA_MAX_OUTPUT_TOKENS parsing', () => {
  test('default 4096 when unset or empty', () => {
    assert.strictEqual(DEFAULT_MAX_OUTPUT_TOKENS, 4096);
    assert.strictEqual(maxOutputTokensFromEnv({}), 4096);
    assert.strictEqual(maxOutputTokensFromEnv({ MCCA_MAX_OUTPUT_TOKENS: '  ' }), 4096);
    assert.strictEqual(maxOutputTokensSet({}), false);
  });
  test('valid whole numbers in 256-65536 are used', () => {
    assert.strictEqual(maxOutputTokensFromEnv({ MCCA_MAX_OUTPUT_TOKENS: '256' }), 256);
    assert.strictEqual(maxOutputTokensFromEnv({ MCCA_MAX_OUTPUT_TOKENS: '65536' }), 65536);
    assert.strictEqual(maxOutputTokensSet({ MCCA_MAX_OUTPUT_TOKENS: '8000' }), true);
  });
  test('invalid values throw with the reason (no silent fallback)', () => {
    assert.throws(() => maxOutputTokensFromEnv({ MCCA_MAX_OUTPUT_TOKENS: 'abc' }), /not a whole number/);
    assert.throws(() => maxOutputTokensFromEnv({ MCCA_MAX_OUTPUT_TOKENS: '1.5e3' }), /not a whole number/);
    assert.throws(() => maxOutputTokensFromEnv({ MCCA_MAX_OUTPUT_TOKENS: '100' }), /out of range/);
    assert.throws(() => maxOutputTokensFromEnv({ MCCA_MAX_OUTPUT_TOKENS: '70000' }), /out of range/);
  });
  test('doctor reports the budget and fails on invalid values', () => {
    assert.match(checkReplyLength({}).detail, /4096 output tokens per model reply \(default/);
    assert.strictEqual(checkReplyLength({ MCCA_MAX_OUTPUT_TOKENS: '2000' }).status, 'ok');
    assert.strictEqual(checkReplyLength({ MCCA_MAX_OUTPUT_TOKENS: 'x' }).status, 'fail');
  });
});

describe('Vision JSON planner output budget', () => {
  test('sends the default 4096 and parses a normal reply', async () => {
    const f = fakeFetch({ choices: [{ message: { content: '{"status":"done","summary":"ok"}' }, finish_reason: 'stop' }] });
    const p = new VLMActionPlanner({ provider: 'custom', baseUrl: 'http://x/v1/chat/completions', model: 'm', fetchImpl: f.fetchImpl });
    assert.deepStrictEqual(await p.decide(obs()), { kind: 'done', summary: 'ok' });
    assert.strictEqual(f.bodies[0].max_tokens, 4096);
  });
  test('a reply cut off at the limit gives a clear message instead of "unterminated JSON"', async () => {
    const f = fakeFetch({ choices: [{ message: { content: '{"reasoning":"I see the calculator and' }, finish_reason: 'length' }], usage: { completion_tokens: 1200 } });
    const p = new VLMActionPlanner({ provider: 'custom', baseUrl: 'http://x/v1/chat/completions', model: 'm', fetchImpl: f.fetchImpl, maxOutputTokens: 1200 });
    await assert.rejects(p.decide(obs()), /reply was cut off: it used all 1200 output tokens \(limit 1200\)\. Raise MCCA_MAX_OUTPUT_TOKENS/);
    assert.strictEqual(f.bodies[0].max_tokens, 1200);
  });
  test('without the length stop the original parse error is kept', async () => {
    const f = fakeFetch({ choices: [{ message: { content: '{"status":' }, finish_reason: 'stop' }] });
    const p = new VLMActionPlanner({ provider: 'custom', baseUrl: 'http://x/v1/chat/completions', model: 'm', fetchImpl: f.fetchImpl });
    await assert.rejects(p.decide(obs()), /unterminated JSON object/);
  });
  test('Anthropic Messages: stop_reason max_tokens with no text is explained', async () => {
    const f = fakeFetch({ content: [], stop_reason: 'max_tokens', usage: { output_tokens: 512 } });
    const p = new VLMActionPlanner({ provider: 'anthropic', baseUrl: 'http://x/v1/messages', model: 'm', fetchImpl: f.fetchImpl, maxOutputTokens: 512 });
    await assert.rejects(p.decide(obs()), /returned no text: it used all 512 output tokens \(limit 512, probably on internal reasoning\)/);
    assert.strictEqual(f.bodies[0].max_tokens, 512);
  });
});

describe('Planner factory reads MCCA_MAX_OUTPUT_TOKENS', () => {
  const cfg: ResolvedConfig = { provider: 'openrouter', apiKey: 'k', agentMode: 'json', locale: 'en', configured: true, sources: [] };
  test('value from the environment reaches the planner; invalid value fails creation', () => {
    const before = process.env.MCCA_MAX_OUTPUT_TOKENS;
    try {
      process.env.MCCA_MAX_OUTPUT_TOKENS = '6000';
      assert.strictEqual((createPlannerFromConfig(cfg) as VLMActionPlanner).maxOutputTokens, 6000);
      delete process.env.MCCA_MAX_OUTPUT_TOKENS;
      assert.strictEqual((createPlannerFromConfig(cfg) as VLMActionPlanner).maxOutputTokens, 4096);
      process.env.MCCA_MAX_OUTPUT_TOKENS = 'lots';
      assert.throws(() => createPlannerFromConfig(cfg), /MCCA_MAX_OUTPUT_TOKENS="lots" is not a whole number/);
    } finally {
      if (before === undefined) delete process.env.MCCA_MAX_OUTPUT_TOKENS;
      else process.env.MCCA_MAX_OUTPUT_TOKENS = before;
    }
  });
});
