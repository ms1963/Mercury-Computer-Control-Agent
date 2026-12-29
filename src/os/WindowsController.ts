import * as crypto from 'node:crypto';
import { BaseOSController } from './BaseOSController.ts';
import type { ActionPrimitive, BoundingBox } from '../types/action.ts';
import type { ScreenCapture, WindowInfo } from '../types/perception.ts';
import { type CommandExecutor, ensureOk, execFileExecutor } from './native/CommandRunner.ts';
import { isPng, pngSize } from '../perception/image/PngCodec.ts';
import { splitCombo, toWindowsModifierVk, toWindowsVk } from './native/KeyMap.ts';

export type { CommandExecutor } from './native/CommandRunner.ts';

/** Win32 P/Invoke helpers compiled once per PowerShell invocation. */
const PRELUDE = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
if (-not ('MccaWin' -as [type])) {
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class MccaWin {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, int data, IntPtr extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, IntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
}
"@
}
[void][MccaWin]::SetProcessDPIAware()
`;

/**
 * Single-quoted PowerShell literal. PowerShell ends a single-quoted string not only at the ASCII
 * apostrophe but also at the typographic quotes U+2018, U+2019, U+201A and U+201B, so every one of
 * them is doubled (a doubled quote is a literal quote of the same kind). Escaping only "'" let text
 * such as "it\u2019s\u2019; Remove-Item ..." run as code.
 */
export function psString(s: string): string {
  return `'${s.replace(/['\u2018\u2019\u201A\u201B]/g, (q) => q + q)}'`;
}

/** Escapes text for SendKeys (which treats + ^ % ~ ( ) { } [ ] specially). */
export function escapeSendKeys(text: string): string {
  return text.replace(/[+^%~(){}[\]]/g, (c) => `{${c}}`).replace(/\r?\n/g, '{ENTER}').replace(/\t/g, '{TAB}');
}

/**
 * Real Windows controller using only built-in components: PowerShell + .NET
 * (System.Drawing for PNG screenshots, user32.dll for mouse/keyboard/windows, SendKeys for text).
 * No helper binary is required. Each operation spawns one PowerShell process.
 */
export class WindowsController extends BaseOSController {
  private executor: CommandExecutor;
  private readonly isRealExecutor: boolean;
  private screenWidth = 1920;
  private screenHeight = 1080;
  private powershell = 'powershell.exe';

  /**
   * @param executorOrLegacyPath custom executor (tests); a string is accepted for backward compatibility and ignored.
   */
  constructor(executorOrLegacyPath?: CommandExecutor | string, customExecutor?: CommandExecutor) {
    super();
    const exec = typeof executorOrLegacyPath === 'function' ? executorOrLegacyPath : customExecutor;
    this.executor = exec || execFileExecutor;
    this.isRealExecutor = !exec;
  }

