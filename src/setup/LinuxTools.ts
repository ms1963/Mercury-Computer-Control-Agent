import { commandExists, execFileExecutor } from '../os/native/CommandRunner.ts';
import { selectLinuxBackend } from '../os/WaylandController.ts';

/**
 * Desktop helper programs MCCA uses on Linux, and the exact command that installs the missing ones.
 * install.sh keeps the same table (tests/setup/first_run.test.ts checks that both agree).
 */
export type PackageManager = 'apt-get' | 'dnf' | 'pacman' | 'zypper';

export interface LinuxTool {
  /** What it is for, in plain words. */
  purpose: string;
  /** Any of these commands satisfies the requirement. */
  commands: string[];
  /** Needed for every task (true) or only for a feature such as the clipboard or "mcca guide" (false). */
  required: boolean;
  packages: Record<PackageManager, string>;
}

export const X11_TOOLS: LinuxTool[] = [
  { purpose: 'mouse and keyboard control', commands: ['xdotool'], required: true, packages: { 'apt-get': 'xdotool', dnf: 'xdotool', pacman: 'xdotool', zypper: 'xdotool' } },
  {
    purpose: 'screenshots',
    commands: ['import', 'scrot', 'gnome-screenshot'],
    required: true,
    packages: { 'apt-get': 'imagemagick', dnf: 'ImageMagick', pacman: 'imagemagick', zypper: 'ImageMagick' },
  },
  { purpose: 'copy and paste', commands: ['xclip', 'xsel'], required: false, packages: { 'apt-get': 'xclip', dnf: 'xclip', pacman: 'xclip', zypper: 'xclip' } },
  {
    purpose: 'emergency stop hotkey',
    commands: ['xmodmap'],
    required: false,
    packages: { 'apt-get': 'x11-xserver-utils', dnf: 'xmodmap', pacman: 'xorg-xmodmap', zypper: 'xmodmap' },
  },
];

export const WAYLAND_TOOLS: LinuxTool[] = [
  { purpose: 'screenshots', commands: ['grim', 'gnome-screenshot', 'spectacle'], required: true, packages: { 'apt-get': 'grim', dnf: 'grim', pacman: 'grim', zypper: 'grim' } },
  { purpose: 'keyboard input', commands: ['wtype', 'ydotool'], required: true, packages: { 'apt-get': 'wtype', dnf: 'wtype', pacman: 'wtype', zypper: 'wtype' } },
];

/** The guidance overlay ("mcca guide") on X11 is drawn with Python's Tk. */
export const TK_PACKAGES: Record<PackageManager, string> = { 'apt-get': 'python3-tk', dnf: 'python3-tkinter', pacman: 'tk', zypper: 'python3-tk' };

/** Same backend choice as the Linux controller; an invalid MCCA_LINUX_BACKEND counts as X11 here (the controller reports it). */
export function isWaylandSession(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    return selectLinuxBackend(env) === 'wayland';
  } catch {
    return false;
  }
}

export async function detectPackageManager(exists: (cmd: string) => Promise<boolean> = commandExists): Promise<PackageManager | null> {
  for (const pm of ['apt-get', 'dnf', 'pacman', 'zypper'] as PackageManager[]) if (await exists(pm)) return pm;
  return null;
}

export function installCommand(pm: PackageManager, packages: string[], isRoot: boolean): string {
  const sudo = isRoot ? '' : 'sudo ';
  const list = packages.join(' ');
  switch (pm) {
    case 'apt-get':
      return `${sudo}apt-get install -y ${list}`;
    case 'dnf':
      return `${sudo}dnf install -y ${list}`;
    case 'pacman':
      return `${sudo}pacman -S --needed --noconfirm ${list}`;
    case 'zypper':
      return `${sudo}zypper install -y ${list}`;
  }
}

export interface MissingTools {
  session: 'x11' | 'wayland';
  missing: { purpose: string; required: boolean; package: string | null }[];
  packageManager: PackageManager | null;
  /** Exact command that installs every missing package, or null when nothing is missing or no known package manager exists. */
  command: string | null;
}

async function hasTkinter(): Promise<boolean> {
  const r = await execFileExecutor('python3', ['-c', 'import tkinter']).catch(() => ({ exitCode: 1 }));
  return r.exitCode === 0;
}

export async function findMissingLinuxTools(
  opts: { env?: NodeJS.ProcessEnv; exists?: (cmd: string) => Promise<boolean>; tkinter?: () => Promise<boolean>; isRoot?: boolean } = {}
): Promise<MissingTools> {
  const env = opts.env ?? process.env;
  const exists = opts.exists ?? commandExists;
  const wayland = isWaylandSession(env);
  const pm = await detectPackageManager(exists);
  const missing: MissingTools['missing'] = [];
  for (const tool of wayland ? WAYLAND_TOOLS : X11_TOOLS) {
    let found = false;
    for (const c of tool.commands) if (await exists(c)) found = true;
    if (!found) missing.push({ purpose: tool.purpose, required: tool.required, package: pm ? tool.packages[pm] : null });
  }
  if (!wayland && !(await (opts.tkinter ?? hasTkinter)())) {
    missing.push({ purpose: 'on-screen guidance ("mcca guide")', required: false, package: pm ? TK_PACKAGES[pm] : null });
  }
  const isRoot = opts.isRoot ?? (typeof process.getuid === 'function' && process.getuid() === 0);
  const pkgs = missing.map((m) => m.package).filter((p): p is string => !!p);
  return { session: wayland ? 'wayland' : 'x11', missing, packageManager: pm, command: pm && pkgs.length ? installCommand(pm, pkgs, isRoot) : null };
}
