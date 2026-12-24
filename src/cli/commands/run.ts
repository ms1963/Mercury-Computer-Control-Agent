import { createAgentRuntime, SIMULATION_BANNER } from '../../runtime/AgentRuntime.ts';
import { ttyApprovalHandler, askYesNo } from '../TtyApproval.ts';
import { defaultDocumentPath, mccaPath } from '../../config/paths.ts';
import type { TaskResult } from '../../types/task.ts';
import { MCCAShell } from '../MCCAShell.ts';
import { type CliArgs, printResult } from './CliArgs.ts';

export const REAL_DEMO_GOAL =
  'Open a calculator application (e.g. gnome-calculator, kcalc, xcalc, Calculator.app or calc.exe), compute 6*7 and stop when the result 42 is visible.';

/** Runs one goal on the real desktop (or the simulated one with --simulate). */
export async function runGoal(goal: string, targetPath: string | undefined, maxSteps: number, simulate: boolean): Promise<TaskResult> {
  const runtime = await createAgentRuntime({
    simulate,
    approvalHandler: ttyApprovalHandler,
    plannerOptions: {
      approveSafetyChecks: async (checks) =>
        askYesNo(`[MCCA Safety] The model provider flagged: ${checks.map((c) => c.message || c.code).join('; ')}. Continue?`),
    },
  });
  if (runtime.simulated) console.log(SIMULATION_BANNER);
  else {
    console.log(`[MCCA] Controlling the REAL ${runtime.os.getPlatform()} desktop with planner: ${runtime.planner?.name ?? 'none'}`);
    console.log(`[MCCA] Emergency stop: press Ctrl+C or create the file ${runtime.killSwitch.getStopFile() ?? mccaPath('STOP')}`);
  }
  runtime.client.onEvent((e) => {
    if (e.eventType === 'ACTION_EXECUTED' || e.eventType === 'HUMAN_APPROVAL_REQUIRED' || e.eventType === 'STARTED') {
      console.log(`  - ${e.description}`);
    }
  });
  return runtime.client.submitTask({
    taskId: `cli-run-${Date.now()}`,
    goal,
    maxIterations: maxSteps,
    environment: 'desktop',
    parameters: targetPath ? { targetPath } : {},
  });
}

/** mcca run "<goal>"  |  mcca "<goal>" */
export async function cmdRun(cli: CliArgs): Promise<void> {
  const goal = cli.command === 'run' ? cli.positional(1) : cli.positional(0);
  if (!goal) {
    console.error('Error: Please provide a goal in quotes, e.g. mcca run "Open the calculator"');
    process.exitCode = 1;
    return;
  }
  const res = await runGoal(goal, cli.flag('--target'), cli.steps(), cli.simulate);
  printResult(res);
  process.exitCode = res.success ? 0 : 2;
}

/** mcca demo: real calculator demo; --simulate runs the scripted Word/PowerPoint demo offline. */
export async function cmdDemo(cli: CliArgs): Promise<void> {
  if (!cli.simulate) {
    const res = await runGoal(REAL_DEMO_GOAL, undefined, cli.steps(), false);
    printResult(res);
    process.exitCode = res.success ? 0 : 2;
    return;
  }
  const app = (cli.positional(1) || cli.flag('--app') || 'word').toLowerCase();
  const isDeck = app === 'powerpoint';
  const runtime = await createAgentRuntime({ simulate: true });
  console.log(SIMULATION_BANNER);
  const targetPath = defaultDocumentPath(isDeck ? 'mydeck.pptx' : 'mybusinessletter.docx');
  const res = await runtime.client.submitTask({
    taskId: `cli-demo-${Date.now()}`,
    goal: `Create ${isDeck ? 'PowerPoint presentation' : 'Word document'} and save to ${targetPath}`,
    maxIterations: 10,
    environment: 'desktop',
    parameters: { targetPath },
  });
  printResult(res);
}

export async function cmdShell(cli: CliArgs): Promise<void> {
  await new MCCAShell({ simulate: cli.simulate, persistAudit: true }).startInteractiveREPL();
}
