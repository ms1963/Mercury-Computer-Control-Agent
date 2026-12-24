import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs';
import type { INativeOSBinding, WindowHandleInfo } from './INativeOSBinding.ts';
import type { IOSController } from '../IOSController.ts';
import { createOSController } from '../OSControllerFactory.ts';
import { execFileExecutor, ensureOk } from './CommandRunner.ts';
import type { CommandExecutor } from './CommandRunner.ts';
import { isPng, decodePng } from '../../perception/image/PngCodec.ts';

/**
 * Fallback binding used when no compiled Node-API addon is present.
 * It performs REAL input/capture by delegating to the platform desktop controller
 * (xdotool/ImageMagick on Linux, PowerShell on Windows, osascript/screencapture on macOS).
 * Operations that the controller layer cannot express (raw button down/up and raw key codes
 * outside Linux) throw instead of pretending to succeed.
 */
class ControllerBackedBinding implements INativeOSBinding {
  public readonly platform: 'win32' | 'darwin' | 'linux';
  public readonly isCompiledNative = false;
  private controller?: Promise<IOSController>;
  private readonly executor: CommandExecutor;

  constructor(platform: 'win32' | 'darwin' | 'linux', executor: CommandExecutor = execFileExecutor) {
    this.platform = platform;
    this.executor = executor;
  }

  private os(): Promise<IOSController> {
    if (!this.controller) {
      this.controller = createOSController({ platform: this.platform });
      this.controller.catch(() => (this.controller = undefined));
    }
    return this.controller;
  }

  /** True when the platform prerequisites are present (Linux needs an X11 DISPLAY). */
  public isAvailable(): boolean {
    if (this.platform === 'linux') return Boolean(process.env.DISPLAY);
    return true;
  }

  public async sendMouseMove(x: number, y: number): Promise<boolean> {
    await (await this.os()).executeAction({ type: 'mouse_move', x: Math.round(x), y: Math.round(y) });
    return true;
  }

  public async sendMouseButton(button: 'left' | 'right' | 'middle', down: boolean): Promise<boolean> {
    if (this.platform !== 'linux') {
      throw new Error('Raw mouse button down/up requires the compiled native addon on this platform; use IOSController mouse_click/mouse_drag.');
    }
    const btn = button === 'left' ? '1' : button === 'middle' ? '2' : '3';
    ensureOk(await this.executor('xdotool', [down ? 'mousedown' : 'mouseup', btn]), 'xdotool mouse button');
    return true;
  }

  /** On Linux `keyCode` is an X11 keysym (e.g. 0xff0d = Return). */
  public async sendKeyInput(keyCode: number, down: boolean, modifiers: number[] = []): Promise<boolean> {
    if (this.platform !== 'linux') {
      throw new Error('Raw key codes require the compiled native addon on this platform; use IOSController key_press.');
    }
    const sym = (k: number) => '0x' + k.toString(16);
    const keys = [...modifiers.map(sym), sym(keyCode)];
    ensureOk(await this.executor('xdotool', [down ? 'keydown' : 'keyup', ...(down ? keys : keys.reverse())]), 'xdotool key');
    return true;
  }

  public async sendTextUnicode(text: string): Promise<boolean> {
    await (await this.os()).executeAction({ type: 'key_type_text', text });
    return true;
  }

  public async enumerateWindowHandles(): Promise<WindowHandleInfo[]> {
    const windows = await (await this.os()).listWindows();
    return windows.map(w => ({
      handle: w.id,
      title: w.title,
      pid: Number((w as any).pid ?? 0),
      bounds: { x: w.bounds.xmin, y: w.bounds.ymin, width: w.bounds.xmax - w.bounds.xmin, height: w.bounds.ymax - w.bounds.ymin },
    }));
  }

  /** Returns raw RGBA pixels of a real screenshot. */
  public async captureScreenRaw(_displayId?: string): Promise<{ width: number; height: number; buffer: Buffer } | null> {
    const cap = await (await this.os()).captureScreen();
    if (!isPng(cap.buffer)) return null;
    const img = decodePng(cap.buffer);
    return { width: img.width, height: img.height, buffer: Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
  }
}

/**
 * NativeOSBridge attempts to load pre-compiled Node-API binary addons
 * (e.g. mcca_win32.node, mcca_darwin.node, mcca_linux.node) or
 * falls back to the controller-backed binding (real commands, no compiled addon).
 */
export class NativeOSBridge {
  private binding: INativeOSBinding;

  constructor() {
    const platform = os.platform();
    const normalizedPlatform: 'win32' | 'darwin' | 'linux' =
      platform === 'win32' ? 'win32' : platform === 'darwin' ? 'darwin' : 'linux';

    this.binding = this.attemptLoadCompiledBinary(normalizedPlatform) || new ControllerBackedBinding(normalizedPlatform);
  }

  private attemptLoadCompiledBinary(platform: 'win32' | 'darwin' | 'linux'): INativeOSBinding | null {
    const potentialPaths = [
      path.join(process.cwd(), 'build', 'Release', `mcca_${platform}.node`),
      path.join(process.cwd(), 'prebuilds', `${platform}-${process.arch}`, `mcca.node`),
    ];

    for (const p of potentialPaths) {
      if (fs.existsSync(p)) {
        try {
          // Dynamic require for node native addon if available
          const mod = (globalThis as any).require ? (globalThis as any).require(p) : null;
          if (mod) {
            return {
              platform,
              isCompiledNative: true,
              isAvailable: () => true,
              sendMouseMove: mod.sendMouseMove,
              sendMouseButton: mod.sendMouseButton,
              sendKeyInput: mod.sendKeyInput,
              sendTextUnicode: mod.sendTextUnicode,
              enumerateWindowHandles: mod.enumerateWindowHandles,
              captureScreenRaw: mod.captureScreenRaw,
            };
          }
        } catch {
          // If native binary loading fails, fall through to fallback
        }
      }
    }
    return null;
  }

  public getBinding(): INativeOSBinding {
    return this.binding;
  }

  public isCompiledNativeActive(): boolean {
    return this.binding.isCompiledNative;
  }

  public getPlatform(): string {
    return this.binding.platform;
  }
}
