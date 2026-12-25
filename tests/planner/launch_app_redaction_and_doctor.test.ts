import { describe, test } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { LAUNCH_TOOL_NAME, parseLaunchInput } from '../../src/planner/LaunchTool.ts';
import { AnthropicComputerUsePlanner } from '../../src/planner/AnthropicComputerUsePlanner.ts';
import { OpenAIComputerUsePlanner } from '../../src/planner/OpenAIComputerUsePlanner.ts';
import type { IActionPlanner, PlannerDecision, PlannerObservation } from '../../src/planner/IActionPlanner.ts';
import { DEFAULT_REDACT_TYPES, ScreenshotRedactor } from '../../src/safety/vault/ScreenshotRedactor.ts';
import { TesseractOCRFallback } from '../../src/perception/ocr/TesseractOCRFallback.ts';
import type { OCROutputItem } from '../../src/perception/ocr/IOCREngine.ts';
import { decodePng } from '../../src/perception/image/PngCodec.ts';
import { checkLaunchAllowList, checkRedaction } from '../../src/cli/commands/doctor.ts';
import { WaylandController, selectLinuxBackend, toEvdevCode, wtypeKeyArgs } from '../../src/os/WaylandController.ts';
import type { CommandResult } from '../../src/os/native/CommandRunner.ts';
import { createAgentRuntime } from '../../src/runtime/AgentRuntime.ts';
import { AuditLogger } from '../../src/safety/AuditLogger.ts';
import { WebConsoleServer } from '../../src/cli/commands/web.ts';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'pii_screen.png');
const which = (cmd: string) => spawnSync('which', [cmd]).status === 0;

function obs(extra: Partial<PlannerObservation> = {}): PlannerObservation {
  return {
    goal: 'open the calculator',
    step: 1,
    maxSteps: 5,
    screenshot: Buffer.from('png'),
    mimeType: 'image/png',
    width: 800,
    height: 600,
    history: [],
    platform: 'linux',
    ...extra,
  } as PlannerObservation;
}

/** Replaces fetch with a queue of JSON replies and records the request bodies. */
function fakeApi(t: any, replies: any[]): any[] {
  const bodies: any[] = [];
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  (globalThis as any).fetch = async (_url: any, init: any) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify(replies.shift()), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return bodies;
}

