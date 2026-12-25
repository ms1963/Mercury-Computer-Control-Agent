import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { BaseOSController } from './BaseOSController.ts';
import type { ActionPrimitive, BoundingBox } from '../types/action.ts';
import type { ScreenCapture, WindowInfo } from '../types/perception.ts';
import { type CommandExecutor, ensureOk, execFileExecutor } from './native/CommandRunner.ts';
import { isPng, pngSize } from '../perception/image/PngCodec.ts';
import { canonicalKey, splitCombo, splitTypedText, toMacKeyCode, toMacModifier } from './native/KeyMap.ts';

export type { CommandExecutor } from './native/CommandRunner.ts';

/**
 * Real macOS controller using only built-in tools:
 *  - screenshots: `screencapture -x` (PNG; needs the Screen Recording permission)
 *  - mouse: CoreGraphics events via JavaScript for Automation (osascript -l JavaScript)
 *  - keyboard / windows: System Events (needs the Accessibility permission)
 * Coordinates are logical points; Retina screenshots are scaled back by the screenshot scaler.
 */
export class MacOSController extends BaseOSController {
  private executor: CommandExecutor;
  private readonly isRealExecutor: boolean;
  private screenWidth = 1440;
  private screenHeight = 900;

  /** @param executorOrLegacyPath custom executor (tests); a string is accepted for backward compatibility and ignored. */
  constructor(executorOrLegacyPath?: CommandExecutor | string, customExecutor?: CommandExecutor) {
    super();
    const exec = typeof executorOrLegacyPath === 'function' ? executorOrLegacyPath : customExecutor;
    this.executor = exec || execFileExecutor;
    this.isRealExecutor = !exec;
  }

  private async jxa(script: string, what: string): Promise<string> {
    return ensureOk(await this.executor('osascript', ['-l', 'JavaScript', '-e', script]), what).stdout.trim();
  }

  public async initialize(): Promise<void> {
    const out = await this.jxa(
      `ObjC.import('AppKit'); const f = $.NSScreen.mainScreen.frame; const se = Application('System Events'); ` +
        `JSON.stringify({ w: f.size.width, h: f.size.height, ax: se.uiElementsEnabled() })`,
      'macOS initialization'
    );
    try {
      const j = JSON.parse(out);
      this.screenWidth = Math.round(j.w);
      this.screenHeight = Math.round(j.h);
      if (j.ax === false) {
        throw new Error('Accessibility access is disabled. Allow your terminal in System Settings > Privacy & Security > Accessibility.');
      }
    } catch (err: any) {
      if (err instanceof SyntaxError) {
        if (this.isRealExecutor) throw new Error(`Unexpected response from osascript: ${out.slice(0, 200)}`);
      } else throw err;
    }
    this.ready = true;
  }

  public getPlatform(): string {
    return 'darwin';
  }

  public async captureScreen(region?: BoundingBox): Promise<ScreenCapture> {
    const file = path.join(os.tmpdir(), `mcca-shot-${process.pid}-${Date.now()}.png`);
    const args = ['-x', '-t', 'png'];
    if (region) args.push('-R', `${region.xmin},${region.ymin},${region.xmax - region.xmin},${region.ymax - region.ymin}`);
    args.push(file);
    try {
      const res = await this.executor('screencapture', args);
      ensureOk(res, 'Screenshot (screencapture)');
      if (!fs.existsSync(file)) {
        if (!this.isRealExecutor) return { buffer: Buffer.from(res.stdout || 'test-executor'), width: this.screenWidth, height: this.screenHeight, timestamp: Date.now(), perceptualHash: 'test-executor' };
        throw new Error('screencapture produced no file. Grant Screen Recording permission to your terminal.');
      }
      const buffer = fs.readFileSync(file);
      if (!isPng(buffer)) throw new Error('Screenshot did not produce a PNG image.');
      const size = pngSize(buffer)!;
      return {
        buffer,
        // Logical size: on Retina displays the PNG has 2x pixels.
        width: region ? region.xmax - region.xmin : this.screenWidth,
        height: region ? region.ymax - region.ymin : this.screenHeight,
        timestamp: Date.now(),
        perceptualHash: `${crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16)}-${size.width}`,
      };
    } finally {
      fs.rmSync(file, { force: true });
    }
  }

