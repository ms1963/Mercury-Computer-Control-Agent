import type { BoundingBox } from '../../types/perception.ts';
import { isPng, decodePng } from '../image/PngCodec.ts';
import type { RgbaImage } from '../image/PngCodec.ts';

export interface SegmentedContour {
  box: BoundingBox;
  aspectRatio: number;
  estimatedRole: 'button' | 'input' | 'card' | 'unknown';
}

export interface SegmenterOptions {
  /** Grid cell size in pixels used for the edge-density map (default 4). */
  cellSize?: number;
  /** Luminance gradient (0..255) counted as an edge (default 40). */
  edgeThreshold?: number;
  /** Minimum region size in pixels (default 12x8). */
  minWidth?: number;
  minHeight?: number;
  maxRegions?: number;
}

/**
 * EdgeDetectionSegmenter finds candidate UI element regions in a real screenshot:
 * luminance gradients -> edge-cell grid -> 8-connected components -> bounding boxes.
 * Used when accessibility trees are missing (Flutter/Canvas/Games).
 * Input must be a PNG; any other buffer yields an empty list (nothing is invented).
 */
export class EdgeDetectionSegmenter {
  private readonly opts: Required<SegmenterOptions>;

  constructor(options: SegmenterOptions = {}) {
    this.opts = {
      cellSize: options.cellSize ?? 4,
      edgeThreshold: options.edgeThreshold ?? 40,
      minWidth: options.minWidth ?? 12,
      minHeight: options.minHeight ?? 8,
      maxRegions: options.maxRegions ?? 200,
    };
  }

  /** Segments candidate interactive UI regions from a PNG screen buffer. */
  public segmentInteractiveRegions(buffer: Buffer): SegmentedContour[] {
    if (!buffer || !isPng(buffer)) return [];
    return this.segmentImage(decodePng(buffer));
  }

  public segmentImage(img: RgbaImage): SegmentedContour[] {
    const { width, height, data } = img;
    if (width < 3 || height < 3) return [];
    const cs = this.opts.cellSize;
    const gw = Math.ceil(width / cs);
    const gh = Math.ceil(height / cs);
    const lum = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
      lum[i] = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
    }
    const grid = new Uint8Array(gw * gh);
    const t = this.opts.edgeThreshold;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        const gx = Math.abs(lum[i + 1] - lum[i - 1]);
        const gy = Math.abs(lum[i + width] - lum[i - width]);
        if (gx > t || gy > t) grid[Math.floor(y / cs) * gw + Math.floor(x / cs)] = 1;
      }
    }

    const seen = new Uint8Array(gw * gh);
    const contours: SegmentedContour[] = [];
    const stack: number[] = [];
    for (let start = 0; start < grid.length; start++) {
      if (!grid[start] || seen[start]) continue;
      let minX = gw, minY = gh, maxX = 0, maxY = 0;
      stack.push(start);
      seen[start] = 1;
      while (stack.length) {
        const c = stack.pop()!;
        const cx = c % gw;
        const cy = (c - cx) / gw;
        if (cx < minX) minX = cx;
        if (cy < minY) minY = cy;
        if (cx > maxX) maxX = cx;
        if (cy > maxY) maxY = cy;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
            const n = ny * gw + nx;
            if (grid[n] && !seen[n]) {
              seen[n] = 1;
              stack.push(n);
            }
          }
        }
      }
      const box: BoundingBox = {
        xmin: minX * cs,
        ymin: minY * cs,
        xmax: Math.min(width, (maxX + 1) * cs),
        ymax: Math.min(height, (maxY + 1) * cs),
      };
      const w = box.xmax - box.xmin;
      const h = box.ymax - box.ymin;
      if (w < this.opts.minWidth || h < this.opts.minHeight) continue;
      if (w >= width * 0.98 && h >= height * 0.98) continue; // whole-screen frame
      contours.push({ box, aspectRatio: w / Math.max(1, h), estimatedRole: EdgeDetectionSegmenter.classify(w, h) });
    }
    contours.sort((a, b) => a.box.ymin - b.box.ymin || a.box.xmin - b.box.xmin);
    return contours.slice(0, this.opts.maxRegions);
  }

  /** Shape-based role guess (heuristic, not semantic). */
  public static classify(width: number, height: number): SegmentedContour['estimatedRole'] {
    const ar = width / Math.max(1, height);
    if (ar >= 1.5 && ar <= 5.0 && height <= 50) return 'button';
    if (ar > 5.0 && height <= 45) return 'input';
    if (width > 400 && height > 200) return 'card';
    return 'unknown';
  }
}
