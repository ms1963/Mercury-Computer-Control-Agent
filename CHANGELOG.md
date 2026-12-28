# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.9.1] - 2026-12-28

### Changed
- The npm package is now called **`@ms1963/mcca`**: npm refused the unscoped name `mcca` as too similar to existing packages (`mcp1`, `mocha`), so v0.9.0 was never published to npm. Install with `npm install -g @ms1963/mcca` or run `npx @ms1963/mcca start`; the command is still `mcca`. `mcca mcp install` after npx now writes `npx -y @ms1963/mcca@<version> mcp`. The release workflow publishes and checks `@ms1963/mcca`; `npm run pack:npm` still writes `dist/mcca-<version>.tgz`, and the release asset is still `mcca-vX-package.tgz`. The one-line installers are unchanged (they use the release asset, not npm).
- README, docs/INSTALL.md, docs/GUIDE.md and docs/MERCURY_INTEGRATION.md use the new package name.

## [0.9.0] - 2026-12-28

Easy installation: MCCA can now be installed with one command on a machine without Node.js, from npm, and set up in the browser.

### Added
- npm package `mcca` with compiled JavaScript (`npm install -g mcca`, `npx mcca`). `npm run build` compiles `src` and `bin` into `dist/npm` (`tsconfig.build.json`, `scripts/build-package.mjs`), `npm run pack:npm` packs it. The package contains only runtime files (no tests, no secrets) and still has no runtime dependencies; engines `>=22.13.0`. Running the TypeScript sources from a clone with `--experimental-strip-types` works as before.
- `mcca start [--port 3000] [--no-browser]`: guided first run in the browser on 127.0.0.1 (page `/start`): choose a provider (Ollama and LM Studio need no key), enter the key, test the model with a real request, check permissions (macOS Accessibility and Screen Recording with links to System Settings, missing Linux tools with the exact install command, a real screenshot) and run a real test task (the model opens a calculator and computes 6*7) with the normal guardrails and approval cards. The key is saved like `mcca setup` does (`~/.mcca/.env`, mode 0600) and is never returned to the page or logged. Running `mcca` without a configuration points to `mcca start`.
- `mcca mcp install` writes the right command for each install layout: the Node that runs MCCA plus `bin/mcca.js` (installer, global npm), `npx -y mcca@<version> mcp` when started through npx (whose cache can disappear), or `--experimental-strip-types bin/mcca.ts` from a clone (`src/runtime/InstallLayout.ts`).
- Release workflow: builds the npm package, attaches it as `mcca-vX-package.tgz` (included in `SHA256SUMS.txt`) and publishes it to npm with trusted publishing (OIDC, provenance). An already published version is skipped; a missing trusted-publisher setup shows a warning and does not break the GitHub release.
- CI jobs `package` (Ubuntu, macOS, Windows: build, global install of the tarball, smoke test with help, version, `doctor --no-model`, web page, MCP `initialize`, and npx), `installer-unix` (Ubuntu, macOS) and `installer-windows`: the installers run against a locally built release with no Node on PATH, upgrade a fake old git install (config and `.env` kept) and refuse a release with a wrong checksum.
- Tests for the npm package, the installers and `mcca start` (`tests/setup/`, `tests/web/start_page.test.ts`, `tests/cli/start_command.test.ts`); 317 tests in total.

### Changed
- `install.sh` and `install.ps1` need nothing preinstalled: without a suitable Node (22.13 or newer, 23.4 or newer on 23.x) they download the official Node.js build into `~/.mcca/node` and check it against nodejs.org's `SHASUMS256.txt`; the system Node is never changed. They install the checksum-verified release package into `~/.mcca/app` instead of cloning with git. Supported: Linux x64/arm64 (glibc), macOS x64/arm64, Windows x64/arm64; anything else (for example musl/Alpine) fails with a clear message.
- Upgrading an old git install in `~/.mcca/repo` keeps `config.json`, `.env`, the vault, memory and the audit log; a repository with local changes is backed up first, and a failed download leaves the previous version working.
- On Linux `install.sh` detects missing desktop tools and shows the exact package-manager command; it asks before running it with sudo (through `/dev/tty`; without a terminal it only prints the command). Both installers put `mcca` on PATH, show the next steps, offer to run `mcca start` and print how to uninstall.
- Web console: requests from another origin (`Origin`, `Sec-Fetch-Site`) are rejected, in addition to the token and Host checks.
- Messages that ask for a model provider (run, guide, doctor) now name `mcca start` next to `mcca setup`.
- docs/INSTALL.md starts with a short beginner section (one command, then `mcca start`); README, GUIDE and MERCURY_INTEGRATION describe the new installation paths.

### Not verified
- The installers and the npm package were run on GitHub-hosted Ubuntu, macOS and Windows runners and live on Linux, not on a personal Mac or Windows PC. `mcca start` was checked live on Linux (Xvfb, Chrome, OpenRouter) only.

## [0.8.5] - 2026-12-26

### Added
- `mcca doctor --no-model`: skips the model checks and lists "Model" as a warning ("not checked (--no-model)"), never as a pass. All other checks run as before and still fail the command. Combining it with `--online` is rejected with exit code 2. For machines without an API key, such as CI.

