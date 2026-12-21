export type VisualOutcome = 'NO_CHANGE' | 'MICRO_CHANGE' | 'STATE_TRANSITION' | 'POTENTIAL_ERROR';

export interface VerificationAuditResult {
  outcome: VisualOutcome;
  diffRatio: number;
  isActionVerified: boolean;
  notes: string;
}

/**
 * Visual Diff Verification & Screenshot State Transition Auditor.
 * Evaluates pre- and post-action screenshots to verify that physical clicks and keystrokes
 * caused the expected visual state change rather than being silently ignored.
 */
export class VisualVerificationAuditor {
  private changeThreshold: number;

  constructor(changeThreshold: number = 0.01) {
    this.changeThreshold = changeThreshold;
  }

  /**
   * Audits state transition between pre-action and post-action screen buffers.
   */
  public auditTransition(preBuffer: Buffer, postBuffer: Buffer): VerificationAuditResult {
    if (preBuffer.equals(postBuffer)) {
      return {
        outcome: 'NO_CHANGE',
        diffRatio: 0.0,
        isActionVerified: false,
        notes: 'Screen buffer is 100% identical. Action may have missed target or was ignored.',
      };
    }

    // Sample byte differences
    let diffCount = 0;
    const sampleSize = Math.min(2000, preBuffer.length, postBuffer.length);
    const step = Math.floor(preBuffer.length / sampleSize);

    for (let i = 0; i < preBuffer.length && i < postBuffer.length; i += step) {
      if (preBuffer[i] !== postBuffer[i]) {
        diffCount++;
      }
    }

    const diffRatio = Math.round((diffCount / sampleSize) * 1000) / 1000;

    if (diffRatio < this.changeThreshold) {
      return {
        outcome: 'MICRO_CHANGE',
        diffRatio,
        isActionVerified: true,
        notes: 'Micro visual feedback detected (e.g. cursor blink, hover state or focus ring).',
      };
    }

    return {
      outcome: 'STATE_TRANSITION',
      diffRatio,
      isActionVerified: true,
      notes: `Verified visual state transition with ${Math.round(diffRatio * 100)}% visual difference.`,
    };
  }
}
