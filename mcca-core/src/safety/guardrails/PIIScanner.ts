export type PIIType = 
  | 'SSN'
  | 'CREDIT_CARD'
  | 'IBAN'
  | 'EMAIL'
  | 'PHONE'
  | 'API_KEY'
  | 'JWT_TOKEN'
  | 'PRIVATE_KEY'
  | 'PASSWORD';

export interface PIIFinding {
  type: PIIType;
  matchedText: string;
  index: number;
  length: number;
  confidence: number;
}

export interface PIIRedactionResult {
  originalLength: number;
  redactedText: string;
  findingsCount: number;
  findings: PIIFinding[];
}

/**
 * PIIScanner detects, masks, and redacts all Personally Identifiable Information (PII)
 * across text commands, typed input, screen OCR extractions, and outgoing prompt payloads.
 */
export class PIIScanner {
  private piiPatterns: Array<{ type: PIIType; regex: RegExp; placeholder: string }> = [
    // Private Key blocks (RSA, EC, OpenSSH, etc.)
    {
      type: 'PRIVATE_KEY',
      regex: /-----BEGIN [A-Z0-9_-]+ PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9_-]+ PRIVATE KEY-----/gi,
      placeholder: '[REDACTED_PRIVATE_KEY]',
    },
    // JWT Tokens
    {
      type: 'JWT_TOKEN',
      regex: /\beyJ[A-Za-z0-9-_]{10,}\.[A-Za-z0-9-_]{10,}\.[A-Za-z0-9-_]{10,}\b/g,
      placeholder: '[REDACTED_JWT_TOKEN]',
    },
    // API Keys (Bearer, OpenAI sk-, AWS, Slack, GitHub tokens)
    {
      type: 'API_KEY',
      regex: /\b(?:sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{36}|AKIA[0-9A-Z]{16}|bearer\s+[a-zA-Z0-9_\-\.]{20,}|api[_-]?key\s*[:=]\s*["']?[a-zA-Z0-9_\-]{16,}["']?)\b/gi,
      placeholder: '[REDACTED_API_KEY]',
    },
    // Passwords in config/key-value format
    {
      type: 'PASSWORD',
      regex: /\b(?:password|passwd|pwd|secret)\s*[:=]\s*["']?(?![a-zA-Z_\-]+\s*[:=]|\[REDACTED_)([^\s"']{6,})["']?/gi,
      placeholder: '[REDACTED_PASSWORD]',
    },
    // Social Security Numbers (US: XXX-XX-XXXX or XXX XX XXXX)
    {
      type: 'SSN',
      regex: /\b\d{3}[- ]\d{2}[- ]\d{4}\b/g,
      placeholder: '[REDACTED_SSN]',
    },
    // Credit Cards (Visa, MasterCard, Amex, Discover - with or without dashes/spaces)
    {
      type: 'CREDIT_CARD',
      regex: /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|3(?:0[0-5]|[68][0-9])[0-9]{11}|6(?:011|5[0-9]{2})[0-9]{12}|(?:2131|1800|35\d{3})\d{11}|(?:[0-9]{4}[- ]){3}[0-9]{4})\b/g,
      placeholder: '[REDACTED_CREDIT_CARD]',
    },
    // IBAN (International Bank Account Number)
    {
      type: 'IBAN',
      regex: /\b[A-Z]{2}\d{2}[A-Z0-9]{4}\d{7}([A-Z0-9]?){0,16}\b/g,
      placeholder: '[REDACTED_IBAN]',
    },
    // Email addresses
    {
      type: 'EMAIL',
      regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
      placeholder: '[REDACTED_EMAIL]',
    },
    // Phone numbers (International and National E.164-like formats)
    {
      type: 'PHONE',
      regex: /(?:\+\d{1,3}[-.\s]?(?:\(?\d{1,4}\)?[-.\s]?)?\d{2,4}[-.\s]?\d{2,4}(?:[-.\s]?\d{2,4})?|(?:\(\d{3}\)|\b\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b)/g,
      placeholder: '[REDACTED_PHONE]',
    },
  ];

  /**
   * Scans text and returns an array of detected PII entities.
   */
  public scan(text: string): PIIFinding[] {
    const findings: PIIFinding[] = [];
    if (!text) return findings;

    for (const pattern of this.piiPatterns) {
      pattern.regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.regex.exec(text)) !== null) {
        findings.push({
          type: pattern.type,
          matchedText: match[0],
          index: match.index,
          length: match[0].length,
          confidence: 0.95,
        });
      }
    }

    return findings;
  }

  /**
   * Sanitizes and redacts all PII occurrences in text with enterprise tokens.
   */
  public redact(text: string): PIIRedactionResult {
    if (!text) {
      return {
        originalLength: 0,
        redactedText: '',
        findingsCount: 0,
        findings: [],
      };
    }

    let sanitized = text;
    const findings: PIIFinding[] = [];

    for (const pattern of this.piiPatterns) {
      pattern.regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.regex.exec(text)) !== null) {
        findings.push({
          type: pattern.type,
          matchedText: match[0],
          index: match.index,
          length: match[0].length,
          confidence: 0.95,
        });
      }

      // Replace pattern matches with placeholder
      sanitized = sanitized.replace(pattern.regex, pattern.placeholder);
    }

    return {
      originalLength: text.length,
      redactedText: sanitized,
      findingsCount: findings.length,
      findings,
    };
  }

  /**
   * Quick check if text contains any PII.
   */
  public hasPII(text: string): boolean {
    if (!text) return false;
    for (const pattern of this.piiPatterns) {
      pattern.regex.lastIndex = 0;
      if (pattern.regex.test(text)) {
        return true;
      }
    }
    return false;
  }
}
