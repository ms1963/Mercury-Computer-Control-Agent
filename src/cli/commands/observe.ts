import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { ObservationalLearningEngine } from '../../learning/observation/ObservationalLearningEngine.ts';
import { X11InputObserver, type ObservedAction } from '../../learning/observation/X11InputObserver.ts';
import { DisplayManager } from '../../os/display/DisplayManager.ts';
import { LinuxController } from '../../os/LinuxController.ts';
import { execFileExecutor } from '../../os/native/CommandRunner.ts';
import { mccaPath } from '../../config/paths.ts';
import { askYesNo } from '../TtyApproval.ts';
import { createAgentRuntime, SIMULATION_BANNER } from '../../runtime/AgentRuntime.ts';
import { ttyApprovalHandler } from '../TtyApproval.ts';
import type { ObservedSOPStep } from '../../learning/observation/ObservationalLearningEngine.ts';
import type { CliArgs } from './CliArgs.ts';

export interface LearnedProcedure {
  id: string;
  name: string;
  createdAt: string;
  monitors: string[];
  steps: ObservedSOPStep[];
}

export function learnedDir(): string {
  return mccaPath('learned');
}

export function saveLearnedProcedure(proc: LearnedProcedure, dir: string = learnedDir()): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${proc.id}.json`);
  fs.writeFileSync(file, JSON.stringify(proc, null, 2), { mode: 0o600 });
  return file;
}

export function listLearnedProcedures(dir: string = learnedDir()): Array<{ id: string; name: string; createdAt: string; steps: number }> {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        const p = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as LearnedProcedure;
        return { id: p.id, name: p.name, createdAt: p.createdAt, steps: p.steps.length };
      } catch {
        return null;
      }
    })
    .filter((x): x is { id: string; name: string; createdAt: string; steps: number } => x !== null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function loadLearnedProcedure(id: string, dir: string = learnedDir()): LearnedProcedure {
  const file = path.join(dir, `${path.basename(id)}.json`);
  if (!fs.existsSync(file)) throw new Error(`No learned procedure "${id}" in ${dir}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function activeWindow(): Promise<{ id: string; title: string }> {
  const id = await execFileExecutor('xdotool', ['getactivewindow']);
  if (id.exitCode !== 0) return { id: '', title: 'Desktop' };
  const name = await execFileExecutor('xdotool', ['getwindowname', id.stdout.trim()]);
  return { id: id.stdout.trim(), title: name.exitCode === 0 ? name.stdout.trim() || 'Untitled window' : 'Untitled window' };
}

function describe(a: ObservedAction['action']): string {
  switch (a.type) {
    case 'mouse_click': return `${a.count > 1 ? `${a.count}x ` : ''}${a.button} click at (${a.x}, ${a.y})`;
    case 'mouse_scroll': return `scroll ${a.deltaY} at (${a.x}, ${a.y})`;
    case 'key_type_text': return `type "${a.text}"`;
    case 'key_press': return `key ${[...(a.modifiers ?? []), a.key].join('+')}`;
    default: return a.type;
  }
}

/** Records the operator's real mouse/keyboard input (with consent) and saves it as a learned procedure. */
async function recordSession(cli: CliArgs): Promise<void> {
  const observer = new X11InputObserver();
  const problems = await observer.checkRequirements();
  if (problems.length) {
    console.error(`[MCCA Observe] Cannot record:\n  - ${problems.join('\n  - ')}`);
    process.exitCode = 1;
    return;
  }
  const name = cli.positional(2) || `procedure-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}`;
  if (!cli.has('--yes')) {
    const ok = await askYesNo(
      '[MCCA Observe] MCCA will record your mouse clicks, keystrokes (including typed text) and screenshots of the screen until you stop it. Allow?'
    );
    if (!ok) {
      console.log('[MCCA Observe] Not recording: consent denied.');
      return;
    }
  }
  const displays = await DisplayManager.detect().catch(() => new DisplayManager());
  const controller = new LinuxController();
  await controller.initialize();
  const engine = new ObservationalLearningEngine(displays);
  engine.grantApproval();
  console.log(`[MCCA Observe] ${engine.clickRun().message}`);
  // Input typed into the terminal running MCCA is not part of the demonstration.
  const own = await activeWindow();

  let queue = Promise.resolve();
  await observer.start(
    (ev) => {
      queue = queue.then(async () => {
        const win = await activeWindow();
        if (own.id && win.id === own.id) return;
        let pHash = '';
        if (ev.action.type === 'mouse_click') {
          try {
            pHash = (await controller.captureScreen()).perceptualHash || '';
          } catch {
            /* screenshot failures do not stop the recording */
          }
        }
        const display = displays.getDisplayForPoint(ev.x, ev.y);
        if (engine.observeUserAction(ev.action, display.id, win.title, { x: ev.x, y: ev.y }, pHash)) {
          console.log(`  + ${describe(ev.action)}  [${win.title}]`);
        }
      });
    },
    (err) => console.error(`[MCCA Observe] ${err.message}`)
  );
  console.log('[MCCA Observe] Recording. In this terminal: p = pause/resume, s or Enter = stop and learn, q = discard.');

  await new Promise<void>((resolve) => {
    const finish = async (discard: boolean) => {
      process.stdin.removeAllListeners('keypress');
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
      process.stdin.pause();
      observer.stop();
      await queue;
      if (discard) {
        console.log('[MCCA Observe] Recording discarded.');
        return resolve();
      }
      const res = await engine.clickStop();
      const steps = res.learningResult?.compiledSOP ?? [];
      if (steps.length === 0) {
        console.log('[MCCA Observe] No actions recorded; nothing saved.');
        return resolve();
      }
      const file = saveLearnedProcedure({
        id: res.learningResult!.sessionId,
        name,
        createdAt: new Date().toISOString(),
        monitors: displays.getDisplays().map((d) => d.name),
        steps,
      });
      console.log(`[MCCA Observe] ${res.message}`);
      console.log(`[MCCA Observe] Saved to ${file}. Replay with: mcca observe replay ${res.learningResult!.sessionId}`);
      resolve();
    };
    readline.emitKeypressEvents(process.stdin);
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('keypress', (_s, key) => {
      if (!key) return;
      if (key.name === 'p') console.log(`[MCCA Observe] ${engine.clickPause().message}`);
      else if (key.name === 's' || key.name === 'return') void finish(false);
      else if (key.name === 'q' || (key.ctrl && key.name === 'c')) void finish(true);
    });
    process.once('SIGTERM', () => void finish(false));
  });
}

