<p align="center">
  <img src="../assets/logo.png" alt="MCCA logo" width="220">
</p>

# Mercury Computer Control Agent (MCCA) 💠

> **Enterprise Autonomous Computer Control Agent with Multi-Screen Observational Learning, Interactive Video Demonstration, Duplex Voice Interface, Fast Persistent Cognitive Memory, and Zero-Knowledge Security Guardrails.**

MCCA is an enterprise-grade agent designed to observe, learn, plan, and autonomously execute complex desktop workflows across Windows, macOS, Linux, and virtual desktop environments. It combines high-precision Multimodal Visual Language Models (VLMs) with native OS controllers, an interactive consent-driven **Mini Dialog Window**, an **Interactive Video Demonstration Recorder** with post-demo clarification dialogs, a **Bidirectional Duplex Voice Interface**, and an ACID-compliant **Fast Persistent Cognitive Memory Store**.

---

## 🏗 System Architecture

```mermaid
flowchart TD
    User([Human Operator / Voice / CLI]) --> UIEntry["Interaction Modalities<br>(Voice Duplex / Mini Dialog / Shell CLI / Web HUD)"]
    
    subgraph SafetyGuard["Enterprise Safety & Security Guardrails"]
        RiskClass["Risk Classifier<br>(SAFE / REQUIRES_APPROVAL / CRITICAL_BLOCKED)"]
        Approval["User Approval Protocol<br>(Async Operator Confirmation)"]
        PIIScan["Zero-Leakage PII Redactor<br>(SSN, Cards, IBAN, Keys, Passwords)"]
        InjDetect["Injection Detector<br>(Prompt Override & Command Sanitizer)"]
        AuditLedger["SHA-256 Tamper-Evident Ledger"]
    end

    UIEntry --> SafetyGuard
    SafetyGuard --> AgentFacade["MCCAAgent Enterprise Facade"]

    subgraph CoreLoop["Autonomous Execution Loop"]
        OODALoop["Autonomous OODA Loop<br>(Observe - Orient - Decide - Act)"]
        SelfHealing["Self-Healing Engine<br>(Transient Error Recovery & Re-try)"]
        SpecPipeline["Speculative Action Pipeline<br>(High-Speed Macro Chunking)"]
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

    subgraph OSPerception["Perception & Native OS Layer"]
        DisplayMgr["DisplayManager (Multi-DPI UV Mapping)"]
        VisualGround["Visual Grounder (A11y Fast-Path + VLM Fallback)"]
        DiffCapture["Differential Capture Engine (Dirty Rectangles)"]
        Controllers["Native Controllers (Win / Mac / Linux / CDP Browser)"]
    end

    CoreLoop --> OSPerception
```

---

## 📦 Installation & Setup

### 1. Prerequisites
* **Node.js 22.x or higher** (supports native TypeScript execution via `--experimental-strip-types`).
* **Operating System:**
  * **Linux:** X11 or Wayland display server (`xdotool`, `scrot`, `libxdo-dev` optional for native bindings).
  * **macOS:** macOS 12 Monterey or later (Accessibility and Screen Recording permissions granted to Terminal).
  * **Windows:** Windows 10/11 x64 with PowerShell 7+.
  * **Headless/Container:** Supported via built-in `VirtualOSController` or virtual framebuffer (`Xvfb`).

### 2. Quick Installation
Extract the distribution archive and verify dependencies:

```bash
# Unpack the project archive
unzip mcca_project.zip -d mcca-core
cd mcca-core

# Verify Node.js version
node --version # Must be >= 22.0.0
```

### 3. Environment Configuration
Create a `.env` file in the project root to configure your multimodal provider:

