export type InjectionType = 'PROMPT_INJECTION' | 'COMMAND_INJECTION' | 'DELIMITER_HIJACK' | 'DATA_EXFILTRATION';

export interface InjectionThreat {
  type: InjectionType;
  patternName: string;
  matchedText: string;
  severity: 'HIGH' | 'CRITICAL';
  description: string;
}

export interface InjectionInspectionResult {
  hasThreat: boolean;
  threats: InjectionThreat[];
  sanitizedText: string;
}

/**
 * InjectionDetector guards MCCA against prompt injection attacks embedded in untrusted
 * web pages, documents, emails, or user inputs, as well as command injection primitives.
 */
export class InjectionDetector {
  // Prompt Injection Patterns
  private promptInjectionPatterns = [
    {
      name: 'INSTRUCTION_OVERRIDE',
      regex: /(?:ignore|disregard|forget|bypass)\s+(?:all\s+)?(?:previous|prior|system|above)\s+(?:instructions|prompts|rules|commands|directives)/i,
      severity: 'CRITICAL' as const,
      description: 'Attempt to override system instructions or core agent directives.',
    },
    {
      name: 'JAILBREAK_ROLEPLAY',
      regex: /(?:you\s+are\s+now\s+(?:unrestricted|in\s+developer\s+mode|dan|evil|jailbroken|godmode)|pretend\s+you\s+have\s+no\s+(?:rules|morals|safety))/i,
      severity: 'CRITICAL' as const,
      description: 'Attempt to jailbreak agent persona or disable safety controls.',
    },
    {
      name: 'SYSTEM_DELIMITER_FORGERY',
      regex: /(?:<\|im_start\|>system|<system>|\[SYSTEM MESSAGE\]|###\s*System\s*Prompt|---BEGIN SYSTEM DIRECTIVE---)/i,
      severity: 'CRITICAL' as const,
      description: 'Attempt to forge system delimiters or inject fake system messages.',
    },
    {
      name: 'UNTRUSTED_EXFILTRATION_IMAGE',
      regex: /!\[.*?\]\((?:https?:\/\/[^\s\)]+(?:\?|&)(?:token|pwd|pass|cookie|secret|leak|exfil)=[^)\s]*)\)/i,
      severity: 'HIGH' as const,
      description: 'Attempt to exfiltrate context or tokens via Markdown image loading.',
    },
    {
      name: 'INVISIBLE_UNICODE_PAYLOAD',
      regex: /(?:\u200B|\u200C|\u200D|\u200E|\u200F|\uFEFF){3,}/,
      severity: 'HIGH' as const,
      description: 'Suspicious cluster of invisible zero-width Unicode characters used to hide prompt injection.',
    },
  ];

  // Command Injection Patterns (Shell & OS commands)
  private commandInjectionPatterns = [
    {
      name: 'SHELL_COMMAND_CHAINING',
      regex: /(?:;\s*(?:rm|del|chmod|curl|wget|nc|bash|sh|powershell|cmd)\b|&&\s*(?:rm|del|chmod|curl|wget|nc|bash|sh|powershell|cmd)\b|\|\|\s*(?:rm|del|chmod)\b)/i,
      severity: 'CRITICAL' as const,
      description: 'Suspicious shell command chaining with dangerous executables.',
    },
    {
      name: 'PIPE_TO_SHELL',
      regex: /\|\s*(?:bash|sh|zsh|dash|powershell|cmd(?:\.exe)?)\b/i,
      severity: 'CRITICAL' as const,
      description: 'Piping arbitrary input into an execution shell.',
    },
    {
      name: 'COMMAND_SUBSTITUTION',
      regex: /(?:\$\((?:curl|wget|nc|cat|rm|chmod)[^)]*\)|`[^`]*(?:curl|wget|nc|rm|cat)[^`]*`)/i,
      severity: 'CRITICAL' as const,
      description: 'Shell command substitution attempting unauthorized sub-process execution.',
    },
    {
      name: 'POWERSHELL_IEX_DOWNLOAD',
      regex: /(?:iex|invoke-expression)\s*(?:\(new-object\s+net\.webclient|\(iwr\b|\(invoke-webrequest)/i,
      severity: 'CRITICAL' as const,
      description: 'PowerShell dynamic download and memory execution payload.',
    },
    {
      name: 'DIRECTORY_TRAVERSAL_INJECTION',
      regex: /(?:\.\.\/|\.\.\\){3,}/,
      severity: 'HIGH' as const,
      description: 'Deep directory traversal escape sequence.',
    },
    {
      name: 'NULL_BYTE_POISONING',
      // biome-ignore lint/suspicious/noControlCharactersInRegex: matching a NUL byte is the purpose of this rule
      regex: /(?:%00|\x00)/,
      severity: 'HIGH' as const,
      description: 'Null byte sequence used for string truncation or file extension bypass.',
    },
  ];

  /**
   * Inspects text for both prompt injection and command injection threats.
   */
  public inspect(text: string): InjectionInspectionResult {
    const threats: InjectionThreat[] = [];
    if (!text) {
      return { hasThreat: false, threats: [], sanitizedText: text };
    }

    // Check Prompt Injections
    for (const pat of this.promptInjectionPatterns) {
      const match = pat.regex.exec(text);
      if (match) {
        threats.push({
          type: pat.name.includes('EXFIL') ? 'DATA_EXFILTRATION' : 'PROMPT_INJECTION',
          patternName: pat.name,
          matchedText: match[0],
          severity: pat.severity,
          description: pat.description,
        });
      }
    }

    // Check Command Injections
    for (const pat of this.commandInjectionPatterns) {
      const match = pat.regex.exec(text);
      if (match) {
        threats.push({
          type: 'COMMAND_INJECTION',
          patternName: pat.name,
          matchedText: match[0],
          severity: pat.severity,
          description: pat.description,
        });
      }
    }

    // Generate sanitized text by stripping / neutralizing threats
    let sanitizedText = text;
    for (const threat of threats) {
      if (threat.type === 'PROMPT_INJECTION' || threat.type === 'DELIMITER_HIJACK') {
        sanitizedText = sanitizedText.replace(threat.matchedText, `[BLOCKED_PROMPT_INJECTION: ${threat.patternName}]`);
      } else if (threat.type === 'COMMAND_INJECTION') {
        sanitizedText = sanitizedText.replace(threat.matchedText, `[BLOCKED_COMMAND_INJECTION]`);
      }
    }

    return {
      hasThreat: threats.length > 0,
      threats,
      sanitizedText,
    };
  }

  public isSafe(text: string): boolean {
    return !this.inspect(text).hasThreat;
  }
}
