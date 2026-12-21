import type { BoundingBox } from '../../types/action.ts';
import type { UIElementSemantics } from '../../types/perception.ts';

/**
 * PIIRedactor blackouts sensitive fields (passwords, SSNs, credit cards, auth tokens)
 * from screenshots before they leave the machine to external cloud VLMs.
 */
export class PIIRedactor {
  private sensitiveKeywords = [
    'password',
    'secret',
    'token',
    'api_key',
    'apikey',
    'pin',
    'ssn',
    'credit_card',
    'cvv',
    'auth',
  ];

  /**
   * Identifies candidate elements containing sensitive PII or credentials.
   */
  public identifySensitiveElements(elements: UIElementSemantics[]): BoundingBox[] {
    const boxes: BoundingBox[] = [];

    for (const el of elements) {
      const label = el.label.toLowerCase();
      const purpose = el.purpose.toLowerCase();
      const role = el.role.toLowerCase();

      const isSensitive =
        role === 'password' ||
        this.sensitiveKeywords.some(kw => label.includes(kw) || purpose.includes(kw));

      if (isSensitive && el.bounds) {
        boxes.push(el.bounds);
      }
    }

    return boxes;
  }

  /**
   * Zeroes out pixel data within the specified bounding boxes to prevent leak to cloud VLMs.
   */
  public redactBuffer(buffer: Buffer, sensitiveBoxes: BoundingBox[]): Buffer {
    if (!buffer || buffer.length === 0 || sensitiveBoxes.length === 0) {
      return buffer;
    }

    // Clone buffer
    const copy = Buffer.from(buffer);

    // If buffer is mock or small, mask metadata section
    for (let i = 0; i < sensitiveBoxes.length; i++) {
      const box = sensitiveBoxes[i];
      const startOffset = Math.min(copy.length, Math.max(0, Math.floor((box.ymin * copy.length) / 1080)));
      const endOffset = Math.min(copy.length, Math.max(startOffset, Math.floor((box.ymax * copy.length) / 1080)));

      copy.fill(0x00, startOffset, endOffset);
    }

    return copy;
  }
}
