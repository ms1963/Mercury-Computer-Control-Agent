import { formatUsage } from '../../planner/UsageMeter.ts';
import type { TaskResult } from '../../types/task.ts';

const VALUE_FLAGS = new Set(['--target', '--steps', '--port', '--app', '--provider', '--key', '--lang', '--model', '--base-url', '--timeout']);

/** Task events shown on the terminal while a goal runs. */
export const PRINTED_EVENTS = new Set(['STARTED', 'HUMAN_APPROVAL_REQUIRED', 'ACTION_EXECUTED', 'MILESTONE', 'USAGE']);

/** Parsed command line shared by all `mcca` commands. */
export class CliArgs {
  readonly args: string[];
  readonly command: string;
  readonly simulate: boolean;

  constructor(argv: string[]) {
    this.args = argv;
    this.command = argv[0]?.toLowerCase() || 'help';
    this.simulate = argv.includes('--simulate');
  }

  has(flag: string): boolean {
    return this.args.includes(flag);
  }

  flag(name: string): string | undefined {
    const i = this.args.indexOf(name);
    return i !== -1 ? this.args[i + 1] : undefined;
  }

  /** First positional argument at or after `startIndex`, skipping --flags and their values. */
  positional(startIndex: number): string | undefined {
    for (let i = startIndex; i < this.args.length; i++) {
      if (VALUE_FLAGS.has(this.args[i])) {
        i++;
        continue;
      }
      if (this.args[i].startsWith('--')) continue;
      return this.args[i];
    }
    return undefined;
  }

  /** --steps N, clamped to 1..200 (default 25). */
  steps(): number {
    return Math.max(1, Math.min(200, parseInt(this.flag('--steps') || '25', 10) || 25));
  }
}

export function printResult(res: TaskResult): void {
  const tag = res.simulated ? ' [SIMULATED]' : '';
  const status = res.success ? 'COMPLETED' : res.blocked ? 'BLOCKED' : res.aborted ? 'ABORTED' : res.userQuit ? 'ENDED' : res.timedOut ? 'TIMED OUT' : 'FAILED';
  console.log(`Result${tag}: ${status} after ${res.iterations} step(s). ${res.message || ''}`.trim());
  if (res.generatedArtifactPath) console.log(`Artifact${tag}: ${res.generatedArtifactPath}`);
  if (res.usage) console.log(`Model usage${tag}: ${formatUsage(res.usage)}`);
}
