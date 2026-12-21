export interface ActionSummary {
  actionType: string;
  target?: string;
  result: 'success' | 'failed' | 'retry';
  timestamp: number;
}

export interface CompactAgentContext {
  highLevelGoal: string;
  activeSubGoal: string;
  recentActions: ActionSummary[];
  completedSubGoalsCount: number;
  isLoopDetected: boolean;
}

/**
 * Hierarchical Context & Drift Prevention Manager.
 * Solves long-horizon context window bloat and error compounding by maintaining
 * an active sub-goal stack, sliding visual buffer, and cycle hash detection.
 */
export class HierarchicalContextManager {
  private highLevelGoal: string;
  private subGoalStack: string[] = [];
  private completedSubGoals: string[] = [];
  private recentActions: ActionSummary[] = [];
  private stateHashes: string[] = [];
  private maxHistory: number = 3;

  constructor(highLevelGoal: string = '') {
    this.highLevelGoal = highLevelGoal;
  }

  public setGoal(goal: string): void {
    this.highLevelGoal = goal;
  }

  public setSubGoals(subGoals: string[]): void {
    this.subGoalStack = [...subGoals];
  }

  public getActiveSubGoal(): string {
    return this.subGoalStack[0] || this.highLevelGoal || 'Execute next logical step';
  }

  public advanceSubGoal(): string | null {
    const finished = this.subGoalStack.shift();
    if (finished) {
      this.completedSubGoals.push(finished);
    }
    return this.getActiveSubGoal();
  }

  public recordAction(summary: ActionSummary, stateHash?: string): boolean {
    this.recentActions.push(summary);
    if (this.recentActions.length > this.maxHistory) {
      this.recentActions.shift();
    }

    if (stateHash) {
      this.stateHashes.push(stateHash);
      if (this.stateHashes.length > 10) {
        this.stateHashes.shift();
      }
    }

    return this.isLoopDetected();
  }

  public isLoopDetected(): boolean {
    if (this.stateHashes.length < 3) return false;
    const lastHash = this.stateHashes[this.stateHashes.length - 1];
    const duplicates = this.stateHashes.filter(h => h === lastHash).length;
    return duplicates >= 3;
  }

  public getCompactContext(): CompactAgentContext {
    return {
      highLevelGoal: this.highLevelGoal,
      activeSubGoal: this.getActiveSubGoal(),
      recentActions: [...this.recentActions],
      completedSubGoalsCount: this.completedSubGoals.length,
      isLoopDetected: this.isLoopDetected(),
    };
  }
}
