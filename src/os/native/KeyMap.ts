import type { KeyModifier } from '../../types/action.ts';

/**
 * Canonical key names used by planners (case-insensitive): enter, escape, tab, backspace,
 * delete, space, up, down, left, right, home, end, pageup, pagedown, insert, f1..f12,
 * single characters ("a", "1", "/"). Common aliases (Return, Esc, ArrowUp, PgDn, ...) are accepted.
 */
const ALIASES: Record<string, string> = {
  return: 'enter', enter: 'enter', kp_enter: 'enter',
  esc: 'escape', escape: 'escape',
  tab: 'tab',
  backspace: 'backspace', back_space: 'backspace',
  delete: 'delete', del: 'delete',
  space: 'space', ' ': 'space', spacebar: 'space',
  up: 'up', arrowup: 'up', down: 'down', arrowdown: 'down', left: 'left', arrowleft: 'left', right: 'right', arrowright: 'right',
  home: 'home', end: 'end',
  pageup: 'pageup', page_up: 'pageup', pgup: 'pageup', prior: 'pageup',
  pagedown: 'pagedown', page_down: 'pagedown', pgdn: 'pagedown', next: 'pagedown',
  insert: 'insert', ins: 'insert',
};

export function canonicalKey(key: string): string {
  const k = key.trim();
  if (k.length === 1) return k.toLowerCase();
  const lower = k.toLowerCase();
  if (/^f([1-9]|1[0-2])$/.test(lower)) return lower;
  return ALIASES[lower] ?? lower;
}

/** Splits "ctrl+shift+s" style keys into modifiers + key. */
export function splitCombo(key: string, modifiers: KeyModifier[] = []): { key: string; modifiers: KeyModifier[] } {
  const mods = new Set<KeyModifier>(modifiers);
  if (key.length > 1 && key.includes('+')) {
    const parts = key.split('+').map((p) => p.trim()).filter(Boolean);
    const last = parts.pop() || key;
    for (const p of parts) {
      const m = p.toLowerCase();
      if (m === 'ctrl' || m === 'control') mods.add('Ctrl');
      else if (m === 'alt' || m === 'option') mods.add('Alt');
      else if (m === 'shift') mods.add('Shift');
      else if (m === 'meta' || m === 'cmd' || m === 'command' || m === 'super' || m === 'win') mods.add('Meta');
    }
    return { key: last, modifiers: [...mods] };
  }
  return { key, modifiers: [...mods] };
}

/** X11 keysym names for xdotool. */
export function toXdotoolKey(key: string): string {
  const map: Record<string, string> = {
    enter: 'Return', escape: 'Escape', tab: 'Tab', backspace: 'BackSpace', delete: 'Delete', space: 'space',
    up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End',
    pageup: 'Prior', pagedown: 'Next', insert: 'Insert',
  };
  const c = canonicalKey(key);
  if (map[c]) return map[c];
  if (/^f\d+$/.test(c)) return c.toUpperCase();
  return key.length === 1 ? key : c;
}

export function toXdotoolModifier(m: KeyModifier): string {
  return { Ctrl: 'ctrl', Alt: 'alt', Shift: 'shift', Meta: 'super' }[m];
}

/** Windows virtual-key codes. */
export function toWindowsVk(key: string): number {
  const map: Record<string, number> = {
    enter: 0x0d, escape: 0x1b, tab: 0x09, backspace: 0x08, delete: 0x2e, space: 0x20,
    up: 0x26, down: 0x28, left: 0x25, right: 0x27, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, insert: 0x2d,
  };
  const c = canonicalKey(key);
  if (map[c] !== undefined) return map[c];
  const f = /^f(\d+)$/.exec(c);
  if (f) return 0x6f + Number(f[1]);
  if (/^[a-z0-9]$/.test(c)) return c.toUpperCase().charCodeAt(0);
  const punct: Record<string, number> = { ';': 0xba, '=': 0xbb, ',': 0xbc, '-': 0xbd, '.': 0xbe, '/': 0xbf, '`': 0xc0, '[': 0xdb, '\\': 0xdc, ']': 0xdd, "'": 0xde };
  if (punct[c] !== undefined) return punct[c];
  throw new Error(`Unsupported key for Windows: "${key}"`);
}

export function toWindowsModifierVk(m: KeyModifier): number {
  return { Ctrl: 0x11, Alt: 0x12, Shift: 0x10, Meta: 0x5b }[m];
}

/** macOS virtual key codes (ANSI layout) for non-character keys. */
export function toMacKeyCode(key: string): number | null {
  const map: Record<string, number> = {
    enter: 36, escape: 53, tab: 48, backspace: 51, delete: 117, space: 49,
    up: 126, down: 125, left: 123, right: 124, home: 115, end: 119, pageup: 116, pagedown: 121,
    f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
  };
  const c = canonicalKey(key);
  return map[c] ?? null;
}

export function toMacModifier(m: KeyModifier): string {
  return { Ctrl: 'control down', Alt: 'option down', Shift: 'shift down', Meta: 'command down' }[m];
}

/**
 * Splits text for typing into plain segments and the keys Return/Tab. Typing tools treat control characters
 * inconsistently (xdotool on Xvfb dropped "\n"), so every controller sends line breaks and tabs as real key presses.
 */
export function splitTypedText(text: string): Array<{ text: string } | { key: 'Return' | 'Tab' }> {
  const out: Array<{ text: string } | { key: 'Return' | 'Tab' }> = [];
  for (const part of text.split(/(\r\n|\r|\n|\t)/)) {
    if (part === '') continue;
    if (part === '\t') out.push({ key: 'Tab' });
    else if (part === '\n' || part === '\r\n' || part === '\r') out.push({ key: 'Return' });
    else out.push({ text: part });
  }
  return out;
}