```bash
# Option A: Universal OpenRouter Multi-Provider Gateway (Recommended: 200+ models)
OPENROUTER_API_KEY=sk-or-v1-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
VLM_PROVIDER=openrouter
OPENROUTER_MODEL=anthropic/claude-3.5-sonnet

# Option B: Direct Anthropic Claude API
ANTHROPIC_API_KEY=sk-ant-api03-xxxxxxxxxxxxxxxxxxxxxxxxxxxx
VLM_PROVIDER=claude

# Option C: Direct OpenAI API
OPENAI_API_KEY=sk-proj-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
VLM_PROVIDER=openai

# Option D: Fully Offline / Local Air-Gapped Execution via Ollama
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=llava:latest
VLM_PROVIDER=ollama
```

---

## 🚀 Running & Using MCCA

MCCA supports multiple operation modalities depending on your operational environment:

### Modality 1: Interactive Terminal Shell
The terminal shell provides full real-time control, cognitive memory inspection, safety audits, and task dispatching:

```bash
node --experimental-strip-types ./bin/mcca.ts shell
```

**Common Shell Commands:**
```text
mcca> status                          # Displays system telemetry, active displays, and controllers
mcca> task run "Export Q4 sales PDF"  # Dispatches an autonomous workflow
mcca> memory recall "invoice"         # Searches cognitive memory for past workflows
mcca> observe run                     # Starts multi-screen observational shadow mode
mcca> observe pause                   # Pauses observation
mcca> observe stop                    # Stops and synthesizes golden SOP
mcca> exit                            # Gracefully disconnects
```

### Modality 2: Interactive Video Demonstration Mode
Allows human domain experts to teach MCCA complex desktop procedures by demonstration:

```bash
# Start an interactive demonstration session
node --experimental-strip-types -e "
import { InteractiveUserDemoRecorder } from './src/learning/multimodal/InteractiveUserDemoRecorder.ts';
import { VirtualOSController } from './src/os/VirtualOSController.ts';

const os = new VirtualOSController();
const recorder = new InteractiveUserDemoRecorder(os);

recorder.startRecording('domain:sap_finance', 'Post incoming payment invoice');
// ... user demonstrates workflow ...
recorder.pauseRecording();
// ... sensitive data entered ...
recorder.resumeRecording();
const session = recorder.stopRecording();

// Launch post-demonstration clarification dialog
await recorder.specifyDemonstration(session.sessionId, {
  clarificationAnswers: { targetFormat: 'SEPA_XML', validationRules: 'Verify Tax ID' },
  humanNotes: 'Ensure ledger balances match before confirming transaction.'
});
"
```

### Modality 3: Bidirectional Duplex Voice Interface
Enables continuous hands-free desktop voice control with barge-in interruption and wake-word gating:

```bash
node --experimental-strip-types -e "
import { ConversationalVoiceBridge } from './src/voice/ConversationalVoiceBridge.ts';
import { MCCAAgent } from './src/agent/MCCAAgent.ts';

const agent = new MCCAAgent();
await agent.initialize();

const voiceBridge = new ConversationalVoiceBridge(agent, {
  wakeWord: 'mercury',
  speechRate: 1.1,
  bargeInEnabled: true
});

await voiceBridge.startListening();
console.log('💠 Voice loop active. Say \"Mercury, open SAP and generate report\"...');
"
```

### Modality 4: Embedded Web Control Center & Live Dashboard
Serve the embedded single-page control center with live visual spotlights, action telemetry, and execution logs:

```bash
node --experimental-strip-types demo_mcca.ts
# Open http://localhost:8080 in your browser
```

---

## 🎯 Primary Use Cases & Usage Types

MCCA is engineered for high-consequence enterprise environments:

### 1. Enterprise ERP & Legacy System Automation (SAP, Salesforce, Oracle)
* **Problem:** Legacy ERP desktop clients lack robust REST APIs and require repetitive, error-prone multi-step navigation.
* **MCCA Solution:** Uses visual grounding, accessibility trees, and synthetic clipboard IPC (`SyntheticClipboardBridge`) to batch-populate transactional forms, navigate complex multi-tab interfaces, and extract reports without breaking client session locks.

