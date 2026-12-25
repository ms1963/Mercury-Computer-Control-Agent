import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { BaseOSController } from './BaseOSController.ts';
import type { ActionPrimitive, BoundingBox } from '../types/action.ts';
import type { ScreenCapture, WindowInfo } from '../types/perception.ts';
import { type CommandExecutor, type CommandResult, ensureOk, execFileExecutor } from './native/CommandRunner.ts';
import { isPng, pngSize } from '../perception/image/PngCodec.ts';
import { splitCombo, toXdotoolKey, toXdotoolModifier } from './native/KeyMap.ts';

export type { CommandExecutor } from './native/CommandRunner.ts';

type ScreenshotTool = 'import' | 'scrot' | 'gnome-screenshot';

/**
 * Real Linux/X11 controller.
 *  - input: xdotool (mouse, keyboard, window focus)
 *  - screenshots: ImageMagick `import` (PNG on stdout), falling back to scrot or gnome-screenshot
 * Requires an X11 session (DISPLAY set). Wayland sessions use WaylandController (MCCA_LINUX_BACKEND).
 * Every command is run with execFile (no shell); failures raise errors instead of being ignored.
 */
export class LinuxController extends BaseOSController {
  private executor: CommandExecutor;
  private readonly isRealExecutor: boolean;
  private screenshotTool: ScreenshotTool = 'import';
  private screenWidth = 1920;
  private screenHeight = 1080;

  constructor(customExecutor?: CommandExecutor) {
    super();
    this.executor = customExecutor || execFileExecutor;
    this.isRealExecutor = !customExecutor;
  }

  private async run(cmd: string, args: string[]): Promise<CommandResult> {
    return this.executor(cmd, args);
  }

  public async initialize(): Promise<void> {
    if (this.isRealExecutor && !process.env.DISPLAY) {
      throw new Error('No X11 display found (DISPLAY is not set). MCCA\'s Linux controller needs an X11 session (or Xvfb); for Wayland set MCCA_LINUX_BACKEND=wayland.');
    }
    const hasXdotool = await this.run('which', ['xdotool']);
    if (hasXdotool.exitCode !== 0) {
      throw new Error('xdotool not found. Install it (e.g. "sudo apt install xdotool").');
    }
    let found = false;
    for (const tool of ['import', 'scrot', 'gnome-screenshot'] as ScreenshotTool[]) {
      if ((await this.run('which', [tool])).exitCode === 0) {
        this.screenshotTool = tool;
        found = true;
        break;
      }
    }
    if (!found) {
      throw new Error('No screenshot tool found. Install ImageMagick ("sudo apt install imagemagick") or scrot.');
    }
    const geo = await this.run('xdotool', ['getdisplaygeometry']);
    const m = /^(\d+)\s+(\d+)/.exec(geo.stdout.trim());
    if (m) {
      this.screenWidth = Number(m[1]);
      this.screenHeight = Number(m[2]);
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
    if (this.screenshotTool === 'import') {
      const args = ['-window', 'root'];
      if (region) args.push('-crop', `${region.xmax - region.xmin}x${region.ymax - region.ymin}+${region.xmin}+${region.ymin}`, '+repage');
      args.push('png24:-'); // force 8-bit RGB (ImageMagick may otherwise emit 1-bit PNGs)
      const res = ensureOk(await this.run('import', args), 'Screenshot (import)');
      buffer = res.stdoutBuffer ?? Buffer.from(res.stdout, 'binary');
    } else {
      const file = path.join(os.tmpdir(), `mcca-shot-${process.pid}-${Date.now()}.png`);
      try {
        const args = this.screenshotTool === 'scrot' ? ['-o', file] : ['-f', file];
        ensureOk(await this.run(this.screenshotTool, args), `Screenshot (${this.screenshotTool})`);
        buffer = fs.readFileSync(file);
      } finally {
        fs.rmSync(file, { force: true });
      }
    }
    if (!isPng(buffer)) {
      throw new Error('Screenshot did not produce a PNG image.');
    }
    const size = pngSize(buffer)!;
    return {
      buffer,
      width: region ? size.width : this.screenWidth,
      height: region ? size.height : this.screenHeight,
      timestamp: Date.now(),
      perceptualHash: crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16),
    };
  }

