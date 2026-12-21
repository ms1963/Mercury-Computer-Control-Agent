import type { UseCasePlaybook } from './ProactiveWorkflowSynthesizer.ts';
import type { AppSemanticMap } from './ProactiveAppCartographer.ts';

export interface StepVerificationCheck {
  stepNumber: number;
  passed: boolean;
  notes: string;
}

export interface PlaybookVerificationReport {
  playbookId: string;
  isFullyVerified: boolean;
  passedStepsCount: number;
  totalStepsCount: number;
  updatedConfidenceScore: number;
  stepChecks: StepVerificationCheck[];
}

/**
 * Proactive Playbook Verifier.
 * Benchmarks and validates synthesized use-case playbooks against live or mapped UI topologies
 * to ensure operational feasibility before autonomous execution.
 */
export class ProactivePlaybookVerifier {
  /**
   * Verifies a playbook against an application's semantic map.
   */
  public verifyPlaybook(playbook: UseCasePlaybook, appMap: AppSemanticMap): PlaybookVerificationReport {
    const stepChecks: StepVerificationCheck[] = [];
    let passedCount = 0;

    const availableLabels = new Set(
      appMap.discoveredAffordances.map(a => a.label.toLowerCase())
    );

    for (const step of playbook.steps) {
      const target = step.targetAffordanceLabel.toLowerCase();
      // Check if exact or partial match exists in mapped affordances or generic inputs
      const exists = availableLabels.has(target) ||
        Array.from(availableLabels).some(l => l.includes(target) || target.includes(l)) ||
        target.includes('selector') ||
        target.includes('inputs');

      if (exists) {
        passedCount++;
        stepChecks.push({
          stepNumber: step.stepNumber,
          passed: true,
          notes: `Affordance '${step.targetAffordanceLabel}' confirmed reachable in ${appMap.processName}.`,
        });
      } else {
        stepChecks.push({
          stepNumber: step.stepNumber,
          passed: false,
          notes: `Affordance '${step.targetAffordanceLabel}' not found in current UI topology.`,
        });
      }
    }

    const isFullyVerified = passedCount === playbook.steps.length;
    const updatedConfidenceScore = Math.round((passedCount / playbook.steps.length) * 100) / 100;

    return {
      playbookId: playbook.playbookId,
      isFullyVerified,
      passedStepsCount: passedCount,
      totalStepsCount: playbook.steps.length,
      updatedConfidenceScore,
      stepChecks,
    };
  }
}
