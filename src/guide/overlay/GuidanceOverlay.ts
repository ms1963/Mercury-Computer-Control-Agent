import { spawn, type ChildProcess } from 'node:child_process';
import { commandExists, execFileExecutor, type CommandExecutor } from '../../os/native/CommandRunner.ts';
import { selectLinuxBackend } from '../../os/WaylandController.ts';
import type { OverlayFrame, Rect } from '../GuidanceGeometry.ts';
import { MACOS_OVERLAY_JXA, WINDOWS_OVERLAY_PS, X11_OVERLAY_PY } from './OverlayScripts.ts';

/** What the helper reports after drawing a frame. */
export interface OverlayShown {
  /** Real label rectangle after the helper measured the text. */
  label: Rect;
  /** How clicks reach the control: input-shape / ignoresMouseEvents / WS_EX_TRANSPARENT, or geometry (ring outside the box). */
  clickThrough: string;
}

/** On-screen highlight used by guidance mode. */
export interface IGuidanceOverlay {
  start(): Promise<void>;
  show(frame: OverlayFrame): Promise<OverlayShown>;
  hide(): Promise<void>;
  /** Removes every overlay window and ends the helper process. Safe to call repeatedly. */
  close(): Promise<void>;
  /** Synchronous last-resort cleanup (process exit, emergency stop). */
  kill(): void;
  readonly isRunning: boolean;
}

/** Raised when the overlay cannot run on this machine; the message says what is missing and how to install it. */
export class OverlayUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OverlayUnavailableError';
  }
}

export interface OverlayCommand {
  kind: 'x11' | 'macos' | 'windows';
  command: string;
  args: string[];
}

export const WAYLAND_OVERLAY_MESSAGE =
  'On-screen guidance is not available on Wayland: Wayland does not let an ordinary client place an always-on-top, click-through ' +
  'window at absolute screen coordinates (that needs the compositor-specific wlr-layer-shell protocol, which no standard system tool exposes). ' +
  'Log into an X11 session ("Ubuntu on Xorg" / "GNOME on Xorg") to use "mcca guide".';

export const TKINTER_INSTALL_HINT =
  'Install it with: sudo apt install python3-tk (Debian/Ubuntu), sudo dnf install python3-tkinter (Fedora), sudo pacman -S tk (Arch), sudo zypper install python3-tk (openSUSE).';

/**
 * The helper process for this platform. The script is a fixed constant passed as one argument; frame text
 * only ever travels as JSON on stdin, so overlay text cannot inject into Python, JXA or PowerShell.
 */
export function overlayCommand(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): OverlayCommand {
  if (platform === 'linux') {
    if (selectLinuxBackend(env) === 'wayland') throw new OverlayUnavailableError(WAYLAND_OVERLAY_MESSAGE);
    if (!env.DISPLAY) throw new OverlayUnavailableError('On-screen guidance needs an X11 display, but DISPLAY is not set.');
    return { kind: 'x11', command: 'python3', args: ['-u', '-c', X11_OVERLAY_PY] };
  }
  if (platform === 'darwin') return { kind: 'macos', command: 'osascript', args: ['-l', 'JavaScript', '-e', MACOS_OVERLAY_JXA] };
  if (platform === 'win32') {
    const encoded = Buffer.from(WINDOWS_OVERLAY_PS, 'utf16le').toString('base64');
    return { kind: 'windows', command: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded] };
  }
  throw new OverlayUnavailableError(`On-screen guidance is not supported on platform "${platform}".`);
}

export interface OverlayCheck {
  ok: boolean;
  detail: string;
}

