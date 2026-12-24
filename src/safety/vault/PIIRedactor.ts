import type { BoundingBox } from '../../types/action.ts';
import type { UIElementSemantics } from '../../types/perception.ts';
import { isPng, decodePng, encodePng } from '../../perception/image/PngCodec.ts';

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
  public identifySensitiveElements(elements: Array<Pick<UIElementSemantics, 'label' | 'role'> & { purpose?: string; box?: BoundingBox; bounds?: BoundingBox; [extra: string]: unknown }>): BoundingBox[] {
    const boxes: BoundingBox[] = [];

    for (const el of elements) {
      const label = el.label.toLowerCase();
      const purpose = (el.purpose ?? '').toLowerCase();
      const role = el.role.toLowerCase();

      const isSensitive =
        role === 'password' ||
        this.sensitiveKeywords.some(kw => label.includes(kw) || purpose.includes(kw));

      const box = el.box ?? el.bounds;
      if (isSensitive && box) {
        boxes.push(box);
      }
    }

    return boxes;
  }

  /**
   * Paints the given boxes solid black in a PNG screenshot (decode -> mask RGBA -> re-encode),
   * so sensitive fields never reach a cloud VLM. Boxes are in screenshot pixel coordinates.
   * Non-PNG input cannot be masked reliably and is rejected rather than silently passed through.
   */
  public redactBuffer(buffer: Buffer, sensitiveBoxes: BoundingBox[]): Buffer {
    if (!buffer || buffer.length === 0 || sensitiveBoxes.length === 0) {
      return buffer;
    }
    if (!isPng(buffer)) {
      throw new Error('PIIRedactor.redactBuffer: only PNG screenshots can be redacted.');
    }
    const img = decodePng(buffer);
    for (const box of sensitiveBoxes) {
      const x0 = Math.max(0, Math.floor(box.xmin));
      const y0 = Math.max(0, Math.floor(box.ymin));
      const x1 = Math.min(img.width, Math.ceil(box.xmax));
      const y1 = Math.min(img.height, Math.ceil(box.ymax));
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = (y * img.width + x) * 4;
          img.data[p] = 0;
          img.data[p + 1] = 0;
          img.data[p + 2] = 0;
          img.data[p + 3] = 255;
        }
      }
    }
    return encodePng(img);
  }
}
