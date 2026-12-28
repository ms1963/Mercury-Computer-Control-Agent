<p align="center">
  <img src="../assets/logo.png" alt="MCCA logo" width="220">
</p>

# MCCA User & Developer Guide (v0.10.0)

## Contents
0. [First run (`mcca start`)](#0-first-run-mcca-start)
1. [Execution loop](#1-execution-loop)
2. [Running tasks](#2-running-tasks)
2a. [On-screen guidance (`mcca guide`)](#2a-on-screen-guidance-mcca-guide)
3. [Web console](#3-web-console)
4. [Interactive shell](#4-interactive-shell)
5. [Observation and learned procedures](#5-observation-and-learned-procedures)
6. [Persistent memory](#6-persistent-memory)
7. [Safety, vault and audit](#7-safety-vault-and-audit)
8. [Programmatic TypeScript API](#8-programmatic-typescript-api)
9. [Simulation (tests and offline demo only)](#9-simulation-tests-and-offline-demo-only)

## 0. First run (`mcca start`)

After installing (see [INSTALL.md](INSTALL.md)), `mcca start` opens a page in your browser at `http://127.0.0.1:3000/start#token=...` (another free port if 3000 is taken; `--port N` chooses one, `--no-browser` only prints the address). Running `mcca` without any configuration points you here. The page has five steps:

1. **Provider**: OpenRouter, OpenAI, Anthropic, Google, Grok, Abacus, or a local model (Ollama or LM Studio, no key needed; other providers can be set with `mcca setup`).
2. **Key**: pasted into the page and saved like `mcca setup` does, in `~/.mcca/.env` with mode 0600. The key is never sent back to the page, never logged and never written to the audit log.
3. **Test the model**: one short real request; on failure the page says what to check (key, model name, network, Ollama running).
4. **Permissions**: macOS Accessibility and Screen Recording (with buttons that open the right System Settings page), missing Linux tools (with the exact install command), and a real screenshot.
5. **Test task**: the model opens a calculator and computes 6*7 on your real desktop, with the normal guardrails; actions that need approval show an approval card on the page.

The page is served by the web console's server (section 3) with the same protection: loopback only, per-start token, Host check, and requests from other origins are refused. Afterwards use `mcca run`, `mcca guide` or `mcca web`.

`mcca doctor --no-model` shows how MCCA was installed (one-line installer, npm, Homebrew, winget, Windows portable zip, npx or clone) in its **Installation** line together with the matching update command, for example `brew upgrade mcca` or `winget upgrade ms1963.MCCA`. `mcca mcp install` writes a command for that same installation that survives upgrades (see [MERCURY_INTEGRATION.md](MERCURY_INTEGRATION.md)). Your settings in `~/.mcca` are never removed by an upgrade or uninstall.

## 1. Execution loop

For each step MCCA (`src/orchestrator/ExecutionLoop.ts`):
1. checks the emergency stop,
2. captures the real screen and the active window,
3. asks the planner (the configured vision model) for the next actions or a final answer,
4. passes every action through the guardrails (approval for risky actions),
5. executes it with the OS controller and writes a signed audit entry,
6. waits until the screen stops changing (at most 1.5 s), then repeats until the model reports done or failed, or the step limit (`--steps`, default 25) is reached.

The goal itself is screened first by `GoalSafetyGate`: catastrophic goals (mass deletion, formatting a drive, ransomware-like actions) are blocked, risky ones need approval.

## 2. Running tasks

```bash
mcca run "Open the calculator and compute 9*8" --steps 15
mcca "Open a terminal and show the current date"     # shortcut
mcca run "Write a short letter" --target ~/Documents/letter.txt
```

`MCCA_AGENT_MODE` selects the planner: `auto` (native computer-use API for Anthropic/OpenAI when available, otherwise JSON), `computer-use` or `json`. The planner can click, drag, scroll, type, press keys, wait and start programs by name (JSON planner: `launch` action; Anthropic/OpenAI computer-use planners: the extra `launch_app` tool, offered next to the vendor computer tool). Program starts go through the launch guardrails described in section 7.

At the end of a task MCCA prints the model usage, e.g. `Model usage: 3 model calls, 6,589 input + 373 output tokens, cost $0.0169` (from a live xcalc run through OpenRouter). Tokens come from the provider's usage fields. The cost is the one the provider reports (OpenRouter `usage.cost`), or is computed from `MCCA_PRICE_INPUT_PER_MTOK` / `MCCA_PRICE_OUTPUT_PER_MTOK` (USD per million tokens); otherwise it says `cost unknown`. See the cost limit in section 7.

Before the first task, `mcca doctor` checks the desktop, a real screenshot, the tools and the configuration; `--online` also sends one short request to the model, and `--no-model` skips the model checks (listed as a warning, never as a pass) for machines without an API key such as CI. Any failing check makes the command exit with 1; `--online` and `--no-model` together exit with 2.

## 2a. On-screen guidance (`mcca guide`)

<p align="center"><img src="../assets/screenshots/guide_overlay_xcalc.png" alt="MCCA guidance overlay: a magenta ring around the 9 button of xcalc with the label '1 Click the 9 button.'" width="330"></p>
<p align="center"><sub>Real capture of the Xvfb display during a live <code>mcca guide</code> run (OpenRouter, <code>qwen/qwen3.8-27b</code>): step 1 of 4. The ring is drawn outside the button, so the button stays clickable.</sub></p>

Since v0.8.0. In guidance mode MCCA does not operate the computer. It looks at the screen, draws a highlight around the next control and shows one short instruction next to it; **you** click and type. When the screen changes, MCCA looks again and shows the next step, until the goal is reached.

```bash
mcca guide "Show me how to calculate 9 times 8 in the calculator"
mcca guide "Zeig mir, wie ich im Taschenrechner 7 mal 6 rechne" --steps 15 --timeout 120
```

- **No input from MCCA**: the guidance loop only gets a read-only view of the controller (`ReadOnlyOSController`); mouse, keyboard, program starts and window focus throw. Tests check that not a single input call reaches the controller.
- **Step advance**: after showing a step MCCA compares screenshots locally (every 0.7 s, the overlay's own area masked out); a real change outside the overlay counts as "step done" and triggers the next model call once the screen has settled. While you are idle no model is called. In the terminal: `n` + Enter = next step now, `r` = show the step again, `q` = end. `--timeout S` (default 300) ends guidance when nothing changes for S seconds. If you did something else, the model plans from the current screen (the prompt tells it which steps were shown and what happened).
- **The overlay never reaches the model**: it is hidden before each screenshot that is sent to the model, and change detection ignores its area.
- **Overlay windows**: always on top, never focused, click-through; the ring lies outside the control. Linux X11: python3 + tkinter, click-through through an empty XShape input region (libXext). macOS: `osascript` (JXA + AppKit, `ignoresMouseEvents`). Windows: PowerShell + WinForms (`WS_EX_TRANSPARENT`, `WS_EX_NOACTIVATE`). The helper is one fixed script; instruction text travels as JSON data over stdin, never into a command line or script, so it cannot inject into Python, AppleScript/JXA, PowerShell or a shell. It is closed on completion, error, quit, Ctrl+C, the stop hotkey and the `STOP` file, and it ends by itself when MCCA's process goes away.
- **Missing prerequisites fail loudly**: no Wayland support (Wayland does not let normal clients place click-through windows at absolute positions; use an X11 session); on X11 without tkinter the message names the package (`sudo apt install python3-tk`, `dnf install python3-tkinter`, `pacman -S tk`). `mcca doctor` reports it as "Guide overlay". There is no silent fallback to guidance without an overlay.
- **Coordinates**: the model's box is mapped with the same scaling as agent clicks (HiDPI included), and the label is kept on the monitor that contains the target (`DisplayManager`).
- **Safety**: the same goal gate (approval for risky goals), action guardrails (a step the agent mode would block is not shown; one that needs approval asks first), screenshot redaction, `MCCA_MAX_COST_USD`, step limit, audit log (`GUIDE_STARTED`, `GUIDE_STEP_SHOWN`, `GUIDE_STEP_BLOCKED`, `MODEL_USAGE`, `MODEL_REPLY_RETRY`, `GUIDE_COMPLETED`/`GUIDE_FAILED`) and stop. Secrets in instruction text are redacted before display, and the model is told never to ask for or show them.
- **Language**: the model is asked to write instructions in the language of the goal.
- **Reply budget**: each guidance reply may use up to `MCCA_MAX_OUTPUT_TOKENS` output tokens (default 4096, see [section 7](#7-safety-vault-and-audit)). A reply cut off at the limit fails the step with a message that says so.
- **Other entry points**: web console button **Guide me** (with Next step / Repeat / End guidance), `POST /api/task` with `"mode":"guide"` and `POST /api/guide/command` (`{"cmd":"next"|"repeat"|"quit"}`), MCP tool `mcca_guide_goal`, and `agent.guide(goal, {maxSteps, stepTimeoutMs, onEvent})` / `agent.guideCommand('next')` in TypeScript.

## 3. Web console

`mcca web [--port 3000]` prints `http://127.0.0.1:<port>/#token=...`. Open it on the same machine.

- **New task**: goal, step limit, example goals; `Ctrl+Enter` runs. **Guide me** starts on-screen guidance for the goal instead (section 2a); Next step / Repeat / End guidance appear while it runs.
- **Live desktop**: real screenshots (`/api/screenshot`), click to enlarge; the simulated desktop is never shown as real.
- **Current task and step timeline**: every screen, action, approval, token count and result, plus a strip of small previews of the screenshots the model received (after redaction, when it is on); click a preview to enlarge it. Redacted previews carry a REDACTED badge. Previews are kept in memory for the current task only (at most 60, 240 px wide).
- **Usage**: model calls, input and output tokens and cost of the current task ("unknown" when neither the provider nor configured prices give one). History entries keep the totals.
- **Approvals**: risky actions show an approve/deny card with a countdown; no answer = deny. `A` / `D` answer from the keyboard. For a program start the card lists the program and every argument separately (`GET /api/approval` returns them as `launch: {app, args}`).
- **Tabs**: History (reuse a goal, kept in `~/.mcca/web/history.json`), Audit (verified log), Learned (procedures), System (version, desktop, model).
- **Stop** (`Esc`) triggers the kill switch.

API (all under `/api`, header `X-MCCA-Token` required): `GET status`, `POST task`, `GET task`, `POST stop`, `GET/POST approval`, `POST guide/command`, `GET screenshot`, `GET preview?step=N` (PNG preview of a step, `no-store`), `GET history`, `GET audit`, `GET learned`; `GET /metrics` serves Prometheus text derived from the audit log.

## 4. Interactive shell

`mcca shell` (or `npm start`):

| Command | Purpose |
|---|---|
| `run <goal>` | Execute a goal (Ctrl+C stops it) |
| `status` | Active window, planner, learning statistics |
| `screenshot` | Capture the active window, show size and hash |
| `vault store <key> <secret>` / `vault list` / `vault delete <key>` | Encrypted secrets |
| `rag ingest <id> <text>` / `rag query <text>` | Document search; chunks and embeddings are stored in `~/.mcca/memory/rag.sqlite` (`MCCA_RAG_DB`), unchanged chunks are not re-embedded; results are labelled EMBEDDING or LEXICAL |
| `memory learn <key> <content>` / `recall` / `forget` / `delete` / `count` | Persistent memory |
| `observe` / `record` | Observation recording |
| `audit` | Verify the audit log |
| `clear`, `help`, `exit` | |

## 5. Observation and learned procedures

```bash
mcca observe record "export report"   # consent prompt; p = pause, s/Enter = stop and learn, q = discard
mcca observe list
mcca observe show <id>
mcca observe replay <id>              # every step passes the guardrails and approvals
```

Linux X11 only (`xinput test-xi2 --root` and `xmodmap -pke`). Input typed into the terminal running MCCA is ignored. Procedures are stored in `~/.mcca/learned`.

## 6. Persistent memory

`FastPersistentMemoryStore` keeps entries in SQLite at `~/.mcca/memory/mcca_memory.sqlite` (`node:sqlite`, busy timeout for concurrent use). If SQLite cannot be opened, MCCA prints a warning and keeps memories in memory only.

```ts
await agent.learn({ key: 'vpn-steps', namespace: 'user_knowledge', content: 'Open the VPN client, choose Office', importance: 0.8 });
const entry = await agent.remember('vpn-steps');
const removed = await agent.forgetDecayed(0.15);   // drops entries whose retention fell below 0.15
await agent.deleteMemory('vpn-steps');
```

## 7. Safety, vault and audit

- **Emergency stop**: global hotkey Ctrl+Alt+Escape in every window (`MCCA_STOP_HOTKEY`, `off` disables; X11 via `xinput`/`xmodmap`, Windows via PowerShell, macOS via JXA; Windows/macOS not verified live), Ctrl+C / SIGINT / SIGTERM, `touch ~/.mcca/STOP` (checked before every action), web Stop button, MCP `mcca_stop`.
- **Approvals**: terminal prompt in `mcca run`, browser card in `mcca web`, or your own `approvalHandler`.
- **Typing text**: the `type` action types plain text; line breaks and tabs in it are sent as real Return and Tab key presses on every platform (X11, Wayland, macOS, Windows), so a model can type a multi-line note in one action. Since v0.7.2; before, `xdotool` on X11 could drop the line breaks.
- **Starting programs**: the planner's `launch` action (`{"type":"launch","app":"xcalc"}`) starts a program by plain name through the controller (`spawn` without a shell on Linux, `open -a` on macOS, `Start-Process` on Windows). The computer-use planners call the same action through their `launch_app` tool (`{"app": "xcalc", "args": []}`, at most 8 arguments); blocked or failed starts are reported back to the model as tool errors. Shells, interpreters and system tools are blocked; allow-listed programs (default: calculators, simple editors, LibreOffice; `MCCA_LAUNCH_ALLOW`) start without asking; others and any launch with arguments need approval. `mcca doctor` checks the list.
- **Reply length**: `MCCA_MAX_OUTPUT_TOKENS` (default 4096, allowed 256-65536) is the `max_tokens` of each model reply in the JSON planner and in guidance. The default leaves room for talkative and reasoning models (`meta/muse-glimmer-1.5` needed up to 1851 tokens for one step, `qwen/qwen4-35b-a3b` up to 751); providers bill the tokens used, not the limit. The native computer-use planners keep their own default (Anthropic 2048) unless the variable is set. If a reply stops at the limit, the step fails with "The model reply was cut off ... Raise MCCA_MAX_OUTPUT_TOKENS" instead of a JSON parse error. Invalid values fail with the reason; `mcca doctor` shows the value (check "Reply length").
- **Unusable replies**: a complete reply that cannot be used (empty, no or broken JSON, invalid action fields, a guidance step without a target) is retried **once** in the same step; the retry request carries a short note naming the problem. Both calls are booked for tokens and cost (`MCCA_MAX_COST_USD` is checked after the step, so one step can cost two calls). Each retry emits a step event and a signed `MODEL_REPLY_RETRY` audit entry with the reason. Replies cut off at `MCCA_MAX_OUTPUT_TOKENS` and HTTP/network errors are not retried; if the retry fails as well, the step fails with both reasons. Applies to the JSON planner and guidance (since v0.8.4), not to the native computer-use planners.
- **Cost limit**: `MCCA_MAX_COST_USD` stops a task once its model cost reaches the limit; it is checked after each model reply, before the reply's actions run. If the cost cannot be determined (the provider reports none and no prices are configured), the task fails at the start with a clear message instead of ignoring the limit. Invalid values (not a plain positive number, only one of the two prices) fail the task with the reason; `mcca doctor` checks them.
- **Audit**: `~/.mcca/audit/audit.jsonl`, SHA-256 hash chain, Ed25519 signatures; `mcca audit` verifies it. Each model call adds a `MODEL_USAGE` entry (tokens, cost and its source); each automatic retry after an unusable reply adds a `MODEL_REPLY_RETRY` entry with the reason.
- **Vault**: AES-256-GCM, `~/.mcca/vault.json`; key from `MCCA_VAULT_KEY` or `~/.mcca/vault.key` (random, 0600).
- **PII**: `PIIScanner` detects and redacts private keys, JWTs, API keys, passwords, SSNs, card numbers, IBANs, e-mail addresses and phone numbers in text; `PIIRedactor` blanks regions in PNG screenshots. `MCCA_REDACT_SCREENSHOTS=1` combines them with Tesseract (`ScreenshotRedactor`): every screenshot is OCR-read and the words that form a match are blacked out before the image is scaled and sent to the model. Default types: private keys, JWTs, API keys, passwords, SSNs, card numbers (also when OCR splits the digit groups), IBANs; `MCCA_REDACT_TYPES=all` or a comma list (e.g. `CREDIT_CARD,IBAN,EMAIL`) changes them. Missing Tesseract or an OCR error stops the task before anything is sent; each masking is audited as `SCREENSHOT_REDACTED`. Text OCR cannot read (tiny, low contrast, images of text) is not masked.
- **Wayland**: `WaylandController` uses sway IPC (`swaymsg seat - cursor ...`, window list and focus by con id), `wtype` and `grim`; without sway it falls back to `ydotool` (needs `ydotoold`) and `grim`/`gnome-screenshot`/`spectacle`. `MCCA_LINUX_BACKEND=x11|wayland|auto` overrides the automatic choice.

## 8. Programmatic TypeScript API

```ts
import { MCCAAgent } from './src/index.ts';

const agent = new MCCAAgent({
  persistAudit: true,
  approvalHandler: async (req) => {
    console.log('Approve?', req);
    return false;          // deny by default
  },
});
await agent.initialize();  // real desktop; throws with a clear message if it is not reachable
const result = await agent.submitTask({
  taskId: 'example-1',
  goal: 'Open the calculator and compute 9*8',
  maxIterations: 15,
  environment: 'desktop',
});
console.log(result.success, result.message, result.iterations);

// On-screen guidance: the user performs the steps, MCCA only highlights them.
const guided = await agent.guide('Show me how to calculate 9 times 8 in the calculator', {
  maxSteps: 15,
  stepTimeoutMs: 120000,
  onEvent: (e) => e.eventType === 'GUIDANCE_STEP' && console.log(e.description),
});
console.log(guided.success, guided.guidanceSteps, guided.usage);
```

Run with `node --experimental-strip-types your-script.ts`. Other entry points: `createAgentRuntime()` (`src/runtime/AgentRuntime.ts`, option `screenshotRedactor`), `createOSController()` (`src/os/OSControllerFactory.ts`), `MCPServer` (`src/mcp/MCPServer.ts`). Modules exported through `src/experimental.ts` are not used by the runtime and may change in any release.

## 9. Simulation (tests and offline demo only)

The simulated desktop (`VirtualOSController`) and the scripted demo planner are only used with `mcca demo --simulate` or `simulate: true`. Results are marked `simulated: true`, the web console refuses to show simulated screens as real, and `tests/architecture/simulation_boundary.test.ts` checks that no other path reaches them.
