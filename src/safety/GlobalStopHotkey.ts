import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { execFileExecutor, type CommandExecutor } from '../os/native/CommandRunner.ts';
import { parseXmodmap } from '../learning/observation/X11InputObserver.ts';

/** Default system-wide emergency stop combination. Override with MCCA_STOP_HOTKEY ("off" disables it). */
export const DEFAULT_STOP_HOTKEY = 'Ctrl+Alt+Escape';

export type HotkeyModifier = 'ctrl' | 'alt' | 'shift' | 'super';

export interface HotkeyCombo {
  modifiers: HotkeyModifier[];
  /** Canonical key name: a single lower-case character, or one of NAMED_KEYS (e.g. "escape", "f12"). */
  key: string;
  /** Human-readable form, e.g. "Ctrl+Alt+Escape". */
  label: string;
}

export interface HotkeyStatus {
  active: boolean;
  combo: string | null;
  /** Why the hotkey is not active (disabled, unsupported platform, missing tool, ...). */
  reason?: string;
}

const MODIFIER_ALIASES: Record<string, HotkeyModifier> = {
  ctrl: 'ctrl', control: 'ctrl', strg: 'ctrl',
  alt: 'alt', option: 'alt', opt: 'alt',
  shift: 'shift',
  super: 'super', win: 'super', meta: 'super', cmd: 'super', command: 'super',
};
const MODIFIER_ORDER: HotkeyModifier[] = ['ctrl', 'alt', 'shift', 'super'];
const MODIFIER_LABEL: Record<HotkeyModifier, string> = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', super: 'Super' };

const NAMED_KEYS: Record<string, string> = {
  esc: 'escape', escape: 'escape', pause: 'pause', break: 'pause', space: 'space',
  backspace: 'backspace', delete: 'delete', del: 'delete', end: 'end', home: 'home', insert: 'insert',
};
for (let i = 1; i <= 12; i++) NAMED_KEYS[`f${i}`] = `f${i}`;

/** Parses "Ctrl+Alt+Escape" style strings. Throws with a readable message on invalid input. */
export function parseHotkey(spec: string): HotkeyCombo {
  const parts = spec.split('+').map((p) => p.trim().toLowerCase()).filter(Boolean);
  if (parts.length < 2) throw new Error(`Invalid hotkey "${spec}": use at least one modifier and one key, e.g. ${DEFAULT_STOP_HOTKEY}.`);
  const mods = new Set<HotkeyModifier>();
  for (const p of parts.slice(0, -1)) {
    const m = MODIFIER_ALIASES[p];
    if (!m) throw new Error(`Invalid hotkey "${spec}": unknown modifier "${p}" (use Ctrl, Alt, Shift or Super).`);
    mods.add(m);
  }
  const last = parts[parts.length - 1];
  let key: string;
  if (NAMED_KEYS[last]) key = NAMED_KEYS[last];
  else if (/^[a-z0-9]$/.test(last)) key = last;
  else throw new Error(`Invalid hotkey "${spec}": unsupported key "${last}" (use a letter, digit, Escape, Pause, F1-F12, ...).`);
  const modifiers = MODIFIER_ORDER.filter((m) => mods.has(m));
  const keyLabel = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1);
  return { modifiers, key, label: [...modifiers.map((m) => MODIFIER_LABEL[m]), keyLabel].join('+') };
}

/** Reads MCCA_STOP_HOTKEY. Returns null when disabled ("off", "none", "0", "false"). */
export function hotkeyFromEnv(env: NodeJS.ProcessEnv = process.env): HotkeyCombo | null {
  const raw = (env.MCCA_STOP_HOTKEY ?? '').trim();
  if (/^(off|none|0|false|disabled?)$/i.test(raw)) return null;
  return parseHotkey(raw || DEFAULT_STOP_HOTKEY);
}

// ---------------------------------------------------------------- X11 (Linux)

const X11_MASK: Record<HotkeyModifier, number> = { shift: 0x1, ctrl: 0x4, alt: 0x8, super: 0x40 };

