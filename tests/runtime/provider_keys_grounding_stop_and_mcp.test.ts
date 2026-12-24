import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadConfig } from '../../src/config/ConfigLoader.ts';
import { groundTargetWithModel, type VisionEndpoint } from '../../src/perception/vlm/VisionRequest.ts';
import { VLMUnavailableError } from '../../src/perception/vlm/VLMErrors.ts';
import { createAgentRuntime } from '../../src/runtime/AgentRuntime.ts';
import { AuditLogger } from '../../src/safety/AuditLogger.ts';
import type { IActionPlanner } from '../../src/planner/IActionPlanner.ts';
import { MCPServer, MCP_PROTOCOL_VERSION } from '../../src/mcp/MCPServer.ts';
import { MCCAAgent } from '../../src/agent/MCCAAgent.ts';
import { CredentialVault } from '../../src/safety/vault/CredentialVault.ts';
import { SpeechToTextEngine } from '../../src/voice/SpeechToTextEngine.ts';
import { isBlankImage } from '../../src/cli/commands/doctor.ts';
import { encodePng } from '../../src/perception/image/PngCodec.ts';

const tmp = (name: string) => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `mcca-${name}-`));

/** Planner whose model request never answers (a hung network call). Test double. */
function hangingPlanner(onDecide?: () => void): IActionPlanner {
  return {
    name: 'hanging-test-planner',
    needsImage: false,
    reset() {},
    decide() {
      onDecide?.();
      return new Promise(() => {});
    },
  };
}

