import { describe, test } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng } from '../../src/perception/image/PngCodec.ts';
import { prepareScreenshotForModel } from '../../src/perception/image/ScreenshotScaler.ts';
import { DisplayManager } from '../../src/os/display/DisplayManager.ts';
import { GuidanceInputForbiddenError, ReadOnlyOSController } from '../../src/guide/ReadOnlyOSController.ts';
import { layoutFrame, monitorBoundsFor, RING_GAP, RING_THICKNESS, ringRects, targetToScreen } from '../../src/guide/GuidanceGeometry.ts';
import { ScreenChangeDetector } from '../../src/guide/ScreenChangeDetector.ts';
import { GuidancePlanner } from '../../src/guide/GuidancePlanner.ts';
import { checkOverlayPrerequisites, overlayCommand, OverlayUnavailableError, WAYLAND_OVERLAY_MESSAGE } from '../../src/guide/overlay/GuidanceOverlay.ts';
import { MACOS_OVERLAY_JXA, WINDOWS_OVERLAY_PS, X11_OVERLAY_PY } from '../../src/guide/overlay/OverlayScripts.ts';
import { GuidanceLoop } from '../../src/guide/GuidanceLoop.ts';
import { parseGuideCommand } from '../../src/cli/commands/guide.ts';
import { checkGuidanceOverlay } from '../../src/cli/commands/doctor.ts';
import { RecordingDesktop } from './helpers.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('Guidance: no input, ever (controller boundary)', () => {
  test('ReadOnlyOSController refuses every input/launch/close/focus call before it reaches the desktop', async () => {
    const desk = new RecordingDesktop();
    const ro = new ReadOnlyOSController(desk);
    await assert.rejects(ro.executeAction({ type: 'mouse_click', button: 'left', count: 1, x: 1, y: 1 }), GuidanceInputForbiddenError);
    await assert.rejects(ro.executeAction({ type: 'key_type_text', text: 'x' }), GuidanceInputForbiddenError);
    await assert.rejects(ro.launchApplication('xcalc'), GuidanceInputForbiddenError);
    await assert.rejects(ro.closeApplication('xcalc'), GuidanceInputForbiddenError);
    await assert.rejects(ro.focusWindow('w1'), GuidanceInputForbiddenError);
    assert.deepStrictEqual(desk.inputCalls, []);
    // Looking is allowed.
    const shot = await ro.captureScreen();
    assert.strictEqual(shot.width, desk.width);
    assert.strictEqual(ro.getPlatform(), 'linux');
  });

  test('wrapping twice does not create a path around the boundary', async () => {
    const desk = new RecordingDesktop();
    const ro = new ReadOnlyOSController(new ReadOnlyOSController(desk));
    await assert.rejects(ro.executeAction({ type: 'key_press', key: 'enter' }), GuidanceInputForbiddenError);
    assert.deepStrictEqual(desk.inputCalls, []);
  });

  test('GuidanceLoop only ever holds the read-only controller', () => {
    const loop = new GuidanceLoop(new RecordingDesktop(), {} as any, {} as any, {} as any, {});
    assert.ok(loop.getController() instanceof ReadOnlyOSController);
  });

  test('architecture: nothing in src/guide calls input methods except the boundary itself', () => {
    const dir = path.join(ROOT, 'src', 'guide');
    const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.ts'));
    assert.ok(files.length >= 6);
    for (const e of files) {
      const file = path.join(e.parentPath ?? (e as any).path, e.name);
      if (file.endsWith('ReadOnlyOSController.ts')) continue;
      const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
      for (const m of ['.executeAction(', '.launchApplication(', '.closeApplication(', '.focusWindow(']) {
        assert.ok(!code.includes(m), `${path.relative(ROOT, file)} calls ${m}`);
      }
    }
  });
});

