import { FastPersistentMemoryStore } from './storage/FastPersistentMemoryStore.ts';
import { IncrementalSkillLearner } from './IncrementalSkillLearner.ts';

export type FeedbackRating = 'thumbs_up' | 'thumbs_down';

export interface FeedbackSubmission {
  id?: string;
  taskId: string;
  appName: string;
  strategyId: string;
  rating: FeedbackRating;
  reason?: string;
  timestamp?: number;
}

export interface LearnedPreferenceRule {
  id: string;
  appName: string;
  ruleType: 'encourage' | 'discourage' | 'avoid_target';
  pattern: string;
  explanation?: string;
  weight: number;
  createdAt: number;
}

export interface FeedbackProcessingResult {
  submissionId: string;
  rating: FeedbackRating;
  strategyId: string;
  newConfidence: number;
  extractedRule?: LearnedPreferenceRule;
  encouraged: boolean;
}

/**
 * Strategy Feedback Engine.
 * Ingests optional human thumbs-up / thumbs-down evaluations with optional user rationales,
 * reinforcing successful workflows and discouraging disfavored behaviors.
 */
export class StrategyFeedbackEngine {
  private feedbackSubmissions: Map<string, FeedbackSubmission> = new Map();
  private preferenceRules: Map<string, LearnedPreferenceRule> = new Map();
  private strategyMultipliers: Map<string, number> = new Map();
  private skillLearner?: IncrementalSkillLearner;
  private memoryStore?: FastPersistentMemoryStore;

  constructor(skillLearner?: IncrementalSkillLearner, memoryStore?: FastPersistentMemoryStore) {
    this.skillLearner = skillLearner;
    this.memoryStore = memoryStore;
  }

  public async submitFeedback(submission: FeedbackSubmission): Promise<FeedbackProcessingResult> {
    const id = submission.id || `fb_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const fullSubmission: FeedbackSubmission = {
      ...submission,
      id,
      timestamp: submission.timestamp || Date.now(),
    };

    this.feedbackSubmissions.set(id, fullSubmission);

    const isThumbsUp = fullSubmission.rating === 'thumbs_up';
    let currentMultiplier = this.strategyMultipliers.get(fullSubmission.strategyId) ?? 1.0;

    if (isThumbsUp) {
      currentMultiplier = Math.min(1.5, currentMultiplier + 0.25);
    } else {
      currentMultiplier = Math.max(0.1, currentMultiplier - 0.45);
    }
    this.strategyMultipliers.set(fullSubmission.strategyId, currentMultiplier);

    let newConfidence = 0.5 * currentMultiplier;

    if (this.skillLearner) {
      const skill = this.skillLearner.getSkill(fullSubmission.strategyId);
      if (skill) {
        if (isThumbsUp) {
          skill.confidence = Math.min(1.0, parseFloat((skill.confidence + 0.15).toFixed(2)));
        } else {
          skill.confidence = Math.max(0.1, parseFloat((skill.confidence - 0.35).toFixed(2)));
        }
        newConfidence = skill.confidence;
      }
    }

    let extractedRule: LearnedPreferenceRule | undefined = undefined;
    if (fullSubmission.reason && fullSubmission.reason.trim().length > 0) {
      const ruleId = `rule_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      extractedRule = {
        id: ruleId,
        appName: fullSubmission.appName,
        ruleType: isThumbsUp ? 'encourage' : 'discourage',
        pattern: fullSubmission.reason.trim(),
        explanation: fullSubmission.reason.trim(),
        weight: isThumbsUp ? 0.8 : 0.2,
        createdAt: Date.now(),
      };
      this.preferenceRules.set(ruleId, extractedRule);
    }

    if (this.memoryStore) {
      await this.memoryStore.learn({ key: `fb:${id}`, namespace: 'preferences:feedback', content: JSON.stringify(fullSubmission), data: fullSubmission });
      if (extractedRule) {
        await this.memoryStore.learn({ key: `rule:${extractedRule.id}`, namespace: 'preferences:rules', content: JSON.stringify(extractedRule), data: extractedRule, importance: 0.8 });
      }
    }

    return {
      submissionId: id,
      rating: fullSubmission.rating,
      strategyId: fullSubmission.strategyId,
      newConfidence,
      extractedRule,
      encouraged: isThumbsUp,
    };
  }

  public evaluateStrategyPreference(appName: string, candidateAction: string): { preferred: boolean; penalty: number; warning?: string } {
    const rules = Array.from(this.preferenceRules.values()).filter(
      r => r.appName.toLowerCase() === appName.toLowerCase()
    );

    const lowerCandidate = candidateAction.toLowerCase();

    for (const rule of rules) {
      const lowerPattern = rule.pattern.toLowerCase();
      const keywords = lowerPattern.split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !['the', 'and', 'for', 'with', 'that', 'this'].includes(w));
      const matches = keywords.filter(k => lowerCandidate.includes(k));

      if (matches.length >= 1) {
        if (rule.ruleType === 'discourage') {
          return {
            preferred: false,
            penalty: 0.5,
            warning: `Discouraged by operator feedback: "${rule.explanation}"`,
          };
        } else if (rule.ruleType === 'encourage') {
          return {
            preferred: true,
            penalty: 0.0,
          };
        }
      }
    }

    return { preferred: true, penalty: 0.0 };
  }

  public getSubmissions(): FeedbackSubmission[] {
    return Array.from(this.feedbackSubmissions.values());
  }

  public getRules(): LearnedPreferenceRule[] {
    return Array.from(this.preferenceRules.values());
  }

  public getStrategyMultiplier(strategyId: string): number {
    return this.strategyMultipliers.get(strategyId) ?? 1.0;
  }
}
