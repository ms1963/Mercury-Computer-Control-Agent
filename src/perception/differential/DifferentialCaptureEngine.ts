import { isPng, decodePng } from '../image/PngCodec.ts';
import type { RgbaImage } from '../image/PngCodec.ts';

export interface DirtyBoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  isDirty: boolean;
  dirtyPercentage: number;
}

/**
 * Dirty-region / inter-frame differential capture.
 * For PNG frames the images are decoded and compared in blocks (default 8x8),
 * giving the real bounding box of changed pixels. For non-image buffers only a
 * byte-level comparison is possible, so a change is reported as a full-frame dirty region.
 */
export class DifferentialCaptureEngine {
  private lastFrameBuffer?: Buffer;
  private lastImage?: RgbaImage;
  private canvasWidth: number;
  private canvasHeight: number;
  private readonly blockSize: number;
  private readonly pixelThreshold: number;

  constructor(canvasWidth: number = 1920, canvasHeight: number = 1080, blockSize = 8, pixelThreshold = 16) {
    this.canvasWidth = canvasWidth;
    this.canvasHeight = canvasHeight;
    this.blockSize = blockSize;
    this.pixelThreshold = pixelThreshold;
  }

  private full(dirty: boolean): DirtyBoundingBox {
    return dirty
      ? { minX: 0, minY: 0, maxX: this.canvasWidth, maxY: this.canvasHeight, width: this.canvasWidth, height: this.canvasHeight, isDirty: true, dirtyPercentage: 100 }
      : { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0, isDirty: false, dirtyPercentage: 0 };
  }

  /** Computes the dirty region between the previous and the current screen buffer. */
  public computeDirtyRegion(currentBuffer: Buffer): DirtyBoundingBox {
    const prevBuf = this.lastFrameBuffer;
    const prevImg = this.lastImage;
    this.lastFrameBuffer = Buffer.from(currentBuffer);
    this.lastImage = undefined;
    let curImg: RgbaImage | undefined;
    if (isPng(currentBuffer)) {
      try {
        curImg = decodePng(currentBuffer);
        this.lastImage = curImg;
        this.canvasWidth = curImg.width;
        this.canvasHeight = curImg.height;
      } catch {
        curImg = undefined;
      }
    }
    if (!prevBuf) return this.full(true);
    if (prevBuf.equals(currentBuffer)) return this.full(false);
    if (curImg && prevImg && curImg.width === prevImg.width && curImg.height === prevImg.height) {
      return this.diffImages(prevImg, curImg);
    }
    // Different sizes or opaque (non-PNG) data: we cannot localise the change.
    return this.full(true);
  }

  public diffImages(a: RgbaImage, b: RgbaImage): DirtyBoundingBox {
    const { width, height } = b;
    const bs = this.blockSize;
    const bw = Math.ceil(width / bs);
    const bh = Math.ceil(height / bs);
    let minBX = bw, minBY = bh, maxBX = -1, maxBY = -1, dirtyBlocks = 0;
    for (let by = 0; by < bh; by++) {
      for (let bx = 0; bx < bw; bx++) {
        let changed = false;
        const y1 = Math.min(height, (by + 1) * bs);
        const x1 = Math.min(width, (bx + 1) * bs);
        for (let y = by * bs; y < y1 && !changed; y++) {
          for (let x = bx * bs; x < x1; x++) {
            const p = (y * width + x) * 4;
            if (
              Math.abs(a.data[p] - b.data[p]) > this.pixelThreshold ||
              Math.abs(a.data[p + 1] - b.data[p + 1]) > this.pixelThreshold ||
              Math.abs(a.data[p + 2] - b.data[p + 2]) > this.pixelThreshold
            ) {
              changed = true;
              break;
            }
          }
        }
        if (changed) {
          dirtyBlocks++;
          if (bx < minBX) minBX = bx;
          if (by < minBY) minBY = by;
          if (bx > maxBX) maxBX = bx;
          if (by > maxBY) maxBY = by;
        }
      }
    }
    if (dirtyBlocks === 0) return this.full(false);
    const minX = minBX * bs;
    const minY = minBY * bs;
    const maxX = Math.min(width, (maxBX + 1) * bs);
    const maxY = Math.min(height, (maxBY + 1) * bs);
    return {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
      isDirty: true,
      dirtyPercentage: Math.max(1, Math.round((dirtyBlocks / (bw * bh)) * 100)),
    };
  }

  public reset(): void {
    this.lastFrameBuffer = undefined;
    this.lastImage = undefined;
  }
}
