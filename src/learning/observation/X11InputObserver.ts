import { spawn, type ChildProcess } from 'node:child_process';
import type { ActionPrimitive, KeyModifier } from '../../types/action.ts';
import { canonicalKey } from '../../os/native/KeyMap.ts';
import { execFileExecutor, type CommandExecutor } from '../../os/native/CommandRunner.ts';

/** One raw XI2 device event as printed by `xinput test-xi2 --root`. */
export interface XI2RawEvent {
  kind: 'button' | 'key';
  /** Button number (1 left, 2 middle, 3 right, 4/5 wheel, 6/7 h-wheel) or X keycode. */
  detail: number;
  x: number;
  y: number;
  /** X modifier mask (effective). */
  mods: number;
  timestamp: number;
}

export interface ObservedAction {
  action: ActionPrimitive;
  x: number;
  y: number;
  timestamp: number;
}

/**
 * Incremental parser for `xinput test-xi2 --root` output. Only KeyPress (2) and ButtonPress (4)
 * from the source device itself ("device: N (N)") are reported, so master/slave duplicates are dropped.
 */
export class XI2EventParser {
  private buffer = '';
  private current: { type: number; device?: number; source?: number; detail?: number; x?: number; y?: number; mods?: number } | null = null;

  public push(chunk: string, now: number = Date.now()): XI2RawEvent[] {
    this.buffer += chunk;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    const out: XI2RawEvent[] = [];
    for (const line of lines) this.consume(line, now, out);
    return out;
  }

  public flush(now: number = Date.now()): XI2RawEvent[] {
    const out: XI2RawEvent[] = [];
    if (this.buffer) this.consume(this.buffer, now, out);
    this.buffer = '';
    this.emit(now, out);
    return out;
  }

  private consume(line: string, now: number, out: XI2RawEvent[]): void {
    const ev = /^EVENT type (\d+)/.exec(line);
    if (ev) {
      this.emit(now, out);
      this.current = { type: Number(ev[1]) };
      return;
    }
    if (!this.current) return;
    const device = /^\s+device:\s*(\d+)\s*\((\d+)\)/.exec(line);
    if (device) {
      this.current.device = Number(device[1]);
      this.current.source = Number(device[2]);
      return;
    }
    const detail = /^\s+detail:\s*(\d+)/.exec(line);
    if (detail) {
      this.current.detail = Number(detail[1]);
      return;
    }
    const root = /^\s+root:\s*([\d.-]+)\/([\d.-]+)/.exec(line);
    if (root) {
      this.current.x = Math.round(Number(root[1]));
      this.current.y = Math.round(Number(root[2]));
      return;
    }
    const mods = /^\s+modifiers:.*effective:\s*(0x[0-9a-fA-F]+|\d+)/.exec(line);
    if (mods) this.current.mods = Number(mods[1]);
  }

  private emit(now: number, out: XI2RawEvent[]): void {
    const c = this.current;
    this.current = null;
    if (!c || (c.type !== 2 && c.type !== 4)) return;
    if (c.device === undefined || c.device !== c.source || c.detail === undefined) return;
    out.push({ kind: c.type === 4 ? 'button' : 'key', detail: c.detail, x: c.x ?? 0, y: c.y ?? 0, mods: c.mods ?? 0, timestamp: now });
  }
}

/** Parses `xmodmap -pke` into keycode -> [unshifted keysym, shifted keysym]. */
export function parseXmodmap(text: string): Map<number, [string, string]> {
  const map = new Map<number, [string, string]>();
  for (const line of text.split('\n')) {
    const m = /^keycode\s+(\d+)\s*=\s*(\S+)?(?:\s+(\S+))?/.exec(line);
    if (!m || !m[2]) continue;
    const base = m[2];
    const shifted = m[3] && m[3] !== 'NoSymbol' ? m[3] : base;
    map.set(Number(m[1]), [base, shifted]);
  }
  return map;
}

const KEYSYM_CHARS: Record<string, string> = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', apostrophe: "'",
  parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', minus: '-', period: '.', slash: '/',
  colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[',
  backslash: '\\', bracketright: ']', asciicircum: '^', underscore: '_', grave: '`', braceleft: '{', bar: '|',
  braceright: '}', asciitilde: '~', KP_Add: '+', KP_Subtract: '-', KP_Multiply: '*', KP_Divide: '/', KP_Decimal: '.',
  adiaeresis: 'ä', odiaeresis: 'ö', udiaeresis: 'ü', Adiaeresis: 'Ä', Odiaeresis: 'Ö', Udiaeresis: 'Ü', ssharp: 'ß',
  section: '§', degree: '°', EuroSign: '€',
};

