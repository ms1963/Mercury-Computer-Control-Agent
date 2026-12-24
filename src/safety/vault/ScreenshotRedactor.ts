import type { BoundingBox } from '../../types/action.ts';
import type { IOCREngine, OCROutputItem } from '../../perception/ocr/IOCREngine.ts';
import { TesseractOCRFallback } from '../../perception/ocr/TesseractOCRFallback.ts';
import { PIIScanner, type PIIType } from '../guardrails/PIIScanner.ts';
import { PIIRedactor } from './PIIRedactor.ts';

/** Masked by default: secrets and financial/identity numbers. E-mail and phone stay visible (tasks often need them). */
export const DEFAULT_REDACT_TYPES: PIIType[] = ['PRIVATE_KEY', 'JWT_TOKEN', 'API_KEY', 'PASSWORD', 'SSN', 'CREDIT_CARD', 'IBAN'];
const ALL_TYPES: PIIType[] = [...DEFAULT_REDACT_TYPES, 'EMAIL', 'PHONE'];

export interface RedactionResult {
  buffer: Buffer;
  /** Number of masked regions (words). */
  masked: number;
  types: PIIType[];
}

/**
 * Masks sensitive text in a screenshot before it is sent to a model:
 * OCR (Tesseract) -> PII patterns per text line -> black boxes over the matching words.
 * Only what OCR can read is found; this reduces, but does not guarantee, exposure.
 */
export class ScreenshotRedactor {
  private readonly ocr: IOCREngine & { isAvailable?: () => Promise<boolean> };
  private readonly scanner = new PIIScanner();
  private readonly painter = new PIIRedactor();
  public readonly types: PIIType[];
  private readonly padding: number;

  constructor(options: { ocr?: IOCREngine & { isAvailable?: () => Promise<boolean> }; types?: PIIType[]; padding?: number } = {}) {
    this.ocr = options.ocr ?? new TesseractOCRFallback({ minConfidence: 0 });
    this.types = options.types ?? DEFAULT_REDACT_TYPES;
    this.padding = options.padding ?? 2;
  }

  /** Built from MCCA_REDACT_SCREENSHOTS (1/true/on) and MCCA_REDACT_TYPES (comma list or "all"); null when off. */
  public static fromEnv(env: NodeJS.ProcessEnv = process.env): ScreenshotRedactor | null {
    if (!/^(1|true|on|yes)$/i.test((env.MCCA_REDACT_SCREENSHOTS ?? '').trim())) return null;
    return new ScreenshotRedactor({ types: ScreenshotRedactor.parseTypes(env.MCCA_REDACT_TYPES) });
  }

  public static parseTypes(raw: string | undefined): PIIType[] {
    if (!raw?.trim()) return DEFAULT_REDACT_TYPES;
    if (raw.trim().toLowerCase() === 'all') return ALL_TYPES;
    const out: PIIType[] = [];
    for (const part of raw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)) {
      if (!ALL_TYPES.includes(part as PIIType)) throw new Error(`MCCA_REDACT_TYPES: unknown type "${part}" (allowed: ${ALL_TYPES.join(', ')}, all).`);
      out.push(part as PIIType);
    }
    return out;
  }

  /** Throws with an install hint when the OCR engine is missing (redaction must never be skipped silently). */
  public async assertReady(): Promise<void> {
    if (this.ocr.isAvailable && !(await this.ocr.isAvailable())) {
      throw new Error('Screenshot redaction is on (MCCA_REDACT_SCREENSHOTS) but Tesseract OCR is not installed (apt install tesseract-ocr / brew install tesseract / UB-Mannheim build on Windows, or set MCCA_TESSERACT_BIN).');
    }
  }

  /** Word boxes to mask for the given OCR words (exported for tests). */
  public findBoxes(items: OCROutputItem[]): { boxes: BoundingBox[]; types: PIIType[] } {
    const boxes: BoundingBox[] = [];
    const types = new Set<PIIType>();
    for (const line of groupLines(items)) {
      const hit = new Set<OCROutputItem>();
      // Two readings: words joined by spaces, and digit groups glued together (OCR splits card numbers unevenly).
      for (const glueDigits of [false, true]) {
        let text = '';
        const spans: Array<{ start: number; end: number; item: OCROutputItem }> = [];
        line.forEach((item, i) => {
          const glue = glueDigits && i > 0 && /^\d+$/.test(item.text) && /^\d+$/.test(line[i - 1].text);
          if (text && !glue) text += ' ';
          spans.push({ start: text.length, end: text.length + item.text.length, item });
          text += item.text;
        });
        for (const f of this.scanner.scan(text)) {
          if (!this.types.includes(f.type)) continue;
          types.add(f.type);
          for (const s of spans) if (s.start < f.index + f.length && s.end > f.index) hit.add(s.item);
        }
      }
      for (const item of hit) {
        boxes.push({ xmin: item.box.xmin - this.padding, ymin: item.box.ymin - this.padding, xmax: item.box.xmax + this.padding, ymax: item.box.ymax + this.padding });
      }
    }
    return { boxes, types: [...types] };
  }

  public async redact(png: Buffer): Promise<RedactionResult> {
    const { items } = await this.ocr.recognize(png);
    const { boxes, types } = this.findBoxes(items);
    return { buffer: boxes.length ? this.painter.redactBuffer(png, boxes) : png, masked: boxes.length, types };
  }
}

/** Groups OCR words into visual lines (vertical overlap), each sorted left to right. */
function groupLines(items: OCROutputItem[]): OCROutputItem[][] {
  const lines: OCROutputItem[][] = [];
  const sorted = [...items].sort((a, b) => a.box.ymin - b.box.ymin || a.box.xmin - b.box.xmin);
  for (const it of sorted) {
    const mid = (it.box.ymin + it.box.ymax) / 2;
    const line = lines.find((l) => {
      const ref = l[0].box;
      return mid >= ref.ymin && mid <= ref.ymax;
    });
    if (line) line.push(it);
    else lines.push([it]);
  }
  return lines.map((l) => l.sort((a, b) => a.box.xmin - b.box.xmin));
}
