import { test } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..', '..');
const SRC = path.join(ROOT, 'src');

/** Relative imports of one file (static and dynamic), resolved to existing files. */
function imports(file: string): string[] {
  const text = fs.readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
    const p = path.normalize(path.join(path.dirname(file), m[1]));
    if (fs.existsSync(p)) out.push(p);
  }
  return out;
}

function reach(starts: string[]): Set<string> {
  const seen = new Set<string>();
  const stack = [...starts];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    stack.push(...imports(f));
  }
  return seen;
}

function allSources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? allSources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const runtime = reach([path.join(ROOT, 'bin', 'mcca.ts'), path.join(SRC, 'mcp', 'index.ts')]);
const experimentalFile = path.join(SRC, 'experimental.ts');
const listed = imports(experimentalFile);
const rel = (f: string) => path.relative(ROOT, f);

test('experimental modules are not used by the runtime (CLI, shell, web console, MCP)', () => {
  const leaked = listed.filter((f) => runtime.has(f)).map(rel);
  assert.deepStrictEqual(leaked, [], 'move these out of src/experimental.ts (and document them) or stop importing them from the runtime');
});

test('every source file is on the runtime path or reachable from src/experimental.ts', () => {
  const experimental = reach([experimentalFile]);
  const orphans = allSources(SRC)
    .filter((f) => !runtime.has(f) && !experimental.has(f) && f !== path.join(SRC, 'index.ts'))
    .map(rel);
  assert.deepStrictEqual(orphans, [], 'new modules must be wired into the runtime or listed in src/experimental.ts');
});

test('the README documents the experimental boundary', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /src\/experimental\.ts/);
});
