/**
 * Source of the native overlay helpers. Each helper is a fixed script: it never contains user or model
 * text. Frames arrive as JSON lines on stdin ({"cmd":"show",...} / {"cmd":"hide"} / {"cmd":"quit"}),
 * every command is answered with one JSON line on stdout, and end of stdin (parent gone) ends the helper.
 *
 * Window properties on every platform: always on top, never takes focus, ignores the mouse.
 * The ring is drawn OUTSIDE the target box, so the control itself is never covered.
 */

export const OVERLAY_RING_COLOR = '#ff0090';
export const OVERLAY_LABEL_BG = '#1e1e2e';

/** Linux/X11: python3 + tkinter, override-redirect windows; empty XShape input region via libXext (ctypes). */
export const X11_OVERLAY_PY = String.raw`
import sys, json, threading, queue
try:
    import tkinter as tk
except Exception as e:
    sys.stdout.write(json.dumps({"error": "python3 tkinter is not available: %s" % e}) + "\n"); sys.stdout.flush(); sys.exit(3)
import ctypes, ctypes.util
RING = "${OVERLAY_RING_COLOR}"; BG = "${OVERLAY_LABEL_BG}"; FG = "#ffffff"; T = 6; G = 3
def out(o):
    sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()
try:
    root = tk.Tk()
except Exception as e:
    out({"error": "cannot open the X display: %s" % e}); sys.exit(4)
root.withdraw()
def mk(bg):
    t = tk.Toplevel(root); t.withdraw(); t.overrideredirect(True)
    try: t.attributes("-topmost", True)
    except Exception: pass
    t.configure(bg=bg, highlightthickness=0, bd=0)
    return t
strips = [mk(RING) for _ in range(4)]
label = mk(BG)
label.configure(highlightthickness=2, highlightbackground=RING)
badge = tk.Label(label, bg=RING, fg=FG, font=("DejaVu Sans", 13, "bold"), padx=9)
msg = tk.Label(label, bg=BG, fg=FG, font=("DejaVu Sans", 11), justify="left", anchor="w", padx=10, pady=7)
badge.pack(side="left", fill="y"); msg.pack(side="left", fill="both", expand=True)
wins = strips + [label]
shape = None
try:
    x11 = ctypes.cdll.LoadLibrary(ctypes.util.find_library("X11") or "libX11.so.6")
    xext = ctypes.cdll.LoadLibrary(ctypes.util.find_library("Xext") or "libXext.so.6")
    x11.XOpenDisplay.restype = ctypes.c_void_p; x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
    x11.XFlush.argtypes = [ctypes.c_void_p]; x11.XFree.argtypes = [ctypes.c_void_p]
    x11.XQueryTree.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
    xext.XShapeCombineRectangles.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int]
    dpy = x11.XOpenDisplay(None)
    if dpy: shape = (x11, xext, dpy)
except Exception:
    shape = None
through = set()
def passthrough(t):
    if not shape or t in through: return
    try:
        # Empty input region on every X window of this overlay, from the child widgets up to the real top-level
        # window (Tk's wrapper, a child of the root window): pointer events fall through to the application below.
        ids = {int(t.wm_frame(), 16), t.winfo_id()} | {c.winfo_id() for c in t.winfo_children()}
        w = t.winfo_id()
        for _ in range(4):
            rt = ctypes.c_ulong(); par = ctypes.c_ulong(); kids = ctypes.c_void_p(); nk = ctypes.c_uint()
            if not shape[0].XQueryTree(shape[2], w, ctypes.byref(rt), ctypes.byref(par), ctypes.byref(kids), ctypes.byref(nk)): break
            if kids.value: shape[0].XFree(kids)
            if not par.value or par.value == rt.value: break
            w = par.value; ids.add(w)
        for wid in ids:
            if wid: shape[1].XShapeCombineRectangles(shape[2], wid, 2, 0, 0, None, 0, 0, 0)
        shape[0].XFlush(shape[2]); through.add(t)
    except Exception:
        pass
def geo(t, x, y, w, h):
    t.geometry("%dx%d+%d+%d" % (max(1, w), max(1, h), x, y))
visible = [False]
def show(c):
    b = c["box"]; x, y, w, h = int(b["x"]), int(b["y"]), int(b["w"]), int(b["h"]); o = G + T
    geo(strips[0], x - o, y - o, w + 2 * o, T)
    geo(strips[1], x - o, y + h + G, w + 2 * o, T)
    geo(strips[2], x - o, y - G, T, h + 2 * G)
    geo(strips[3], x + w + G, y - G, T, h + 2 * G)
    L = c["label"]; B = c["bounds"]; lw = int(L["w"])
    badge.configure(text=str(int(c.get("step", 1))))
    msg.configure(text=str(c.get("text", "")), wraplength=max(80, lw - 60))
    label.update_idletasks()
    rw = max(lw, label.winfo_reqwidth()); rh = label.winfo_reqheight()
    lx = int(L["x"]); ly = int(L["y"])
    bx, by, bw, bh = int(B["x"]), int(B["y"]), int(B["w"]), int(B["h"])
    if ly + rh > by + bh: ly = y - o - 10 - rh
    lx = min(max(lx, bx), max(bx, bx + bw - rw)); ly = min(max(ly, by), max(by, by + bh - rh))
    geo(label, lx, ly, rw, rh)
    for t in wins:
        t.deiconify(); t.lift()
    root.update()
    for t in wins: passthrough(t)
    root.update(); visible[0] = True
    return {"label": {"x": lx, "y": ly, "w": rw, "h": rh}, "clickThrough": "input-shape" if shape and len(through) == len(wins) else "geometry"}
def hide():
    for t in wins: t.withdraw()
    root.update(); visible[0] = False
q = queue.Queue()
def reader():
    for line in sys.stdin:
        line = line.strip()
        if line: q.put(line)
    q.put(None)
threading.Thread(target=reader, daemon=True).start()
def raise_loop():
    if visible[0]:
        for t in wins: t.lift()
    root.after(1000, raise_loop)
def finish():
    try: root.destroy()
    except Exception: pass
    sys.exit(0)
def poll():
    try:
        while True:
            line = q.get_nowait()
            if line is None: finish()
            try:
                c = json.loads(line); cmd = c.get("cmd")
                if cmd == "show":
                    r = show(c); root.after(80, lambda r=r, i=c.get("id"): out(dict(ok=True, cmd="show", id=i, **r)))
                elif cmd == "hide":
                    hide(); root.after(50, lambda i=c.get("id"): out({"ok": True, "cmd": "hide", "id": i}))
                elif cmd == "quit":
                    hide(); out({"ok": True, "cmd": "quit", "id": c.get("id")}); finish()
                else:
                    out({"ok": False, "id": c.get("id"), "error": "unknown command"})
            except SystemExit:
                raise
            except Exception as e:
                out({"ok": False, "error": str(e)})
    except queue.Empty:
        pass
    root.after(25, poll)
out({"ready": True, "platform": "x11", "clickThrough": "input-shape" if shape else "geometry"})
root.after(25, poll); root.after(1000, raise_loop)
root.mainloop()
`;

