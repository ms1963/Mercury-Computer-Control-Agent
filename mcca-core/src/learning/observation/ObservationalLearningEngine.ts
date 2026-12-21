import { DisplayManager, type DisplayInfo, type NormalizedPoint } from '../../os/display/DisplayManager.ts';
import { ReinforcementLearningEngine } from '../ReinforcementLearningEngine.ts';
import { DocRAGRetriever } from '../multimodal/DocRAGRetriever.ts';
import type { ActionPrimitive } from '../../types/action.ts';
import type { SOPStep } from '../../types/task.ts';

export type UserApprovalStatus = 'PENDING' | 'GRANTED' | 'DENIED' | 'REVOKED';
export type ObservationDialogMode = 'IDLE' | 'AWAITING_APPROVAL' | 'OBSERVING' | 'PAUSED' | 'STOPPED';

export interface ScreenObservationSnapshot {
  displayId: string;
  displayName: string;
  resolution: { width: number; height: number };
  windowTitle: string;
  pHash: string;
  timestamp: number;
}

export interface MultiScreenActionRecord {
  id: string;
  timestamp: number;
  displayId: string;
  normalizedPoint?: { u: number; v: number };
  globalPoint?: { x: number; y: number };
  action: ActionPrimitive;
  windowTitle: string;
  activeDisplays: ScreenObservationSnapshot[];
  notes?: string;
}

export interface ObservationalSession {
  id: string;
  startedAt: number;
  pausedAt?: number;
  resumedAt?: number;
  stoppedAt?: number;
  totalDurationMs: number;
  records: MultiScreenActionRecord[];
  monitorsObserved: string[];
}

export interface IncrementalLearningResult {
  sessionId: string;
  compiledSOP: SOPStep[];
  rlTransitionsLearned: number;
  proceduralChunksIngested: number;
  totalScreensObserved: number;
  summary: string;
}

/**
 * ObservationalLearningEngine observes human operators across multiple monitors,
 * strictly enforces explicit human consent, supports a Run/Pause/Stop mini dialog control,
 * and incrementally feeds learned behaviors into MCCA's RL engine and procedural RAG.
 */
export class ObservationalLearningEngine {
  private approvalStatus: UserApprovalStatus = 'PENDING';
  private dialogMode: ObservationDialogMode = 'IDLE';
  private displayManager: DisplayManager;
  private rlEngine: ReinforcementLearningEngine;
  private rag: DocRAGRetriever;

  private currentSession: ObservationalSession | null = null;
  private sessionHistory: ObservationalSession[] = [];
  private learnedSOPs: Map<string, SOPStep[]> = new Map();

  constructor(
    displayManager?: DisplayManager,
    rlEngine?: ReinforcementLearningEngine,
    rag?: DocRAGRetriever
  ) {
    this.displayManager = displayManager || new DisplayManager([
      {
        id: 'display-1',
        name: 'Primary Workplace Monitor',
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        scaleFactor: 1.0,
        isPrimary: true,
        orientation: 'landscape'
      },
      {
        id: 'display-2',
        name: 'Secondary Productivity Monitor',
        bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
        workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
        scaleFactor: 1.0,
        isPrimary: false,
        orientation: 'landscape'
      }
    ]);
    this.rlEngine = rlEngine || new ReinforcementLearningEngine();
    this.rag = rag || new DocRAGRetriever();
  }

  /* -------------------------------------------------------------------------- */
  /*                           User Approval Protocol                           */
  /* -------------------------------------------------------------------------- */

  public getApprovalStatus(): UserApprovalStatus {
    return this.approvalStatus;
  }

  public grantApproval(): void {
    this.approvalStatus = 'GRANTED';
    if (this.dialogMode === 'AWAITING_APPROVAL') {
      this.clickRun();
    }
  }

  public denyApproval(): void {
    this.approvalStatus = 'DENIED';
    this.dialogMode = 'IDLE';
    this.stopCurrentSessionInternal();
  }

  public revokeApproval(): void {
    this.approvalStatus = 'REVOKED';
    this.dialogMode = 'IDLE';
    this.stopCurrentSessionInternal();
  }

  public isApproved(): boolean {
    return this.approvalStatus === 'GRANTED';
  }

  /* -------------------------------------------------------------------------- */
  /*                          Mini Dialog Window Controls                       */
  /* -------------------------------------------------------------------------- */

  public getDialogMode(): ObservationDialogMode {
    return this.dialogMode;
  }

  public getDialogState() {
    return {
      mode: this.dialogMode,
      approvalStatus: this.approvalStatus,
      isObserving: this.dialogMode === 'OBSERVING',
      isPaused: this.dialogMode === 'PAUSED',
      isStopped: this.dialogMode === 'STOPPED' || this.dialogMode === 'IDLE',
      activeSessionId: this.currentSession?.id || null,
      recordedActionsCount: this.currentSession?.records.length || 0,
      activeDisplays: this.displayManager.getDisplays().map(d => ({
        id: d.id,
        name: d.name,
        resolution: `${d.bounds.width}x${d.bounds.height}`,
        isPrimary: d.isPrimary
      }))
    };
  }

