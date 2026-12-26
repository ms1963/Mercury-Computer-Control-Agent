import { describe, test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { MODEL_SKIPPED } from '../../src/cli/commands/doctor.ts';

const BIN = path.join(import.meta.dirname, '..', '..', 'bin', 'mcca.ts');

/** Runs the real CLI with an empty MCCA home and no provider variables. */
function doctor(...args: string[]) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcca-doctor-'));
  const env: NodeJS.ProcessEnv = { ...process.env, MCCA_HOME: home };
  for (const k of Object.keys(env)) if (/^MCCA_(LLM_|API_KEY|PROVIDER|MODEL)|_API_KEY$/.test(k)) delete env[k];
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', BIN, 'doctor', '--json', ...args], { env, encoding: 'utf8', timeout: 60000 });
  fs.rmSync(home, { recursive: true, force: true });
  return r;
}

describe('mcca doctor --no-model', () => {
  test('without a provider the model check fails by default', () => {
    const r = doctor();
    const out = JSON.parse(r.stdout);
    const model = out.checks.find((c: any) => c.name === 'Model');
    assert.strictEqual(model.status, 'fail');
    assert.match(model.detail, /no model provider is configured/);
  });
  test('--no-model reports the model check as skipped (warning, not a pass) and no model check fails', () => {
    const r = doctor('--no-model');
    const out = JSON.parse(r.stdout);
    const model = out.checks.filter((c: any) => c.name.startsWith('Model'));
    assert.deepStrictEqual(model, [MODEL_SKIPPED]);
    assert.strictEqual(MODEL_SKIPPED.status, 'warn');
    assert.match(MODEL_SKIPPED.detail, /not checked \(--no-model\)/);
  });
  test('--no-model together with --online is rejected', () => {
    const r = doctor('--no-model', '--online');
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /use one of them/);
  });
});