### Changed
- CI job `desktop-live` (macOS and Windows) runs `mcca doctor --no-model` without `continue-on-error`. Before, the step ran plain `mcca doctor`, always failed on the missing model provider (CI has no API key) and was ignored, which showed a red "Process completed with exit code 1" annotation on green runs and would also have hidden real desktop or screenshot failures. A failing doctor check now fails the job.
- GitHub Actions moved from the deprecated Node 20 action runtime to Node 24: `actions/checkout@v4` -> `@v7`, `actions/setup-node@v4` -> `@v7` (CI and release), `softprops/action-gh-release@v2` -> `@v3` (release). This removes the "Node.js 20 is deprecated" warning from every job. Inputs used by the workflows are unchanged in the new major versions; `setup-node` caching stays off because `package.json` has no `packageManager` field.
- Tests: 3 new (275 in total) in `tests/cli/doctor_no_model.test.ts`, running the real CLI.

## [0.8.4] - 2026-12-26

### Added
- One automatic retry after an unusable model reply (JSON planner and guidance mode). A reply that arrived complete but cannot be used (empty or whitespace only, no JSON object, malformed or unterminated JSON, an invalid action such as 'Action field "x" must be a number', status "continue" without actions, a guidance step without instruction or target box) is sent again once in the same step, with a short note appended to the user message: "Your previous reply could not be used: <reason> ... Reply again with ONE valid JSON object". If the second reply is usable the task continues; otherwise the step fails with "... (also after one automatic retry; the first reply failed with: ...)".
- Not retried: replies cut off at `MCCA_MAX_OUTPUT_TOKENS` (the same limit would cut them off again; the v0.8.3 message stays), HTTP and network errors, and the native Anthropic/OpenAI computer-use planners (structured tool calls).
- Each retry is visible: a step event ("the model reply could not be used (...); asked the model once more") in the CLI, web console and MCP progress, and a signed `MODEL_REPLY_RETRY` audit entry with the reason. Both calls are booked as `MODEL_USAGE`; `MCCA_MAX_COST_USD` is checked after the step, so one step can cost up to two calls.
- Code: `src/planner/ReplyRetry.ts` (`decideWithOneRetry`, `MalformedReplyError`), used by `VLMActionPlanner` and `GuidancePlanner`; optional `drainRetries()` on the planner interfaces, logged by `ExecutionLoop` and `GuidanceLoop`.
- Tests: 11 new (272 in total) in `tests/planner/reply_retry.test.ts`: retry with note for empty, no-JSON, invalid-field and Anthropic replies; second failure names both attempts and makes no third call; no retry for good replies, cut-off replies, HTTP errors and non-planner errors; guidance retry; and an `ExecutionLoop` run that checks the audit entry, the event, two `MODEL_USAGE` entries and the intact signature chain.

### Verified
- Live through OpenRouter on Linux/Xvfb with xcalc, goal "In the open xcalc, compute ... with the mouse", every result read back from xcalc:
  - `qwen/qwen3.8-27b` (default): 8 of 8. 47*23 = 1081 six times (3-7 steps, 4.8-9.8 s), 9*8 = 72 (5 steps), 123+456 = 579 (9 steps); $0.0011-0.0037 per run. One retry in one run (step 6, a reply without a JSON object); the retry's reply was usable and the task completed. The v0.8.3 failure was this kind of reply.
  - `qwen/qwen4-35b-a3b`: 4 of 4 (47*23 = 1081, 4-13 steps, 6.5-29.9 s, $0.0007-0.0023). Three retries in two runs (the model wrote its reasoning as plain text without JSON); each retry's reply was usable.
  - No retry fired in guidance mode during these checks; guidance retry is covered by tests only.

## [0.8.3] - 2026-12-26

### Added
- `MCCA_MAX_OUTPUT_TOKENS`: output tokens per model reply (`max_tokens`) for the JSON planner and guidance mode, default **4096**, allowed 256-65536. Before, the limit was fixed at 1200 (JSON planner) and 1500 (guidance, 600 before v0.8.1). The default was chosen so that `meta/muse-glimmer-1.5` (up to 1851 tokens for one step in the checks below) and `qwen/qwen4-35b-a3b` (up to 751) fit with room to spare; providers bill the tokens used, not the limit. The native Anthropic computer-use planner keeps its default (2048) unless the variable is set. Invalid values fail with the reason (no silent fallback); `mcca doctor` shows the value in the new check "Reply length".
- A reply that stops at the limit (`finish_reason: length` / `stop_reason: max_tokens`) now fails the step with "The model reply was cut off ... Raise MCCA_MAX_OUTPUT_TOKENS" (or "returned no text" when nothing was written), instead of "unterminated JSON object" or "empty reply".
- Tests: 10 new (261 in total) for parsing, the factory, the doctor check and both planners against injected or local HTTP endpoints.
- Env templates and docs describe the variable.