const MODIFIER_KEYSYMS = /^(Shift_[LR]|Control_[LR]|Alt_[LR]|Meta_[LR]|Super_[LR]|Hyper_[LR]|ISO_Level3_Shift|ISO_Level5_Shift|Mode_switch|Caps_Lock|Num_Lock|Scroll_Lock)$/;

/** Printable character for a keysym, or null. */
export function keysymToChar(keysym: string): string | null {
  if (keysym.length === 1) return keysym;
  if (KEYSYM_CHARS[keysym] !== undefined) return KEYSYM_CHARS[keysym];
  const kp = /^KP_(\d)$/.exec(keysym);
  if (kp) return kp[1];
  return null;
}

function modifiersFromMask(mask: number): KeyModifier[] {
  const mods: KeyModifier[] = [];
  if (mask & 0x4) mods.push('Ctrl');
  if (mask & 0x8) mods.push('Alt');
  if (mask & 0x40) mods.push('Meta');
  if (mask & 0x1) mods.push('Shift');
  return mods;
}

/**
 * Turns raw XI2 events into MCCA action primitives: typed characters are merged into
 * key_type_text, shortcuts become key_press with modifiers, clicks within 450 ms at the same
 * spot become double/triple clicks, consecutive wheel steps are merged into one scroll.
 */
export class InputActionAssembler {
  private readonly keymap: Map<number, [string, string]>;
  private readonly emitAction: (a: ObservedAction) => void;
  private text = '';
  private textAt = { x: 0, y: 0, t: 0 };
  private pendingClick: ObservedAction | null = null;
  private pendingScroll: ObservedAction | null = null;
  private clickTimer: NodeJS.Timeout | null = null;
  private readonly multiClickMs: number;

  constructor(keymap: Map<number, [string, string]>, emitAction: (a: ObservedAction) => void, multiClickMs = 450) {
    this.keymap = keymap;
    this.emitAction = emitAction;
    this.multiClickMs = multiClickMs;
  }

  public handle(ev: XI2RawEvent): void {
    if (ev.kind === 'button') {
      this.handleButton(ev);
      return;
    }
    const syms = this.keymap.get(ev.detail);
    if (!syms) return;
    const shift = (ev.mods & 0x1) !== 0;
    const lock = (ev.mods & 0x2) !== 0;
    let sym = shift ? syms[1] : syms[0];
    if (MODIFIER_KEYSYMS.test(sym)) return;
    const mods = modifiersFromMask(ev.mods);
    const chord = mods.some((m) => m !== 'Shift');
    const ch = keysymToChar(sym);
    if (ch !== null && !chord) {
      this.flushPointer();
      if (!this.text) this.textAt = { x: ev.x, y: ev.y, t: ev.timestamp };
      this.text += lock && /^[a-z]$/i.test(ch) ? (shift ? ch.toLowerCase() : ch.toUpperCase()) : ch;
      return;
    }
    this.flushAll();
    if (ch !== null) sym = syms[0];
    const key = ch !== null ? keysymToChar(sym) ?? sym : canonicalKey(sym);
    const modifiers = chord ? mods : mods.filter((m) => m !== 'Shift');
    this.emitAction({ action: { type: 'key_press', key, ...(modifiers.length ? { modifiers } : {}) }, x: ev.x, y: ev.y, timestamp: ev.timestamp });
  }

  private handleButton(ev: XI2RawEvent): void {
    if (ev.detail >= 4 && ev.detail <= 7) {
      this.flushText();
      this.flushClick();
      const dy = ev.detail === 4 ? -1 : ev.detail === 5 ? 1 : 0;
      const dx = ev.detail === 6 ? -1 : ev.detail === 7 ? 1 : 0;
      const s = this.pendingScroll;
      if (s && s.action.type === 'mouse_scroll' && Math.abs(s.x - ev.x) < 5 && Math.abs(s.y - ev.y) < 5 && ev.timestamp - s.timestamp < 800) {
        s.action.deltaY += dy;
        s.action.deltaX = (s.action.deltaX ?? 0) + dx;
        s.timestamp = ev.timestamp;
        return;
      }
      this.flushScroll();
      this.pendingScroll = { action: { type: 'mouse_scroll', deltaY: dy, deltaX: dx, x: ev.x, y: ev.y }, x: ev.x, y: ev.y, timestamp: ev.timestamp };
      return;
    }
    const button = ev.detail === 1 ? 'left' : ev.detail === 3 ? 'right' : ev.detail === 2 ? 'middle' : null;
    if (!button) return;
    this.flushText();
    this.flushScroll();
    const p = this.pendingClick;
    if (p && p.action.type === 'mouse_click' && p.action.button === button && p.action.count < 3 &&
        Math.abs(p.x - ev.x) <= 4 && Math.abs(p.y - ev.y) <= 4 && ev.timestamp - p.timestamp <= this.multiClickMs) {
      p.action.count = (p.action.count + 1) as 2 | 3;
      p.timestamp = ev.timestamp;
    } else {
      this.flushClick();
      this.pendingClick = { action: { type: 'mouse_click', button, count: 1, x: ev.x, y: ev.y }, x: ev.x, y: ev.y, timestamp: ev.timestamp };
    }
    if (this.clickTimer) clearTimeout(this.clickTimer);
    this.clickTimer = setTimeout(() => this.flushClick(), this.multiClickMs + 20);
  }

