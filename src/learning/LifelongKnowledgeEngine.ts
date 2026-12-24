import { ApplicationKnowledgeGraph } from './ApplicationKnowledgeGraph.ts';
import type { AppNode, AppTransitionEdge } from './ApplicationKnowledgeGraph.ts';
import { IncrementalSkillLearner } from './IncrementalSkillLearner.ts';
import type { LearnedSkill, RawTraceItem } from './IncrementalSkillLearner.ts';
import { FastPersistentMemoryStore } from './storage/FastPersistentMemoryStore.ts';
import { StrategyFeedbackEngine } from './StrategyFeedbackEngine.ts';
import type { FeedbackSubmission, FeedbackProcessingResult } from './StrategyFeedbackEngine.ts';

export interface TaskExperience {
  taskId: string;
  appName: string;
  taskIntent: string;
  success: boolean;
  durationMs: number;
  visitedWindows: string[];
  actionsTaken: RawTraceItem[];
  parameterBindings?: Record<string, string>;
}

export interface KnowledgeRecommendation {
  recommendedSkill: LearnedSkill | null;
  navigationalPath: AppTransitionEdge[] | null;
  appConfidence: number;
  fastPathFeasible: boolean;
  preferenceWarning?: string;
}

export interface EnterpriseKnowledgeTelemetry {
  totalMasteredApps: number;
  totalKnownWindows: number;
  totalTransitions: number;
  totalReusableSkills: number;
  averageSkillConfidence: number;
  domainMasteryIndex: number;
  totalFeedbackReceived: number;
}

export class LifelongKnowledgeEngine {
  private akg: ApplicationKnowledgeGraph;
  private skillLearner: IncrementalSkillLearner;
  private memoryStore: FastPersistentMemoryStore | null;
  private feedbackEngine: StrategyFeedbackEngine;

  constructor(
    akg?: ApplicationKnowledgeGraph,
    skillLearner?: IncrementalSkillLearner,
    memoryStore?: FastPersistentMemoryStore,
    feedbackEngine?: StrategyFeedbackEngine
  ) {
    this.akg = akg || new ApplicationKnowledgeGraph();
    this.skillLearner = skillLearner || new IncrementalSkillLearner();
    this.memoryStore = memoryStore || null;
    this.feedbackEngine = feedbackEngine || new StrategyFeedbackEngine(this.skillLearner, this.memoryStore || undefined);
  }

  public getAKG(): ApplicationKnowledgeGraph {
    return this.akg;
  }

  public getSkillLearner(): IncrementalSkillLearner {
    return this.skillLearner;
  }

  public getFeedbackEngine(): StrategyFeedbackEngine {
    return this.feedbackEngine;
  }

  public async submitUserFeedback(submission: FeedbackSubmission): Promise<FeedbackProcessingResult> {
    return await this.feedbackEngine.submitFeedback(submission);
  }

  public async ingestExperience(exp: TaskExperience): Promise<void> {
    for (let i = 0; i < exp.visitedWindows.length; i++) {
      const win = exp.visitedWindows[i];
      const node = this.akg.recordState(exp.appName, win);

      if (i > 0) {
        const prevWin = exp.visitedWindows[i - 1];
        const prevNodeId = `${exp.appName.toLowerCase().replace(/\s+/g, '_')}:${prevWin.toLowerCase().replace(/\s+/g, '_')}`;
        const actionLabel = exp.actionsTaken[i - 1]?.targetSelector || 'navigate';
        this.akg.recordTransition(prevNodeId, node.id, actionLabel, exp.success, Math.round(exp.durationMs / exp.visitedWindows.length));
      }
    }

    if (exp.success && exp.actionsTaken.length > 0) {
      const existingSkill = this.skillLearner.findMatchingSkill(exp.taskIntent, exp.appName);
      if (existingSkill) {
        this.skillLearner.recordExecutionOutcome(existingSkill.id, true, exp.durationMs);
      } else {
        this.skillLearner.extractSkillFromTrace(
          exp.appName,
          exp.taskIntent.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase(),
          exp.taskIntent,
          exp.actionsTaken,
          exp.parameterBindings || {}
        );
      }
    }

    if (this.memoryStore) {
      await this.persistToMemory();
    }
  }

