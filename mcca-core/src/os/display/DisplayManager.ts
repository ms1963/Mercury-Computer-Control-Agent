export interface DisplayBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: string;
  name: string;
  bounds: DisplayBounds;
  workArea: DisplayBounds;
  scaleFactor: number; // e.g. 1.0, 1.25, 1.5, 2.0 (Retina / 4K)
  isPrimary: boolean;
  orientation: 'landscape' | 'portrait';
}

export interface NormalizedPoint {
  u: number; // [0, 1] relative to the target display width
  v: number; // [0, 1] relative to the target display height
  displayId: string;
}

export interface VirtualPoint {
  x: number; // Global virtual desktop X coordinate
  y: number; // Global virtual desktop Y coordinate
}

/**
 * DisplayManager handles multi-monitor topologies, negative desktop offsets,
 * DPI scale factors (Windows 125%/150%, macOS Retina 2x), and coordinate normalization.
 */
export class DisplayManager {
  private displays: Map<string, DisplayInfo> = new Map();
  private primaryDisplayId: string = 'display-1';

  constructor(initialDisplays?: DisplayInfo[]) {
    if (initialDisplays && initialDisplays.length > 0) {
      for (const d of initialDisplays) {
        this.addDisplay(d);
      }
    } else {
      // Default standard single/dual display setup
      this.addDisplay({
        id: 'display-1',
        name: 'Primary Built-in Display',
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        scaleFactor: 1.0,
        isPrimary: true,
        orientation: 'landscape',
      });
    }
  }

  public addDisplay(display: DisplayInfo): void {
    this.displays.set(display.id, display);
    if (display.isPrimary) {
      this.primaryDisplayId = display.id;
    }
  }

  public getDisplays(): DisplayInfo[] {
    return Array.from(this.displays.values());
  }

  public getDisplay(id: string): DisplayInfo | undefined {
    return this.displays.get(id);
  }

  public getPrimaryDisplay(): DisplayInfo {
    return this.displays.get(this.primaryDisplayId) || this.getDisplays()[0];
  }

  /**
   * Find which physical or virtual monitor contains the given virtual desktop point (x, y).
   */
  public getDisplayForPoint(x: number, y: number): DisplayInfo {
    for (const d of this.displays.values()) {
      if (
        x >= d.bounds.x &&
        x < d.bounds.x + d.bounds.width &&
        y >= d.bounds.y &&
        y < d.bounds.y + d.bounds.height
      ) {
        return d;
      }
    }
    return this.getPrimaryDisplay();
  }

  /**
   * Normalize global virtual coordinates into [0, 1] relative to the target display.
   */
  public normalizeCoordinates(virtualX: number, virtualY: number, displayId?: string): NormalizedPoint {
    const display = displayId ? this.displays.get(displayId) : this.getDisplayForPoint(virtualX, virtualY);
    const target = display || this.getPrimaryDisplay();

    const localX = virtualX - target.bounds.x;
    const localY = virtualY - target.bounds.y;

    const u = Math.max(0, Math.min(1, localX / target.bounds.width));
    const v = Math.max(0, Math.min(1, localY / target.bounds.height));

    return { u, v, displayId: target.id };
  }

  /**
   * Convert normalized [0, 1] display coordinates into global virtual desktop coordinates.
   */
  public denormalizeCoordinates(u: number, v: number, displayId?: string): VirtualPoint {
    const display = (displayId && this.displays.get(displayId)) || this.getPrimaryDisplay();

    const localX = u * display.bounds.width;
    const localY = v * display.bounds.height;

    return {
      x: Math.round(display.bounds.x + localX),
      y: Math.round(display.bounds.y + localY),
    };
  }

  /**
   * Scale coordinates according to the target display's DPI scaling factor.
   */
  public scaleToPhysical(virtualCoord: number, displayId?: string): number {
    const display = (displayId && this.displays.get(displayId)) || this.getPrimaryDisplay();
    return Math.round(virtualCoord * display.scaleFactor);
  }

  /**
   * Convert physical (pixel buffer) coordinates back to virtual points.
   */
  public scaleToVirtual(physicalCoord: number, displayId?: string): number {
    const display = (displayId && this.displays.get(displayId)) || this.getPrimaryDisplay();
    return Math.round(physicalCoord / display.scaleFactor);
  }

  /**
   * Calculate bounding box bounding all connected monitors combined.
   */
  public getCombinedVirtualDesktopBounds(): DisplayBounds {
    const displays = this.getDisplays();
    if (displays.length === 0) {
      return { x: 0, y: 0, width: 1920, height: 1080 };
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const d of displays) {
      minX = Math.min(minX, d.bounds.x);
      minY = Math.min(minY, d.bounds.y);
      maxX = Math.max(maxX, d.bounds.x + d.bounds.width);
      maxY = Math.max(maxY, d.bounds.y + d.bounds.height);
    }

    return {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }
}