  /**
   * Run / Play Button: Starts or restarts active observation.
   * If approval is not granted, requests consent first.
   */
  public clickRun(): { mode: ObservationDialogMode; message: string } {
    if (!this.isApproved()) {
      this.dialogMode = 'AWAITING_APPROVAL';
      return {
        mode: 'AWAITING_APPROVAL',
        message: 'Observation requires explicit human user approval before monitoring screens.'
      };
    }

    if (this.dialogMode === 'PAUSED' && this.currentSession) {
      this.dialogMode = 'OBSERVING';
      this.currentSession.resumedAt = Date.now();
      return {
        mode: 'OBSERVING',
        message: `Resumed active screen observation on session "${this.currentSession.id}".`
      };
    }

    // Start or restart a fresh session
    const sessionId = `obs-session-${Date.now()}`;
    const displays = this.displayManager.getDisplays().map(d => d.id);
    this.currentSession = {
      id: sessionId,
      startedAt: Date.now(),
      totalDurationMs: 0,
      records: [],
      monitorsObserved: displays
    };
    this.dialogMode = 'OBSERVING';

    return {
      mode: 'OBSERVING',
      message: `Started observing ${displays.length} monitor(s) in session "${sessionId}".`
    };
  }

  /**
   * Pause Button: Toggles between PAUSED and OBSERVING.
   * If active, pauses observation. If already paused, resumes observation.
   */
  public clickPause(): { mode: ObservationDialogMode; message: string } {
    if (this.dialogMode === 'OBSERVING') {
      this.dialogMode = 'PAUSED';
      if (this.currentSession) {
        this.currentSession.pausedAt = Date.now();
      }
      return {
        mode: 'PAUSED',
        message: 'Observation paused by user. Screen and action recording suspended.'
      };
    }

    if (this.dialogMode === 'PAUSED') {
      return this.clickRun();
    }

    return {
      mode: this.dialogMode,
      message: `Pause ignored: Agent is currently ${this.dialogMode}.`
    };
  }

  /**
   * Stop Button: Halts observation and triggers incremental learning.
   */
  public async clickStop(): Promise<{
    mode: ObservationDialogMode;
    learningResult?: IncrementalLearningResult;
    message: string;
  }> {
    if (!this.currentSession) {
      this.dialogMode = 'STOPPED';
      return {
        mode: 'STOPPED',
        message: 'Observation stopped. No active session to synthesize.'
      };
    }

    const session = this.stopCurrentSessionInternal();
    this.dialogMode = 'STOPPED';

    // Incrementally synthesize and leverage what was learned
    const learningResult = await this.synthesizeIncrementalLearning(session);

    return {
      mode: 'STOPPED',
      learningResult,
      message: `Observation stopped. Synthesized ${learningResult.compiledSOP.length} Golden SOP steps from ${learningResult.totalScreensObserved} screen(s).`
    };
  }

  private stopCurrentSessionInternal(): ObservationalSession | null {
    if (!this.currentSession) return null;
    const session = this.currentSession;
    session.stoppedAt = Date.now();
    session.totalDurationMs = session.stoppedAt - session.startedAt;
    this.sessionHistory.push(session);
    this.currentSession = null;
    return session;
  }

  /* -------------------------------------------------------------------------- */
  /*                         Multi-Screen Observation Recording                 */
  /* -------------------------------------------------------------------------- */

  /**
   * Records a user interaction event across connected displays.
   */
  public observeUserAction(
    action: ActionPrimitive,
    displayId: string,
    windowTitle: string,
    rawCoordinates?: { x: number; y: number },
    pHash: string = '24bb669edb4b8e70',
    notes?: string
  ): boolean {
    if (this.dialogMode !== 'OBSERVING' || !this.currentSession) {
      return false; // Silently ignore if not actively observing
    }

    const displays = this.displayManager.getDisplays();
    const activeDisplay = displays.find(d => d.id === displayId) || displays[0];

    // Compute normalized [0, 1] points relative to target display
    let normalizedPoint: { u: number; v: number } | undefined;
    if (rawCoordinates && activeDisplay) {
      normalizedPoint = {
        u: Math.max(0, Math.min(1, (rawCoordinates.x - activeDisplay.bounds.x) / activeDisplay.bounds.width)),
        v: Math.max(0, Math.min(1, (rawCoordinates.y - activeDisplay.bounds.y) / activeDisplay.bounds.height))
      };
    }

    // Capture snapshot across all connected monitors
    const screenSnapshots: ScreenObservationSnapshot[] = displays.map(d => ({
      displayId: d.id,
      displayName: d.name,
      resolution: { width: d.bounds.width, height: d.bounds.height },
      windowTitle: d.id === displayId ? windowTitle : 'Background Desktop / Reference Window',
      pHash,
      timestamp: Date.now()
    }));

    const record: MultiScreenActionRecord = {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      displayId,
      normalizedPoint,
      globalPoint: rawCoordinates,
      action,
      windowTitle,
      activeDisplays: screenSnapshots,
      notes
    };

    this.currentSession.records.push(record);
    return true;
  }