  public retrieveKnowledge(taskIntent: string, appName?: string, currentWindow?: string, targetWindow?: string): KnowledgeRecommendation {
    const recommendedSkill = this.skillLearner.findMatchingSkill(taskIntent, appName);
    const appConfidence = appName ? this.akg.getAppMasteryScore(appName) : 0.5;

    let navigationalPath: AppTransitionEdge[] | null = null;
    if (appName && currentWindow && targetWindow) {
      const fromId = `${appName.toLowerCase().replace(/\s+/g, '_')}:${currentWindow.toLowerCase().replace(/\s+/g, '_')}`;
      const toId = `${appName.toLowerCase().replace(/\s+/g, '_')}:${targetWindow.toLowerCase().replace(/\s+/g, '_')}`;
      navigationalPath = this.akg.findShortestPath(fromId, toId);
    }

    let fastPathFeasible = Boolean(recommendedSkill && recommendedSkill.confidence >= 0.7);
    let preferenceWarning: string | undefined = undefined;

    // Validate against operator feedback preferences
    if (appName && recommendedSkill) {
      const evalPref = this.feedbackEngine.evaluateStrategyPreference(appName, recommendedSkill.description);
      if (!evalPref.preferred) {
        fastPathFeasible = false; // Discourage execution of penalized strategies
        preferenceWarning = evalPref.warning;
      }
    }

    return {
      recommendedSkill,
      navigationalPath,
      appConfidence,
      fastPathFeasible,
      preferenceWarning,
    };
  }

  public getTelemetry(): EnterpriseKnowledgeTelemetry {
    const nodes = this.akg.getNodes();
    const edges = this.akg.getEdges();
    const skills = this.skillLearner.getSkills();

    const uniqueApps = new Set(nodes.map(n => n.appName.toLowerCase()));
    let masteredAppsCount = 0;
    for (const app of uniqueApps) {
      if (this.akg.getAppMasteryScore(app) >= 0.5) {
        masteredAppsCount++;
      }
    }

    const avgSkillConf = skills.length > 0
      ? skills.reduce((acc, s) => acc + s.confidence, 0) / skills.length
      : 0.0;

    const masteryIndex = Math.min(100, Math.round(
      (masteredAppsCount * 20) +
      (Math.min(nodes.length, 20) * 1.5) +
      (Math.min(edges.length, 30) * 1.0) +
      (avgSkillConf * 20)
    ));

    return {
      totalMasteredApps: masteredAppsCount,
      totalKnownWindows: nodes.length,
      totalTransitions: edges.length,
      totalReusableSkills: skills.length,
      averageSkillConfidence: parseFloat(avgSkillConf.toFixed(2)),
      domainMasteryIndex: masteryIndex,
      totalFeedbackReceived: this.feedbackEngine.getSubmissions().length,
    };
  }

  private async persistToMemory(): Promise<void> {
    if (!this.memoryStore) return;
    await this.memoryStore.learn({ key: 'akg:topology', namespace: 'knowledge:akg', content: 'Application knowledge graph topology', data: this.akg.toJSON(), importance: 0.9 });
    await this.memoryStore.learn({ key: 'skills:library', namespace: 'knowledge:skills', content: 'Learned skill library', data: this.skillLearner.toJSON(), importance: 0.9 });
  }

  public async loadFromMemory(): Promise<void> {
    if (!this.memoryStore) return;
    const akgData = (await this.memoryStore.remember<{ nodes: AppNode[]; edges: AppTransitionEdge[] }>('akg:topology'))?.data;
    if (akgData) {
      this.akg.fromJSON(akgData);
    }
    const skillsData = (await this.memoryStore.remember<LearnedSkill[]>('skills:library'))?.data;
    if (skillsData) {
      this.skillLearner.fromJSON(skillsData);
    }
  }
}
