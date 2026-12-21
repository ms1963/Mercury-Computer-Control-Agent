import { BaseOSController } from './BaseOSController.ts';
import type { ActionPrimitive, BoundingBox } from '../types/action.ts';
import type { ScreenCapture, WindowInfo } from '../types/perception.ts';

export interface CommandExecutor {
  (command: string, args: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }>;
}

export class WindowsController extends BaseOSController {
  private bridgePath: string;
  private executor: CommandExecutor;
  private windowsCache: WindowInfo[] = [];

  constructor(bridgePath: string = 'bin/win/mcca-win-bridge.exe', customExecutor?: CommandExecutor) {
    super();
    this.bridgePath = bridgePath;
    this.executor = customExecutor || (async (cmd: string, args: string[]) => ({
      stdout: JSON.stringify({ status: 'OK', windows: [] }),
      stderr: '',
      exitCode: 0
    }));
  }

  public async initialize(): Promise<void> {
    const res = await this.executor(this.bridgePath, ['--check-permissions']);
    if (res.exitCode !== 0) {
      throw new Error(`Windows UIA initialization failed: ${res.stderr}`);
    }
    this.ready = true;
  }

  public getPlatform(): string {
    return 'win32';
  }

  public async captureScreen(region?: BoundingBox): Promise<ScreenCapture> {
    const args = ['--capture-screen'];
    if (region) {
      args.push(`--region=${region.xmin},${region.ymin},${region.xmax},${region.ymax}`);
    }
    const res = await this.executor(this.bridgePath, args);
    const buffer = Buffer.from(res.stdout || 'BMP_RAW_DATA', 'utf-8');
    return {
      buffer,
      width: 1920,
      height: 1080,
      timestamp: Date.now(),
      perceptualHash: 'win-phash-' + buffer.length
    };
  }

  public async captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }> {
    const res = await this.executor(this.bridgePath, ['--capture-active-window']);
    let activeWin: WindowInfo;
    try {
      const parsed = JSON.parse(res.stdout);
      activeWin = parsed.window || {
        id: 'win-active-1',
        title: 'Active Window',
        ownerProcess: 'explorer.exe',
        bounds: { ymin: 0, xmin: 0, ymax: 1080, xmax: 1920 },
        isFocused: true
      };
    } catch {
      activeWin = {
        id: 'win-active-fallback',
        title: 'Desktop',
        ownerProcess: 'explorer.exe',
        bounds: { ymin: 0, xmin: 0, ymax: 1080, xmax: 1920 },
        isFocused: true
      };
    }

    const capture = await this.captureScreen(activeWin.bounds);
    return { capture, window: activeWin };
  }

  public async listWindows(): Promise<WindowInfo[]> {
    const res = await this.executor(this.bridgePath, ['--list-windows']);
    try {
      const parsed = JSON.parse(res.stdout);
      this.windowsCache = Array.isArray(parsed) ? parsed : (parsed.windows || []);
    } catch {
      this.windowsCache = [];
    }
    return this.windowsCache;
  }

  public async focusWindow(windowId: string): Promise<boolean> {
    const res = await this.executor(this.bridgePath, ['--focus-window', windowId]);
    return res.exitCode === 0 && res.stdout.includes('OK');
  }

  public async executeAction(action: ActionPrimitive): Promise<void> {
    const res = await this.executor(this.bridgePath, ['--action', JSON.stringify(action)]);
    if (res.exitCode !== 0) {
      throw new Error(`Windows action execution failed: ${res.stderr}`);
    }
  }

  public async launchApplication(appIdentifier: string, args: string[] = []): Promise<boolean> {
    const res = await this.executor(this.bridgePath, ['--launch', appIdentifier, ...args]);
    return res.exitCode === 0;
  }

  public async closeApplication(appIdentifier: string): Promise<boolean> {
    const res = await this.executor(this.bridgePath, ['--close', appIdentifier]);
    return res.exitCode === 0;
  }
}