### Verified
- Live through OpenRouter on Linux/Xvfb with xcalc, default limit 4096, goal "In the open xcalc, compute ... with the mouse":
  - `openai/gpt-6.1-terra` (new): 9*8 in 2 steps, 5.3 s, $0.004666, 72 read back from xcalc; 47*23 in 3 steps, 7.0 s, $0.006957, 1081 read back; 47*23 in 3 steps, 7.5 s, $0.005285, 1081 reported by the model (xcalc was already gone when the script tried to read it back, so not confirmed independently). Guidance "Show me how to calculate 9 times 8" with a simulated user: 4 steps, 72, $0.0106.
  - `meta/muse-glimmer-1.5`: 3 of 3 (9*8 = 72, 47*23 = 1081 twice), $0.0018-0.0083, largest reply 1851 output tokens, which would have failed under the old 1200 limit.
  - `qwen/qwen4-35b-a3b`: 2 of 3 (9*8 = 72, 47*23 = 1081); one 47*23 run failed with 'Action field "x" must be a number' (malformed reply, not the limit; largest reply 751 tokens). $0.0002-0.0008 per run.
  - `qwen/qwen3.8-27b` (default model), one 47*23 run for comparison: **failed** after 6 steps, "Model reply contained no JSON object" (the reply had no text worth parsing; 65 output tokens, not the limit). Earlier releases had passed this task; this is a single run.
  - OpenRouter account usage for all runs: about $0.045.

## [0.8.2] - 2026-12-26

### Fixed
- Web console: the guidance controls ("Guidance running", **Next step**, **Repeat**, **End guidance**) were always visible, also when no guidance was running, because the `.row { display:flex }` rule overrode the `hidden` attribute. A global `[hidden] { display: none !important; }` rule fixes this for all hidden elements of the page. Found by clicking through the page in a real browser; one new test (251 in total).

### Verified
- Live in Chrome on this machine, web console on Linux/Xvfb with xcalc and `qwen/qwen3.8-27b` through OpenRouter, simulated user as for 0.8.0: goal typed into the page and **Guide me** clicked: 4 steps, the ring visible in the page's live desktop view, 72 in xcalc, 5 model calls, $0.002397; the controls were hidden before and after. A second run ended with **End guidance** after step 1 ("Guidance ended by the user.", $0.000384, no overlay left).
- Not possible here: multiple monitors. Xvfb offers only one RandR output, and its Xinerama mode reports both heads at 0,0, so the multi-monitor geometry stays covered by unit tests only.

## [0.8.1] - 2026-12-25

### Fixed
- Guidance: a reply budget of 600 output tokens was too small. In a live MCP run `qwen/qwen3.8-27b` spent all 600 tokens on internal reasoning, returned no text and the guidance ended with "Model returned an empty reply" before showing a step. Guidance replies may now use 1500 output tokens (`GUIDANCE_MAX_OUTPUT_TOKENS`), and when a reply is cut off at the limit without text the error says so (OpenAI-compatible `finish_reason: length`, Anthropic `stop_reason: max_tokens`). Two new tests (250 in total), one against a local HTTP endpoint that checks the sent budget and the message.

### Verified
- Live on Linux/Xvfb with xcalc and `qwen/qwen3.8-27b` through OpenRouter, with the same simulated user as for 0.8.0:
  - Web console: guidance started through `POST /api/task` with `"mode":"guide"` (the request the **Guide me** button sends; the served page contains the button): 4 steps, 72 in xcalc, 5 model calls, $0.002810. The browser click itself was not automated.
  - MCP: `mcca mcp` over stdio, `initialize`, `tools/list` (lists `mcca_guide_goal`), `tools/call mcca_guide_goal`: 4 steps, 72 in xcalc, 5 calls, $0.003743 (after the fix; the run before the fix failed as described above, $0.000935).
  - Stop hotkey: Ctrl+Alt+Escape pressed with xdotool while step 1 was shown: guidance aborted ("Emergency stop hotkey Ctrl+Alt+Escape pressed"), exit code 2, MCCA exited 1.6 s after the key press, no ring pixels and no helper process left, audit log `STOP_HOTKEY` (active) and `GUIDE_FAILED`.

## [0.8.0] - 2026-12-25

