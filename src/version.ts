import * as fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Single source of truth for the MCCA version: the root package.json. */
function readVersion(): string {
  try {
    const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url));
    return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const MCCA_VERSION: string = readVersion();
