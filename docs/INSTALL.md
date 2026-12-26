<p align="center">
  <img src="../assets/logo.png" alt="MCCA logo" width="220">
</p>

# MCCA Installation Guide (v0.8.5)

## 1. Requirements

- **Node.js 22.13 or newer** (`node -v`; `node:sqlite` needs no flag from 22.13 on, on Node 23 use 23.4+). MCCA has no runtime dependencies; `npm install` only fetches the dev tools (TypeScript, Biome).
- **git** for the clone or the installer.
- Per operating system:

| OS | Required | Optional |
|---|---|---|
| Linux (X11) | X11 session with `DISPLAY`, `xdotool`, ImageMagick (`import`) or `scrot`/`gnome-screenshot` | `xinput` + `xmodmap` (global stop hotkey, `mcca observe`), `python3` + tkinter (`python3-tk`) and `libxext6` (on-screen guidance overlay, `mcca guide`), `tesseract-ocr`, `xclip`/`xsel`, `Xvfb` (headless), `arecord`/`sox`/`ffmpeg` (voice) |
| Linux (Wayland) | sway: `grim` + `wtype` (live-tested). GNOME/KDE: `ydotool` 1.x with `ydotoold` and `/dev/uinput` access, plus `grim`/`gnome-screenshot`/`spectacle` (not verified live). Selected automatically in a Wayland session; force with `MCCA_LINUX_BACKEND=wayland` or `x11` | `wl-copy`/`wl-paste`. `mcca guide` is not available on Wayland (use an X11 session) |
| Windows 10/11 | Windows PowerShell | Tesseract, `ffmpeg` |
| macOS | Accessibility + Screen Recording permission for your terminal (System Settings → Privacy & Security) | `brew install tesseract sox` |

Debian/Ubuntu in one line:

```bash
sudo apt install xdotool imagemagick xinput x11-xserver-utils tesseract-ocr xclip xvfb   # X11
sudo apt install python3-tk                                                               # X11: overlay for mcca guide
sudo apt install grim wtype wl-clipboard tesseract-ocr                                    # sway (Wayland)
```

Tesseract is also required if you turn on screenshot redaction (`MCCA_REDACT_SCREENSHOTS=1`).

On-screen guidance (`mcca guide`) draws its highlight with a small helper: python3 + tkinter on X11 (Fedora `python3-tkinter`, Arch `tk`, openSUSE `python3-tk`), the built-in `osascript` on macOS and the built-in PowerShell on Windows. `mcca doctor` shows whether it can run ("Guide overlay").

Windows and macOS controllers are **not verified on a personal desktop** yet; a smoke test (screenshot, start Notepad/TextEdit, type, read back) passes on the GitHub-hosted `windows-latest` and `macos-latest` runners (CI job `desktop-live`).

## 2. Install

### Option A: installer (global `mcca` command)

```bash
curl -fsSL https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.sh | bash
```
```powershell
irm https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.ps1 | iex
```

The installer checks Node.js, clones (or updates) the repository in `~/.mcca/repo` and creates the `mcca` launcher (`~/.local/bin` on macOS/Linux; make sure it is on your `PATH`).

### Option B: clone a release

```bash
git clone --branch v0.8.5 https://github.com/ms1963/Mercury-Computer-Control-Agent.git
cd Mercury-Computer-Control-Agent
npm install
alias mcca='node --experimental-strip-types "$PWD/bin/mcca.ts"'
```

### Option C: release archive

Download `mcca-v0.8.5-unix.tar.gz` (Linux/macOS) or `mcca-v0.8.5-windows.zip` (Windows) from the [v0.8.5 release](https://github.com/ms1963/Mercury-Computer-Control-Agent/releases/tag/v0.8.5) and check it against `SHA256SUMS.txt`. The archives unpack into the current directory, so create a folder first, unpack there and run `node --experimental-strip-types bin/mcca.ts help`. No `npm install` is needed to run it (`npm install` only adds the development tools for type checking and linting). `mcca-project-v0.8.5.zip` contains the full repository including tests.

## 3. Configure a model

```bash
mcca setup                                   # interactive
mcca setup --provider openrouter --key sk-or-...   # non-interactive
mcca config                                  # show the result (key masked)
```

This writes `~/.mcca/config.json` and `~/.mcca/.env` (both 0600). Local servers (Ollama, LM Studio, MLX, vLLM) need no key. Templates for `~/.mcca/.env`: `env.example`, `env.openrouter.example`, `env.ollama.example`, plus two complete macOS samples with setup steps in the file header: `env.macos-openrouter.example` (OpenRouter with `anthropic/claude-sonnet-5.6`; `openai/gpt-6.2-sol` as alternative) and `env.macos-ollama.example` (local Ollama with `qwen3.8:27b` for Macs with 32 GB or more, `qwen4:35b-a3b` for 64 GB or more, `muse-glimmer-1.5:30b` as a 32 GB alternative, `qwen2.5vl:7b` for 16 GB). Neither was run on a real Mac by the project: both models passed the xcalc check through OpenRouter on Linux (`qwen4:35b-a3b` in 2 of 3 runs; the third showed the right result but did not finish; `muse-glimmer-1.5` in 2 of 3 runs, the third reply was cut off at MCCA's 1200-token output limit per step), and the local Ollama build of `qwen3.8:27b` was not run.

## 4. Check the installation

```bash
mcca doctor            # desktop, real screenshot, tools, configuration, guide overlay, launch list, redaction, cost settings, audit log
mcca doctor --online   # additionally sends one short request to the model
mcca doctor --no-model # skips the model checks (shown as a warning), e.g. on a CI machine without an API key
mcca demo              # the model opens a calculator and computes 6*7 on your desktop
mcca guide "Show me how to calculate 9 times 8 in the calculator"   # MCCA highlights each step, you click
```

Headless Linux: `Xvfb :99 -screen 0 1600x900x24 & export DISPLAY=:99` (plus a terminal or window manager, e.g. `xterm &`, so the model can start programs).

## 5. Run the tests (from a clone)

```bash
npm run typecheck
npm run lint
npm test                 # live X11 tests are skipped with a reason when DISPLAY or tools are missing
DISPLAY=:99 npm test     # runs them against real xdotool/xcalc/Tesseract
```

The live Wayland test runs when `sway`, `grim`, `wtype` and `foot` are installed (it starts its own headless sway). The live guidance overlay test on X11 needs `xcalc`, `xclip`, `Xvfb` and python3-tk. `MCCA_LIVE_DESKTOP=1` enables the Windows/macOS smoke tests (desktop and guidance overlay), which takes over keyboard and clipboard.


## 6. Update and uninstall

- Installer: run it again (it pulls `main`, which always holds the latest release).
- Clone: `git fetch --tags && git checkout v<new version>`.
- Uninstall: remove `~/.mcca` (this also deletes your configuration, audit log, memory and vault) and the `mcca` launcher.

## 7. Docker (not verified live)

See [README → Docker sandbox](../README.md#docker-sandbox).
