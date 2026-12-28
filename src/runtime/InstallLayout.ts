import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Where MCCA's own files are and how to start MCCA again from another process.
 *
 * Two layouts exist and both must work:
 *  - source checkout: bin/mcca.ts and src/**.ts, run with `node --experimental-strip-types`
 *  - compiled package (npm, one-line installer): bin/mcca.js and src/**.js, run with plain `node`
 * Both keep the same relative structure, so paths are resolved from this file.
 */
export interface InstallLayout {
  /** Package root: the folder holding package.json, bin/, src/, web/ and assets/. */
  root: string;
  /** True when running the compiled JavaScript package. */
  compiled: boolean;
  /** Entry script to start the CLI (bin/mcca.js or bin/mcca.ts). */
  entry: string;
  /** Node.js flags the entry script needs (none for the compiled package). */
  nodeFlags: string[];
  /** True when the package lives in npm's temporary npx cache (its path can disappear at any time). */
  ephemeral: boolean;
}

/** Name of the npm package (npm refused the unscoped name `mcca`); the command it installs is still `mcca`. */
export const NPM_PACKAGE = '@ms1963/mcca';

export const STRIP_TYPES_FLAGS = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'];

/** npx extracts packages into <npm cache>/_npx/<hash>/node_modules/...; npm may delete that folder at any time. */
export function isNpxCachePath(p: string): boolean {
  return /[\\/]_npx[\\/]/.test(p);
}

export function layoutFor(moduleUrl: string): InstallLayout {
  // This file is <root>/src/runtime/InstallLayout.{ts,js}.
  const file = fileURLToPath(moduleUrl);
  const compiled = file.endsWith('.js');
  const root = path.resolve(path.dirname(file), '..', '..');
  return {
    root,
    compiled,
    entry: path.join(root, 'bin', compiled ? 'mcca.js' : 'mcca.ts'),
    nodeFlags: compiled ? [] : [...STRIP_TYPES_FLAGS],
    ephemeral: isNpxCachePath(root),
  };
}

export function installLayout(): InstallLayout {
  return layoutFor(import.meta.url);
}

export interface McpLaunch {
  command: string;
  args: string[];
  /** Plain-language note for the user when the launch is not a fixed local path. */
  note?: string;
}

/**
 * The command an MCP client (Claude Desktop) should run to start `mcca mcp`.
 * A run from the temporary npx cache must not write that cache path into a permanent configuration:
 * then the client starts the same released version through npx instead, and the user is told so.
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
  return { command: nodePath, args: [...layout.nodeFlags, layout.entry, 'mcp'] };
}
