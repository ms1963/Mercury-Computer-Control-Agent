<p align="center">
  <img src="assets/logo.png" alt="MCCA logo" width="220">
</p>

# MCCA User & Developer Guide 📖

This guide details the workflows, interfaces, cognitive memory storage, and programming APIs for the Mercury Computer Control Agent (MCCA).

---

## Table of Contents
1. [Architecture & OODA Execution Loop](#1-architecture--ooda-execution-loop)
2. [Multi-Screen Observational Learning](#2-multi-screen-observational-learning)
3. [Fast Persistent Cognitive Memory](#3-fast-persistent-cognitive-memory)
4. [Interactive Shell (REPL) Reference](#4-interactive-shell-repl-reference)
5. [Web UI Dashboard](#5-web-ui-dashboard)
6. [Programmatic TypeScript API](#6-programmatic-typescript-api)
7. [Enterprise Safety, Vault & Audit](#7-enterprise-safety-vault--audit)

---

## 1. Architecture & OODA Execution Loop

MCCA executes desktop control tasks via an **Observe-Orient-Decide-Act (OODA)** loop:
1. **Observe:** Captures high-resolution screen frames across all monitors and extracts accessibility trees and UI element bounding boxes.
2. **Orient:** Runs perceptual hash (`pHash`) stabilization and identifies interactive components using multimodal VLMs or local edge detection fallbacks.
3. **Decide:** Queries the Reinforcement Learning topological state graph, procedural DocRAG, and persistent memory to construct the next atomic action.
4. **Act:** Safely dispatches keyboard, mouse, or window management primitives through native OS bridges, verifying each action in the SHA-256 audit ledger.

---

## 2. Multi-Screen Observational Learning

Observational learning allows human operators to demonstrate tasks across multiple monitors while MCCA watches, learns, and generates reusable **Golden SOPs**.

### Consent Protocol
* **Hard-Coded Gating:** Observation is disabled by default (`PENDING`).
* Before recording any frames or input events, MCCA requires explicit authorization (`approve`).
* Revoking consent immediately halts capture and purges active frame buffers.

### The Mini Dialog Window
The observation lifecycle is controlled by a dedicated Mini Dialog state machine:

| Control | Mode Transition | Behavior |
| :--- | :--- | :--- |
| **▶ Run** | `IDLE` / `STOPPED` $\rightarrow$ `OBSERVING` | Initializes multi-screen capture and logs normalized mouse/keyboard events. |
| **⏸ Pause** | `OBSERVING` $\leftrightarrow$ `PAUSED` | Temporarily suspends screen capture. Clicking pause again seamlessly resumes. |
| **⏹ Stop** | `OBSERVING` $\rightarrow$ `STOPPED` | Finalizes session and executes **Incremental Learning Synthesis**. |

### Incremental Learning Pipeline
Upon clicking **Stop**, MCCA synthesizes:
1. **Golden SOP:** Deduplicated, ordered procedural step definitions.
2. **RL Transition Graph:** Observed state transitions are rewarded with $+1.50$ imitation weight.
3. **Fast Persistent Memory:** Ingests the workflow for sub-millisecond future recall.

---

## 3. Fast Persistent Cognitive Memory

MCCA features an embedded, ACID-compliant **`FastPersistentMemoryStore`** backed by SQLite WAL mode.

### Core Operations

#### 1. Learn (Ingest Knowledge)
```typescript
await agent.learn({
  key: 'sop:sap_invoice_export',
  namespace: 'erp_workflows',
  content: 'To export invoices in SAP: Transaction VF03 -> Document Flow -> Print Preview -> PDF',
  importance: 0.9,     // 0.0 to 1.0
  decayRate: 0.02,      // Lambda for forgetting curve
  ttlMs: 86400000,      // Optional 24h expiration
  tags: ['sap', 'invoice', 'pdf'],
  data: { transactionCode: 'VF03' }
});
```

#### 2. Remember (Recall Knowledge)
* **By Key:** `await agent.remember('sop:sap_invoice_export')` (automatically increments `accessCount` and updates `lastAccessedAt`).
* **By Query:** Fuzzy token scoring + recency weight + importance ranking:
  ```typescript
  const results = await agent.getMemoryStore().rememberQuery('SAP invoice');
  ```

#### 3. Forget (Cognitive Decay & Expiration)
MCCA models memory retention using the **Ebbinghaus Cognitive Forgetting Curve**:
$$R = \text{Importance} \times \exp(-\lambda \times \Delta t) \times \left(1 + \ln(1 + \text{AccessCount})\right)$$
* Frequently accessed or high-importance memories endure.
* Low-importance or stale memories decay and are purged when $R < \text{threshold}$ (default `0.15`).
* Trigger forgetting:
  ```typescript
  const prunedCount = await agent.forgetDecayed(0.15);
  ```

#### 4. Delete (Purge)
* **Single Key:** `await agent.deleteMemory('sop:sap_invoice_export')`
* **Namespace Wipe:** `await agent.getMemoryStore().deleteNamespace('erp_workflows')`
* **Complete Reset:** `await agent.getMemoryStore().clear()`

---

## 4. Interactive Shell (REPL) Reference

Start the shell:
```bash
node --experimental-strip-types ./bin/mcca.ts shell
```

### Available Shell Commands
* `status` — View active window, display topology, RL engine stats, and memory size.
* `run <goal>` — Autonomously plan and execute a desktop workflow.
* `observe <status|approve|run|pause|stop>` — Control the observational learning mini dialog.
* `memory learn <key> <content>` — Store knowledge into persistent memory.
* `memory recall <query>` — Search or recall stored memories.
* `memory forget` — Run cognitive decay forgetting.
* `memory delete <key>` — Permanently delete a memory key.
* `memory count` — Show total active memories in store.
* `vault store <key> <secret>` — Securely store credentials in the AES-256-GCM vault.
* `audit` — Verify the SHA-256 Merkle chain integrity.

---

## 5. Web UI Dashboard

MCCA includes a self-contained Web Console at `web/index.html`:
* **Mini Dialog Widget:** One-click Run, Pause, and Stop buttons with live state badges.
* **Multi-Screen Visualizer:** Real-time monitor resolution and normalized coordinate bounds.
* **Live Feed:** Stream of detected actions, keyboard inputs, and synthesized SOP steps.
* **Telemetry Gauges:** RL Q-graph size, memory entries, and audit verification.

---

### OpenRouter Gateway Connection
To route vision queries through OpenRouter (e.g. Anthropic, Google Gemini 2.0 Flash, Qwen2-VL):
```bash
export MCCA_VLM_PROVIDER="openrouter"
export OPENROUTER_API_KEY="sk-or-v1-..."
export OPENROUTER_MODEL="anthropic/claude-3.5-sonnet" # or google/gemini-2.0-flash-exp:free
```

## 6. Programmatic TypeScript API

```typescript
import { MCCAAgent } from './src/agent/MCCAAgent.ts';

const agent = new MCCAAgent();
await agent.initialize();

// 1. Check system telemetry
const status = await agent.getSystemStatus();
console.log(`Connected Displays: ${status.connectedMonitorsCount}`);

// 2. Multi-screen observation with consent
agent.grantObservationApproval();
agent.dialogRun();    // Started observing

// Simulate actions...
agent.dialogPause();  // Paused
agent.dialogRun();    // Resumed
await agent.dialogStop(); // Stopped & synthesized learning

// 3. Autonomous Execution
const result = await agent.submitTask({
  taskId: 'task-101',
  goal: 'Create business letter in Word',
  maxIterations: 15,
  environment: 'desktop',
  parameters: { targetPath: '/docs/letter.docx' }
});

console.log(`Task completed: ${result.success}`);
```

---

## 7. Enterprise Safety, Vault & Audit

* **Credential Vault:** Never sends plaintext credentials to LLMs. Secrets are referenced via placeholders (e.g. `{{vault:corp_sso}}`) and injected directly into native OS input streams.
* **PII Redaction:** Strips sensitive regex patterns (API keys, JWTs, credit card numbers) from logs and terminal output.
* **Cryptographic Ledger:** Every action creates a block linked to the previous block's SHA-256 hash. Run `agent.getAuditLogger().verifyIntegrity()` to detect any tampering.