function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    saved[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('ConfigLoader: vendor API keys stay with their provider', () => {
  const clean = { MCCA_LLM_PROVIDER: undefined, MCCA_VLM_PROVIDER: undefined, MCCA_LLM_API_KEY: undefined, MCCA_LLM_MODEL: undefined, MCCA_LLM_BASE_URL: undefined, OPENROUTER_API_KEY: undefined, OPENAI_API_KEY: undefined, ANTHROPIC_API_KEY: undefined };

  test('a key saved for one provider is not sent to another one', () => {
    const dir = tmp('cfg');
    const file = path.join(dir, 'config.json');
    fs.writeFileSync(file, JSON.stringify({ provider: 'openrouter', apiKey: 'saved-for-openrouter', model: 'x/y', baseUrl: 'https://example.invalid' }));
    withEnv({ ...clean, MCCA_LLM_PROVIDER: 'openai' }, () => {
      const cfg = loadConfig({ configFile: file, loadEnv: false });
      assert.strictEqual(cfg.provider, 'openai');
      assert.strictEqual(cfg.apiKey, undefined);
      assert.strictEqual(cfg.model, undefined);
      assert.strictEqual(cfg.baseUrl, undefined);
      assert.strictEqual(cfg.configured, false);
    });
    withEnv({ ...clean }, () => assert.strictEqual(loadConfig({ configFile: file, loadEnv: false }).apiKey, 'saved-for-openrouter'));
  });

  test("another vendor's environment key is never used", () => {
    const file = path.join(tmp('cfg2'), 'none.json');
    withEnv({ ...clean, MCCA_LLM_PROVIDER: 'anthropic', OPENROUTER_API_KEY: 'or-key', OPENAI_API_KEY: 'oa-key' }, () => {
      assert.strictEqual(loadConfig({ configFile: file, loadEnv: false }).apiKey, undefined);
    });
    withEnv({ ...clean, MCCA_LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'or-key', OPENAI_API_KEY: 'oa-key' }, () => {
      assert.strictEqual(loadConfig({ configFile: file, loadEnv: false }).apiKey, 'or-key');
    });
  });
});

describe('Vision grounding over real HTTP: no guessed coordinates', () => {
  let server: http.Server;
  let reply = '';
  let ep: VisionEndpoint;
  before(async () => {
    server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    ep = { providerName: 'local-test', format: 'openai', url: `http://127.0.0.1:${port}/v1/chat/completions`, model: 'm', headers: {}, timeoutMs: 5000 };
  });
  after(() => new Promise<void>((r) => server.close(() => r())));
  const req = { screenshot: encodePng({ width: 2, height: 2, data: Buffer.alloc(16, 0) }), targetDescription: 'OK button', displayBounds: { width: 100, height: 100 } } as any;

  test('found:false is an error, not a click', async () => {
    reply = '{"found": false}';
    await assert.rejects(groundTargetWithModel(ep, req), (e: Error) => e instanceof VLMUnavailableError && /not visible/.test(e.message));
  });
  test('off-screen and non-numeric coordinates are rejected', async () => {
    reply = '{"found": true, "x": 500, "y": 20}';
    await assert.rejects(groundTargetWithModel(ep, req), /outside the screen/);
    reply = '{"found": true, "x": -3, "y": 20}';
    await assert.rejects(groundTargetWithModel(ep, req), /outside the screen/);
    reply = '{"found": true, "x": "left", "y": 20}';
    await assert.rejects(groundTargetWithModel(ep, req), /no usable coordinates/);
  });
  test('a valid answer is returned unchanged', async () => {
    reply = 'Here you go: {"found": true, "x": 40.4, "y": 60.6, "confidence": 0.8}';
    assert.deepStrictEqual(await groundTargetWithModel(ep, req), { x: 40, y: 61, confidence: 0.8, label: 'OK button', reasoning: undefined });
  });
});

describe('Emergency stop during a hung model request', () => {
  test('the kill switch ends the task at once, without waiting for the model', async () => {
    let decided: () => void = () => {};
    const asked = new Promise<void>((r) => (decided = r));
    const rt = await createAgentRuntime({ simulate: true, planner: hangingPlanner(() => decided()), audit: new AuditLogger(), killSwitch: { handleSignals: false }, settleMs: 0 });
    const run = rt.client.submitTask({ taskId: 'kill-1', goal: 'anything', maxIterations: 5, environment: 'desktop' });
    await asked;
    const t0 = Date.now();
    rt.killSwitch.triggerKill('test stop');
    const res = await run;
    assert.strictEqual(res.success, false);
    assert.match(res.message, /Stopped by emergency kill switch/);
    assert.ok(Date.now() - t0 < 1000, 'stop must not wait for the model');
  });
});

describe('MCP server protocol details', () => {
  let home: string | undefined;
  before(() => {
    home = process.env.MCCA_HOME;
    process.env.MCCA_HOME = tmp('mcp');
  });
  after(() => {
    if (home === undefined) delete process.env.MCCA_HOME;
    else process.env.MCCA_HOME = home;
  });
  const call = async (server: MCPServer, body: unknown) => {
    const out = await server.handleJsonRpc(JSON.stringify(body));
    return out ? JSON.parse(out) : out;
  };

  test('notifications get no response; ping answers', async () => {
    const s = new MCPServer(new MCCAAgent({ simulate: true }));
    assert.strictEqual(await call(s, { jsonrpc: '2.0', method: 'notifications/initialized' }), '');
    assert.deepStrictEqual((await call(s, { jsonrpc: '2.0', id: 7, method: 'ping' })).result, {});
  });

  test('version negotiation: known versions are echoed, unknown ones get the latest', async () => {
    const s = new MCPServer(new MCCAAgent({ simulate: true }));
    assert.strictEqual((await call(s, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).result.protocolVersion, '2025-06-18');
    assert.strictEqual((await call(s, { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).result.protocolVersion, MCP_PROTOCOL_VERSION);
  });

  test('unknown tool and unknown method are protocol errors; empty goal is a tool error', async () => {
    const s = new MCPServer(new MCCAAgent({ simulate: true }));
    assert.strictEqual((await call(s, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope', arguments: {} } })).error.code, -32602);
    assert.strictEqual((await call(s, { jsonrpc: '2.0', id: 4, method: 'nope/nope' })).error.code, -32601);
    const empty = await call(s, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'mcca_execute_goal', arguments: { goal: '   ' } } });
    assert.strictEqual(empty.result.isError, true);
    assert.match(empty.result.content[0].text, /non-empty string/);
  });

  test('mcca_stop ends a running goal; without one it reports nothing to stop', async () => {
    let decided: () => void = () => {};
    const asked = new Promise<void>((r) => (decided = r));
    const s = new MCPServer(new MCCAAgent({ simulate: true, planner: hangingPlanner(() => decided()), killSwitch: { handleSignals: false }, settleMs: 0 }));
    const idle = await call(s, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'mcca_stop', arguments: {} } });
    assert.strictEqual(JSON.parse(idle.result.content[0].text).stopped, false);
    const goal = call(s, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'mcca_execute_goal', arguments: { goal: 'wait forever' } } });
    await asked;
    const busy = await call(s, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'mcca_execute_goal', arguments: { goal: 'second' } } });
    assert.match(busy.result.content[0].text, /Another goal is still running/);
    const stop = await call(s, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'mcca_stop', arguments: {} } });
    assert.strictEqual(JSON.parse(stop.result.content[0].text).stopped, true);
    const report = JSON.parse((await goal).result.content[0].text);
    assert.strictEqual(report.success, false);
    assert.match(report.message, /kill switch/);
  });
});