describe('launch_app tool for the computer-use planners', () => {
  test('parseLaunchInput validates app and args', () => {
    assert.deepStrictEqual(parseLaunchInput({ app: ' xcalc ' }), { type: 'launch_app', app: 'xcalc' });
    assert.deepStrictEqual(parseLaunchInput({ app: 'gedit', args: ['a.txt'] }), { type: 'launch_app', app: 'gedit', args: ['a.txt'] });
    assert.strictEqual((parseLaunchInput({ app: 'x', args: Array(12).fill('a') }) as any).args.length, 8);
    assert.deepStrictEqual(parseLaunchInput({ app: 'x', args: [] }), { type: 'launch_app', app: 'x' });
    assert.throws(() => parseLaunchInput({}), /needs an "app"/);
    assert.throws(() => parseLaunchInput({ app: 'x', args: [1] }), /array of strings/);
    assert.throws(() => parseLaunchInput({ app: 'x', args: 'a b' }), /array of strings/);
  });

  test('Anthropic: offers launch_app, maps its tool_use, answers without toolset_name', async (t) => {
    const bodies = fakeApi(t, [
      { content: [{ type: 'text', text: 'starting it' }, { type: 'tool_use', id: 'tu1', name: 'launch_app', input: { app: 'xcalc' } }, { type: 'tool_use', id: 'tu2', name: 'screenshot', input: {} }] },
      { content: [{ type: 'tool_use', id: 'tu3', name: 'launch_app', input: { app: '' } }] },
      { content: [{ type: 'text', text: 'done' }] },
    ]);
    const p = new AnthropicComputerUsePlanner({ apiKey: 'k', model: 'claude-test' });
    const d1 = await p.decide(obs());
    assert.strictEqual(d1.kind, 'actions');
    assert.deepStrictEqual((d1 as any).actions, [{ type: 'launch_app', app: 'xcalc' }]);
    const tools = bodies[0].tools;
    assert.strictEqual(tools[1].name, LAUNCH_TOOL_NAME);
    assert.deepStrictEqual(tools[1].input_schema.required, ['app']);
    assert.match(bodies[0].messages[0].content[0].text, /Operating system: linux/);

    const history = [{ step: 1, actions: (d1 as any).actions, outcomes: [{ action: { type: 'launch_app', app: 'xcalc' }, status: 'blocked', detail: 'operator denied' }] }];
    const d2 = await p.decide(obs({ step: 2, history } as any));
    const results = bodies[1].messages[2].content;
    assert.strictEqual(results[0].tool_use_id, 'tu1');
    assert.ok(!('toolset_name' in results[0]), 'custom tool results carry no toolset_name');
    assert.strictEqual(results[0].is_error, true);
    assert.match(results[0].content[0].text, /Blocked by MCCA safety policy: operator denied/);
    assert.strictEqual(results[1].toolset_name, 'computer');
    // An invalid launch call becomes an error result on the next turn, the step only waits.
    assert.deepStrictEqual((d2 as any).actions, [{ type: 'wait', durationMs: 0 }]);
    const d3 = await p.decide(obs({ step: 3, history: [...history, { step: 2, actions: [], outcomes: [] }] } as any));
    const r3 = bodies[2].messages[4].content[0];
    assert.strictEqual(r3.is_error, true);
    assert.match(r3.content[0].text, /needs an "app"/);
    assert.strictEqual(d3.kind, 'done');
  });

  test('Anthropic.mapToolUse maps launch_app', () => {
    assert.deepStrictEqual(AnthropicComputerUsePlanner.mapToolUse('launch_app', { app: 'gedit', args: ['x'] }), [{ type: 'launch_app', app: 'gedit', args: ['x'] }]);
  });

  test('OpenAI: function_call launch_app plus computer_call, outputs sent back on the next turn', async (t) => {
    const bodies = fakeApi(t, [
      {
        id: 'r1',
        output: [
          { type: 'function_call', call_id: 'f1', name: 'launch_app', arguments: '{"app":"xcalc"}' },
          { type: 'function_call', call_id: 'f2', name: 'launch_app', arguments: '{"args":["x"]}' },
          { type: 'function_call', call_id: 'f3', name: 'rm_rf', arguments: '{}' },
          { type: 'computer_call', call_id: 'c1', action: { type: 'click', x: 10, y: 20, button: 'left' }, pending_safety_checks: [] },
        ],
      },
      { id: 'r2', output: [{ type: 'message', content: [{ type: 'output_text', text: 'calculator open' }] }] },
    ]);
    const p = new OpenAIComputerUsePlanner({ apiKey: 'k', model: 'computer-use-test' });
    const d1 = await p.decide(obs());
    assert.strictEqual(d1.kind, 'actions');
    const acts = (d1 as any).actions;
    assert.deepStrictEqual(acts[0], { type: 'launch_app', app: 'xcalc' });
    assert.strictEqual(acts[1].type, 'mouse_click');
    assert.ok(bodies[0].tools.some((x: any) => x.type === 'function' && x.name === LAUNCH_TOOL_NAME));
    assert.match(bodies[0].input[0].content[0].text, /Operating system: linux/);

    const history = [{ step: 1, actions: acts, outcomes: [{ action: acts[0], status: 'executed' }, { action: acts[1], status: 'executed' }] }];
    const d2 = await p.decide(obs({ step: 2, history } as any));
    const input = bodies[1].input;
    assert.strictEqual(bodies[1].previous_response_id, 'r1');
    assert.deepStrictEqual(input.slice(0, 3).map((i: any) => [i.type, i.call_id]), [['function_call_output', 'f1'], ['function_call_output', 'f2'], ['function_call_output', 'f3']]);
    assert.match(input[0].output, /^Started/);
    assert.match(input[1].output, /^Error: .*needs an "app"/);
    assert.match(input[2].output, /Unknown function "rm_rf"/);
    assert.strictEqual(input[3].type, 'computer_call_output');
    assert.strictEqual(input[3].call_id, 'c1');
    assert.deepStrictEqual(d2, { kind: 'done', summary: 'calculator open' });
  });

  test('OpenAI: a launch without computer_call answers with a user screenshot message', async (t) => {
    const bodies = fakeApi(t, [
      { id: 'r1', output: [{ type: 'function_call', call_id: 'f1', name: 'launch_app', arguments: '{"app":"gedit"}' }] },
      { id: 'r2', output: [] },
    ]);
    const p = new OpenAIComputerUsePlanner({ apiKey: 'k', model: 'm' });
    const d1 = await p.decide(obs());
    const acts = (d1 as any).actions;
    await p.decide(obs({ step: 2, history: [{ step: 1, actions: acts, outcomes: [{ action: acts[0], status: 'failed', detail: 'not installed' }] }] } as any));
    const input = bodies[1].input;
    assert.match(input[0].output, /^Failed: not installed/);
    assert.strictEqual(input[1].role, 'user');
    assert.strictEqual(input[1].content[1].type, 'input_image');
  });
});

