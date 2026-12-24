import { test } from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createOSController } from '../../src/os/OSControllerFactory.ts';
import { decodePng } from '../../src/perception/image/PngCodec.ts';
import type { IOSController } from '../../src/os/IOSController.ts';

/**
 * LIVE desktop smoke test for Windows and macOS (CI jobs windows-live / macos-live).
 * Real controller, real screenshot, real program start, real keyboard input, read back through the clipboard.
 * Runs only with MCCA_LIVE_DESKTOP=1 because it takes over the keyboard and the clipboard.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TEXT = 'MCCA live 42';

async function waitForWindow(c: IOSController, match: (title: string, proc: string) => boolean, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const w = (await c.listWindows()).find((x) => match(x.title, x.processName ?? x.ownerProcess));
    if (w) return w;
    await sleep(500);
  }
  return null;
}

function assertRealScreenshot(buf: Buffer) {
  const img = decodePng(buf);
  assert.ok(img.width >= 640 && img.height >= 480, `screenshot ${img.width}x${img.height}`);
  // A blank capture (missing permission, no session) is a single colour.
  const first = img.data.readUInt32BE(0);
  let differs = 0;
  for (let i = 0; i < img.data.length; i += 4 * 997) if (img.data.readUInt32BE(i) !== first) differs++;
  assert.ok(differs > 0, 'screenshot is a single colour (no desktop session or no screen-recording permission?)');
}

test('LIVE DESKTOP: screenshot, start an editor, type, read the text back', { timeout: 120000 }, async (t) => {
  if (process.env.MCCA_LIVE_DESKTOP !== '1') return t.skip('set MCCA_LIVE_DESKTOP=1 (takes over keyboard and clipboard)');
  if (process.platform !== 'win32' && process.platform !== 'darwin') return t.skip('Windows/macOS only (Linux has live X11 and Wayland tests)');
  const c = await createOSController({ simulate: false });
  assertRealScreenshot((await c.captureScreen()).buffer);

  if (process.platform === 'win32') {
    t.after(() => {
      try { execFileSync('taskkill', ['/F', '/IM', 'notepad.exe'], { stdio: 'ignore' }); } catch { /* already gone */ }
    });
    assert.ok(await c.launchApplication('notepad.exe'), 'Start-Process notepad');
    const w = await waitForWindow(c, (title, proc) => /notepad/i.test(proc) || /Notepad/.test(title));
    assert.ok(w, 'no Notepad window appeared');
    await c.focusWindow(w.id);
    await sleep(800);
    const active = await c.captureActiveWindow();
    assert.match(`${active.window.title} ${active.window.processName}`, /notepad/i);
    await c.executeAction({ type: 'key_type_text', text: TEXT });
    await c.executeAction({ type: 'key_press', key: 'ctrl+a' } as any);
    await c.executeAction({ type: 'key_press', key: 'ctrl+c' } as any);
    await sleep(500);
    const clip = execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard'], { encoding: 'utf8' }).trim();
    assert.strictEqual(clip, TEXT);
  } else {
    t.after(() => {
      try { execFileSync('osascript', ['-e', 'tell application "TextEdit" to quit saving no'], { stdio: 'ignore' }); } catch { /* already gone */ }
    });
    assert.ok(await c.launchApplication('TextEdit'), 'open -a TextEdit');
    await sleep(3000);
    await c.focusWindow('TextEdit:0');
    await c.executeAction({ type: 'key_press', key: 'cmd+n' } as any);
    const w = await waitForWindow(c, (title, proc) => /TextEdit/.test(proc) && /Untitled/i.test(title));
    assert.ok(w, 'no TextEdit document window appeared');
    // Hosted macOS runners sometimes swallow the first keystrokes while TextEdit is still coming to the front
    // (one run in three returned an empty clipboard). Each attempt is a full real cycle: focus, clear, type, copy.
    let clip = '';
    for (let attempt = 1; attempt <= 3 && clip !== TEXT; attempt++) {
      execFileSync('pbcopy', { input: '' });
      await c.focusWindow(w.id);
      await sleep(1000 * attempt);
      const active = await c.captureActiveWindow();
      await c.executeAction({ type: 'key_press', key: 'cmd+a' } as any);
      await c.executeAction({ type: 'key_press', key: 'backspace' } as any);
      await c.executeAction({ type: 'key_type_text', text: TEXT });
      await c.executeAction({ type: 'key_press', key: 'cmd+a' } as any);
      await c.executeAction({ type: 'key_press', key: 'cmd+c' } as any);
      await sleep(700);
      clip = execFileSync('pbpaste', { encoding: 'utf8' }).trim();
      t.diagnostic(`attempt ${attempt}: active window "${active.window.title}" (${active.window.processName}), clipboard "${clip}"`);
    }
    assert.strictEqual(clip, TEXT);
  }
});
