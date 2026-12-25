import type { DisplayManager } from '../os/display/DisplayManager.ts';

/** Rectangle in screen coordinates (the same space the controller captures and clicks in). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Target box as returned by the model, in pixels of the (possibly downscaled) model image. */
export interface ModelTarget {
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
}

/** Everything one overlay frame needs; sent to the helper as JSON, never interpolated into a script. */
export interface OverlayFrame {
  /** The control the user must use. The ring is drawn just OUTSIDE this box so the control stays clickable. */
  box: Rect;
  /** Preferred top-left corner and width of the instruction label. */
  label: { x: number; y: number; w: number };
  /** Monitor the box is on; the helper keeps the label inside it. */
  bounds: Rect;
  text: string;
  step: number;
}

/** Thickness and distance of the ring around the target (pixels); shared with the helpers. */
export const RING_THICKNESS = 6;
export const RING_GAP = 3;
const LABEL_MARGIN = 10;
const MIN_TARGET = 8;

/**
 * Maps a model target to screen coordinates with the scale factors of the prepared screenshot
 * (the same scaleX/scaleY the agent mode uses for clicks), then clamps it to the screen.
 * On macOS the screen is measured in logical points, on Windows in physical pixels (DPI-aware),
 * on X11 in root-window pixels: overlay and capture always share one coordinate space.
 */
export function targetToScreen(t: ModelTarget, shot: { scaleX: number; scaleY: number }, screen: { width: number; height: number }): Rect {
  let x = Math.round(t.x * shot.scaleX);
  let y = Math.round(t.y * shot.scaleY);
  let w = Math.max(MIN_TARGET, Math.round(t.w * shot.scaleX));
  let h = Math.max(MIN_TARGET, Math.round(t.h * shot.scaleY));
  x = clamp(x, 0, Math.max(0, screen.width - MIN_TARGET));
  y = clamp(y, 0, Math.max(0, screen.height - MIN_TARGET));
  w = Math.min(w, screen.width - x);
  h = Math.min(h, screen.height - y);
  return { x, y, w, h };
}

/**
 * Bounds of the monitor that contains the centre of the box (DisplayManager layout), intersected with
 * the captured screen so a label can never be placed outside what MCCA can see.
 */
export function monitorBoundsFor(box: Rect, screen: { width: number; height: number }, displays?: DisplayManager | null): Rect {
  const full: Rect = { x: 0, y: 0, w: screen.width, h: screen.height };
  if (!displays) return full;
  const d = displays.getDisplayForPoint(box.x + box.w / 2, box.y + box.h / 2).bounds;
  const x1 = Math.max(full.x, d.x), y1 = Math.max(full.y, d.y);
  const x2 = Math.min(full.x + full.w, d.x + d.width), y2 = Math.min(full.y + full.h, d.y + d.height);
  if (x2 - x1 < 50 || y2 - y1 < 50) return full;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Rough label size for placement (the helper measures the real text and keeps it on the monitor). */
export function estimateLabelSize(text: string): { w: number; h: number } {
  const w = clamp(Math.round(text.length * 8 + 70), 180, 460);
  const lines = Math.max(1, Math.ceil((text.length * 8) / (w - 70)));
  return { w, h: lines * 20 + 16 };
}

/** Places the label below the ring, else above, else to the right/left; always inside the monitor. */
export function layoutFrame(box: Rect, bounds: Rect, text: string, step: number): OverlayFrame {
  const size = estimateLabelSize(text);
  const outer = RING_THICKNESS + RING_GAP;
  const below = box.y + box.h + outer + LABEL_MARGIN;
  const above = box.y - outer - LABEL_MARGIN - size.h;
  let x = clamp(box.x - outer, bounds.x, bounds.x + bounds.w - size.w);
  let y: number;
  if (below + size.h <= bounds.y + bounds.h) y = below;
  else if (above >= bounds.y) y = above;
  else {
    y = clamp(box.y, bounds.y, bounds.y + bounds.h - size.h);
    const right = box.x + box.w + outer + LABEL_MARGIN;
    x = right + size.w <= bounds.x + bounds.w ? right : Math.max(bounds.x, box.x - outer - LABEL_MARGIN - size.w);
  }
  return { box, label: { x, y, w: size.w }, bounds, text, step };
}

/** The four ring strips around a box (outside it, so the box itself stays free for the user's click). */
export function ringRects(box: Rect): Rect[] {
  const o = RING_GAP + RING_THICKNESS;
  return [
    { x: box.x - o, y: box.y - o, w: box.w + 2 * o, h: RING_THICKNESS },
    { x: box.x - o, y: box.y + box.h + RING_GAP, w: box.w + 2 * o, h: RING_THICKNESS },
    { x: box.x - o, y: box.y - RING_GAP, w: RING_THICKNESS, h: box.h + 2 * RING_GAP },
    { x: box.x + box.w + RING_GAP, y: box.y - RING_GAP, w: RING_THICKNESS, h: box.h + 2 * RING_GAP },
  ];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), Math.max(lo, hi));
}
