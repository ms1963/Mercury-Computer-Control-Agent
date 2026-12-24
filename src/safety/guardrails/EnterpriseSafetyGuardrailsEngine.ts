import { describeAction } from '../../types/describeAction.ts';
import type { ActionPrimitive } from '../../types/action.ts';
import { PIIScanner, type PIIFinding } from './PIIScanner.ts';
import { InjectionDetector, type InjectionThreat } from './InjectionDetector.ts';
import { RiskClassifier, type ActivityRiskAssessment, type DangerCategory } from './RiskClassifier.ts';
import { AuditLogger } from '../AuditLogger.ts';

export interface UserApprovalRequest {
  requestId: string;
  timestamp: number;
  category?: DangerCategory;
  reason: string;
  action: ActionPrimitive;
  context?: { windowTitle?: string; targetElementLabel?: string };
}

export type UserApprovalHandler = (request: UserApprovalRequest) => Promise<boolean>;

export interface GuardrailActionDecision {
  allowed: boolean;
  status: 'SAFE' | 'APPROVED' | 'DENIED' | 'BLOCKED_CRITICAL' | 'BLOCKED_INJECTION';
  assessment: ActivityRiskAssessment;
  piiRedacted: boolean;
  sanitizedAction: ActionPrimitive;
  approvalRequestId?: string;
  userApproved?: boolean;
  reason: string;
}

export interface PerceptionGuardrailResult {
  sanitizedText: string;
  piiDetected: boolean;
  piiFindings: PIIFinding[];
  injectionThreatsDetected: boolean;
  injectionThreats: InjectionThreat[];
}

/**
 * EnterpriseSafetyGuardrailsEngine is MCCA's unified safety, security, and integrity gatekeeper.
 * - Recognizes potentially dangerous activities (file destruction, escalation, financial operations).
 * - Enforces explicit user approval protocol before proceeding with dangerous tasks.
 * - Detects and redacts all forms of PII (SSNs, credit cards, credentials, tokens) across perceptions and actions.
 * - Neutralizes Prompt Injections and blocks Command Injections before execution.
 * - Logs all security decisions in the signed, hash-chained AuditLogger.
 */
export class EnterpriseSafetyGuardrailsEngine {
  private piiScanner: PIIScanner;
  private injectionDetector: InjectionDetector;
  private riskClassifier: RiskClassifier;
  private auditLogger: AuditLogger;
  private approvalHandler: UserApprovalHandler;


  constructor(options?: {
    piiScanner?: PIIScanner;
    injectionDetector?: InjectionDetector;
    riskClassifier?: RiskClassifier;
    auditLogger?: AuditLogger;
    approvalHandler?: UserApprovalHandler;
  }) {
    this.piiScanner = options?.piiScanner || new PIIScanner();
    this.injectionDetector = options?.injectionDetector || new InjectionDetector();
    this.riskClassifier = options?.riskClassifier || new RiskClassifier();
    this.auditLogger = options?.auditLogger || new AuditLogger();

    // Default approval handler: auto-rejects if not explicitly configured or hooks into CLI/UI
    this.approvalHandler = options?.approvalHandler || (async (req) => {
      console.warn(`[MCCA Guardrails] User approval required for dangerous action (${req.category}): ${req.reason}`);
      return false; // Safe default
    });
  }

  public setApprovalHandler(handler: UserApprovalHandler): void {
    this.approvalHandler = handler;
  }

