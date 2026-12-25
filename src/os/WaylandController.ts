import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { BaseOSController } from './BaseOSController.ts';
import type { ActionPrimitive, BoundingBox, KeyModifier } from '../types/action.ts';
import type { ScreenCapture, WindowInfo } from '../types/perception.ts';
import { type CommandExecutor, type CommandResult, ensureOk, execFileExecutor } from './native/CommandRunner.ts';
import { isPng, pngSize } from '../perception/image/PngCodec.ts';
import { canonicalKey, splitCombo, toXdotoolKey, splitTypedText } from './native/KeyMap.ts';

export type WaylandPointer = 'sway' | 'ydotool';
export type WaylandKeyboard = 'wtype' | 'ydotool';
export type WaylandScreenshot = 'grim' | 'gnome-screenshot' | 'spectacle';

export interface WaylandBackends {
  pointer: WaylandPointer;
  keyboard: WaylandKeyboard;
  screenshot: WaylandScreenshot;
}

/** Linux input event codes (linux/input-event-codes.h) for ydotool's `key code:state` syntax. */
const EVDEV: Record<string, number> = {
  Escape: 1, minus: 12, equal: 13, BackSpace: 14, Tab: 15, bracketleft: 26, bracketright: 27, Return: 28,
  semicolon: 39, apostrophe: 40, grave: 41, backslash: 43, comma: 51, period: 52, slash: 53, space: 57,
  F11: 87, F12: 88, Home: 102, Up: 103, Prior: 104, Left: 105, Right: 106, End: 107, Down: 108, Next: 109, Insert: 110, Delete: 111,
};
'qwertyuiop'.split('').forEach((c, i) => { EVDEV[c] = 16 + i; });
'asdfghjkl'.split('').forEach((c, i) => { EVDEV[c] = 30 + i; });
'zxcvbnm'.split('').forEach((c, i) => { EVDEV[c] = 44 + i; });
'1234567890'.split('').forEach((c, i) => { EVDEV[c] = 2 + i; });
for (let i = 1; i <= 10; i++) EVDEV[`F${i}`] = 58 + i;
const EVDEV_MOD: Record<KeyModifier, number> = { Ctrl: 29, Shift: 42, Alt: 56, Meta: 125 };
const WTYPE_MOD: Record<KeyModifier, string> = { Ctrl: 'ctrl', Shift: 'shift', Alt: 'alt', Meta: 'logo' };
/** wtype sends a fresh keymap per call; without a short pause some clients (foot) drop the first key. */
const WTYPE_KEYMAP_PAUSE_MS = '40';
const PUNCT_KEYSYM: Record<string, string> = {
  '/': 'slash', '-': 'minus', '.': 'period', ',': 'comma', ';': 'semicolon', '=': 'equal', "'": 'apostrophe',
  '[': 'bracketleft', ']': 'bracketright', '\\': 'backslash', '`': 'grave',
};

/** evdev code for a planner key name (exported for tests); throws for keys ydotool cannot press. */
export function toEvdevCode(key: string): number {
  const sym = toXdotoolKey(key);
  const code = EVDEV[sym] ?? EVDEV[sym.toLowerCase()];
  if (code === undefined) throw new Error(`Key "${key}" is not supported by the ydotool backend.`);
  return code;
}

/** wtype arguments for one key press with modifiers (exported for tests). */
export function wtypeKeyArgs(key: string, modifiers: KeyModifier[]): string[] {
  const c = canonicalKey(key);
  const keyArgs = c.length === 1 && /[a-z0-9]/.test(c) ? [c] : ['-k', c.length === 1 ? PUNCT_KEYSYM[c] ?? c : toXdotoolKey(key)];
  return [...modifiers.flatMap((m) => ['-M', WTYPE_MOD[m]]), ...keyArgs, ...modifiers.slice().reverse().flatMap((m) => ['-m', WTYPE_MOD[m]])];
}

/**
 * Wayland controller. Wayland deliberately has no X11-style global input or screen access, so MCCA uses
 * the tools each compositor family allows:
 *  - pointer: sway IPC (`swaymsg seat - cursor set|press|release`, exact absolute positions) or ydotool 1.x (uinput, needs ydotoold)
 *  - keyboard: wtype (virtual-keyboard protocol: sway, Hyprland, river, labwc, …) or ydotool
 *  - screenshots: grim (wlroots compositors), gnome-screenshot or KDE spectacle
 *  - windows: listed and focused through sway IPC; other compositors report only "Desktop"
 * Live-tested on headless sway; the ydotool path (GNOME, KDE) is not live-verified.
 */
