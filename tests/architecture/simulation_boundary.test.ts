import { describe, test } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createAgentRuntime } from '../../src/runtime/AgentRuntime.ts';
import { VirtualOSController } from '../../src/os/VirtualOSController.ts';
import { AuditLogger } from '../../src/safety/AuditLogger.ts';
import { SimulatedDesktopGrounder, type VisualGrounder, parseSimulatedFrame } from '../../src/perception/VisualGrounder.ts';
import { encodePng } from '../../src/perception/image/PngCodec.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sourceFiles(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const files = [...sourceFiles(path.join(ROOT, 'src')), path.join(ROOT, 'bin', 'mcca.ts')].map((f) => ({
  rel: path.relative(ROOT, f).split(path.sep).join('/'),
  // Comments may mention the simulation; only code counts.
  code: fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1'),
}));

/** Files (outside tests) that may contain a pattern. Anything else is a leak of the simulation into real paths. */
function usedOnlyIn(pattern: RegExp, allowed: string[]): void {
  const offenders = files.filter((f) => pattern.test(f.code) && !allowed.includes(f.rel)).map((f) => f.rel);
  assert.deepStrictEqual(offenders, [], `${pattern} is used outside ${allowed.join(', ')}`);
}

describe('Architecture: simulation is reachable only from tests, the API option simulate:true and "mcca demo --simulate"', () => {
  test('the simulated desktop is created only by the controller factory', () => {
    usedOnlyIn(/new VirtualOSController\b/, ['src/os/OSControllerFactory.ts']);
  });

  test('only the demo command requests the simulated desktop', () => {
    usedOnlyIn(/simulate:\s*true/, ['src/cli/commands/run.ts']);
    usedOnlyIn(/--simulate/, ['bin/mcca.ts', 'src/cli/commands/CliArgs.ts', 'src/cli/commands/run.ts']);
  });

  test('the element-list grounder and the scripted planner are wired only for simulated controllers', () => {
    usedOnlyIn(/new SimulatedDesktopGrounder\b/, ['src/runtime/AgentRuntime.ts']);
    usedOnlyIn(/new ScriptedDemoPlanner\b/, ['src/orchestrator/ExecutionLoop.ts']);
    const runtime = files.find((f) => f.rel === 'src/runtime/AgentRuntime.ts')!.code;
    assert.match(runtime, /simulated \? new SimulatedDesktopGrounder\(\) : undefined/);
    const loop = files.find((f) => f.rel === 'src/orchestrator/ExecutionLoop.ts')!.code;
    assert.match(loop, /if \(this\.isSimulated\(\)\) return new ScriptedDemoPlanner/);
  });

  test('no mock or fake providers ship in src/', () => {
    usedOnlyIn(/\b(class|function)\s+(Mock|Fake|Dummy|Static)\w*/, []);
    usedOnlyIn(/MCCA_MOCK|MOCK_VLM/, []);
  });

  test('a real (non-simulated) controller gets no element-list grounder', async () => {
    // A controller that reports itself as real (isSimulated() === false); nothing is executed.
    const realLike = Object.assign(new VirtualOSController(), { isSimulated: () => false });
    const rt = await createAgentRuntime({
      os: realLike,
      planner: null,
      audit: new AuditLogger(),
      killSwitch: { handleSignals: false },
    });
    const grounder = (rt.loop as any).grounder as VisualGrounder;
    assert.strictEqual(rt.simulated, false);
    assert.strictEqual((grounder as any).vlmProvider, undefined);
    const sim = await createAgentRuntime({ simulate: true, audit: new AuditLogger(), killSwitch: { handleSignals: false } });
    assert.ok(((sim.loop as any).grounder as any).vlmProvider instanceof SimulatedDesktopGrounder);
  });

  test('the simulated grounder never answers for real PNG screenshots or unmarked JSON', async () => {
    const png = encodePng({ width: 4, height: 4, data: Buffer.alloc(4 * 4 * 4, 255) });
    assert.strictEqual(parseSimulatedFrame(png), null);
    const unmarked = Buffer.from(JSON.stringify({ elements: [{ label: 'Save', box: { xmin: 0, ymin: 0, xmax: 9, ymax: 9 } }] }));
    assert.strictEqual(parseSimulatedFrame(unmarked), null);
    const g = new SimulatedDesktopGrounder();
    assert.strictEqual((await g.groundElement(png.toString('base64'), 'Save')).found, false);
    assert.strictEqual((await g.groundElement(unmarked.toString('base64'), 'Save')).found, false);
    const marked = Buffer.from(JSON.stringify({ simulated: true, elements: [{ label: 'Save', role: 'button', box: { xmin: 0, ymin: 0, xmax: 10, ymax: 10 } }] }));
    assert.deepStrictEqual((await g.groundElement(marked.toString('base64'), 'Save')).clickPoint, { x: 5, y: 5 });
  });
});

describe('CLI entry point', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', path.join(ROOT, 'bin', 'mcca.ts'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, MCCA_HOME: fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mcca-cli-')) },
      timeout: 30000,
    });

  test('--simulate is rejected outside "mcca demo"', () => {
    for (const cmd of [['run', 'open the calculator', '--simulate'], ['web', '--simulate'], ['shell', '--simulate']]) {
      const r = run(...cmd);
      assert.strictEqual(r.status, 1, cmd.join(' '));
      assert.match(r.stderr, /--simulate is only available for "mcca demo"/);
    }
  });

  test('an unknown single word is a typo and does not start the agent', () => {
    const r = run('doctr');
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /Unknown command "doctr"\. Did you mean "mcca doctor"\?/);
    assert.doesNotMatch(r.stdout + r.stderr, /Task started|TASK_STARTED/);
  });

  test('version prints the package version', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.match(run('version').stdout, new RegExp(`v${pkg.version.replace(/\./g, '\\.')}`));
  });
});