/** Prerequisite check for `mcca doctor` and for the start of every guidance session. */
export async function checkOverlayPrerequisites(
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  executor: CommandExecutor = execFileExecutor
): Promise<OverlayCheck> {
  let cmd: OverlayCommand;
  try {
    cmd = overlayCommand(platform, env);
  } catch (err: any) {
    return { ok: false, detail: err.message };
  }
  if (cmd.kind === 'x11') {
    if (!(await commandExists('python3', executor))) return { ok: false, detail: `python3 is missing (the X11 overlay helper runs on python3 + tkinter). ${TKINTER_INSTALL_HINT.replace('Install it', 'Install python3 and tkinter')}` };
    const res = await executor('python3', ['-c', "import tkinter, ctypes.util; print('xext=' + (ctypes.util.find_library('Xext') or ''))"], { timeoutMs: 15000 });
    if (res.exitCode !== 0) return { ok: false, detail: `python3 tkinter is missing (needed for the X11 overlay window). ${TKINTER_INSTALL_HINT}` };
    const xext = /xext=(\S+)/.test(res.stdout);
    return {
      ok: true,
      detail: xext
        ? 'X11 overlay: python3 + tkinter, click-through via XShape input region (libXext)'
        : 'X11 overlay: python3 + tkinter; libXext not found, so the label is not click-through (the ring never covers the control). Install libxext6 for full click-through.',
    };
  }
  if (cmd.kind === 'macos') {
    return (await commandExists('osascript', executor))
      ? { ok: true, detail: 'macOS overlay: osascript (JXA + AppKit), built in' }
      : { ok: false, detail: 'osascript not found (it is part of macOS).' };
  }
  return (await commandExists('powershell.exe', executor)) || (await commandExists('powershell', executor))
    ? { ok: true, detail: 'Windows overlay: PowerShell + WinForms, built in' }
    : { ok: false, detail: 'powershell.exe not found (it is part of Windows).' };
}

type SpawnFn = (command: string, args: string[]) => ChildProcess;

export interface ProcessOverlayOptions {
  /** Replaces child_process.spawn (tests). */
  spawn?: SpawnFn;
  startTimeoutMs?: number;
  commandTimeoutMs?: number;
}

/** All live helpers of this process, so they are killed even when the process exits abruptly. */
const liveHelpers = new Set<ChildProcess>();
let exitHookInstalled = false;
function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.on('exit', () => {
    for (const c of liveHelpers) {
      try { c.kill(); } catch { /* already gone */ }
    }
  });
}

/** Number of overlay helper processes still running (tests and doctor). */
export function liveOverlayHelpers(): number {
  return liveHelpers.size;
}

/**
 * Overlay driven by one long-lived native helper speaking JSON lines over stdin/stdout.
 * The helper also ends by itself when its stdin closes, so it cannot outlive MCCA.
 */
export class ProcessOverlay implements IGuidanceOverlay {
  private readonly cmd: OverlayCommand;
  private readonly spawnFn: SpawnFn;
  private readonly startTimeoutMs: number;
  private readonly commandTimeoutMs: number;
  private child: ChildProcess | null = null;
  private buffer = '';
  private nextId = 1;
  private waiters = new Map<number | 'ready', { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private stderr = '';
  private exited = false;
  /** Set by kill(): the overlay counts as stopped at once, even before the OS reports the exit (Windows reports it late). */
  private killed = false;
  public clickThrough = 'unknown';

  constructor(cmd: OverlayCommand, opts: ProcessOverlayOptions = {}) {
    this.cmd = cmd;
    this.spawnFn = opts.spawn ?? ((c, a) => spawn(c, a, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }));
    this.startTimeoutMs = opts.startTimeoutMs ?? 20000;
    this.commandTimeoutMs = opts.commandTimeoutMs ?? 8000;
  }

  public get isRunning(): boolean {
    return !!this.child && !this.exited && !this.killed;
  }

  public get kind(): string {
    return this.cmd.kind;
  }

