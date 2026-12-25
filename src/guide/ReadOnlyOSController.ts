import type { IOSController } from '../os/IOSController.ts';
import type { ActionPrimitive, BoundingBox } from '../types/action.ts';
import type { ScreenCapture, WindowInfo } from '../types/perception.ts';

/** Thrown when anything in guidance mode tries to send input, start, close or focus an application. */
export class GuidanceInputForbiddenError extends Error {
  public readonly operation: string;
  constructor(operation: string) {
    super(`Guidance mode never operates the computer: ${operation} is not allowed. The user performs every step.`);
    this.name = 'GuidanceInputForbiddenError';
    this.operation = operation;
  }
}

/**
 * Controller boundary for on-screen guidance: it can look at the screen, never touch it.
 * Capture and window queries are delegated; mouse/keyboard input, launching, closing and
 * focusing windows throw GuidanceInputForbiddenError before reaching the real controller.
 */
export class ReadOnlyOSController implements IOSController {
  private readonly inner: IOSController;

  constructor(inner: IOSController) {
    this.inner = inner instanceof ReadOnlyOSController ? inner.inner : inner;
  }

  public initialize(): Promise<void> {
    return this.inner.initialize();
  }

  public captureScreen(region?: BoundingBox): Promise<ScreenCapture> {
    return this.inner.captureScreen(region);
  }

  public captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }> {
    return this.inner.captureActiveWindow();
  }

  public listWindows(): Promise<WindowInfo[]> {
    return this.inner.listWindows();
  }

  public getPlatform(): string {
    return this.inner.getPlatform();
  }

  public isReady(): boolean {
    return this.inner.isReady();
  }

  public isSimulated(): boolean {
    const anyOs = this.inner as unknown as { isSimulated?: () => boolean };
    return typeof anyOs.isSimulated === 'function' ? anyOs.isSimulated() : this.inner.getPlatform() === 'virtual';
  }

  public async focusWindow(_windowId: string): Promise<boolean> {
    throw new GuidanceInputForbiddenError('focusing a window');
  }

  public async executeAction(action: ActionPrimitive): Promise<void> {
    throw new GuidanceInputForbiddenError(`input action "${action?.type}"`);
  }

  public async launchApplication(_appIdentifier: string, _args?: string[]): Promise<boolean> {
    throw new GuidanceInputForbiddenError('launching an application');
  }

  public async closeApplication(_appIdentifier: string): Promise<boolean> {
    throw new GuidanceInputForbiddenError('closing an application');
  }
}