describe('Guidance: coordinates (HiDPI, downscaling, multiple monitors)', () => {
  test('model coordinates are scaled with the same factors as agent clicks', () => {
    // 2732x1536 Retina PNG of a 1366x768-point screen, sent to the model at 1366 px: scale 1.
    const big = { buffer: encodePng({ width: 2732, height: 1536, data: Buffer.alloc(2732 * 1536 * 4) }), width: 1366, height: 768, timestamp: 0, perceptualHash: '' };
    const prepared = prepareScreenshotForModel(big, 1366);
    assert.strictEqual(prepared.width, 1366);
    assert.deepStrictEqual(targetToScreen({ x: 100, y: 50, w: 40, h: 30 }, prepared, big), { x: 100, y: 50, w: 40, h: 30 });
    // A 2560x1440 physical screen downscaled to 1366 px: model coordinates are multiplied back.
    const s = 2560 / 1366;
    const box = targetToScreen({ x: 683, y: 384, w: 20, h: 10 }, { scaleX: s, scaleY: 1440 / 768 }, { width: 2560, height: 1440 });
    assert.deepStrictEqual(box, { x: 1280, y: 720, w: 37, h: 19 });
  });

  test('targets are clamped to the screen and never smaller than 8 px', () => {
    const b = targetToScreen({ x: 1300, y: 760, w: 200, h: 2 }, { scaleX: 1, scaleY: 1 }, { width: 1366, height: 768 });
    assert.ok(b.x + b.w <= 1366 && b.y + b.h <= 768);
    assert.ok(b.h >= 8 || b.y + b.h === 768);
    const neg = targetToScreen({ x: -50, y: -5, w: 10, h: 10 }, { scaleX: 1, scaleY: 1 }, { width: 800, height: 600 });
    assert.strictEqual(neg.x, 0);
    assert.strictEqual(neg.y, 0);
  });

  test('the label stays on the monitor that holds the target (DisplayManager layout)', () => {
    const displays = new DisplayManager([
      { id: 'a', name: 'left', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, isPrimary: true, orientation: 'landscape' },
      { id: 'b', name: 'right', bounds: { x: 1920, y: 0, width: 1280, height: 1024 }, workArea: { x: 1920, y: 0, width: 1280, height: 1024 }, scaleFactor: 1, isPrimary: false, orientation: 'landscape' },
    ]);
    const screen = { width: 3200, height: 1080 };
    const box = { x: 1930, y: 990, w: 60, h: 25 }; // bottom-left corner of the right monitor
    const bounds = monitorBoundsFor(box, screen, displays);
    assert.deepStrictEqual(bounds, { x: 1920, y: 0, w: 1280, h: 1024 });
    const f = layoutFrame(box, bounds, 'Click OK to confirm the settings.', 3);
    assert.ok(f.label.x >= 1920, 'label must not spill onto the left monitor');
    assert.ok(f.label.y + 20 <= 1024);
    assert.ok(f.label.y < box.y, 'no room below: label goes above');
    assert.strictEqual(f.step, 3);
    // Without a layout the whole capture is one monitor.
    assert.deepStrictEqual(monitorBoundsFor(box, screen, null), { x: 0, y: 0, w: 3200, h: 1080 });
  });

  test('the ring lies completely outside the target, so the control stays clickable', () => {
    const box = { x: 100, y: 100, w: 50, h: 30 };
    const o = RING_GAP + RING_THICKNESS;
    for (const r of ringRects(box)) {
      const overlaps = r.x < box.x + box.w && r.x + r.w > box.x && r.y < box.y + box.h && r.y + r.h > box.y;
      assert.ok(!overlaps, `ring strip ${JSON.stringify(r)} covers the target`);
      assert.ok(r.x >= box.x - o && r.y >= box.y - o && r.x + r.w <= box.x + box.w + o && r.y + r.h <= box.y + box.h + o);
    }
  });
});

describe('Guidance: screen change detection', () => {
  const img = (w: number, h: number, paint?: (d: Buffer) => void) => {
    const data = Buffer.alloc(w * h * 4, 200);
    paint?.(data);
    return { width: w, height: h, data };
  };
  const det = new ScreenChangeDetector();

  test('identical screens and sub-threshold noise are no change; a digit-sized change is', () => {
    assert.strictEqual(det.compareImages(img(100, 50), img(100, 50)).changed, false);
    const noise = img(100, 50, (d) => { for (let i = 0; i < 30 * 4; i += 4) d[i] = 220; }); // +20 < threshold 40
    assert.strictEqual(det.compareImages(img(100, 50), noise).changed, false);
    const digit = img(100, 50, (d) => { for (let y = 10; y < 18; y++) for (let x = 10; x < 15; x++) d[(y * 100 + x) * 4] = 0; });
    const r = det.compareImages(img(100, 50), digit);
    assert.strictEqual(r.changed, true);
    assert.strictEqual(r.changedPixels, 40);
  });

  test('changes under the overlay mask are ignored (the overlay never counts as user progress)', () => {
    const b = img(100, 50, (d) => { for (let y = 0; y < 10; y++) for (let x = 0; x < 30; x++) d[(y * 100 + x) * 4 + 1] = 0; });
    assert.strictEqual(det.compareImages(img(100, 50), b, [{ x: 0, y: 0, w: 30, h: 10 }]).changed, false);
    assert.strictEqual(det.compareImages(img(100, 50), b).changed, true);
  });

  test('Retina: mask rectangles in points are mapped onto the 2x pixel image', () => {
    const b = img(200, 100, (d) => { for (let y = 20; y < 40; y++) for (let x = 20; x < 60; x++) d[(y * 200 + x) * 4 + 2] = 0; });
    // Mask (10,10)-(30,20) in points covers (20,20)-(60,40) in pixels.
    assert.strictEqual(det.compareImages(img(200, 100), b, [{ x: 10, y: 10, w: 20, h: 10 }], 100).changed, false);
    assert.strictEqual(det.compareImages(img(200, 100), b, [{ x: 10, y: 10, w: 20, h: 10 }], 200).changed, true);
  });

  test('a different screen size (monitor change) counts as change', () => {
    assert.strictEqual(det.compareImages(img(100, 50), img(120, 50)).changed, true);
  });
});

