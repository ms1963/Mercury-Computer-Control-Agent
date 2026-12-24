import { execFile, spawn } from 'node:child_process';

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  /** Raw stdout bytes (used for binary output such as PNG screenshots). */
  stdoutBuffer?: Buffer;
}

/**
 * Runs one program with an argument vector. Implementations MUST NOT pass the
 * command through a shell, so arguments are never interpreted as shell syntax.
 */
export interface CommandOptions {
  /** Data written to the child's stdin (text or binary). */
  input?: string | Buffer;
  timeoutMs?: number;
  /** Extra environment variables (merged over process.env), e.g. { DISPLAY: ':99' }. */
  env?: Record<string, string>;
  /**
   * Ignore stdout/stderr and resolve as soon as the process exits. Needed for tools that fork a
   * background server holding the pipes open (e.g. `xclip -in`, which keeps serving the selection).
   */
  ignoreOutput?: boolean;
}

export interface CommandExecutor {
  (command: string, args: string[], options?: CommandOptions): Promise<CommandResult>;
}

/** Real executor based on child_process.execFile (no shell). */
export const execFileExecutor: CommandExecutor = (command, args, options = {}) =>
  options.ignoreOutput ? spawnIgnoringOutput(command, args, options) : new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      { encoding: 'buffer', timeout: options.timeoutMs ?? 30000, env: options.env ? { ...process.env, ...options.env } : process.env, maxBuffer: 256 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        const out = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || '');
        const err = Buffer.isBuffer(stderr) ? stderr : Buffer.from(stderr || '');
        let exitCode = 0;
        if (error) {
          const code = (error as NodeJS.ErrnoException & { code?: unknown }).code;
          exitCode = typeof code === 'number' ? code : code === 'ENOENT' ? 127 : 1;
        }
        resolve({
          stdout: out.toString('utf-8'),
          stderr: err.toString('utf-8') || (error && !err.length ? error.message : ''),
          exitCode,
          stdoutBuffer: out,
        });
      }
    );
    if (options.input !== undefined) {
      child.stdin?.end(options.input);
    }
  });

/** Throws a descriptive error when a command failed. */
export function ensureOk(res: CommandResult, what: string): CommandResult {
  if (res.exitCode !== 0) {
    throw new Error(`${what} failed (exit ${res.exitCode}): ${(res.stderr || res.stdout).trim().slice(0, 500)}`);
  }
  return res;
}

/** Returns true when `command` can be found on PATH. */
export async function commandExists(command: string, executor: CommandExecutor = execFileExecutor): Promise<boolean> {
  const probe = process.platform === 'win32' ? await executor('where', [command]) : await executor('which', [command]);
  return probe.exitCode === 0 && probe.stdout.trim().length > 0;
}

function spawnIgnoringOutput(command: string, args: string[], options: CommandOptions): Promise<CommandResult> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: CommandResult) => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve(r);
      }
    };
    const child = spawn(command, args, {
      stdio: ['pipe', 'ignore', 'ignore'],
      env: options.env ? { ...process.env, ...options.env } : process.env,
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      finish({ stdout: '', stderr: 'timeout', exitCode: 124 });
    }, options.timeoutMs ?? 30000);
    child.on('error', (err: NodeJS.ErrnoException) =>
      finish({ stdout: '', stderr: err.message, exitCode: err.code === 'ENOENT' ? 127 : 1 })
    );
    child.on('exit', (code) => finish({ stdout: '', stderr: '', exitCode: code ?? 1 }));
    child.stdin?.on('error', () => {});
    child.stdin?.end(options.input ?? '');
  });
}