### Added
- **On-screen guidance** (`mcca guide "<goal>" [--steps N] [--timeout S]`): MCCA looks at the screen, draws a ring around the next control and shows one short instruction next to it; the user performs the step. MCCA sends no input in this mode: the guidance loop gets a `ReadOnlyOSController` whose mouse, keyboard, launch and focus methods throw, and tests check that no input call reaches the real controller.
- Step advance by local screen comparison (`ScreenChangeDetector`, every 0.7 s, the overlay area masked out): a real change triggers the next model call after the screen settles; no model calls while the user is idle; `--timeout` (default 300 s) ends guidance; `n` / `r` / `q` in the terminal for next, repeat and quit. If the user did something else, the next step is planned from the current screen.
- Overlay helpers (`src/guide/overlay`): Linux X11 with python3 + tkinter and an empty XShape input region (click-through, applied to the whole Tk window chain), macOS with JXA/AppKit (`ignoresMouseEvents`), Windows with PowerShell/WinForms (`WS_EX_TRANSPARENT`, `WS_EX_NOACTIVATE`). One fixed script per platform; instruction text is sent as JSON over stdin, so it cannot inject into Python, AppleScript, PowerShell or a shell. The overlay is hidden before every screenshot sent to the model and is removed on completion, error, quit, Ctrl+C, the stop hotkey and the `STOP` file; the helper also exits when MCCA's process goes away.
- Clear errors instead of fallbacks: Wayland is not supported; a missing tkinter names the package to install. `mcca doctor` has a new "Guide overlay" check.
- Coordinates use the same scaling as agent clicks (HiDPI) and keep the label on the monitor that contains the target.
- Safety as in agent mode: goal gate, guardrails (blocked steps are not shown, risky ones need approval), screenshot redaction, cost limit, step limit, audit entries (`GUIDE_STARTED`, `GUIDE_STEP_SHOWN`, `GUIDE_STEP_BLOCKED`, `GUIDE_COMPLETED`, `GUIDE_FAILED`, `MODEL_USAGE`), stop. Secrets in instruction text are redacted; instructions are written in the language of the goal.
- Entry points: web console button **Guide me** with Next step / Repeat / End guidance (`POST /api/task` with `"mode":"guide"`, `POST /api/guide/command`), MCP tool `mcca_guide_goal`, `agent.guide()` / `agent.guideCommand()` in TypeScript.
- Tests: 45 new tests (248 in total), including a non-paid live test on a real X server (`tests/live/guidance_overlay_live.test.ts`): ring drawn around an xcalc button, clicks pass through to xcalc, helper gone after closing. CI runs it in `linux-e2e` (with `python3-tk`) and runs the real overlay helper on the macOS and Windows runners in `desktop-live`.
- Screenshot of a live run: `assets/screenshots/guide_overlay_xcalc.png`, used in README and GUIDE.

### Verified
- Live on Linux/Xvfb with xcalc and `qwen/qwen3.8-27b` through OpenRouter; a separate process played the user (found the ring in real screen captures and clicked its centre with xdotool): "Show me how to calculate 9 times 8 in the calculator" showed 4 steps and ended with 72 in xcalc (5 model calls, 6,539 input + 853 output tokens, $0.002229); the German goal "Zeig mir, wie ich im Taschenrechner 7 mal 6 rechne" got German instructions and ended with 42 (5 calls, $0.002527); with the simulated user crashed, MCCA made 1 model call ($0.000408) and stopped at the 60 s timeout. No overlay window or process remained after any run. Total change in the OpenRouter key usage for the three runs: $0.0055.
- Not verified at release time: click-through and HiDPI of the overlay on a real Mac or PC (only drawn and removed on CI runners), multiple monitors (unit tests), the stop hotkey during guidance, web console and MCP guidance with a real model. The last three were checked live for v0.8.1.

## [0.7.2] - 2026-12-25

### Fixed
- Typed text lost its line breaks on Linux X11. `xdotool type` dropped `\n` on Xvfb ("a\nb" arrived as "ab"), so a multi-line note became one line and the model had to retype it line by line. A new shared helper (`splitTypedText` in `src/os/native/KeyMap.ts`) splits typed text into plain segments and Return/Tab keys, and the X11, Wayland (wtype and ydotool) and macOS controllers now send line breaks (`\n`, `\r\n`, `\r`) and tabs as real key presses (macOS key codes 36 and 48). Windows already converted them to `{ENTER}`/`{TAB}`. Unit tests check the exact commands for X11, wtype and macOS; X11 was checked live in gedit (three lines with CRLF, LF and a tab arrived intact). The Wayland and macOS change was not run on a real Wayland desktop or Mac; CI runs the sway and macOS smoke tests.

### Verified
- Writing notes with `qwen/qwen3.8-27b` through OpenRouter on Linux/Xvfb with gedit: a three-line note (3 steps, $0.0014; 5 steps before the fix), writing and saving a note through the save dialog (10 steps, $0.0049; a stray extra Enter left one trailing empty line), adding a line to a saved note and saving (4 steps, $0.0021). All contents read back from gedit or the saved file.

### Added
- `env.macos-openrouter.example`: complete macOS sample for OpenRouter with `anthropic/claude-sonnet-5.6` (alternative `openai/gpt-6.2-sol`), cost limit, macOS launch allow-list (`Calculator,TextEdit,Preview,Notes`), screenshot redaction and setup steps (permissions, `mcca doctor --online`).
- `env.macos-ollama.example`: complete macOS sample for local Ollama with `qwen3.8:27b` (32 GB+), `qwen4:35b-a3b` (64 GB+), `muse-glimmer-1.5:30b` (32 GB alternative) or `qwen2.5vl:7b` (16 GB), zero prices so the cost shows $0, and the same safety settings.
- Checked: both files load correctly; the OpenRouter sample drove xcalc to 9*8 = 72 on Linux/Xvfb ($0.0116); `openai/gpt-6.2-sol` ($0.0106) and `qwen/qwen3.8-27b` ($0.0017) passed the same check through OpenRouter; `qwen/qwen4-35b-a3b` computed 9*8 and 47*23 correctly (about $0.0003 per run) but in 1 of 3 runs did not report completion before the step limit, while `qwen/qwen3.8-27b` finished 47*23 in 3 steps; `meta/muse-glimmer-1.5` solved 9*8 and 47*23 (about $0.002-0.007 per run) but one 47*23 run failed when a reply hit the planner's 1200-token output limit (documented in Known limitations). Not run on a real Mac; the local Ollama build was not run.
- Release archives include both samples.

