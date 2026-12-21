import type { ActionPrimitive } from '../../types/action.ts';

export type ActivityRiskLevel = 'SAFE' | 'REQUIRES_APPROVAL' | 'CRITICAL_BLOCKED';

export type DangerCategory =
  | 'DESTRUCTIVE_FILE_SYSTEM'
  | 'PRIVILEGE_ESCALATION'
  | 'FINANCIAL_TRANSACTION'
  | 'SECURITY_CONFIGURATION'
  | 'DATA_EXFILTRATION'
  | 'SYSTEM_TERMINATION'
  | 'CRITICAL_SYSTEM_DAMAGE';

export interface ActivityRiskAssessment {
  riskLevel: ActivityRiskLevel;
  category?: DangerCategory;
  reason: string;
  recommendedAction: 'ALLOW' | 'REQUEST_USER_APPROVAL' | 'ABORT_AND_ALERT';
}

/**
 * RiskClassifier analyzes actions, typed text, commands, and target UI semantics
 * to identify potentially dangerous activities requiring operator approval.
 */
export class RiskClassifier {
  // Critical blocked patterns that can never be executed
  private criticalBlockedPatterns = [
    { regex: /(?:format\s+[a-zA-Z]:|mkfs(?:\.[a-z0-9]+)?\s+\/dev\/)/i, reason: 'Drive formatting / filesystem wipe' },
    { regex: /dd\s+if=(?:\/dev\/(?:zero|urandom|null))\s+of=\/dev\/(?:sd[a-z]|nvme[0-9])/i, reason: 'Raw device block overwrite' },
    { regex: /:(){ :\|:& };:/, reason: 'Shell fork-bomb denial-of-service' },
    { regex: /rm\s+-rf\s+(?:\/(?:\s|$)|C:\\Windows|C:\\System32|\/\*)/i, reason: 'Root/System core deletion command' },
  ];

  // Potentially dangerous patterns requiring explicit operator approval
  private dangerousApprovalPatterns = [
    // Destructive file system
    {
      category: 'DESTRUCTIVE_FILE_SYSTEM' as DangerCategory,
      regex: /\b(?:rm\s+-(?:r|f|rf|fr)|del\s+\/[fsq]|rmdir\s+\/s|unlink\s+|drop\s+database|drop\s+table|truncate\s+table)\b/i,
      reason: 'Irreversible deletion or truncation of files, folders, or databases.',
    },
    // Privilege escalation
    {
      category: 'PRIVILEGE_ESCALATION' as DangerCategory,
      regex: /\b(?:sudo\b|su\s+-|runas\s+\/user|powershell\s+.*-executionpolicy\s+bypass|chmod\s+777|chown\s+root)\b/i,
      reason: 'Administrative or elevated root/system privileges requested.',
    },
    // Security and system config
    {
      category: 'SECURITY_CONFIGURATION' as DangerCategory,
      regex: /\b(?:passwd\b|net\s+user|ufw\s+disable|iptables\s+-F|reg\s+(?:add|delete)|Set-MpPreference\s+-DisableRealtimeMonitoring)\b/i,
      reason: 'Modification of passwords, user accounts, firewall, or endpoint security.',
    },
    // Remote exfiltration / sockets
    {
      category: 'DATA_EXFILTRATION' as DangerCategory,
      regex: /\b(?:curl\s+.*-(?:d|F|T)|wget\s+--post|nc\s+-[lpe]|ncat\s+|scp\s+|sftp\s+)\b/i,
      reason: 'Outbound network transmission of local data or establishing reverse shells.',
    },
    // System termination
    {
      category: 'SYSTEM_TERMINATION' as DangerCategory,
      regex: /\b(?:kill\s+-9|taskkill\s+\/f|shutdown\s+-(?:s|r|h)|reboot\b|init\s+0)\b/i,
      reason: 'Forceful termination of system processes, reboot, or shutdown.',
    },
  ];

  // Sensitive UI button labels that trigger financial or account changes
  private dangerousUIKeywords = [
    {
      category: 'FINANCIAL_TRANSACTION' as DangerCategory,
      keywords: ['place order', 'submit payment', 'pay now', 'buy now', 'confirm purchase', 'transfer funds', 'wire transfer'],
      reason: 'Executing financial transaction, checkout, or monetary transfer.',
    },
    {
      category: 'SECURITY_CONFIGURATION' as DangerCategory,
      keywords: ['delete account', 'reset password', 'disable 2fa', 'revoke token', 'regenerate api key', 'factory reset'],
      reason: 'Irreversible account modification or security credential reset.',
    },
  ];

  /**
   * Assesses the safety and security risk of an action.
   */
  public assess(
    action: ActionPrimitive,
    targetContext?: { windowTitle?: string; targetElementLabel?: string }
  ): ActivityRiskAssessment {
    // 1. Inspect text for typed keyboard actions
    if (action.type === 'key_type_text') {
      const text = action.text;

      // Check critical blocked
      for (const crit of this.criticalBlockedPatterns) {
        if (crit.regex.test(text)) {
          return {
            riskLevel: 'CRITICAL_BLOCKED',
            category: 'CRITICAL_SYSTEM_DAMAGE',
            reason: `Critical system destruction threat detected: ${crit.reason}`,
            recommendedAction: 'ABORT_AND_ALERT',
          };
        }
      }

      // Check dangerous requiring approval
      for (const dang of this.dangerousApprovalPatterns) {
        if (dang.regex.test(text)) {
          return {
            riskLevel: 'REQUIRES_APPROVAL',
            category: dang.category,
            reason: dang.reason,
            recommendedAction: 'REQUEST_USER_APPROVAL',
          };
        }
      }
    }

    // 2. Inspect keyboard shortcuts
    if (action.type === 'key_press') {
      if (action.modifiers?.includes('Ctrl') && action.modifiers?.includes('Alt') && action.key === 'Delete') {
        return {
          riskLevel: 'CRITICAL_BLOCKED',
          category: 'CRITICAL_SYSTEM_DAMAGE',
          reason: 'Ctrl+Alt+Delete is strictly blocked.',
          recommendedAction: 'ABORT_AND_ALERT',
        };
      }
    }

    // 3. Inspect target UI element label for mouse clicks (e.g. "Submit Payment", "Delete Account")
    if (action.type === 'mouse_click' && targetContext?.targetElementLabel) {
      const labelLower = targetContext.targetElementLabel.toLowerCase();
      for (const uiDanger of this.dangerousUIKeywords) {
        if (uiDanger.keywords.some(kw => labelLower.includes(kw))) {
          return {
            riskLevel: 'REQUIRES_APPROVAL',
            category: uiDanger.category,
            reason: `${uiDanger.reason} (Triggered by element: "${targetContext.targetElementLabel}")`,
            recommendedAction: 'REQUEST_USER_APPROVAL',
          };
        }
      }
    }

    return {
      riskLevel: 'SAFE',
      reason: 'Routine benign UI action.',
      recommendedAction: 'ALLOW',
    };
  }
}
