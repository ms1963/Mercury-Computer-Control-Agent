<p align="center">
  <img src="assets/logo.png" alt="MCCA logo" width="220">
</p>

# Integrating MCCA with Mercury Agent (featuring Jev)

MCCA is built to operate either **100% standalone** or as the **embodied desktop computer-use subsystem** for [Mercury-Agent-featuring-Jev](https://github.com/ms1963/Mercury-Agent-featuring-Jev).

---

## Modality 1: Standalone Usage

When used alone, MCCA runs without any dependency on Mercury Agent.

```bash
# 1. Interactive CLI Shell
npm run cli

# 2. Interactive Virtual Demo Mode
npm run demo

# 3. Web HUD Dashboard
npm run web
```

---

## Modality 2: Integration into Mercury Agent featuring Jev

Mercury Agent uses the **Model Context Protocol (MCP July 2026 Specification)** to communicate with external tools and agents. MCCA natively speaks this protocol via `npm run mcp`.

### Step 1: Register MCCA in Mercury Agent Configuration

In your `Mercury-Agent-featuring-Jev` repository, open `mercury.config.json` (or `config.yaml` / Claude Desktop config) and add MCCA under `mcpServers`:

```json
{
  "mcpServers": {
    "mcca_desktop": {
      "command": "node",
      "args": [
        "--experimental-strip-types",
        "/absolute/path/to/mcca-core/src/mcp/index.ts"
      ],
      "env": {
        "MCCA_VLM_PROVIDER": "ollama",
        "OLLAMA_VLM_MODEL": "qwen2.5vl:7b",
        "MCCA_SAFETY_TIER": "standard"
      }
    }
  }
}
```

*(If using OpenRouter instead of Ollama, configure `MCCA_VLM_PROVIDER="openrouter"` and provide `OPENROUTER_API_KEY`.)*

---

### Step 2: How Jev Triages & Routes to MCCA

Mercury Agent's **Jev System-1 Calibrated Decision Engine** automatically recognizes GUI and desktop application intents:

1. **System-1 Fast Reflex (<0.15ms):**  
   When a user asks:
   > *"Write a formal business letter in Microsoft Word to Global Industrial Energy"*
   
   Jev evaluates the intent confidence ($\ge 0.85$), classifies the task as a desktop GUI operation, and dispatches directly to MCCA's `mcca_execute_goal` tool without hallucinating backend API endpoints.

2. **System-2 Risk Arbitration & Gating:**  
   If the goal involves overwriting files or accessing high-risk directories, Jev pauses execution and presents a structured confirmation prompt before MCCA triggers the OS mouse/keyboard actions.

3. **Knowledge Consolidation (Reflection Loop):**  
   Upon completion, MCCA returns its Merkle audit signature and learned topological transitions. Jev incorporates this into Mercury's persistent knowledge store for instant recall in future chat turns.

---

## Exposed MCP Tools

| Tool Name | Description |
| :--- | :--- |
| `mcca_execute_goal` | Autonomous multimodal desktop automation with visual grounding and self-healing. |
| `mcca_inspect_screen` | Retrieves active window, monitor dimensions, and visible controls. |
| `mcca_system_status` | Healthcheck, connected monitors, reinforcement learning metrics, Merkle audit status. |
| `mcca_remember_knowledge` | Recalls learned desktop navigation paths and application topologies. |

