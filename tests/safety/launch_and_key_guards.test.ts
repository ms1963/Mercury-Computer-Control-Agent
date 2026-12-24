/**
 * Guarded "launch application" action and case-insensitive blocking of dangerous key combos.
 * The last test is live: on an X11 display with xcalc installed, the real LinuxController starts
 * xcalc through a launch_app action and the window is found with xdotool. Skipped otherwise.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import { toPrimitive } from '../../src/planner/VLMActionPlanner.ts';
import { RiskClassifier, assessLaunch, launchAllowList, DEFAULT_LAUNCH_ALLOW } from '../../src/safety/guardrails/RiskClassifier.ts';
import { EnterpriseSafetyGuardrailsEngine } from '../../src/safety/guardrails/EnterpriseSafetyGuardrailsEngine.ts';
import { AuditLogger } from '../../src/safety/AuditLogger.ts';
import { describeAction } from '../../src/types/describeAction.ts';
import { LinuxController } from '../../src/os/LinuxController.ts';

const rc = new RiskClassifier();

test('Ctrl+Alt+Delete is blocked in every spelling a planner produces', () => {
  for (const key of ['ctrl+alt+delete', 'ctrl+alt+del', 'Ctrl+Alt+Delete', 'CTRL+ALT+DELETE', 'alt+ctrl+Del']) {
    assert.equal(rc.assess(toPrimitive({ type: 'key', key })).riskLevel, 'CRITICAL_BLOCKED', key);
  }
  assert.equal(rc.assess(toPrimitive({ type: 'key', key: 'ctrl+alt+backspace' })).riskLevel, 'CRITICAL_BLOCKED');
  assert.equal(rc.assess(toPrimitive({ type: 'key', key: 'ctrl+s' })).riskLevel, 'SAFE');
  assert.equal(rc.assess(toPrimitive({ type: 'key', key: 'delete' })).riskLevel, 'SAFE');
});

test('planner parses launch actions and rejects malformed ones', () => {
  assert.deepEqual(toPrimitive({ type: 'launch', app: ' xcalc ' }), { type: 'launch_app', app: 'xcalc' });
  assert.deepEqual(toPrimitive({ type: 'open_app', app: 'gedit', args: ['notes.txt'] }), { type: 'launch_app', app: 'gedit', args: ['notes.txt'] });
  assert.throws(() => toPrimitive({ type: 'launch' }), /needs an "app"/);
  assert.throws(() => toPrimitive({ type: 'launch', app: 'x', args: 'a b' }), /array of strings/);
  assert.equal(describeAction({ type: 'launch_app', app: 'gedit', args: ['a b'] }), 'launch gedit "a b"');
});

test('launch policy: allow-list runs, unknown asks, shells and paths are blocked', () => {
  const env = {} as NodeJS.ProcessEnv;
  assert.equal(assessLaunch('xcalc', [], env).riskLevel, 'SAFE');
  assert.equal(assessLaunch('Calculator', [], env).riskLevel, 'SAFE');
  assert.equal(assessLaunch('xcalc', ['-rpn'], env).riskLevel, 'REQUIRES_APPROVAL', 'arguments always need approval');
  assert.equal(assessLaunch('firefox', [], env).riskLevel, 'REQUIRES_APPROVAL');
  for (const bad of ['bash', 'cmd.exe', 'PowerShell', 'python3.12', 'sudo', 'rm', 'curl']) {
    assert.equal(assessLaunch(bad, [], env).riskLevel, 'CRITICAL_BLOCKED', bad);
  }
  for (const bad of ['/bin/sh', '..\\evil.exe', 'xcalc; rm -rf ~', 'a|b', '$(id)', '', '-flag']) {
    assert.equal(assessLaunch(bad, [], env).riskLevel, 'CRITICAL_BLOCKED', bad);
  }
});

test('MCCA_LAUNCH_ALLOW replaces the default list; "none" always asks', () => {
  assert.deepEqual(launchAllowList({} as NodeJS.ProcessEnv), DEFAULT_LAUNCH_ALLOW);
  assert.deepEqual(launchAllowList({ MCCA_LAUNCH_ALLOW: 'firefox, code' } as NodeJS.ProcessEnv), ['firefox', 'code']);
  assert.equal(assessLaunch('firefox', [], { MCCA_LAUNCH_ALLOW: 'firefox' } as NodeJS.ProcessEnv).riskLevel, 'SAFE');
  assert.equal(assessLaunch('xcalc', [], { MCCA_LAUNCH_ALLOW: 'none' } as NodeJS.ProcessEnv).riskLevel, 'REQUIRES_APPROVAL');
});

test('guardrails engine asks the operator before a non-listed launch and honours a deny', async () => {
  const asked: string[] = [];
  const engine = new EnterpriseSafetyGuardrailsEngine({
    auditLogger: new AuditLogger(),
    approvalHandler: async (req) => {
      asked.push(req.reason);
      return false;
    },
  });
  const denied = await engine.evaluateAction({ type: 'launch_app', app: 'some-unknown-tool' });
  assert.equal(denied.allowed, false);
  assert.equal(asked.length, 1);
  const blocked = await engine.evaluateAction({ type: 'launch_app', app: 'bash' });
  assert.equal(blocked.allowed, false);
  assert.equal(asked.length, 1, 'blocked programs never reach the approval prompt');
});

function has(tool: string): boolean {
  return spawnSync('sh', ['-c', `command -v ${tool}`], { stdio: 'ignore' }).status === 0;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const liveSkip =
  process.platform !== 'linux' ? 'not Linux'
  : !process.env.DISPLAY ? 'DISPLAY is not set'
  : ['xdotool', 'xcalc', 'Xvfb'].filter((t) => !has(t)).map((t) => `missing ${t}`).join(', ') || undefined;

test('LIVE X11: a launch_app action starts a real xcalc through the LinuxController', { skip: liveSkip }, async () => {
  // Private Xvfb so parallel test files on the shared display cannot interfere.
  let server: ChildProcess | undefined;
  for (let n = 180; n < 200 && !server; n++) {
    if (fs.existsSync(`/tmp/.X11-unix/X${n}`) || fs.existsSync(`/tmp/.X${n}-lock`)) continue;
    const s = spawn('Xvfb', [`:${n}`, '-screen', '0', '1024x768x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
    for (let i = 0; i < 50 && !fs.existsSync(`/tmp/.X11-unix/X${n}`); i++) await sleep(100);
    if (fs.existsSync(`/tmp/.X11-unix/X${n}`)) {
      process.env.DISPLAY = `:${n}`;
      server = s;
    } else s.kill();
  }
  assert.ok(server, 'could not start a private Xvfb');
  try {
    const os = new LinuxController();
    await os.initialize();
    const verdict = await new EnterpriseSafetyGuardrailsEngine({ auditLogger: new AuditLogger() }).evaluateAction({ type: 'launch_app', app: 'xcalc' });
    assert.equal(verdict.allowed, true, verdict.reason);
    await os.executeAction(verdict.sanitizedAction);
    let found = '';
    for (let i = 0; i < 50 && !found; i++) {
      await sleep(200);
      found = spawnSync('xdotool', ['search', '--class', 'xcalc'], { encoding: 'utf8' }).stdout.trim();
    }
    assert.ok(found, 'xcalc window did not appear after launch_app');
    await assert.rejects(os.executeAction({ type: 'launch_app', app: 'mcca-no-such-program-xyz' }), /Could not start/);
  } finally {
    spawnSync('pkill', ['-x', 'xcalc']);
    server.kill();
  }
});
