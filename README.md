<p align="center">
  <img src="assets/logo.png" alt="MCCA logo" width="220">
</p>

# Mercury Computer Control Agent (MCCA) 💠

> **Sovereign, Enterprise Autonomous Computer Control Agent featuring Multi-Screen Observational Learning, Interactive Video Demonstration, Duplex Voice Interface, Multi-Seat Stealth Execution, Universal LLM Connectivity, and zk-SNARK Verifiable Compliance.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/ms1963/Mercury-Computer-Control-Agent?style=social)](https://github.com/ms1963/Mercury-Computer-Control-Agent/stargazers)
[![Last commit](https://img.shields.io/github/last-commit/ms1963/Mercury-Computer-Control-Agent)](https://github.com/ms1963/Mercury-Computer-Control-Agent/commits/main)
[![Repo size](https://img.shields.io/github/repo-size/ms1963/Mercury-Computer-Control-Agent)](https://github.com/ms1963/Mercury-Computer-Control-Agent)
[![Docker](https://img.shields.io/badge/Docker-ready-2496ED.svg?logo=docker&logoColor=white)](Dockerfile)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D22.6-brightgreen.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x_Strip_Types-3178c6.svg)](https://www.typescriptlang.org/)
[![Tests Passing](https://img.shields.io/badge/Tests-134%2F134_Passing-success.svg)](tests/)
[![i18n Supported](https://img.shields.io/badge/i18n-English_%7C_Deutsch-orange.svg)](src/i18n/)

---

### ⚡ Quick Install
```bash
git clone --branch v0.1.2 https://github.com/ms1963/Mercury-Computer-Control-Agent.git
cd Mercury-Computer-Control-Agent
npm install && npm test
npm start            # interactive MCCA shell
```
Requires Node.js 22.6+. Full step-by-step instructions are in [Prerequisites & Installation](#-prerequisites--installation).

---

## 📑 Table of Contents
1. [What is MCCA?](#-what-is-mcca)
2. [Why MCCA? (MCCA vs. Cloud-Tethered Agents)](#-why-mcca-mcca-vs-cloud-tethered-agents)
3. [System Architecture](#-system-architecture)
4. [Internationalization (i18n) — English & German](#-internationalization-i18n--english--german)
5. [Universal LLM & VLM Connectivity](#-universal-llm--vlm-connectivity)
6. [Prerequisites & Installation](#-prerequisites--installation)
7. [Operating Modes & How to Use](#-operating-modes--how-to-use)
   - [Mode 1: Autonomous Goal Execution](#mode-1-autonomous-goal-execution)
   - [Mode 2: Interactive Video Demonstration & LfD](#mode-2-interactive-video-demonstration--lfd)
   - [Mode 3: Conversational Duplex Voice Interface](#mode-3-conversational-duplex-voice-interface)
   - [Mode 4: Multi-Seat Stealth Virtual Desktop & Web Canvas](#mode-4-multi-seat-stealth-virtual-desktop--web-canvas)
   - [Mode 5: Model Context Protocol (MCP) Server](#mode-5-model-context-protocol-mcp-server)
   - [Mode 6: Interactive Enterprise Shell & CLI](#mode-6-interactive-enterprise-shell--cli)
   - [Mode 7: Distributed Swarm Mesh](#mode-7-distributed-swarm-mesh)
   - [Mode 8: zk-SNARK Cryptographic Compliance Prover](#mode-8-zk-snark-cryptographic-compliance-prover)
8. [Enterprise Best Practices](#-enterprise-best-practices)
9. [Configuration & Environment Settings Reference](#-configuration--environment-settings-reference)
10. [Frequently Asked Questions (FAQs)](#-frequently-asked-questions-faqs)
11. [Verification & Test Suite](#-verification--test-suite)
12. [License & Acknowledgments](#-license--acknowledgments)

---

## 🌐 What is MCCA?

The **Mercury Computer Control Agent (MCCA)** is an open-source, sovereign, cross-platform autonomous computer-use agent. It enables AI systems to perceive, reason about, learn, and operate desktop software across **Windows**, **macOS**, **Linux**, and **virtual/containerized environments (Docker/Xvfb)**.

MCCA bridges high-level semantic intentions ("*Compile the Q4 financial consolidation in SAP, cross-reference with Excel, and export a signed PDF*") with deterministic low-level OS operations (pixel coordinate grounding, accessibility tree parsing, vector mouse trajectories, and synthetic clipboard IPC).

MCCA is built around a dual-process cognitive architecture:
* **System-1 Reflex Engine:** Sub-0.15ms deterministic heuristics for routine desktop navigation, icon matching, and accessibility queries.
* **System-2 Deliberation Engine:** High-capacity Multimodal Visual Language Models (VLMs) with typed risk arbitration, cycle detection, self-healing recovery, and Merkle audit logging.

---

## ⚖️ Why MCCA? (MCCA vs. Cloud-Tethered Agents)

| Capability / Dimension | OpenAI SkyDive (Dec 14, 2026) | Traditional RPA (UiPath / Power Automate) | Mercury Computer Control Agent (MCCA) 💠 |
| :--- | :--- | :--- | :--- |
| **Deployment Model** | Closed-source, cloud-tethered live video/audio stream | Enterprise on-premise server / workstation | **100% Open-Source, sovereign, fully air-gappable** |
| **OS Support** | macOS exclusive | Windows focused, fragile Linux support | **Cross-Platform: Windows, macOS, Linux, Docker** |
| **User Interruption** | **Hijacks primary physical mouse pointer** | Locks workstation or runs in separate VM | **Multi-Seat Stealth:** Operates background virtual seats without moving primary cursor |
| **LLM Provider Choice** | Locked to proprietary cloud models | Hardcoded OCR or cloud add-ons | **Universal:** OpenRouter, Abacus.AI, OpenAI, Anthropic, Meta, Google, Grok, LMStudio, Ollama, mlx, vLLM |
| **Learning Paradigm** | Zero-shot prompt conditioning | Brittle manual selector scripting | **Lifelong Incremental:** Knowledge Graphs, Shadow Mode (LfD), and Video Demonstration Mining |
| **Sub-Millisecond Reflex** | None (~1.2s cloud VLM round-trip) | None (rule-based sleep timers) | **Sub-5ms UI Fast-Path:** In-process DOM/A11y spy + Sub-0.15ms Jev reflex triage |
| **Privacy & Security** | Raw screen video streamed to vendor cloud | Role-based ACLs | **Zero-PII Redaction, In-Memory Masking & zk-SNARK Verifiable Proofs** |
| **Protocol Standards** | Proprietary WebSocket protocol | Proprietary runner protocols | **Native MCP (Model Context Protocol 2026-07-01)** |

---

## 🏗 System Architecture

```mermaid
flowchart TD
    User([Human Operator / Voice / CLI / MCP Client]) --> Entry["Interaction Modalities<br>(Voice Duplex / Mini Dialog / Shell CLI / MCP Server / Web HUD)"]
    
    subgraph SafetyGuard["Enterprise Safety, Security & zk-SNARK Guardrails"]
        Triage["Jev Reflex Triage Pipeline<br>(<0.15ms System-1 vs. System-2 Deliberation)"]
        RiskClass["Risk Classifier<br>(SAFE / REQUIRES_APPROVAL / CRITICAL_BLOCKED)"]
        PIIScan["Zero-Leakage PII Redactor<br>(SSN, Cards, IBAN, Keys, Passwords)"]
        InjDetect["Injection Detector<br>(OCR & Perception Sanitizer)"]
        ZkProver["zk-SNARK Prover (Circom 2.1.6 & Groth16)"]
        AuditLedger["SHA-256 Merkle Audit Chain"]
    end

    Entry --> SafetyGuard
    SafetyGuard --> AgentFacade["MCCAAgent Enterprise Facade"]

    subgraph CoreLoop["Autonomous Execution Loop"]
        OODALoop["Autonomous OODA Loop<br>(Observe - Orient - Decide - Act)"]
        SelfHealing["Self-Healing Engine<br>(Transient Error Recovery & Re-try)"]
        SpecPipeline["Speculative Action Pipeline<br>(High-Speed Macro Chunking)"]
        FocusGuard["FocusGuard & SettleDetector<br>(pHash Motion Stabilization)"]
    end

    AgentFacade --> CoreLoop

    subgraph LearningEngine["Lifelong Incremental Learning Subsystem"]
        DemoRecorder["Interactive User Demo Recorder<br>(Record / Pause / Resume / Stop / Clarify)"]
        ObsEngine["Multi-Screen Observational Engine"]
        TopologyGraph["Application Knowledge Graph<br>(UI Nodes, Transitions, Shortest Path)"]
        SkillLearner["Incremental Skill Learner<br>(Generalization & Param Extraction)"]
        FastMemory[("Fast Persistent Memory Store<br>(ACID SQLite WAL Mode)")]
    end

    CoreLoop <--> LearningEngine

    subgraph OSPerception["Perception, Virtual OS & Multi-Seat Layer"]
        DisplayMgr["DisplayManager (Multi-DPI UV Normalization)"]
        VisualGround["Hybrid Grounder (A11y Fast-Path ➔ Template ➔ VLM)"]
        MultiSeat["MultiSeatDesktopManager<br>(Stealth Background Desktops)"]
        LoopbackAudio["NativeAudioLoopbackBridge<br>(WASAPI / CoreAudio / Pulse ➔ Whisper)"]
        Controllers["Native Controllers (Win / Mac / Linux / VirtualOS / CDP Browser)"]
    end

    CoreLoop --> OSPerception
```

---

## 🌍 Internationalization (i18n) — English & German

MCCA natively supports internationalization with full support for **English (EN)** and **German (DE)** across all CLI outputs, interactive shell prompts, HUD telemetry notifications, voice prompts, and safety alerts.

### Setting Your Language

1. **Environment Variable:**
   ```bash
   export MCCA_LOCALE=de   # German
   # or
   export MCCA_LOCALE=en   # English (default)
   ```
   *Note: MCCA automatically respects `LANG` or `LC_ALL` (e.g. `de_DE.UTF-8`).*

2. **Programmatic Usage:**
   ```typescript
   import { I18nEngine, t } from './src/index.ts';

   const i18n = I18nEngine.getInstance();
   i18n.setLocale('de');

   console.log(t('cli.welcome', { version: '1.2.0' }));
   // Output: "Mercury Computer Control Agent (MCCA) Enterprise Shell v1.2.0"

   console.log(t('safety.riskBlocked', { command: 'rm -rf /' }));
   // Output: "Aktionsrisiko: KRITISCH (Blockiert: Zerstörerischer Befehl \"rm -rf /\" durch Sicherheitsrichtlinie untersagt)"
   ```

---

## 🔌 Universal LLM & VLM Connectivity

MCCA is completely decoupled from any single AI vendor. You can connect it to any cloud or local multimodal provider using `UniversalLLMProvider` or `VLMProviderFactory`.

```mermaid
flowchart LR
    MCCA["MCCA Agent Engine"] --> Factory["VLMProviderFactory"]
    Factory --> OpenRouter["OpenRouter (200+ models)"]
    Factory --> Abacus["Abacus.AI ChatLLM"]
    Factory --> OpenAI["OpenAI (GPT-4o / GPT-4.5)"]
    Factory --> Anthropic["Anthropic (Claude 3.5 Sonnet)"]
    Factory --> Meta["Meta Llama 3.2 Vision"]
    Factory --> Google["Google Gemini Pro / Flash"]
    Factory --> Grok["xAI Grok Vision"]
    Factory --> Local["Sovereign Local Engines<br>(LMStudio / Ollama / mlx / vLLM)"]
```

### Supported Providers & Setup

| Provider | `MCCA_LLM_PROVIDER` | Default Endpoint / URL | Recommended Vision Model |
| :--- | :--- | :--- | :--- |
| **OpenRouter** | `openrouter` | `https://openrouter.ai/api/v1/chat/completions` | `anthropic/claude-3.5-sonnet` |
| **Abacus.AI** | `abacus` | `https://chatllm.abacus.ai/api/v1/chat/completions` | `gpt-4o` or `claude-3-5-sonnet` |
| **OpenAI** | `openai` | `https://api.openai.com/v1/chat/completions` | `gpt-4o` |
| **Anthropic** | `anthropic` | `https://api.anthropic.com/v1/messages` | `claude-3-5-sonnet-20241022` |
| **Meta Llama** | `meta` | Local or Remote Gateway | `llama3.2-vision:11b` |
| **Google** | `google` | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` | `gemini-2.0-flash` |
| **xAI Grok** | `grok` | `https://api.x.ai/v1/chat/completions` | `grok-2-vision-1212` |
| **LMStudio** | `lmstudio` | `http://localhost:1234/v1/chat/completions` | Loaded local vision model |
| **Ollama** | `ollama` | `http://localhost:11434/v1/chat/completions` | `llama3.2-vision` |
| **Apple Silicon mlx** | `mlx` | `http://localhost:8080/v1/chat/completions` | `mlx-community/Qwen2-VL-7B-Instruct-4bit` |
| **vLLM** | `vllm` | `http://localhost:8000/v1/chat/completions` | `Qwen/Qwen2-VL-7B-Instruct` |
| **Custom / Self-Hosted** | `custom` | Any OpenAI-compatible `/v1/chat/completions` | Custom model identifier |

### Quick Configuration via `.env`
```bash
# Example 1: Use OpenRouter
MCCA_LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=sk-or-v1-xxxxxxxxxxxxxxxxxxxx
MCCA_LLM_MODEL=anthropic/claude-3.5-sonnet

# Example 2: Use Abacus.AI ChatLLM
MCCA_LLM_PROVIDER=abacus
MCCA_LLM_API_KEY=abacus-api-key-xxxxxxxxxxxx
MCCA_LLM_MODEL=gpt-4o

# Example 3: Use Air-Gapped Local LMStudio or Ollama (No Internet required)
MCCA_LLM_PROVIDER=lmstudio
MCCA_LLM_BASE_URL=http://localhost:1234/v1/chat/completions

# Example 4: Apple Silicon Local Acceleration via MLX
MCCA_LLM_PROVIDER=mlx
MCCA_LLM_BASE_URL=http://localhost:8080/v1/chat/completions
```

---

## 📦 Prerequisites & Installation

### 1. Requirements
* **Runtime:** Node.js **22.6 or higher** (MCCA utilizes `--experimental-strip-types` for pure TypeScript execution with zero build-step overhead and built-in SQLite `node:sqlite`).
* **Hardware:**
  * Minimum: 2 CPU cores, 4 GB RAM.
  * Recommended: 4+ CPU cores, 8 GB RAM (or GPU acceleration if running local Ollama/LMStudio/mlx models).
* **Operating systems:** Linux (X11 / Wayland), macOS 12+, Windows 10 / 11.
* **Tools:** [Git](https://git-scm.com/downloads) and npm (ships with Node.js).

> MCCA runs TypeScript directly with `--experimental-strip-types` and uses the built-in `node:sqlite` module, so it needs **Node.js 22.6 or newer** (Node 22 LTS or 24 LTS recommended). There is no build step.

### 2. Install Node.js 22+

| OS | Command |
| :--- | :--- |
| **macOS** (Homebrew) | `brew install node@22 git` |
| **Ubuntu / Debian** | `curl -fsSL https://deb.nodesource.com/setup_22.x \| sudo -E bash - && sudo apt-get install -y nodejs git` |
| **Windows** (winget) | `winget install OpenJS.NodeJS.LTS Git.Git` |
| **Any OS** (nvm) | `nvm install 22 && nvm use 22` |

Check the version:
```bash
node --version   # must print v22.6.0 or higher
```

### 3. Get the Code from GitHub

**Option 0 — one-line installer (easiest):** clones the latest `main` into `~/.mcca/repo` and creates a global `mcca` command.
```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.sh | bash
```
```powershell
# Windows PowerShell
irm https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.ps1 | iex
```
Open a new terminal afterwards (so the updated `PATH` is active), then run `mcca setup` (step 5) and `mcca shell`. Running the installer again updates the installation.


**Option A — latest release (recommended):**
```bash
git clone --branch v0.1.2 https://github.com/ms1963/Mercury-Computer-Control-Agent.git
cd Mercury-Computer-Control-Agent
```
Alternatively, download the source archive from the [Releases page](https://github.com/ms1963/Mercury-Computer-Control-Agent/releases) and unpack it.

**Option B — current development version (`main`):**
```bash
git clone https://github.com/ms1963/Mercury-Computer-Control-Agent.git
cd Mercury-Computer-Control-Agent
```

### 4. Install Dependencies & Verify
```bash
npm install
npm test          # expected: "# pass 134" and "# fail 0"
```

### 5. Configure Your LLM / VLM Provider

**Setup wizard (recommended):**
```bash
node --experimental-strip-types ./bin/mcca.ts setup     # or just: mcca setup
node --experimental-strip-types ./bin/mcca.ts config    # show the active configuration
```
The wizard asks for language, provider, API key and model and saves them to `~/.mcca/config.json` plus a matching `~/.mcca/.env` (both outside the repository, readable only by you). Use that file with `node --env-file=$HOME/.mcca/.env --experimental-strip-types ./bin/mcca.ts shell`. Non-interactive example:
```bash
mcca setup --provider openrouter --key <YOUR_API_KEY> --lang en
```
To register MCCA as an MCP server in Claude Desktop: `mcca mcp install`.

**Manual configuration via `.env`:** the repository ships with example configuration files:

| File | Use case |
| :--- | :--- |
| `env.example` | General template (all settings) |
| `env.openrouter.example` | Cloud models via OpenRouter |
| `env.ollama.example` | Fully local models via Ollama |

Copy one of them to `.env` and enter your own values (API key, model, provider — see [Universal LLM & VLM Connectivity](#-universal-llm--vlm-connectivity)):
```bash
cp env.openrouter.example .env     # Windows: copy env.openrouter.example .env
```
MCCA reads settings from environment variables. Load your `.env` with Node's `--env-file` flag:
```bash
node --env-file=.env --experimental-strip-types ./bin/mcca.ts shell
```
Or export the variables in your shell before using the `npm` scripts.

> ⚠️ **Never commit real API keys.** The `.env*` files already in the repository contain only placeholder or development values.

For fully local operation, install [Ollama](https://ollama.com) and pull a vision model first, e.g. `ollama pull qwen2.5vl:7b`.

### 6. Run MCCA
```bash
node --experimental-strip-types ./bin/mcca.ts help      # list all commands
npm start                                               # interactive shell (same as: mcca shell)
npm run demo                                            # automated demo task
npm run web                                             # web console at http://localhost:3000
node --experimental-strip-types ./bin/mcca.ts web --port 8080   # web console on another port
node --experimental-strip-types ./bin/mcca.ts observe status    # observational learning status
node --experimental-strip-types ./bin/mcca.ts audit             # verify audit-log integrity
node --experimental-strip-types ./bin/mcca.ts version           # show the installed version
node --experimental-strip-types ./bin/mcca.ts "Open Calc"       # run a goal directly (short for: mcca run "...")
```

**Optional shortcut** (not needed if you used the one-line installer): define an alias so you can type `mcca …`:
```bash
# macOS / Linux (add to ~/.bashrc or ~/.zshrc)
alias mcca='node --experimental-strip-types /path/to/Mercury-Computer-Control-Agent/bin/mcca.ts'
```
```powershell
# Windows PowerShell (add to $PROFILE)
function mcca { node --experimental-strip-types C:\path\to\Mercury-Computer-Control-Agent\bin\mcca.ts @args }
```

### 7. Optional Native Integrations
Out of the box MCCA uses its built-in virtual OS controller, which is safe for testing. To control a real desktop, add the native bridges described in [INSTALL.md](INSTALL.md#3-optional-native-os-bindings): mouse and keyboard control (`@nut-tree/nut-js` or `robotjs`), Tesseract OCR, and Chrome DevTools Protocol.

### 8. Alternative: Run in a Docker Sandbox
The container includes a virtual X11 desktop that you can watch in your browser via noVNC:
```bash
docker compose up --build
```
* Web console: http://localhost:3000
* Watch the agent's desktop: http://localhost:6080/vnc.html

Pass API keys from your shell, e.g. `OPENAI_API_KEY=... docker compose up --build`.

### 9. Update to a Newer Version
```bash
# One-line installer: simply run the installer command again.
# Manual clone:
cd Mercury-Computer-Control-Agent
git pull                 # or: git fetch --tags && git checkout <new-tag>
npm install
npm test
```

### 10. Uninstall
Delete the `Mercury-Computer-Control-Agent` folder (and remove the `mcca` alias if you created one). If you used the one-line installer, delete `~/.mcca` and the launcher `~/.local/bin/mcca` (Windows: `%USERPROFILE%\.mcca` and the `mcca.cmd` wrapper). With Docker, also run `docker compose down --rmi local`.

---

## 🚀 Operating Modes & How to Use

MCCA features 8 specialized operating modes tailored to enterprise automation and research:

### Mode 1: Autonomous Goal Execution
Dispatches high-level desktop goals through the autonomous OODA loop:

```bash
# Execute directly from CLI
node --experimental-strip-types ./bin/mcca.ts task run "Open LibreOffice, write a business memo, and save to Documents"
```

```typescript
import { MCCAAgent } from './src/index.ts';

const agent = new MCCAAgent();
await agent.initialize();

const result = await agent.executeAutonomousTask(
  'Open customer portal, query invoice INV-2026-991, and export CSV'
);

console.log(`Status: ${result.status} in ${result.actionsExecuted} actions.`);
```

---

### Mode 2: Interactive Video Demonstration & LfD
Enables non-technical domain experts to train the agent by showing it how a task is performed:

```typescript
import { InteractiveUserDemoRecorder, VirtualOSController } from './src/index.ts';

const os = new VirtualOSController();
const recorder = new InteractiveUserDemoRecorder(os);

// 1. Start recording expert demonstration
recorder.startRecording('domain:finance', 'Process monthly vendor reconciliation');

// ... expert demonstrates actions ...
recorder.pauseRecording();  // Pause when entering private credentials
recorder.resumeRecording(); // Resume demonstration

const session = recorder.stopRecording();

// 2. Post-Demonstration Clarification Dialog
await recorder.specifyDemonstration(session.sessionId, {
  clarificationAnswers: {
    approvalLimit: '$50,000',
    taxExemptHandling: 'Verify certificate attachment'
  },
  humanNotes: 'Always verify checksum before clicking Submit'
});
```

---

### Mode 3: Conversational Duplex Voice Interface
Enables continuous hands-free voice interaction with native loopback audio capture and mid-speech barge-in:

```typescript
import {
  NativeAudioLoopbackBridge,
  SpeechToTextEngine,
  LoopbackWhisperBridge,
  ConversationalVoiceBridge,
  MCCAAgent
} from './src/index.ts';

const agent = new MCCAAgent();
await agent.initialize();

// Hardware loopback + Whisper pipeline
const loopback = new NativeAudioLoopbackBridge({ sampleRate: 16000, channels: 1 });
const stt = new SpeechToTextEngine({ sampleRate: 16000, wakeWords: ['mercury', 'mcca'] });
const whisperBridge = new LoopbackWhisperBridge(loopback, stt);

await whisperBridge.startPipeline();

// Conversational bridge with sub-200ms turn-taking
const voice = new ConversationalVoiceBridge(agent, {
  wakeWord: 'mercury',
  bargeInEnabled: true
});

await voice.startListening();
console.log('💠 Voice loop active. Say "Mercury, open Word and inspect report"...');
```

---

### Mode 4: Multi-Seat Stealth Virtual Desktop & Web Canvas
Operates background virtual desktops without stealing or moving the operator's primary mouse cursor:

```typescript
import { MultiSeatDesktopManager, MultiSeatWebBridge } from './src/index.ts';

const manager = new MultiSeatDesktopManager();

// Create an isolated background virtual seat (e.g. headless X11 :99 or WinStation0)
const stealthSeat = manager.createStealthVirtualSeat('Enterprise ERP Worker');
manager.assignAppToSeat(stealthSeat.seatId, 'SAP GUI');

// Dispatch background mouse click without moving physical mouse
manager.dispatchStealthAction({
  actionId: 'act-01',
  seatId: stealthSeat.seatId,
  action: 'click',
  coordinates: { x: 450, y: 320 }
});

// Launch HTML5 Web Canvas Visualizer
const webBridge = new MultiSeatWebBridge(manager);
const htmlDashboard = webBridge.renderStandaloneVisualizerHtml();
```
*Open `web/multiseat_visualizer.html` in any browser for live dual-plane desktop telemetry.*

---

### Mode 5: Model Context Protocol (MCP) Server
Integrates seamlessly with Claude Desktop, Cursor, or Mercury-Agent-featuring-Jev over MCP standard (2026-07-01):

```bash
node --experimental-strip-types ./bin/mcca.ts mcp
```

In your `claude_desktop_config.json`:
```json
{
  "mcpServers": {
    "mcca": {
      "command": "node",
      "args": [
        "--experimental-strip-types",
        "/path/to/mcca-core/bin/mcca.ts",
        "mcp"
      ]
    }
  }
}
```

---

### Mode 6: Interactive Enterprise Shell & CLI
Real-time administrative terminal for diagnostics, manual action dispatch, memory recall, and policy audits:

```bash
node --experimental-strip-types ./bin/mcca.ts shell
```

```text
mcca [en]> status
System Status: IDLE | OS: Linux/X11 | Screen: 1920x1080 | Active Displays: 2

mcca [en]> memory recall "monthly tax report"
Found 3 consolidated knowledge artifacts with transition confidence 0.98.

mcca [en]> task run "Export active balance sheet"
Executing autonomous goal... Step 1: click at (450, 320)... Success.
```

---

### Mode 7: Distributed Swarm Mesh
Coordinates multiple desktop worker nodes using WebRTC P2P signaling and clipboard synchronization:

```typescript
import { MCCASwarmMesh, WebRTCSwarmSignaler } from './src/index.ts';

const mesh = new MCCASwarmMesh();
const signaler = new WebRTCSwarmSignaler('node-finance-01', mesh);

mesh.registerNode({
  nodeId: 'worker-node-02',
  hostname: 'cad-render-station',
  displayResolution: { width: 3840, height: 2160 },
  specializedRoles: ['cad', 'office'],
  currentLoadFactor: 0.25
});

// Sync encrypted clipboard across distributed nodes
mesh.syncClipboard('Encrypted Enterprise Token', 'worker-node-02');
```

---

### Mode 8: zk-SNARK Cryptographic Compliance Prover
Proves that an action adhered to safety boundaries (coordinate limits, zero PII leakage) without revealing confidential business data on screen:

```typescript
import { CircomCircuitCompiler } from './src/index.ts';

const compiler = new CircomCircuitCompiler();

const proof = compiler.evaluateCircuit({
  expectedPolicyRoot: '0x1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d',
  maxDisplayWidth: 1920,
  maxDisplayHeight: 1080,
  actionCoordX: 640,
  actionCoordY: 480,
  piiDetectedFlag: 0, // Must be 0 (Zero PII leakage)
  statementSecret: 'secure-operator-entropy-seed'
});

console.log(`Proof Satisfied: ${proof.isSatisfied}, R1CS Constraints: ${proof.r1csConstraintCount}`);
```
*Circuit template available at `circuits/MCCAComplianceCircuit.circom`.*

---

## 💡 Enterprise Best Practices

1. **Leverage the Fast-Path Grounding Cascade:**
   Never invoke raw VLM APIs for every action. MCCA uses a 3-tier cascade:
   * *Tier 1:* In-Process Accessibility Tree / DOM resolution (<2ms).
   * *Tier 2:* Local Icon Template Matching (<5ms).
   * *Tier 3:* Multimodal VLM grounding with differential dirty cropping (fallback only).
2. **Protect the Operator's Physical Pointer:**
   In production environments where employees are working simultaneously, always instantiate `MultiSeatDesktopManager.createStealthVirtualSeat()`. This isolates background worker processes and prevents focus-stealing popups (`FocusGuard`).
3. **Always Run With Zero-PII Shielding Active:**
   Keep `PIIScanner` enabled. It scrubs credit cards, IBANs, SSNs, and private keys from OCR buffers before frames are transmitted to any external API.
4. **Use High-Speed Macro Chunking:**
   Enable `SpeculativeActionPipeline` for repetitive form fills. It executes pre-validated bursts of actions (e.g. `Tab` $\rightarrow$ `Type` $\rightarrow$ `Tab` $\rightarrow$ `Type`) with zero inter-step VLM latency, providing a 4–8x speedup.

---

## ⚙️ Configuration & Environment Settings Reference

| Environment Variable | Default | Purpose / Allowed Values |
| :--- | :--- | :--- |
| `MCCA_LOCALE` | `en` | UI & Shell language (`en` for English, `de` for German). |
| `MCCA_LLM_PROVIDER` | `openai` | Active VLM provider (`openrouter`, `abacus`, `openai`, `anthropic`, `meta`, `google`, `grok`, `lmstudio`, `ollama`, `mlx`, `vllm`, `custom`). |
| `MCCA_LLM_BASE_URL` | *Provider default* | Custom endpoint URL for local or self-hosted LLM clusters. |
| `MCCA_LLM_API_KEY` | *(None)* | Secret token / API key for the chosen LLM provider. |
| `MCCA_LLM_MODEL` | *Provider default* | Model name (e.g. `claude-3-5-sonnet-20241022`, `gpt-4o`, `llama3.2-vision:11b`). |
| `MCCA_AIR_GAPPED` | `false` | When `true`, completely blocks all outbound network calls and strictly enforces local Ollama/LMStudio execution. |
| `MCCA_SAFETY_LEVEL` | `STRICT` | Safety guardrail mode (`RELAXED`, `STANDARD`, `STRICT`). |
| `MCCA_KILL_SWITCH_KEY`| `Escape+F12` | Global emergency abort hotkey combination. |
| `MCCA_MEMORY_DB_PATH` | `:memory:` | SQLite database file path for lifelong cognitive memory (`./mcca_memory.db`). |

---

## ❓ Frequently Asked Questions (FAQs)

#### Q1: Does MCCA steal my physical mouse cursor while it runs?
**No.** Unlike OpenAI SkyDive or basic RPA bots, MCCA features a `MultiSeatDesktopManager`. It spawns background virtual desktops (virtual sessions / headless display servers) and dispatches clicks and keystrokes silently via OS background handles, allowing you to use your physical computer simultaneously.

#### Q2: Can MCCA operate in an air-gapped enterprise environment without internet access?
**Yes.** Set `MCCA_AIR_GAPPED=true` and pair MCCA with a local vision model running on **Ollama**, **LMStudio**, **Apple Silicon mlx**, or **vLLM**. All perceptual grounding, database transactions, and safety ledger operations run 100% locally.

#### Q3: How does MCCA handle high-DPI (Retina / 4K) scaling?
MCCA's `DisplayManager` performs UV-space coordinate normalization. It maps absolute physical device pixels to OS logical coordinate spaces across mixed-DPI multi-monitor arrangements, eliminating coordinate drift.

#### Q4: What happens if an application fails to open or UI latency spikes?
MCCA's `SelfHealingExecutionEngine` and `UISettleDetector` monitor perceptual hash (pHash) stability before and after every action. If a transient error occurs or a button fails to trigger a transition, MCCA performs an automatic 3-stage backoff, captures a fresh screen patch, and retries via alternative navigation affordances.

#### Q5: How do zk-SNARK compliance proofs work in practice?
Using `MCCAComplianceCircuit.circom` and `CircomCircuitCompiler`, MCCA synthesizes zero-knowledge proofs certifying that all actions taken fell strictly within approved viewport boundaries and that zero PII was processed (`piiDetectedFlag === 0`). The generated Groth16 proofs can be verified mathematically on-chain or by compliance auditors without revealing the underlying screen contents.

---

## 🧪 Verification & Test Suite

MCCA includes comprehensive automated test coverage across all subsystems:

```bash
# Run the complete test suite
npm test
```

Expected output:
```text
# tests 134
# suites 42
# pass 134
# fail 0
# duration_ms ~2300ms
```

---

## 📄 License & Acknowledgments
MCCA Open Source Project © 2026. Released under the [MIT License](LICENSE).  
Developed for high-consequence enterprise automation, sovereign computer control, and lifelong agentic learning.
