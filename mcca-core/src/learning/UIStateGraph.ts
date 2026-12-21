import type { ActionPrimitive } from '../types/action.ts';

export interface UIStateNode {
  stateId: string;             // Unique identifier e.g. "Word::Templates"
  appId: string;
  windowTitle: string;
  pHash: string;
  visitCount: number;
  isModal: boolean;
  discoveredAt: number;
}

export interface UITransitionEdge {
  fromStateId: string;
  actionKey: string;           // Serialized action primitive
  toStateId: string;
  probability: number;         // Transition probability P(s' | s, a)
  meanReward: number;          // Cumulative Q-value estimate
  executionCount: number;
  lastObservedAt: number;
}

export class UIStateGraph {
  private nodes = new Map<string, UIStateNode>();
  private edges: UITransitionEdge[] = [];

  public registerState(node: Omit<UIStateNode, 'visitCount' | 'discoveredAt'>): UIStateNode {
    const existing = this.nodes.get(node.stateId);
    if (existing) {
      existing.visitCount++;
      return existing;
    }

    const newNode: UIStateNode = {
      ...node,
      visitCount: 1,
      discoveredAt: Date.now(),
    };
    this.nodes.set(node.stateId, newNode);
    return newNode;
  }

  public getState(stateId: string): UIStateNode | undefined {
    return this.nodes.get(stateId);
  }

  public getAllStates(): UIStateNode[] {
    return Array.from(this.nodes.values());
  }

  public recordTransition(
    fromStateId: string,
    action: ActionPrimitive,
    toStateId: string,
    reward: number
  ): void {
    const actionKey = this.serializeAction(action);
    let edge = this.edges.find(
      e => e.fromStateId === fromStateId && e.actionKey === actionKey && e.toStateId === toStateId
    );

    if (edge) {
      edge.executionCount++;
      edge.lastObservedAt = Date.now();
      // Incremental online mean update: Q <- Q + (1/N) * (reward - Q)
      const alpha = 1.0 / edge.executionCount;
      edge.meanReward += alpha * (reward - edge.meanReward);
    } else {
      edge = {
        fromStateId,
        actionKey,
        toStateId,
        probability: 1.0,
        meanReward: reward,
        executionCount: 1,
        lastObservedAt: Date.now(),
      };
      this.edges.push(edge);
    }

    this.recalculateProbabilities(fromStateId, actionKey);
  }

  public getBestAction(stateId: string): { actionKey: string; expectedReward: number } | null {
    const candidateEdges = this.edges.filter(e => e.fromStateId === stateId);
    if (candidateEdges.length === 0) return null;

    // Pick edge with maximum mean reward
    candidateEdges.sort((a, b) => b.meanReward - a.meanReward);
    return {
      actionKey: candidateEdges[0].actionKey,
      expectedReward: candidateEdges[0].meanReward,
    };
  }

  public getTransitionsFrom(stateId: string): UITransitionEdge[] {
    return this.edges.filter(e => e.fromStateId === stateId);
  }

  public serializeAction(a: ActionPrimitive): string {
    switch (a.type) {
      case 'key_press':
        return `key:${(a.modifiers || []).sort().join('+')}:${a.key}`;
      case 'key_type_text':
        return `type:${a.text.slice(0, 10)}`;
      case 'mouse_click':
        return `click:${a.button}:${a.x ?? 0}_${a.y ?? 0}`;
      case 'mouse_move':
        return `move:${a.x}_${a.y}`;
      case 'mouse_drag':
        return `drag:${a.fromX}_${a.fromY}->${a.toX}_${a.toY}`;
      case 'mouse_scroll':
        return `scroll:${a.deltaY}`;
      case 'wait':
        return `wait:${a.durationMs}`;
      default:
        return (a as any).type || 'unknown';
    }
  }

  private recalculateProbabilities(fromStateId: string, actionKey: string): void {
    const relevantEdges = this.edges.filter(
      e => e.fromStateId === fromStateId && e.actionKey === actionKey
    );
    const totalExecutions = relevantEdges.reduce((acc, e) => acc + e.executionCount, 0);
    if (totalExecutions > 0) {
      for (const edge of relevantEdges) {
        edge.probability = edge.executionCount / totalExecutions;
      }
    }
  }
}
