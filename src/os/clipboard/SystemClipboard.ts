import { execFileExecutor, ensureOk } from '../native/CommandRunner.ts';
import type { CommandExecutor } from '../native/CommandRunner.ts';

/**
 * Real OS clipboard access through the platform tools:
 *  - Linux X11: xclip (or xsel); Wayland: wl-copy / wl-paste
 *  - macOS: pbcopy / pbpaste
 *  - Windows: PowerShell Set-Clipboard / Get-Clipboard
 */
export class SystemClipboard {
  private readonly executor: CommandExecutor;
  private readonly platform: string;

  constructor(executor: CommandExecutor = execFileExecutor, platform: string = process.platform) {
    this.executor = executor;
    this.platform = platform;
  }

  public async writeText(text: string): Promise<void> {
    if (this.platform === 'darwin') {
      ensureOk(await this.executor('pbcopy', [], { input: text }), 'pbcopy');
      return;
    }
    if (this.platform === 'win32') {
      const b64 = Buffer.from(text, 'utf-8').toString('base64');
      const script = `Set-Clipboard -Value ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))`;
      ensureOk(await this.executor('powershell', ['-NoProfile', '-NonInteractive', '-Command', script]), 'Set-Clipboard');
      return;
    }
    const attempts: Array<[string, string[]]> = process.env.WAYLAND_DISPLAY && !process.env.DISPLAY
      ? [['wl-copy', []]]
      : [['xclip', ['-selection', 'clipboard', '-in']], ['xsel', ['--clipboard', '--input']], ['wl-copy', []]];
    await this.firstWorking(attempts, text, 'write');
  }

  public async readText(): Promise<string> {
    if (this.platform === 'darwin') {
      return ensureOk(await this.executor('pbpaste', []), 'pbpaste').stdout;
    }
    if (this.platform === 'win32') {
      const res = ensureOk(
        await this.executor('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Raw']),
        'Get-Clipboard'
      );
      return res.stdout.replace(/\r?\n$/, '');
    }
    const attempts: Array<[string, string[]]> = process.env.WAYLAND_DISPLAY && !process.env.DISPLAY
      ? [['wl-paste', ['--no-newline']]]
      : [['xclip', ['-selection', 'clipboard', '-out']], ['xsel', ['--clipboard', '--output']], ['wl-paste', ['--no-newline']]];
    return this.firstWorking(attempts, undefined, 'read');
  }

  private async firstWorking(attempts: Array<[string, string[]]>, input: string | undefined, what: string): Promise<string> {
    const errors: string[] = [];
    for (const [cmd, args] of attempts) {
      const res = await this.executor(cmd, args, input !== undefined ? { input, timeoutMs: 5000, ignoreOutput: true } : { timeoutMs: 5000 });
      if (res.exitCode === 0) return res.stdout;
      errors.push(`${cmd}: ${res.exitCode === 127 ? 'not installed' : (res.stderr || `exit ${res.exitCode}`).trim()}`);
    }
    throw new Error(`Clipboard ${what} failed (install xclip, xsel or wl-clipboard): ${errors.join('; ')}`);
  }
}
