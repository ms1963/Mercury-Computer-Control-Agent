import { defaultDocumentPath, mccaPath } from '../config/paths.ts';
import { DocVectorStore } from '../learning/embeddings/DocVectorStore.ts';
import { FastPersistentMemoryStore } from '../learning/storage/FastPersistentMemoryStore.ts';
import * as readline from 'node:readline';
import type { IOSController } from '../os/IOSController.ts';
import { AuditLogger } from '../safety/AuditLogger.ts';
import type { ExecutionLoop } from '../orchestrator/ExecutionLoop.ts';
import type { MercuryAgentClient } from '../integration/MercuryAgentClient.ts';
import { CredentialVault } from '../safety/vault/CredentialVault.ts';
import { DocRAGRetriever } from '../learning/multimodal/DocRAGRetriever.ts';
import { OpenAICompatibleEmbeddings } from '../learning/embeddings/EmbeddingProvider.ts';
import { ReinforcementLearningEngine } from '../learning/ReinforcementLearningEngine.ts';
import { createAgentRuntime, type AgentRuntime } from '../runtime/AgentRuntime.ts';
import type { UserApprovalRequest } from '../safety/guardrails/EnterpriseSafetyGuardrailsEngine.ts';

import type { TaskResult } from '../types/task.ts';
import { PRINTED_EVENTS } from './commands/CliArgs.ts';

export interface MCCAShellOptions {
  /** Use the simulated desktop (default false: real desktop). */
  simulate?: boolean;
  /** Pre-built controller (tests). */
  os?: IOSController;
  /** Persist the signed audit log and the encrypted vault in ~/.mcca (default false: in-memory). */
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
  private rlEngine = new ReinforcementLearningEngine();
  private memoryStore: FastPersistentMemoryStore;
  private rl: readline.Interface | null = null;
  private memoryReady: Promise<void>;
  private taskRunning = false;

  constructor(optionsOrOs?: MCCAShellOptions | IOSController) {
    this.options = optionsOrOs && typeof (optionsOrOs as IOSController).executeAction === 'function'
      ? { os: optionsOrOs as IOSController }
      : ((optionsOrOs as MCCAShellOptions) || {});
    this.audit = this.options.persistAudit ? AuditLogger.persistent() : new AuditLogger();
    this.vault = new CredentialVault(undefined, this.options.persistAudit ? mccaPath('vault.json') : undefined);
    let store: DocVectorStore | null = null;
    try {
      store = new DocVectorStore();
    } catch (err) {
      console.warn(`[MCCA] Document index is NOT persistent: ${(err as Error).message}`);
    }
    this.rag = new DocRAGRetriever({ embeddings: OpenAICompatibleEmbeddings.fromEnv(), store });
    this.memoryStore = new FastPersistentMemoryStore();
    this.memoryReady = this.memoryStore.initialize();
    this.memoryReady.catch(() => {}); // reported by the first `memory` command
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
          '  run <goal>                 - Execute a desktop goal (Ctrl+C stops it)',
          '  status                     - Active window, planner and learning statistics',
          '  screenshot                 - Capture the active window and show its size and hash',
          '  vault store <key> <secret> - Store a secret in the AES-256-GCM vault',
          '  vault list                 - List the names of stored secrets',
          '  vault delete <key>         - Delete a stored secret',
          '  rag ingest <id> <text>     - Add manual text to the procedure index',
          '  rag query <text>           - Search the procedure index',
          '  memory <learn|recall|forget|delete|count> - Persistent memory',
          '  audit                      - Verify the signed audit log of this session',
          '  clear                      - Clear the terminal',
          '  help                       - Show this help',
          '  exit | quit                - Leave the shell',
          '',
          'Learning by demonstration runs outside the shell: mcca observe record'
        ].join('\n');

