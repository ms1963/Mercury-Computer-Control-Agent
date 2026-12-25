import type { IOSController } from '../os/IOSController.ts';
import { isSimulatedController } from '../os/IOSController.ts';
import { AuditLogger } from '../safety/AuditLogger.ts';
import type { ExecutionLoop } from '../orchestrator/ExecutionLoop.ts';
import { CredentialVault } from '../safety/vault/CredentialVault.ts';
import { DisplayManager } from '../os/display/DisplayManager.ts';
import { ReinforcementLearningEngine } from '../learning/ReinforcementLearningEngine.ts';
import { ObservationalLearningEngine, type UserApprovalStatus, type ObservationDialogMode } from '../learning/observation/ObservationalLearningEngine.ts';
import { FastPersistentMemoryStore, type MemoryEntry } from '../learning/storage/FastPersistentMemoryStore.ts';
import { InteractiveUserDemoRecorder, type DemoRecordOptions, type UserDemonstrationClarification } from '../learning/multimodal/InteractiveUserDemoRecorder.ts';
import type { EnterpriseSafetyGuardrailsEngine, UserApprovalHandler } from '../safety/guardrails/EnterpriseSafetyGuardrailsEngine.ts';
import { createAgentRuntime, type AgentRuntime, type AgentRuntimeOptions } from '../runtime/AgentRuntime.ts';
import { MCCA_VERSION } from '../version.ts';
import type { TaskContext, TaskEvent, TaskResult } from '../types/task.ts';
import type { GuidanceCommand, GuidanceLoop } from '../guide/GuidanceLoop.ts';

export interface MCCAAgentOptions extends Omit<AgentRuntimeOptions, 'audit'> {
  displays?: DisplayManager;
  memoryDbPath?: string;
  /** Persist the signed audit log to ~/.mcca/audit (default false: in-memory). */
  persistAudit?: boolean;
}

/**
 * MCCAAgent is the library facade: task execution, observational learning, memory, vault and audit.
 * By default it controls the REAL desktop of the current platform (initialize() fails with a clear
 * message if that is not possible). Pass { simulate: true } for the simulated desktop; results are
 * then marked `simulated: true`.
 */
export class MCCAAgent {
  private options: MCCAAgentOptions;
  private runtime: AgentRuntime | null = null;
  private initializing: Promise<AgentRuntime> | null = null;
  private approvalHandler?: UserApprovalHandler;
  private audit: AuditLogger;
  private vault: CredentialVault;
  private rlEngine: ReinforcementLearningEngine;
  private displayManager: DisplayManager;
  private observationEngine: ObservationalLearningEngine;
  private memoryStore: FastPersistentMemoryStore;
  private demoRecorder: InteractiveUserDemoRecorder;

  /** Accepts options, or (legacy) a controller instance as first argument. */
  constructor(optionsOrOs?: MCCAAgentOptions | IOSController, displays?: DisplayManager, memoryDbPath?: string) {
    const isController = !!optionsOrOs && typeof (optionsOrOs as IOSController).executeAction === 'function';
    this.options = isController
      ? { os: optionsOrOs as IOSController, displays, memoryDbPath }
      : { displays, memoryDbPath, ...((optionsOrOs as MCCAAgentOptions) || {}) };
    this.approvalHandler = this.options.approvalHandler;
    this.audit = this.options.persistAudit ? AuditLogger.persistent() : new AuditLogger();
    this.vault = new CredentialVault();
    this.rlEngine = new ReinforcementLearningEngine();
    this.displayManager = this.options.displays || new DisplayManager();
    this.memoryStore = new FastPersistentMemoryStore(this.options.memoryDbPath);
    this.observationEngine = new ObservationalLearningEngine(this.displayManager, this.rlEngine);
    this.demoRecorder = new InteractiveUserDemoRecorder({ memoryStore: this.memoryStore });
  }

  /** Starts the desktop controller (real or simulated) and the memory store. */
  public async initialize(): Promise<void> {
    await this.ensureRuntime();
    await this.memoryStore.initialize();
  }

  private async ensureRuntime(): Promise<AgentRuntime> {
    if (this.runtime) return this.runtime;
    if (!this.initializing) {
      this.initializing = createAgentRuntime({
        ...this.options,
        audit: this.audit,
        rlEngine: this.rlEngine, // shared with observational learning
        approvalHandler: this.approvalHandler,
        // A display layout passed to the facade is also used to place guidance labels per monitor.
        guidance: this.options.displays ? { displays: this.options.displays, ...this.options.guidance } : this.options.guidance,
      }).then((rt) => {
        this.runtime = rt;
        return rt;
      });
      this.initializing.catch(() => { this.initializing = null; });
    }
    return this.initializing;
  }

  private requireRuntime(): AgentRuntime {
    if (!this.runtime) throw new Error('MCCAAgent is not initialized. Call await agent.initialize() first.');
    return this.runtime;
  }

  public isSimulated(): boolean {
    return this.runtime ? this.runtime.simulated : !!this.options.simulate || (!!this.options.os && isSimulatedController(this.options.os));
  }

  /* -------------------------------------------------------------------------- */
  /*                          Autonomous Task Execution                         */
  /* -------------------------------------------------------------------------- */

  public async submitTask(context: TaskContext): Promise<TaskResult> {
    const rt = await this.ensureRuntime();
    rt.killSwitch.reset(); // a stop ends one task, not the agent
    return rt.client.submitTask(context);
  }

  /* -------------------------------------------------------------------------- */
  /*                            On-Screen Guidance                              */
  /* -------------------------------------------------------------------------- */

