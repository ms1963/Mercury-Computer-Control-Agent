<p align="center">
  <img src="../assets/logo.png" alt="MCCA logo" width="220">
</p>

# Integrating MCCA with Mercury Agent (v0.10.0)

MCCA works standalone or as the desktop computer-use tool of [Mercury-Agent-featuring-Jev](https://github.com/ms1963/Mercury-Agent-featuring-Jev) and any other MCP client (for example Claude Desktop).

## Standalone

```bash
mcca start            # first run: provider, key, model test, permissions, test task
mcca run "<goal>"     # from a clone: npm run cli / npm run web / npm run demo
```

Install MCCA with the one-line installer, `npm install -g @ms1963/mcca`, Homebrew (`brew install ms1963/mcca/mcca` after `brew tap ms1963/mcca https://github.com/ms1963/Mercury-Computer-Control-Agent`) or the Windows portable zip, see [INSTALL.md](INSTALL.md).

## As an MCP server

`mcca mcp` (or `npm run mcp`) speaks the Model Context Protocol (JSON-RPC over stdio). The model provider comes from `~/.mcca/config.json` / `~/.mcca/.env` or from the `env` block below.

The easiest way is `mcca mcp install`: it writes the entry into Claude Desktop's configuration with a stable command for the way MCCA was installed, so the entry keeps working after upgrades:

| Installed with | `command` and `args` written |
|---|---|
| one-line installer | the launcher: `~/.local/bin/mcca` with `mcp` (Windows: `cmd /c %USERPROFILE%\.mcca\bin\mcca.cmd mcp`) |
| `npm install -g @ms1963/mcca` | the absolute path of the Node that runs MCCA, then `<install dir>/bin/mcca.js mcp` |
| Homebrew | `$(brew --prefix)/opt/node/bin/node` and `$(brew --prefix)/opt/mcca/libexec/lib/node_modules/@ms1963/mcca/bin/mcca.js mcp`; the `opt` links survive `brew upgrade`, a versioned `Cellar` path is never written |
| winget or the Windows portable zip | `<package folder>\mcca.exe` with `mcp` |
| `npx @ms1963/mcca mcp install` | `npx -y @ms1963/mcca@0.10.0 mcp` (on Windows `cmd /c npx -y @ms1963/mcca@0.10.0 mcp`), because npx's cache folder can disappear; MCCA prints a note about this |
| a git clone | `node --experimental-strip-types <clone>/bin/mcca.ts mcp` |

To register it by hand in any client's `mcpServers` configuration (npm package, needs Node 22.13 or newer on PATH):

```json
{
  "mcpServers": {
    "mcca_desktop": {
      "command": "npx",
      "args": ["-y", "@ms1963/mcca@0.10.0", "mcp"],
      "env": {
        "MCCA_LLM_PROVIDER": "openrouter",
        "OPENROUTER_API_KEY": "sk-or-..."
      }
    }
  }
}
```

From a clone:

```json
{
  "mcpServers": {
    "mcca_desktop": {
      "command": "node",
      "args": ["--experimental-strip-types", "/absolute/path/to/Mercury-Computer-Control-Agent/bin/mcca.ts", "mcp"],
      "env": {
        "MCCA_LLM_PROVIDER": "openrouter",
        "OPENROUTER_API_KEY": "sk-or-..."
      }
    }
  }
}
```

For a local model use `"MCCA_LLM_PROVIDER": "ollama"` and optionally `"MCCA_LLM_MODEL": "qwen2.5vl:7b"`. Without the `env` block MCCA uses the provider saved by `mcca start` or `mcca setup`.

## Tools

| Tool | Arguments | Purpose |
|---|---|---|
| `mcca_execute_goal` | `goal`, optional `maxIterations`, `parameters` | Run a goal on the real desktop through the guardrails; returns the task result |
| `mcca_guide_goal` | `goal`, optional `maxSteps` (1-100, default 25), `stepTimeoutSeconds` (5-3600, default 300) | On-screen guidance for the human at the machine: MCCA highlights the next control with an overlay and a short instruction, waits until the user has done it and shows the next step. MCCA sends no input in this mode |
| `mcca_inspect_screen` | none | Active window and screen size |
| `mcca_system_status` | none | Platform, planner, simulated flag, memory and audit status |
| `mcca_remember_knowledge` | `key` | Recall an entry from MCCA's persistent memory |
| `mcca_stop` | none | Emergency stop of the running task or guidance session (removes the overlay) |

## Approvals over MCP

An MCP server has no interactive terminal. Actions that need approval are therefore **denied** unless the operator approves them by other means; destructive goals are blocked by the goal gate. Use `mcca web` when you want to approve actions interactively.

## What Mercury Agent receives

`mcca_execute_goal` returns `success`, `taskId`, `message`, `iterations`, `simulated`, `blocked` (true when the goal gate refused the goal) `auditSignature` (the Ed25519 signature of the last audit entry of the task) and, when the model was called, `usage` (model calls, input and output tokens from the provider's usage fields, and `costUsd` with `costKnown`; cost is unknown unless the provider reports it or `MCCA_PRICE_INPUT_PER_MTOK` / `MCCA_PRICE_OUTPUT_PER_MTOK` are set). `MCCA_MAX_COST_USD` limits the cost per task here too. Every step is also in `~/.mcca/audit/audit.jsonl` and can be verified with `mcca audit`.

`mcca_guide_goal` returns `success`, `taskId`, `message`, `steps` (guidance steps shown), `blocked`, `aborted` (stopped), `userQuit`, `timedOut` (nothing changed on screen within `stepTimeoutSeconds`), `auditSignature` and `usage`. The call returns when the goal is reached or guidance ends, so it can take minutes; the user follows the overlay on the machine where MCCA runs. Over MCP there is no step control for next/repeat (the screen change advances the steps) and goals or steps that need approval are denied, as above. Checked live over stdio with `qwen/qwen3.8-27b` (v0.8.1): 4 steps, result 72 in xcalc, $0.0037. The overlay needs python3-tk on X11 and does not work on Wayland; see [GUIDE.md section 2a](GUIDE.md#2a-on-screen-guidance-mcca-guide).