/** OCR words for one line at y=10..30, laid out left to right. */
function line(words: string[], y = 10): OCROutputItem[] {
  let x = 0;
  return words.map((w) => {
    const item = { text: w, box: { xmin: x, ymin: y, xmax: x + w.length * 10, ymax: y + 20 }, confidence: 90 };
    x += w.length * 10 + 10;
    return item;
  });
}

describe('Screenshot redaction', () => {
  test('parseTypes and fromEnv', () => {
    assert.deepStrictEqual(ScreenshotRedactor.parseTypes(undefined), DEFAULT_REDACT_TYPES);
    assert.ok(ScreenshotRedactor.parseTypes('all').includes('EMAIL'));
    assert.deepStrictEqual(ScreenshotRedactor.parseTypes(' email , iban'), ['EMAIL', 'IBAN']);
    assert.throws(() => ScreenshotRedactor.parseTypes('passport'), /unknown type "PASSPORT"/);
    assert.strictEqual(ScreenshotRedactor.fromEnv({}), null);
    assert.strictEqual(ScreenshotRedactor.fromEnv({ MCCA_REDACT_SCREENSHOTS: '0' }), null);
    assert.deepStrictEqual(ScreenshotRedactor.fromEnv({ MCCA_REDACT_SCREENSHOTS: 'on', MCCA_REDACT_TYPES: 'email' })?.types, ['EMAIL']);
  });

  test('findBoxes: card number split unevenly by OCR, IBAN, e-mail kept by default', () => {
    const r = new ScreenshotRedactor({ ocr: { recognize: async () => ({ items: [], fullText: '' }) } });
    const items = [...line(['Card:', '41111', '11111111', '111']), ...line(['IBAN', 'DE89370400440532013000'], 50), ...line(['mail', 'a.b@example.com'], 90)];
    const { boxes, types } = r.findBoxes(items);
    assert.deepStrictEqual(types.sort(), ['CREDIT_CARD', 'IBAN']);
    assert.strictEqual(boxes.length, 4, 'three card fragments and the IBAN');
    assert.ok(boxes.every((b) => b.ymax < 80), 'the e-mail line is untouched');
    const all = new ScreenshotRedactor({ ocr: { recognize: async () => ({ items: [], fullText: '' }) }, types: ScreenshotRedactor.parseTypes('all') });
    assert.ok(all.findBoxes(items).types.includes('EMAIL'));
  });

  test('assertReady fails loudly when OCR is missing', async () => {
    const r = new ScreenshotRedactor({ ocr: { recognize: async () => ({ items: [], fullText: '' }), isAvailable: async () => false } });
    await assert.rejects(r.assertReady(), /Tesseract OCR is not installed/);
  });

  test('LIVE OCR: the fixture card number and IBAN are blacked out, the e-mail stays', async (t) => {
    const ocr = new TesseractOCRFallback({ minConfidence: 0 });
    if (!(await ocr.isAvailable())) return t.skip('tesseract not installed');
    const r = new ScreenshotRedactor();
    const png = fs.readFileSync(FIXTURE);
    const out = await r.redact(png);
    assert.ok(out.masked >= 2, `masked ${out.masked}`);
    assert.deepStrictEqual(out.types.sort(), ['CREDIT_CARD', 'IBAN']);
    const text = (await ocr.recognize(out.buffer)).fullText.replace(/\s+/g, '');
    assert.ok(!/4111/.test(text), `card digits still readable: ${text}`);
    assert.ok(!/DE8937/.test(text), 'IBAN still readable');
    assert.match(text, /michael\.stal@gmail\.com/);
    assert.match(text, /Meeting/);
  });
});

