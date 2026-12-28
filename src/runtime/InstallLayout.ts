import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Where MCCA's own files are and how to start MCCA again from another process.
 *
 * Two file layouts exist and both must work:
 *  - source checkout: bin/mcca.ts and src/**.ts, run with `node --experimental-strip-types`
 *  - compiled package (npm, installers, Homebrew, winget): bin/mcca.js and src/**.js, run with plain `node`
 * Both keep the same relative structure, so paths are resolved from this file.
 * The install channel decides the update hint and which path is stable enough for a permanent MCP configuration.
 */
export type InstallChannel = 'source' | 'npm' | 'npx' | 'installer' | 'homebrew' | 'winget' | 'windows-portable';

export interface InstallLayout {
  /** Package root: the folder holding package.json, bin/, src/, web/ and assets/. */
  root: string;
  /** True when running the compiled JavaScript package. */
  compiled: boolean;
  /** Entry script to start the CLI (bin/mcca.js or bin/mcca.ts), on a path that survives upgrades where the channel has one. */
  entry: string;
  /** Node.js flags the entry script needs (none for the compiled package). */
  nodeFlags: string[];
  /** True when the package lives in npm's temporary npx cache (its path can disappear at any time). */
  ephemeral: boolean;
  /** How MCCA was installed. */
  channel?: InstallChannel;
  /** Stable launcher for MCP clients: mcca.exe of the Windows portable/winget package, or the installer's mcca / mcca.cmd. */
  launcher?: string;
  /** Homebrew prefix (e.g. /opt/homebrew) for the homebrew channel. */
  brewPrefix?: string;
}

/** Name of the npm package (npm refused the unscoped name `mcca`); the command it installs is still `mcca`. */
export const NPM_PACKAGE = '@ms1963/mcca';
/** winget package identifier. */
export const WINGET_ID = 'ms1963.MCCA';
export const REPO_URL = 'https://github.com/ms1963/Mercury-Computer-Control-Agent';

export const STRIP_TYPES_FLAGS = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'];

/** npx extracts packages into <npm cache>/_npx/<hash>/node_modules/...; npm may delete that folder at any time. */
export function isNpxCachePath(p: string): boolean {
  return /[\\/]_npx[\\/]/.test(p);
}

const BREW_CELLAR = /^(.*?)[\\/]Cellar[\\/]([^\\/]+)[\\/][^\\/]+(?=[\\/]|$)/;

/**
 * Homebrew keeps each version in <prefix>/Cellar/<name>/<version>/, which `brew upgrade` and `brew cleanup` delete.
 * <prefix>/opt/<name>/ always points at the installed version: rewrite Cellar paths to it.
 */
export function stableBrewPath(p: string): string {
  return p.replace(BREW_CELLAR, (_m, prefix: string, name: string) => `${prefix}${p.includes('\\') ? '\\' : '/'}opt${p.includes('\\') ? '\\' : '/'}${name}`);
}

/** The Homebrew prefix when `p` is inside the Cellar of the mcca formula, otherwise undefined. */
export function homebrewPrefix(p: string): string | undefined {
  const m = BREW_CELLAR.exec(p);
  return m && m[2] === 'mcca' ? m[1] : undefined;
}

/** install.sh / install.ps1 put each version in ~/.mcca/app/<version>. */
function isInstallerPath(p: string): boolean {
  return /[\\/]\.mcca[\\/]app[\\/][^\\/]+$/.test(p);
}

export function detectChannel(root: string, compiled: boolean, exists: (p: string) => boolean = fs.existsSync): Pick<InstallLayout, 'channel' | 'launcher' | 'brewPrefix'> {
  if (!compiled) return { channel: 'source' };
  if (isNpxCachePath(root)) return { channel: 'npx' };
  const brewPrefix = homebrewPrefix(root);
  if (brewPrefix !== undefined) return { channel: 'homebrew', brewPrefix };
  // Windows portable zip (also what winget installs): <dir>\mcca.exe, <dir>\node\node.exe, <dir>\app\bin\mcca.js
  const m = /^(.*)([\\/])app$/.exec(root);
  if (m) {
    const launcher = `${m[1]}${m[2]}mcca.exe`;
    if (exists(launcher)) return { channel: /[\\/]WinGet[\\/]Packages[\\/]/i.test(root) ? 'winget' : 'windows-portable', launcher };
  }
  if (isInstallerPath(root)) {
    // The launcher the installer writes points at the current version; app/<version> is replaced on every update.
    const home = root.replace(/[\\/]\.mcca[\\/]app[\\/][^\\/]+$/, '');
    const launcher = root.includes('\\') ? `${home}\\.mcca\\bin\\mcca.cmd` : `${home}/.local/bin/mcca`;
    return exists(launcher) ? { channel: 'installer', launcher } : { channel: 'installer' };
  }
  return { channel: 'npm' };
}

