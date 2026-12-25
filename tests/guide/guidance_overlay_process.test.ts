import { describe, test } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { liveOverlayHelpers, OverlayUnavailableError, ProcessOverlay } from '../../src/guide/overlay/GuidanceOverlay.ts';
import { layoutFrame } from '../../src/guide/GuidanceGeometry.ts';

/**
 * A stand-in helper process speaking the same JSON-line protocol as the real overlay helpers.
 * It logs every line it receives, so the test can check exactly what crossed the process boundary.
 */
const HELPER = `
const fs = require('fs');
const mode = process.env.FAKE_MODE || 'ok';
const log = process.env.FAKE_LOG;
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
if (mode === 'tkerror') { out({ error: "No module named 'tkinter'" }); process.exit(1); }
if (mode === 'ok' || mode === 'ignorequit') out({ ready: true, clickThrough: 'input-shape' });
if (mode === 'ignorequit') process.on('SIGTERM', () => { fs.appendFileSync(log, 'SIGTERM\\n'); process.exit(0); });
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    fs.appendFileSync(log, line + '\\n');
    const m = JSON.parse(line);
    if (m.cmd === 'show') out({ id: m.id, ok: true, label: { x: m.label.x, y: m.label.y, w: m.label.w, h: 33 } });
    else if (m.cmd === 'quit') { if (mode === 'ignorequit') continue; out({ id: m.id, ok: true }); process.exit(0); }
    else out({ id: m.id, ok: true });
  }
});
process.stdin.on('end', () => { if (mode !== 'ignorequit') process.exit(0); });
setInterval(() => {}, 1000);
`;

function fakeOverlay(mode: string, opts: { startTimeoutMs?: number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcca-ov-'));
  const log = path.join(dir, 'received.jsonl');
  fs.writeFileSync(log, '');
  let pid = 0;
  const overlay = new ProcessOverlay(
    { kind: 'x11', command: process.execPath, args: ['-e', HELPER] },
    {
      startTimeoutMs: opts.startTimeoutMs ?? 5000,
      commandTimeoutMs: 3000,
      spawn: (c, a) => {
        const child = spawn(c, a, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, FAKE_MODE: mode, FAKE_LOG: log } });
        pid = child.pid ?? 0;
        return child;
      },
    }
  );
  return { overlay, log, pid: () => pid, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const waitGone = async (pid: number) => {
  for (let i = 0; i < 50 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  return !alive(pid);
};

describe('Guidance overlay helper process', () => {
  test('frame text crosses the process boundary only as JSON data (no injection possible)', async () => {
    const f = fakeOverlay('ok');
    try {
      await f.overlay.start();
      assert.strictEqual(f.overlay.clickThrough, 'input-shape');
      const evil = `Click "OK"'; $(rm -rf ~) \`whoami\` & del C:\\* | osascript -e 'do shell script "x"' \n</script>ü 漢字`;
      const frame = layoutFrame({ x: 50, y: 60, w: 40, h: 30 }, { x: 0, y: 0, w: 800, h: 600 }, evil, 1);
      const shown = await f.overlay.show(frame);
      assert.deepStrictEqual(shown.label, { x: frame.label.x, y: frame.label.y, w: frame.label.w, h: 33 });
      await f.overlay.hide();
      await f.overlay.close();
      const lines = fs.readFileSync(f.log, 'utf8').trim().split('\n');
      const show = JSON.parse(lines[0]);
      assert.strictEqual(show.cmd, 'show');
      assert.strictEqual(show.text, evil, 'the helper receives the exact text, as data');
      assert.deepStrictEqual(show.box, { x: 50, y: 60, w: 40, h: 30 });
      assert.strictEqual(JSON.parse(lines[1]).cmd, 'hide');
      assert.strictEqual(JSON.parse(lines[2]).cmd, 'quit');
      assert.ok(await waitGone(f.pid()), 'helper ended');
      assert.strictEqual(liveOverlayHelpers(), 0);
    } finally {
      f.overlay.kill();
      f.cleanup();
    }
  });

  test('close() kills a helper that ignores quit, so no orphan is left', async () => {
    const f = fakeOverlay('ignorequit');
    try {
      await f.overlay.start();
      const t0 = Date.now();
      await f.overlay.close();
      assert.ok(Date.now() - t0 < 6000);
      assert.ok(await waitGone(f.pid()), 'helper killed');
      assert.strictEqual(f.overlay.isRunning, false);
      assert.strictEqual(liveOverlayHelpers(), 0);
    } finally {
      f.overlay.kill();
      f.cleanup();
    }
  });

  test('kill() (emergency stop) ends the helper; close() afterwards is harmless', async () => {
    const f = fakeOverlay('ok');
    try {
      await f.overlay.start();
      f.overlay.kill();
      assert.strictEqual(liveOverlayHelpers(), 0);
      assert.ok(await waitGone(f.pid()));
      await f.overlay.close();
      await assert.rejects(f.overlay.show(layoutFrame({ x: 1, y: 1, w: 9, h: 9 }, { x: 0, y: 0, w: 100, h: 100 }, 'x', 1)), /not running/);
    } finally {
      f.cleanup();
    }
  });

  test('a helper that cannot start reports why, with install instructions, and is not left running', async () => {
    const f = fakeOverlay('tkerror');
    try {
      await assert.rejects(f.overlay.start(), (e: Error) => e instanceof OverlayUnavailableError && /tkinter/.test(e.message) && /python3-tk/.test(e.message));
      assert.ok(await waitGone(f.pid()));
      assert.strictEqual(liveOverlayHelpers(), 0);
    } finally {
      f.cleanup();
    }
  });

  test('a helper that never answers times out instead of hanging guidance', async () => {
    const f = fakeOverlay('silent', { startTimeoutMs: 400 });
    try {
      await assert.rejects(f.overlay.start(), /did not answer "start"/);
      assert.ok(await waitGone(f.pid()));
      assert.strictEqual(liveOverlayHelpers(), 0);
    } finally {
      f.cleanup();
    }
  });

  test('a missing helper program is reported, not ignored', async () => {
    const overlay = new ProcessOverlay({ kind: 'x11', command: 'mcca-no-such-overlay-binary', args: [] }, { startTimeoutMs: 3000 });
    await assert.rejects(overlay.start(), /not found/);
    overlay.kill();
    assert.strictEqual(liveOverlayHelpers(), 0);
  });
});
