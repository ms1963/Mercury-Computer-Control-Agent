import type { UIAffordance, AppSemanticMap } from './ProactiveAppCartographer.ts';

export type ProbeType = 'HOVER_TOOLTIP' | 'INSPECT_ACCELERATOR' | 'EXPAND_MENU' | 'OPERATOR_CLARIFICATION';

export interface ExplorationProbe {
  id: string;
  targetAffordanceId: string;
  probeType: ProbeType;
  actionSequence: Array<{ action: 'move' | 'hover' | 'keypress' | 'wait'; value?: string; coords?: { x: number; y: number } }>;
  estimatedInfoGain: number; // 0.0 to 1.0
  clarificationPrompt?: string;
}

export interface ExplorationPlan {
  appId: string;
  uncertaintyScore: number; // 0.0 (fully known) to 1.0 (completely unfamiliar)
  scheduledProbes: ExplorationProbe[];
  operatorQueries: string[];
}

/**
 * Active Exploration Planner with Epistemic Uncertainty Estimation.
 * Formulates non-destructive, curiosity-driven micro-probes to uncover unknown application
 * controls and use cases without disrupting human operator workflows.
 */
export class ActiveExplorationPlanner {
  private visitedAffordances: Set<string> = new Set();

  /**
   * Plans active exploration probes for an application's semantic map.
   */
  public planExploration(appMap: AppSemanticMap): ExplorationPlan {
    const unvisited = appMap.discoveredAffordances.filter(a => !this.visitedAffordances.has(a.id));
    const totalCount = appMap.discoveredAffordances.length;
    const uncertaintyScore = totalCount > 0 ? Math.round((unvisited.length / totalCount) * 100) / 100 : 0.0;

    const scheduledProbes: ExplorationProbe[] = [];
    const operatorQueries: string[] = [];

    for (const aff of unvisited) {
      if (aff.isDestructive) {
        // High risk: requires operator clearance
        operatorQueries.push(`Found destructive action '${aff.label}'. Clarification needed before testing.`);
        continue;
      }

      // Safe non-destructive probes
      if (aff.role === 'button' || aff.role === 'dialog_trigger') {
        scheduledProbes.push({
          id: `probe_${aff.id}_hover`,
          targetAffordanceId: aff.id,
          probeType: 'HOVER_TOOLTIP',
          actionSequence: [
            { action: 'move', coords: { x: aff.boundingBox.x + aff.boundingBox.width / 2, y: aff.boundingBox.y + aff.boundingBox.height / 2 } },
            { action: 'wait', value: '300ms' },
          ],
          estimatedInfoGain: 0.65,
        });
      } else if (aff.role === 'menu_item') {
        scheduledProbes.push({
          id: `probe_${aff.id}_menu`,
          targetAffordanceId: aff.id,
          probeType: 'EXPAND_MENU',
          actionSequence: [
            { action: 'move', coords: { x: aff.boundingBox.x + aff.boundingBox.width / 2, y: aff.boundingBox.y + aff.boundingBox.height / 2 } },
            { action: 'hover' },
            { action: 'wait', value: '200ms' },
            { action: 'keypress', value: 'Escape' }, // safely dismiss preview
          ],
          estimatedInfoGain: 0.85,
        });
      }
    }

    return {
      appId: appMap.appId,
      uncertaintyScore,
      scheduledProbes,
      operatorQueries,
    };
  }

  /**
   * Records that an affordance has been successfully explored.
   */
  public markAffordanceExplored(affordanceId: string): void {
    this.visitedAffordances.add(affordanceId);
  }

  public isExplored(affordanceId: string): boolean {
    return this.visitedAffordances.has(affordanceId);
  }

  public getExplorationCoverage(appMap: AppSemanticMap): number {
    const total = appMap.discoveredAffordances.length;
    if (total === 0) return 1.0;
    let explored = 0;
    for (const aff of appMap.discoveredAffordances) {
      if (this.visitedAffordances.has(aff.id)) explored++;
    }
    return Math.round((explored / total) * 100) / 100;
  }
}