describe('Guidance: model reply parsing', () => {
  test('a step with a box', () => {
    const d = GuidancePlanner.parseReply('```json\n{"status":"continue","instruction":"Klicken Sie auf 9.","target":{"x":10,"y":20,"w":30,"h":25,"label":"9"},"gesture":"click"}\n```', 300, 200);
    assert.deepStrictEqual(d, { kind: 'step', instruction: 'Klicken Sie auf 9.', target: { x: 10, y: 20, w: 30, h: 25, label: '9' }, gesture: 'click', text: undefined, reasoning: undefined });
  });
  test('a point becomes a small box centred on it; unknown gestures become click', () => {
    const d = GuidancePlanner.parseReply('{"instruction":"Press equals","target":{"x":100,"y":100},"gesture":"teleport"}', 300, 200);
    assert.strictEqual(d.kind, 'step');
    if (d.kind === 'step') {
      assert.deepStrictEqual(d.target, { x: 80, y: 85, w: 40, h: 30, label: undefined });
      assert.strictEqual(d.gesture, 'click');
    }
  });
  test('done / fail / invalid replies', () => {
    assert.deepStrictEqual(GuidancePlanner.parseReply('{"status":"done","summary":"72 is shown."}', 10, 10), { kind: 'done', summary: '72 is shown.' });
    assert.strictEqual(GuidancePlanner.parseReply('{"status":"fail","summary":"No calculator."}', 10, 10).kind, 'fail');
    assert.throws(() => GuidancePlanner.parseReply('{"instruction":"Click","target":{"x":500,"y":5,"w":5,"h":5}}', 300, 200), /outside/);
    assert.throws(() => GuidancePlanner.parseReply('{"instruction":"","target":{"x":5,"y":5}}', 300, 200), /no instruction/);
    assert.throws(() => GuidancePlanner.parseReply('{"instruction":"Click"}', 300, 200), /no target/);
  });
  test('the history tells the model what the user did, so it re-plans from the current screen', () => {
    const t = GuidancePlanner.userText({
      goal: 'g', step: 3, maxSteps: 10, screenshot: Buffer.alloc(0), mimeType: 'image/png', width: 10, height: 10,
      window: { id: '1', title: 'Calc', ownerProcess: 'xcalc', bounds: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 }, isFocused: true },
      history: [{ step: 1, instruction: 'Click 9', target: '9', outcome: 'screen_changed' }, { step: 2, instruction: 'Click *', outcome: 'manual_next' }],
    });
    assert.match(t, /1\. "Click 9" \[9\] -> the screen changed afterwards/);
    assert.match(t, /2\. "Click \*" -> the user asked for the next step/);
  });
});

