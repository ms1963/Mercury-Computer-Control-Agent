import type { ActionPrimitive } from '../../types/action.ts';
import type { SOPStep } from '../../types/task.ts';

export interface RecordedAction {
  timestamp: number;
  action: ActionPrimitive;
  windowTitle: string;
  pHash: string;
  notes?: string;
}

export interface DemonstrationSession {
  id: string;
  name: string;
  startedAt: number;
  finishedAt: number;
  totalActions: number;
  records: RecordedAction[];
}

/**
 * DemonstrationRecorder enables Learning from Demonstration (LfD) / Shadow Mode.
 * An operator performs actions on their desktop while MCCA passively records paired
 * user actions, screenshots, and active window contexts to compile golden SOP baselines.
 */
export class DemonstrationRecorder {
  private activeSession: DemonstrationSession | null = null;

  public isRecording(): boolean {
    return this.activeSession !== null;
  }

  public startSession(name: string): string {
    const id = `session-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.activeSession = {
      id,
      name,
      startedAt: Date.now(),
      finishedAt: 0,
      totalActions: 0,
      records: [],
    };
    return id;
  }

  public recordAction(
    action: ActionPrimitive,
    windowTitle: string,
    pHash: string = '0000000000000000',
    notes?: string
  ): void {
    if (!this.activeSession) return;

    this.activeSession.records.push({
      timestamp: Date.now(),
      action,
      windowTitle,
      pHash,
      notes,
    });
    this.activeSession.totalActions++;
  }

  public stopSession(): DemonstrationSession {
    if (!this.activeSession) {
      throw new Error('No active demonstration recording session to stop.');
    }

    this.activeSession.finishedAt = Date.now();
    const session = this.activeSession;
    this.activeSession = null;
    return session;
  }

  /**
   * Compiles recorded demonstration actions into executable SOP steps.
   */
  public compileToSOP(session: DemonstrationSession): SOPStep[] {
    return session.records.map((rec, idx) => ({
      stepNumber: idx + 1,
      instruction: rec.notes || `Perform ${rec.action.type} in "${rec.windowTitle}"`,
      expectedUIAnchor: rec.windowTitle,
      actionSequence: [rec.action],
    }));
  }

  public exportSessionJSON(session: DemonstrationSession): string {
    return JSON.stringify(session, null, 2);
  }

  public importSessionJSON(jsonStr: string): DemonstrationSession {
    return JSON.parse(jsonStr) as DemonstrationSession;
  }
}