/** macOS: JXA (osascript) + AppKit borderless NSWindows, ignoresMouseEvents, status-bar level, accessory app. */
export const MACOS_OVERLAY_JXA = String.raw`
ObjC.import('AppKit');
ObjC.import('Foundation');
const T = 6, G = 3;
const out = (o) => { $.NSFileHandle.fileHandleWithStandardOutput.writeData($(JSON.stringify(o) + '\n').dataUsingEncoding($.NSUTF8StringEncoding)); };
const app = $.NSApplication.sharedApplication;
app.setActivationPolicy(1);
app.finishLaunching;
const hex = (h, a) => $.NSColor.colorWithSRGBRedGreenBlueAlpha(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255, a);
const RING = hex('${OVERLAY_RING_COLOR}', 1), BG = hex('${OVERLAY_LABEL_BG}', 0.96);
const primaryH = () => $.NSScreen.screens.objectAtIndex(0).frame.size.height;
const rect = (x, y, w, h) => $.NSMakeRect(x, primaryH() - y - h, Math.max(1, w), Math.max(1, h));
function mk(color) {
  const w = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(0, 0, 10, 10), 0, 2, false);
  w.setOpaque(false); w.setBackgroundColor(color); w.setIgnoresMouseEvents(true); w.setHasShadow(false);
  w.setLevel(25); w.setCollectionBehavior(1 | 16 | 64); w.setReleasedWhenClosed(false); w.setTitle('MCCA guidance');
  return w;
}
const strips = [mk(RING), mk(RING), mk(RING), mk(RING)];
const label = mk(BG);
const badge = $.NSTextField.alloc.initWithFrame($.NSMakeRect(0, 0, 30, 20));
const msg = $.NSTextField.alloc.initWithFrame($.NSMakeRect(0, 0, 100, 20));
[badge, msg].forEach((f) => { f.setEditable(false); f.setSelectable(false); f.setBezeled(false); f.setTextColor($.NSColor.whiteColor); label.contentView.addSubview(f); });
badge.setDrawsBackground(true); badge.setBackgroundColor(RING); badge.setAlignment(1); badge.setFont($.NSFont.boldSystemFontOfSize(15));
msg.setDrawsBackground(false); msg.setFont($.NSFont.systemFontOfSize(14)); msg.cell.setWraps(true);
const wins = strips.concat([label]);
const ANY = $.NSEventMaskAny !== undefined ? $.NSEventMaskAny : ($.NSAnyEventMask !== undefined ? $.NSAnyEventMask : 0xffffffff);
const pump = () => { for (let i = 0; i < 20; i++) { const ev = app.nextEventMatchingMaskUntilDateInModeDequeue(ANY, $.NSDate.dateWithTimeIntervalSinceNow(0.005), $.NSDefaultRunLoopMode, true); if (!ev || ev.isNil()) break; app.sendEvent(ev); } };
function show(c) {
  const b = c.box, o = G + T, x = b.x, y = b.y, w = b.w, h = b.h;
  strips[0].setFrameDisplay(rect(x - o, y - o, w + 2 * o, T), true);
  strips[1].setFrameDisplay(rect(x - o, y + h + G, w + 2 * o, T), true);
  strips[2].setFrameDisplay(rect(x - o, y - G, T, h + 2 * G), true);
  strips[3].setFrameDisplay(rect(x + w + G, y - G, T, h + 2 * G), true);
  const L = c.label, B = c.bounds, lw = Math.max(160, L.w);
  badge.setStringValue(String(Math.round(c.step || 1)));
  msg.setStringValue(String(c.text || ''));
  const textW = lw - 56;
  const need = msg.cell.cellSizeForBounds($.NSMakeRect(0, 0, textW, 10000));
  const lh = Math.ceil(need.height) + 16;
  let lx = L.x, ly = L.y;
  if (ly + lh > B.y + B.h) ly = y - o - 10 - lh;
  lx = Math.min(Math.max(lx, B.x), Math.max(B.x, B.x + B.w - lw)); ly = Math.min(Math.max(ly, B.y), Math.max(B.y, B.y + B.h - lh));
  label.setFrameDisplay(rect(lx, ly, lw, lh), true);
  badge.setFrame($.NSMakeRect(0, 0, 36, lh));
  msg.setFrame($.NSMakeRect(46, 8, textW, lh - 16));
  wins.forEach((win) => { win.orderFrontRegardless; win.display; });
  pump();
  return { label: { x: lx, y: ly, w: lw, h: lh }, clickThrough: 'ignoresMouseEvents' };
}
function hide() { wins.forEach((win) => win.orderOut($())); pump(); }
out({ ready: true, platform: 'macos', clickThrough: 'ignoresMouseEvents' });
const input = $.NSFileHandle.fileHandleWithStandardInput;
let buf = '';
for (;;) {
  const data = input.availableData;
  if (!data || data.length === 0) break;
  buf += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
  let nl;
  let quit = false;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
    if (!line) continue;
    let c;
    try { c = JSON.parse(line); } catch (e) { out({ ok: false, error: 'bad json' }); continue; }
    try {
      if (c.cmd === 'show') { const r = show(c); out(Object.assign({ ok: true, cmd: 'show', id: c.id }, r)); }
      else if (c.cmd === 'hide') { hide(); out({ ok: true, cmd: 'hide', id: c.id }); }
      else if (c.cmd === 'quit') { hide(); out({ ok: true, cmd: 'quit', id: c.id }); quit = true; break; }
      else out({ ok: false, id: c.id, error: 'unknown command' });
    } catch (e) { out({ ok: false, id: c.id, error: String(e) }); }
  }
  if (quit) break;
  pump();
}
wins.forEach((win) => win.orderOut($()));
`;