  /* -------------------------------------------------------------------------- */
  /*                 Incremental Learning: Compiling & Leveraging               */
  /* -------------------------------------------------------------------------- */

  public async synthesizeIncrementalLearning(
    session: ObservationalSession | null
  ): Promise<IncrementalLearningResult> {
    if (!session || session.records.length === 0) {
      return {
        sessionId: session?.id || 'none',
        compiledSOP: [],
        rlTransitionsLearned: 0,
        proceduralChunksIngested: 0,
        totalScreensObserved: this.displayManager.getDisplays().length,
        summary: 'No user interactions recorded.'
      };
    }

    const compiledSOP: SOPStep[] = [];
    let rlTransitions = 0;
    let previousStateId: string | null = null;

    for (let i = 0; i < session.records.length; i++) {
      const rec = session.records[i];
      const stepIndex = i + 1;

      // 1. Compile into Standardized Golden SOP Step
      const targetDisplay = this.displayManager.getDisplay(rec.displayId);
      const desc = rec.notes || this.describeAction(rec.action, rec.windowTitle, targetDisplay?.name);
      
      const sopStep: SOPStep = {
        id: `sop-${session.id}-step-${stepIndex}`,
        stepIndex,
        action: rec.action,
        expectedAnchorLabel: rec.windowTitle,
        expectedPHash: rec.activeDisplays[0]?.pHash || '0000000000000000',
        description: desc
      };
      compiledSOP.push(sopStep);

      // 2. Register State & Transition in Reinforcement Learning Graph
      const stateId = `state-${rec.displayId}-${rec.windowTitle.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase()}`;
      const stateNode = this.rlEngine.getGraph().registerState({
        stateId,
        appId: rec.windowTitle.split(' ')[0] || 'App',
        windowTitle: rec.windowTitle,
        pHash: rec.activeDisplays[0]?.pHash || '0000000000000000',
        isModal: false
      });

      if (previousStateId) {
        this.rlEngine.recordExperience({
          stateId: previousStateId,
          action: rec.action,
          reward: 1.5, // High positive imitation reward from human demonstration
          nextStateId: stateNode.stateId,
          isTerminal: i === session.records.length - 1
        });
        rlTransitions++;
      }
      previousStateId = stateNode.stateId;
    }

    this.learnedSOPs.set(session.id, compiledSOP);

    // 3. Ingest Golden SOP into DocRAGRetriever for future procedural retrieval
    const sopText = compiledSOP
      .map(s => `${s.stepIndex}. [${s.action.type}] ${s.description} on "${s.expectedAnchorLabel}"`)
      .join('\n');

    const ragContent = `# Learned Procedure from Human Operator (${session.id})\n` +
      `Monitors Observed: ${session.monitorsObserved.join(', ')}\n` +
      `Total Actions: ${session.records.length}\n\n` +
      `### Execution Steps:\n${sopText}`;

    const ingestedChunks = await this.rag.ingestManual(
      `learned-sop-${session.id}`,
      `Human Operator SOP (${session.id})`,
      ragContent
    );

    return {
      sessionId: session.id,
      compiledSOP,
      rlTransitionsLearned: rlTransitions,
      proceduralChunksIngested: ingestedChunks,
      totalScreensObserved: session.monitorsObserved.length,
      summary: `Successfully learned ${compiledSOP.length} procedural steps across ${session.monitorsObserved.length} screens. Updated RL transition graph and indexed into procedural RAG.`
    };
  }

  public getLearnedSOPs(): Map<string, SOPStep[]> {
    return this.learnedSOPs;
  }

  public getDisplayManager(): DisplayManager {
    return this.displayManager;
  }

  public getRLEngine(): ReinforcementLearningEngine {
    return this.rlEngine;
  }

  public getRAG(): DocRAGRetriever {
    return this.rag;
  }

  private describeAction(action: ActionPrimitive, windowTitle: string, displayName?: string): string {
    const screenTag = displayName ? ` on ${displayName}` : '';
    switch (action.type) {
      case 'mouse_click':
        return `Click at (${action.x}, ${action.y})${screenTag} in "${windowTitle}"`;
      case 'key_type_text':
        return `Type text into "${windowTitle}"${screenTag}`;
      case 'key_press':
        return `Press key combination [${(action.modifiers || []).concat(action.key).join('+')}]${screenTag}`;
      default:
        return `Execute ${action.type}${screenTag} in "${windowTitle}"`;
    }
  }
}
