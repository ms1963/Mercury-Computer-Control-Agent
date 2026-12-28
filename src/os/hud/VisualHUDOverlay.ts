import type { BoundingBox } from '../../types/action.ts';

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
 * VisualHUDOverlay provides live on-screen visual feedback and telemetry,
 * highlighting targets with bounding-box spotlights prior to click execution.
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

    // Dwell briefly to simulate visual spotlight for human observer
    await new Promise(r => setTimeout(r, durationMs));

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
}
