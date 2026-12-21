import type { BoundingBox } from '../../types/perception.ts';

export interface CroppedDiffRegion {
  croppedBuffer?: Buffer;
  cropBox: BoundingBox;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  pixelReductionRatio: number;
}

/**
 * Crops dirty visual regions detected by DifferentialCaptureEngine,
 * reducing VLM payload bandwidth and token costs by up to 70-90%.
 */
export class DiffOnlyGroundingCropper {
  private padding: number;

  constructor(padding: number = 20) {
    this.padding = padding;
  }

  public calculateCroppedRegion(
    fullWidth: number,
    fullHeight: number,
    dirtyBox?: BoundingBox
  ): CroppedDiffRegion {
    if (!dirtyBox) {
      return {
        cropBox: { xmin: 0, ymin: 0, xmax: fullWidth, ymax: fullHeight },
        offsetX: 0,
        offsetY: 0,
        width: fullWidth,
        height: fullHeight,
        pixelReductionRatio: 0,
      };
    }

    const xmin = Math.max(0, dirtyBox.xmin - this.padding);
    const ymin = Math.max(0, dirtyBox.ymin - this.padding);
    const xmax = Math.min(fullWidth, dirtyBox.xmax + this.padding);
    const ymax = Math.min(fullHeight, dirtyBox.ymax + this.padding);

    const width = xmax - xmin;
    const height = ymax - ymin;

    const fullArea = fullWidth * fullHeight;
    const croppedArea = width * height;
    const pixelReductionRatio = Math.max(0, 1 - croppedArea / fullArea);

    return {
      cropBox: { xmin, ymin, xmax, ymax },
      offsetX: xmin,
      offsetY: ymin,
      width,
      height,
      pixelReductionRatio,
    };
  }

  /**
   * Translates coordinates identified within the cropped region back to global display coordinates
   */
  public translateToGlobal(
    localCoords: { x: number; y: number },
    cropRegion: CroppedDiffRegion
  ): { x: number; y: number } {
    return {
      x: localCoords.x + cropRegion.offsetX,
      y: localCoords.y + cropRegion.offsetY,
    };
  }
}