  private flushText(): void {
    if (!this.text) return;
    this.emitAction({ action: { type: 'key_type_text', text: this.text }, x: this.textAt.x, y: this.textAt.y, timestamp: this.textAt.t });
    this.text = '';
  }

  private flushClick(): void {
    if (this.clickTimer) {
      clearTimeout(this.clickTimer);
      this.clickTimer = null;
    }
    if (this.pendingClick) this.emitAction(this.pendingClick);
    this.pendingClick = null;
  }

  private flushScroll(): void {
    if (this.pendingScroll) this.emitAction(this.pendingScroll);
    this.pendingScroll = null;
  }

  private flushPointer(): void {
    this.flushClick();
    this.flushScroll();
  }

  /** Emits everything still buffered (call on stop). */
  public flushAll(): void {
    this.flushPointer();
    this.flushText();
  }
}

export interface X11InputObserverOptions {
  executor?: CommandExecutor;
  /** Override the event source (tests); default spawns `xinput test-xi2 --root`. */
  spawnSource?: () => ChildProcess;
}

/**
 * Real user-input observer for X11: listens to all pointer/keyboard devices through XInput2
 * (`xinput test-xi2 --root`) and maps keycodes with `xmodmap -pke`. Needs DISPLAY, xinput and xmodmap.
 * Nothing is recorded unless start() is called; the caller is responsible for obtaining consent.
 */
export class X11InputObserver {
  private readonly executor: CommandExecutor;
  private readonly spawnSource: () => ChildProcess;
  private child: ChildProcess | null = null;
  private assembler: InputActionAssembler | null = null;
  private parser = new XI2EventParser();

  constructor(opts: X11InputObserverOptions = {}) {
    this.executor = opts.executor ?? execFileExecutor;
    this.spawnSource = opts.spawnSource ?? (() => spawn('xinput', ['test-xi2', '--root'], { stdio: ['ignore', 'pipe', 'pipe'] }));
  }

  /** Checks the requirements and returns a list of problems (empty = ready). */
  public async checkRequirements(): Promise<string[]> {
    const problems: string[] = [];
    if (process.platform !== 'linux') problems.push(`Observation recording supports Linux/X11 only (this is ${process.platform}).`);
    if (!process.env.DISPLAY) problems.push('DISPLAY is not set (an X11 session or XWayland is required).');
    for (const [bin, pkg] of [['xinput', 'xinput'], ['xmodmap', 'x11-xserver-utils'], ['xdotool', 'xdotool']]) {
      if ((await this.executor('which', [bin])).exitCode !== 0) problems.push(`${bin} not found (install the "${pkg}" package).`);
    }
    return problems;
  }

  public async start(onAction: (a: ObservedAction) => void, onError: (err: Error) => void = () => {}): Promise<void> {
    if (this.child) throw new Error('Observer already running.');
    const km = await this.executor('xmodmap', ['-pke']);
    if (km.exitCode !== 0) throw new Error(`xmodmap failed: ${km.stderr || km.stdout}`);
    const keymap = parseXmodmap(km.stdout);
    if (keymap.size === 0) throw new Error('xmodmap returned no keymap.');
    this.parser = new XI2EventParser();
    this.assembler = new InputActionAssembler(keymap, onAction);
    const child = this.spawnSource();
    this.child = child;
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      for (const ev of this.parser.push(chunk)) this.assembler?.handle(ev);
    });
    let stderr = '';
    child.stderr?.on('data', (d) => (stderr += String(d)));
    child.once('error', (err) => onError(err));
    child.once('exit', (code) => {
      if (this.child === child && code !== 0 && code !== null) onError(new Error(`xinput exited with code ${code}: ${stderr.trim()}`));
    });
  }

  /** Stops listening and emits any buffered action. */
  public stop(): void {
    const child = this.child;
    this.child = null;
    if (child) {
      child.stdout?.removeAllListeners('data');
      child.kill('SIGTERM');
    }
    for (const ev of this.parser.flush()) this.assembler?.handle(ev);
    this.assembler?.flushAll();
    this.assembler = null;
  }

  public isRunning(): boolean {
    return this.child !== null;
  }
}