## [0.7.1] - 2026-12-24

Documentation patch release; no runtime code changes compared with 0.7.0.

> **Live verification after the tag** (repository docs only, no release file changed): with OpenRouter `anthropic/claude-sonnet-5.6` on Xvfb, the model started xcalc itself with the `launch` action and computed 6*7 = 42 (read back from xcalc); with `MCCA_LAUNCH_ALLOW=none` the web console approval card for `launch gedit` worked both ways (approved: gedit contained exactly the typed text; denied: gedit not started, task ended with the reason); Ctrl+Alt+Escape stopped a running task 27 ms after the key press; screenshot redaction blacked out a made-up API key so the model never saw it; the model's `ctrl+alt+delete` was blocked. 8 live runs, $0.095 reported by OpenRouter, `mcca audit` passed (76 entries at the hotkey check).

### Changed
- The release archives now contain the corrected documentation and the real README captures. The v0.7.0 archives still said that no model API key was available and showed captures from a scripted local endpoint; that was corrected in the repository after the v0.7.0 tag (see the correction note under 0.7.0).
- Live verification facts, now in the packaged docs: OpenRouter with `anthropic/claude-sonnet-5.6`; `mcca run` on xcalc computed 9*8 = 72 (read back from xcalc; 3 model calls, $0.016908 reported by OpenRouter); a web console task showed step previews, tokens and cost ($0.0170); `MCCA_MAX_COST_USD=0.0001` stopped a task after the first model reply, before any action.
- Version references and the `git clone --branch` lines point to v0.7.1.

### Fixed
- Tests: the live Wayland test (headless sway, two `foot` windows) now waits until sway reports the target window as focused before typing and allows more time for the read-back. On a CI run of this release the first keystrokes were lost once (`'' !== 'Grüße B/1'`); the test count stays at 200.

## [0.7.0] - 2026-12-24

> **Correction (made after the tag, docs and captures only):** the release originally stated that no model API key was available and that the README captures came from a scripted local endpoint. That was wrong. v0.7.0 was then checked live through OpenRouter with `anthropic/claude-sonnet-5.6`: `mcca run` on xcalc (9*8, 72 read back from xcalc; 3 model calls, 6,589 input + 373 output tokens, $0.016908 reported by OpenRouter), a task from the web console (step previews shown; 3 calls, 6,593 + 378 tokens, $0.0170) and `MCCA_MAX_COST_USD=0.0001` (stopped after the first reply, before any action; $0.005286). Tokens and the OpenRouter `usage.cost` appeared in the CLI result, the web console and signed `MODEL_USAGE` audit entries, and `mcca audit` passed. The README captures were replaced with captures of these runs. No code changed.

### Removed (BREAKING)
- **37 heuristic prototype modules** that the runtime never used, together with their 37 tests. Imports of these names from `src/index.ts` or `src/experimental.ts` no longer work:
  - `src/agent/`: `HierarchicalContextManager`, `plugins/DynamicMicroPluginSynthesizer`, `recovery/SelfHealingExecutionEngine`, `swarm/MCCASwarmMesh`, `swarm/WebRTCSwarmSignaler`, `triage/JevReflexTriagePipeline`
  - `src/learning/`: `mining/EnterpriseSOPMiner`, `proactive/ActiveExplorationPlanner`, `proactive/ProactiveAppCartographer`, `proactive/ProactivePlaybookVerifier`, `proactive/ProactiveWorkflowSynthesizer`
  - `src/os/`: `barriers/DeterministicEventBarrier`, `clipboard/SyntheticClipboardBridge`, `clipboard/SystemClipboard` (unused duplicate of the runtime clipboard), `hud/VisualHUDOverlay`, `motion/ContinuousMotionController`, `native/INativeOSBinding`, `native/NativeOSBridge`, `throttle/AdaptiveRateLimiter`, `virtual/MultiSeatWebBridge`
  - `src/perception/`: `UIElementAnalyzer`, `accessibility/InProcessAccessibilitySpy`, `audio/AcousticPerceptionMonitor`, `audio/LoopbackWhisperBridge`, `audio/NativeAudioLoopbackBridge`, `differential/DiffOnlyGroundingCropper`, `differential/DifferentialCaptureEngine`, `foveated/FoveatedScreenCropper`, `localization/MultilingualActionNormalizer`, `ocr/EdgeDetectionSegmenter`, `remote/RemoteStreamInterceptor`, `streaming/DuplexVisualStreamingEngine`, `verification/VisualVerificationAuditor`, `viewport/AutonomousViewportScroller`
  - other: `src/planner/SpeculativeActionPipeline`, `src/safety/privilege/PrivilegedSystemDaemon`, `src/safety/telemetry/AgentTelemetryCollector`
- `MCCA_LOOPBACK_COMMAND` (used only by the removed audio loopback bridge) is gone from the env templates.