/** Replays a learned procedure through the same guardrails, kill switch and audit log as `mcca run`. */
async function replay(cli: CliArgs): Promise<void> {
  const id = cli.positional(2);
  if (!id) throw new Error('Usage: mcca observe replay <id>');
  const proc = loadLearnedProcedure(id);
  const rt = await createAgentRuntime({ simulate: cli.simulate, approvalHandler: ttyApprovalHandler });
  if (rt.simulated) console.log(SIMULATION_BANNER);
  rt.killSwitch.reset();
  rt.killSwitch.arm();
  rt.audit.log('TASK_STARTED', { taskId: `replay-${proc.id}`, goal: `Replay learned procedure "${proc.name}"`, simulated: rt.simulated });
  let ok = true;
  try {
    for (const step of proc.steps) {
      await rt.killSwitch.beforeAction();
      const verdict = await rt.validator.getGuardrailsEngine().evaluateAction(step.action, { windowTitle: step.expectedAnchorLabel });
      if (!verdict.allowed) {
        rt.audit.log('ACTION_BLOCKED', { type: step.action.type, reason: verdict.reason });
        console.log(`  x step ${step.stepIndex} blocked: ${verdict.reason}`);
        ok = false;
        break;
      }
      await rt.os.executeAction(verdict.sanitizedAction);
      rt.audit.log('ACTION_EXECUTED', { type: step.action.type, action: step.description });
      console.log(`  - step ${step.stepIndex}: ${step.description}`);
      await new Promise((r) => setTimeout(r, 400));
    }
  } catch (err: any) {
    ok = false;
    console.error(`[MCCA Observe] Replay stopped: ${err.message}`);
  } finally {
    rt.killSwitch.disarm();
  }
  rt.audit.log(ok ? 'TASK_COMPLETED' : 'TASK_FAILED', { taskId: `replay-${proc.id}` });
  console.log(`[MCCA Observe] Replay ${ok ? 'finished' : 'did not finish'} (${proc.steps.length} step(s)).`);
  process.exitCode = ok ? 0 : 2;
}

/** mcca observe [record [name]] | list | show <id> | replay <id> */
export async function cmdObserve(cli: CliArgs): Promise<void> {
  const sub = (cli.positional(1) || 'record').toLowerCase();
  if (sub === 'record' || sub === 'run' || sub === 'start') return recordSession(cli);
  if (sub === 'list' || sub === 'status') {
    const procs = listLearnedProcedures();
    if (procs.length === 0) console.log(`[MCCA Observe] No learned procedures yet (${learnedDir()}). Record one with: mcca observe record "<name>"`);
    for (const p of procs) console.log(`  ${p.id}  ${p.createdAt}  ${p.steps} step(s)  ${p.name}`);
    return;
  }
  if (sub === 'show') {
    const proc = loadLearnedProcedure(cli.positional(2) || '');
    console.log(`${proc.name} (${proc.id}), recorded ${proc.createdAt} on ${proc.monitors.join(', ')}`);
    for (const s of proc.steps) console.log(`  ${s.stepIndex}. ${s.description}`);
    return;
  }
  if (sub === 'replay') return replay(cli);
  console.error('Usage: mcca observe [record ["name"]] | list | show <id> | replay <id> [--simulate]');
  process.exitCode = 1;
}