describe('mcca doctor: launch list and redaction', () => {
  const installed = (names: string[]) => async (c: string) => names.includes(c);
  test('launch list states', async () => {
    assert.strictEqual((await checkLaunchAllowList({ MCCA_LAUNCH_ALLOW: 'none' }, installed([]), 'linux')).status, 'ok');
    const bad = await checkLaunchAllowList({ MCCA_LAUNCH_ALLOW: 'xcalc,bash,/usr/bin/x' }, installed(['xcalc']), 'linux');
    assert.strictEqual(bad.status, 'fail');
    assert.match(bad.detail, /bash/);
    const some = await checkLaunchAllowList({}, installed(['xcalc']), 'linux');
    assert.strictEqual(some.status, 'ok');
    assert.match(some.detail, /^default list: xcalc start without asking/);
    assert.strictEqual((await checkLaunchAllowList({}, installed([]), 'linux')).status, 'warn');
    const mac = await checkLaunchAllowList({ MCCA_LAUNCH_ALLOW: 'Calculator' }, installed([]), 'darwin');
    assert.deepStrictEqual([mac.status, mac.detail], ['ok', 'MCCA_LAUNCH_ALLOW: Calculator start without asking']);
  });

  test('redaction states', async () => {
    assert.match((await checkRedaction({})).detail, /^off/);
    assert.strictEqual((await checkRedaction({ MCCA_REDACT_SCREENSHOTS: '1', MCCA_REDACT_TYPES: 'nope' })).status, 'fail');
    const missing = new ScreenshotRedactor({ ocr: { recognize: async () => ({ items: [], fullText: '' }), isAvailable: async () => false } });
    assert.strictEqual((await checkRedaction({}, missing)).status, 'fail');
    const ok = new ScreenshotRedactor({ ocr: { recognize: async () => ({ items: [], fullText: '' }), isAvailable: async () => true } });
    assert.match((await checkRedaction({}, ok)).detail, /^on: PRIVATE_KEY/);
  });
});

/** Fake command runner for WaylandController: records calls and answers like sway/grim would. */
function fakeWayland(png: Buffer, missing: string[] = []) {
  const calls: string[][] = [];
  const tree = {
    type: 'root', nodes: [{ type: 'output', nodes: [{ type: 'workspace', nodes: [
      { type: 'con', id: 7, name: 'Editor', pid: 999999, app_id: 'foot', focused: true, rect: { x: 0, y: 0, width: 640, height: 800 } },
      { type: 'con', id: 9, name: 'Other', pid: 999998, app_id: 'foot', focused: false, rect: { x: 640, y: 0, width: 640, height: 800 } },
    ] }] }],
  };
  const exec = async (cmd: string, args: string[]): Promise<CommandResult> => {
    calls.push([cmd, ...args]);
    const ok = (stdout = ''): CommandResult => ({ stdout, stderr: '', exitCode: 0 });
    if (cmd === 'which') return missing.includes(args[0]) ? { stdout: '', stderr: '', exitCode: 1 } : ok();
    if (cmd === 'swaymsg' && args[1] === 'get_outputs') return ok(JSON.stringify([{ active: true, rect: { width: 1280, height: 800 } }]));
    if (cmd === 'swaymsg' && args[1] === 'get_tree') return ok(JSON.stringify(tree));
    if (cmd === 'grim') return { ...ok(), stdoutBuffer: png };
    return ok();
  };
  return { calls, exec };
}