export class WaylandController extends BaseOSController {
  private executor: CommandExecutor;
  private readonly isRealExecutor: boolean;
  private readonly env: NodeJS.ProcessEnv;
  public backends: WaylandBackends = { pointer: 'sway', keyboard: 'wtype', screenshot: 'grim' };
  private screenWidth = 1920;
  private screenHeight = 1080;

  constructor(customExecutor?: CommandExecutor, env: NodeJS.ProcessEnv = process.env) {
    super();
    this.executor = customExecutor || execFileExecutor;
    this.isRealExecutor = !customExecutor;
    this.env = env;
  }

  private run(cmd: string, args: string[]): Promise<CommandResult> {
    return this.executor(cmd, args);
  }

  private async has(cmd: string): Promise<boolean> {
    return (await this.run('which', [cmd])).exitCode === 0;
  }

  public async initialize(): Promise<void> {
    if (this.isRealExecutor && !this.env.WAYLAND_DISPLAY) {
      throw new Error('No Wayland session found (WAYLAND_DISPLAY is not set). Use MCCA_LINUX_BACKEND=x11 for X11 sessions.');
    }
    const sway = !!this.env.SWAYSOCK && (await this.has('swaymsg'));
    const ydotool = await this.has('ydotool');
    const ydotoolHint = 'install ydotool 1.x and start its daemon (ydotoold) with access to /dev/uinput';

    let pointer: WaylandPointer;
    if (sway) pointer = 'sway';
    else if (ydotool) pointer = 'ydotool';
    else throw new Error(`No Wayland pointer backend: on sway run inside the session (SWAYSOCK set); on other compositors ${ydotoolHint}.`);

    let keyboard: WaylandKeyboard;
    // wtype needs the virtual-keyboard protocol, which GNOME and KDE do not offer.
    if ((await this.has('wtype')) && (sway || this.env.MCCA_WAYLAND_KEYBOARD === 'wtype')) keyboard = 'wtype';
    else if (ydotool) keyboard = 'ydotool';
    else throw new Error(`No Wayland keyboard backend: install wtype (wlroots compositors) or ${ydotoolHint}.`);

    let screenshot: WaylandScreenshot | null = null;
    for (const tool of ['grim', 'gnome-screenshot', 'spectacle'] as WaylandScreenshot[]) {
      if (await this.has(tool)) {
        screenshot = tool;
        break;
      }
    }
    if (!screenshot) throw new Error('No Wayland screenshot tool found: install grim (wlroots), gnome-screenshot (GNOME) or spectacle (KDE).');
    this.backends = { pointer, keyboard, screenshot };

    if (sway) {
      const out = await this.run('swaymsg', ['-t', 'get_outputs', '-r']);
      try {
        const active = (JSON.parse(out.stdout) as any[]).find((o) => o.active) ?? null;
        if (active?.rect) {
          this.screenWidth = active.rect.width;
          this.screenHeight = active.rect.height;
        }
      } catch {
        /* size comes from the first screenshot instead */
      }
    } else {
      const size = pngSize((await this.captureScreen()).buffer);
      if (size) {
        this.screenWidth = size.width;
        this.screenHeight = size.height;
      }
    }
    this.ready = true;
  }

  public getPlatform(): string {
    return 'linux';
  }

  public getScreenSize(): { width: number; height: number } {
    return { width: this.screenWidth, height: this.screenHeight };
  }

