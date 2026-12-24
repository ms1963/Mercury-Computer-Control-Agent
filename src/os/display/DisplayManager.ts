import { execFileExecutor } from '../native/CommandRunner.ts';
import type { CommandExecutor } from '../native/CommandRunner.ts';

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

  /**
   * Without arguments a single ASSUMED 1920x1080 display is registered (name says so).
   * Use `await DisplayManager.detect()` to query the real monitor layout.
   */
  constructor(initialDisplays?: DisplayInfo[]) {
    if (initialDisplays && initialDisplays.length > 0) {
      for (const d of initialDisplays) {
        this.addDisplay(d);
      }
    } else {
      this.addDisplay({
        id: 'display-1',
        name: 'Assumed display (not detected; use DisplayManager.detect())',
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        scaleFactor: 1.0,
        isPrimary: true,
        orientation: 'landscape',
      });
    }
  }

  /** True when the layout came from the OS rather than the assumed default. */
  public detected = false;

  /**
   * Detects the real monitor layout:
   *  - Linux/X11: `xrandr --query` (connected outputs with geometry), else `xdotool getdisplaygeometry`
   *  - Windows: PowerShell System.Windows.Forms.Screen.AllScreens
   *  - macOS: `system_profiler SPDisplaysDataType -json` (positions unknown; laid out left-to-right)
   * Throws if nothing could be detected.
   */
  public static async detect(executor: CommandExecutor = execFileExecutor, platform: string = process.platform): Promise<DisplayManager> {
    const displays = await detectDisplays(executor, platform);
    if (displays.length === 0) throw new Error('No displays detected.');
    const dm = new DisplayManager(displays);
    dm.detected = true;
    return dm;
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

function mk(id: string, name: string, x: number, y: number, width: number, height: number, isPrimary: boolean, scaleFactor = 1): DisplayInfo {
  return {
    id,
    name,
    bounds: { x, y, width, height },
    workArea: { x, y, width, height },
    scaleFactor,
    isPrimary,
    orientation: width >= height ? 'landscape' : 'portrait',
  };
}

/** Parses `xrandr --query` output. Exported for tests. */
export function parseXrandr(out: string): DisplayInfo[] {
  const res: DisplayInfo[] = [];
  const re = /^(\S+) connected( primary)? (\d+)x(\d+)\+(-?\d+)\+(-?\d+)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(out))) {
    res.push(mk(`display-${res.length + 1}`, m[1], Number(m[5]), Number(m[6]), Number(m[3]), Number(m[4]), Boolean(m[2])));
  }
  if (res.length && !res.some(d => d.isPrimary)) res[0].isPrimary = true;
  return res;
}

async function detectDisplays(executor: CommandExecutor, platform: string): Promise<DisplayInfo[]> {
  if (platform === 'win32') {
    const script =
      'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { "{0}|{1}|{2}|{3}|{4}|{5}|{6}|{7}|{8}|{9}" -f $_.DeviceName,$_.Primary,$_.Bounds.X,$_.Bounds.Y,$_.Bounds.Width,$_.Bounds.Height,$_.WorkingArea.X,$_.WorkingArea.Y,$_.WorkingArea.Width,$_.WorkingArea.Height }';
    const r = await executor('powershell', ['-NoProfile', '-NonInteractive', '-Command', script]);
    if (r.exitCode !== 0) throw new Error(`Display detection failed: ${r.stderr.trim()}`);
    return r.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line, i) => {
        const [name, primary, x, y, w, h, wx, wy, ww, wh] = line.split('|');
        const d = mk(`display-${i + 1}`, name, +x, +y, +w, +h, primary === 'True');
        d.workArea = { x: +wx, y: +wy, width: +ww, height: +wh };
        return d;
      });
  }
  if (platform === 'darwin') {
    const r = await executor('system_profiler', ['SPDisplaysDataType', '-json']);
    if (r.exitCode !== 0) throw new Error(`Display detection failed: ${r.stderr.trim()}`);
    const json = JSON.parse(r.stdout);
    const out: DisplayInfo[] = [];
    let x = 0;
    for (const gpu of json.SPDisplaysDataType ?? []) {
      for (const disp of gpu.spdisplays_ndrvs ?? []) {
        const px = /(\d+)\s*x\s*(\d+)/.exec(String(disp._spdisplays_pixels ?? disp._spdisplays_resolution ?? ''));
        const ui = /(\d+)\s*x\s*(\d+)/.exec(String(disp._spdisplays_resolution ?? ''));
        if (!px) continue;
        const w = ui ? +ui[1] : +px[1];
        const h = ui ? +ui[2] : +px[2];
        const scale = ui ? Math.round((+px[1] / +ui[1]) * 100) / 100 : 1;
        const primary = disp.spdisplays_main === 'spdisplays_yes';
        out.push(mk(`display-${out.length + 1}`, String(disp._name ?? 'Display'), x, 0, w, h, primary, scale));
        x += w;
      }
    }
    if (out.length && !out.some(d => d.isPrimary)) out[0].isPrimary = true;
    return out;
  }
  const xr = await executor('xrandr', ['--query']);
  if (xr.exitCode === 0) {
    const parsed = parseXrandr(xr.stdout);
    if (parsed.length) return parsed;
  }
  const xd = await executor('xdotool', ['getdisplaygeometry']);
  if (xd.exitCode === 0) {
    const [w, h] = xd.stdout.trim().split(/\s+/).map(Number);
    if (w > 0 && h > 0) return [mk('display-1', `X11 screen ${process.env.DISPLAY ?? ''}`.trim(), 0, 0, w, h, true)];
  }
  throw new Error('Display detection failed: neither xrandr nor xdotool returned a screen geometry (is DISPLAY set?).');
}