### Added
- **Per-task token and cost tracking** from the providers' real usage fields (OpenAI-compatible, Anthropic and OpenAI Responses). Totals appear in the CLI result (`Model usage: ...`), in the web console, in the MCP `mcca_execute_goal` result and in the signed audit log (`MODEL_USAGE` per call, totals in the task result). Cost is taken from the provider when it reports one (OpenRouter `usage.cost`, requested with `usage: {include: true}`) or computed from `MCCA_PRICE_INPUT_PER_MTOK` / `MCCA_PRICE_OUTPUT_PER_MTOK`; otherwise it is shown as unknown, never guessed.
- **`MCCA_MAX_COST_USD`** stops a task when its cost reaches the limit (checked after each model reply, before its actions run). A limit whose cost cannot be determined fails the task with a clear message. Invalid values fail the task; `mcca doctor` has a new Cost check.
- **Web console**: dark navy/silver/gold theme matching the logo, a strip of step previews (the images the model received, after redaction; in memory for the current task only, at most 60; served by the token-protected `GET /api/preview?step=N` with `no-store`), token/cost totals for the current task and in the history, a narrow-screen layout.
- README: real captures of the web console and of an xcalc run on Xvfb.
- `SECURITY.md` (reports through GitHub private vulnerability reporting, now enabled for the repository), `CONTRIBUTING.md`, issue templates and a pull request template.
- Tests: 12 for usage extraction, price validation, the cost limit, the stop and the doctor check.

### Changed
- Tests are grouped by area under `tests/<area>/` (architecture, cli, learning, live, mcp, os, perception, planner, runtime, safety, voice, web); `npm test` runs `tests/**/*.test.ts` one file at a time. Tests: 200 (225 before, minus 37 removed, plus 12 new).
- `GUIDE.md`, `INSTALL.md` and `MERCURY_INTEGRATION.md` moved to `docs/`. Release archives now also contain `docs/`, `SECURITY.md` and `CONTRIBUTING.md`.
- README: the project status lists are collapsible, with the limitations summarised above them.

## [0.6.0] - 2026-12-24

Covers the open items of the v0.5.3 review.

### Added
- **Linux Wayland controller** (`WaylandController`): on sway it uses sway IPC for the pointer and windows, `wtype` for the keyboard and `grim` for screenshots. On other compositors it uses `ydotool` 1.x (needs `ydotoold` and `/dev/uinput`) with `grim`, `gnome-screenshot` or `spectacle`. It is chosen automatically in a Wayland session; `MCCA_LINUX_BACKEND=auto|x11|wayland` forces a backend and `MCCA_WAYLAND_KEYBOARD=wtype` selects the keyboard on Hyprland, river and labwc. A live test runs a headless sway with two `foot` terminals, types into them (including umlauts), focuses a window by id and reads the text back. The `ydotool` path is tested with recorded commands only.
- **Screenshot redaction** (`MCCA_REDACT_SCREENSHOTS=1`, `MCCA_REDACT_TYPES`): Tesseract reads every screenshot, and private keys, JWTs, API keys, passwords, SSNs, card numbers and IBANs (email and phone on request) are blacked out before the image reaches the model. Each redaction is written to the audit log (`SCREENSHOT_REDACTED`). If Tesseract is missing or redaction fails, the task stops; screenshots are never sent unredacted. A live test uses real Tesseract on a fixture image.
- **`launch_app` tool for the Anthropic and OpenAI computer-use planners** (custom tool and function tool respectively). It goes through the same launch policy and operator approval as the JSON planner's `launch` action.
- **`mcca doctor`** checks the launch allow-list (fails on `MCCA_LAUNCH_ALLOW` entries that are always blocked or not plain names; lists which entries are installed) and the redaction setup (Tesseract present when redaction is on).
- **Web console approval card** shows the action type and, for launches, the program and arguments.
- **`src/experimental.ts`**: library modules the runtime (CLI, shell, web console, MCP server) does not use are now exported from here and documented in the README. A test checks that none of them leaks into the runtime and that no source file is orphaned.
- CI: job `desktop-live` runs a live smoke test on `windows-latest` and `macos-latest` (real screenshot, start Notepad / TextEdit, type, read back through the clipboard; must pass, not skip). Job `linux-e2e` adds the live Wayland test on headless sway and the live Tesseract redaction test.
- Repository description and topics are set on GitHub.
- Tests: 225 (224 run on Linux; the desktop smoke test runs only in `desktop-live`).

### Changed
- `src/index.ts` exports the runtime modules plus `WaylandController` and `ScreenshotRedactor`. It re-exports `src/experimental.ts`, so existing imports keep working.

## [0.5.3] - 2026-12-24

### Added
- **The model can start applications** with the JSON planner's new `launch` action (`{"type":"launch","app":"xcalc"}`), executed by every controller through `launchApplication` (no shell). Plain program names only; shells, interpreters and system tools are always blocked; calculators, simple text editors and LibreOffice start without asking (`MCCA_LAUNCH_ALLOW` replaces the list, `none` always asks); other programs and launches with arguments need operator approval. A failed start is reported as an action error. This removes the known limitation that the model could not start programs on a bare X server.
- The planner is told the operating system, so it picks fitting program names.
- Tests: launch parsing and policy, approval flow, and a live X11 test that starts a real xcalc through a `launch_app` action. 199 tests.

### Fixed
- **Safety: Ctrl+Alt+Delete was not blocked when the planner sent the key in lower case** (`ctrl+alt+delete`, `ctrl+alt+del`), which is what the JSON planner produces. Key names are now compared case-insensitively; Ctrl+Alt+Backspace (kills the X server) is blocked too.