/** X keysym name for a canonical key ("escape" -> "Escape", "f12" -> "F12", "q" -> "q"). */
export function x11Keysym(key: string): string {
  const special: Record<string, string> = { escape: 'Escape', pause: 'Pause', space: 'space', backspace: 'BackSpace', delete: 'Delete', end: 'End', home: 'Home', insert: 'Insert' };
  if (special[key]) return special[key];
  if (/^f\d+$/.test(key)) return key.toUpperCase();
  return key;
}

/** Slave keyboards from `xinput list --short` (power/sleep buttons and similar non-keyboards are skipped). */
export function parseX11Keyboards(listing: string): Array<{ id: number; name: string }> {
  const out: Array<{ id: number; name: string }> = [];
  for (const line of listing.split('\n')) {
    const m = /^[\s\W]*(.+?)\s+id=(\d+)\s+\[slave\s+keyboard/.exec(line);
    if (m && !/power button|sleep button|video bus|lid switch|webcam|camera|headphone|speaker/i.test(m[1])) out.push({ id: Number(m[2]), name: m[1].trim() });
  }
  return out;
}

const X11_MODIFIER_KEYSYMS: Record<string, HotkeyModifier> = {
  Control_L: 'ctrl', Control_R: 'ctrl', Alt_L: 'alt', Alt_R: 'alt', Meta_L: 'alt', Meta_R: 'alt',
  Shift_L: 'shift', Shift_R: 'shift', Super_L: 'super', Super_R: 'super',
};

/**
 * Tracks key state from `xinput test <id>` lines ("key press   37", "key release 37") of all keyboards
 * and reports when the combination's key goes down while exactly the required modifiers are held.
 * XInput1 device events are used on purpose: selecting XI2 ButtonPress on the root window is exclusive
 * (a window manager or another listener makes it fail with BadAccess); key-event selection is not.
 */
export class X11HotkeyTracker {
  private readonly held = new Map<string, Set<number>>();
  private readonly combo: HotkeyCombo;
  private readonly keymap: Map<number, [string, string]>;
  private readonly buffers = new Map<string, string>();

  constructor(combo: HotkeyCombo, keymap: Map<number, [string, string]>) {
    this.combo = combo;
    this.keymap = keymap;
  }

  /** Feeds raw output from one device; returns how many times the combination was pressed. */
  public push(device: string, chunk: string): number {
    const text = (this.buffers.get(device) ?? '') + chunk;
    const lines = text.split('\n');
    this.buffers.set(device, lines.pop() ?? '');
    let hits = 0;
    for (const line of lines) {
      const m = /^key (press|release)\s+(\d+)/.exec(line.trim());
      if (m && this.handle(device, m[1] === 'press', Number(m[2]))) hits++;
    }
    return hits;
  }

  public handle(device: string, press: boolean, keycode: number): boolean {
    let set = this.held.get(device);
    if (!set) this.held.set(device, (set = new Set()));
    if (!press) {
      set.delete(keycode);
      return false;
    }
    const isRepeat = set.has(keycode);
    set.add(keycode);
    const syms = this.keymap.get(keycode);
    if (!syms || isRepeat) return false;
    const want = x11Keysym(this.combo.key).toLowerCase();
    if (syms[0].toLowerCase() !== want && syms[1].toLowerCase() !== want) return false;
    const mods = new Set<HotkeyModifier>();
    for (const keys of this.held.values()) {
      for (const kc of keys) {
        const m = X11_MODIFIER_KEYSYMS[this.keymap.get(kc)?.[0] ?? ''];
        if (m) mods.add(m);
      }
    }
    return mods.size === this.combo.modifiers.length && this.combo.modifiers.every((m) => mods.has(m));
  }
}

// ---------------------------------------------------------------- Windows

const WIN_VK_MOD: Record<HotkeyModifier, number> = { ctrl: 0x11, alt: 0x12, shift: 0x10, super: 0x5b };

export function windowsVirtualKey(key: string): number {
  const named: Record<string, number> = { escape: 0x1b, pause: 0x13, space: 0x20, backspace: 0x08, delete: 0x2e, end: 0x23, home: 0x24, insert: 0x2d };
  if (named[key] !== undefined) return named[key];
  const f = /^f(\d+)$/.exec(key);
  if (f) return 0x70 + Number(f[1]) - 1;
  return key.toUpperCase().charCodeAt(0); // A-Z and 0-9 share their ASCII codes
}

/** PowerShell script that prints "MCCA_HOTKEY" each time the combo goes down (GetAsyncKeyState polling, 40 ms). */
export function windowsHotkeyScript(combo: HotkeyCombo): string {
  const vks = [...combo.modifiers.map((m) => WIN_VK_MOD[m]), windowsVirtualKey(combo.key)];
  return [
    "$ErrorActionPreference='Stop'",
    'Add-Type -Namespace MCCA -Name Keys -MemberDefinition \'[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);\'',
    `$vks=@(${vks.join(',')})`,
    "[Console]::Out.WriteLine('MCCA_HOTKEY_READY');[Console]::Out.Flush()",
    '$was=$false',
    'while($true){',
    '  $down=$true; foreach($vk in $vks){ if(([MCCA.Keys]::GetAsyncKeyState($vk) -band 0x8000) -eq 0){$down=$false;break} }',
    "  if($down -and -not $was){[Console]::Out.WriteLine('MCCA_HOTKEY');[Console]::Out.Flush()}",
    '  $was=$down; Start-Sleep -Milliseconds 40',
    '}',
  ].join('\n');
}

// ---------------------------------------------------------------- macOS

const MAC_FLAG: Record<HotkeyModifier, number> = { shift: 0x20000, ctrl: 0x40000, alt: 0x80000, super: 0x100000 };

export function macKeyCode(key: string): number {
  const named: Record<string, number> = { escape: 53, space: 49, backspace: 51, delete: 117, end: 119, home: 115, f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111 };
  if (named[key] !== undefined) return named[key];
  const letters: Record<string, number> = { a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17, '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '9': 25, '7': 26, '8': 28, '0': 29, o: 31, u: 32, i: 34, p: 35, l: 37, j: 38, k: 40, n: 45, m: 46 };
  if (letters[key] !== undefined) return letters[key];
  throw new Error(`Key "${key}" is not supported for the macOS stop hotkey.`);
}

/**
 * JXA script polling CoreGraphics key/modifier state (CGEventSourceKeyState / CGEventSourceFlagsState,
 * combined session state). macOS may require Input Monitoring or Accessibility permission for the terminal.
 */
export function macHotkeyScript(combo: HotkeyCombo): string {
  const flags = combo.modifiers.reduce((m, k) => m | MAC_FLAG[k], 0);
  const all = MAC_FLAG.shift | MAC_FLAG.ctrl | MAC_FLAG.alt | MAC_FLAG.super;
  return [
    "ObjC.import('CoreGraphics');",
    "ObjC.import('Foundation');",
    'function out(s){ $.NSFileHandle.fileHandleWithStandardOutput.writeData($(s + "\\n").dataUsingEncoding($.NSUTF8StringEncoding)); }',
    "out('MCCA_HOTKEY_READY');",
    'var was = false;',
    'while (true) {',
    `  var f = $.CGEventSourceFlagsState(0) & ${all};`,
    `  var down = f === ${flags} && $.CGEventSourceKeyState(0, ${macKeyCode(combo.key)});`,
    "  if (down && !was) out('MCCA_HOTKEY');",
    '  was = !!down;',
    '  delay(0.04);',
    '}',
  ].join('\n');
}

// ---------------------------------------------------------------- listener

export interface GlobalStopHotkeyOptions {
  combo?: HotkeyCombo | null;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  executor?: CommandExecutor;
  /** Override process creation (tests). */
  spawnProcess?: (command: string, args: string[]) => ChildProcess;
}

/**
 * Real system-wide emergency-stop hotkey. Emits 'trigger' when the combination is pressed in any window.
 *  - Linux/X11: reads key events of every keyboard (`xinput test <id>`) – no grab, other keys are not affected.
 *  - Windows: PowerShell + user32 GetAsyncKeyState polling.
 *  - macOS: JXA (osascript) polling CoreGraphics key state.
 * start() resolves with the status; it never pretends to be active when the listener could not start.
 */
export class GlobalStopHotkey extends EventEmitter {
  private readonly combo: HotkeyCombo | null;
  private readonly comboError: string | null = null;
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly executor: CommandExecutor;
  private readonly spawnProcess: (command: string, args: string[]) => ChildProcess;
  private child: ChildProcess | null = null;
  /** All listener processes (X11 runs one per keyboard). */
  private extraChildren: ChildProcess[] = [];
  private starting: Promise<HotkeyStatus> | null = null;
  /** Incremented by stop(); a start that finishes after a stop() kills its own process. */
  private generation = 0;
  private status: HotkeyStatus = { active: false, combo: null, reason: 'not started' };

  constructor(opts: GlobalStopHotkeyOptions = {}) {
    super();
    this.env = opts.env ?? process.env;
    this.platform = opts.platform ?? process.platform;
    this.executor = opts.executor ?? execFileExecutor;
    this.spawnProcess = opts.spawnProcess ?? ((cmd, args) => spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }));
    let combo: HotkeyCombo | null = null;
    if (opts.combo !== undefined) combo = opts.combo;
    else {
      try {
        combo = hotkeyFromEnv(this.env);
      } catch (err: any) {
        this.comboError = err.message;
      }
    }
    this.combo = combo;
  }

  public getCombo(): HotkeyCombo | null {
    return this.combo;
  }

  public getStatus(): HotkeyStatus {
    return { ...this.status };
  }

  public isRunning(): boolean {
    return this.child !== null;
  }

  public start(): Promise<HotkeyStatus> {
    if (this.child) return Promise.resolve(this.getStatus());
    if (!this.starting) {
      const gen = this.generation;
      this.starting = this.doStart().then((st) => {
        this.starting = null;
        if (gen !== this.generation) {
          this.killChild();
          return this.setStatus(false, 'stopped');
        }
        return st;
      });
    }
    return this.starting;
  }

  private async doStart(): Promise<HotkeyStatus> {
    if (this.comboError) return this.setStatus(false, this.comboError);
    if (!this.combo) return this.setStatus(false, 'disabled (MCCA_STOP_HOTKEY=off)');
    try {
      if (this.platform === 'linux') await this.startX11(this.combo);
      else if (this.platform === 'win32') await this.startScript('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(windowsHotkeyScript(this.combo), 'utf16le').toString('base64')]);
      else if (this.platform === 'darwin') await this.startScript('osascript', ['-l', 'JavaScript', '-e', macHotkeyScript(this.combo)]);
      else return this.setStatus(false, `not supported on ${this.platform}`);
    } catch (err: any) {
      this.killChild();
      return this.setStatus(false, err?.message || String(err));
    }
    return this.setStatus(true);
  }

  /** Stops the listener (also one that is still starting). */
  public stop(): void {
    this.generation++;
    this.killChild();
    if (this.status.active) this.status = { active: false, combo: this.combo?.label ?? null, reason: 'stopped' };
  }

  private killChild(): void {
    const all = new Set([...this.extraChildren, ...(this.child ? [this.child] : [])]);
    this.child = null;
    this.extraChildren = [];
    for (const child of all) {
      child.stdout?.removeAllListeners('data');
      child.removeAllListeners('exit');
      child.kill('SIGTERM');
    }
  }

  private setStatus(active: boolean, reason?: string): HotkeyStatus {
    this.status = { active, combo: this.combo?.label ?? null, ...(active ? {} : { reason }) };
    return this.getStatus();
  }

  private fire(): void {
    this.emit('trigger', { combo: this.combo?.label, timestamp: Date.now() });
  }

  private async startX11(combo: HotkeyCombo): Promise<void> {
    if (!this.env.DISPLAY) throw new Error('DISPLAY is not set (needs an X11 session or XWayland)');
    const km = await this.executor('xmodmap', ['-pke'], { timeoutMs: 5000 });
    if (km.exitCode !== 0) throw new Error(km.exitCode === 127 ? 'xmodmap not found (install x11-xserver-utils)' : `xmodmap failed: ${(km.stderr || km.stdout).trim()}`);
    const keymap = parseXmodmap(km.stdout);
    const want = x11Keysym(combo.key).toLowerCase();
    if (![...keymap.values()].some(([a, b]) => a.toLowerCase() === want || b.toLowerCase() === want)) throw new Error(`key ${combo.label} is not on the current keyboard map`);
    const list = await this.executor('xinput', ['list', '--short'], { timeoutMs: 5000 });
    if (list.exitCode !== 0) throw new Error(list.exitCode === 127 ? 'xinput not found (install the xinput package)' : `xinput list failed: ${(list.stderr || list.stdout).trim()}`);
    const keyboards = parseX11Keyboards(list.stdout);
    if (!keyboards.length) throw new Error('no keyboard found by "xinput list"');
    const tracker = new X11HotkeyTracker(combo, keymap);
    const started: ChildProcess[] = [];
    try {
      // All keyboards start in parallel; each listener must survive its start-up window.
      await Promise.all(
        keyboards.map((kb) => {
          const child = this.spawnProcess('xinput', ['test', String(kb.id)]);
          started.push(child);
          this.extraChildren.push(child);
          return this.waitForStart(child, () => {
            child.stdout?.setEncoding('utf8');
            child.stdout?.on('data', (chunk: string) => {
              for (let i = tracker.push(String(kb.id), chunk); i > 0; i--) this.fire();
            });
          }, 'xinput', 'xinput not found (install the xinput package)');
        })
      );
    } catch (err) {
      for (const c of started) c.kill('SIGTERM');
      this.extraChildren = [];
      this.child = null;
      throw err;
    }
  }

  private async startScript(command: string, args: string[]): Promise<void> {
    const child = this.spawnProcess(command, args);
    let buf = '';
    let readyResolve: (() => void) | null = null;
    const ready = new Promise<void>((r) => (readyResolve = r));
    await this.waitForStart(child, () => {
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        buf += chunk;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const line of lines) {
          if (line.trim() === 'MCCA_HOTKEY_READY') readyResolve?.();
          else if (line.trim() === 'MCCA_HOTKEY') this.fire();
        }
      });
    }, command, `${command} not found`, ready);
  }

  /**
   * Waits until the listener is up: an explicit ready signal when given, otherwise 300 ms without exit.
   * Rejects if the process fails to spawn or exits early.
   */
  private waitForStart(child: ChildProcess, attach: () => void, name: string, notFound: string, ready?: Promise<void>): Promise<void> {
    return new Promise((resolve, reject) => {
      let stderr = '';
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else {
          this.child = child;
          child.unref();
          (child.stdout as any)?.unref?.();
          (child.stderr as any)?.unref?.();
          resolve();
        }
      };
      attach();
      child.stderr?.on('data', (d) => (stderr += String(d)));
      child.once('error', (err: any) => done(new Error(err?.code === 'ENOENT' ? notFound : `${name}: ${err.message}`)));
      child.once('exit', (code) => {
        if (!settled) done(new Error(`${name} exited (code ${code})${stderr.trim() ? `: ${stderr.trim().slice(0, 300)}` : ''}`));
        else if (this.child === child || this.extraChildren.includes(child)) {
          this.killChild();
          this.setStatus(false, `${name} listener exited (code ${code})`);
          this.emit('lost', `Emergency stop hotkey listener exited (code ${code})`);
        }
      });
      const timer = setTimeout(() => (ready ? done(new Error(`${name} did not report ready within 10 s${stderr ? `: ${stderr.trim().slice(0, 300)}` : ''}`)) : done()), ready ? 10000 : 300);
      ready?.then(() => done());
    });
  }
}