  private async describeWindow(id: string): Promise<WindowInfo> {
    const name = await this.run('xdotool', ['getwindowname', id]);
    const geo = await this.run('xdotool', ['getwindowgeometry', '--shell', id]);
    const kv = Object.fromEntries(
      geo.stdout.split('\n').map((l) => l.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), Number(v)])
    ) as Record<string, number>;
    let processName = 'unknown';
    const pid = await this.run('xdotool', ['getwindowpid', id]);
    if (pid.exitCode === 0 && /^\d+$/.test(pid.stdout.trim())) {
      try {
        processName = fs.readFileSync(`/proc/${pid.stdout.trim()}/comm`, 'utf-8').trim();
      } catch {
        /* process may have exited */
      }
    }
    const x = kv.X ?? 0, y = kv.Y ?? 0, w = kv.WIDTH ?? this.screenWidth, h = kv.HEIGHT ?? this.screenHeight;
    return {
      id,
      title: name.stdout.trim() || 'Desktop',
      ownerProcess: processName,
      processName,
      bounds: { xmin: x, ymin: y, xmax: x + w, ymax: y + h },
      isFocused: false,
    };
  }

  /** Captures the full screen (so coordinates are absolute) plus the focused window's metadata. */
  public async captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }> {
    const active = await this.run('xdotool', ['getactivewindow']);
    let windowInfo: WindowInfo;
    if (active.exitCode === 0 && /^\d+$/.test(active.stdout.trim())) {
      windowInfo = { ...(await this.describeWindow(active.stdout.trim())), isFocused: true };
    } else {
      windowInfo = {
        id: 'root',
        title: 'Desktop',
        ownerProcess: 'x11',
        bounds: { xmin: 0, ymin: 0, xmax: this.screenWidth, ymax: this.screenHeight },
        isFocused: true,
      };
    }
    const capture = await this.captureScreen();
    return { capture, window: windowInfo };
  }

  public async listWindows(): Promise<WindowInfo[]> {
    const wm = await this.run('which', ['wmctrl']);
    if (wm.exitCode === 0) {
      const res = await this.run('wmctrl', ['-l']);
      if (res.exitCode === 0) {
        return res.stdout.split('\n').filter(Boolean).map((l, idx) => {
          const parts = l.split(/\s+/);
          return {
            id: parts[0] || `win-${idx}`,
            title: parts.slice(3).join(' ') || `Window ${idx}`,
            ownerProcess: 'x11',
            bounds: { ymin: 0, xmin: 0, ymax: this.screenHeight, xmax: this.screenWidth },
            isFocused: false,
          };
        });
      }
    }
    const res = await this.run('xdotool', ['search', '--onlyvisible', '--name', '.']);
    if (res.exitCode !== 0) return [];
    const ids = res.stdout.split('\n').map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).slice(0, 50);
    return Promise.all(ids.map((id) => this.describeWindow(id)));
  }

  public async focusWindow(windowId: string): Promise<boolean> {
    const res = await this.run('xdotool', ['windowactivate', '--sync', windowId]);
    return res.exitCode === 0;
  }

  private clamp(x: number, y: number): [string, string] {
    const c = this.normalizeCoordinates(x, y, this.screenWidth - 1, this.screenHeight - 1);
    return [String(c.x), String(c.y)];
  }

  public async executeAction(action: ActionPrimitive): Promise<void> {
    if (action.type === 'launch_app') {
      if (!(await this.launchApplication(action.app, action.args ?? []))) {
        throw new Error(`Could not start "${action.app}" (not installed or not on PATH?).`);
      }
      return;
    }
    const xdo = async (args: string[]) => ensureOk(await this.run('xdotool', args), `xdotool ${args[0]}`);
    switch (action.type) {
      case 'mouse_move':
        await xdo(['mousemove', ...this.clamp(action.x, action.y)]);
        break;
      case 'mouse_click': {
        const btn = { left: '1', middle: '2', right: '3' }[action.button];
        if (action.x !== undefined && action.y !== undefined) await xdo(['mousemove', ...this.clamp(action.x, action.y)]);
        await xdo(['click', '--repeat', String(action.count), '--delay', '80', btn]);
        break;
      }
      case 'mouse_drag':
        await xdo(['mousemove', ...this.clamp(action.fromX, action.fromY)]);
        await xdo(['mousedown', '1']);
        await xdo(['mousemove', ...this.clamp(action.toX, action.toY)]);
        await xdo(['mouseup', '1']);
        break;
      case 'mouse_scroll': {
        const anyAction = action;
        if (anyAction.x !== undefined && anyAction.y !== undefined) await xdo(['mousemove', ...this.clamp(anyAction.x, anyAction.y)]);
        if (action.deltaY) await xdo(['click', '--repeat', String(Math.min(50, Math.abs(Math.round(action.deltaY)))), action.deltaY > 0 ? '5' : '4']);
        if (action.deltaX) await xdo(['click', '--repeat', String(Math.min(50, Math.abs(Math.round(action.deltaX)))), action.deltaX > 0 ? '7' : '6']);
        break;
      }
      case 'key_type_text':
        // `xdotool type` drops "\n" on some X servers (seen on Xvfb: "a\nb" arrived as "ab"), so line breaks
        // and tabs are sent as real Return/Tab key presses between the text segments.
        for (const part of action.text.split(/(\r?\n|\t)/)) {
          if (part === '') continue;
          if (part === '\t') await xdo(['key', '--clearmodifiers', 'Tab']);
          else if (part === '\n' || part === '\r\n') await xdo(['key', '--clearmodifiers', 'Return']);
          else await xdo(['type', '--delay', String(action.delayMs ?? 12), '--', part]);
        }
        break;
      case 'key_press': {
        const { key, modifiers } = splitCombo(action.key, action.modifiers);
        await xdo(['key', '--clearmodifiers', [...modifiers.map(toXdotoolModifier), toXdotoolKey(key)].join('+')]);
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
    // Exact process-name match only; never pattern-kill arbitrary command lines.
    const res = await this.run('pkill', ['-x', appIdentifier]);
    return res.exitCode === 0;
  }
}
