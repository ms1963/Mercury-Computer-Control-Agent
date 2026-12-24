import { EventEmitter } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import { execFileExecutor, type CommandExecutor } from '../native/CommandRunner.ts';

/**
 * Background ("stealth") seats backed by real virtual X servers.
 *
 * On Linux each virtual seat is an `Xvfb :N` process; apps are launched with DISPLAY=:N and
 * actions are sent with `xdotool` to that display, so the operator's own pointer and focus on
 * the physical display are never touched. Windows (separate desktops/WinStations) and macOS
 * are not implemented: creating a virtual seat there throws.
 */

export interface VirtualSeat {
  seatId: string;
  seatName: string;
  /** X display, e.g. ":99" (physical seat: $DISPLAY or "console"). */
  displayIdentifier: string;
  resolution: { width: number; height: number };
  /** Commands launched on this seat by MCCA (still running). */
  activeWindows: string[];
  /** True only for the physical seat (actions there move the operator's real pointer). */
  isForegroundStolen: boolean;
  /** Last pointer position MCCA sent to this seat. */
  virtualCursorPosition: { x: number; y: number };
}

export interface SeatActionDispatch {
  actionId: string;
  seatId: string;
  action: 'click' | 'double_click' | 'type' | 'hotkey' | 'scroll';
  coordinates?: { x: number; y: number };
  /** Text for 'type'; xdotool key spec for 'hotkey' (e.g. "ctrl+s"); "up"/"down" for 'scroll'. */
  text?: string;
}

export interface SeatDispatchResult {
  success: boolean;
  executedStealthily: boolean;
  primaryCursorInterrupted: boolean;
  error?: string;
}

export interface MultiSeatOptions {
  executor?: CommandExecutor;
  platform?: NodeJS.Platform;
  /** Xvfb binary (default MCCA_XVFB_BIN or "Xvfb"). */
  xvfbBin?: string;
  /** First display number to try for virtual seats (default 90). */
  firstDisplay?: number;
}

interface SeatRuntime {
  server?: ChildProcess;
  apps: ChildProcess[];
}

export class MultiSeatDesktopManager extends EventEmitter {
  private seats: Map<string, VirtualSeat> = new Map();
  private runtime: Map<string, SeatRuntime> = new Map();
  private defaultPrimarySeatId: string = 'seat-primary-physical';
  private executor: CommandExecutor;
  private platform: NodeJS.Platform;
  private xvfbBin: string;
  private nextDisplay: number;

  constructor(options: MultiSeatOptions = {}) {
    super();
    this.executor = options.executor || execFileExecutor;
    this.platform = options.platform || process.platform;
    this.xvfbBin = options.xvfbBin || process.env.MCCA_XVFB_BIN || 'Xvfb';
    this.nextDisplay = options.firstDisplay ?? 90;
    this.seats.set(this.defaultPrimarySeatId, {
      seatId: this.defaultPrimarySeatId,
      seatName: 'Primary Physical Interactive Seat',
      displayIdentifier: process.env.DISPLAY || 'console',
      resolution: { width: 0, height: 0 }, // unknown; use DisplayManager.detect() for real geometry
      activeWindows: [],
      isForegroundStolen: true,
      virtualCursorPosition: { x: 0, y: 0 }
    });
    this.runtime.set(this.defaultPrimarySeatId, { apps: [] });
  }

  private static displaySocket(n: number): string {
    return `/tmp/.X11-unix/X${n}`;
  }

  /** Starts a new Xvfb display and registers it as a seat. Linux only. */
  public async createStealthVirtualSeat(seatName: string, resolution: { width: number; height: number } = { width: 1920, height: 1080 }): Promise<VirtualSeat> {
    if (this.platform !== 'linux') {
      throw new Error(`Virtual seats are only implemented on Linux (Xvfb); platform is ${this.platform}`);
    }
    let n = this.nextDisplay;
    while (fs.existsSync(MultiSeatDesktopManager.displaySocket(n)) || fs.existsSync(`/tmp/.X${n}-lock`)) n++;
    this.nextDisplay = n + 1;
    const display = `:${n}`;

    const server = spawn(this.xvfbBin, [display, '-screen', '0', `${resolution.width}x${resolution.height}x24`, '-nolisten', 'tcp'], { stdio: 'ignore' });
    const started = await new Promise<string | null>((resolve) => {
      let done = false;
      const finish = (err: string | null) => { if (!done) { done = true; clearInterval(poll); clearTimeout(timer); resolve(err); } };
      server.once('error', (e) => finish(`Cannot start ${this.xvfbBin}: ${e.message} (install the xvfb package)`));
      server.once('exit', (code) => finish(`${this.xvfbBin} ${display} exited with code ${code}`));
      const poll = setInterval(() => { if (fs.existsSync(MultiSeatDesktopManager.displaySocket(n))) finish(null); }, 50);
      const timer = setTimeout(() => finish(`${this.xvfbBin} ${display} did not come up within 10 s`), 10000);
    });
    if (started) {
      try { server.kill('SIGTERM'); } catch {}
      throw new Error(started);
    }

    const seatId = `seat-xvfb-${n}`;
    const seat: VirtualSeat = {
      seatId,
      seatName,
      displayIdentifier: display,
      resolution,
      activeWindows: [],
      isForegroundStolen: false,
      virtualCursorPosition: { x: 0, y: 0 }
    };
    this.seats.set(seatId, seat);
    this.runtime.set(seatId, { server, apps: [] });
    this.emit('stealth_seat_created', seat);
    return seat;
  }

