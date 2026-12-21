import type { ActionPrimitive } from '../types/action.ts';
import { UIStateGraph } from './UIStateGraph.ts';
import { AppProfiler } from './AppProfiler.ts';

export interface TrajectoryStep {
  stateId: string;
  action: ActionPrimitive;
  reward: number;
  nextStateId: string;
  isTerminal: boolean;
  timestamp: number;
}

export interface RLEngineStats {
  totalTransitions: number;
  uniqueStates: number;
  replayBufferSize: number;
  explorationRate: number;
  averageReward: number;
}

export class ReinforcementLearningEngine {
  private graph: UIStateGraph;
  private profiler: AppProfiler;
  private replayBuffer: TrajectoryStep[] = [];
  private gamma: number = 0.95;       // Temporal discount factor
  private epsilon: number = 0.15;     // Epsilon-greedy exploration rate
  private curiosityWeight: number = 0.35; // Weight of intrinsic exploration bonus

  constructor(graph?: UIStateGraph, profiler?: AppProfiler) {
    this.graph = graph || new UIStateGraph();
    this.profiler = profiler || new AppProfiler();
  }

  public getGraph(): UIStateGraph {
    return this.graph;
  }

  public getProfiler(): AppProfiler {
    return this.profiler;
  }

  /**
   * Selects action using Epsilon-Greedy policy with Curiosity Preference
   */
  public selectAction(
    currentStateId: string,
    candidateActions: ActionPrimitive[]
  ): ActionPrimitive {
    if (candidateActions.length === 0) {
      return { type: 'wait', durationMs: 100 };
    }

    // Epsilon exploration: pick randomly or least explored
    if (Math.random() < this.epsilon) {
      return candidateActions[Math.floor(Math.random() * candidateActions.length)];
    }

    // Exploitation: consult state graph Q-values
    const bestTransition = this.graph.getBestAction(currentStateId);
    if (bestTransition && bestTransition.expectedReward > 0) {
      const match = candidateActions.find(a =>
        this.graph.serializeAction(a) === bestTransition.actionKey
      );
      if (match) return match;
    }

    // Default to the first candidate action
    return candidateActions[0];
  }

  /**
   * Computes composite reward = Extrinsic Reward + Intrinsic Curiosity Bonus
   */
  public computeReward(
    extrinsicReward: number,
    nextStateVisitCount: number,
    actionFailed: boolean = false
  ): number {
    if (actionFailed) {
      return -1.0;
    }

    // Intrinsic curiosity reward: novelty bonus inversely proportional to visit count
    const intrinsicCuriosity = 1.0 / Math.sqrt(Math.max(1, nextStateVisitCount));
    return extrinsicReward + this.curiosityWeight * intrinsicCuriosity;
  }

  /**
   * Records step transition into the replay buffer and updates state graph Q-values
   */
  public recordExperience(step: Omit<TrajectoryStep, 'timestamp'>): void {
    const fullStep: TrajectoryStep = {
      ...step,
      timestamp: Date.now(),
    };

    this.replayBuffer.push(fullStep);
    if (this.replayBuffer.length > 5000) {
      this.replayBuffer.shift();
    }

    // Update Q-value / transition graph
    this.graph.recordTransition(
      fullStep.stateId,
      fullStep.action,
      fullStep.nextStateId,
      fullStep.reward
    );
  }

  /**
   * Prioritized Experience Replay batch sample for offline or batch TD-updates
   */
  public sampleReplayBuffer(batchSize: number = 32): TrajectoryStep[] {
    if (this.replayBuffer.length <= batchSize) {
      return [...this.replayBuffer];
    }

    const sample: TrajectoryStep[] = [];
    const usedIndices = new Set<number>();
    while (sample.length < batchSize && usedIndices.size < this.replayBuffer.length) {
      const idx = Math.floor(Math.random() * this.replayBuffer.length);
      if (!usedIndices.has(idx)) {
        usedIndices.add(idx);
        sample.push(this.replayBuffer[idx]);
      }
    }
    return sample;
  }

  public getStats(): RLEngineStats {
    const totalTransitions = this.replayBuffer.length;
    const avgReward =
      totalTransitions > 0
        ? this.replayBuffer.reduce((acc, s) => acc + s.reward, 0) / totalTransitions
        : 0;

    return {
      totalTransitions,
      uniqueStates: this.graph.getAllStates().length,
      replayBufferSize: this.replayBuffer.length,
      explorationRate: this.epsilon,
      averageReward: parseFloat(avgReward.toFixed(3)),
    };
  }
}