describe('Wayland controller', () => {
  const png = fs.readFileSync(FIXTURE);

  test('selectLinuxBackend', () => {
    assert.strictEqual(selectLinuxBackend({ DISPLAY: ':0' }), 'x11');
    assert.strictEqual(selectLinuxBackend({ WAYLAND_DISPLAY: 'wayland-0' }), 'wayland');
    assert.strictEqual(selectLinuxBackend({ WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }), 'x11');
    assert.strictEqual(selectLinuxBackend({ WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0', XDG_SESSION_TYPE: 'wayland' }), 'wayland');
    assert.strictEqual(selectLinuxBackend({ MCCA_LINUX_BACKEND: 'Wayland', DISPLAY: ':0' }), 'wayland');
    assert.strictEqual(selectLinuxBackend({ MCCA_LINUX_BACKEND: 'x11', WAYLAND_DISPLAY: 'w' }), 'x11');
    assert.throws(() => selectLinuxBackend({ MCCA_LINUX_BACKEND: 'mir' }), /x11, wayland or auto/);
  });

  test('key helpers', () => {
    assert.strictEqual(toEvdevCode('a'), 30);
    assert.strictEqual(toEvdevCode('enter'), 28);
    assert.strictEqual(toEvdevCode('F5'), 63);
    assert.throws(() => toEvdevCode('XF86AudioPlay'), /not supported by the ydotool backend/);
    assert.deepStrictEqual(wtypeKeyArgs('s', ['Ctrl']), ['-M', 'ctrl', 's', '-m', 'ctrl']);
    assert.deepStrictEqual(wtypeKeyArgs('Return', []), ['-k', 'Return']);
    assert.deepStrictEqual(wtypeKeyArgs('/', ['Ctrl', 'Shift']), ['-M', 'ctrl', '-M', 'shift', '-k', 'slash', '-m', 'shift', '-m', 'ctrl']);
  });

  test('sway backends: initialize, windows, click, scroll, keys, screenshot', async () => {
    const f = fakeWayland(png);
    const c = new WaylandController(f.exec, { SWAYSOCK: '/run/sway.sock', WAYLAND_DISPLAY: 'wayland-1' });
    await c.initialize();
    assert.deepStrictEqual(c.backends, { pointer: 'sway', keyboard: 'wtype', screenshot: 'grim' });
    assert.deepStrictEqual(c.getScreenSize(), { width: 1280, height: 800 });
    const wins = await c.listWindows();
    assert.deepStrictEqual(wins.map((w) => [w.id, w.title, w.isFocused]), [['7', 'Editor', true], ['9', 'Other', false]]);
    assert.strictEqual(await c.focusWindow('9'), true);
    assert.strictEqual(await c.focusWindow('9; exec rm'), false);
    f.calls.length = 0;
    await c.executeAction({ type: 'mouse_click', button: 'right', count: 1, x: 5000, y: 10 });
    await c.executeAction({ type: 'mouse_scroll', deltaY: 2 });
    await c.executeAction({ type: 'key_press', key: 'ctrl+s' } as any);
    await c.executeAction({ type: 'key_type_text', text: 'Grüße' });
    await c.executeAction({ type: 'key_type_text', text: 'a\nb' });
    assert.deepStrictEqual(f.calls, [
      ['swaymsg', 'seat', '-', 'cursor', 'set', '1279', '10'],
      ['swaymsg', 'seat', '-', 'cursor', 'press', 'button3'],
      ['swaymsg', 'seat', '-', 'cursor', 'release', 'button3'],
      ['swaymsg', 'seat', '-', 'cursor', 'press', 'button5'],
      ['swaymsg', 'seat', '-', 'cursor', 'press', 'button5'],
      ['wtype', '-s', '40', '-M', 'ctrl', 's', '-m', 'ctrl'],
      ['wtype', '-s', '40', '-d', '12', '--', 'Grüße'],
      ['wtype', '-s', '40', '-d', '12', '--', 'a'],
      ['wtype', '-s', '40', '-k', 'Return'],
      ['wtype', '-s', '40', '-d', '12', '--', 'b'],
    ]);
    const { capture, window } = await c.captureActiveWindow();
    assert.strictEqual(window.title, 'Editor');
    assert.strictEqual(capture.buffer, png);
  });

  test('ydotool backends (GNOME/KDE without sway)', async () => {
    const f = fakeWayland(png, ['swaymsg', 'wtype']);
    const c = new WaylandController(f.exec, { WAYLAND_DISPLAY: 'wayland-0' });
    await c.initialize();
    assert.deepStrictEqual(c.backends, { pointer: 'ydotool', keyboard: 'ydotool', screenshot: 'grim' });
    assert.deepStrictEqual(c.getScreenSize(), { width: 900, height: 260 }, 'size from the first screenshot');
    f.calls.length = 0;
    await c.executeAction({ type: 'mouse_click', button: 'left', count: 2, x: 10, y: 20 });
    await c.executeAction({ type: 'mouse_drag', fromX: 1, fromY: 2, toX: 3, toY: 4 } as any);
    await c.executeAction({ type: 'mouse_scroll', deltaY: 3 });
    await c.executeAction({ type: 'key_press', key: 's', modifiers: ['Ctrl'] } as any);
    await c.executeAction({ type: 'key_type_text', text: 'hi', delayMs: 5 });
    assert.deepStrictEqual(f.calls, [
      ['ydotool', 'mousemove', '--absolute', '-x', '10', '-y', '20'],
      ['ydotool', 'click', '0xC0'],
      ['ydotool', 'click', '0xC0'],
      ['ydotool', 'mousemove', '--absolute', '-x', '1', '-y', '2'],
      ['ydotool', 'click', '0x40'],
      ['ydotool', 'mousemove', '--absolute', '-x', '3', '-y', '4'],
      ['ydotool', 'click', '0x80'],
      ['ydotool', 'mousemove', '--wheel', '-x', '0', '-y', '-3'],
      ['ydotool', 'key', '29:1', '31:1', '31:0', '29:0'],
      ['ydotool', 'type', '--key-delay', '5', '--', 'hi'],
    ]);
    assert.deepStrictEqual(await c.listWindows(), []);
    assert.strictEqual((await c.captureActiveWindow()).window.title, 'Desktop');
  });

  test('missing tools give install hints', async () => {
    await assert.rejects(new WaylandController(fakeWayland(png, ['swaymsg', 'ydotool']).exec, {}).initialize(), /No Wayland pointer backend/);
    await assert.rejects(new WaylandController(fakeWayland(png, ['wtype', 'ydotool']).exec, { SWAYSOCK: 's' }).initialize(), /No Wayland keyboard backend/);
    await assert.rejects(new WaylandController(fakeWayland(png, ['grim', 'gnome-screenshot', 'spectacle']).exec, { SWAYSOCK: 's' }).initialize(), /install grim/);
  });

  test('LIVE WAYLAND: headless sway, typing into two foot windows and focusing by id', async (t) => {
    if (!['sway', 'swaymsg', 'grim', 'wtype', 'foot'].every(which)) return t.skip('sway, grim, wtype or foot not installed');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcca-wl-'));
    const rt = path.join(dir, 'rt');
    fs.mkdirSync(rt, { mode: 0o700 });
    fs.writeFileSync(path.join(dir, 'sway.cfg'), 'output HEADLESS-1 resolution 1280x800\n');
    const keys = ['XDG_RUNTIME_DIR', 'WAYLAND_DISPLAY', 'SWAYSOCK'] as const;
    const saved = keys.map((k) => process.env[k]);
    const children: ChildProcess[] = [];
    t.after(() => {
      for (const ch of children.reverse()) ch.kill('SIGTERM');
      keys.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; });
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const sway = spawn('sway', ['-c', path.join(dir, 'sway.cfg')], {
      env: { ...process.env, XDG_RUNTIME_DIR: rt, WLR_BACKENDS: 'headless', WLR_LIBINPUT_NO_DEVICES: '1', WLR_RENDERER: 'pixman', WAYLAND_DISPLAY: '', DISPLAY: '' },
      stdio: 'ignore',
    });
    children.push(sway);
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    let sock = '';
    let display = '';
    for (let i = 0; i < 100 && !(sock && display); i++) {
      await sleep(100);
      const files = fs.readdirSync(rt);
      sock = files.find((f) => f.startsWith('sway-ipc') && f.endsWith('.sock')) ?? '';
      display = files.find((f) => /^wayland-\d+$/.test(f)) ?? '';
    }
    assert.ok(sock && display, 'sway did not start');
    Object.assign(process.env, { XDG_RUNTIME_DIR: rt, WAYLAND_DISPLAY: display, SWAYSOCK: path.join(rt, sock) });
    const fileA = path.join(dir, 'A.txt');
    const fileB = path.join(dir, 'B.txt');
    for (const [title, file] of [['winA', fileA], ['winB', fileB]]) {
      children.push(spawn('foot', ['-T', title, 'sh', '-c', `cat > '${file}'`], { env: process.env, stdio: 'ignore' }));
    }
    const c = new WaylandController();
    let wins: Awaited<ReturnType<WaylandController['listWindows']>> = [];
    for (let i = 0; i < 100; i++) {
      await sleep(100);
      if (i === 0) await c.initialize();
      wins = await c.listWindows();
      if (wins.some((w) => w.title === 'winA') && wins.some((w) => w.title === 'winB')) break;
    }
    assert.deepStrictEqual(c.backends, { pointer: 'sway', keyboard: 'wtype', screenshot: 'grim' });
    const a = wins.find((w) => w.title === 'winA')!;
    const b = wins.find((w) => w.title === 'winB')!;
    assert.ok(a && b, `windows: ${wins.map((w) => w.title)}`);
    // Wait until sway reports the target window as focused (and give foot a moment) before typing:
    // on slow CI runners keystrokes sent right after the click were occasionally lost.
    const waitFocused = async (title: string) => {
      for (let i = 0; i < 50; i++) {
        if ((await c.listWindows()).some((w) => w.title === title && w.isFocused)) break;
        await sleep(100);
      }
      await sleep(300);
    };
    await c.executeAction({ type: 'mouse_click', button: 'left', count: 1, x: Math.round((b.bounds.xmin + b.bounds.xmax) / 2), y: Math.round((b.bounds.ymin + b.bounds.ymax) / 2) });
    await waitFocused('winB');
    await c.executeAction({ type: 'key_type_text', text: 'Grüße B/1' });
    await c.executeAction({ type: 'key_press', key: 'enter' } as any);
    assert.ok(await c.focusWindow(a.id));
    await waitFocused('winA');
    await c.executeAction({ type: 'key_type_text', text: 'via focus' });
    await c.executeAction({ type: 'key_press', key: 'Return' } as any);
    const { capture, window } = await c.captureActiveWindow();
    assert.strictEqual(window.title, 'winA');
    assert.deepStrictEqual([capture.width, capture.height], [1280, 800]);
    assert.ok(decodePng(capture.buffer).width === 1280);
    let A = '';
    let B = '';
    for (let i = 0; i < 80 && !(A.includes('via focus') && B.includes('B/1')); i++) {
      await sleep(100);
      A = fs.existsSync(fileA) ? fs.readFileSync(fileA, 'utf8') : '';
      B = fs.existsSync(fileB) ? fs.readFileSync(fileB, 'utf8') : '';
    }
    assert.strictEqual(B, 'Grüße B/1\n');
    assert.strictEqual(A, 'via focus\n');
  });
});

/** Planner double that needs images and records what it was shown. */
class ImagePlanner implements IActionPlanner {
  readonly name = 'image-test-planner';
  readonly needsImage = true;
  seen: PlannerObservation[] = [];
  reset(): void {}
  async decide(o: PlannerObservation): Promise<PlannerDecision> {
    this.seen.push(o);
    return { kind: 'done', summary: 'looked at it' };
  }
}

describe('ExecutionLoop with screenshot redaction (real desktop path, faked commands)', () => {
  const png = fs.readFileSync(FIXTURE);
  const ctx = { taskId: 't-red', goal: 'read the screen', maxIterations: 2, environment: 'desktop' as const };

  async function runtimeWith(redactor: ScreenshotRedactor) {
    const f = fakeWayland(png);
    const osc = new WaylandController(f.exec, { SWAYSOCK: 's', WAYLAND_DISPLAY: 'w' });
    await osc.initialize();
    const planner = new ImagePlanner();
    const audit = new AuditLogger();
    const rt = await createAgentRuntime({ os: osc, planner, audit, screenshotRedactor: redactor, killSwitch: { handleSignals: false, stopFile: null, hotkey: null }, settleMs: 0 });
    return { rt, planner, audit };
  }

  test('masked regions are black in the image the planner gets, and audited', async () => {
    const items = line(['Card:', '4111', '1111', '1111', '1111'], 60);
    const redactor = new ScreenshotRedactor({ ocr: { recognize: async () => ({ items, fullText: '' }), isAvailable: async () => true } });
    const { rt, planner, audit } = await runtimeWith(redactor);
    const res = await rt.loop.executeTask(ctx);
    assert.strictEqual(res.success, true, res.message);
    const img = decodePng(planner.seen[0].screenshot);
    const box = items[1].box;
    const at = (x: number, y: number) => img.data[(y * img.width + x) * 4];
    assert.strictEqual(at(box.xmin + 5, box.ymin + 5), 0);
    assert.notDeepStrictEqual(planner.seen[0].screenshot, png);
    const entry = audit.getLedger().find((e) => e.eventType === 'SCREENSHOT_REDACTED');
    assert.ok(entry, 'SCREENSHOT_REDACTED audited');
  });

  test('redaction on but OCR missing: the task fails before anything is sent', async () => {
    const redactor = new ScreenshotRedactor({ ocr: { recognize: async () => ({ items: [], fullText: '' }), isAvailable: async () => false } });
    const { rt, planner } = await runtimeWith(redactor);
    const res = await rt.loop.executeTask(ctx);
    assert.strictEqual(res.success, false);
    assert.match(res.message, /Tesseract OCR is not installed/);
    assert.strictEqual(planner.seen.length, 0);
  });

  test('an OCR error fails the task, the screenshot is not sent', async () => {
    const redactor = new ScreenshotRedactor({ ocr: { recognize: async () => { throw new Error('ocr crashed'); }, isAvailable: async () => true } });
    const { rt, planner } = await runtimeWith(redactor);
    const res = await rt.loop.executeTask(ctx);
    assert.match(res.message, /Screenshot redaction failed, nothing was sent to the model: ocr crashed/);
    assert.strictEqual(planner.seen.length, 0);
  });
});

describe('Web approval card: launch details', () => {
  test('a program start outside the allow-list shows app and arguments, approve runs it', async (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcca-web-launch-'));
    const prevHome = process.env.MCCA_HOME;
    process.env.MCCA_HOME = home;
    const token = 'tok-launch-test';
    let n = 0;
    const planner: IActionPlanner = {
      name: 'launch-test-planner',
      needsImage: false,
      reset: () => { n = 0; },
      decide: async () => (n++ === 0 ? { kind: 'actions', actions: [{ type: 'launch_app', app: 'firefox', args: ['https://example.org', '--new-window'] }], reasoning: 'open browser' } : { kind: 'done', summary: 'opened' }),
    };
    const server = new WebConsoleServer({
      port: 0,
      token,
      auditFile: path.join(home, 'audit', 'audit.jsonl'),
      historyFile: path.join(home, 'web', 'history.json'),
      approvalTimeoutMs: 5000,
      createRuntime: () => createAgentRuntime({ simulate: true, planner, audit: AuditLogger.persistent(path.join(home, 'audit')), killSwitch: { handleSignals: false, stopFile: null }, settleMs: 0 }),
    });
    const base = `http://127.0.0.1:${await server.listen()}`;
    t.after(async () => {
      await server.close();
      if (prevHome === undefined) delete process.env.MCCA_HOME;
      else process.env.MCCA_HOME = prevHome;
    });
    const api = (p: string, init: RequestInit = {}) => fetch(base + p, { ...init, headers: { 'X-MCCA-Token': token, 'Content-Type': 'application/json' } });
    assert.strictEqual((await api('/api/task', { method: 'POST', body: JSON.stringify({ goal: 'open the browser' }) })).status, 202);
    let pending: any = null;
    for (let i = 0; i < 200 && !pending; i++) {
      pending = (await (await api('/api/approval')).json()).approvals[0] ?? null;
      if (!pending) await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(pending, 'no approval request');
    assert.strictEqual(pending.actionType, 'launch_app');
    assert.deepStrictEqual(pending.launch, { app: 'firefox', args: ['https://example.org', '--new-window'] });
    await api('/api/approval', { method: 'POST', body: JSON.stringify({ requestId: pending.requestId, approve: true }) });
    let task: any = null;
    for (let i = 0; i < 200; i++) {
      task = await (await api('/api/task')).json();
      if (task.taskId && !task.running) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.strictEqual(task.result.success, true, task.result.message);
  });

  test('the page renders Program and Arguments from textContent only', () => {
    const html = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'web', 'index.html'), 'utf8');
    assert.match(html, /id="apprLaunch"/);
    const block = html.slice(html.indexOf('apprLaunch'), html.length);
    assert.ok(!/apprLaunch[^;]*innerHTML/.test(block), 'launch details must not use innerHTML');
  });
});
