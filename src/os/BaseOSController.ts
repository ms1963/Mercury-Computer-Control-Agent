import type { IOSController } from './IOSController.ts';
import type { ActionPrimitive, BoundingBox } from '../types/action.ts';
import type { ScreenCapture, WindowInfo } from '../types/perception.ts';

export abstract class BaseOSController implements IOSController {
  protected ready: boolean = false;

  public abstract initialize(): Promise<void>;
  public abstract captureScreen(region?: BoundingBox): Promise<ScreenCapture>;
  public abstract captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }>;
  public abstract listWindows(): Promise<WindowInfo[]>;
  public abstract focusWindow(windowId: string): Promise<boolean>;
  public abstract executeAction(action: ActionPrimitive): Promise<void>;
  public abstract launchApplication(appIdentifier: string, args?: string[]): Promise<boolean>;
  public abstract closeApplication(appIdentifier: string): Promise<boolean>;
  public abstract getPlatform(): string;

  public isReady(): boolean {
    return this.ready;
  }

  protected normalizeCoordinates(x: number, y: number, screenWidth: number, screenHeight: number): { x: number; y: number } {
    const clampedX = Math.max(0, Math.min(screenWidth, Math.round(x)));
    const clampedY = Math.max(0, Math.min(screenHeight, Math.round(y)));
    return { x: clampedX, y: clampedY };
  }
}