      case 'run':
      case 'task': {
        if (!rest) return 'Error: Goal required. Example: run Create business letter in Word';
        await this.initialize();
        const runtime = this.runtime!;
        runtime.killSwitch.reset();
        this.taskRunning = true;
        let result: TaskResult;
        try {
          result = await this.client.submitTask({
            taskId: `shell-task-${Date.now()}`,
            goal: rest,
            maxIterations: 25,
            environment: 'desktop',
            parameters: runtime.simulated ? { targetPath: defaultDocumentPath('mybusinessletter.docx') } : {},
          });
        } finally {
          this.taskRunning = false;
        }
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
          const names = this.vault.listKeys();
          return `Vault contains ${names.length} secret(s)${names.length ? `: ${names.join(', ')}` : ''}.`;
        } else if (sub === 'delete') {
          if (!args[1]) return 'Usage: vault delete <key>';
          return this.vault.deleteSecret(args[1]) ? `Secret "${args[1]}" deleted.` : `Secret "${args[1]}" not found.`;
        }
        return 'Usage: vault store <key> <secret> | vault list | vault delete <key>';
      }

      case 'rag': {
        const sub = args[0]?.toLowerCase();
        if (sub === 'ingest') {
          const id = args[1] || 'manual-1';
          const content = args.slice(2).join(' ');
          if (!content) return 'Usage: rag ingest <id> <text>';
          const chunks = await this.rag.ingestManual(id, id, content);
          const err = this.rag.getLastError();
          const where = this.rag.getStore() ? ` Stored in ${this.rag.getStore()!.dbPath}.` : ' Not persisted.';
          return `Ingested ${chunks} chunk(s) into RAG index. Total index size: ${this.rag.getIndexedChunkCount()}.${where}${err ? `\nEmbedding failed (${err}); lexical search will be used until it succeeds.` : ''}`;
        } else if (sub === 'query') {
          const query = args.slice(1).join(' ');
          if (!query) return 'Usage: rag query <query text>';
          const res = await this.rag.queryManual(query);
          const err = this.rag.getLastError();
          const note = err ? `\nEmbedding failed (${err}); results are from LEXICAL (TF-IDF) search.` : '';
          if (res.length === 0) return `No procedural matches found.${note}`;
          return `Match: "${res[0].chunk.section}" (Score: ${res[0].score.toFixed(3)}, ${res[0].method} search)\nSteps: ${res[0].extractedSOPSteps.join('; ')}${note}`;
        }
        return 'Usage: rag ingest <id> <text> | rag query <query>';
      }

      case 'memory': {
        await this.memoryReady;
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

      case 'observe':
      case 'record':
        return 'Demonstrations are recorded from your real mouse and keyboard with: mcca observe record';

      case 'clear':
        return '\x1Bc';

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
    this.client.onEvent((event) => {
      if (PRINTED_EVENTS.has(event.eventType)) console.log(`  - ${event.description}`);
    });

    console.log(`MCCA interactive shell. Desktop: ${this.os.getPlatform()}. Type "help" for commands.\n`);
    rl.prompt();

    // Commands run strictly one after the other, also when several lines are pasted or piped in.
    let queue: Promise<void> = Promise.resolve();
    let closing = false;
    rl.on('line', (line) => {
      queue = queue.then(async () => {
        if (closing) return;
        try {
          const output = await this.executeLine(line);
          if (output === 'EXIT') {
            closing = true;
            rl.close();
            return;
          }
          if (output) console.log(output);
        } catch (err) {
          console.error(`Error: ${(err as Error).message}`);
        }
        if (!closing) rl.prompt();
      });
    });

    // readline swallows Ctrl+C on a terminal: stop a running task first, leave the shell otherwise.
    rl.on('SIGINT', () => {
      if (this.taskRunning) this.runtime!.killSwitch.triggerKill('Ctrl+C in the MCCA shell');
      else rl.close();
    });

    rl.on('close', () => {
      queue.finally(() => process.exit(process.exitCode ?? 0));
    });
  }
}
