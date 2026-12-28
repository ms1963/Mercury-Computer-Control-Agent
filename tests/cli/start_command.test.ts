import { describe, test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { START_HINT } from '../../src/cli/commands/start.ts';

const BIN = path.join(import.meta.dirname, '..', '..', 'bin', 'mcca.ts');

/** Runs the real CLI with an empty MCCA home and no provider variables (a beginner's first run). */
function mcca(...args: string[]) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcca-first-'));
  const env: NodeJS.ProcessEnv = { ...process.env, MCCA_HOME: home };
  for (const k of Object.keys(env)) if (/^MCCA_(LLM_|VLM_|API_KEY|PROVIDER|MODEL|AGENT_MODE)|_API_KEY$/.test(k)) delete env[k];
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', BIN, ...args], { env, encoding: 'utf8', timeout: 60000 });
  fs.rmSync(home, { recursive: true, force: true });
  return r;
}

describe('beginners are pointed to "mcca start"', () => {
  test('plain "mcca" without a configuration shows the help and the hint', () => {
    const r = mcca();
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /New here\? Run "?mcca start"?/);
    assert.ok(r.stdout.includes(START_HINT));
  });

  test('"mcca help" lists the start command', () => {
    const r = mcca('help');
    assert.match(r.stdout, /mcca start \[--port/);
  });

  test('"mcca run" without a model fails with the hint instead of a technical error', () => {
    const r = mcca('run', 'open the calculator');
    assert.strictEqual(r.status, 1);
    assert.ok((r.stdout + r.stderr).includes(START_HINT));
  });

  test('a typo suggests "start"', () => {
    const r = mcca('strat');
    assert.match(r.stdout + r.stderr, /mcca start/);
  });
});
