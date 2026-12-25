import { EventEmitter } from 'node:events';
import { decodePng, encodePng } from '../../src/perception/image/PngCodec.ts';
import type { IOSController } from '../../src/os/IOSController.ts';
import type { ActionPrimitive } from '../../src/types/action.ts';
import type { ScreenCapture, WindowInfo } from '../../src/types/perception.ts';
import type { IGuidanceOverlay, OverlayShown } from '../../src/guide/overlay/GuidanceOverlay.ts';
import type { OverlayFrame, Rect } from '../../src/guide/GuidanceGeometry.ts';
import { ringRects } from '../../src/guide/GuidanceGeometry.ts';
import type { ModelUsage } from '../../src/planner/UsageMeter.ts';
import type { GuidanceDecision, GuidanceObservation, IGuidancePlanner } from '../../src/guide/GuidancePlanner.ts';

export const MAGENTA: [number, number, number] = [255, 0, 144];

/** A real-PNG desktop held in memory. Records every input attempt so tests can prove none reached it. */
export class RecordingDesktop implements IOSController {
  readonly width: number;
  readonly height: number;
  readonly pixels: Buffer;
  /** Overlay pixels currently "on screen" (drawn over the desktop in captures, like a real topmost window). */
  overlayRects: Rect[] = [];
  inputCalls: string[] = [];
  captures = 0;

  constructor(width = 320, height = 200) {
    this.width = width;
    this.height = height;
    this.pixels = Buffer.alloc(width * height * 4);
    this.fill({ x: 0, y: 0, w: width, h: height }, [200, 200, 200]);
  }

  fill(r: Rect, rgb: [number, number, number], target: Buffer = this.pixels): void {
    for (let y = Math.max(0, r.y); y < Math.min(this.height, r.y + r.h); y++) {
      for (let x = Math.max(0, r.x); x < Math.min(this.width, r.x + r.w); x++) {
        const i = (y * this.width + x) * 4;
        target[i] = rgb[0];
        target[i + 1] = rgb[1];
        target[i + 2] = rgb[2];
        target[i + 3] = 255;
      }
    }
  }

  private snapshot(): ScreenCapture {
    this.captures++;
    const data = Buffer.from(this.pixels);
    for (const r of this.overlayRects) this.fill(r, MAGENTA, data);
    return { buffer: encodePng({ width: this.width, height: this.height, data }), width: this.width, height: this.height, timestamp: Date.now(), perceptualHash: '' };
  }

  async initialize(): Promise<void> {}
  async captureScreen(): Promise<ScreenCapture> {
    return this.snapshot();
  }
  async captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }> {
    return { capture: this.snapshot(), window: { id: 'w1', title: 'Calculator', ownerProcess: 'xcalc', bounds: { xmin: 0, ymin: 0, xmax: this.width, ymax: this.height }, isFocused: true } };
  }
  async listWindows(): Promise<WindowInfo[]> {
    return [];
  }
  async focusWindow(id: string): Promise<boolean> {
    this.inputCalls.push(`focus:${id}`);
    return true;
  }
  async executeAction(a: ActionPrimitive): Promise<void> {
    this.inputCalls.push(`action:${a.type}`);
  }
  async launchApplication(app: string): Promise<boolean> {
    this.inputCalls.push(`launch:${app}`);
    return true;
  }
  async closeApplication(app: string): Promise<boolean> {
    this.inputCalls.push(`close:${app}`);
    return true;
  }
  getPlatform(): string {
    return 'linux';
  }
  isReady(): boolean {
    return true;
  }
}

/** Overlay that "draws" its ring into the RecordingDesktop, so tests see whether it leaks into screenshots. */
export class RecordingOverlay implements IGuidanceOverlay {
  readonly desktop: RecordingDesktop;
  frames: OverlayFrame[] = [];
  hides = 0;
  started = false;
  closed = false;
  killed = false;
  failStart: string | null = null;

  constructor(desktop: RecordingDesktop) {
    this.desktop = desktop;
  }
  get isRunning(): boolean {
    return this.started && !this.closed && !this.killed;
  }
  async start(): Promise<void> {
    if (this.failStart) throw new Error(this.failStart);
    this.started = true;
  }
  async show(frame: OverlayFrame): Promise<OverlayShown> {
    this.frames.push(frame);
    const label = { x: frame.label.x, y: frame.label.y, w: frame.label.w, h: 24 };
    this.desktop.overlayRects = [...ringRects(frame.box), label];
    return { label, clickThrough: 'test' };
  }
  async hide(): Promise<void> {
    this.hides++;
    this.desktop.overlayRects = [];
  }
  async close(): Promise<void> {
    this.closed = true;
    this.desktop.overlayRects = [];
  }
  kill(): void {
    this.killed = true;
    this.desktop.overlayRects = [];
  }
}

/** Planner that replays scripted decisions and checks the screenshot it receives never contains overlay pixels. */
export class ScriptedPlanner extends EventEmitter implements IGuidancePlanner {
  readonly name = 'scripted';
  readonly reportsCost = true;
  calls: GuidanceObservation[] = [];
  sawOverlayPixels = false;
  private readonly script: GuidanceDecision[];
  private usage: Array<ModelUsage | null> = [];
  costPerCall: number;

  constructor(script: GuidanceDecision[], costPerCall = 0.001) {
    super();
    this.script = [...script];
    this.costPerCall = costPerCall;
  }
  async decide(obs: GuidanceObservation): Promise<GuidanceDecision> {
    this.calls.push(obs);
    const img = decodePng(obs.screenshot);
    for (let i = 0; i < img.data.length; i += 4) {
      if (img.data[i] === MAGENTA[0] && img.data[i + 1] === MAGENTA[1] && img.data[i + 2] === MAGENTA[2]) {
        this.sawOverlayPixels = true;
        break;
      }
    }
    this.usage.push({ inputTokens: 100, outputTokens: 20, costUsd: this.costPerCall, costSource: 'provider' });
    const next = this.script.shift();
    if (!next) throw new Error('script exhausted');
    return next;
  }
  drainUsage(): Array<ModelUsage | null> {
    const u = this.usage;
    this.usage = [];
    return u;
  }
}

export function step(instruction: string, target: Rect & { label?: string }, extra: Partial<Extract<GuidanceDecision, { kind: 'step' }>> = {}): GuidanceDecision {
  return { kind: 'step', instruction, target, gesture: 'click', ...extra };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
