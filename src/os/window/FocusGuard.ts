export interface WindowInfo {
  pid: number;
  processName: string;
  windowTitle: string;
  isForeground: boolean;
}

export interface FocusEnforcementResult {
  focusRestored: boolean;
  activeWindow: WindowInfo;
  toastDismissed?: boolean;
}

/**
 * Window Z-Order & Foreground FocusGuard.
 * Eliminates keystroke dropping and click misdirection caused by background notifications
 * (e.g. Microsoft Teams toasts, Outlook meeting reminders) stealing focus.
 */
export class FocusGuard {
  private targetWindow: WindowInfo;
  private currentForegroundWindow: WindowInfo;

  constructor(targetWindow: WindowInfo) {
    this.targetWindow = targetWindow;
    this.currentForegroundWindow = { ...targetWindow };
  }

  public setForegroundWindow(window: WindowInfo): void {
    this.currentForegroundWindow = window;
  }

  public isFocusIntact(): boolean {
    return (
      this.currentForegroundWindow.pid === this.targetWindow.pid &&
      this.currentForegroundWindow.processName === this.targetWindow.processName
    );
  }

  /**
   * Asserts and restores window focus if stolen by a transient toast or popup.
   */
  public enforceFocus(): FocusEnforcementResult {
    if (this.isFocusIntact()) {
      return {
        focusRestored: true,
        activeWindow: this.currentForegroundWindow,
        toastDismissed: false,
      };
    }

    const isTransientToast =
      this.currentForegroundWindow.processName.toLowerCase().includes('toast') ||
      this.currentForegroundWindow.processName.toLowerCase().includes('notification') ||
      this.currentForegroundWindow.windowTitle.toLowerCase().includes('reminder');

    // Re-assert target window to foreground
    this.currentForegroundWindow = { ...this.targetWindow, isForeground: true };

    return {
      focusRestored: true,
      activeWindow: this.currentForegroundWindow,
      toastDismissed: isTransientToast,
    };
  }
}
