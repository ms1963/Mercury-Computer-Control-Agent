import type { IOCREngine, OCRResult, OCROutputItem } from './IOCREngine.ts';
import { execFileExecutor, commandExists } from '../../os/native/CommandRunner.ts';
import type { CommandExecutor } from '../../os/native/CommandRunner.ts';

export interface TesseractOptions {
  /** Tesseract binary (default: `tesseract`, override with MCCA_TESSERACT_BIN). */
  binary?: string;
  /** Language(s), e.g. `eng` or `eng+deu` (default: MCCA_OCR_LANG or `eng`). */
  language?: string;
  /** Minimum word confidence (0..1) to keep. */
  minConfidence?: number;
  timeoutMs?: number;
  executor?: CommandExecutor;
}

/**
 * Real OCR via the Tesseract CLI (`tesseract stdin stdout tsv`).
 * The image (PNG/JPEG/...) is piped to stdin; word-level TSV rows are parsed into boxes.
 * Throws a clear error if Tesseract is not installed - there is no fabricated fallback output.
 */
export class TesseractOCRFallback implements IOCREngine {
  private readonly binary: string;
  private readonly language: string;
  private readonly minConfidence: number;
  private readonly timeoutMs: number;
  private readonly executor: CommandExecutor;

  constructor(options: TesseractOptions = {}) {
    this.binary = options.binary ?? process.env.MCCA_TESSERACT_BIN ?? 'tesseract';
    this.language = options.language ?? process.env.MCCA_OCR_LANG ?? 'eng';
    this.minConfidence = options.minConfidence ?? 0.3;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.executor = options.executor ?? execFileExecutor;
  }

  public async isAvailable(): Promise<boolean> {
    return commandExists(this.binary);
  }

  public async recognize(imageBuffer: Buffer): Promise<OCRResult> {
    if (!imageBuffer || imageBuffer.length === 0) {
      return { items: [], fullText: '' };
    }
    const res = await this.executor(this.binary, ['stdin', 'stdout', '-l', this.language, 'tsv'], {
      input: imageBuffer,
      timeoutMs: this.timeoutMs,
    });
    if (res.exitCode === 127) {
      throw new Error(
        `Tesseract OCR not found ('${this.binary}'). Install it (apt install tesseract-ocr / brew install tesseract / UB-Mannheim build on Windows) or set MCCA_TESSERACT_BIN.`
      );
    }
    if (res.exitCode !== 0) {
      throw new Error(`tesseract failed (exit ${res.exitCode}): ${res.stderr.trim().slice(0, 300)}`);
    }
    return TesseractOCRFallback.parseTsv(res.stdout, this.minConfidence);
  }

  /** Parses Tesseract TSV output (level 5 = word rows). */
  public static parseTsv(tsv: string, minConfidence = 0): OCRResult {
    const items: OCROutputItem[] = [];
    const lines = tsv.split(/\r?\n/);
    const lineTexts = new Map<string, string[]>();
    for (const line of lines.slice(1)) {
      const cols = line.split('\t');
      if (cols.length < 12 || cols[0] !== '5') continue;
      const text = cols.slice(11).join('\t').trim();
      const conf = Number(cols[10]) / 100;
      if (!text || !Number.isFinite(conf) || conf < minConfidence) continue;
      const left = Number(cols[6]);
      const top = Number(cols[7]);
      const width = Number(cols[8]);
      const height = Number(cols[9]);
      items.push({
        text,
        box: { xmin: left, ymin: top, xmax: left + width, ymax: top + height },
        confidence: Math.round(conf * 1000) / 1000,
      });
      const key = `${cols[2]}-${cols[3]}-${cols[4]}`;
      const arr = lineTexts.get(key) ?? [];
      arr.push(text);
      lineTexts.set(key, arr);
    }
    const fullText = Array.from(lineTexts.values())
      .map(words => words.join(' '))
      .join('\n');
    return { items, fullText };
  }
}
