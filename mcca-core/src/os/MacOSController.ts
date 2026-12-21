import { BaseOSController } from './BaseOSController.ts';
import type { ActionPrimitive, BoundingBox } from '../types/action.ts';
import type { ScreenCapture, WindowInfo } from '../types/perception.ts';
import type { CommandExecutor } from './WindowsController.ts';

export class MacOSController extends BaseOSController {
  private bridgePath: string;
  private executor: CommandExecutor;

  constructor(bridgePath: string = 'bin/darwin/mcca-mac-bridge', customExecutor?: CommandExecutor) {
    super();
    this.bridgePath = bridgePath;
    this.executor = customExecutor || (async (cmd: string, args: string[]) => ({
      stdout: JSON.stringify({ status: 'OK', windows: [] }),
      stderr: '',
      exitCode: 0
    }));
  }

  public async initialize(): Promise<void> {
    const res = await this.executor(this.bridgePath, ['--check-accessibility']);
    if (res.exitCode !== 0 || !res.stdout.includes('AUTHORIZED')) {
      throw new Error(`macOS Accessibility API check failed: ${res.stderr || res.stdout}`);
    }
    this.ready = true;
  }

  public getPlatform(): string {
    return 'darwin';
  }

  public async captureScreen(region?: BoundingBox): Promise<ScreenCapture> {
    const args = ['--capture-screen'];
    if (region) {
      args.push(`--region=${region.xmin},${region.ymin},${region.xmax},${region.ymax}`);
    }
    const res = await this.executor(this.bridgePath, args);
    const buffer = Buffer.from(res.stdout || 'DARWIN_IMAGE_DATA', 'utf-8');
    return {
      buffer,
      width: 2560,
      height: 1600,
      timestamp: Date.now(),
      perceptualHash: 'mac-phash-' + buffer.length
    };
  }

  public async captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }> {
    const res = await this.executor(this.bridgePath, ['--front-window']);
    let windowInfo: WindowInfo;
    try {
      const parsed = JSON.parse(res.stdout);
      windowInfo = parsed.window || {
        id: 'mac-win-1',
        title: 'Finder',
        ownerProcess: 'com.apple.finder',
        bounds: { ymin: 0, xmin: 0, ymax: 1600, xmax: 2560 },
        isFocused: true
      };
    } catch {
      windowInfo = {
        id: 'mac-win-1',
        title: 'Finder',
        ownerProcess: 'com.apple.finder',
        bounds: { ymin: 0, xmin: 0, ymax: 1600, xmax: 2560 },
        isFocused: true
      };
    }
    const capture = await this.captureScreen(windowInfo.bounds);
    return { capture, window: windowInfo };
  }

  public async listWindows(): Promise<WindowInfo[]> {
    const res = await this.executor(this.bridgePath, ['--list-windows']);
    try {
      const parsed = JSON.parse(res.stdout);
      return Array.isArray(parsed) ? parsed : (parsed.windows || []);
    } catch {
      return [];
    }
  }

  public async focusWindow(windowId: string): Promise<boolean> {
    const res = await this.executor(this.bridgePath, ['--focus', windowId]);
    return res.exitCode === 0 && res.stdout.includes('SUCCESS');
  }

  public async executeAction(action: ActionPrimitive): Promise<void> {
    const res = await this.executor(this.bridgePath, ['--post-event', JSON.stringify(action)]);
    if (res.exitCode !== 0) {
      throw new Error(`macOS event emission failed: ${res.stderr}`);
    }
  }

  public async launchApplication(bundleIdentifier: string, args: string[] = []): Promise<boolean> {
    const res = await this.executor('open', ['-b', bundleIdentifier, '--args', ...args]);
    return res.exitCode === 0;
  }

  public async closeApplication(bundleIdentifier: string): Promise<boolean> {
    const res = await this.executor('osascript', ['-e', `tell application id "${bundleIdentifier}" to quit`]);
    return res.exitCode === 0;
  }
}
