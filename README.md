<p align="center">
  <img src="assets/logo.png" alt="MCCA logo" width="220">
</p>

<p align="center">
  <img src="assets/screenshots/web-console.png" alt="MCCA web console after a task: step timeline with screenshot previews, token and cost totals" width="600">
  <img src="assets/screenshots/xcalc-run.gif" alt="MCCA operating a real xcalc on Xvfb: 9*8 = 72" width="190">
</p>
<p align="center"><sub>Real captures of MCCA v0.7.0 (later releases up to v0.10.1 change nothing shown here) driven by a real model through OpenRouter (<code>anthropic/claude-sonnet-5.6</code>, the default) on an Xvfb X server: the web console after a task started from it (3 model calls, 6,593 input + 378 output tokens, cost $0.0170 as reported by OpenRouter), and the <code>mcca run</code> task on xcalc (3 model calls, 6,589 + 373 tokens, $0.0169). In both runs the result 72 was read back from xcalc itself. The GIF is recorded at 5 frames per second, so single clicks between frames are not shown.</sub></p>

# Mercury Computer Control Agent (MCCA)

> A local computer-use agent: a vision-language model looks at your real screen and MCCA moves the mouse and types on your behalf, behind safety guardrails, an approval step for risky actions, an emergency stop and a signed audit log. In guidance mode (`mcca guide`) MCCA instead highlights the next control on your screen and tells you what to do, and you do it yourself.