  /**
   * Asks the operator to approve a whole goal or another non-primitive operation.
   * Uses the configured approval handler (default: deny) and records the decision in the audit log.
   */
  public async requestApproval(req: { reason: string; category?: DangerCategory; action?: ActionPrimitive }): Promise<boolean> {
    const request: UserApprovalRequest = {
      requestId: `appr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      category: req.category,
      reason: req.reason,
      action: req.action || { type: 'wait', durationMs: 0 },
    };
    const approved = await this.approvalHandler(request);
    this.auditLogger.log(approved ? 'GOAL_APPROVED' : 'GOAL_DENIED', { requestId: request.requestId, reason: req.reason });
    return approved;
  }

  public getPIIScanner(): PIIScanner {
    return this.piiScanner;
  }

  public getInjectionDetector(): InjectionDetector {
    return this.injectionDetector;
  }

  public getRiskClassifier(): RiskClassifier {
    return this.riskClassifier;
  }

  public getAuditLogger(): AuditLogger {
    return this.auditLogger;
  }

  /**
   * Evaluates an outgoing action against PII leakage, injection threats, and dangerous activities.
   */
  public async evaluateAction(
    action: ActionPrimitive,
    context?: { windowTitle?: string; targetElementLabel?: string }
  ): Promise<GuardrailActionDecision> {
    let sanitizedAction = { ...action };
    let piiRedacted = false;

    // 1. Check for command injections and prompt injections in typed text
    if (action.type === 'key_type_text') {
      const injectionResult = this.injectionDetector.inspect(action.text);
      if (injectionResult.hasThreat) {
        const threatSummary = injectionResult.threats.map(t => `${t.type}: ${t.description}`).join('; ');
        this.auditLogger.log('ACTION_BLOCKED', {
          reason: `Injection threat detected in action text: ${threatSummary}`,
          action: describeAction(action),
          threats: injectionResult.threats.map((t) => ({ type: t.type, description: t.description })),
        });

        return {
          allowed: false,
          status: 'BLOCKED_INJECTION',
          assessment: {
            riskLevel: 'CRITICAL_BLOCKED',
            reason: `Malicious injection payload identified: ${threatSummary}`,
            recommendedAction: 'ABORT_AND_ALERT',
          },
          piiRedacted: false,
          sanitizedAction,
          reason: `Blocked by Guardrails: ${threatSummary}`,
        };
      }

      // 2. Scan and redact PII in typed text if present
      const piiResult = this.piiScanner.redact(action.text);
      if (piiResult.findingsCount > 0) {
        piiRedacted = true;
        sanitizedAction = {
          ...action,
          text: piiResult.redactedText,
        };
        this.auditLogger.log('SECURITY_ALERT', {
          reason: `PII redacted from outbound action text (${piiResult.findingsCount} instance(s))`,
          findings: piiResult.findings.map(f => f.type),
        });
      }
    }

    // 3. Classify activity safety and security risk
    const assessment = this.riskClassifier.assess(sanitizedAction, context);

    // 3a. Critical Blocked Actions
    if (assessment.riskLevel === 'CRITICAL_BLOCKED') {
      this.auditLogger.log('ACTION_BLOCKED', {
        reason: assessment.reason,
        action: describeAction(sanitizedAction),
        category: assessment.category,
      });

      return {
        allowed: false,
        status: 'BLOCKED_CRITICAL',
        assessment,
        piiRedacted,
        sanitizedAction,
        reason: `Blocked critical dangerous action: ${assessment.reason}`,
      };
    }

    // 3b. Potentially Dangerous Actions - Explicit User Approval Required
    if (assessment.riskLevel === 'REQUIRES_APPROVAL') {
      const requestId = `appr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const request: UserApprovalRequest = {
        requestId,
        timestamp: Date.now(),
        category: assessment.category,
        reason: assessment.reason,
        action: sanitizedAction,
        context,
      };


      // Dispatch to approval handler
      const approved = await this.approvalHandler(request);

      if (approved) {
        this.auditLogger.log('ACTION_APPROVED', {
          requestId,
          reason: assessment.reason,
          category: assessment.category,
          operatorDecision: 'APPROVED',
          action: describeAction(sanitizedAction),
        });

        return {
          allowed: true,
          status: 'APPROVED',
          assessment,
          piiRedacted,
          sanitizedAction,
          approvalRequestId: requestId,
          userApproved: true,
          reason: `Operator granted approval for potentially dangerous action: ${assessment.reason}`,
        };
      } else {
        this.auditLogger.log('ACTION_BLOCKED', {
          requestId,
          reason: assessment.reason,
          category: assessment.category,
          operatorDecision: 'DENIED',
          action: describeAction(sanitizedAction),
        });

        return {
          allowed: false,
          status: 'DENIED',
          assessment,
          piiRedacted,
          sanitizedAction,
          approvalRequestId: requestId,
          userApproved: false,
          reason: `Operator denied approval for dangerous action: ${assessment.reason}`,
        };
      }
    }

    // 4. Safe Action
    return {
      allowed: true,
      status: 'SAFE',
      assessment,
      piiRedacted,
      sanitizedAction,
      reason: 'Action verified safe by enterprise guardrails.',
    };
  }

  /**
   * Sanitizes perception inputs (screen OCR, document contents, clipboard text)
   * by masking all PII and neutralizing indirect prompt injections.
   */
  public sanitizePerception(rawText: string): PerceptionGuardrailResult {
    // 1. Neutralize Prompt Injections
    const injection = this.injectionDetector.inspect(rawText);

    // 2. Redact PII from text
    const pii = this.piiScanner.redact(injection.sanitizedText);

    if (injection.hasThreat || pii.findingsCount > 0) {
      this.auditLogger.log('SECURITY_ALERT', {
        reason: 'Perception input sanitized by guardrails',
        piiRedacted: pii.findingsCount,
        injectionThreats: injection.threats.length,
      });
    }

    return {
      sanitizedText: pii.redactedText,
      piiDetected: pii.findingsCount > 0,
      piiFindings: pii.findings,
      injectionThreatsDetected: injection.hasThreat,
      injectionThreats: injection.threats,
    };
  }
}
