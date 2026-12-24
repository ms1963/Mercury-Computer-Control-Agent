<p align="center">
  <img src="../assets/logo.png" alt="MCCA logo" width="220">
</p>

# Integrating MCCA with Mercury Agent (v0.7.1)

MCCA works standalone or as the desktop computer-use tool of [Mercury-Agent-featuring-Jev](https://github.com/ms1963/Mercury-Agent-featuring-Jev) and any other MCP client (for example Claude Desktop).

## Standalone

```bash
mcca run "<goal>"     # or: npm run cli / npm run web / npm run demo
```

## As an MCP server

`mcca mcp` (or `npm run mcp`) speaks the Model Context Protocol (JSON-RPC over stdio). The model provider comes from `~/.mcca/config.json` / `~/.mcca/.env` or from the `env` block below.

Register it in the client's `mcpServers` configuration:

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

For a local model use `"MCCA_LLM_PROVIDER": "ollama"` and optionally `"MCCA_LLM_MODEL": "qwen2.5vl:7b"`. `mcca mcp install` writes this entry into Claude Desktop's configuration for you.

## Tools

| Tool | Arguments | Purpose |
|---|---|---|
| `mcca_execute_goal` | `goal`, optional `maxIterations`, `parameters` | Run a goal on the real desktop through the guardrails; returns the task result |
| `mcca_inspect_screen` | none | Active window and screen size |
| `mcca_system_status` | none | Platform, planner, simulated flag, memory and audit status |
| `mcca_remember_knowledge` | `key` | Recall an entry from MCCA's persistent memory |
| `mcca_stop` | none | Emergency stop of the running task |

## Approvals over MCP

An MCP server has no interactive terminal. Actions that need approval are therefore **denied** unless the operator approves them by other means; destructive goals are blocked by the goal gate. Use `mcca web` when you want to approve actions interactively.

## What Mercury Agent receives

`mcca_execute_goal` returns `success`, `taskId`, `message`, `iterations`, `simulated`, `blocked` (true when the goal gate refused the goal) `auditSignature` (the Ed25519 signature of the last audit entry of the task) and, when the model was called, `usage` (model calls, input and output tokens from the provider's usage fields, and `costUsd` with `costKnown`; cost is unknown unless the provider reports it or `MCCA_PRICE_INPUT_PER_MTOK` / `MCCA_PRICE_OUTPUT_PER_MTOK` are set). `MCCA_MAX_COST_USD` limits the cost per task here too. Every step is also in `~/.mcca/audit/audit.jsonl` and can be verified with `mcca audit`.
