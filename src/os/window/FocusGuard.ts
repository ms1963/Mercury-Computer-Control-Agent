import type { IOSController } from '../IOSController.ts';

export interface WindowInfo {
  /** Controller window id (needed to restore focus). */
  windowId?: string;
  pid: number;
  processName: string;
  windowTitle: string;
  isForeground: boolean;
}

export interface FocusEnforcementResult {
  /** True only if the target window is (again) in the foreground, as observed via the controller. */
  focusRestored: boolean;
  activeWindow: WindowInfo;
  /** The window that had stolen focus looked like a toast/notification/reminder (detection only; nothing is dismissed). */
  stolenByTransientPopup?: boolean;
  reason?: string;
}

/**
 * Detects focus stealing (e.g. notification toasts) and restores the target window through
 * the OS controller (`focusWindow`). Without a controller it can only report the problem.
 */
export class FocusGuard {
  private targetWindow: WindowInfo;
  private currentForegroundWindow: WindowInfo;
  private controller?: IOSController;

  constructor(targetWindow: WindowInfo, controller?: IOSController) {
    this.targetWindow = targetWindow;
    this.currentForegroundWindow = { ...targetWindow };
    this.controller = controller;
  }

  public setForegroundWindow(window: WindowInfo): void {
    this.currentForegroundWindow = window;
  }

  /** Reads the real foreground window from the controller. */
  public async refresh(): Promise<WindowInfo | null> {
    if (!this.controller) return null;
    const focused = (await this.controller.listWindows()).find(w => w.isFocused);
    if (!focused) return null;
    this.currentForegroundWindow = {
      windowId: focused.id,
      pid: Number((focused as { pid?: number }).pid ?? -1),
      processName: focused.processName || focused.ownerProcess,
      windowTitle: focused.title,
      isForeground: true,
    };
    return this.currentForegroundWindow;
  }

  public isFocusIntact(): boolean {
    const cur = this.currentForegroundWindow;
    const tgt = this.targetWindow;
    if (tgt.windowId && cur.windowId) return cur.windowId === tgt.windowId;
    return cur.pid === tgt.pid && cur.processName === tgt.processName;
  }

  public async enforceFocus(): Promise<FocusEnforcementResult> {
    if (this.controller) await this.refresh();
    if (this.isFocusIntact()) {
      return { focusRestored: true, activeWindow: this.currentForegroundWindow, stolenByTransientPopup: false };
    }
    const thief = this.currentForegroundWindow;
    const stolenByTransientPopup = /toast|notification/i.test(thief.processName) || /reminder/i.test(thief.windowTitle);

    if (!this.controller) {
      return { focusRestored: false, activeWindow: thief, stolenByTransientPopup, reason: 'No OS controller configured; cannot change focus' };
    }
    if (!this.targetWindow.windowId) {
      return { focusRestored: false, activeWindow: thief, stolenByTransientPopup, reason: 'Target window id unknown' };
    }
    const ok = await this.controller.focusWindow(this.targetWindow.windowId);
    await this.refresh();
    const restored = ok && this.isFocusIntact();
    return {
      focusRestored: restored,
      activeWindow: this.currentForegroundWindow,
      stolenByTransientPopup,
      reason: restored ? undefined : 'focusWindow did not bring the target to the foreground',
    };
  }
}
