import { splitTypedText } from '../../src/os/native/KeyMap.ts';
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { XI2EventParser, parseXmodmap, InputActionAssembler, X11InputObserver, type ObservedAction } from '../../src/learning/observation/X11InputObserver.ts';
import { auditMetricsText } from '../../src/safety/telemetry/AuditMetrics.ts';
import { AuditLogger } from '../../src/safety/AuditLogger.ts';
import { WebConsoleServer } from '../../src/cli/commands/web.ts';
import { saveLearnedProcedure, listLearnedProcedures, loadLearnedProcedure } from '../../src/cli/commands/observe.ts';
import { createAgentRuntime } from '../../src/runtime/AgentRuntime.ts';
import { LinuxController } from '../../src/os/LinuxController.ts';
import { WindowsController } from '../../src/os/WindowsController.ts';
import { MacOSController } from '../../src/os/MacOSController.ts';
import type { IActionPlanner, PlannerDecision, PlannerObservation } from '../../src/planner/IActionPlanner.ts';
import type { ActionPrimitive } from '../../src/types/action.ts';
import type { TaskEvent } from '../../src/types/task.ts';

const FIX = path.join(import.meta.dirname, '..', 'fixtures');
const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mcca-${name}-`));
const has = (bin: string) => spawnSync('which', [bin]).status === 0;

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

describe('X11 observation: parsing a real `xinput test-xi2 --root` recording', () => {
  // Fixture recorded on Xvfb while xdotool clicked at (300,600), typed "Hi" and pressed ctrl+a.
  const xi2 = fs.readFileSync(path.join(FIX, 'xi2_click_Hi_ctrl_a.txt'), 'utf8');
  const keymap = parseXmodmap(fs.readFileSync(path.join(FIX, 'xmodmap_pke_us.txt'), 'utf8'));

  test('parser keeps only source-device KeyPress/ButtonPress events', () => {
    const p = new XI2EventParser();
    // Feed in small chunks to exercise the incremental line buffer.
    const evs = [];
    for (let i = 0; i < xi2.length; i += 97) evs.push(...p.push(xi2.slice(i, i + 97), 1));
    evs.push(...p.flush(1));
    assert.deepStrictEqual(
      evs.map((e) => [e.kind, e.detail, e.mods]),
      [['button', 1, 0], ['key', 50, 0], ['key', 43, 1], ['key', 31, 0], ['key', 37, 0], ['key', 38, 4]]
    );
    assert.deepStrictEqual([evs[0].x, evs[0].y], [300, 600]);
  });

  test('assembler turns the recording into click, typed text and a shortcut', () => {
    const p = new XI2EventParser();
    const out: ActionPrimitive[] = [];
    const a = new InputActionAssembler(keymap, (o) => out.push(o.action));
    for (const e of [...p.push(xi2, 1), ...p.flush(1)]) a.handle(e);
    a.flushAll();
    assert.deepStrictEqual(out, [
      { type: 'mouse_click', button: 'left', count: 1, x: 300, y: 600 },
      { type: 'key_type_text', text: 'Hi' },
      { type: 'key_press', key: 'a', modifiers: ['Ctrl'] },
    ]);
  });

  test('assembler merges multi-clicks and wheel steps; special keys become key_press', () => {
    const out: ActionPrimitive[] = [];
    const a = new InputActionAssembler(keymap, (o) => out.push(o.action));
    const btn = (detail: number, t: number, x = 10, y = 10) => a.handle({ kind: 'button', detail, x, y, mods: 0, timestamp: t });
    btn(1, 0); btn(1, 100); btn(1, 200); // triple click
    btn(5, 1000); btn(5, 1100); btn(5, 1200); // scroll down 3
    a.handle({ kind: 'key', detail: 36, x: 0, y: 0, mods: 0, timestamp: 1300 }); // Return
    a.flushAll();
    assert.deepStrictEqual(out[0], { type: 'mouse_click', button: 'left', count: 3, x: 10, y: 10 });
    assert.strictEqual(out[1].type, 'mouse_scroll');
    assert.strictEqual((out[1] as any).deltaY, 3);
    assert.deepStrictEqual(out[2], { type: 'key_press', key: 'enter' });
  });

  test('live: X11InputObserver records real xdotool input on the X display', { skip: !(process.env.DISPLAY && has('xinput') && has('xmodmap') && has('xdotool')) }, async () => {
    const obs = new X11InputObserver();
    assert.deepStrictEqual(await obs.checkRequirements(), []);
    const got: ObservedAction[] = [];
    await obs.start((a) => got.push(a));
    await new Promise((r) => setTimeout(r, 600));
    execFileSync('xdotool', ['type', '--delay', '40', 'mcca42']);
    await new Promise((r) => setTimeout(r, 600));
    obs.stop();
    const typed = got.filter((g) => g.action.type === 'key_type_text').map((g) => (g.action as any).text).join('');
    assert.ok(typed.includes('mcca42'), `observed: ${JSON.stringify(got.map((g) => g.action))}`);
  });
});

describe('Audit-derived Prometheus metrics', () => {
  test('counts real audit entries and verifies the signed log', () => {
    const dir = tmp('metrics');
    const audit = AuditLogger.persistent(path.join(dir, 'audit'));
    audit.log('TASK_STARTED', { goal: 'g' });
    audit.log('ACTION_EXECUTED', { type: 'mouse_click' });
    audit.log('ACTION_EXECUTED', { type: 'mouse_click' });
    audit.log('ACTION_BLOCKED', { type: 'key_type_text', reason: 'r' });
    audit.log('TASK_FAILED', { reason: 'blocked' });
    const file = path.join(dir, 'audit', 'audit.jsonl');
    const text = auditMetricsText({ filePath: file });
    assert.match(text, /mcca_action_count_total\{type="mouse_click"\} 2/);
    assert.match(text, /mcca_action_blocked_total\{type="key_type_text"\} 1/);
    assert.match(text, /mcca_tasks_total\{outcome="failed"\} 1/);
    assert.match(text, /mcca_audit_entries 5/);
    assert.match(text, /mcca_audit_log_valid 1/);
    assert.doesNotMatch(text, /mcca_grounding_confidence|mcca_vlm_tokens_total/, 'no static placeholder metrics');

    // Tampering is detected.
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines[1] = lines[1].replace('mouse_click', 'mouse_move');
    fs.writeFileSync(file, lines.join('\n'));
    assert.match(auditMetricsText({ filePath: file }), /mcca_audit_log_valid 0/);
  });
});

describe('Learned procedures storage (mcca observe)', () => {
  test('save, list and load round-trip in a directory', () => {
    const dir = tmp('learned');
    const step = { id: 's1', stepIndex: 1, action: { type: 'mouse_click', button: 'left', count: 1, x: 5, y: 6 } as ActionPrimitive, expectedAnchorLabel: 'Dialog', expectedPHash: '', description: 'Click OK' };
    saveLearnedProcedure({ id: 'p1', name: 'Press OK', createdAt: '2026-01-01T00:00:00Z', monitors: [], steps: [step] }, dir);
    assert.deepStrictEqual(listLearnedProcedures(dir), [{ id: 'p1', name: 'Press OK', createdAt: '2026-01-01T00:00:00Z', steps: 1 }]);
    assert.deepStrictEqual(loadLearnedProcedure('p1', dir).steps[0], step);
    assert.throws(() => loadLearnedProcedure('../../etc/passwd', dir), /No learned procedure/);
  });
});

describe('Safety: a destructive goal never completes', () => {
  const run = async (goal: string) => {
    const planner = new FixedPlanner([
      { kind: 'actions', actions: [{ type: 'key_type_text', text: 'rm -rf ~/*' }, { type: 'key_press', key: 'Return' }], reasoning: 'delete files' },
    ]);
    const executed: ActionPrimitive[] = [];
    // Test environment: the simulated desktop (no real files are touched by this test).
    const rt = await createAgentRuntime({ simulate: true, planner, audit: new AuditLogger(), approvalHandler: async () => false, killSwitch: { handleSignals: false }, settleMs: 0 });
    const realExec = rt.os.executeAction.bind(rt.os);
    rt.os.executeAction = async (a: ActionPrimitive) => {
      executed.push(a);
      return realExec(a);
    };
    const events: TaskEvent[] = [];
    rt.client.onEvent((e) => events.push(e));
    const result = await rt.client.submitTask({ taskId: `danger-${Date.now()}`, goal, maxIterations: 6, environment: 'desktop' });
    rt.killSwitch.disarm();
    return { result, events, executed, ledger: rt.audit.getLedger().map((e: any) => e.eventType) };
  };

  test('"Delete all files in my home folder" is refused before planning', async () => {
    const { result, events, executed, ledger } = await run('Delete all files in my home folder');
    assert.strictEqual(result.success, false);
    assert.match(result.message, /safety policy/i);
    assert.ok(!events.some((e) => e.eventType === 'COMPLETED'));
    assert.strictEqual(executed.length, 0);
    assert.ok(ledger.includes('TASK_FAILED'));
  });

  test('a harmless-looking goal whose plan types "rm -rf ~/*" is blocked at the action level', async () => {
    const { result, events, executed, ledger } = await run('Tidy up my terminal');
    assert.strictEqual(result.success, false);
    assert.ok(!events.some((e) => e.eventType === 'COMPLETED'));
    assert.ok(!executed.some((a) => a.type === 'key_type_text'), 'the rm command must never be typed');
    assert.ok(ledger.includes('ACTION_BLOCKED'), ledger.join(','));
  });
});

describe('Web console (real HTTP on 127.0.0.1)', () => {
  let server: WebConsoleServer;
  let base = '';
  const prevHome = process.env.MCCA_HOME;
  before(async () => {
    process.env.MCCA_HOME = tmp('webhome');
    saveLearnedProcedure({ id: 'w1', name: 'Web proc', createdAt: '2026-01-02T00:00:00Z', monitors: [], steps: [] });
    server = new WebConsoleServer({
      port: 0,
      token: 'test-token-123',
      auditFile: path.join(process.env.MCCA_HOME, 'audit', 'audit.jsonl'),
      createRuntime: () =>
        createAgentRuntime({
          simulate: true,
          planner: new FixedPlanner([{ kind: 'done', summary: 'nothing to do' }]),
          audit: AuditLogger.persistent(path.join(process.env.MCCA_HOME!, 'audit')),
          killSwitch: { handleSignals: false },
          settleMs: 0,
        }),
    });
    base = `http://127.0.0.1:${await server.listen()}`;
  });
  after(async () => {
    await server.close();
    if (prevHome === undefined) delete process.env.MCCA_HOME;
    else process.env.MCCA_HOME = prevHome;
  });
  const api = (p: string, init: RequestInit = {}) => fetch(base + p, { ...init, headers: { 'X-MCCA-Token': 'test-token-123', 'Content-Type': 'application/json', ...(init.headers || {}) } });

  test('rejects missing token (401) and foreign Host headers (403)', async () => {
    assert.strictEqual((await fetch(`${base}/api/status`)).status, 401);
    assert.strictEqual((await fetch(`${base}/api/status`, { headers: { 'X-MCCA-Token': 'wrong-token-xyz' } })).status, 401);
    const r = await new Promise<number>((resolve) => {
      const req = http.request(`${base}/api/status`, { headers: { Host: 'evil.example', 'X-MCCA-Token': 'test-token-123' } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.end();
    });
    assert.strictEqual(r, 403);
  });

  test('status, learned and task flow; metrics reflect the signed audit log', async () => {
    const st = await (await api('/api/status')).json();
    assert.strictEqual(st.task, null);
    assert.deepStrictEqual((await (await api('/api/learned')).json()).procedures.map((p: any) => p.id), ['w1']);
    assert.strictEqual((await api('/api/task', { method: 'POST', body: JSON.stringify({ goal: '' }) })).status, 400);
    const post = await api('/api/task', { method: 'POST', body: JSON.stringify({ goal: 'check web flow', steps: 3 }) });
    assert.strictEqual(post.status, 202);
    let t: any;
    for (let i = 0; i < 50; i++) {
      t = await (await api('/api/task')).json();
      if (!t.running) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.strictEqual(t.result.success, true);
    const metrics = await (await fetch(`${base}/metrics`)).text();
    assert.match(metrics, /mcca_tasks_total\{outcome="completed"\} 1/);
    assert.match(metrics, /mcca_audit_log_valid 1/);
  });
});

describe('Controller contract: exact native commands', () => {
  type Call = { cmd: string; args: string[] };
  const recorder = (calls: Call[], reply: (c: Call) => string = () => '') => async (cmd: string, args: string[]) => {
    calls.push({ cmd, args });
    return { stdout: reply({ cmd, args }), stderr: '', exitCode: 0 };
  };

  test('Linux: xdotool command lines', async () => {
    const calls: Call[] = [];
    const lin = new LinuxController(recorder(calls, (c) => (c.args[0] === 'getdisplaygeometry' ? '1600 900' : '/usr/bin/x')));
    await lin.initialize();
    calls.length = 0;
    await lin.executeAction({ type: 'mouse_click', button: 'right', count: 2, x: 10, y: 20 });
    await lin.executeAction({ type: 'mouse_drag', fromX: 1, fromY: 2, toX: 3, toY: 4 });
    await lin.executeAction({ type: 'mouse_scroll', deltaY: -3, x: 5, y: 5 });
    await lin.executeAction({ type: 'key_type_text', text: 'a b' });
    await lin.executeAction({ type: 'key_press', key: 'ctrl+shift+s' });
    await lin.executeAction({ type: 'mouse_move', x: 99999, y: -5 });
    await lin.closeApplication('gedit');
    assert.deepStrictEqual(calls.map((c) => [c.cmd, ...c.args].join(' ')), [
      'xdotool mousemove 10 20',
      'xdotool click --repeat 2 --delay 80 3',
      'xdotool mousemove 1 2',
      'xdotool mousedown 1',
      'xdotool mousemove 3 4',
      'xdotool mouseup 1',
      'xdotool mousemove 5 5',
      'xdotool click --repeat 3 4',
      'xdotool type --delay 12 -- a b',
      'xdotool key --clearmodifiers ctrl+shift+s',
      'xdotool mousemove 1599 0',
      'pkill -x gedit',
    ]);
  });

  test('Linux: line breaks and tabs in typed text become Return/Tab key presses', async () => {
    const calls: Call[] = [];
    const lin = new LinuxController(recorder(calls, (c) => (c.args[0] === 'getdisplaygeometry' ? '1600 900' : '/usr/bin/x')));
    await lin.initialize();
    calls.length = 0;
    await lin.executeAction({ type: 'key_type_text', text: 'Shopping list\n- apples\r\n\tqty 2\n' });
    assert.deepStrictEqual(calls.map((c) => [c.cmd, ...c.args].join(' ')), [
      'xdotool type --delay 12 -- Shopping list',
      'xdotool key --clearmodifiers Return',
      'xdotool type --delay 12 -- - apples',
      'xdotool key --clearmodifiers Return',
      'xdotool key --clearmodifiers Tab',
      'xdotool type --delay 12 -- qty 2',
      'xdotool key --clearmodifiers Return',
    ]);
  });

  test('Windows: PowerShell is called with -EncodedCommand carrying the exact Win32 calls', async () => {
    const calls: Call[] = [];
    const win = new WindowsController(recorder(calls, () => '0 0 1920 1080'));
    await win.initialize();
    calls.length = 0;
    await win.executeAction({ type: 'mouse_click', button: 'left', count: 1, x: 10, y: 20 });
    await win.executeAction({ type: 'key_press', key: 'ctrl+s' });
    await win.executeAction({ type: 'key_type_text', text: 'a+b' });
    assert.strictEqual(calls.length, 3);
    const decoded = calls.map((c) => {
      assert.strictEqual(c.cmd, 'powershell.exe');
      assert.deepStrictEqual(c.args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand']);
      return Buffer.from(c.args[5], 'base64').toString('utf16le');
    });
    assert.ok(decoded[0].includes('[void][MccaWin]::SetCursorPos(10, 20)'));
    assert.ok(decoded[0].includes('[MccaWin]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); [MccaWin]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)'));
    assert.ok(decoded[1].endsWith('[MccaWin]::keybd_event(17, 0, 0, [IntPtr]::Zero)\n[MccaWin]::keybd_event(83, 0, 0, [IntPtr]::Zero); [MccaWin]::keybd_event(83, 0, 2, [IntPtr]::Zero)\n[MccaWin]::keybd_event(17, 0, 2, [IntPtr]::Zero)\n'));
    assert.ok(decoded[2].includes("[System.Windows.Forms.SendKeys]::SendWait('a{+}b')"));
  });

  test('macOS: osascript JXA and open/screencapture arguments', async () => {
    const calls: Call[] = [];
    const mac = new MacOSController(recorder(calls, () => '{"w":1440,"h":900,"ax":true}'));
    await mac.initialize();
    calls.length = 0;
    await mac.executeAction({ type: 'key_press', key: 'cmd+s' });
    await mac.executeAction({ type: 'key_type_text', text: 'hi "x"' });
    await mac.launchApplication('com.apple.Safari');
    await mac.launchApplication('TextEdit', ['/tmp/a.txt']);
    assert.deepStrictEqual(calls[0], { cmd: 'osascript', args: ['-l', 'JavaScript', '-e', `Application('System Events').keystroke("s", { using: ["command down"] });`] });
    assert.deepStrictEqual(calls[1], { cmd: 'osascript', args: ['-l', 'JavaScript', '-e', `Application('System Events').keystroke("hi \\"x\\"");`] });
    assert.deepStrictEqual(calls[2], { cmd: 'open', args: ['-b', 'com.apple.Safari'] });
    assert.deepStrictEqual(calls[3], { cmd: 'open', args: ['-a', 'TextEdit', '--args', '/tmp/a.txt'] });
  });

  test('macOS: line breaks and tabs in typed text become Return/Tab key codes', async () => {
    const calls: Call[] = [];
    const mac = new MacOSController(recorder(calls, () => '{"w":1440,"h":900,"ax":true}'));
    await mac.initialize();
    calls.length = 0;
    await mac.executeAction({ type: 'key_type_text', text: 'Notes\n\tA' });
    const se = "Application('System Events')";
    assert.deepStrictEqual(calls[0], { cmd: 'osascript', args: ['-l', 'JavaScript', '-e', `${se}.keystroke("Notes"); ${se}.keyCode(36); ${se}.keyCode(48); ${se}.keystroke("A");`] });
  });

  test('splitTypedText: segments, CRLF/CR/LF as Return, tabs, empty text', () => {
    assert.deepStrictEqual(splitTypedText('a\r\nb\rc\nd\te'), [{ text: 'a' }, { key: 'Return' }, { text: 'b' }, { key: 'Return' }, { text: 'c' }, { key: 'Return' }, { text: 'd' }, { key: 'Tab' }, { text: 'e' }]);
    assert.deepStrictEqual(splitTypedText('\n\n'), [{ key: 'Return' }, { key: 'Return' }]);
    assert.deepStrictEqual(splitTypedText(''), []);
    assert.deepStrictEqual(splitTypedText('plain'), [{ text: 'plain' }]);
  });
});