  public async captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }> {
    const out = await this.jxa(
      `const se = Application('System Events'); const p = se.processes.whose({ frontmost: true })[0]; ` +
        `let t = '', pos = [0, 0], size = [0, 0]; try { const w = p.windows[0]; t = w.name(); pos = w.position(); size = w.size(); } catch (e) {} ` +
        `JSON.stringify({ app: p.name(), bundle: p.bundleIdentifier(), title: t, pos, size })`,
      'Front window query'
    );
    let windowInfo: WindowInfo;
    try {
      const j = JSON.parse(out);
      windowInfo = {
        id: `${j.bundle || j.app}:front`,
        title: j.title ? `${j.title} - ${j.app}` : j.app,
        ownerProcess: j.bundle || j.app,
        processName: j.app,
        bounds: { xmin: j.pos[0], ymin: j.pos[1], xmax: j.pos[0] + j.size[0], ymax: j.pos[1] + j.size[1] },
        isFocused: true,
      };
    } catch {
      windowInfo = { id: 'desktop', title: 'Desktop', ownerProcess: 'com.apple.finder', bounds: { xmin: 0, ymin: 0, xmax: this.screenWidth, ymax: this.screenHeight }, isFocused: true };
    }
    const capture = await this.captureScreen();
    return { capture, window: windowInfo };
  }

  public async listWindows(): Promise<WindowInfo[]> {
    const out = await this.jxa(
      `const se = Application('System Events'); const r = []; ` +
        `se.processes.whose({ visible: true })().forEach(p => { try { p.windows().forEach((w, i) => r.push({ id: p.name() + ':' + i, title: w.name(), ownerProcess: p.name(), isFocused: p.frontmost() })); } catch (e) {} }); JSON.stringify(r)`,
      'Window list'
    );
    try {
      const parsed = JSON.parse(out || '[]');
      const list: any[] = Array.isArray(parsed) ? parsed : parsed.windows || [];
      return list.map((w) => ({
        id: String(w.id),
        title: w.title || '',
        ownerProcess: w.ownerProcess || 'unknown',
        bounds: w.bounds || { xmin: 0, ymin: 0, xmax: this.screenWidth, ymax: this.screenHeight },
        isFocused: Boolean(w.isFocused),
      }));
    } catch {
      return [];
    }
  }

  public async focusWindow(windowId: string): Promise<boolean> {
    const app = windowId.split(':')[0];
    try {
      await this.jxa(`Application('System Events').processes.byName(${JSON.stringify(app)}).frontmost = true; 'ok'`, 'Focus window');
      return true;
    } catch {
      return false;
    }
  }

  /** JXA source for one action (exported for tests). */
  public static actionScript(action: ActionPrimitive): string {
    const cg = `ObjC.import('CoreGraphics'); const post = (t, x, y, b, clicks) => { const e = $.CGEventCreateMouseEvent(null, t, $.CGPointMake(x, y), b); if (clicks) $.CGEventSetIntegerValueField(e, $.kCGMouseEventClickState, clicks); $.CGEventPost($.kCGHIDEventTap, e); }; const sleep = (ms) => delay(ms / 1000);`;
    const cur = `const loc = $.CGEventGetLocation($.CGEventCreate(null));`;
    switch (action.type) {
      case 'mouse_move':
        return `${cg} post($.kCGEventMouseMoved, ${action.x}, ${action.y}, 0, 0);`;
      case 'mouse_click': {
        const [down, up, btn] = {
          left: ['$.kCGEventLeftMouseDown', '$.kCGEventLeftMouseUp', '$.kCGMouseButtonLeft'],
          right: ['$.kCGEventRightMouseDown', '$.kCGEventRightMouseUp', '$.kCGMouseButtonRight'],
          middle: ['$.kCGEventOtherMouseDown', '$.kCGEventOtherMouseUp', '$.kCGMouseButtonCenter'],
        }[action.button];
        const xy = action.x !== undefined && action.y !== undefined ? `const X = ${action.x}, Y = ${action.y}; post($.kCGEventMouseMoved, X, Y, 0, 0); sleep(30);` : `${cur} const X = loc.x, Y = loc.y;`;
        let s = `${cg} ${xy}`;
        for (let i = 1; i <= action.count; i++) s += ` post(${down}, X, Y, ${btn}, ${i}); post(${up}, X, Y, ${btn}, ${i}); sleep(40);`;
        return s;
      }
      case 'mouse_drag':
        return (
          `${cg} post($.kCGEventMouseMoved, ${action.fromX}, ${action.fromY}, 0, 0); sleep(30); post($.kCGEventLeftMouseDown, ${action.fromX}, ${action.fromY}, $.kCGMouseButtonLeft, 1); sleep(80);` +
          ` const steps = 10; for (let i = 1; i <= steps; i++) { post($.kCGEventLeftMouseDragged, ${action.fromX} + (${action.toX - action.fromX}) * i / steps, ${action.fromY} + (${action.toY - action.fromY}) * i / steps, $.kCGMouseButtonLeft, 1); sleep(15); }` +
          ` post($.kCGEventLeftMouseUp, ${action.toX}, ${action.toY}, $.kCGMouseButtonLeft, 1);`
        );
      case 'mouse_scroll': {
        const a = action as { x?: number; y?: number; deltaX?: number; deltaY: number };
        const move = a.x !== undefined && a.y !== undefined ? `post($.kCGEventMouseMoved, ${a.x}, ${a.y}, 0, 0); sleep(30);` : '';
        return `${cg} ${move} const ev = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 2, ${-Math.round(a.deltaY || 0)}, ${-Math.round(a.deltaX || 0)}); $.CGEventPost($.kCGHIDEventTap, ev);`;
      }
      case 'key_type_text':
        // Line breaks and tabs go as key codes 36 (Return) and 48 (Tab), like the other controllers.
        return splitTypedText(action.text)
          .map((seg) => ('key' in seg ? `Application('System Events').keyCode(${seg.key === 'Tab' ? 48 : 36});` : `Application('System Events').keystroke(${JSON.stringify(seg.text)});`))
          .join(' ');
      case 'key_press': {
        const { key, modifiers } = splitCombo(action.key, action.modifiers);
        const using = modifiers.length ? `, { using: ${JSON.stringify(modifiers.map(toMacModifier))} }` : '';
        const code = toMacKeyCode(key);
        return code !== null
          ? `Application('System Events').keyCode(${code}${using});`
          : `Application('System Events').keystroke(${JSON.stringify(canonicalKey(key))}${using});`;
      }
      default:
        return '';
    }
  }

  public async executeAction(action: ActionPrimitive): Promise<void> {
    if (action.type === 'launch_app') {
      if (!(await this.launchApplication(action.app, action.args ?? []))) {
        throw new Error(`Could not start "${action.app}" (not installed or not on PATH?).`);
      }
      return;
    }
    if (action.type === 'wait') {
      await new Promise((r) => setTimeout(r, action.durationMs));
      return;
    }
    const script = MacOSController.actionScript(action);
    if (script) await this.jxa(script, `Action ${action.type}`);
  }

  /** Accepts an app name ("Safari") or a bundle id ("com.apple.Safari"). */
  public async launchApplication(app: string, args: string[] = []): Promise<boolean> {
    const isBundle = /^[a-z0-9-]+(\.[a-z0-9-]+){2,}$/i.test(app);
    const res = await this.executor('open', [isBundle ? '-b' : '-a', app, ...(args.length ? ['--args', ...args] : [])]);
    return res.exitCode === 0;
  }

  public async closeApplication(app: string): Promise<boolean> {
    // JXA's Application() accepts both names and bundle identifiers; quit() lets the app prompt for unsaved work.
    const res = await this.executor('osascript', ['-l', 'JavaScript', '-e', `Application(${JSON.stringify(app)}).quit(); 'ok'`]);
    return res.exitCode === 0;
  }
}
