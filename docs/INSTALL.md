<p align="center">
  <img src="../assets/logo.png" alt="MCCA logo" width="220">
</p>

# MCCA Installation Guide (v0.10.0)

## Quick start for beginners

You need nothing installed in advance. Open a terminal and paste **one** command:

- **macOS or Linux** (Terminal):

  ```bash
  curl -fsSL https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.sh | bash
  ```

- **Windows** (PowerShell, from the Start menu):

  ```powershell
  irm https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.ps1 | iex
  ```

Prefer a package manager? **Homebrew** (macOS, Linux): `brew tap ms1963/mcca https://github.com/ms1963/Mercury-Computer-Control-Agent && brew install ms1963/mcca/mcca`. **winget** (Windows): `winget install ms1963.MCCA` is submitted to Microsoft and works only after Microsoft accepts it; until then use the PowerShell line above or the portable zip ([Option F](#option-f-windows-portable-zip-and-winget)).

Then type:

```bash
mcca start
```

A page opens in your browser and walks you through five steps: choose an AI provider (OpenRouter, Anthropic, OpenAI, Google, xAI, Abacus.AI, or a local Ollama / LM Studio without a key), paste your key, test the model, allow MCCA to use the screen, and run a first small real task (MCCA opens a calculator and computes 6 × 7). If something does not work, the page says what to do next.

<p align="center">
  <img src="../assets/screenshots/start-page.png" alt="mcca start: the guided setup page after a successful first test task" width="620">
</p>
<p align="center"><sub>Real screenshot of <code>mcca start</code> v0.9.0 on Linux (Xvfb, Google Chrome) after the test task, run with <code>openai/gpt-6.1-terra</code> through OpenRouter: MCCA started xcalc itself, clicked 6 × 7 = and checked that 42 is shown.</sub></p>

The installer asks before it installs anything with administrator rights, and it never changes your settings, keys, memory or audit log in `~/.mcca`. Uninstall: see [section 6](#6-update-and-uninstall).

## 1. Requirements

- **Nothing for the one-line installer.** It uses your Node.js if it is new enough (22.13 or newer; on Node 23 use 23.4+) and otherwise downloads the official Node.js 22 build from nodejs.org into `~/.mcca/node`, checks its SHA-256 against nodejs.org's `SHASUMS256.txt` and uses it only for MCCA (your system Node.js is never changed). Supported: Linux x64/arm64 (glibc), macOS x64/arm64 (Intel and Apple Silicon), Windows 10/11 x64/arm64. Not supported by the installer: Linux with musl libc (Alpine) and other processors; there install Node.js 22.13+ yourself and run `npm install -g @ms1963/mcca`.
- **For `npm install -g @ms1963/mcca` or a source checkout:** Node.js 22.13 or newer (`node -v`). MCCA has no runtime dependencies.
- **Desktop helper programs** per operating system (the installer and `mcca start` list what is missing and show the exact install command):

| OS | Required | Optional |
|---|---|---|
| Linux (X11) | X11 session with `DISPLAY`, `xdotool`, ImageMagick (`import`) or `scrot`/`gnome-screenshot` | `xinput` + `xmodmap` (global stop hotkey, `mcca observe`), `python3` + tkinter (`python3-tk`) and `libxext6` (on-screen guidance overlay, `mcca guide`), `tesseract-ocr`, `xclip`/`xsel`, `Xvfb` (headless), `arecord`/`sox`/`ffmpeg` (voice) |
| Linux (Wayland) | sway: `grim` + `wtype` (live-tested). GNOME/KDE: `ydotool` 1.x with `ydotoold` and `/dev/uinput` access, plus `grim`/`gnome-screenshot`/`spectacle` (not verified live). Selected automatically in a Wayland session; force with `MCCA_LINUX_BACKEND=wayland` or `x11` | `wl-copy`/`wl-paste`. `mcca guide` is not available on Wayland (use an X11 session) |
| Windows 10/11 | Windows PowerShell | Tesseract, `ffmpeg` |
| macOS | Accessibility + Screen Recording permission for your terminal (System Settings → Privacy & Security; `mcca start` has buttons that open both pages) | `brew install tesseract sox` |

Debian/Ubuntu in one line:

```bash
sudo apt install xdotool imagemagick xinput x11-xserver-utils tesseract-ocr xclip xvfb   # X11
sudo apt install python3-tk                                                               # X11: overlay for mcca guide
sudo apt install grim wtype wl-clipboard tesseract-ocr                                    # sway (Wayland)
```

Tesseract is also required if you turn on screenshot redaction (`MCCA_REDACT_SCREENSHOTS=1`).

On-screen guidance (`mcca guide`) draws its highlight with a small helper: python3 + tkinter on X11 (Fedora `python3-tkinter`, Arch `tk`, openSUSE `python3-tk`), the built-in `osascript` on macOS and the built-in PowerShell on Windows. `mcca doctor` shows whether it can run ("Guide overlay").

**Not verified on a personal Mac or Windows PC:** the Windows and macOS controllers, `install.ps1`, `install.sh` on macOS and the npm package on Windows and macOS have only run on GitHub-hosted `windows-latest` and `macos-latest` CI runners (desktop smoke test: screenshot, start Notepad/TextEdit, type, read back; installers: fresh install without Node.js on the PATH, upgrade from a git install, damaged download refused; npm package: `npm install -g`, `npx`, help, `doctor --no-model`, web console, MCP `initialize`). Homebrew was tested with real `brew` commands (tap of a local copy of the formula, install of the version published on npm, upgrade or reinstall with the new build, `brew test`, `brew style`, `brew audit --strict`, smoke test, uninstall) on the `macos-latest` and `ubuntu-latest` runners and on a Linux machine; the winget package (`winget validate`, install from a local manifest, upgrade, smoke test, uninstall) only on the `windows-latest` runner. The full `mcca start` flow with a real model was checked on Linux only; its macOS permission step (settings buttons) and its Windows path are covered by unit tests, not by a run on a real Mac or PC.

## 2. Install

### Option A: one-line installer (recommended)

```bash
curl -fsSL https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.sh | bash
```
```powershell
irm https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.ps1 | iex
```

What it does:

1. Node.js: uses yours when it is new enough, otherwise downloads the official build into `~/.mcca/node` (SHA-256 checked).
2. Downloads `mcca-v<version>-package.tgz` from the latest GitHub release, checks it against the release's `SHA256SUMS.txt`, test-starts it and only then installs it into `~/.mcca/app/<version>`. A failed or damaged download changes nothing; the version you had keeps working.
3. Writes the launcher (`~/.local/bin/mcca` on macOS/Linux, `%USERPROFILE%\.mcca\bin\mcca.cmd` on Windows) and adds its folder to your `PATH` (shell startup files tagged "added by the MCCA installer"; on Windows the user `PATH`).
4. Linux: lists missing desktop helper programs and shows the exact command for your package manager (apt-get, dnf, pacman, zypper). It runs that command only if you answer yes; without a terminal (for example in a script) it prints the command and installs nothing.
5. Upgrades a git-based installation of MCCA 0.8.x in `~/.mcca/repo`: removed if it has no local changes, otherwise moved to `~/.mcca/repo-backup-<date>`. Your `config.json`, `.env`, vault, memory and audit log stay untouched.
6. Offers to run `mcca start`.

Options (environment variables): `MCCA_VERSION=0.10.0` (a specific release), `MCCA_RELEASE_URL` (a folder or mirror with the package and `SHA256SUMS.txt`), `MCCA_NODE_DIST_URL` (Node.js mirror), `MCCA_USE_PRIVATE_NODE=1`, `MCCA_NO_START=1`, `MCCA_ASSUME_NO=1` (answer no to every question), `MCCA_NO_PATH_EDIT=1`. Example: `curl -fsSL .../install.sh | MCCA_VERSION=0.10.0 bash`.

### Option B: npm

With Node.js 22.13 or newer:

```bash
npm install -g @ms1963/mcca
mcca start
```

or without installing: `npx @ms1963/mcca start`. The package is published under the scope `@ms1963` (npm refused the plain name `mcca`); the command it installs is `mcca`. The npm package contains compiled JavaScript only (no TypeScript sources, no tests, no dependencies). `mcca mcp install` writes the right command for Claude Desktop in both cases; after `npx` it configures `npx -y @ms1963/mcca@<version> mcp`, because npx's cache folder is temporary.

### Option C: clone a release (developers)

```bash
git clone --branch v0.10.0 https://github.com/ms1963/Mercury-Computer-Control-Agent.git
cd Mercury-Computer-Control-Agent
npm install            # dev tools only (TypeScript, Biome)
alias mcca='node --experimental-strip-types "$PWD/bin/mcca.ts"'
```

`npm run build` compiles the npm package into `dist/npm`; `npm run pack:npm` also packs it.

### Option D: release archive

The [v0.10.0 release](https://github.com/ms1963/Mercury-Computer-Control-Agent/releases/tag/v0.10.0) contains, all listed in `SHA256SUMS.txt`:

- `mcca-v0.10.0-package.tgz`: the compiled package the installers and Homebrew use (byte-identical to the npm tarball); `npm install -g ./mcca-v0.10.0-package.tgz` installs it.
- `mcca-v0.10.0-windows-x64-portable.zip`: the Windows portable package that winget installs ([Option F](#option-f-windows-portable-zip-and-winget)).
- `mcca-v0.10.0-unix.tar.gz` (Linux/macOS) and `mcca-v0.10.0-windows.zip` (Windows): the TypeScript sources with docs. They unpack into the current directory, so create a folder first, unpack there and run `node --experimental-strip-types bin/mcca.ts help`. No `npm install` is needed to run them.
- `mcca-project-v0.10.0.zip`: the full repository including tests.

### Option E: Homebrew (macOS and Linux)

The formula lives in this repository (`Formula/mcca.rb`), so the tap needs the repository URL. Homebrew 6 and newer load formulae from other taps only after you trust them; naming the formula in full (`ms1963/mcca/mcca`) trusts just this one formula:

```bash
brew tap ms1963/mcca https://github.com/ms1963/Mercury-Computer-Control-Agent
brew install ms1963/mcca/mcca
mcca start
```

or, to use the short name: `brew trust --formula ms1963/mcca/mcca`, then `brew install mcca`. Homebrew installs its own Node.js (formula `node`) as a dependency and the npm package `@ms1963/mcca` (checksum in the formula) into its Cellar. Update: `brew update && brew upgrade mcca`. Uninstall: `brew uninstall mcca && brew untap ms1963/mcca` (your data in `~/.mcca` stays). `mcca mcp install` writes upgrade-proof paths (`$(brew --prefix)/opt/node/bin/node` and `$(brew --prefix)/opt/mcca/...`, never the versioned Cellar folder). The formula is not in homebrew-core.

### Option F: Windows portable zip and winget

`mcca-v0.10.0-windows-x64-portable.zip` needs no Node.js and no administrator rights: it contains `mcca.exe` (a small launcher), `node\` (the official Node.js 22 build from nodejs.org, checksum-verified when the zip is built, with its licence) and `app\` (MCCA). Unpack it into any folder and run `.\mcca.exe start` there, or add the folder to your `PATH`. Settings and data stay in `%USERPROFILE%\.mcca`.

**winget:** the package `ms1963.MCCA` has been submitted to the community repository (microsoft/winget-pkgs). **Until Microsoft merges it, `winget install ms1963.MCCA` does not work.** After that:

```powershell
winget install ms1963.MCCA       # installs for your user only, no administrator rights
winget upgrade ms1963.MCCA
winget uninstall ms1963.MCCA     # removes the program; %USERPROFILE%\.mcca stays
```

Already possible today with the same manifest (one-time administrator setting `winget settings --enable LocalManifestFiles`): download the three files from `packaging/winget/manifests/m/ms1963/MCCA/0.10.0/` and run `winget install --manifest <that folder>`. winget unpacks the zip into `%LOCALAPPDATA%\Microsoft\WinGet\Packages\ms1963.MCCA_...` and adds that folder to your user `PATH` (open a new terminal afterwards). `mcca mcp install` writes the path of `mcca.exe` in that folder, which stays the same across upgrades. A package installed this way is not linked to the winget catalog: upgrade with `winget upgrade --manifest <folder of the newer version>` and remove it with `winget uninstall --manifest <folder>` (this is what CI runs).

The files are **not code-signed**. Windows SmartScreen may show "Windows protected your PC" / "unknown publisher" for `mcca.exe`, and antivirus programs may be suspicious of an unknown small launcher; `node\node.exe` keeps its original signature from the Node.js project.

## 3. Configure a model

```bash
mcca start                                   # guided setup in the browser (provider, key, model test, permissions, test task)
mcca setup                                   # interactive
mcca setup --provider openrouter --key sk-or-...   # non-interactive
mcca config                                  # show the result (key masked)
```

`mcca start` and `mcca setup` write the same files: `~/.mcca/config.json` and `~/.mcca/.env` (both 0600). `mcca start` runs the local web console on `127.0.0.1` only (port 3000, or a free port when 3000 is taken; `--port N`, `--no-browser`). The link it prints contains a one-time access token; the page never shows or returns your key once it is saved. Local servers (Ollama, LM Studio, MLX, vLLM) need no key. Templates for `~/.mcca/.env`: `env.example`, `env.openrouter.example`, `env.ollama.example`, plus two complete macOS samples with setup steps in the file header: `env.macos-openrouter.example` (OpenRouter with `anthropic/claude-sonnet-5.6`; `openai/gpt-6.2-sol` as alternative) and `env.macos-ollama.example` (local Ollama with `qwen3.8:27b` for Macs with 32 GB or more, `qwen4:35b-a3b` for 64 GB or more, `muse-glimmer-1.5:30b` as a 32 GB alternative, `qwen2.5vl:7b` for 16 GB). Neither was run on a real Mac by the project: both models passed the xcalc check through OpenRouter on Linux (`qwen4:35b-a3b` in 2 of 3 runs; the third showed the right result but did not finish; `muse-glimmer-1.5` in 2 of 3 runs, the third reply was cut off at MCCA's 1200-token output limit per step), and the local Ollama build of `qwen3.8:27b` was not run.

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

- **Update:** run the one-line installer again (it installs the latest release and keeps your settings), or `npm install -g @ms1963/mcca@latest`, `brew update && brew upgrade mcca`, `winget upgrade ms1963.MCCA` (once the package is in the winget catalog), or in a clone `git fetch --tags && git checkout v<new version>`. `mcca doctor` shows how MCCA was installed and the matching update command ("Installation").
- **Uninstall (installer), macOS/Linux:** `rm -rf ~/.mcca/app ~/.mcca/node ~/.local/bin/mcca`, then delete the line marked "added by the MCCA installer" from `~/.profile` and `~/.bashrc` / `~/.zshrc` / `~/.bash_profile`.
- **Uninstall (installer), Windows:** delete `%USERPROFILE%\.mcca\app`, `%USERPROFILE%\.mcca\node` and `%USERPROFILE%\.mcca\bin`, and remove `%USERPROFILE%\.mcca\bin` from your user `PATH` (Settings → System → About → Advanced system settings → Environment Variables).
- **Uninstall (npm):** `npm uninstall -g @ms1963/mcca`.
- **Uninstall (Homebrew):** `brew uninstall mcca`, then `brew untap ms1963/mcca`.
- **Uninstall (winget):** `winget uninstall ms1963.MCCA` (installed from a local manifest: `winget uninstall --manifest <folder>`). Portable zip: delete its folder.
- **Remove all data too:** delete `~/.mcca` (`%USERPROFILE%\.mcca`). This deletes your configuration, keys, audit log, memory and vault.

## 7. Docker (not verified live)

See [README → Docker sandbox](../README.md#docker-sandbox).
