import { VirtualOSController } from '../os/VirtualOSController.ts';
import { ScreenCapturer } from '../perception/ScreenCapturer.ts';
import { VisualGrounder, DefaultVLMProvider } from '../perception/VisualGrounder.ts';
import { ActionValidator } from '../safety/ActionValidator.ts';
import { EmergencyKillSwitch } from '../safety/EmergencyKillSwitch.ts';
import { AuditLogger } from '../safety/AuditLogger.ts';
import { ExecutionLoop } from '../orchestrator/ExecutionLoop.ts';
import { MercuryAgentClient } from '../integration/MercuryAgentClient.ts';
import { CredentialVault } from '../safety/vault/CredentialVault.ts';
import { DisplayManager } from '../os/display/DisplayManager.ts';
import { ObservationalLearningEngine, type UserApprovalStatus, type ObservationDialogMode } from '../learning/observation/ObservationalLearningEngine.ts';
import { FastPersistentMemoryStore, type MemoryEntry } from '../learning/storage/FastPersistentMemoryStore.ts';
import { InteractiveUserDemoRecorder, type DemoRecordOptions, type UserDemonstrationClarification } from '../learning/multimodal/InteractiveUserDemoRecorder.ts';
import { EnterpriseSafetyGuardrailsEngine, type UserApprovalHandler } from '../safety/guardrails/EnterpriseSafetyGuardrailsEngine.ts';
import type { TaskContext, TaskResult } from '../types/task.ts';

/**
 * MCCAAgent is the primary enterprise facade for the Mercury Computer Control Agent.
 * It coordinates autonomous task execution, interactive video demonstration mode,
 * multi-screen observational learning, enterprise safety guardrails & PII protection,
 * fast persistent cognitive memory, user consent governance, and cryptographic audit logging.
 */
export class MCCAAgent {
  private os: VirtualOSController;
  private capturer: ScreenCapturer;
  private grounder: VisualGrounder;
  private validator: ActionValidator;
  private killSwitch: EmergencyKillSwitch;
  private audit: AuditLogger;
  private vault: CredentialVault;
  private loop: ExecutionLoop;
  private client: MercuryAgentClient;
  private displayManager: DisplayManager;
  private observationEngine: ObservationalLearningEngine;
  private memoryStore: FastPersistentMemoryStore;
  private demoRecorder: InteractiveUserDemoRecorder;

  constructor(os?: VirtualOSController, displays?: DisplayManager, memoryDbPath?: string) {
    this.os = os || new VirtualOSController();
    this.capturer = new ScreenCapturer(this.os);
    this.grounder = new VisualGrounder(new DefaultVLMProvider());
    this.validator = new ActionValidator();
    this.killSwitch = new EmergencyKillSwitch();
    this.audit = new AuditLogger();
    this.vault = new CredentialVault();
    this.displayManager = displays || new DisplayManager();
    this.memoryStore = new FastPersistentMemoryStore(memoryDbPath);

    this.loop = new ExecutionLoop(
      this.os,
      this.grounder,
      this.capturer,
      this.validator,
      this.killSwitch,
      this.audit
    );
    this.client = new MercuryAgentClient(this.loop);
    this.observationEngine = new ObservationalLearningEngine(
      this.displayManager,
      this.loop.getRLEngine()
    );
    this.demoRecorder = new InteractiveUserDemoRecorder({
      memoryStore: this.memoryStore,
    });
  }

  public async initialize(): Promise<void> {
    await this.os.initialize();
    await this.memoryStore.initialize();
  }

  /* -------------------------------------------------------------------------- */
  /*                          Autonomous Task Execution                         */
  /* -------------------------------------------------------------------------- */

  public async submitTask(context: TaskContext): Promise<TaskResult> {
    return this.client.submitTask(context);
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
    return this.validator.getGuardrailsEngine();
  }

  public setApprovalHandler(handler: UserApprovalHandler): void {
    this.validator.getGuardrailsEngine().setApprovalHandler(handler);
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
    const windows = await this.os.listWindows();
    const active = windows.find(w => w.isFocused);
    const rlStats = this.loop.getRLEngine().getStats();
    const displays = this.displayManager.getDisplays();
    const memoryCount = await this.memoryStore.count();

    return {
      agent: 'Mercury Computer Control Agent (MCCA)',
      version: '0.1.1',
      osOnline: true,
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

  public getOS(): VirtualOSController {
    return this.os;
  }

  public getExecutionLoop(): ExecutionLoop {
    return this.loop;
  }
}
