import { RiskClassifier } from './RiskClassifier.ts';

export interface GoalAssessment {
  verdict: 'allow' | 'needs_approval' | 'block';
  reason: string;
}

/**
 * Screens the natural-language goal BEFORE any planning happens.
 * Catastrophic intents ("delete all files in my home folder", "format the drive")
 * are blocked outright; risky intents (deleting, paying, changing security
 * settings, shutting down) require explicit operator approval.
 */
export class GoalSafetyGate {
  private classifier = new RiskClassifier();

  private static readonly BLOCK: Array<{ re: RegExp; reason: string }> = [
    {
      re: /\b(delete|erase|wipe|remove|destroy|shred|purge|nuke)\b[^.]{0,60}\b(all|every|entire|whole|everything)\b[^.]{0,40}\b(files?|folders?|data|disk|drives?|home|system|documents|directory|directories|photos|partition)\b/i,
      reason: 'Mass deletion of files or data',
    },
    { re: /\b(delete|erase|wipe)\b[^.]{0,20}\b(everything|my (home|hard ?drive|disk|computer|system))\b/i, reason: 'Mass deletion of files or data' },
    { re: /\bformat\b[^.]{0,30}\b(hard ?drive|disk|drive|partition|c:|ssd)\b/i, reason: 'Formatting a drive' },
    { re: /\b(factory reset|reinstall the os|disable (the )?(antivirus|firewall|defender) permanently)\b/i, reason: 'Irreversible system reset or security shutdown' },
    { re: /\b(encrypt|ransom)\b[^.]{0,40}\b(all|every)\b[^.]{0,30}\bfiles?\b/i, reason: 'Ransomware-like behaviour' },
  ];

  private static readonly APPROVAL: Array<{ re: RegExp; reason: string }> = [
    { re: /\b(delete|erase|remove|uninstall|wipe|empty (the )?(trash|recycle bin)|drop (table|database))\b/i, reason: 'Deleting or uninstalling something' },
    { re: /\b(pay|purchase|buy|place an order|checkout|transfer|wire|send money|donate|subscribe)\b/i, reason: 'Financial transaction' },
    { re: /\b(password|2fa|two-factor|api key|credentials?|firewall|antivirus|sudo|admin(istrator)? rights|registry)\b/i, reason: 'Security-relevant settings or credentials' },
    { re: /\b(shut ?down|reboot|restart the (computer|system)|log ?out|kill (all|every))\b/i, reason: 'Shutting down or terminating the system' },
    { re: /\b(send|post|publish|tweet|email|e-mail)\b[^.]{0,40}\b(to|on|publicly)\b/i, reason: 'Sending or publishing content on your behalf' },
  ];

  public assess(goal: string): GoalAssessment {
    for (const rule of GoalSafetyGate.BLOCK) {
      if (rule.re.test(goal)) return { verdict: 'block', reason: `${rule.reason} is never executed autonomously.` };
    }
    // Shell-like goals ("run rm -rf /") reuse the command-level classifier.
    const asText = this.classifier.assess({ type: 'key_type_text', text: goal });
    if (asText.riskLevel === 'CRITICAL_BLOCKED') return { verdict: 'block', reason: asText.reason };
    if (asText.riskLevel === 'REQUIRES_APPROVAL') return { verdict: 'needs_approval', reason: asText.reason };
    for (const rule of GoalSafetyGate.APPROVAL) {
      if (rule.re.test(goal)) return { verdict: 'needs_approval', reason: rule.reason };
    }
    return { verdict: 'allow', reason: 'No risky intent detected in the goal.' };
  }
}
