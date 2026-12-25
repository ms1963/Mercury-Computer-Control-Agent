import { describe, test } from 'node:test';
import assert from 'node:assert';
import * as crypto from 'node:crypto';
import { WebConsoleServer } from '../../src/cli/commands/web.ts';
import { createAgentRuntime } from '../../src/runtime/AgentRuntime.ts';
import { AuditLogger } from '../../src/safety/AuditLogger.ts';
import { MCPServer } from '../../src/mcp/MCPServer.ts';
import { MCCAAgent } from '../../src/agent/MCCAAgent.ts';
import { RecordingDesktop, RecordingOverlay, ScriptedPlanner, sleep, step } from './helpers.ts';
import type { GuidanceDecision } from '../../src/guide/GuidancePlanner.ts';

const killSwitch = { handleSignals: false, stopFile: null, hotkey: null } as const;
const script = (): GuidanceDecision[] => [step('Click the 9 button.', { x: 20, y: 20, w: 30, h: 20, label: '9' }), { kind: 'done', summary: 'Done.' }];

describe('Guidance entry points', () => {
  test('web console: "Guide me" runs a guidance session; next/quit controls; no input reaches the desktop', async () => {
    const desk = new RecordingDesktop();
    const overlay = new RecordingOverlay(desk);
    const token = crypto.randomBytes(8).toString('hex');
    const server = new WebConsoleServer({
      port: 0,
      token,
      historyFile: null,
      createRuntime: () =>
        createAgentRuntime({
          os: desk,
          planner: null,
          guidancePlanner: new ScriptedPlanner(script()),
          guidance: { overlayFactory: () => overlay, displays: null, pollMs: 15, settleMaxMs: 50 },
          audit: new AuditLogger(),
          killSwitch,
          costSettings: {},
        }),
    });
    const base = `http://127.0.0.1:${await server.listen()}`;
    const api = (p: string, body?: unknown) =>
      fetch(base + p, { method: body === undefined ? 'GET' : 'POST', headers: { 'X-MCCA-Token': token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    try {
      assert.strictEqual((await api('/api/task', { goal: 'x', mode: 'teleport' })).status, 400);
      assert.strictEqual((await api('/api/guide/command', { cmd: 'next' })).status, 409);
      const started = await api('/api/task', { goal: 'Show me how to type 9 in the calculator', mode: 'guide' });
      assert.strictEqual(started.status, 202);
      assert.strictEqual((await started.json()).mode, 'guide');
      let t: any;
      for (let i = 0; i < 200; i++) {
        t = await (await api('/api/task')).json();
        if (t.events.some((e: any) => e.eventType === 'GUIDANCE_STEP')) break;
        await sleep(20);
      }
      const ev = t.events.find((e: any) => e.eventType === 'GUIDANCE_STEP');
      assert.strictEqual(ev.guidance.instruction, 'Click the 9 button.');
      assert.strictEqual((await api('/api/guide/command', { cmd: 'jump' })).status, 400);
      const cmd = await api('/api/guide/command', { cmd: 'next' });
      assert.deepStrictEqual(await cmd.json(), { cmd: 'next', accepted: true });
      for (let i = 0; i < 200 && t.running !== false; i++) {
        await sleep(20);
        t = await (await api('/api/task')).json();
      }
      assert.strictEqual(t.result.success, true, t.result.message);
      assert.strictEqual(t.result.guidanceSteps, 1);
      assert.deepStrictEqual(desk.inputCalls, []);
      assert.strictEqual(overlay.closed, true);
    } finally {
      await server.close();
    }
  });

  test('MCP: mcca_guide_goal is listed, validated, runs guidance and returns the step count', async () => {
    const desk = new RecordingDesktop();
    const overlay = new RecordingOverlay(desk);
    const agent = new MCCAAgent({
      os: desk,
      planner: null,
      guidancePlanner: new ScriptedPlanner(script()),
      guidance: { overlayFactory: () => overlay, displays: null, pollMs: 15, settleMaxMs: 50 },
      killSwitch,
      costSettings: {},
    });
    const server = new MCPServer(agent);
    const tools = server.getTools();
    const guide = tools.find((t) => t.name === 'mcca_guide_goal');
    assert.ok(guide, 'mcca_guide_goal listed');
    assert.deepStrictEqual(guide.inputSchema.required, ['goal']);
    const bad = JSON.parse(await server.handleJsonRpc(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'mcca_guide_goal', arguments: { goal: ' ' } } })));
    assert.strictEqual(bad.result.isError, true);

    // The "user" clicks shortly after the highlight appears.
    const clicker = setInterval(() => {
      if (overlay.frames.length) {
        desk.fill({ x: 250, y: 150, w: 12, h: 10 }, [0, 0, 0]);
        clearInterval(clicker);
      }
    }, 20);
    const res = JSON.parse(await server.handleJsonRpc(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'mcca_guide_goal', arguments: { goal: 'Show me how to type 9', stepTimeoutSeconds: 30 } } })));
    clearInterval(clicker);
    const report = JSON.parse(res.result.content[0].text);
    assert.strictEqual(report.success, true, report.message);
    assert.strictEqual(report.steps, 1);
    assert.strictEqual(report.userQuit, false);
    assert.deepStrictEqual(desk.inputCalls, []);
    assert.strictEqual(overlay.closed, true);
    // mcca_stop has nothing to stop afterwards.
    assert.strictEqual((await server.callTool('mcca_stop', {})).stopped, false);
  });
});

describe('Web console page: guidance controls', () => {
  test('the hidden attribute wins over class display rules, so the guidance controls stay hidden while idle', async () => {
    const fs = await import('node:fs');
    const html = fs.readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
    assert.match(html, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
    assert.match(html, /<div class="row" id="guideCtl" hidden/);
    assert.match(html, /\$\('guideCtl'\)\.hidden = !\(task\?\.running && task\.mode === 'guide'\)/);
  });
});
