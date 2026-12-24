import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * Central location of all per-user MCCA state (config, keys, audit log, memory DB).
 * Defaults to ~/.mcca; override with MCCA_HOME (used by tests and containers).
 */
export function mccaHome(): string {
  return process.env.MCCA_HOME || path.join(os.homedir(), '.mcca');
}

/** Returns a path inside the MCCA home directory, creating the parent directory (0700) on demand. */
export function mccaPath(...segments: string[]): string {
  const full = path.join(mccaHome(), ...segments);
  fs.mkdirSync(path.dirname(full), { recursive: true, mode: 0o700 });
  return full;
}

/** Default folder for documents the agent is asked to create when no explicit target is given. */
export function defaultDocumentsDir(): string {
  const docs = path.join(os.homedir(), 'Documents');
  return fs.existsSync(docs) ? docs : os.homedir();
}

export function defaultDocumentPath(fileName: string): string {
  return path.join(defaultDocumentsDir(), fileName);
}