describe('CredentialVault persistence', () => {
  test('secrets survive a restart, deletes persist, files are 0600 and never contain plaintext', () => {
    const dir = tmp('vault');
    const file = path.join(dir, 'vault.json');
    const key = 'k'.repeat(40);
    const v1 = new CredentialVault(key, file);
    v1.storeSecret('db', 'plain-value-123');
    v1.storeSecret('tmp', 'other-value');
    assert.ok(!fs.readFileSync(file, 'utf8').includes('plain-value-123'));
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);

    const v2 = new CredentialVault(key, file);
    assert.strictEqual(v2.retrieveSecret('db'), 'plain-value-123');
    assert.strictEqual(v2.deleteSecret('tmp'), true);
    assert.deepStrictEqual(new CredentialVault(key, file).listKeys(), ['db']);
    assert.throws(() => new CredentialVault('w'.repeat(40), file).retrieveSecret('db'));
  });

  test('a generated key file is created once with mode 0600', () => {
    const keyFile = path.join(tmp('vkey'), 'vault.key');
    const a = CredentialVault.loadOrCreateKeyFile(keyFile);
    assert.strictEqual(CredentialVault.loadOrCreateKeyFile(keyFile), a);
    assert.ok(a.length >= 32);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(keyFile).mode & 0o777, 0o600);
  });
});

describe('Voice wake word', () => {
  test('matches whole words only and strips the wake phrase', async () => {
    const stt = new SpeechToTextEngine({ wakeWords: ['mercury', 'hey mercury'] });
    const hit = await stt.ingestSpokenText('Hey Mercury, open the calculator');
    assert.strictEqual(hit.hasWakeWord, true);
    assert.strictEqual(hit.text, 'open the calculator');
    assert.strictEqual((await stt.ingestSpokenText('check my mercurybank balance')).hasWakeWord, false);
    assert.strictEqual((await stt.ingestSpokenText('open quicksilver')).hasWakeWord, false);
    assert.strictEqual((await stt.ingestSpokenText('please, mercury: stop')).hasWakeWord, true);
  });
});

describe('Doctor', () => {
  test('isBlankImage detects uniform screenshots (missing screen-recording permission)', () => {
    const data = Buffer.alloc(8 * 8 * 4, 0);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    assert.strictEqual(isBlankImage(encodePng({ width: 8, height: 8, data })), true);
    data[4 * 20] = 200;
    assert.strictEqual(isBlankImage(encodePng({ width: 8, height: 8, data })), false);
  });
});

describe('CredentialVault key file', () => {
  test('concurrent processes creating the key file all get the same complete key', async () => {
    const { execFile } = await import('node:child_process');
    const keyFile = path.join(tmp('vaultrace'), 'vault.key');
    const modUrl = new URL('../../src/safety/vault/CredentialVault.ts', import.meta.url).href;
    const code = `import { CredentialVault } from ${JSON.stringify(modUrl)}; process.stdout.write(CredentialVault.loadOrCreateKeyFile(${JSON.stringify(keyFile)}));`;
    const run = () => new Promise<string>((resolve, reject) => {
      execFile(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', code], (err, stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve(stdout.trim())));
    });
    const keys = await Promise.all(Array.from({ length: 8 }, run));
    assert.strictEqual(new Set(keys).size, 1, 'all processes must use one key');
    assert.strictEqual(keys[0], fs.readFileSync(keyFile, 'utf8').trim());
    assert.ok(keys[0].length >= 64);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(keyFile)), ['vault.key'], 'no temp files left behind');
  });
});
