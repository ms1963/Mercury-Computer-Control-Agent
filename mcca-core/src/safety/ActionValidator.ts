import type { ActionPrimitive, ActionRiskAssessment } from '../types/action.ts';
import { EnterpriseSafetyGuardrailsEngine } from './guardrails/EnterpriseSafetyGuardrailsEngine.ts';

export class ActionValidator {
  private guardrailsEngine: EnterpriseSafetyGuardrailsEngine;

  constructor(guardrailsEngine?: EnterpriseSafetyGuardrailsEngine) {
    this.guardrailsEngine = guardrailsEngine || new EnterpriseSafetyGuardrailsEngine();
  }

  public getGuardrailsEngine(): EnterpriseSafetyGuardrailsEngine {
    return this.guardrailsEngine;
  }

  public assessRisk(action: ActionPrimitive, context?: { windowTitle?: string; targetElementLabel?: string }): ActionRiskAssessment {
    // 1. Check for injection threat
    if (action.type === 'key_type_text') {
      const injection = this.guardrailsEngine.getInjectionDetector().inspect(action.text);
      if (injection.hasThreat) {
        return {
          riskLevel: 'blocked',
          reason: `Potentially destructive or malicious injection detected: ${injection.threats[0]?.description || 'Malicious payload'}`,
        };
      }
    }

    // 2. Assess via RiskClassifier
    const risk = this.guardrailsEngine.getRiskClassifier().assess(action, context);
    if (risk.riskLevel === 'CRITICAL_BLOCKED') {
      return {
        riskLevel: 'blocked',
        reason: risk.reason,
      };
    }

    if (risk.riskLevel === 'REQUIRES_APPROVAL') {
      return {
        riskLevel: 'needs_confirmation',
        reason: risk.reason,
      };
    }

    return { riskLevel: 'safe', reason: 'Routine UI action verified by guardrails.' };
  }

  public async requestUserApproval(action: ActionPrimitive, context?: { windowTitle?: string; targetElementLabel?: string }): Promise<boolean> {
    const decision = await this.guardrailsEngine.evaluateAction(action, context);
    return decision.allowed;
  }
}