  /** Launches a program on the seat's display (no shell). Returns the child PID; throws if it cannot be started. */
  public launchAppOnSeat(seatId: string, command: string, args: string[] = []): number {
    const seat = this.seats.get(seatId);
    const rt = this.runtime.get(seatId);
    if (!seat || !rt) throw new Error(`Virtual seat ${seatId} does not exist`);
    const env = seat.displayIdentifier.startsWith(':') ? { ...process.env, DISPLAY: seat.displayIdentifier } : process.env;
    const child = spawn(command, args, { stdio: 'ignore', env, detached: false });
    const label = [command, ...args].join(' ');
    child.once('error', (e) => this.emit('app_error', { seatId, command: label, error: e.message }));
    child.once('exit', () => {
      seat.activeWindows = seat.activeWindows.filter(w => w !== label);
      rt.apps = rt.apps.filter(a => a !== child);
    });
    // spawn() leaves pid undefined when the program cannot be started (e.g. not installed).
    if (child.pid === undefined) throw new Error(`Could not start "${command}" on seat ${seatId} (is it installed?)`);
    rt.apps.push(child);
    seat.activeWindows.push(label);
    this.emit('app_assigned', { seatId, appTitle: label });
    return child.pid;
  }

  /** Lists window titles visible on the seat's display (xdotool). */
  public async listWindowTitles(seatId: string): Promise<string[]> {
    const seat = this.seats.get(seatId);
    if (!seat) throw new Error(`Virtual seat ${seatId} does not exist`);
    const env = { DISPLAY: seat.displayIdentifier };
    const ids = await this.executor('xdotool', ['search', '--onlyvisible', '--name', '.'], { env, timeoutMs: 5000 });
    if (ids.exitCode !== 0) return [];
    const titles: string[] = [];
    for (const id of ids.stdout.split(/\s+/).filter(Boolean)) {
      const r = await this.executor('xdotool', ['getwindowname', id], { env, timeoutMs: 5000 });
      if (r.exitCode === 0 && r.stdout.trim()) titles.push(r.stdout.trim());
    }
    return titles;
  }

  /** Executes an action on the seat's display with xdotool. */
  public async dispatchStealthAction(dispatch: SeatActionDispatch): Promise<SeatDispatchResult> {
    const seat = this.seats.get(dispatch.seatId);
    if (!seat) throw new Error(`Virtual seat ${dispatch.seatId} does not exist`);
    if (this.platform !== 'linux' || !seat.displayIdentifier.startsWith(':')) {
      return { success: false, executedStealthily: false, primaryCursorInterrupted: false, error: 'Seat actions require an X display (Linux)' };
    }
    const args: string[] = [];
    const c = dispatch.coordinates;
    if (c) args.push('mousemove', '--sync', String(Math.round(c.x)), String(Math.round(c.y)));
    switch (dispatch.action) {
      case 'click': args.push('click', '1'); break;
      case 'double_click': args.push('click', '--repeat', '2', '1'); break;
      case 'scroll': args.push('click', dispatch.text === 'up' ? '4' : '5'); break;
      case 'type': args.push('type', '--delay', '12', '--', dispatch.text || ''); break;
      case 'hotkey': args.push('key', '--', dispatch.text || ''); break;
    }
    const res = await this.executor('xdotool', args, { env: { DISPLAY: seat.displayIdentifier }, timeoutMs: 15000 });
    const ok = res.exitCode === 0;
    if (ok && c) seat.virtualCursorPosition = { x: Math.round(c.x), y: Math.round(c.y) };
    this.emit('stealth_action_dispatched', dispatch);
    return {
      success: ok,
      executedStealthily: ok && !seat.isForegroundStolen,
      primaryCursorInterrupted: ok && seat.isForegroundStolen,
      error: ok ? undefined : (res.stderr.trim() || `xdotool exited with ${res.exitCode}`)
    };
  }

  /** Stops the seat's apps and its Xvfb server. */
  public async closeSeat(seatId: string): Promise<boolean> {
    if (seatId === this.defaultPrimarySeatId) return false;
    const rt = this.runtime.get(seatId);
    if (!this.seats.has(seatId) || !rt) return false;
    for (const app of rt.apps) { try { app.kill('SIGTERM'); } catch {} }
    if (rt.server && rt.server.exitCode === null) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => { try { rt.server!.kill('SIGKILL'); } catch {} resolve(); }, 3000);
        rt.server!.once('exit', () => { clearTimeout(t); resolve(); });
        rt.server!.kill('SIGTERM');
      });
    }
    this.runtime.delete(seatId);
    this.seats.delete(seatId);
    this.emit('seat_closed', { seatId });
    return true;
  }

  public async closeAll(): Promise<void> {
    for (const id of [...this.seats.keys()]) await this.closeSeat(id);
  }

  public getSeat(seatId: string): VirtualSeat | undefined {
    return this.seats.get(seatId);
  }

  public listSeats(): VirtualSeat[] {
    return Array.from(this.seats.values());
  }
}
