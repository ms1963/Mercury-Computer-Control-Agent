import { decodePng, isPng, type RgbaImage } from '../perception/image/PngCodec.ts';
import type { ScreenCapture } from '../types/perception.ts';
import type { Rect } from './GuidanceGeometry.ts';

export interface ScreenChange {
  changed: boolean;
  /** Pixels (outside the masked areas) whose colour differs by more than the per-channel threshold. */
  changedPixels: number;
  comparedPixels: number;
}

export interface ScreenChangeOptions {
  /** Per-channel difference that counts a pixel as changed (0-255). Default 40. */
  channelThreshold?: number;
  /** Changed pixels needed for a "meaningful" change. Default 20 (a digit in a calculator display is ~40). */
  minChangedPixels?: number;
}

/**
 * Pixel-level change detection between two real screenshots, used to notice that the user did the step.
 * Areas covered by MCCA's own overlay are masked out, so the overlay never counts as a change.
 * Mask rectangles are in screen coordinates; Retina captures (PNG larger than the logical size) are mapped.
 */
export class ScreenChangeDetector {
  private readonly channelThreshold: number;
  private readonly minChangedPixels: number;

  constructor(opts: ScreenChangeOptions = {}) {
    this.channelThreshold = opts.channelThreshold ?? 40;
    this.minChangedPixels = opts.minChangedPixels ?? 20;
  }

  public decode(capture: ScreenCapture): RgbaImage {
    if (!isPng(capture.buffer)) throw new Error('Change detection needs real PNG screenshots.');
    return decodePng(capture.buffer);
  }

  public compare(a: ScreenCapture, b: ScreenCapture, mask: Rect[] = []): ScreenChange {
    return this.compareImages(this.decode(a), this.decode(b), mask, a.width);
  }

  /** @param logicalWidth width of the screen in controller coordinates (mask space); default: image width. */
  public compareImages(a: RgbaImage, b: RgbaImage, mask: Rect[] = [], logicalWidth?: number): ScreenChange {
    if (a.width !== b.width || a.height !== b.height) {
      return { changed: true, changedPixels: a.width * a.height, comparedPixels: a.width * a.height };
    }
    const k = logicalWidth && logicalWidth > 0 ? a.width / logicalWidth : 1;
    const boxes = mask.map((r) => ({
      x1: Math.floor(r.x * k) - 1,
      y1: Math.floor(r.y * k) - 1,
      x2: Math.ceil((r.x + r.w) * k) + 1,
      y2: Math.ceil((r.y + r.h) * k) + 1,
    }));
    const t = this.channelThreshold;
    let changed = 0, compared = 0;
    const da = a.data, db = b.data, w = a.width;
    for (let y = 0; y < a.height; y++) {
      const rowBoxes = boxes.filter((m) => y >= m.y1 && y < m.y2);
      let i = y * w * 4;
      for (let x = 0; x < w; x++, i += 4) {
        if (rowBoxes.length && rowBoxes.some((m) => x >= m.x1 && x < m.x2)) continue;
        compared++;
        if (Math.abs(da[i] - db[i]) > t || Math.abs(da[i + 1] - db[i + 1]) > t || Math.abs(da[i + 2] - db[i + 2]) > t) changed++;
      }
    }
    return { changed: changed >= this.minChangedPixels, changedPixels: changed, comparedPixels: compared };
  }
}
