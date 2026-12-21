import { BaseOSController } from './BaseOSController.ts';
import type { ActionPrimitive, BoundingBox } from '../types/action.ts';
import type { ScreenCapture, WindowInfo } from '../types/perception.ts';
import type { CommandExecutor } from './WindowsController.ts';

export class LinuxController extends BaseOSController {
  private executor: CommandExecutor;

  constructor(customExecutor?: CommandExecutor) {
    super();
    this.executor = customExecutor || (async (cmd: string, args: string[]) => ({
      stdout: 'OK',
      stderr: '',
      exitCode: 0
    }));
  }

  public async initialize(): Promise<void> {
    const res = await this.executor('which', ['xdotool']);
    if (res.exitCode !== 0) {
      // Check for ydotool if xdotool is absent
      const ydoRes = await this.executor('which', ['ydotool']);
      if (ydoRes.exitCode !== 0) {
        throw new Error('Linux input injector (xdotool or ydotool) not found.');
      }
    }
    this.ready = true;
  }

  public getPlatform(): string {
    return 'linux';
  }

  public async captureScreen(region?: BoundingBox): Promise<ScreenCapture> {
    const args = ['-root'];
    if (region) {
      args.push('-crop', `${region.xmax - region.xmin}x${region.ymax - region.ymin}+${region.xmin}+${region.ymin}`);
    }
    const res = await this.executor('import', args);
    const buffer = Buffer.from(res.stdout || 'LINUX_SCREEN_BUFFER', 'utf-8');
    return {
      buffer,
      width: 1920,
      height: 1080,
      timestamp: Date.now(),
      perceptualHash: 'linux-phash-' + buffer.length
    };
  }

  public async captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }> {
    const res = await this.executor('xdotool', ['getactivewindow', 'getwindowname']);
    const title = res.stdout.trim() || 'Desktop';
    const windowInfo: WindowInfo = {
      id: 'x11-win-1',
      title,
      ownerProcess: 'x11-app',
      bounds: { ymin: 0, xmin: 0, ymax: 1080, xmax: 1920 },
      isFocused: true
    };
    const capture = await this.captureScreen(windowInfo.bounds);
    return { capture, window: windowInfo };
  }

  public async listWindows(): Promise<WindowInfo[]> {
    const res = await this.executor('wmctrl', ['-l']);
    const lines = res.stdout.split('\n').filter(Boolean);
    return lines.map((l, idx) => {
      const parts = l.split(/\s+/);
      const id = parts[0] || `win-${idx}`;
      const title = parts.slice(3).join(' ') || 'Window ' + idx;
      return {
        id,
        title,
        ownerProcess: 'x11-process',
        bounds: { ymin: 0, xmin: 0, ymax: 1080, xmax: 1920 },
        isFocused: idx === 0
      };
    });
  }

  public async focusWindow(windowId: string): Promise<boolean> {
    const res = await this.executor('xdotool', ['windowactivate', windowId]);
    return res.exitCode === 0;
  }

  public async executeAction(action: ActionPrimitive): Promise<void> {
    switch (action.type) {
      case 'mouse_move':
        await this.executor('xdotool', ['mousemove', String(action.x), String(action.y)]);
        break;
      case 'mouse_click':
        const btnMap = { left: '1', middle: '2', right: '3' };
        const clickArgs = ['click', '--repeat', String(action.count), btnMap[action.button]];
        if (action.x !== undefined && action.y !== undefined) {
          await this.executor('xdotool', ['mousemove', String(action.x), String(action.y)]);
        }
        await this.executor('xdotool', clickArgs);
        break;
      case 'key_type_text':
        await this.executor('xdotool', ['type', '--delay', String(action.delayMs || 12), action.text]);
        break;
      case 'key_press':
        const combo = [...(action.modifiers || []), action.key].join('+');
        await this.executor('xdotool', ['key', combo]);
        break;
      case 'wait':
        await new Promise((resolve) => setTimeout(resolve, action.durationMs));
        break;
    }
  }

  public async launchApplication(appIdentifier: string, args: string[] = []): Promise<boolean> {
    const res = await this.executor(appIdentifier, args);
    return res.exitCode === 0;
  }

  public async closeApplication(appIdentifier: string): Promise<boolean> {
    const res = await this.executor('pkill', ['-f', appIdentifier]);
    return res.exitCode === 0;
  }
}
