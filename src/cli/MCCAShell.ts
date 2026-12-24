import { ObservationalLearningEngine } from '../learning/observation/ObservationalLearningEngine.ts';
import { defaultDocumentPath } from '../config/paths.ts';
import { FastPersistentMemoryStore } from '../learning/storage/FastPersistentMemoryStore.ts';
import * as readline from 'node:readline';
import type { IOSController } from '../os/IOSController.ts';
import { AuditLogger } from '../safety/AuditLogger.ts';
import { ExecutionLoop } from '../orchestrator/ExecutionLoop.ts';
import { MercuryAgentClient } from '../integration/MercuryAgentClient.ts';
import { CredentialVault } from '../safety/vault/CredentialVault.ts';
import { DocRAGRetriever } from '../learning/multimodal/DocRAGRetriever.ts';
import { OpenAICompatibleEmbeddings } from '../learning/embeddings/EmbeddingProvider.ts';
import { DemonstrationRecorder } from '../learning/multimodal/DemonstrationRecorder.ts';
import { ReinforcementLearningEngine } from '../learning/ReinforcementLearningEngine.ts';
import { createAgentRuntime, SIMULATION_BANNER, type AgentRuntime } from '../runtime/AgentRuntime.ts';
import type { UserApprovalRequest } from '../safety/guardrails/EnterpriseSafetyGuardrailsEngine.ts';

export interface MCCAShellOptions {
  /** Use the simulated desktop (default false: real desktop). */
  simulate?: boolean;
  /** Pre-built controller (tests). */
  os?: IOSController;
  /** Persist the signed audit log to ~/.mcca/audit (default false: in-memory). */
  persistAudit?: boolean;
}

/**
 * MCCAShell provides an interactive command shell (REPL) for operators and developers.
 */
export class MCCAShell {
  private options: MCCAShellOptions;
  private runtime: AgentRuntime | null = null;
  private audit: AuditLogger;
  private vault: CredentialVault;
  private rag: DocRAGRetriever;
  private recorder: DemonstrationRecorder;
  private rlEngine = new ReinforcementLearningEngine();
  private observationEngine: ObservationalLearningEngine;
  private memoryStore: FastPersistentMemoryStore;
  private rl: readline.Interface | null = null;

  constructor(optionsOrOs?: MCCAShellOptions | IOSController) {
    this.options = optionsOrOs && typeof (optionsOrOs as IOSController).executeAction === 'function'
      ? { os: optionsOrOs as IOSController }
      : ((optionsOrOs as MCCAShellOptions) || {});
    this.audit = this.options.persistAudit ? AuditLogger.persistent() : new AuditLogger();
    this.vault = new CredentialVault();
    this.rag = new DocRAGRetriever({ embeddings: OpenAICompatibleEmbeddings.fromEnv() });
    this.recorder = new DemonstrationRecorder();
    this.observationEngine = new ObservationalLearningEngine(undefined, this.rlEngine, this.rag);
    this.memoryStore = new FastPersistentMemoryStore();
    this.memoryStore.initialize().catch(() => {});
  }

  public async initialize(): Promise<void> {
    if (this.runtime) return;
    this.runtime = await createAgentRuntime({
      simulate: this.options.simulate,
      os: this.options.os,
      audit: this.audit,
      rlEngine: this.rlEngine,
      approvalHandler: (req) => this.askApproval(req),
    });
  }

  private async askApproval(req: UserApprovalRequest): Promise<boolean> {
    if (!this.rl || !process.stdin.isTTY) return false;
    const answer: string = await new Promise((resolve) =>
      this.rl!.question(`[MCCA Safety] Approval required: ${req.reason}\nAllow this? [y/N] `, resolve)
    );
    return /^y(es)?$/i.test(answer.trim());
  }

  private get os(): IOSController {
    if (!this.runtime) throw new Error('Shell not initialized');
    return this.runtime.os;
  }

  private get loop(): ExecutionLoop {
    if (!this.runtime) throw new Error('Shell not initialized');
    return this.runtime.loop;
  }

  private get client(): MercuryAgentClient {
    if (!this.runtime) throw new Error('Shell not initialized');
    return this.runtime.client;
  }

