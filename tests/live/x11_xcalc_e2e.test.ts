/**
 * Live end-to-end test on a real X11 display: the real LinuxController drives a real xcalc,
 * computes 9*8, and the result is read back from the application itself (xcalc exports its
 * display value as the X PRIMARY selection when the display is clicked) and, as a second
 * reading, by OCR of a real screen capture when tesseract can read it.
 *
 * Skipped with a reason when DISPLAY or a required tool is missing. CI's `linux-e2e` job sets
 * MCCA_REQUIRE_LIVE_X11=1, which turns a skip into a failure so the job cannot pass vacuously.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { LinuxController } from '../../src/os/LinuxController.ts';

const REQUIRED_TOOLS = ['xdotool', 'xcalc', 'xclip', 'import'];

function has(tool: string): boolean {
  return spawnSync('sh', ['-c', `command -v ${tool}`], { stdio: 'ignore' }).status === 0;
}

function skipReason(): string | undefined {
  if (process.platform !== 'linux') return `not Linux (${process.platform})`;
  if (!process.env.DISPLAY) return 'DISPLAY is not set (start Xvfb, e.g. "Xvfb :99 &" and export DISPLAY=:99)';
  const missing = REQUIRED_TOOLS.filter((t) => !has(t));
  if (missing.length) return `missing tools: ${missing.join(', ')}`;
  return undefined;
}

const reason = skipReason();
if (reason && process.env.MCCA_REQUIRE_LIVE_X11 === '1') {
  test('live X11 prerequisites are present (MCCA_REQUIRE_LIVE_X11=1)', () => {
    assert.fail(`live X11 test cannot run: ${reason}`);
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function sh(cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 15000 });
  return r.status === 0 ? r.stdout.trim() : '';
}

/**
 * Other test files run in parallel and may use the shared display, so when Xvfb is installed the
 * test runs on its own private server (this file runs in its own process, so changing DISPLAY here
 * affects only this test).
 */
async function privateDisplay(): Promise<ChildProcess | undefined> {
  if (!has('Xvfb')) return undefined;
  for (let n = 140; n < 160; n++) {
    if (fs.existsSync(`/tmp/.X11-unix/X${n}`) || fs.existsSync(`/tmp/.X${n}-lock`)) continue;
    const server = spawn('Xvfb', [`:${n}`, '-screen', '0', '1024x768x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
    for (let i = 0; i < 50; i++) {
      await sleep(100);
      if (spawnSync('xdpyinfo', ['-display', `:${n}`], { stdio: 'ignore' }).status === 0 || fs.existsSync(`/tmp/.X11-unix/X${n}`)) {
        process.env.DISPLAY = `:${n}`;
        await sleep(200);
        return server;
      }
    }
    server.kill();
  }
  return undefined;
}

test('live X11: LinuxController computes 9*8 = 72 in a real xcalc', { skip: reason, timeout: 60000 }, async (t) => {
  const xvfb = await privateDisplay();
  t.after(() => xvfb?.kill());
  console.log(`[live-x11] display ${process.env.DISPLAY}${xvfb ? ' (private Xvfb)' : ' (shared)'}`);
  const controller = new LinuxController();
  await controller.initialize();
  const before = new Set(sh('xdotool', ['search', '--class', 'xcalc']).split('\n').filter(Boolean));

  assert.strictEqual(await controller.launchApplication('xcalc', ['-geometry', '+40+40']), true, 'xcalc did not start');
  let win = '';
  for (let i = 0; i < 50 && !win; i++) {
    await sleep(200);
    win = sh('xdotool', ['search', '--onlyvisible', '--class', 'xcalc']).split('\n').find((w) => w && !before.has(w)) || '';
  }
  assert.ok(win, 'xcalc window did not appear');

  try {
    const geo = Object.fromEntries(
      sh('xdotool', ['getwindowgeometry', '--shell', win]).split('\n').map((l) => l.split('=') as [string, string]),
    );
    const x = Number(geo.X);
    const y = Number(geo.Y);
    const w = Number(geo.WIDTH);
    assert.ok(w > 0, 'could not read xcalc geometry');

    // Keyboard focus follows the pointer on a bare X server; activate as well when a WM is present.
    await controller.executeAction({ type: 'mouse_move', x: x + Math.round(w / 2), y: y + 200 });
    await controller.focusWindow(win);
    await sleep(300);
    await controller.executeAction({ type: 'key_type_text', text: '9*8=', delayMs: 60 });
    await sleep(500);

    // Reading 1: the application's own value via the PRIMARY selection (click on the display).
    await controller.executeAction({ type: 'mouse_click', button: 'left', count: 1, x: x + Math.round(w / 2), y: y + 20 });
    await sleep(400);
    const selected = sh('xclip', ['-o', '-selection', 'primary']);

    // Reading 2: OCR of a real capture of the display strip (informational: xcalc's font is thin).
    let ocr = '';
    if (has('tesseract')) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcca-e2e-'));
      const shot = path.join(dir, 'display.png');
      sh('import', ['-window', win, '-crop', `${Math.max(10, w - 40)}x26+20+8`, '+repage', '-resize', '500%', '-colorspace', 'Gray', '-threshold', '50%', shot]);
      ocr = sh('tesseract', [shot, '-', '--psm', '7']);
      fs.rmSync(dir, { recursive: true, force: true });
    }
    console.log(`[live-x11] selection=${JSON.stringify(selected)} ocr=${JSON.stringify(ocr)}`);

    assert.strictEqual(selected, '72', `xcalc shows ${JSON.stringify(selected)} instead of 72 (ocr: ${JSON.stringify(ocr)})`);
  } finally {
    sh('xdotool', ['windowkill', win]);
  }
});
