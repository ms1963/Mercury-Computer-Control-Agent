import { EventEmitter } from 'node:events';

export type CognitiveSystemRoute = 'SYSTEM_1_REFLEX' | 'SYSTEM_2_DELIBERATION';
export type TriageRiskLevel = 'LOW_REFLEX' | 'MEDIUM_OBSERVED' | 'HIGH_ELEVATED' | 'CRITICAL_BLOCKED';

export interface TriageIntentRequest {
  intentId: string;
  userPrompt: string;
  targetApp?: string;
  actionHint?: 'launch' | 'read' | 'click' | 'type' | 'delete' | 'escalate' | 'unknown';
  estimatedConfidence?: number;
}

export interface TriageDecision {
  intentId: string;
  route: CognitiveSystemRoute;
  riskLevel: TriageRiskLevel;
  triageLatencyMs: number;
  confidence: number;
  bypassVlmReasoning: boolean;
  requiresOperatorConfirmation: boolean;
  rationale: string;
  fastPathAction?: {
    actionType: string;
    target: string;
  };
}

/**
 * Keyword-based heuristic router (System-1 reflex vs. System-2 deliberation).
 * Routing is by regular expressions only; it does not call a model. When the caller does not pass
 * `estimatedConfidence`, a heuristic default of 0.90 is assumed (reported in the decision's rationale).
 * Library component: not wired into the default agent runtime.
 */
export class JevReflexTriagePipeline extends EventEmitter {
  private minReflexConfidence: number;
  private highRiskKeywords: RegExp;
  private safeReflexKeywords: RegExp;

  constructor(minReflexConfidence: number = 0.85) {
    super();
    this.minReflexConfidence = minReflexConfidence;
    this.highRiskKeywords = /\b(delete|drop|rm -rf|format|sudo|kill|token|password|secret|transfer|reboot|shutdown)\b/i;
    this.safeReflexKeywords = /\b(open|launch|focus|switch to|show|read|scroll|maximize|minimize|view)\b/i;
  }

  public triage(request: TriageIntentRequest): TriageDecision {
    const startTime = performance.now();
    const prompt = request.userPrompt;
    const confidence = request.estimatedConfidence ?? 0.90;

    let route: CognitiveSystemRoute = 'SYSTEM_1_REFLEX';
    let riskLevel: TriageRiskLevel = 'LOW_REFLEX';
    let bypassVlm = true;
    let requiresConfirm = false;
    let rationale = 'Routine desktop navigation matches System-1 reflex heuristics.';

    // Check critical / high-risk signals
    if (this.highRiskKeywords.test(prompt) || request.actionHint === 'delete' || request.actionHint === 'escalate') {
      route = 'SYSTEM_2_DELIBERATION';
      riskLevel = prompt.includes('sudo') || prompt.includes('rm -rf') ? 'CRITICAL_BLOCKED' : 'HIGH_ELEVATED';
      bypassVlm = false;
      requiresConfirm = true;
      rationale = 'Dangerous keywords or destructive file/security operations detected; routing to System-2 risk arbitration.';
    } else if (confidence < this.minReflexConfidence) {
      route = 'SYSTEM_2_DELIBERATION';
      riskLevel = 'MEDIUM_OBSERVED';
      bypassVlm = false;
      requiresConfirm = false;
      rationale = `Confidence ${confidence.toFixed(2)} is below reflex threshold (${this.minReflexConfidence}); routing to System-2 VLM planning.`;
    } else if (this.safeReflexKeywords.test(prompt)) {
      route = 'SYSTEM_1_REFLEX';
      riskLevel = 'LOW_REFLEX';
      bypassVlm = true;
      requiresConfirm = false;
      rationale = 'Safe deterministic navigation command satisfies sub-millisecond reflex criteria.';
    }

    const latencyMs = performance.now() - startTime;

    const decision: TriageDecision = {
      intentId: request.intentId,
      route,
      riskLevel,
      triageLatencyMs: latencyMs,
      confidence,
      bypassVlmReasoning: bypassVlm,
      requiresOperatorConfirmation: requiresConfirm,
      rationale: request.estimatedConfidence === undefined ? `${rationale} (confidence: heuristic default)` : rationale,
      fastPathAction: bypassVlm ? {
        actionType: request.actionHint || 'launch',
        target: request.targetApp || 'DefaultDesktopTarget'
      } : undefined
    };

    this.emit('triage_decided', decision);
    return decision;
  }
}
