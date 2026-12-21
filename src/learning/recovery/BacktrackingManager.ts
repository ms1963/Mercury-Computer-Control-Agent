import type { IOSController } from '../../os/IOSController.ts';
import type { ActionPrimitive } from '../../types/action.ts';

export interface RecoveryAttempt {
  stateId: string;
  stage: 'escape' | 'undo' | 'close_dialog' | 'navigate_root';
  actionTaken: ActionPrimitive;
  timestamp: number;
}

export interface RecoveryActionResult {
  recovered: boolean;
  stage: 'escape' | 'undo' | 'close_dialog' | 'navigate_root';
  action: ActionPrimitive;
  message: string;
}

/**
 * BacktrackingManager detects UI dead-ends and cycles, automatically executing
 * defensive recovery sequences (Escape, Undo, Dismiss modal) to restore stability.
 */
export class BacktrackingManager {
  private recentStateHistory: string[] = [];
  private maxCycleThreshold: number = 3;
  private recoveryHistory: RecoveryAttempt[] = [];

  public recordStateVisit(stateId: string): boolean {
    this.recentStateHistory.push(stateId);
    if (this.recentStateHistory.length > 10) {
      this.recentStateHistory.shift();
    }

    return this.isCycleDetected(stateId);
  }

  public isCycleDetected(stateId: string): boolean {
    const occurrences = this.recentStateHistory.filter(s => s === stateId).length;
    return occurrences >= this.maxCycleThreshold;
  }

  /**
   * Generates and executes an automatic recovery action when stuck in a dead-end.
   */
  public async executeRecovery(os: IOSController, stateId: string): Promise<RecoveryActionResult> {
    const priorAttemptsForState = this.recoveryHistory.filter(r => r.stateId === stateId).length;

    let stage: 'escape' | 'undo' | 'close_dialog' | 'navigate_root' = 'escape';
    let action: ActionPrimitive = { type: 'key_press', key: 'Escape' };
    let message = 'Executing Escape to dismiss unexpected modal or dropdown.';

    if (priorAttemptsForState === 1) {
      stage = 'undo';
      action = { type: 'key_press', key: 'z', modifiers: ['Ctrl'] };
      message = 'Executing Undo (Ctrl+Z) to reverse erroneous action.';
    } else if (priorAttemptsForState === 2) {
      stage = 'close_dialog';
      action = { type: 'key_press', key: 'F4', modifiers: ['Alt'] };
      message = 'Executing Alt+F4 to close stuck sub-dialog.';
    } else if (priorAttemptsForState >= 3) {
      stage = 'navigate_root';
      action = { type: 'key_press', key: 'Home', modifiers: ['Ctrl'] };
      message = 'Resetting viewport focus to application root.';
    }

    await os.executeAction(action);

    this.recoveryHistory.push({
      stateId,
      stage,
      actionTaken: action,
      timestamp: Date.now(),
    });

    return {
      recovered: true,
      stage,
      action,
      message,
    };
  }

  public reset(): void {
    this.recentStateHistory = [];
    this.recoveryHistory = [];
  }
}