### Changed
- Launchers (`install.sh`, `install.ps1`, npm scripts, Docker, Claude Desktop MCP entry) pass `--disable-warning=ExperimentalWarning`, so Node's experimental-feature notice no longer clutters every command.

## [0.5.2] - 2026-12-24

Fixes found in a post-release audit.

### Fixed
- **Minimum Node.js version was wrong.** MCCA needs `node:sqlite`, which is only available without a flag from Node.js 22.13 (23.4 on the 23 line). On 22.6–22.12 the SQLite memory fell back to RAM and document search could not open its store (8 test files failed on 22.6.0). The minimum is now 22.13 in `package.json`, both installers, `mcca doctor` and the documents.
- Installers no longer ignore a failed update (`install.sh` used `git pull ... || true`; `install.ps1` ignored the exit code of `git pull` and `git clone`). A failed update now prints a warning; a failed clone stops the Windows installer.

### Changed
- CI runs the suite additionally on the oldest supported Node.js (22.13.0) and no longer cancels the other operating systems when one job fails.

## [0.5.1] - 2026-12-24

Closes the two remaining items of the v0.1.2 review: a global emergency-stop hotkey and persisted document-search embeddings.

### Added
- Global emergency-stop hotkey **Ctrl+Alt+Escape** (`MCCA_STOP_HOTKEY`, `off` disables), active in every window while a task runs: Linux X11 via `xinput test` per keyboard plus `xmodmap` (auto-repeat ignored, exact modifiers), Windows via PowerShell `GetAsyncKeyState`, macOS via JXA `CGEventSourceKeyState`. Armed and disarmed with the kill switch; the task start message and the audit log (`STOP_HOTKEY`) say whether it is active or why not; `mcca doctor` checks it.
- `DocVectorStore`: document-search chunks and embedding vectors persisted in SQLite (`$MCCA_HOME/memory/rag.sqlite`, `MCCA_RAG_DB`) with content hash, model id and dimension; unchanged chunks are not re-embedded, a model change triggers re-embedding, re-ingesting a document prunes removed sections.
- Tests: hotkey parsing, X11 key tracking, Windows/macOS script contracts, vector store and retriever persistence, and a live X11 test that presses Ctrl+Alt+Escape with xdotool and checks that the real kill switch trips (CI `linux-e2e`, must pass, not skip). 193 tests.

### Changed
- `mcca shell` `rag` uses the SQLite store and shows the store path, embedding errors and whether results are EMBEDDING or LEXICAL.
- Cosine similarity returns 0 for vectors of different length instead of a wrong score.
- `mcca run` explains the stop hotkey in its emergency-stop message.

### Fixed
- Flaky triage latency test on busy CI runners: it now warms up and asserts the best of five measurements (still < 2 ms).
- Lint errors in the new hotkey module.

## [0.5.0] - 2026-12-24

Implements the roadmap of the v0.1.2 review: real OS control, perception and planning everywhere outside tests and explicit `--simulate`, a signed audit trail, and a new web console.

### Added
- Real OS controllers wired into the CLI, shell, agent and MCP server (Linux X11 via xdotool/ImageMagick, macOS, Windows); controller-backed FocusGuard, visual-settle barrier and HUD screenshot annotation.
- Model planners for OpenRouter, OpenAI, Anthropic (computer use), Google, Grok, Abacus and local OpenAI-compatible servers (Ollama, LM Studio, MLX, vLLM, custom); real `analyzeWindow` for the VLM providers.
- Ed25519-signed, hash-chained, persistent audit log (`~/.mcca/audit/audit.jsonl`) and `mcca audit` to verify it; Ed25519 compliance attestations.
- Persistent, encrypted CredentialVault (`~/.mcca/vault.json`, 0600 files).
- Real Chrome DevTools Protocol bridge and accessibility inspection over CDP.
- Real perception helpers: Tesseract OCR, PNG edge segmentation and block diff, pixel template matching, system clipboard, display detection, PNG PII redaction.
- Voice: microphone recorder, VAD, Whisper-compatible transcription, loopback audio capture, native or OpenAI-compatible TTS.
- Semantic document search via OpenAI-compatible embeddings (labelled TF-IDF ranking when no embeddings endpoint is configured); web search via SearXNG, Brave Search or DuckDuckGo HTML.
- Real Xvfb multi-seat manager on Linux; real X11 observation recording (`mcca observe record/list/show/replay`).
- `mcca doctor [--online]` checks tools, display, screenshot and provider.
- Web console (`mcca web`): responsive operator console with live desktop screenshot, step timeline, in-browser approve/deny with countdown (timeout = deny), persisted task history, audit and learned-skills tabs, system panel, emergency stop and keyboard shortcuts; token, Host check, CSP and security headers; audit-derived `/metrics`.
- MCP tool `mcca_stop`; `mcca_inspect_screen` returns a real screenshot.
- Tests: contract, safety, web console, observer, MCP protocol, vault, simulation boundary, architecture, and a live X11 end-to-end test (real LinuxController drives xcalc, 9*8 = 72 read back from the display). 181 tests.
- CI: TypeScript type check, Biome lint, and a `linux-e2e` job that runs the live X11 test on Xvfb (it must pass, not skip).