  public async executeLine(input: string): Promise<string> {
    const trimmed = input.trim();
    if (!trimmed) return '';

    const [cmd, ...args] = trimmed.split(' ');
    const rest = args.join(' ');

    switch (cmd.toLowerCase()) {
      case 'help':
        return [
          'Available MCCA Shell Commands:',
          '  run <goal>                 - Execute an autonomous desktop goal',
          '  status                     - Show active window, OS status & RL telemetry',
          '  screenshot                 - Capture active screen perceptual hash & bounds',
          '  vault store <key> <secret> - Store secret in AES-256-GCM vault',
          '  vault list                 - List keys stored in credential vault',
          '  rag ingest <id> <text>     - Ingest manual text into procedural RAG',
          '  rag query <text>           - Query procedural RAG for action steps',
          '  record start <name>        - Start shadow demonstration recording',
          '  record stop                - Stop recording and compile Golden SOP',
          '  observe <status|approve|run|pause|stop> - Mini dialog multi-screen observational learning',
          '  memory <learn|recall|forget|delete|count> - Fast persistent cognitive memory',
          '  audit                      - Verify cryptographic SHA-256 audit ledger',
          '  clear                      - Clear terminal screen',
          '  help                       - Show this help menu',
          '  exit | quit                - Exit the MCCA interactive shell'
        ].join('\n');

      case 'run':
      case 'task': {
        if (!rest) return 'Error: Goal required. Example: run Create business letter in Word';
        await this.initialize();
        const result = await this.client.submitTask({
          taskId: `shell-task-${Date.now()}`,
          goal: rest,
          maxIterations: 10,
          environment: 'desktop',
          parameters: { targetPath: defaultDocumentPath('mybusinessletter.docx') }
        });
        return [
          `Task Execution${result.simulated ? ' [SIMULATED]' : ''}: ${result.success ? 'SUCCESS' : 'FAILED'}`,
          `Message: ${result.message || ''}`,
          `Iterations: ${result.iterations}`,
          `Artifact: ${result.generatedArtifactPath || 'None'}`
        ].join('\n');
      }

      case 'status': {
        await this.initialize();
        const windows = await this.os.listWindows();
        const active = windows.find(w => w.isFocused);
        const rl = this.loop.getRLEngine().getStats();
        return [
          `OS Status: ${this.os.isReady() ? 'ONLINE' : 'OFFLINE'} (${this.runtime!.simulated ? 'SIMULATED desktop' : `real ${this.os.getPlatform()} desktop`})`,
          `Planner: ${this.loop.getPlanner()?.name ?? (this.runtime!.simulated ? 'scripted demo' : 'none (run mcca setup)')}`,
          `Active Window: "${active ? active.title : 'Desktop Root'}"`,
          `Open Windows: ${windows.length}`,
          `RL Unique States: ${rl.uniqueStates} | Transitions: ${rl.totalTransitions} | Avg Reward: ${rl.averageReward.toFixed(2)}`
        ].join('\n');
      }

      case 'screenshot': {
        await this.initialize();
        const { capture, window } = await this.os.captureActiveWindow();
        return `Captured Window: "${window.title}" | Resolution: ${capture.width}x${capture.height} | pHash: ${capture.pHash || capture.perceptualHash}`;
      }

      case 'vault': {
        const sub = args[0]?.toLowerCase();
        if (sub === 'store') {
          const key = args[1];
          const val = args.slice(2).join(' ');
          if (!key || !val) return 'Usage: vault store <key> <secret>';
          this.vault.storeSecret(key, val);
          return `Secret "${key}" encrypted and stored in AES-256-GCM vault.`;
        } else if (sub === 'list') {
          const count = this.vault.getSecretCount();
          return `Vault contains ${count} secret(s).`;
        }
        return 'Usage: vault store <key> <val> | vault list';
      }

      case 'rag': {
        const sub = args[0]?.toLowerCase();
        if (sub === 'ingest') {
          const id = args[1] || 'manual-1';
          const content = args.slice(2).join(' ');
          if (!content) return 'Usage: rag ingest <id> <text>';
          const chunks = await this.rag.ingestManual(id, id, content);
          return `Ingested ${chunks} chunk(s) into RAG index. Total index size: ${this.rag.getIndexedChunkCount()}.`;
        } else if (sub === 'query') {
          const query = args.slice(1).join(' ');
          if (!query) return 'Usage: rag query <query text>';
          const res = await this.rag.queryManual(query);
          if (res.length === 0) return 'No procedural matches found.';
          return `Match: "${res[0].chunk.section}" (Score: ${res[0].score.toFixed(3)}, ${res[0].method} search)\nSteps: ${res[0].extractedSOPSteps.join('; ')}`;
        }
        return 'Usage: rag ingest <id> <text> | rag query <query>';
      }

      case 'memory': {
        const sub = args[0]?.toLowerCase();
        if (sub === 'learn') {
          const key = args[1];
          const content = args.slice(2).join(' ');
          if (!key || !content) return 'Usage: memory learn <key> <content>';
          await this.memoryStore.learn({ key, namespace: 'user_knowledge', content, importance: 0.8 });
          return `Learned memory [${key}] with importance 0.8.`;
        } else if (sub === 'recall' || sub === 'remember') {
          const query = args.slice(1).join(' ');
          if (!query) return 'Usage: memory recall <key or query>';
          const exact = await this.memoryStore.remember(query);
          if (exact) {
            return `Recalled [${exact.key}] (Access count: ${exact.accessCount}): ${exact.content}`;
          }
          const matches = await this.memoryStore.rememberQuery(query, { limit: 3 });
          if (matches.length === 0) return `No memories found matching "${query}".`;
          return matches.map(m => `[${m.key}] (Score: ${m.score.toFixed(2)}): ${m.content}`).join('\n');
        } else if (sub === 'forget') {
          const count = await this.memoryStore.forgetDecayed(0.15);
          return `Cognitive decay executed: forgot ${count} expired or decayed memory entry(ies).`;
        } else if (sub === 'delete') {
          const key = args[1];
          if (!key) return 'Usage: memory delete <key>';
          const ok = await this.memoryStore.delete(key);
          return ok ? `Deleted memory [${key}].` : `Memory [${key}] not found.`;
        } else if (sub === 'count') {
          const count = await this.memoryStore.count();
          return `Total persistent memories: ${count}`;
        }
        return 'Usage: memory learn <key> <content> | memory recall <query> | memory forget | memory delete <key> | memory count';
      }

      case 'observe': {
        const sub = args[0]?.toLowerCase();
        if (sub === 'approve') {
          this.observationEngine.grantApproval();
          return 'Human consent GRANTED for multi-screen observational learning.';
        } else if (sub === 'deny') {
          this.observationEngine.denyApproval();
          return 'Human consent DENIED. Observation halted.';
        } else if (sub === 'run' || sub === 'play') {
          const res = this.observationEngine.clickRun();
          return `[Mini Dialog] Mode: ${res.mode} | ${res.message}`;
        } else if (sub === 'pause') {
          const res = this.observationEngine.clickPause();
          return `[Mini Dialog] Mode: ${res.mode} | ${res.message}`;
        } else if (sub === 'stop') {
          const res = await this.observationEngine.clickStop();
          return `[Mini Dialog] Mode: ${res.mode} | ${res.message}`;
        } else {
          const state = this.observationEngine.getDialogState();
          return [
            `Observation Mode: ${state.mode} | Consent: ${state.approvalStatus}`,
            `Active Session: ${state.activeSessionId || 'None'} | Recorded Actions: ${state.recordedActionsCount}`,
            `Connected Screens: ${state.activeDisplays.map(d => `${d.name} (${d.resolution})`).join(', ')}`,
            'Commands: observe approve | observe run | observe pause | observe stop'
          ].join('\n');
        }
      }

      case 'record': {
        const sub = args[0]?.toLowerCase();
        if (sub === 'start') {
          const name = args.slice(1).join(' ') || 'Shadow Session';
          const id = this.recorder.startSession(name);
          return `Started shadow demonstration session: "${id}" (${name}).`;
        } else if (sub === 'stop') {
          if (!this.recorder.isRecording()) return 'No active demonstration session to stop.';
          const session = this.recorder.stopSession();
          const sop = this.recorder.compileToSOP(session);
          return `Stopped session "${session.id}". Captured ${session.totalActions} actions -> Compiled ${sop.length} Golden SOP steps.`;
        }
        return 'Usage: record start <name> | record stop';
      }

      case 'audit': {
        const ledger = this.audit.getLedger();
        const valid = this.audit.verifyIntegrity();
        const lastHash = ledger[ledger.length - 1]?.hash || 'NONE';
        return `Audit Ledger: ${ledger.length} entries (this session) | Hash chain + Ed25519 signatures: ${valid ? 'VERIFIED (PASS)' : 'CORRUPTED'} | Head: ${lastHash}`;
      }

      case 'exit':
      case 'quit':
        return 'EXIT';

      default:
        return `Unknown command "${cmd}". Type "help" for available commands.`;
    }
  }

  public async startInteractiveREPL(): Promise<void> {
    await this.initialize();
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: 'mcca> '
    });
    this.rl = rl;
    if (this.runtime!.simulated) console.log(SIMULATION_BANNER);

    console.log('================================================================');
    console.log('  MCCA Interactive Command Shell - Type "help" for instructions ');
    console.log('================================================================\n');

    rl.prompt();

    rl.on('line', async (line) => {
      const output = await this.executeLine(line);
      if (output === 'EXIT') {
        rl.close();
        return;
      }
      if (output) {
        console.log(output);
      }
      rl.prompt();
    });

    rl.on('close', () => {
      console.log('\nMCCA Shell terminated.');
      process.exit(0);
    });
  }
}