export function layoutFor(moduleUrl: string, exists: (p: string) => boolean = fs.existsSync): InstallLayout {
  // This file is <root>/src/runtime/InstallLayout.{ts,js}.
  const file = fileURLToPath(moduleUrl);
  const compiled = file.endsWith('.js');
  const root = path.resolve(path.dirname(file), '..', '..');
  const channel = detectChannel(root, compiled, exists);
  const entry = path.join(root, 'bin', compiled ? 'mcca.js' : 'mcca.ts');
  return {
    root,
    compiled,
    entry: channel.channel === 'homebrew' ? stableBrewPath(entry) : entry,
    nodeFlags: compiled ? [] : [...STRIP_TYPES_FLAGS],
    ephemeral: isNpxCachePath(root),
    ...channel,
  };
}

export function installLayout(): InstallLayout {
  return layoutFor(import.meta.url);
}

/** One line telling the user how to update this installation. */
export function updateHint(layout: InstallLayout, platform: NodeJS.Platform = process.platform): string {
  switch (layout.channel) {
    case 'source':
      return `git pull in ${layout.root}`;
    case 'npx':
      return `npx -y ${NPM_PACKAGE}@latest (npx starts the newest release when you ask for @latest)`;
    case 'homebrew':
      return 'brew update && brew upgrade mcca';
    case 'winget':
      return `winget upgrade ${WINGET_ID} (needs the winget catalog entry; until that is published: winget upgrade --manifest <folder with the newer release's manifests>)`;
    case 'windows-portable':
      return `download the newer mcca-v<version>-windows-x64-portable.zip from ${REPO_URL}/releases and replace this folder`;
    case 'installer':
      return platform === 'win32'
        ? `run the installer again: irm https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.ps1 | iex`
        : `run the installer again: curl -fsSL https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.sh | bash`;
    default:
      return `npm install -g ${NPM_PACKAGE}@latest`;
  }
}

export interface McpLaunch {
  command: string;
  args: string[];
  /** Plain-language note for the user when the launch is not a fixed local path. */
  note?: string;
}

/**
 * The command an MCP client (Claude Desktop) should run to start `mcca mcp`.
 * It must survive upgrades: Homebrew uses <prefix>/opt/... instead of the versioned Cellar, the Windows portable/winget
 * package uses its mcca.exe launcher (its folder does not change on upgrade), and a run from the temporary npx cache
 * makes the client start the same released version through npx instead (the user is told so).
 */
export function mcpLaunchCommand(
  layout: InstallLayout = installLayout(),
  version: string,
  platform: NodeJS.Platform = process.platform,
  nodePath: string = process.execPath
): McpLaunch {
  if (layout.ephemeral) {
    const npxArgs = ['-y', `${NPM_PACKAGE}@${version}`, 'mcp'];
    const note =
      `You started MCCA with npx, whose files live in a temporary cache. Claude Desktop will therefore start MCCA with "npx -y ${NPM_PACKAGE}@${version} mcp" ` +
      `(this needs Node.js and npm on the PATH, and internet access the first time). For a permanent setup run "npm install -g ${NPM_PACKAGE}" and then "mcca mcp install" again.`;
    // Claude Desktop starts programs without a shell; on Windows npx is a .cmd script, which needs cmd.exe.
    return platform === 'win32' ? { command: 'cmd', args: ['/c', 'npx', ...npxArgs], note } : { command: 'npx', args: npxArgs, note };
  }
  if (layout.launcher && (layout.channel === 'winget' || layout.channel === 'windows-portable')) return { command: layout.launcher, args: ['mcp'] };
  if (layout.launcher && layout.channel === 'installer') {
    // mcca.cmd is a batch file: programs started without a shell need cmd.exe for it.
    return /\.cmd$/i.test(layout.launcher) ? { command: 'cmd', args: ['/c', layout.launcher, 'mcp'] } : { command: layout.launcher, args: ['mcp'] };
  }
  // Claude Desktop starts programs with a minimal PATH, so name Node.js by its full (upgrade-stable) path.
  const node = layout.channel === 'homebrew' ? stableBrewPath(nodePath) : nodePath;
  return { command: node, args: [...layout.nodeFlags, layout.entry, 'mcp'] };
}