  /**
   * Guides the USER through a goal: MCCA highlights the next control on the real screen and shows a short
   * instruction; the user clicks and types. MCCA never sends input in this mode.
   */
  public async guide(
    goal: string,
    opts: { maxSteps?: number; stepTimeoutMs?: number; taskId?: string; onEvent?: (e: TaskEvent) => void } = {}
  ): Promise<TaskResult> {
    const rt = await this.ensureRuntime();
    rt.killSwitch.reset();
    return rt.guide.guide(
      { taskId: opts.taskId ?? `guide-${Date.now()}`, goal, maxIterations: opts.maxSteps ?? 25, environment: 'desktop' },
      opts.onEvent,
      { stepTimeoutMs: opts.stepTimeoutMs }
    );
  }

  /** Manual control for a running guidance session: 'next', 'repeat' or 'quit'. Returns false when none runs. */
  public guideCommand(cmd: GuidanceCommand): boolean {
    return this.runtime?.guide.command(cmd) ?? false;
  }

  public getGuidanceLoop(): GuidanceLoop {
    return this.requireRuntime().guide;
  }

  /* -------------------------------------------------------------------------- */
  /*                      Interactive Video Demonstration Mode                  */
  /* -------------------------------------------------------------------------- */

  public getDemoRecorder(): InteractiveUserDemoRecorder {
    return this.demoRecorder;
  }

  public startDemoMode(options?: DemoRecordOptions) {
    return this.demoRecorder.pressRecord(options);
  }

  public pauseDemoMode() {
    return this.demoRecorder.pressPause();
  }

  public stopDemoMode() {
    return this.demoRecorder.pressStop();
  }

  public async specifyDemonstration(clarification: UserDemonstrationClarification) {
    return this.demoRecorder.specifyDemonstration(clarification);
  }

  /* -------------------------------------------------------------------------- */
  /*                Enterprise Safety Guardrails & User Approval                */
  /* -------------------------------------------------------------------------- */

  public getGuardrailsEngine(): EnterpriseSafetyGuardrailsEngine {
    return this.requireRuntime().validator.getGuardrailsEngine();
  }

  public setApprovalHandler(handler: UserApprovalHandler): void {
    this.approvalHandler = handler;
    this.runtime?.validator.getGuardrailsEngine().setApprovalHandler(handler);
  }

  /* -------------------------------------------------------------------------- */
  /*                      Observational Learning & Mini Dialog                  */
  /* -------------------------------------------------------------------------- */

  public getObservationEngine(): ObservationalLearningEngine {
    return this.observationEngine;
  }

  public getApprovalStatus(): UserApprovalStatus {
    return this.observationEngine.getApprovalStatus();
  }

  public grantObservationApproval(): void {
    this.observationEngine.grantApproval();
  }

  public denyObservationApproval(): void {
    this.observationEngine.denyApproval();
  }

  public revokeObservationApproval(): void {
    this.observationEngine.revokeApproval();
  }

  public dialogRun(): { mode: ObservationDialogMode; message: string } {
    return this.observationEngine.clickRun();
  }

  public dialogPause(): { mode: ObservationDialogMode; message: string } {
    return this.observationEngine.clickPause();
  }

  public async dialogStop() {
    return this.observationEngine.clickStop();
  }

  public getDialogState() {
    return this.observationEngine.getDialogState();
  }

  /* -------------------------------------------------------------------------- */
  /*                 Fast Persistent Cognitive Memory Store                     */
  /* -------------------------------------------------------------------------- */

  public getMemoryStore(): FastPersistentMemoryStore {
    return this.memoryStore;
  }

  public async learn(entry: MemoryEntry): Promise<void> {
    await this.memoryStore.learn(entry);
  }

  public async remember(key: string): Promise<MemoryEntry | null> {
    return this.memoryStore.remember(key);
  }

  public async forgetDecayed(threshold: number = 0.15): Promise<number> {
    return this.memoryStore.forgetDecayed(threshold);
  }

  public async deleteMemory(key: string): Promise<boolean> {
    return this.memoryStore.delete(key);
  }

  /* -------------------------------------------------------------------------- */
  /*                         System Telemetry & Audit                           */
  /* -------------------------------------------------------------------------- */

  public async getSystemStatus() {
    const rt = await this.ensureRuntime();
    const windows = await rt.os.listWindows();
    const active = windows.find(w => w.isFocused);
    const rlStats = this.rlEngine.getStats();
    const displays = this.displayManager.getDisplays();
    const memoryCount = await this.memoryStore.count();

    return {
      agent: 'Mercury Computer Control Agent (MCCA)',
      version: MCCA_VERSION,
      platform: rt.os.getPlatform(),
      simulated: rt.simulated,
      planner: rt.loop.getPlanner()?.name ?? (rt.simulated ? 'scripted-demo' : 'none (not configured)'),
      osOnline: rt.os.isReady(),
      activeWindow: active ? active.title : 'Desktop Root',
      openWindowsCount: windows.length,
      connectedMonitorsCount: displays.length,
      demoRecorderState: this.demoRecorder.getState(),
      observationMode: this.observationEngine.getDialogMode(),
      observationApproval: this.observationEngine.getApprovalStatus(),
      persistentMemoriesCount: memoryCount,
      rlStats,
      auditBlocksCount: this.audit.getLedger().length,
      auditIntegrityVerified: this.audit.verifyIntegrity()
    };
  }

  public getAuditLogger(): AuditLogger {
    return this.audit;
  }

  public getVault(): CredentialVault {
    return this.vault;
  }

  public getDisplayManager(): DisplayManager {
    return this.displayManager;
  }

  public getOS(): IOSController {
    return this.requireRuntime().os;
  }

  public getExecutionLoop(): ExecutionLoop {
    return this.requireRuntime().loop;
  }

  public getKillSwitch() {
    return this.requireRuntime().killSwitch;
  }
}
