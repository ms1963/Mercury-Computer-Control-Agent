export interface DragVectorOptions {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  steps?: number; // default 10
  durationMs?: number; // default 200
  easing?: 'linear' | 'ease-in-out';
}

export interface TrajectoryPoint {
  x: number;
  y: number;
  stepIndex: number;
  progress: number;
}

/**
 * Continuous Vector Motion & Dragging Controller.
 * Solves discrete click limitations for sliders, CAD viewport panning,
 * window resizing, and drag-and-drop operations with smooth Bézier/linear curves.
 */
export class ContinuousMotionController {
  /**
   * Generates smooth intermediate waypoints between start and end coordinates.
   */
  public generateTrajectory(options: DragVectorOptions): TrajectoryPoint[] {
    const steps = options.steps || 10;
    const trajectory: TrajectoryPoint[] = [];

    for (let i = 0; i <= steps; i++) {
      let t = i / steps;

      if (options.easing === 'ease-in-out') {
        // Smooth S-curve (cubic Hermite easing)
        t = t * t * (3 - 2 * t);
      }

      const x = Math.round(options.startX + (options.endX - options.startX) * t);
      const y = Math.round(options.startY + (options.endY - options.startY) * t);

      trajectory.push({
        x,
        y,
        stepIndex: i,
        progress: Math.round((i / steps) * 100) / 100,
      });
    }

    return trajectory;
  }
}