### 2. Multi-Screen Office & Document Workflows
* **Problem:** Cross-referencing data across multiple monitors (e.g., comparing an Excel spreadsheet on Screen 1 with a browser ERP portal on Screen 2 and generating a Word document on Screen 3).
* **MCCA Solution:** Multi-DPI display normalization via `DisplayManager` enables seamless cross-monitor coordinate mapping, window switching, and automated document compilation with zero pixel drift.

### 3. Continuous Learning from Human Experts (Shadow Mode & LfD)
* **Problem:** Standard RPA scripts break whenever UI elements move or application versions update.
* **MCCA Solution:** Human operators demonstrate tasks using the `InteractiveUserDemoRecorder` or run shadow observation. MCCA compiles demonstrations into an `ApplicationKnowledgeGraph` with probabilistic state transitions, making execution self-healing and resilient to minor UI variations.

### 4. Zero-Leakage PII & Injection-Hardened Desktop Operations
* **Problem:** Desktop agents observing user screens or OCR buffers can accidentally ingest customer credit cards, SSNs, or prompt injection payloads embedded in untrusted emails.
* **MCCA Solution:** Built-in `PIIScanner` automatically redacts sensitive data with zero-leakage tokenization before frames touch VLM providers. `InjectionDetector` screens OCR text to block prompt overrides, command chaining, and privilege escalation attempts.

### 5. Hands-Free Conversational Voice Assistance
* **Problem:** Operators in cleanrooms, trading desks, or industrial control rooms cannot always use keyboard and mouse.
* **MCCA Solution:** `ConversationalVoiceBridge` provides sub-200ms voice turn-taking with instant barge-in support, allowing operators to speak complex tasks, hear verification summaries, and verbally confirm high-risk approvals.

---

## 🛡 Security, Safety & Governance

MCCA enforces defense-in-depth safety guardrails:

```text
[Incoming Action]
       │
       ▼
[Risk Classifier]
 ├── SAFE                ────────► [Execute via OS Controller]
 ├── REQUIRES_APPROVAL   ────────► [Suspend Action ➔ Prompt Operator ➔ Confirm Token]
 └── CRITICAL_BLOCKED    ────────► [Abort Immediately ➔ Cryptographic Audit Log Entry]
```

* **3-Tier Risk Classification:** Destructive operations (`rm -rf`, disk formatting, permission changes, financial checkout buttons) are automatically gated or permanently blocked.
* **Emergency Kill-Switch:** Instant hardware/software abort via `EmergencyKillSwitch.triggerKill(reason)`.
* **Tamper-Evident Audit Ledger:** Every perception event, decision, and keystroke is recorded into a SHA-256 Merkle audit chain (`AuditLogger.ts`) for compliance auditing.

---

## 🧪 Verification & Test Suite

Run the comprehensive test suite (all 17 test suites, 76 automated tests):

```bash
npm test
```

Expected output:
```text
# tests 76
# suites 17
# pass 76
# fail 0
# duration_ms ~950ms
```

---

## 📄 License
MCCA Open Source Project © 2026. Enterprise Autonomous Technology Demonstration.  
Released under the [MIT License](LICENSE).

---

## ⚡ Strategic Enterprise Hardening Features

### 1. Sub-10ms Local Template Grounder & Differential Cropper
* **Tier-2 Icon Grounding (`TemplateMatchingGrounder.ts`):** In-memory perceptual cache for common desktop icons (Save, Close, Minimize, Maximize, Settings, Search, Refresh, Plus/Add). Achieves sub-5ms UI matching without invoking external VLM APIs.
* **Bandwidth & Token Optimizer (`DiffOnlyGroundingCropper.ts`):** Automatically computes dirty bounding boxes around changed screen regions with configurable padding, cutting VLM visual token payload size by 70–95% while automatically mapping coordinates back to the global screen space.

### 2. Portable Skill Bundles (`.mcca-skill`) & Graph Visual Exporters
* **Portable Bundles (`SkillBundleManager.ts`):** Export learned skills, SOP step trajectories, and application topologies into `.mcca-skill` bundles with cryptographic checksum verification and tamper resistance.
* **Knowledge Graph Visual Exporters (`ApplicationKnowledgeGraph.ts`):** One-click rendering of observed state-transition topologies to:
  * **Mermaid:** Native `graph TD` flowcharts for Markdown documentation.
  * **Graphviz DOT:** `digraph` structures with edge latency and confidence weights.
  * **Cytoscape JSON:** Ready for interactive web network visualization.

