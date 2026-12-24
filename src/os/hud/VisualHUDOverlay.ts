import type { BoundingBox } from '../../types/action.ts';
import { decodePng, encodePng } from '../../perception/image/PngCodec.ts';

export interface HUDHighlightTarget {
  label: string;
  box: BoundingBox;
  actionType: string;
  confidence: number;
  color?: string; // e.g. '#0066FF' or '#00FF66'
}

export interface HUDTelemetryEvent {
  timestamp: number;
  target: HUDHighlightTarget;
  active: boolean;
}

/**
 * VisualHUDOverlay records which target MCCA is about to act on (telemetry log) and can
 * draw that target into a screenshot (`annotateScreenshot`, e.g. for the audit trail or the
 * web UI). It does NOT draw a live overlay window on the operator's screen.
 */
export class VisualHUDOverlay {
  private activeHighlight: HUDHighlightTarget | null = null;
  private telemetryLog: HUDTelemetryEvent[] = [];

  public async highlightTarget(
    target: HUDHighlightTarget,
    durationMs: number = 100
  ): Promise<HUDTelemetryEvent> {
    this.activeHighlight = target;

    const event: HUDTelemetryEvent = {
      timestamp: Date.now(),
      target,
      active: true,
    };

    this.telemetryLog.push(event);

    // Optional dwell so an observer of the web UI/audit stream can follow along.
    if (durationMs > 0) await new Promise(r => setTimeout(r, durationMs));

    return event;
  }

  public clearHighlight(): void {
    if (this.activeHighlight) {
      this.telemetryLog.push({
        timestamp: Date.now(),
        target: this.activeHighlight,
        active: false,
      });
      this.activeHighlight = null;
    }
  }

  public getActiveHighlight(): HUDHighlightTarget | null {
    return this.activeHighlight;
  }

  public getTelemetryLog(): HUDTelemetryEvent[] {
    return [...this.telemetryLog];
  }

  /** Draws the active (or given) target's bounding box (3 px outline) into a PNG screenshot. */
  public annotateScreenshot(png: Buffer, target: HUDHighlightTarget | null = this.activeHighlight): Buffer {
    if (!target) return png;
    const img = decodePng(png);
    const hex = (target.color || '#0066FF').replace('#', '');
    const rgb = [parseInt(hex.slice(0, 2), 16) || 0, parseInt(hex.slice(2, 4), 16) || 0, parseInt(hex.slice(4, 6), 16) || 0];
    const { x, y, width, height } = target.box;
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(img.width - 1, Math.round(x + width)), y1 = Math.min(img.height - 1, Math.round(y + height));
    const put = (px: number, py: number) => {
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) return;
      const i = (py * img.width + px) * 4;
      img.data[i] = rgb[0]; img.data[i + 1] = rgb[1]; img.data[i + 2] = rgb[2]; img.data[i + 3] = 255;
    };
    for (let t = 0; t < 3; t++) {
      for (let px = x0; px <= x1; px++) { put(px, y0 + t); put(px, y1 - t); }
      for (let py = y0; py <= y1; py++) { put(x0 + t, py); put(x1 - t, py); }
    }
    return encodePng(img);
  }
}
