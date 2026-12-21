import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

export interface CLIExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

export class TerminalController {
  public async runCommand(command: string, timeoutMs: number = 15000): Promise<CLIExecutionResult> {
    const start = Date.now();
    try {
      const { stdout, stderr } = await execAsync(command, { timeout: timeoutMs });
      return {
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        exitCode: 0,
        durationMs: Date.now() - start,
      };
    } catch (err: any) {
      return {
        stdout: err.stdout?.toString().trim() || '',
        stderr: err.stderr?.toString().trim() || err.message,
        exitCode: err.code ?? 1,
        durationMs: Date.now() - start,
      };
    }
  }
}
