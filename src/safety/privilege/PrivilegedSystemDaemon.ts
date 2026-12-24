import { EventEmitter } from 'node:events';

export type SecurePromptType = 'WINDOWS_UAC' | 'MACOS_TCC' | 'LINUX_POLKIT' | 'NONE';

export interface SecureDesktopState {
  isActive: boolean;
  promptType: SecurePromptType;
  promptTitle?: string;
  detectedAt?: number;
  sessionIsolationBypassAvailable: boolean;
}

export interface ElevatedActionCommand {
  commandId: string;
  targetSession: 'DEFAULT_USER' | 'SECURE_DESKTOP' | 'SESSION_0';
  action: 'click' | 'type' | 'key_combination' | 'dismiss_prompt';
  parameters: Record<string, any>;
}

/**
 * Detects OS secure-desktop / elevation prompts (UAC, TCC, polkit) from window titles.
 * It does NOT bypass session isolation: there is no privileged helper, so executeElevatedAction()
 * always reports success=false and the agent must request a human takeover.
 */
export class PrivilegedSystemDaemon extends EventEmitter {
  private isDaemonRunning: boolean = false;
  private currentSecureDesktopState: SecureDesktopState = {
    isActive: false,
    promptType: 'NONE',
    sessionIsolationBypassAvailable: false
  };
  private executionLog: ElevatedActionCommand[] = [];

  constructor() {
    super();
  }

  public startDaemon(): boolean {
    this.isDaemonRunning = true;
    this.emit('daemon_started', {
      privilegeLevel: process.getuid ? (process.getuid() === 0 ? 'ROOT' : 'USER') : 'ADMIN_OR_USER',
      platform: process.platform
    });
    return true;
  }

  public stopDaemon(): void {
    this.isDaemonRunning = false;
    this.emit('daemon_stopped');
  }

  public detectSecureDesktopTransition(screenTitle: string, processName?: string): SecureDesktopState {
    const lowerTitle = screenTitle.toLowerCase();
    const lowerProc = (processName || '').toLowerCase();

    let promptType: SecurePromptType = 'NONE';
    let isActive = false;

    if (lowerTitle.includes('user account control') || lowerTitle.includes('consent.exe') || lowerProc.includes('consent.exe')) {
      promptType = 'WINDOWS_UAC';
      isActive = true;
    } else if (lowerTitle.includes('wants to make changes') || lowerTitle.includes('privacy & security') || lowerTitle.includes('coreauth')) {
      promptType = 'MACOS_TCC';
      isActive = true;
    } else if (lowerTitle.includes('authentication required') || lowerTitle.includes('polkit') || lowerProc.includes('pkexec')) {
      promptType = 'LINUX_POLKIT';
      isActive = true;
    }

    this.currentSecureDesktopState = {
      isActive,
      promptType,
      promptTitle: screenTitle,
      detectedAt: isActive ? Date.now() : undefined,
      sessionIsolationBypassAvailable: false
    };

    if (isActive) {
      this.emit('secure_desktop_entered', this.currentSecureDesktopState);
    }

    return this.currentSecureDesktopState;
  }

  public async executeElevatedAction(command: ElevatedActionCommand): Promise<{ success: boolean; executedInSession: string; reason?: string }> {
    if (!this.isDaemonRunning) {
      throw new Error('PrivilegedSystemDaemon is not running.');
    }

    // MCCA does not ship a privileged helper service (Windows Session 0 / secure desktop,
    // macOS TCC, polkit agent). Acting on secure prompts is therefore NOT possible; the action is
    // recorded and reported as not executed so callers hand over to the human instead.
    this.executionLog.push(command);
    this.emit('elevated_action_rejected', command);
    return {
      success: false,
      executedInSession: 'NONE',
      reason: 'No privileged helper is installed; secure-desktop / elevation prompts must be handled by the user (HumanTakeoverManager).'
    };
  }

  public getSecureDesktopState(): SecureDesktopState {
    return { ...this.currentSecureDesktopState };
  }

  public getExecutionLog(): ElevatedActionCommand[] {
    return [...this.executionLog];
  }
}
