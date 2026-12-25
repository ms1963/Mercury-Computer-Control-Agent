/**
 * LIVE on-screen guidance overlay, no model and no cost.
 *
 * Linux/X11: on a private Xvfb with a real xcalc, the real python3/tkinter helper draws the ring around the
 * "9" button and puts the label on top of the "5" button. A separate process (xdotool) then clicks 9, *, 5
 * (THROUGH the label) and =, and xcalc must show 45: the overlay is visible in a real capture, clicks pass
 * through it, and close() leaves no window and no process behind. CI's linux-e2e job sets MCCA_REQUIRE_LIVE_X11=1.
 *
 * macOS/Windows (MCCA_LIVE_DESKTOP=1, CI desktop-live jobs): the real osascript/PowerShell helper draws a frame,
 * a real screen capture must contain the ring colour, and after close() it must be gone with the helper ended.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import { createGuidanceOverlay, liveOverlayHelpers } from '../../src/guide/overlay/GuidanceOverlay.ts';
import { layoutFrame, type Rect } from '../../src/guide/GuidanceGeometry.ts';
import { decodePng, type RgbaImage } from '../../src/perception/image/PngCodec.ts';
import { createOSController } from '../../src/os/OSControllerFactory.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const has = (tool: string) => spawnSync('sh', ['-c', `command -v ${tool}`], { stdio: 'ignore' }).status === 0;
const sh = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 15000 });
  return r.status === 0 ? r.stdout.trim() : '';
};

function x11SkipReason(): string | undefined {
  if (process.platform !== 'linux') return `not Linux (${process.platform})`;
  if (!process.env.DISPLAY) return 'DISPLAY is not set';
  const missing = ['xdotool', 'xcalc', 'xclip', 'Xvfb', 'python3'].filter((t) => !has(t));
  if (missing.length) return `missing tools: ${missing.join(', ')}`;
  if (spawnSync('python3', ['-c', 'import tkinter'], { stdio: 'ignore' }).status !== 0) return 'python3 tkinter missing (apt install python3-tk)';
  return undefined;
}

const x11Reason = x11SkipReason();
if (x11Reason && process.env.MCCA_REQUIRE_LIVE_X11 === '1') {
  test('live guidance overlay prerequisites are present (MCCA_REQUIRE_LIVE_X11=1)', () => assert.fail(`cannot run: ${x11Reason}`));
}

/** Pixel (r,g,b) of an RGBA/RGB image. */
function px(img: RgbaImage, x: number, y: number): [number, number, number] {
  const ch = img.data.length / (img.width * img.height);
  const i = (y * img.width + x) * ch;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}
const isRing = ([r, g, b]: number[]) => r > 200 && g < 70 && b > 100 && b < 190; // #ff0090
const isLabel = ([r, g, b]: number[]) => r < 60 && g < 60 && b < 70 && b >= r; // #1e1e2e
function countRing(img: RgbaImage): number {
  let n = 0;
  for (let y = 0; y < img.height; y += 2) for (let x = 0; x < img.width; x += 2) if (isRing(px(img, x, y))) n++;
  return n;
}