[![CI](https://github.com/ms1963/Mercury-Computer-Control-Agent/actions/workflows/ci.yml/badge.svg)](https://github.com/ms1963/Mercury-Computer-Control-Agent/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.13-brightgreen.svg)](https://nodejs.org/)
[![Release](https://img.shields.io/github/v/release/ms1963/Mercury-Computer-Control-Agent)](https://github.com/ms1963/Mercury-Computer-Control-Agent/releases)

Current release: **v0.10.1** (new: security and safety fixes from a review: PowerShell quote injection closed, guardrail patterns repaired and extended, timeouts for web search and cloud speech; since v0.10.0 Homebrew formula and a Windows portable package for winget (submitted, not yet in the winget catalog); since v0.9.1 the npm package is `@ms1963/mcca`, the command stays `mcca`; since v0.9.0 easy installation: one-line installers that need nothing preinstalled, guided browser first run `mcca start`; `mcca doctor --no-model` since v0.8.5; on-screen guidance `mcca guide` since v0.8.0) (see [CHANGELOG.md](CHANGELOG.md)). Documentation: [installation](docs/INSTALL.md), [user and developer guide](docs/GUIDE.md), [MCP / Mercury integration](docs/MERCURY_INTEGRATION.md), [contributing](CONTRIBUTING.md), [security policy](SECURITY.md).

### Quick start

One command installs MCCA. Node.js does not have to be installed: if no suitable Node (22.13 or newer) is found, the installer downloads the official build into `~/.mcca/node` and checks it against nodejs.org's checksums; your system Node is never changed.

```bash
curl -fsSL https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.sh | bash     # macOS / Linux
```
```powershell
irm https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.ps1 | iex          # Windows PowerShell
```

Then run `mcca start`. It opens a local page in your browser that walks you through choosing a model provider (local Ollama needs no key), entering the key, testing the model, checking permissions and running a first real task.

<p align="center"><img src="assets/screenshots/start-page.png" alt="mcca start: the guided first-run page after a successful test task" width="480"></p>
<p align="center"><sub>Real capture of <code>mcca start</code> (v0.9.0) in Chrome on Xvfb after the test task: OpenRouter, <code>openai/gpt-6.1-terra</code>, the model started xcalc and computed 6*7 = 42 (3 model calls, about $0.008).</sub></p>

With Node.js 22.13 or newer already installed, npm works too:

```bash
npm install -g @ms1963/mcca && mcca start      # or without installing: npx @ms1963/mcca start
```

With Homebrew (macOS or Linux):

```bash
brew tap ms1963/mcca https://github.com/ms1963/Mercury-Computer-Control-Agent
brew install ms1963/mcca/mcca && mcca start
```

On Windows, `winget install ms1963.MCCA` is submitted to the winget catalog but **not available yet**; until it is merged use the one-line installer above or the portable zip (unsigned, so SmartScreen or antivirus warnings may appear), see [docs/INSTALL.md](docs/INSTALL.md#option-f-windows-portable-zip-and-winget).

From a clone (developers):

```bash
git clone --branch v0.10.1 https://github.com/ms1963/Mercury-Computer-Control-Agent.git
cd Mercury-Computer-Control-Agent
npm install            # dev tools only; MCCA has no runtime dependencies
node --experimental-strip-types bin/mcca.ts start     # or: setup, doctor, run "Open the calculator and compute 9*8"
```

---

## Contents
1. [Project status](#project-status)
2. [How it works](#how-it-works)
3. [Requirements per operating system](#requirements-per-operating-system)
4. [Model providers](#model-providers)
5. [Commands](#commands)
6. [On-screen guidance (`mcca guide`)](#on-screen-guidance-mcca-guide)
7. [Web console](#web-console)
8. [Token and cost tracking](#token-and-cost-tracking)
9. [Safety: guardrails, approvals, emergency stop, audit log](#safety-guardrails-approvals-emergency-stop-audit-log)
10. [Learning from demonstrations (`mcca observe`)](#learning-from-demonstrations-mcca-observe)
11. [MCP server](#mcp-server)
12. [Data and configuration](#data-and-configuration)
13. [Docker sandbox](#docker-sandbox)
14. [Development and tests](#development-and-tests)
15. [Experimental modules](#experimental-modules)
16. [Known limitations](#known-limitations)
17. [Contributing and security](#contributing-and-security)
18. [License](#license)

---

## Project status

**Limitations at a glance:** Linux X11 and sway (Wayland) are tested live. The one-line installers and the npm package (since v0.9.0) are run on Linux, macOS and Windows CI runners (including a machine without Node and an upgrade from an old git install), and `install.sh` and `mcca start` were also run live on Linux; neither installer has been run on a personal Mac or Windows PC. Windows and macOS pass a smoke test on GitHub-hosted CI runners only, not on a personal desktop. Checked live through OpenRouter (`anthropic/claude-sonnet-5.6`) after the v0.7.0 and v0.7.1 tags: model-driven tasks, token/cost tracking and the cost limit, the model starting programs (allow-listed, approved and denied in the web console), screenshot redaction, the stop hotkey and the Ctrl+Alt+Delete block. On-screen guidance (v0.8.0) is checked live on X11 only; its overlay is drawn and removed on the macOS and Windows CI runners, but click-through there is not verified, and Wayland is not supported. Not verified live: the direct Anthropic/OpenAI computer-use APIs, the Wayland `ydotool` backend, real audio devices, the Docker image and DuckDuckGo search. Details below and in [Known limitations](#known-limitations).

<details>
<summary><b>Working</b> (covered by tests and checked on a real Linux X11 desktop)</summary>

- Linux X11 controller (xdotool + ImageMagick): screenshots, mouse, keyboard, window list and focus. A live end-to-end test drives a real `xcalc` to compute 9*8 = 72 and reads the result back from the application (`tests/live/x11_xcalc_e2e.test.ts`, CI job `linux-e2e`).
- Model-driven task loop through any OpenAI-compatible chat endpoint. Checked live through OpenRouter in v0.5, v0.6 and v0.7.0 (`anthropic/claude-sonnet-5.6`), from `mcca run` and from the web console: xcalc, 9*8, result 72 read back from xcalc.
- Token/cost tracking checked live with OpenRouter (v0.7.0): input/output tokens and the cost OpenRouter returns in `usage.cost` appear in the CLI result, the web console and the signed `MODEL_USAGE` audit entries (cost source `provider`); the per-call costs add up to the change in the key's usage reported by OpenRouter's `/api/v1/key`. With `MCCA_MAX_COST_USD=0.0001` a live task stopped after the first model reply, before any action ran.
- Safety features checked live with a real model (OpenRouter, v0.7.1, Xvfb): the model started `xcalc` itself with the `launch` action on an empty display and computed 6*7 (42 read back from xcalc); with `MCCA_LAUNCH_ALLOW=none` the web console showed an approval card for `launch gedit`, gedit started only after approval and contained exactly the typed text, and after a denial gedit was not started and the task ended with the reason; Ctrl+Alt+Escape pressed during a running task stopped it 27 ms later after two of the planned clicks; the model sent `ctrl+alt+delete` (lower case) and the action was blocked, nothing reached the display.
- Writing notes checked live with `qwen/qwen3.8-27b` (OpenRouter, Xvfb, gedit; this found the X11 line-break bug fixed in v0.7.2): the model started gedit and typed a three-line note in one action; wrote a two-line note and saved it through the save dialog under a given path; added a line below an existing line of a saved note and saved again. Each file and editor content was read back and matched (about $0.001-0.005 per task).
- Goal safety gate, action guardrails with operator approval (terminal or browser, timeout = deny), emergency stop (global hotkey Ctrl+Alt+Escape in every window, Ctrl+C / SIGINT / SIGTERM, `~/.mcca/STOP` file, web and MCP stop). The hotkey is checked live on X11: a test presses Ctrl+Alt+Escape with xdotool and the real kill switch trips (`tests/safety/stop_hotkey_and_doc_search.test.ts`, CI job `linux-e2e`); a real model-driven run on xcalc was aborted the same way.
- Persistent, hash-chained, Ed25519-signed audit log and `mcca audit` verification.
- Web console on 127.0.0.1 with a per-start token, Host check and CSP; step timeline with screenshot previews and token/cost totals.
- Per-task token and cost tracking from the provider's usage fields, with an optional cost limit (`MCCA_MAX_COST_USD`); see [Token and cost tracking](#token-and-cost-tracking).
- Encrypted credential vault (AES-256-GCM), persistent SQLite memory, `mcca doctor`, `mcca setup`, MCP server over stdio.
- Observation recording and replay on Linux X11 (`xinput`, `xmodmap`); replays go through the guardrails.
- Tesseract OCR, system clipboard (xclip/xsel, wl-copy, pbcopy, PowerShell).
- Linux Wayland controller on wlroots compositors: sway IPC for the pointer and windows, `wtype` for the keyboard, `grim` for screenshots. A live test starts a headless sway, types into two `foot` terminals (including umlauts), focuses a window by id and reads the typed text back (CI job `linux-e2e`).
- On-screen guidance (`mcca guide`, v0.8.0) on Linux X11, checked live with `qwen/qwen3.8-27b` through OpenRouter on Xvfb with a real xcalc. A separate process played the user: it found the ring in real screen captures and clicked its centre with xdotool. "Show me how to calculate 9 times 8 in the calculator" showed 4 steps (9, *, 8, =) and ended with 72 in xcalc (5 model calls, 6,539 input + 853 output tokens, $0.0022); the German goal "Zeig mir, wie ich im Taschenrechner 7 mal 6 rechne" got German instructions and ended with 42 ($0.0025); with the user idle, MCCA made one model call and stopped at the timeout. No overlay window or process was left afterwards. A non-paid live test (`tests/live/guidance_overlay_live.test.ts`, CI job `linux-e2e`) checks on a real X server that the ring is drawn around an xcalc button, clicks pass through it to xcalc, and the helper is gone after closing. Also checked live (v0.8.1, same setup): guidance started from the web console API that the **Guide me** button calls (4 steps, 72 in xcalc, $0.0028) and, for v0.8.2, by clicking **Guide me** in Chrome (4 steps, 72, $0.0024; **End guidance** also clicked and worked), the MCP tool `mcca_guide_goal` over stdio (4 steps, 72, $0.0037; its first live run found the empty-reply bug fixed in v0.8.1), and Ctrl+Alt+Escape pressed while step 1 was shown (guidance aborted, exit code 2, overlay gone, `GUIDE_FAILED` in the audit log, MCCA exited 1.6 s after the key press).
- `openai/gpt-6.1-terra` through OpenRouter (v0.8.3, JSON planner, Xvfb + xcalc): 9*8 = 72 in 2 steps and 5.3 s ($0.0047); 47*23 twice in 3 steps and 7-7.5 s ($0.0070 and $0.0053; the first read back as 1081 from xcalc, the second reported 1081 by the model, but xcalc was already gone when the script tried to read it back); guidance "9 times 8" in 4 steps, 72 ($0.0106). Fastest model tested so far, at about two to five times the cost of `qwen/qwen3.8-27b`.
- One automatic retry after an unusable reply (v0.8.4, OpenRouter, Xvfb + xcalc, goal 47*23 unless noted, every result read back from xcalc): `qwen/qwen3.8-27b` (default) 8 of 8 runs (47*23 six times, 9*8, 123+456), one retry in one run; `qwen/qwen4-35b-a3b` 4 of 4, three retries in two runs. All four retries followed a reply with text but no JSON object (in v0.8.3 the same kind of reply ended the task), and each retry produced a usable reply.
- Optional screenshot redaction (`MCCA_REDACT_SCREENSHOTS=1`): Tesseract reads the screenshot and card numbers, IBANs, API keys, tokens, passwords, private keys and SSNs are blacked out before the image goes to the model. Live-tested with real Tesseract on a fixture image (CI job `linux-e2e`) and with a real model (v0.7.1): a made-up `sk-or-v1-...` key shown in gedit was blacked out (`SCREENSHOT_REDACTED`, 3 areas); the model read the other lines and reported only black bars for the key line, and no part of the key appeared in its answer.

</details>

<details>
<summary><b>Experimental</b> (implemented, limited testing)</summary>

- Voice commands (`mcca listen`): microphone capture, voice-activity detection and Whisper-compatible transcription.
- Text-to-speech (native or OpenAI-compatible).
- Chrome DevTools Protocol bridge, template matching, semantic document search (embeddings stored in SQLite at `~/.mcca/memory/rag.sqlite` and reused while the text and model are unchanged; checked live with OpenRouter `openai/text-embedding-3-small`; the TF-IDF fallback is labelled as such), web search through SearXNG (`MCCA_SEARXNG_URL`), Brave Search (`BRAVE_API_KEY`) or, without either, DuckDuckGo's HTML page.
- Extra virtual seats with Xvfb (`MultiSeatDesktopManager`), Ed25519 compliance attestations.
- Reinforcement-learning and skill-learning modules: heuristics, documented as such in the code.
- Library modules that the runtime does not use are collected in `src/experimental.ts` (see [Experimental modules](#experimental-modules)).

</details>

<details>
<summary><b>Not verified live</b> (implemented, but nobody has run them end to end on real systems yet)</summary>

- The guidance overlay on macOS (JXA/AppKit) and Windows (WinForms): on the `macos-latest` and `windows-latest` CI runners the real helper draws the ring (found in a real screen capture) and closes again (CI job `desktop-live`); click-through, HiDPI and a full model-driven guidance run on a personal Mac or PC have not been checked.
- Windows controller (PowerShell) and macOS controller (Accessibility / Screen Recording) on a personal desktop. A smoke test does pass on the GitHub-hosted `windows-latest` and `macos-latest` runners (CI job `desktop-live`: real screenshot, start Notepad / TextEdit, type, read the text back through the clipboard). Clicks, window focus and permission prompts on a normal user desktop have not been checked.
- The global stop hotkey on Windows (PowerShell `GetAsyncKeyState`) and macOS (JXA `CGEventSourceKeyState`, may need Input Monitoring permission).
- Anthropic and OpenAI computer-use planners and the default model ids on the direct vendor APIs (live tests used OpenRouter), including their `launch_app` tool, which is tested against recorded API replies only.
- The Wayland `ydotool` backend (GNOME, KDE and other compositors without sway IPC / virtual-keyboard support).
- Real microphone and loopback devices, native text-to-speech output.
- The Docker image.
- DuckDuckGo web search.
- Token/cost tracking with providers other than OpenRouter (Anthropic and OpenAI usage fields, configured prices) is tested with recorded replies only.

</details>

## How it works

```
goal ─► goal safety gate ─► loop: screenshot ─► model (planner) ─► proposed actions
                                    ▲                                     │
                                    │        guardrails / approval ◄──────┘
                                    │                 │
                                    └── wait until screen settles ◄── OS controller executes
every step: kill-switch check, signed audit entry
```

- **OS controllers** (`src/os`): `LinuxController` (X11), `WaylandController`, `WindowsController`, `MacOSController`. A simulated desktop (`VirtualOSController`) exists for tests and is only used with `--simulate` or the API option `simulate: true`; results are then marked `simulated`.
- **Planners** (`src/planner`): a JSON planner for any vision chat model, plus native computer-use planners for Anthropic and OpenAI (`MCCA_AGENT_MODE=auto|computer-use|json`).
- **Safety** (`src/safety`): goal gate, risk classifier, injection detector, PII scanner, approval flow, kill switch, audit logger, vault.
- **Learning** (`src/learning`): observation recorder, learned procedures, memory store, knowledge graph.

## Requirements per operating system

Node.js **22.13 or newer** on all systems (`node:sqlite` needs no flag from 22.13 on; on Node 23 use 23.4 or newer). The one-line installers download a private Node into `~/.mcca/node` when no suitable one is found, so nothing has to be installed first. The npm package `@ms1963/mcca` contains compiled JavaScript; a clone runs the TypeScript sources directly with `--experimental-strip-types`.

| OS | Required | Optional |
|---|---|---|
| **Linux (X11)** | an X11 session (`DISPLAY` set), `xdotool`, ImageMagick (`import`; `scrot` or `gnome-screenshot` also work) | `xinput` + `xmodmap` (global stop hotkey, observe/record), `tesseract-ocr` (OCR), `xclip` or `xsel` (clipboard), `Xvfb` (headless / extra seats), `arecord`/`sox`/`ffmpeg` (voice) |
| **Linux (Wayland)** | sway: `grim` + `wtype` (pointer and windows through sway IPC). GNOME/KDE/others: `ydotool` 1.x with `ydotoold` running and access to `/dev/uinput`, plus `grim`, `gnome-screenshot` or `spectacle` (not verified live). Chosen automatically when `WAYLAND_DISPLAY` is set and there is no `DISPLAY` or `XDG_SESSION_TYPE=wayland`; force with `MCCA_LINUX_BACKEND=wayland` or `x11` | `wl-copy`/`wl-paste` for the clipboard, `MCCA_WAYLAND_KEYBOARD=wtype` on other wlroots compositors (Hyprland, river, labwc) |
| **Windows 10/11** | Windows PowerShell (built in) | Tesseract, `ffmpeg` (voice) |
| **macOS** | grant the terminal (or Node) **Accessibility** and **Screen Recording** permission in System Settings → Privacy & Security | Tesseract (`brew install tesseract`), `sox`/`ffmpeg` (voice) |

Debian/Ubuntu: `sudo apt install xdotool imagemagick xinput x11-xserver-utils tesseract-ocr xclip xvfb` (X11) or `sudo apt install grim wtype wl-clipboard` (sway)

On Linux, the installer and `mcca start` detect missing desktop tools and show the exact package-manager command (the installer asks before running it with sudo). Run `mcca doctor` after installing; it checks the desktop, a real screenshot, the tools, the model configuration, the launch allow-list, screenshot redaction, the cost settings and the audit log (`--online` also sends one short request to the model; `--no-model` skips the model checks and shows them as a warning, for machines without an API key such as CI).

## Model providers

`mcca setup` writes `~/.mcca/config.json` and `~/.mcca/.env` (mode 0600). Environment variables override both.

| Provider (`MCCA_LLM_PROVIDER`) | Key variable | Default model |
|---|---|---|
| `openrouter` | `OPENROUTER_API_KEY` | `anthropic/claude-sonnet-5.6` |
| `abacus` | `ABACUS_API_KEY` | `gpt-6-sol` |
| `openai` | `OPENAI_API_KEY` | `gpt-6-sol` |
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-sonnet-5-6` |
| `google` | `GEMINI_API_KEY` or `GOOGLE_API_KEY` | `gemini-3.8-flash` |
| `grok` | `XAI_API_KEY` | `grok-4.7` |
| `ollama`, `meta` | none (local) | `llama3.2-vision`, `llama3.2-vision:11b` |
| `lmstudio`, `mlx`, `vllm`, `custom` | none (local) | set `MCCA_LLM_MODEL` |

`MCCA_LLM_API_KEY`, `MCCA_LLM_MODEL` and `MCCA_LLM_BASE_URL` override the preset. A key is only ever sent to the provider it belongs to. The model must accept images. Templates: [env.example](env.example), [env.openrouter.example](env.openrouter.example), [env.ollama.example](env.ollama.example). Ready-made macOS samples: [env.macos-openrouter.example](env.macos-openrouter.example) (OpenRouter, `anthropic/claude-sonnet-5.6`, alternative `openai/gpt-6.2-sol`) and [env.macos-ollama.example](env.macos-ollama.example) (local Ollama, `qwen3.8:27b`, `qwen4:35b-a3b` on 64 GB Macs, `muse-glimmer-1.5:30b` as a 32 GB alternative, or `qwen2.5vl:7b` on 16 GB Macs).

## Commands

With the installer or the npm package the command is `mcca`; from a clone use `node --experimental-strip-types bin/mcca.ts` (or the `npm run` scripts).

| Command | Purpose |
|---|---|
| `mcca start [--port 3000] [--no-browser]` | Guided first run in the browser: provider, key, model test, permissions, a real test task (running `mcca` without a configuration points here) |
| `mcca setup [--provider P --key K --model M --base-url U --lang en\|de]` | Provider wizard (interactive without flags) |
| `mcca doctor [--online\|--no-model]` | Check desktop access, tools, configuration, audit log |
| `mcca run "<goal>" [--steps N] [--target <path>]` (or `mcca "<goal>"`) | Let the model operate the real desktop |
| `mcca guide "<goal>" [--steps N] [--timeout S]` | On-screen guidance: MCCA highlights each step, you perform it (no input from MCCA) |
| `mcca demo [--steps N]` | Real demo: the model opens a calculator and computes 6*7 |
| `mcca demo --simulate [word\|powerpoint]` | Scripted offline demo on the simulated desktop (no model, no real OS) |
| `mcca web [--port 3000]` | Web console, see below |
| `mcca observe record ["name"]` | Record your own mouse/keyboard demonstration (Linux X11, asks for consent) |
| `mcca observe list \| show <id> \| replay <id>` | Learned procedures; replay runs through the guardrails |
| `mcca listen [--no-wake-word]` | Voice commands (experimental) |
| `mcca mcp [install]` | MCP server on stdio, or register it with Claude Desktop |
| `mcca shell` | Interactive shell: `run`, `status`, `screenshot`, `vault`, `rag`, `memory`, `audit`, `observe` |
| `mcca config` | Show the active configuration (key masked) |
| `mcca audit` | Verify the persistent audit log |
| `mcca version`, `mcca help` | |

## On-screen guidance (`mcca guide`)

<p align="center"><img src="assets/screenshots/guide_overlay_xcalc.png" alt="MCCA guidance overlay: a magenta ring around the 9 button of xcalc with the label '1 Click the 9 button.'" width="300"></p>
<p align="center"><sub>Real capture of the Xvfb display during a live <code>mcca guide</code> run (OpenRouter, <code>qwen/qwen3.8-27b</code>), step 1 of 4.</sub></p>

```bash
mcca guide "Show me how to calculate 9 times 8 in the calculator"
mcca guide "Zeig mir, wie ich im Taschenrechner 7 mal 6 rechne" --timeout 120
```

MCCA looks at the screen, draws a ring around the next control and shows a short instruction next to it; you click and type yourself. MCCA never sends mouse or keyboard input in this mode: the guidance loop only gets a read-only controller, and tests check that no input call reaches it. When the screen changes outside the overlay, MCCA plans the next step from the new screen (also when you did something else); while you are idle it makes no model calls, and `--timeout` (default 300 s) ends guidance. In the terminal `n` + Enter shows the next step now, `r` repeats, `q` ends.

- The overlay is always on top, never takes focus and lets clicks through. It is hidden before every screenshot sent to the model and removed on completion, error, quit, Ctrl+C, the stop hotkey and the `STOP` file.
- Linux X11 needs python3 with tkinter (`sudo apt install python3-tk`); macOS uses `osascript`, Windows PowerShell. Wayland is not supported (clear error). `mcca doctor` reports the overlay check. Instruction text reaches the helper as JSON data, never through a command line or script.
- The same safety applies as in agent mode: goal gate, guardrails (blocked steps are not shown, risky ones need approval), screenshot redaction, cost limit, step limit, audit log, stop. Instructions are written in the language of the goal.
- Also available from the web console (**Guide me**), the MCP tool `mcca_guide_goal` and `agent.guide()` in TypeScript. Details: [docs/GUIDE.md](docs/GUIDE.md#2a-on-screen-guidance-mcca-guide).

## Web console

```bash
mcca web --port 3000
# MCCA Web Console (local only): http://127.0.0.1:3000/#token=...
```

Open the printed URL on the same machine. The console (dark navy, silver and gold theme, usable down to phone width) shows the live desktop, a task composer (**Run** or **Guide me**), the step timeline with small previews of the screenshots the model received, model calls, tokens and cost of the current task, in-browser approve/deny for risky actions (with a countdown; no answer = deny), task history, the audit log, learned procedures and system information, plus an emergency **Stop** button. Keyboard: `/` focus goal, `Ctrl+Enter` run, `Esc` stop, `A`/`D` approve/deny, `R` refresh screen, `1`–`4` tabs. Prometheus metrics derived from the audit log are at `/metrics`.

`mcca start` uses the same server with the first-run page at `/start` (setup API under `/api/setup/`); its test task goes through the normal guardrails and approval cards.

Security: the server binds 127.0.0.1 only, every API call needs the per-start token, the Host header must be a loopback name, requests from another origin (`Origin`, `Sec-Fetch-Site`) are rejected, and responses carry a strict Content-Security-Policy. Previews are the images the model was sent (after screenshot redaction, if enabled), scaled down, kept in memory only for the current task (at most 60) and served through the same token check (`GET /api/preview?step=N`, `Cache-Control: no-store`). Text from the model or the desktop is rendered with `textContent`, never as HTML.

## Token and cost tracking

Every model call's token counts come from the provider's own usage fields (OpenAI-compatible `usage`, Anthropic `usage`, OpenAI Responses `usage`). MCCA shows the totals in the CLI result (`Model usage: 3 model calls, 4,210 input + 380 output tokens, cost $0.0123`), in the web console and in the signed audit log (one `MODEL_USAGE` entry per call, totals in the task result).

Cost is never guessed:
- If the provider reports a cost, that value is used. MCCA asks OpenRouter for it (`usage: {include: true}`) and reads `usage.cost`.
- Otherwise MCCA uses your prices: `MCCA_PRICE_INPUT_PER_MTOK` and `MCCA_PRICE_OUTPUT_PER_MTOK` (USD per million tokens, set both or neither).
- Without either, tokens are shown with "cost unknown".

`MCCA_MAX_COST_USD=0.50` stops a task once its cost reaches the limit; the check runs after each model reply, before its actions execute. If a limit is set but the cost cannot be determined (no provider cost, no prices), the task fails with a clear message instead of running without a limit. Invalid values make the task fail with the reason; `mcca doctor` checks them and fails when a set limit could not be enforced.

## Safety: guardrails, approvals, emergency stop, audit log

- **Goal gate**: clearly destructive or exfiltrating goals are refused before any action.
- **Action guardrails**: each proposed action is classified; risky actions (e.g. typing into a terminal, deleting) need operator approval in the terminal, the web console or through your own handler. No answer within the timeout counts as deny. Ctrl+Alt+Delete and Ctrl+Alt+Backspace are always blocked. Typed commands that wipe a whole drive or home folder (e.g. `rm -rf /`, `rm -rf ~`, `Format-Volume`, a fork bomb) are blocked outright; recursive or forced deletions, `git push --force` / `reset --hard`, SQL `DROP`, download-and-run (`curl ... | sh`, `iwr ... | iex`) and shutdown commands need approval. These are pattern checks on the typed text, not a sandbox: an obfuscated command (alias, base64, a script written first and run later) can get past them, so keep approval on and watch tasks that use a terminal.
- **Starting programs**: the model can start an application by name (`launch` action, e.g. `xcalc`, `libreoffice`, `notepad`). Plain names only, no paths or shell syntax; shells, interpreters and system tools (`bash`, `cmd`, `powershell`, `python`, `sudo`, `rm`, `curl`, ...) are always blocked. Calculators, simple text editors and LibreOffice start without asking; anything else, and any launch with arguments, needs operator approval. Set your own list with `MCCA_LAUNCH_ALLOW=xcalc,firefox` or `MCCA_LAUNCH_ALLOW=none` to always ask; `mcca doctor` reports which entries are installed and fails on entries that can never start. All planners can launch programs: the JSON planner with its `launch` action, the Anthropic and OpenAI computer-use planners through an extra `launch_app` tool. The approval prompt (terminal and web console) shows the exact program and every argument.
- **Screenshot redaction** (opt-in): `MCCA_REDACT_SCREENSHOTS=1` masks sensitive text before a screenshot leaves the machine. Default types: private keys, JWTs, API keys, passwords, SSNs, card numbers, IBANs; `MCCA_REDACT_TYPES=all` adds e-mail addresses and phone numbers, or give a comma list. Needs Tesseract; if it is missing or OCR fails, the task stops and nothing is sent. Each masking is recorded in the audit log (`SCREENSHOT_REDACTED`). Only text that OCR can read is found, so this reduces exposure but does not guarantee it.
- **Emergency stop**: the global hotkey **Ctrl+Alt+Escape** works in every window while a task runs (change it with `MCCA_STOP_HOTKEY`, e.g. `Ctrl+Shift+F12`, or `off`); MCCA prints at task start whether it is active, and `mcca doctor` checks it. Linux X11 needs `xinput` and `xmodmap`; Windows uses PowerShell; macOS may ask for Input Monitoring permission. Also Ctrl+C (SIGINT/SIGTERM), `touch ~/.mcca/STOP` (checked before every action), the web console Stop button, or the MCP tool `mcca_stop`.
- **Audit log**: every task, action and decision is appended to `~/.mcca/audit/audit.jsonl`, hash-chained and signed with Ed25519. `mcca audit` verifies chain and signatures.
- **Vault**: secrets are encrypted with AES-256-GCM in `~/.mcca/vault.json`; the key comes from `MCCA_VAULT_KEY` or a random key in `~/.mcca/vault.key` (0600).

## Learning from demonstrations (`mcca observe`)

`mcca observe record "rename file"` asks for consent, then records your clicks and key presses on Linux X11 (via `xinput test-xi2` and `xmodmap`), together with the active window and a perceptual hash of the screen for each click. The result is stored as a learned procedure in `~/.mcca/learned`. `mcca observe list`, `show <id>` and `replay <id>` manage and replay it; replays pass through the same guardrails and approval flow as model actions.

## MCP server

`mcca mcp` speaks the Model Context Protocol over stdio; `mcca mcp install` registers it with Claude Desktop, with a stable command for the way MCCA was installed, so it survives upgrades (one-line installer: the launcher `~/.local/bin/mcca mcp`, on Windows `cmd /c %USERPROFILE%\.mcca\bin\mcca.cmd mcp`; global npm package: `node .../bin/mcca.js mcp`; Homebrew: `$(brew --prefix)/opt/node/bin/node $(brew --prefix)/opt/mcca/libexec/.../bin/mcca.js mcp`, never a versioned Cellar path; winget or portable zip: `mcca.exe mcp` in the package folder; `npx`: `npx -y @ms1963/mcca@0.10.1 mcp`; clone: `node --experimental-strip-types .../bin/mcca.ts mcp`). Tools: `mcca_execute_goal`, `mcca_guide_goal`, `mcca_inspect_screen`, `mcca_system_status`, `mcca_remember_knowledge`, `mcca_stop`. See [docs/MERCURY_INTEGRATION.md](docs/MERCURY_INTEGRATION.md).

## Data and configuration

Everything lives under `~/.mcca` (override with `MCCA_HOME`): `config.json`, `.env`, `audit/`, `memory/` (SQLite memory, world model and the document-search index `rag.sqlite`, override with `MCCA_RAG_DB`), `learned/`, `vault.json`, `vault.key`, the `STOP` file and the web console history. MCCA reads only `~/.mcca/.env`, never a `.env` in the current directory. All variables are listed in [env.example](env.example).

## Docker sandbox

The image provides an Xvfb desktop with Fluxbox, VNC and noVNC in which MCCA operates. **Not verified live yet.**

```bash
OPENROUTER_API_KEY=... docker compose up -d --build
# watch: http://localhost:6080/vnc.html  (ports are bound to the host's loopback; VNC has no password)
docker exec -it mcca-sandbox node --experimental-strip-types bin/mcca.ts run "Open xcalc and compute 9*8"
```

Data is kept in `./data` (`MCCA_HOME=/data/mcca`). The web console listens on 127.0.0.1 inside the container only, so it is not published.

## Development and tests

```bash
npm install
npm run typecheck && npm run lint
npm test                      # without DISPLAY the live X11 tests are skipped with a reason
DISPLAY=:99 npm test          # with an X server (Xvfb) they run against real tools
```

The suite has 340 tests, grouped by area under `tests/<area>/` (architecture, cli, guide, learning, live, mcp, os, perception, planner, runtime, safety, setup, voice, web) and run one file at a time. CI runs typecheck, lint and the suite on Ubuntu (Node 22.x and 22.13.0), macOS and Windows; the `linux-e2e` job on Xvfb with a real xcalc, the guidance overlay over xcalc (click-through checked), the stop hotkey, program launch, a headless sway session for Wayland and real Tesseract redaction; and `desktop-live` on Windows and macOS runners, including the real guidance overlay helper and `mcca doctor --no-model` (every check except the model must pass; CI has no API key); `package` on all three systems (build the npm package, install the tarball globally, smoke test: help, version, `doctor --no-model`, web page, MCP `initialize`, plus `npx`); `installer-unix` (Ubuntu, macOS) and `installer-windows` run the one-line installers against a locally built release with no Node on PATH, upgrade a fake old git install (config kept) and check that a bad checksum is refused; `homebrew` (macOS and Ubuntu runners) taps the repository's `Formula/`, installs the formula from the npm registry, upgrades it to the locally built package, and runs `brew test`, `brew style`, `brew audit --strict`, the smoke test and uninstall; `winget` (Windows runner) builds the portable zip, runs `winget validate` on generated 1.28.0 manifests, installs an old version from a local manifest, upgrades, runs the smoke test and uninstalls. The smoke test also runs `mcca mcp install` in a throw-away home and starts the configured command without a shell to check MCP `initialize`. `npm run build` writes the compiled package to `dist/npm`, `npm run pack:npm` packs it. The release workflow also builds the Windows portable zip (`mcca-vX-windows-x64-portable.zip`, private Node 22 with verified checksum plus a small `mcca.exe` launcher) and publishes the package to npm (trusted publishing). `scripts/update-formula.mjs <version>` rewrites `Formula/mcca.rb` after a release (checksum must match the release's SHA256SUMS.txt), `scripts/winget-manifests.mjs` writes the winget manifests, and the manual `homebrew-tap.yml` workflow checks the public tap commands on macOS and Ubuntu runners. The workflows use `actions/checkout@v7`, `actions/setup-node@v7`, `actions/upload-artifact@v7`, `actions/download-artifact@v8` and `softprops/action-gh-release@v3`, which run on GitHub's Node 24 action runtime. Simulation is only reachable through `--simulate` / `simulate: true`; `tests/architecture/simulation_boundary.test.ts` enforces this.

## Experimental modules

`src/experimental.ts` lists every library module that the mcca CLI, shell, web console and MCP server do **not** use: the terminal controller, web search retriever, skill bundles, demonstration recorder, backtracking manager, world-model storage, CDP browser bridge and hybrid router, session replayer, multi-seat desktops, focus guard, accessibility tree, the older VLM provider classes, the compliance attestor and the human-takeover manager. They are still exported from the package and have unit tests, but they are not live-tested and their APIs can change in any release. Compliance attestation is Ed25519-signed, not zero-knowledge. v0.7.0 removed 37 heuristic prototype modules that were listed here before (swarm mesh, WebRTC signaler, micro-plugin synthesizer, self-healing engine, privileged daemon, audio loopback, proactive learning and others; see [CHANGELOG.md](CHANGELOG.md)). `tests/architecture/experimental_boundary.test.ts` fails when the runtime starts importing one of them or when a new module is neither used by the runtime nor listed there.

## Known limitations

- Windows and macOS are not verified on a personal desktop (smoke test on CI runners only); the direct Anthropic/OpenAI computer-use APIs, real audio devices, the Docker image and DuckDuckGo search are not verified live (see [Project status](#project-status)).
- The one-line installers and the npm package are checked on GitHub-hosted runners (Ubuntu, macOS, Windows) and live on Linux only, not on a personal Mac or Windows PC. The Homebrew formula is checked on macOS and Ubuntu runners and on a Linux machine with Homebrew; the winget package only on a Windows runner from a local manifest. `winget install ms1963.MCCA` works only after Microsoft merges the submission. The Windows portable zip and `mcca.exe` are not code-signed, so SmartScreen or antivirus warnings may appear. Linux with musl (Alpine) is not supported by the installer's private Node download.
- Cost is only as accurate as the provider's usage data or your configured prices; a call without usage data makes the cost unknown.
- Wayland: only sway is live-tested. GNOME and KDE need `ydotool` (uinput, root-level access) and give no window list; `ydotool` absolute positioning is exact only with pointer acceleration off.
- The goal gate is word-based: a goal that mentions "Delete" (for example "press Ctrl+Alt+Delete") is classified as deleting something and needs approval before the model is called.
- If a model reply arrives complete but cannot be used (empty, no JSON, broken JSON, an invalid action field such as a non-numeric "x", or a guidance step without a target), MCCA asks the model **once more** in the same step with a short note naming the problem (since v0.8.4). The retry is shown as a step event and recorded in the signed audit log (`MODEL_REPLY_RETRY`); both calls count for tokens, cost and `MCCA_MAX_COST_USD`, which is checked after the step, so one step can cost up to two calls. Not retried: replies cut off at `MCCA_MAX_OUTPUT_TOKENS`, HTTP and network errors. If the retry fails too, the step fails with both reasons. The native computer-use planners (Anthropic, OpenAI) use structured tool calls and have no such retry.
- Each model reply may use up to `MCCA_MAX_OUTPUT_TOKENS` output tokens (default 4096, allowed 256-65536; JSON planner and guidance). A reply cut off at that limit fails the step with a message naming the variable. Until v0.8.2 the limit was a fixed 1200 (600 in guidance), which `meta/muse-glimmer-1.5` exceeded.
- On-screen guidance: Linux X11 only is live-tested; on macOS and Windows the overlay is only drawn and removed on CI runners; Wayland is not supported. HiDPI scaling and multiple monitors are covered by unit tests only. Step advance depends on a visible screen change, so a step that changes nothing visible needs `n` (next) or the web console's Next step.
- Model quality decides task success; always keep approvals on for risky work.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow. Report vulnerabilities privately through GitHub's private vulnerability reporting, as described in [SECURITY.md](SECURITY.md); please do not open public issues for them.

## License

MIT, see [LICENSE](LICENSE). © 2026 Michael Stal.