  public async start(): Promise<void> {
    if (this.child) return;
    installExitHook();
    const child = this.spawnFn(this.cmd.command, this.cmd.args);
    this.child = child;
    liveHelpers.add(child);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => this.onData(d));
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => { this.stderr = (this.stderr + d).slice(-2000); });
    child.stdin?.on('error', () => { /* helper gone; reported through exit */ });
    const onGone = (why: string) => {
      this.exited = true;
      liveHelpers.delete(child);
      const err = new Error(`Overlay helper ended (${why})${this.stderr.trim() ? `: ${this.stderr.trim().split('\n').slice(-3).join(' | ')}` : ''}`);
      for (const w of this.waiters.values()) w.reject(err);
      this.waiters.clear();
    };
    child.on('error', (e: any) => onGone(e.code === 'ENOENT' ? `${this.cmd.command} not found` : e.message));
    child.on('exit', (code, signal) => onGone(signal ? `signal ${signal}` : `exit code ${code}`));
    let ready: any;
    try {
      ready = await this.await('ready', this.startTimeoutMs, 'start');
    } catch (err) {
      this.kill(); // a helper that never became ready must not stay behind
      throw err;
    }
    if (ready.error) {
      this.kill();
      const hint = this.cmd.kind === 'x11' && /tkinter/.test(ready.error) ? ` ${TKINTER_INSTALL_HINT}` : '';
      throw new OverlayUnavailableError(`Overlay helper could not start: ${ready.error}.${hint}`);
    }
    this.clickThrough = String(ready.clickThrough || 'unknown');
  }

  public async show(frame: OverlayFrame): Promise<OverlayShown> {
    const r = await this.send({ cmd: 'show', box: frame.box, label: frame.label, bounds: frame.bounds, text: frame.text, step: frame.step });
    if (r.clickThrough) this.clickThrough = String(r.clickThrough);
    const l = r.label || {};
    return { label: { x: Number(l.x) || 0, y: Number(l.y) || 0, w: Number(l.w) || 0, h: Number(l.h) || 0 }, clickThrough: this.clickThrough };
  }

  public async hide(): Promise<void> {
    if (!this.isRunning) return;
    await this.send({ cmd: 'hide' });
  }

  public async close(): Promise<void> {
    const child = this.child;
    if (!child || this.exited) {
      this.kill();
      return;
    }
    try {
      await Promise.race([this.send({ cmd: 'quit' }), new Promise((r) => setTimeout(r, 1500))]);
    } catch {
      // fall through to kill
    }
    await new Promise<void>((resolve) => {
      if (this.exited) return resolve();
      const t = setTimeout(() => { this.kill(); resolve(); }, 1500);
      child.once('exit', () => { clearTimeout(t); resolve(); });
      try { child.stdin?.end(); } catch { /* closed */ }
    });
    this.kill();
  }

  public kill(): void {
    const child = this.child;
    if (!child) return;
    this.killed = true;
    try { child.stdin?.destroy(); } catch { /* closed */ }
    if (!this.exited) {
      try { child.kill(); } catch { /* gone */ }
    }
    liveHelpers.delete(child);
  }

  private async send(msg: Record<string, unknown>): Promise<any> {
    if (!this.child || this.exited) throw new Error('Overlay helper is not running.');
    const id = this.nextId++;
    const p = this.await(id, this.commandTimeoutMs, String(msg.cmd));
    this.child.stdin?.write(`${JSON.stringify({ ...msg, id })}\n`);
    const r = await p;
    if (r.ok === false) throw new Error(`Overlay helper error: ${r.error || 'unknown'}`);
    return r;
  }

  private await(key: number | 'ready', timeoutMs: number, what: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.waiters.delete(key);
        reject(new Error(`Overlay helper did not answer "${what}" within ${timeoutMs} ms.`));
      }, timeoutMs);
      this.waiters.set(key, {
        resolve: (v) => { clearTimeout(t); resolve(v); },
        reject: (e) => { clearTimeout(t); reject(e); },
      });
    });
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    for (let nl = this.buffer.indexOf('\n'); nl >= 0; nl = this.buffer.indexOf('\n')) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!line.startsWith('{')) continue;
      let msg: any;
      try { msg = JSON.parse(line); } catch { continue; }
      const key: number | 'ready' = msg.ready || (msg.error && msg.id === undefined && this.waiters.has('ready')) ? 'ready' : Number(msg.id);
      const w = this.waiters.get(key);
      if (w) {
        this.waiters.delete(key);
        w.resolve(msg);
      }
    }
  }
}

/** The real overlay for the current platform; throws OverlayUnavailableError with install instructions. */
export function createGuidanceOverlay(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): ProcessOverlay {
  return new ProcessOverlay(overlayCommand(platform, env));
}