async function privateXvfb(): Promise<ChildProcess | undefined> {
  for (let n = 160; n < 180; n++) {
    if (fs.existsSync(`/tmp/.X11-unix/X${n}`) || fs.existsSync(`/tmp/.X${n}-lock`)) continue;
    const server = spawn('Xvfb', [`:${n}`, '-screen', '0', '1024x768x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
    for (let i = 0; i < 50; i++) {
      await sleep(100);
      if (fs.existsSync(`/tmp/.X11-unix/X${n}`)) {
        process.env.DISPLAY = `:${n}`;
        await sleep(300);
        return server;
      }
    }
    server.kill();
  }
  return undefined;
}

test('LIVE X11 GUIDE: overlay drawn on the xcalc "9" button, clicks pass through, nothing left behind', { skip: x11Reason, timeout: 90000 }, async (t) => {
  const xvfb = await privateXvfb();
  assert.ok(xvfb, 'could not start a private Xvfb');
  t.after(() => xvfb.kill());
  const xcalc = spawn('xcalc', ['-geometry', '+40+40'], { stdio: 'ignore' });
  t.after(() => xcalc.kill());
  let win = '';
  for (let i = 0; i < 50 && !win; i++) {
    await sleep(200);
    win = sh('xdotool', ['search', '--onlyvisible', '--class', 'xcalc']).split('\n')[0] || '';
  }
  assert.ok(win, 'xcalc window did not appear');
  // Button sizes depend on the installed fonts, so read the real widget windows: xcalc's form has
  // the display plus 55 buttons (11 rows x 5 columns) as children; xwininfo gives absolute positions.
  let widgets: { depth: number; r: Rect }[] = [];
  for (let i = 0; i < 20; i++) {
    widgets = sh('xwininfo', ['-tree', '-id', win]).split('\n').flatMap((l) => {
      const m = /^(\s*)0x[0-9a-f]+ .*?\s(\d+)x(\d+)[+-]-?\d+[+-]-?\d+\s+\+(-?\d+)\+(-?\d+)\s*$/.exec(l);
      return m ? [{ depth: m[1].length, r: { x: Number(m[4]), y: Number(m[5]), w: Number(m[2]), h: Number(m[3]) } }] : [];
    });
    if (widgets.length > 55) break;
    await sleep(200);
  }
  const depths = new Map<number, Rect[]>();
  for (const wgt of widgets) depths.set(wgt.depth, [...(depths.get(wgt.depth) ?? []), wgt.r]);
  const form = [...depths.values()].find((rs) => rs.length === 56);
  assert.ok(form, `unexpected xcalc widget tree (${widgets.length} windows)`);
  form.sort((a, b) => a.y - b.y || a.x - b.x);
  const display = form[0];
  const rows: Rect[][] = [];
  for (const r of form.slice(1)) {
    const row = rows.find((rw) => Math.abs(rw[0].y - r.y) < 4);
    if (row) row.push(r);
    else rows.push([r]);
  }
  assert.ok(rows.length === 11 && rows.every((rw) => rw.length === 5), `unexpected xcalc button grid: ${rows.map((rw) => rw.length).join(',')}`);
  const button = (col: number, row: number): Rect => rows[row][col];
  const centre = (r: Rect) => [String(r.x + r.w / 2), String(r.y + r.h / 2)];
  const nine = button(3, 7), times = button(4, 7), five = button(2, 8), equals = button(4, 10), clear = button(4, 0);
  // Move, let xcalc see the pointer enter the button, then press (like a person; a slow runner needs the pause).
  const click = async (r: Rect) => {
    sh('xdotool', ['mousemove', ...centre(r)]);
    await sleep(150);
    sh('xdotool', ['click', '1']);
    await sleep(300);
  };
  const readXcalc = async () => {
    sh('xdotool', ['mousemove', String(display.x + Math.round(display.w / 2)), String(display.y + Math.round(display.h / 3))]);
    await sleep(150);
    sh('xdotool', ['click', '1']);
    await sleep(400);
    return sh('xclip', ['-o', '-selection', 'primary']);
  };
  await click(clear);
  await click(button(3, 9)); // "3", without any overlay: proves the button grid matches this xcalc
  const plain = await readXcalc();
  assert.strictEqual(plain, '3', `xcalc button grid does not match (clicking "3" showed ${JSON.stringify(plain)}; "3" at ${JSON.stringify(button(3, 9))})`);
  await click(clear);

  const controller = await createOSController({ simulate: false });
  const before = decodePng((await controller.captureScreen()).buffer);
  assert.strictEqual(countRing(before), 0, 'ring colour on screen before the overlay was shown');
  const rootChildren = () => sh('xwininfo', ['-root', '-children']).split('\n').filter((l) => /^\s+0x/.test(l)).length;
  const childrenBefore = rootChildren();

  const overlay = createGuidanceOverlay();
  t.after(() => overlay.kill());
  await overlay.start();
  // Label deliberately placed ON TOP of the "4 5 6" row so the 5 click must pass through it.
  const frame = { ...layoutFrame(nine, { x: 0, y: 0, w: 1024, h: 768 }, 'Click 9; "quotes", $(rm -rf ~) and `ticks` are just text', 1), label: { x: five.x - 30, y: five.y + 8, w: 200 } };
  const shown = await overlay.show(frame);
  await sleep(400);
  const during = decodePng((await controller.captureScreen()).buffer);
  fs.mkdirSync('/tmp/mcca-guide-live', { recursive: true });
  fs.writeFileSync('/tmp/mcca-guide-live/overlay.png', (await controller.captureScreen()).buffer);
  console.log(`[live-guide] display ${process.env.DISPLAY} clickThrough=${shown.clickThrough} label=${JSON.stringify(shown.label)} ring=${countRing(during)}`);

  // Ring visible on all four sides of the 9 button, the button itself not covered, label drawn over the 5 row.
  const o = 3 + 3; // gap + half thickness
  for (const [x, y] of [[nine.x + 20, nine.y - o], [nine.x + 20, nine.y + nine.h + o - 1], [nine.x - o, nine.y + 13], [nine.x + nine.w + o - 1, nine.y + 13]]) {
    assert.ok(isRing(px(during, x, y)), `no ring at ${x},${y}: ${px(during, x, y)}`);
  }
  assert.ok(!isRing(px(during, nine.x + 20, nine.y + 13)), 'the overlay covers the button itself');
  const lp = px(during, shown.label.x + 5, shown.label.y + Math.round(shown.label.h / 2));
  assert.ok(isLabel(lp) || isRing(lp), `label not drawn at ${JSON.stringify(shown.label)}: ${lp}`);
  assert.ok(shown.label.y <= five.y + five.h / 2 && shown.label.y + shown.label.h > five.y + five.h / 2 && shown.label.x < five.x + five.w / 2 && shown.label.x + shown.label.w > five.x + five.w / 2, 'label does not cover the centre of the 5 button');
  assert.strictEqual(shown.clickThrough, 'input-shape');

  // The "human" (a separate xdotool process) operates xcalc through the overlay.
  await click(nine); // inside the ring
  const afterNine = await readXcalc();
  assert.strictEqual(afterNine, '9', `the click inside the ring did not reach xcalc (${JSON.stringify(afterNine)})`);
  await click(times);
  await click(five); // under the label
  await click(equals);
  const result = await readXcalc();
  assert.strictEqual(result, '45', 'the click under the label did not reach xcalc through the overlay');

  await overlay.close();
  await sleep(300);
  assert.strictEqual(overlay.isRunning, false);
  assert.strictEqual(liveOverlayHelpers(), 0, 'overlay helper process still running');
  const after = decodePng((await controller.captureScreen()).buffer);
  assert.strictEqual(countRing(after), 0, 'overlay still visible after close()');
  assert.strictEqual(rootChildren(), childrenBefore, 'overlay windows left behind');
});

test('LIVE DESKTOP GUIDE: real overlay helper is drawn and removed (macOS/Windows)', { timeout: 120000 }, async (t) => {
  if (process.env.MCCA_LIVE_DESKTOP !== '1') return t.skip('set MCCA_LIVE_DESKTOP=1');
  if (process.platform !== 'win32' && process.platform !== 'darwin') return t.skip('Windows/macOS only (Linux has the X11 test above)');
  const c = await createOSController({ simulate: false });
  const first = await c.captureScreen();
  // Capture size = overlay coordinate space on non-Retina screens (CI runners); only presence is asserted here.
  const screen = { width: first.width, height: first.height };
  const before = countRing(decodePng(first.buffer));
  const overlay = createGuidanceOverlay();
  t.after(() => overlay.kill());
  await overlay.start();
  const box: Rect = { x: Math.round(screen.width / 2) - 60, y: Math.round(screen.height / 2) - 30, w: 120, h: 60 };
  const shown = await overlay.show(layoutFrame(box, { x: 0, y: 0, w: screen.width, h: screen.height }, 'Click here; "quotes" $(x) `y` & %PATH% stay text', 1));
  await sleep(1200);
  const during = countRing(decodePng((await c.captureScreen()).buffer));
  console.log(`[live-guide] ${process.platform} screen=${screen.width}x${screen.height} clickThrough=${shown.clickThrough} label=${JSON.stringify(shown.label)} ring before=${before} during=${during}`);
  assert.ok(during > before + 50, `ring not visible in a real capture (before ${before}, during ${during})`);
  await overlay.close();
  await sleep(800);
  assert.strictEqual(liveOverlayHelpers(), 0, 'overlay helper process still running');
  const after = countRing(decodePng((await c.captureScreen()).buffer));
  assert.ok(after <= before + 10, `overlay still visible after close() (before ${before}, after ${after})`);
});
