import * as readline from 'node:readline';
import { createAgentRuntime } from '../../runtime/AgentRuntime.ts';
import { ttyApprovalHandler } from '../TtyApproval.ts';
import { mccaPath } from '../../config/paths.ts';
import type { TaskResult } from '../../types/task.ts';
import type { GuidanceCommand } from '../../guide/GuidanceLoop.ts';
import { PRINTED_EVENTS, type CliArgs, printResult } from './CliArgs.ts';

const GUIDE_EVENTS = new Set([...PRINTED_EVENTS, 'GUIDANCE_STEP']);
GUIDE_EVENTS.delete('ACTION_EXECUTED');

/** Maps a typed line to a manual control: n/next, r/repeat, q/quit (exported for tests). */
export function parseGuideCommand(line: string): GuidanceCommand | null {
  const s = line.trim().toLowerCase();
  if (s === 'n' || s === 'next' || s === '') return s === '' ? null : 'next';
  if (s === 'r' || s === 'repeat') return 'repeat';
  if (s === 'q' || s === 'quit' || s === 'exit') return 'quit';
  return null;
}

export interface GuideOptions {
  maxSteps: number;
  /** Seconds one step may stay undone before guidance ends. */
  stepTimeoutS?: number;
}

/** Runs one guidance session on the real desktop; the user performs every step. */
export async function runGuide(goal: string, opts: GuideOptions): Promise<TaskResult> {
  let controls: readline.Interface | null = null;
  const openControls = () => {
    if (!process.stdin.isTTY || controls) return;
    controls = readline.createInterface({ input: process.stdin });
    controls.on('line', (line) => {
      const cmd = parseGuideCommand(line);
      if (cmd) runtime.guide.command(cmd);
      else if (line.trim()) console.log('  (controls: n = next step, r = repeat, q = quit)');
    });
  };
  const closeControls = () => {
    controls?.close();
    controls = null;
  };
  const runtime = await createAgentRuntime({
    // The approval prompt needs the terminal for itself, so the step controls pause while it is open.
    approvalHandler: async (req) => {
      closeControls();
      try {
        return await ttyApprovalHandler(req);
      } finally {
        openControls();
      }
    },
  });
  console.log(`[MCCA] GUIDANCE on the REAL ${runtime.os.getPlatform()} desktop with ${runtime.guide.getPlanner()?.name ?? 'no model'}.`);
  console.log('[MCCA] You perform every step; MCCA only highlights the next control. It never clicks or types.');
  if (process.stdin.isTTY) console.log('[MCCA] Controls: type n + Enter = next step, r = repeat, q = quit.');
  console.log(`[MCCA] Stop: the global hotkey (status below), Ctrl+C, or create the file ${runtime.killSwitch.getStopFile() ?? mccaPath('STOP')}`);
  openControls();
  try {
    return await runtime.guide.guide(
      { taskId: `cli-guide-${Date.now()}`, goal, maxIterations: opts.maxSteps, environment: 'desktop' },
      (e) => {
        if (GUIDE_EVENTS.has(e.eventType)) console.log(`  - ${e.description}`);
      },
      { stepTimeoutMs: opts.stepTimeoutS ? opts.stepTimeoutS * 1000 : undefined }
    );
  } finally {
    closeControls();
  }
}

/** mcca guide "<goal>" [--steps N] [--timeout S] */
export async function cmdGuide(cli: CliArgs): Promise<void> {
  const goal = cli.positional(1);
  if (!goal) {
    console.error('Error: Please describe what you want to learn, e.g. mcca guide "Show me how to multiply 9 by 8 in the calculator"');
    process.exitCode = 1;
    return;
  }
  const t = cli.flag('--timeout');
  const timeout = t !== undefined ? Number(t) : undefined;
  if (timeout !== undefined && !(Number.isFinite(timeout) && timeout >= 5 && timeout <= 3600)) {
    console.error('Error: --timeout must be a number of seconds between 5 and 3600.');
    process.exitCode = 1;
    return;
  }
  const res = await runGuide(goal, { maxSteps: cli.steps(), stepTimeoutS: timeout });
  printResult(res);
  if (res.guidanceSteps !== undefined) console.log(`Guidance steps shown: ${res.guidanceSteps}`);
  process.exitCode = res.success ? 0 : 2;
}