### Changed
- Simulation only through `--simulate` (CLI) or `simulate: true` (API); simulated frames are marked. `mcca web` has no simulation mode.
- CLI split into command modules; ConfigLoader isolates vendor keys (a key for one provider is never sent to another).
- Swarm links use HTTP (`HttpSwarmSignaler`) instead of the claimed WebRTC.
- SpeculativeActionPipeline uses a real verification barrier and time budget.
- SQLite stores default to `$MCCA_HOME/memory`, wait on locked databases, and warn loudly when falling back to memory.
- Installers require Node.js >= 22.6.
- All documents rewritten for v0.5.0 and checked against the code.

### Fixed
- Kill switch is checked inside the execution loop and interrupts hung model requests.
- Vault reports undecryptable secrets instead of returning null.
- Web console status no longer exposes any part of the API key.
- `cmd.exe` metacharacter guard in `TerminalController.runArgs`.
- Windows CI (tests used a hard-coded `/tmp`); CI failure "no such table: memories".
- PerceptionWorker no longer invents an element for unparsable input; VisualGrounder reports confidence 0 instead of a made-up 0.98/0.9.
- Vault key creation is race-free: concurrent MCCA processes (seen as `EEXIST` on Windows CI) now all read the same complete key.
- `MultiSeatDesktopManager.launchAppOnSeat` throws when the program cannot be started instead of returning -1.

### Removed
- Simulated zero-knowledge proofs and the `circuits` claims (replaced by Ed25519 attestations).
- `MCCA_MOCK_*` switches, mock providers outside tests, placeholder screenshots, built-in element positions.
- Fixed-step SOPSynthesizer/TaskPlanner, static search double, `demo_mcca.ts`, `multiseat_visualizer.html`.
- Speedup and latency figures without measurements.

## [0.1.2] - 2026-12-21

### Added
- One-line installers `install.sh` (macOS/Linux) and `install.ps1` (Windows) that install MCCA to `~/.mcca/repo` and create a global `mcca` command.
- Interactive setup wizard (`mcca setup`, non-interactive via `--provider/--key/--lang`), `mcca config`, `mcca mcp install` (Claude Desktop registration), `mcca listen`, `mcca version`, and the `mcca "<goal>"` shortcut.
- GitHub Actions: CI (Linux/macOS/Windows, Node 22) and tag-triggered release packaging workflow.
- Tests for setup and onboarding (134 tests in total).
- README: installer and setup wizard documented.

### Fixed
- `mcca mcp` called a non-existent `handleMessage`; it now uses `MCPServer.handleJsonRpc`.
- `mcca listen` passed the wrong constructor arguments to `ConversationalVoiceBridge` and crashed; commands are now routed to the agent.
- `mcca "<goal>"` no longer lower-cases the goal.
- `mcca version` reads the version from `package.json` instead of a hard-coded `v1.2.0`.
- Security: the setup wizard wrote `.env` (including the API key) into the current working directory — possibly a git checkout — and the test suite overwrote the repository `.env`. It now writes `~/.mcca/.env` next to `config.json`, both with mode 0600.

## [0.1.1] - 2026-12-21

### Added
- Step-by-step installation guide in `README.md` (Node.js setup per OS, clone from GitHub, dependencies and tests, provider configuration via `.env`, running, Docker, updating, uninstalling) and a Quick Install block near the top.

### Fixed
- Docker image `CMD` pointed to the non-existent `src/cli/index.ts`; the container now starts the web console (`bin/mcca.ts web --port 3000`).
- Documentation: minimum Node.js version corrected to 22.6, test counts updated to 129, real repository URL in `INSTALL.md`.

## [0.1.0] - 2026-12-21

First public release of the Mercury Computer Control Agent (MCCA).

### Added
- Autonomous computer-control agent core (perception, planning, OS control, safety guardrails, learning engines).
- Observational learning, interactive video demonstration recorder and duplex voice interface.
- Multi-seat virtual desktop execution and web visualizer.
- Universal LLM / VLM connectivity (OpenRouter, Ollama and other providers).
- zk-SNARK compliance circuits and audit prover.
- MCP server, CLI (`bin/mcca.ts`) and web control console.
- English and German i18n.
- Docker / docker-compose deployment.
- Project logo, favicon and social preview image.
- MIT License.

[Unreleased]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.9.1...HEAD
[0.9.1]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.8.5...v0.9.0
[0.8.5]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.8.4...v0.8.5
[0.8.4]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.8.3...v0.8.4
[0.8.3]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.7.2...v0.8.0
[0.7.2]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.5.3...v0.6.0
[0.5.3]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.5.2...v0.5.3
[0.5.2]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/ms1963/Mercury-Computer-Control-Agent/compare/v0.1.2...v0.5.0
[0.1.2]: https://github.com/ms1963/Mercury-Computer-Control-Agent/releases/tag/v0.1.2
[0.1.1]: https://github.com/ms1963/Mercury-Computer-Control-Agent/releases/tag/v0.1.1
[0.1.0]: https://github.com/ms1963/Mercury-Computer-Control-Agent/releases/tag/v0.1.0