  private async ps(script: string, what: string): Promise<string> {
    const encoded = Buffer.from(PRELUDE + script, 'utf16le').toString('base64');
    const res = await this.executor(this.powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded]);
    return ensureOk(res, what).stdout.trim();
  }

  public async initialize(): Promise<void> {
    const out = await this.ps(
      `$b = [System.Windows.Forms.SystemInformation]::VirtualScreen; Write-Output ("{0} {1} {2} {3}" -f $b.Left, $b.Top, $b.Width, $b.Height)`,
      'PowerShell initialization'
    );
    const m = /(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)/.exec(out);
    if (m) {
      this.screenWidth = Number(m[3]);
      this.screenHeight = Number(m[4]);
    }
    this.ready = true;
  }

  public getPlatform(): string {
    return 'win32';
  }

  public async captureScreen(region?: BoundingBox): Promise<ScreenCapture> {
    const r = region || { xmin: 0, ymin: 0, xmax: this.screenWidth, ymax: this.screenHeight };
    const w = r.xmax - r.xmin, h = r.ymax - r.ymin;
    const out = await this.ps(
      `$bmp = New-Object System.Drawing.Bitmap ${w}, ${h}
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(${r.xmin}, ${r.ymin}, 0, 0, $bmp.Size)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
[Console]::Out.Write([Convert]::ToBase64String($ms.ToArray()))`,
      'Screenshot'
    );
    const buffer = Buffer.from(out, 'base64');
    if (!isPng(buffer)) throw new Error('Screenshot did not produce a PNG image.');
    const size = pngSize(buffer)!;
    return {
      buffer,
      width: size.width,
      height: size.height,
      timestamp: Date.now(),
      perceptualHash: crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16),
    };
  }

  public async captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }> {
    const out = await this.ps(
      `$h = [MccaWin]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 512
[void][MccaWin]::GetWindowText($h, $sb, 512)
$r = New-Object MccaWin+RECT
[void][MccaWin]::GetWindowRect($h, [ref]$r)
$procId = 0
[void][MccaWin]::GetWindowThreadProcessId($h, [ref]$procId)
$p = Get-Process -Id $procId -ErrorAction SilentlyContinue
@{ id = [string]$h; title = $sb.ToString(); process = $(if ($p) { $p.ProcessName } else { 'unknown' }); l = $r.Left; t = $r.Top; r = $r.Right; b = $r.Bottom } | ConvertTo-Json -Compress`,
      'Active window query'
    );
    let windowInfo: WindowInfo;
    try {
      const j = JSON.parse(out);
      windowInfo = {
        id: String(j.id),
        title: j.title || 'Desktop',
        ownerProcess: j.process,
        processName: j.process,
        bounds: { xmin: j.l, ymin: j.t, xmax: j.r, ymax: j.b },
        isFocused: true,
      };
    } catch {
      windowInfo = { id: 'desktop', title: 'Desktop', ownerProcess: 'explorer', bounds: { xmin: 0, ymin: 0, xmax: this.screenWidth, ymax: this.screenHeight }, isFocused: true };
    }
    const capture = await this.captureScreen();
    return { capture, window: windowInfo };
  }

  public async listWindows(): Promise<WindowInfo[]> {
    const out = await this.ps(
      `Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | ForEach-Object { @{ id = [string]$_.MainWindowHandle; title = $_.MainWindowTitle; process = $_.ProcessName } } | ConvertTo-Json -Compress`,
      'Window list'
    );
    try {
      const parsed = JSON.parse(out || '[]');
      const list: any[] = Array.isArray(parsed) ? parsed : parsed.windows || [parsed];
      return list.map((w) => ({
        id: String(w.id),
        title: w.title,
        ownerProcess: w.process || w.ownerProcess || 'unknown',
        processName: w.process,
        bounds: w.bounds || { xmin: 0, ymin: 0, xmax: this.screenWidth, ymax: this.screenHeight },
        isFocused: Boolean(w.isFocused),
      }));
    } catch {
      return [];
    }
  }

  public async focusWindow(windowId: string): Promise<boolean> {
    if (!/^\d+$/.test(windowId) && this.isRealExecutor) return false;
    try {
      await this.ps(`[void][MccaWin]::SetForegroundWindow([IntPtr]${Number(windowId) || 0})`, 'Focus window');
      return true;
    } catch {
      return false;
    }
  }

  /** Builds the PowerShell statements for one action (exported for tests). */
  public static actionScript(action: ActionPrimitive): string {
    const move = (x: number, y: number) => `[void][MccaWin]::SetCursorPos(${Math.round(x)}, ${Math.round(y)}); Start-Sleep -Milliseconds 30\n`;
    const flags = { left: [0x02, 0x04], right: [0x08, 0x10], middle: [0x20, 0x40] };
    switch (action.type) {
      case 'mouse_move':
        return move(action.x, action.y);
      case 'mouse_click': {
        const [down, up] = flags[action.button];
        let s = action.x !== undefined && action.y !== undefined ? move(action.x, action.y) : '';
        for (let i = 0; i < action.count; i++) {
          s += `[MccaWin]::mouse_event(${down}, 0, 0, 0, [IntPtr]::Zero); [MccaWin]::mouse_event(${up}, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 60\n`;
        }
        return s;
      }
      case 'mouse_drag':
        return (
          move(action.fromX, action.fromY) +
          `[MccaWin]::mouse_event(0x02, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 80\n` +
          move(action.toX, action.toY) +
          `Start-Sleep -Milliseconds 80; [MccaWin]::mouse_event(0x04, 0, 0, 0, [IntPtr]::Zero)\n`
        );
      case 'mouse_scroll': {
        const a = action as { x?: number; y?: number; deltaX?: number; deltaY: number };
        let s = a.x !== undefined && a.y !== undefined ? move(a.x, a.y) : '';
        if (a.deltaY) s += `[MccaWin]::mouse_event(0x0800, 0, 0, ${-Math.round(a.deltaY) * 120}, [IntPtr]::Zero)\n`;
        if (a.deltaX) s += `[MccaWin]::mouse_event(0x01000, 0, 0, ${Math.round(a.deltaX) * 120}, [IntPtr]::Zero)\n`;
        return s;
      }
      case 'key_type_text':
        return `[System.Windows.Forms.SendKeys]::SendWait(${psString(escapeSendKeys(action.text))})\n`;
      case 'key_press': {
        const { key, modifiers } = splitCombo(action.key, action.modifiers);
        const mods = modifiers.map(toWindowsModifierVk);
        const vk = toWindowsVk(key);
        let s = '';
        for (const m of mods) s += `[MccaWin]::keybd_event(${m}, 0, 0, [IntPtr]::Zero)\n`;
        s += `[MccaWin]::keybd_event(${vk}, 0, 0, [IntPtr]::Zero); [MccaWin]::keybd_event(${vk}, 0, 2, [IntPtr]::Zero)\n`;
        for (const m of mods.reverse()) s += `[MccaWin]::keybd_event(${m}, 0, 2, [IntPtr]::Zero)\n`;
        return s;
      }
      case 'wait':
        return `Start-Sleep -Milliseconds ${Math.max(0, Math.round(action.durationMs))}\n`;
      default:
        return '';
    }
  }

  public async executeAction(action: ActionPrimitive): Promise<void> {
    if (action.type === 'launch_app') {
      if (!(await this.launchApplication(action.app, action.args ?? []))) {
        throw new Error(`Could not start "${action.app}" (not installed or not on PATH?).`);
      }
      return;
    }
    if (action.type === 'wait') {
      await new Promise((r) => setTimeout(r, action.durationMs));
      return;
    }
    const script = WindowsController.actionScript(action);
    if (script) await this.ps(script, `Action ${action.type}`);
  }

  public async launchApplication(appIdentifier: string, args: string[] = []): Promise<boolean> {
    if (!this.isRealExecutor) {
      return (await this.executor(this.powershell, ['-Command', 'Start-Process', appIdentifier, ...args])).exitCode === 0;
    }
    try {
      const argList = args.length ? ` -ArgumentList ${args.map(psString).join(',')}` : '';
      await this.ps(`Start-Process -FilePath ${psString(appIdentifier)}${argList}`, 'Launch application');
      return true;
    } catch {
      return false;
    }
  }

  public async closeApplication(appIdentifier: string): Promise<boolean> {
    const name = appIdentifier.replace(/\.exe$/i, '');
    try {
      // CloseMainWindow asks politely (unsaved-changes prompts still appear); no force-kill.
      await this.ps(`Get-Process -Name ${psString(name)} -ErrorAction Stop | ForEach-Object { [void]$_.CloseMainWindow() }`, 'Close application');
      return true;
    } catch {
      return false;
    }
  }
}