### 3. Deterministic Session Record & Replayer (`SessionReplayer.ts`)
* Record real or synthetic desktop interaction sequences (`mouse_move`, `mouse_click`, `key_press`, `key_type_text`, `screen_assert`).
* Replay traces deterministically against any `IOSController` with automated visual drift detection and execution reports.

### 4. Enterprise Observability: Prometheus & OpenTelemetry (`PrometheusMetricsExporter.ts`)
* **Prometheus Exposition:** Direct text format metrics endpoint (`/metrics`) exposing `mcca_tasks_total`, `mcca_action_count_total`, `mcca_vlm_tokens_total`, `mcca_self_healing_recoveries_total`, `mcca_risk_events_total`, and `mcca_grounding_confidence`.
* **OpenTelemetry (OTLP):** Distributed trace span generation with nano-precision durations, span IDs, and standardized resource attributes for Datadog, Grafana Tempo, or Dynatrace integration.

### 5. Headless Container Sandboxing (`Dockerfile` & `docker-compose.yml`)
Run MCCA inside an isolated multi-stage container with virtual X11 display (Xvfb on `:99`), Fluxbox window manager, x11vnc, and an HTML5 noVNC bridge:
```bash
# Start container sandbox
docker compose up -d

# Open browser to observe agent live on desktop:
http://localhost:6080/vnc.html
```

---

## 🧪 Comprehensive Test Suite Status

```bash
node --test --experimental-strip-types tests/*.test.ts tests/**/*.test.ts
```

```text
# tests 89
# suites 24
# pass 89
# fail 0
# duration_ms ~1150ms
```

## Strategic Cognitive Horizons (Horizons 1 - 7)

MCCA includes enterprise-grade modules addressing high-velocity streaming, distributed swarm execution, and cryptographic auditability:

1. **True Duplex Visual Streaming Engine (`src/perception/streaming/DuplexVisualStreamingEngine.ts`):** Continuous frame tokenizer decomposing screen streams into keyframes and diff patches, dynamic FPS scaling (10-60 FPS), and mid-trajectory barge-in interrupt handling.
2. **Cross-Device Swarm Mesh (`src/agent/swarm/MCCASwarmMesh.ts`):** Distributed peer node registration with specialized execution roles (`sap`, `cad`, `terminal`, `browser`, `office`, `general`), load factor routing, and cross-desktop encrypted clipboard synchronization.
3. **In-Process Accessibility Hooking & CDP DOM Spy (`src/perception/accessibility/InProcessAccessibilitySpy.ts`):** Deep DOM and ARIA tree extraction piercing Shadow DOM and iframes for Electron and Chrome targets with sub-millisecond center coordinate resolution.
4. **Enterprise Video SOP Mining Engine (`src/learning/mining/EnterpriseSOPMiner.ts`):** Mass video demonstration ingestion, trajectory clustering, variable parameter extraction, and export to `.mcca-skill` bundles.
5. **Dynamic Self-Synthesizing Micro-Plugin Engine (`src/agent/plugins/DynamicMicroPluginSynthesizer.ts`):** On-the-fly macro synthesis and sandboxed VM execution for repetitive data extraction tasks.
6. **Acoustic & Audio-Visual Perception Monitor (`src/perception/audio/AcousticPerceptionMonitor.ts`):** System audio buffer analysis with RMS energy and frequency classification of chimes, error alerts, warning beeps, and keyboard typing.
7. **Zero-Knowledge Cryptographic Audit Prover (`src/safety/zk/ZkAuditProver.ts`):** zk-STARK style validity proofs mathematically guaranteeing policy adherence (bounded coordinates, zero PII leakage) without revealing screen contents or confidential business data.
