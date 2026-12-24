import type { ScreenCapture } from '../../types/perception.ts';
import { decodePng, encodePng, isPng, pngSize, resizeRgba } from './PngCodec.ts';

export interface PreparedScreenshot {
  buffer: Buffer;
  mimeType: string;
  /** Size of `buffer` in pixels (the coordinate space the model sees). */
  width: number;
  height: number;
  /** Multiply model coordinates by these factors to get real screen pixels. */
  scaleX: number;
  scaleY: number;
}

/** Computes the target size so that the longest edge is at most `maxEdge`. */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height };
  const f = maxEdge / longest;
  return { width: Math.max(1, Math.round(width * f)), height: Math.max(1, Math.round(height * f)) };
}

/**
 * Prepares a screen capture for a vision model: PNG captures larger than `maxEdge`
 * are downscaled (computer-use models expect roughly XGA/WXGA-sized images) and the
 * scale factors are returned so model coordinates can be mapped back to the screen.
 * Non-PNG captures (the simulated desktop's JSON) are passed through unchanged.
 */
export function prepareScreenshotForModel(capture: ScreenCapture, maxEdge: number = 1366): PreparedScreenshot {
  if (!isPng(capture.buffer)) {
    return { buffer: capture.buffer, mimeType: 'application/json', width: capture.width, height: capture.height, scaleX: 1, scaleY: 1 };
  }
  const size = pngSize(capture.buffer)!;
  const target = fitWithin(size.width, size.height, maxEdge);
  // Screen pixels may differ from image pixels on HiDPI displays; map to the controller's logical size.
  const screenW = capture.width || size.width;
  const screenH = capture.height || size.height;
  if (target.width === size.width && target.height === size.height) {
    return { buffer: capture.buffer, mimeType: 'image/png', width: size.width, height: size.height, scaleX: screenW / size.width, scaleY: screenH / size.height };
  }
  const resized = resizeRgba(decodePng(capture.buffer), target.width, target.height);
  return {
    buffer: encodePng(resized),
    mimeType: 'image/png',
    width: target.width,
    height: target.height,
    scaleX: screenW / target.width,
    scaleY: screenH / target.height,
  };
}