  public async captureScreen(region?: BoundingBox): Promise<ScreenCapture> {
    let buffer: Buffer;
    if (this.backends.screenshot === 'grim') {
      const args = region ? ['-g', `${region.xmin},${region.ymin} ${region.xmax - region.xmin}x${region.ymax - region.ymin}`, '-t', 'png', '-'] : ['-t', 'png', '-'];
      const res = ensureOk(await this.run('grim', args), 'Screenshot (grim)');
      buffer = res.stdoutBuffer ?? Buffer.from(res.stdout, 'binary');
    } else {
      if (region) throw new Error(`Region screenshots need grim; ${this.backends.screenshot} captures the full screen only.`);
      const file = path.join(os.tmpdir(), `mcca-shot-${process.pid}-${Date.now()}.png`);
      try {
        const args = this.backends.screenshot === 'spectacle' ? ['-b', '-n', '-f', '-o', file] : ['-f', file];
        ensureOk(await this.run(this.backends.screenshot, args), `Screenshot (${this.backends.screenshot})`);
        buffer = fs.readFileSync(file);
      } finally {
        fs.rmSync(file, { force: true });
      }
    }
    if (!isPng(buffer)) throw new Error('Screenshot did not produce a PNG image.');
    const size = pngSize(buffer)!;
    return {
      buffer,
      width: region ? size.width : this.screenWidth,
      height: region ? size.height : this.screenHeight,
      timestamp: Date.now(),
      perceptualHash: crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16),
    };
  }

  /** All sway windows (con nodes with a name), focused first. Empty on other compositors. */
  private async swayWindows(): Promise<WindowInfo[]> {
    if (this.backends.pointer !== 'sway') return [];
    const res = await this.run('swaymsg', ['-t', 'get_tree', '-r']);
    if (res.exitCode !== 0) return [];
    const out: WindowInfo[] = [];
    const walk = (n: any) => {
      if ((n.type === 'con' || n.type === 'floating_con') && n.name && n.pid) {
        let processName = n.app_id || 'unknown';
        try {
          processName = fs.readFileSync(`/proc/${n.pid}/comm`, 'utf-8').trim() || processName;
        } catch {
          /* process may have exited */
        }
        const r = n.rect ?? { x: 0, y: 0, width: this.screenWidth, height: this.screenHeight };
        out.push({ id: String(n.id), title: n.name, ownerProcess: processName, processName, bounds: { xmin: r.x, ymin: r.y, xmax: r.x + r.width, ymax: r.y + r.height }, isFocused: !!n.focused });
      }
      for (const c of [...(n.nodes ?? []), ...(n.floating_nodes ?? [])]) walk(c);
    };
    try {
      walk(JSON.parse(res.stdout));
    } catch {
      return [];
    }
    return out.sort((a, b) => Number(b.isFocused) - Number(a.isFocused));
  }

  public async captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }> {
    const focused = (await this.swayWindows()).find((w) => w.isFocused);
    const window: WindowInfo = focused ?? {
      id: 'root',
      title: 'Desktop',
      ownerProcess: 'wayland',
      bounds: { xmin: 0, ymin: 0, xmax: this.screenWidth, ymax: this.screenHeight },
      isFocused: true,
    };
    return { capture: await this.captureScreen(), window };
  }

  public listWindows(): Promise<WindowInfo[]> {
    return this.swayWindows();
  }

  public async focusWindow(windowId: string): Promise<boolean> {
    if (this.backends.pointer !== 'sway' || !/^\d+$/.test(windowId)) return false;
    return (await this.run('swaymsg', [`[con_id=${windowId}]`, 'focus'])).exitCode === 0;
  }

  private clamp(x: number, y: number): { x: number; y: number } {
    return this.normalizeCoordinates(x, y, this.screenWidth - 1, this.screenHeight - 1);
  }

  private async moveTo(x: number, y: number): Promise<void> {
    const p = this.clamp(x, y);
    if (this.backends.pointer === 'sway') ensureOk(await this.run('swaymsg', ['seat', '-', 'cursor', 'set', String(p.x), String(p.y)]), 'swaymsg cursor set');
    // ydotool --absolute is exact only with pointer acceleration disabled (documented by ydotool).
    else ensureOk(await this.run('ydotool', ['mousemove', '--absolute', '-x', String(p.x), '-y', String(p.y)]), 'ydotool mousemove');
  }

  private async button(button: 'left' | 'middle' | 'right', state: 'press' | 'release' | 'click'): Promise<void> {
    if (this.backends.pointer === 'sway') {
      const b = { left: 'button1', middle: 'button2', right: 'button3' }[button];
      const states = state === 'click' ? ['press', 'release'] : [state];
      for (const s of states) ensureOk(await this.run('swaymsg', ['seat', '-', 'cursor', s, b]), `swaymsg cursor ${s}`);
      return;
    }
    // ydotool click codes: 0x00 left, 0x01 right, 0x02 middle; +0x40 down, +0x80 up, 0xC0 down+up.
    const base = { left: 0, right: 1, middle: 2 }[button];
    const flag = state === 'press' ? 0x40 : state === 'release' ? 0x80 : 0xc0;
    ensureOk(await this.run('ydotool', ['click', `0x${(base + flag).toString(16).toUpperCase()}`]), 'ydotool click');
  }

  private async scroll(deltaX: number, deltaY: number): Promise<void> {
    const steps = (v: number) => Math.min(50, Math.abs(Math.round(v)));
    if (this.backends.pointer === 'sway') {
      // sway maps buttons 4/5 (6/7) to vertical (horizontal) wheel clicks.
      const press = async (b: string, n: number) => {
        for (let i = 0; i < n; i++) ensureOk(await this.run('swaymsg', ['seat', '-', 'cursor', 'press', b]), 'swaymsg scroll');
      };
      if (deltaY) await press(deltaY > 0 ? 'button5' : 'button4', steps(deltaY));
      if (deltaX) await press(deltaX > 0 ? 'button7' : 'button6', steps(deltaX));
      return;
    }
    // REL_WHEEL is positive for "up", so scrolling down is a negative wheel move.
    ensureOk(await this.run('ydotool', ['mousemove', '--wheel', '-x', String(Math.sign(deltaX) * steps(deltaX)), '-y', String(-Math.sign(deltaY) * steps(deltaY))]), 'ydotool wheel');
  }

  private async pressKey(key: string, modifiers: KeyModifier[]): Promise<void> {
    if (this.backends.keyboard === 'wtype') {
      ensureOk(await this.run('wtype', ['-s', WTYPE_KEYMAP_PAUSE_MS, ...wtypeKeyArgs(key, modifiers)]), 'wtype key');
      return;
    }
    const code = toEvdevCode(key);
    const mods = modifiers.map((m) => EVDEV_MOD[m]);
    const seq = [...mods.map((m) => `${m}:1`), `${code}:1`, `${code}:0`, ...mods.slice().reverse().map((m) => `${m}:0`)];
    ensureOk(await this.run('ydotool', ['key', ...seq]), 'ydotool key');
  }

  public async executeAction(action: ActionPrimitive): Promise<void> {
    switch (action.type) {
      case 'launch_app':
        if (!(await this.launchApplication(action.app, action.args ?? []))) {
          throw new Error(`Could not start "${action.app}" (not installed or not on PATH?).`);
        }
        break;
      case 'mouse_move':
        await this.moveTo(action.x, action.y);
        break;
      case 'mouse_click':
        if (action.x !== undefined && action.y !== undefined) await this.moveTo(action.x, action.y);
        for (let i = 0; i < action.count; i++) {
          if (i) await new Promise((r) => setTimeout(r, 80));
          await this.button(action.button, 'click');
        }
        break;
      case 'mouse_drag':
        await this.moveTo(action.fromX, action.fromY);
        await this.button('left', 'press');
        await this.moveTo(action.toX, action.toY);
        await this.button('left', 'release');
        break;
      case 'mouse_scroll':
        if (action.x !== undefined && action.y !== undefined) await this.moveTo(action.x, action.y);
        await this.scroll(action.deltaX ?? 0, action.deltaY ?? 0);
        break;
      case 'key_type_text': {
        const delay = String(action.delayMs ?? 12);
        for (const seg of splitTypedText(action.text)) {
          if ('key' in seg) await this.pressKey(seg.key, []);
          else if (this.backends.keyboard === 'wtype') ensureOk(await this.run('wtype', ['-s', WTYPE_KEYMAP_PAUSE_MS, '-d', delay, '--', seg.text]), 'wtype type');
          else ensureOk(await this.run('ydotool', ['type', '--key-delay', delay, '--', seg.text]), 'ydotool type');
        }
        break;
      }
      case 'key_press': {
        const { key, modifiers } = splitCombo(action.key, action.modifiers);
        await this.pressKey(key, modifiers);
        break;
      }
      case 'wait':
        await new Promise((resolve) => setTimeout(resolve, action.durationMs));
        break;
      case 'capture_screen':
        break;
    }
  }

  public async launchApplication(appIdentifier: string, args: string[] = []): Promise<boolean> {
    if (!this.isRealExecutor) return (await this.run(appIdentifier, args)).exitCode === 0;
    return new Promise((resolve) => {
      try {
        const child = spawn(appIdentifier, args, { detached: true, stdio: 'ignore' });
        child.once('error', () => resolve(false));
        child.once('spawn', () => {
          child.unref();
          resolve(true);
        });
      } catch {
        resolve(false);
      }
    });
  }

  public async closeApplication(appIdentifier: string): Promise<boolean> {
    return (await this.run('pkill', ['-x', appIdentifier])).exitCode === 0;
  }
}

/** Picks the Linux backend: MCCA_LINUX_BACKEND=x11|wayland, or auto (Wayland session without usable X11). */
export function selectLinuxBackend(env: NodeJS.ProcessEnv = process.env): 'x11' | 'wayland' {
  const forced = (env.MCCA_LINUX_BACKEND ?? '').trim().toLowerCase();
  if (forced === 'x11' || forced === 'wayland') return forced;
  if (forced && forced !== 'auto') throw new Error(`MCCA_LINUX_BACKEND must be x11, wayland or auto (got "${env.MCCA_LINUX_BACKEND}").`);
  if (!env.WAYLAND_DISPLAY) return 'x11';
  // In a Wayland session DISPLAY usually points at XWayland, where xdotool cannot reach native windows.
  return !env.DISPLAY || env.XDG_SESSION_TYPE === 'wayland' ? 'wayland' : 'x11';
}