/**
 * Windows: PowerShell + WinForms with a C# form class that sets WS_EX_LAYERED | WS_EX_TRANSPARENT (click-through),
 * WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW (never focused, no taskbar entry) and WS_EX_TOPMOST.
 * stdin is read asynchronously so the WinForms message loop keeps running.
 */
export const WINDOWS_OVERLAY_PS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
public class MccaOverlayForm : Form {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
  public MccaOverlayForm(Color c) {
    FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; BackColor = c;
    StartPosition = FormStartPosition.Manual; MinimumSize = new Size(1, 1); Opacity = 0.95; Text = "MCCA guidance";
  }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams { get {
    CreateParams p = base.CreateParams;
    p.ExStyle |= 0x80000 | 0x20 | 0x8000000 | 0x80 | 0x8;
    return p;
  } }
  public void Place(int x, int y, int w, int h) {
    Bounds = new Rectangle(x, y, Math.Max(1, w), Math.Max(1, h));
    if (!Visible) Show();
    SetWindowPos(Handle, new IntPtr(-1), x, y, Math.Max(1, w), Math.Max(1, h), 0x0010 | 0x0040);
  }
}
"@
[void][MccaOverlayForm]::SetProcessDPIAware()
$T = 6; $G = 3
$ring = [System.Drawing.ColorTranslator]::FromHtml('${OVERLAY_RING_COLOR}')
$bg = [System.Drawing.ColorTranslator]::FromHtml('${OVERLAY_LABEL_BG}')
$strips = @(0..3 | ForEach-Object { New-Object MccaOverlayForm $ring })
$label = New-Object MccaOverlayForm $bg
$font = New-Object System.Drawing.Font('Segoe UI', 11)
$bold = New-Object System.Drawing.Font('Segoe UI', 12, [System.Drawing.FontStyle]::Bold)
$badge = New-Object System.Windows.Forms.Label
$badge.BackColor = $ring; $badge.ForeColor = [System.Drawing.Color]::White; $badge.Font = $bold; $badge.TextAlign = 'MiddleCenter'; $badge.Dock = 'Left'; $badge.Width = 36
$msg = New-Object System.Windows.Forms.Label
$msg.ForeColor = [System.Drawing.Color]::White; $msg.Font = $font; $msg.Dock = 'Fill'; $msg.TextAlign = 'MiddleLeft'; $msg.Padding = New-Object System.Windows.Forms.Padding(8, 4, 8, 4)
$label.Controls.Add($msg); $label.Controls.Add($badge)
$wins = $strips + @($label)
function Out-Json($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush() }
function Show-Frame($c) {
  $b = $c.box; $x = [int]$b.x; $y = [int]$b.y; $w = [int]$b.w; $h = [int]$b.h; $o = $G + $T
  $strips[0].Place($x - $o, $y - $o, $w + 2 * $o, $T)
  $strips[1].Place($x - $o, $y + $h + $G, $w + 2 * $o, $T)
  $strips[2].Place($x - $o, $y - $G, $T, $h + 2 * $G)
  $strips[3].Place($x + $w + $G, $y - $G, $T, $h + 2 * $G)
  $L = $c.label; $B = $c.bounds; $lw = [Math]::Max(160, [int]$L.w)
  $badge.Text = [string][int]$c.step
  $msg.Text = [string]$c.text
  $sz = [System.Windows.Forms.TextRenderer]::MeasureText($msg.Text, $font, (New-Object System.Drawing.Size(($lw - 60), 10000)), [System.Windows.Forms.TextFormatFlags]::WordBreak)
  $lh = $sz.Height + 16
  $lx = [int]$L.x; $ly = [int]$L.y
  if ($ly + $lh -gt [int]$B.y + [int]$B.h) { $ly = $y - $o - 10 - $lh }
  $lx = [Math]::Min([Math]::Max($lx, [int]$B.x), [Math]::Max([int]$B.x, [int]$B.x + [int]$B.w - $lw))
  $ly = [Math]::Min([Math]::Max($ly, [int]$B.y), [Math]::Max([int]$B.y, [int]$B.y + [int]$B.h - $lh))
  $label.Place($lx, $ly, $lw, $lh)
  foreach ($f in $wins) { $f.Refresh() }
  [System.Windows.Forms.Application]::DoEvents()
  return @{ x = $lx; y = $ly; w = $lw; h = $lh }
}
function Hide-All { foreach ($f in $wins) { $f.Hide() }; [System.Windows.Forms.Application]::DoEvents() }
$stdin = [Console]::OpenStandardInput()
$bytes = New-Object byte[] 65536
$pending = ''
$NL = [string][char]10
Out-Json @{ ready = $true; platform = 'windows'; clickThrough = 'WS_EX_TRANSPARENT' }
$running = $true
while ($running) {
  $task = $stdin.ReadAsync($bytes, 0, $bytes.Length)
  while (-not $task.IsCompleted) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 15 }
  $n = $task.Result
  if ($n -le 0) { break }
  $pending += [System.Text.Encoding]::UTF8.GetString($bytes, 0, $n)
  while ($pending.Contains($NL)) {
    $i = $pending.IndexOf($NL); $line = $pending.Substring(0, $i).Trim(); $pending = $pending.Substring($i + 1)
    if (-not $line) { continue }
    try {
      $c = $line | ConvertFrom-Json
      if ($c.cmd -eq 'show') { $r = Show-Frame $c; Start-Sleep -Milliseconds 60; Out-Json @{ ok = $true; cmd = 'show'; id = $c.id; label = $r; clickThrough = 'WS_EX_TRANSPARENT' } }
      elseif ($c.cmd -eq 'hide') { Hide-All; Start-Sleep -Milliseconds 40; Out-Json @{ ok = $true; cmd = 'hide'; id = $c.id } }
      elseif ($c.cmd -eq 'quit') { Hide-All; Out-Json @{ ok = $true; cmd = 'quit'; id = $c.id }; $running = $false; break }
      else { Out-Json @{ ok = $false; id = $c.id; error = 'unknown command' } }
    } catch { Out-Json @{ ok = $false; error = $_.Exception.Message } }
  }
}
foreach ($f in $wins) { $f.Close() }
`;
