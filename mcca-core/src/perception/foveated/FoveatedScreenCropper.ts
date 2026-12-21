export interface CanvasBounds {
  width: number;
  height: number;
}

export interface CropRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FoveatedCropResult {
  region: CropRegion;
  scaleFactor: number;
  canvasBounds: CanvasBounds;
  isCropped: boolean;
}

/**
 * Foveated Hierarchical Screen Cropping Engine.
 * Eliminates downsampling artifacts on Dual 4K/high-DPI monitors by cropping
 * active window regions of interest at 1:1 native pixel fidelity.
 */
export class FoveatedScreenCropper {
  /**
   * Computes optimal high-fidelity region of interest around an active window.
   */
  public computeFoveatedCrop(
    canvas: CanvasBounds,
    windowBounds?: CropRegion,
    padding: number = 20
  ): FoveatedCropResult {
    // If no window bounds or window fills >= 80% of canvas, no sub-crop needed
    if (!windowBounds || (windowBounds.width >= canvas.width * 0.8 && windowBounds.height >= canvas.height * 0.8)) {
      return {
        region: { x: 0, y: 0, width: canvas.width, height: canvas.height },
        scaleFactor: 1.0,
        canvasBounds: canvas,
        isCropped: false,
      };
    }

    // Expand bounding box by padding, constrained to canvas limits
    const cropX = Math.max(0, windowBounds.x - padding);
    const cropY = Math.max(0, windowBounds.y - padding);
    const cropRight = Math.min(canvas.width, windowBounds.x + windowBounds.width + padding);
    const cropBottom = Math.min(canvas.height, windowBounds.y + windowBounds.height + padding);

    const cropWidth = cropRight - cropX;
    const cropHeight = cropBottom - cropY;

    return {
      region: {
        x: Math.round(cropX),
        y: Math.round(cropY),
        width: Math.round(cropWidth),
        height: Math.round(cropHeight),
      },
      scaleFactor: 1.0,
      canvasBounds: canvas,
      isCropped: true,
    };
  }

  /**
   * Maps local coordinates inside the foveated crop back to global multi-screen desktop coordinates.
   */
  public mapLocalToGlobal(
    localCoords: { x: number; y: number },
    cropResult: FoveatedCropResult
  ): { x: number; y: number } {
    return {
      x: cropResult.region.x + localCoords.x,
      y: cropResult.region.y + localCoords.y,
    };
  }
}
