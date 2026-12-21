import type { ActionPrimitive, BoundingBox } from '../types/action.ts';
import type { ScreenCapture, WindowInfo } from '../types/perception.ts';

export interface IOSController {
  initialize(): Promise<void>;
  captureScreen(region?: BoundingBox): Promise<ScreenCapture>;
  captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }>;
  listWindows(): Promise<WindowInfo[]>;
  focusWindow(windowId: string): Promise<boolean>;
  executeAction(action: ActionPrimitive): Promise<void>;
  launchApplication(appIdentifier: string, args?: string[]): Promise<boolean>;
  closeApplication(appIdentifier: string): Promise<boolean>;
  getPlatform(): string;
  isReady(): boolean;
}