describe('Guidance: overlay helper selection and safety of the overlay text', () => {
  test('Wayland and missing DISPLAY fail with a clear message, never silently', () => {
    assert.throws(() => overlayCommand('linux', { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' }), (e: Error) => e instanceof OverlayUnavailableError && e.message === WAYLAND_OVERLAY_MESSAGE);
    assert.throws(() => overlayCommand('linux', {}), /DISPLAY is not set/);
    assert.throws(() => overlayCommand('aix', {}), /not supported/);
  });

  test('the helper command line is a fixed script: no frame text ever appears in it', () => {
    const x = overlayCommand('linux', { DISPLAY: ':5' });
    assert.deepStrictEqual(x.args, ['-u', '-c', X11_OVERLAY_PY]);
    assert.strictEqual(overlayCommand('darwin', {}).args.at(-1), MACOS_OVERLAY_JXA);
    const w = overlayCommand('win32', {});
    assert.strictEqual(Buffer.from(w.args.at(-1)!, 'base64').toString('utf16le'), WINDOWS_OVERLAY_PS);
    // Every helper reads frames as JSON from stdin.
    assert.match(X11_OVERLAY_PY, /json\.loads/);
    assert.match(MACOS_OVERLAY_JXA, /JSON\.parse/);
    assert.match(WINDOWS_OVERLAY_PS, /ConvertFrom-Json/);
  });

  test('the overlay windows are click-through and never take focus (per platform)', () => {
    assert.match(X11_OVERLAY_PY, /XShapeCombineRectangles/);
    assert.match(X11_OVERLAY_PY, /overrideredirect/);
    assert.match(MACOS_OVERLAY_JXA, /setIgnoresMouseEvents\(true\)/);
    assert.match(MACOS_OVERLAY_JXA, /orderFrontRegardless/);
    assert.match(WINDOWS_OVERLAY_PS, /ShowWithoutActivation/);
    assert.match(WINDOWS_OVERLAY_PS, /0x20/); // WS_EX_TRANSPARENT
    assert.match(WINDOWS_OVERLAY_PS, /0x8000000/); // WS_EX_NOACTIVATE
  });

  test('missing tkinter is reported with install instructions (doctor and session start)', async () => {
    const executor = async (cmd: string, args: string[]) => {
      if (cmd === 'which' || cmd === 'command' || cmd === 'where') return { stdout: '/usr/bin/python3', stderr: '', exitCode: 0 };
      if (cmd === 'python3' && args[0] === '-c') return { stdout: '', stderr: "ModuleNotFoundError: No module named 'tkinter'", exitCode: 1 };
      return { stdout: '/usr/bin/python3', stderr: '', exitCode: 0 };
    };
    const r = await checkOverlayPrerequisites('linux', { DISPLAY: ':9' }, executor as any);
    assert.strictEqual(r.ok, false);
    assert.match(r.detail, /tkinter is missing/);
    assert.match(r.detail, /apt install python3-tk/);
    const wl = await checkGuidanceOverlay('linux', { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' });
    assert.strictEqual(wl.status, 'warn');
    assert.match(wl.detail, /not available on Wayland/);
  });
});

describe('Guidance: CLI controls', () => {
  test('next / repeat / quit', () => {
    assert.strictEqual(parseGuideCommand('n'), 'next');
    assert.strictEqual(parseGuideCommand(' NEXT '), 'next');
    assert.strictEqual(parseGuideCommand('r'), 'repeat');
    assert.strictEqual(parseGuideCommand('q'), 'quit');
    assert.strictEqual(parseGuideCommand('exit'), 'quit');
    assert.strictEqual(parseGuideCommand(''), null);
    assert.strictEqual(parseGuideCommand('hello'), null);
  });
});

describe('GuidancePlanner output budget', () => {
  const png = () => encodePng({ width: 8, height: 8, data: Buffer.alloc(8 * 8 * 4, 200) } as any);
  const obs = () => ({ goal: 'g', step: 1, maxSteps: 3, screenshot: png(), mimeType: 'image/png', width: 8, height: 8, window: { id: '1', title: 't', bounds: { x: 0, y: 0, width: 8, height: 8 } } as any, history: [] });
  async function withServer(reply: any, fn: (url: string, sent: () => any) => Promise<void>) {
    const http = await import('node:http');
    let sent: any = null;
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        sent = JSON.parse(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(reply));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    try {
      await fn(`http://127.0.0.1:${(server.address() as any).port}/v1/chat/completions`, () => sent);
    } finally {
      server.close();
    }
  }

  test('sends the default budget (4096) and explains an empty reply cut off at the limit', async () => {
    await withServer({ choices: [{ message: { content: '' }, finish_reason: 'length' }], usage: { prompt_tokens: 1000, completion_tokens: 4096 } }, async (url, sent) => {
      const planner = new GuidancePlanner({ provider: 'custom', baseUrl: url, model: 'm' });
      await assert.rejects(planner.decide(obs()), /no text: it used all 4096 output tokens \(limit 4096, probably on internal reasoning\)\. Raise MCCA_MAX_OUTPUT_TOKENS/);
      assert.strictEqual(sent().max_tokens, 4096);
    });
  });

  test('uses a configured budget and explains a truncated JSON reply', async () => {
    await withServer({ choices: [{ message: { content: '{"status":"continue","instruction":"Click' }, finish_reason: 'length' }], usage: { completion_tokens: 300 } }, async (url, sent) => {
      const planner = new GuidancePlanner({ provider: 'custom', baseUrl: url, model: 'm', maxOutputTokens: 300 });
      await assert.rejects(planner.decide(obs()), /reply was cut off: it used all 300 output tokens \(limit 300\)/);
      assert.strictEqual(sent().max_tokens, 300);
    });
  });

  test('an empty reply that was not cut off keeps the plain message', async () => {
    await withServer({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] }, async (url) => {
      await assert.rejects(new GuidancePlanner({ provider: 'custom', baseUrl: url, model: 'm' }).decide(obs()), /^PlannerError: Model returned an empty reply\.$|Model returned an empty reply\./);
    });
  });
});
