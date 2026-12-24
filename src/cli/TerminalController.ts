import { execFile } from 'node:child_process';
import { RiskClassifier } from '../safety/guardrails/RiskClassifier.ts';

export interface CLIExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

export interface TerminalOptions {
  /** Kill the process after this many ms. Default 15000. */
  timeoutMs?: number;
  /** Working directory. */
  cwd?: string;
}

const SHELL_META = /[|&;<>`$(){}\n\r*?![\]~]/;
const WINDOWS_BUILTINS = new Set(['echo', 'dir', 'type', 'ver', 'set', 'cd', 'vol', 'where']);

/**
 * Splits a command line into argv the way a POSIX shell would for simple commands
 * (whitespace separated, single/double quotes, backslash escapes) and rejects
 * unquoted shell syntax such as pipes, redirects, globbing, `;`, `&&` or `$()`.
 */
export function tokenizeCommand(command: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let hasToken = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"' && i + 1 < command.length && '"\\'.includes(command[i + 1])) current += command[++i];
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
    } else if (ch === '\\' && i + 1 < command.length) {
      current += command[++i];
      hasToken = true;
    } else if (/\s/.test(ch)) {
      if (hasToken) args.push(current);
      current = '';
      hasToken = false;
    } else if (SHELL_META.test(ch)) {
      throw new Error(`Shell syntax "${ch}" is not allowed. MCCA runs commands without a shell; pass a single program with arguments.`);
    } else {
      current += ch;
      hasToken = true;
    }
  }
  if (quote) throw new Error('Unterminated quote in command.');
  if (hasToken) args.push(current);
  return args;
}

/**
 * Runs terminal commands WITHOUT a shell (child_process.execFile with an argv array).
 * Every command is classified first; destructive or privileged commands are refused.
 */
export class TerminalController {
  private classifier = new RiskClassifier();

  public async runCommand(command: string, timeoutOrOptions: number | TerminalOptions = 15000): Promise<CLIExecutionResult> {
    const start = Date.now();
    let argv: string[];
    try {
      argv = tokenizeCommand(command);
    } catch (err: any) {
      return { stdout: '', stderr: err.message, exitCode: 126, durationMs: Date.now() - start };
    }
    if (argv.length === 0) return { stdout: '', stderr: 'Empty command.', exitCode: 126, durationMs: 0 };

    const risk = this.classifier.assess({ type: 'key_type_text', text: command }, { windowTitle: 'Terminal' });
    if (risk.riskLevel !== 'SAFE') {
      return { stdout: '', stderr: `Refused by safety policy: ${risk.reason}`, exitCode: 126, durationMs: Date.now() - start };
    }
    return this.runArgs(argv[0], argv.slice(1), timeoutOrOptions);
  }

  /** Runs a program with an explicit argument vector (no tokenizing, no shell). */
  public runArgs(file: string, args: string[], timeoutOrOptions: number | TerminalOptions = 15000): Promise<CLIExecutionResult> {
    const opts: TerminalOptions = typeof timeoutOrOptions === 'number' ? { timeoutMs: timeoutOrOptions } : timeoutOrOptions;
    const start = Date.now();
    let program = file;
    let argv = args;
    if (process.platform === 'win32' && WINDOWS_BUILTINS.has(file.toLowerCase())) {
      // cmd.exe built-ins have no executable and must go through cmd.exe /c. cmd.exe re-parses its
      // command line, so arguments with cmd metacharacters are refused here (runArgs is public and
      // may be called without the runCommand classifier).
      const unsafe = [file, ...args].find((a) => /[&|<>^%!"\r\n]/.test(a));
      if (unsafe !== undefined) {
        return Promise.resolve({ stdout: '', stderr: `Refused: cmd.exe metacharacters in argument "${unsafe}".`, exitCode: 126, durationMs: 0 });
      }
      program = 'cmd.exe';
      argv = ['/d', '/c', file, ...args];
    }
    return new Promise((resolve) => {
      execFile(program, argv, { timeout: opts.timeoutMs ?? 15000, cwd: opts.cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        const code = (error as any)?.code;
        resolve({
          stdout: String(stdout ?? '').trim(),
          stderr: String(stderr ?? '').trim() || (error ? error.message : ''),
          exitCode: error ? (typeof code === 'number' ? code : code === 'ENOENT' ? 127 : 1) : 0,
          durationMs: Date.now() - start,
        });
      });
    });
  }
}
