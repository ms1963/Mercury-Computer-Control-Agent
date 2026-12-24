import type { BoundingBox } from '../../types/perception.ts';
import { isPng, decodePng, resizeRgba } from '../image/PngCodec.ts';
import type { RgbaImage } from '../image/PngCodec.ts';

export interface IconTemplate {
  id: string;
  name: string;
  aliases: string[];
  category: 'window_control' | 'action' | 'navigation' | 'input' | 'indicator';
  width: number;
  height: number;
  /** PNG crop of the icon as it appears on screen. Required for matching. */
  image?: Buffer;
  /** Optional precomputed hash (informational; matching uses the image). */
  hash?: string;
}

export interface TemplateMatchResult {
  found: boolean;
  templateId?: string;
  templateName?: string;
  box?: BoundingBox;
  clickPoint?: { x: number; y: number };
  confidence: number;
  executionTimeMs: number;
  method: 'pixel_template' | 'none';
  reason?: string;
}

export interface TemplateMatchContext {
  /** Current PNG screenshot to search in. Without it nothing can be located. */
  screenshot?: Buffer;
  screenWidth?: number;
  screenHeight?: number;
  /** Minimum similarity (0..1) for a match (default 0.9). */
  minConfidence?: number;
}

interface Gray {
  w: number;
  h: number;
  px: Float32Array;
}

function toGray(img: RgbaImage): Gray {
  const px = new Float32Array(img.width * img.height);
  for (let i = 0, p = 0; i < px.length; i++, p += 4) {
    px[i] = (img.data[p] * 299 + img.data[p + 1] * 587 + img.data[p + 2] * 114) / 1000;
  }
  return { w: img.width, h: img.height, px };
}

/** Mean absolute difference of template `t` placed at (x, y) in `s`, normalised to 0..1 similarity. */
function similarityAt(s: Gray, t: Gray, x: number, y: number, best: number): number {
  const n = t.w * t.h;
  const limit = (1 - best) * 255 * n; // early exit once worse than the best so far
  let sad = 0;
  for (let ty = 0; ty < t.h; ty++) {
    const so = (y + ty) * s.w + x;
    const to = ty * t.w;
    for (let tx = 0; tx < t.w; tx++) sad += Math.abs(s.px[so + tx] - t.px[to + tx]);
    if (sad > limit) return 0;
  }
  return 1 - sad / (255 * n);
}

/**
 * Local icon grounder based on real pixel template matching.
 * Templates are registered with a PNG crop; `match()` searches the supplied screenshot
 * (coarse search on a 1/4-scale image, then full-resolution refinement).
 * There are no built-in templates and no assumed screen positions: without a registered
 * image and a screenshot the result is `found: false`.
 */
export class TemplateMatchingGrounder {
  private templates: Map<string, IconTemplate> = new Map();
  private decoded: Map<string, RgbaImage> = new Map();

  public registerTemplate(template: IconTemplate): void {
    if (template.image && !isPng(template.image)) {
      throw new Error(`Template ${template.id}: image must be a PNG.`);
    }
    this.templates.set(template.id, template);
    this.decoded.delete(template.id);
  }

  public getTemplates(): IconTemplate[] {
    return Array.from(this.templates.values());
  }

  /** Hamming similarity of two hex hashes (utility for callers that store perceptual hashes). */
  public computeHashSimilarity(hashA: string, hashB: string): number {
    if (hashA.length !== hashB.length || hashA.length === 0) return 0;
    let matchingBits = 0;
    for (let i = 0; i < hashA.length; i++) {
      let xor = parseInt(hashA[i], 16) ^ parseInt(hashB[i], 16);
      let diff = 0;
      while (xor > 0) {
        diff += xor & 1;
        xor >>= 1;
      }
      matchingBits += 4 - diff;
    }
    return matchingBits / (hashA.length * 4);
  }

  public findTemplatesForQuery(targetQuery: string): IconTemplate[] {
    const q = targetQuery.toLowerCase().trim();
    if (!q) return [];
    return this.getTemplates().filter(
      t => t.name.toLowerCase() === q || t.aliases.some(a => q === a || q.includes(a) || a.includes(q))
    );
  }

  public match(targetQuery: string, context: TemplateMatchContext = {}): TemplateMatchResult {
    const start = performance.now();
    const none = (reason: string): TemplateMatchResult => ({
      found: false,
      confidence: 0,
      executionTimeMs: performance.now() - start,
      method: 'none',
      reason,
    });
    const candidates = this.findTemplatesForQuery(targetQuery).filter(t => t.image);
    if (candidates.length === 0) return none('no template image registered for this query');
    if (!context.screenshot || !isPng(context.screenshot)) return none('no PNG screenshot supplied');

    const screen = decodePng(context.screenshot);
    const sFull = toGray(screen);
    const sSmall = toGray(resizeRgba(screen, Math.max(1, Math.floor(screen.width / 4)), Math.max(1, Math.floor(screen.height / 4))));
    const minConf = context.minConfidence ?? 0.9;

    let best: TemplateMatchResult | null = null;
    for (const tpl of candidates) {
      let img = this.decoded.get(tpl.id);
      if (!img) {
        img = decodePng(tpl.image!);
        this.decoded.set(tpl.id, img);
      }
      if (img.width > screen.width || img.height > screen.height) continue;
      const tFull = toGray(img);

      // Coarse search at 1/4 scale (if the template is big enough), else full-res search.
      const positions: Array<[number, number]> = [];
      if (img.width >= 8 && img.height >= 8) {
        const tSmall = toGray(resizeRgba(img, Math.floor(img.width / 4), Math.floor(img.height / 4)));
        const scored: Array<[number, number, number]> = [];
        for (let y = 0; y + tSmall.h <= sSmall.h; y++) {
          for (let x = 0; x + tSmall.w <= sSmall.w; x++) {
            const sim = similarityAt(sSmall, tSmall, x, y, 0.75);
            if (sim > 0) scored.push([sim, x, y]);
          }
        }
        scored.sort((a, b) => b[0] - a[0]);
        for (const [, x, y] of scored.slice(0, 5)) positions.push([x * 4, y * 4]);
      } else {
        positions.push([-1, -1]);
      }

      let bestSim = 0;
      let bx = 0;
      let by = 0;
      for (const [cx, cy] of positions) {
        const x0 = cx < 0 ? 0 : Math.max(0, cx - 4);
        const y0 = cy < 0 ? 0 : Math.max(0, cy - 4);
        const x1 = cx < 0 ? sFull.w - tFull.w : Math.min(sFull.w - tFull.w, cx + 4);
        const y1 = cy < 0 ? sFull.h - tFull.h : Math.min(sFull.h - tFull.h, cy + 4);
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const sim = similarityAt(sFull, tFull, x, y, bestSim);
            if (sim > bestSim) {
              bestSim = sim;
              bx = x;
              by = y;
            }
          }
        }
      }
      if (bestSim >= minConf && (!best || bestSim > best.confidence)) {
        best = {
          found: true,
          templateId: tpl.id,
          templateName: tpl.name,
          box: { xmin: bx, ymin: by, xmax: bx + img.width, ymax: by + img.height },
          clickPoint: { x: bx + Math.round(img.width / 2), y: by + Math.round(img.height / 2) },
          confidence: Math.round(bestSim * 1000) / 1000,
          executionTimeMs: 0,
          method: 'pixel_template',
        };
      }
    }
    if (!best) return none('template not visible on screen');
    best.executionTimeMs = performance.now() - start;
    return best;
  }
}
