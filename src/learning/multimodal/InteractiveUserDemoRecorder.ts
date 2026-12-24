import type { ActionPrimitive } from '../../types/action.ts';
import type { SOPStep } from '../../types/task.ts';
import type { VideoKeyframe } from './VideoDemoLearner.ts';
import { VideoDemoLearner } from './VideoDemoLearner.ts';
import { IncrementalSkillLearner, type LearnedSkill } from '../IncrementalSkillLearner.ts';
import { ApplicationKnowledgeGraph } from '../ApplicationKnowledgeGraph.ts';
import type { LifelongKnowledgeEngine } from '../LifelongKnowledgeEngine.ts';
import type { FastPersistentMemoryStore } from '../storage/FastPersistentMemoryStore.ts';

export type DemoRecorderState = 
  | 'idle' 
  | 'recording' 
  | 'paused' 
  | 'stopped' 
  | 'clarifying' 
  | 'completed';

export interface RecordedDemoAction {
  timestamp: number;
  relativeTimeMs: number;
  action: ActionPrimitive;
  windowTitle: string;
  pHash?: string;
  notes?: string;
}

export interface VideoArtifact {
  videoId: string;
  /** No video file is encoded by the recorder; keyframes are kept in memory ('raw_frames'). */
  videoPath?: string;
  format: 'mp4' | 'webm' | 'raw_frames';
  fps: number;
  resolution: { width: number; height: number };
  totalDurationMs: number;
  pausedDurationMs: number;
  effectiveRecordingMs: number;
  frameCount: number;
  keyframes: VideoKeyframe[];
}

export interface UserDemonstrationClarification {
  userExplanation: string;
  taskName?: string;
  targetApplication?: string;
  parameterBindings?: Record<string, string>;
  tags?: string[];
}

export interface SynthesizedDemonstration {
  demoId: string;
  title: string;
  clarification: UserDemonstrationClarification;
  videoArtifact: VideoArtifact;
  recordedActions: RecordedDemoAction[];
  synthesizedSOP: SOPStep[];
  learnedSkill?: LearnedSkill;
  graphEdgesAdded: number;
  completedAt: number;
}

export interface DemoStopResult {
  demoId: string;
  videoArtifact: VideoArtifact;
  recordedActionsCount: number;
  clarificationPrompt: string;
}

export interface DemoRecordOptions {
  sessionTitle?: string;
  targetApp?: string;
  fps?: number;
  resolution?: { width: number; height: number };
}

/**
 * InteractiveUserDemoRecorder powers MCCA's interactive Demonstration Mode:
 * 1. User initiates demonstration by pressing the Record button.
 * 2. MCCA records screen video frames and monitors user UI actions.
 * 3. User can press Pause to pause recording/observation, and press Pause again to resume.
 * 4. User presses Stop when finished.
 * 5. MCCA prompts the user to specify what was demonstrated.
 * 6. Synthesizes video keyframes, input traces, and clarification into golden SOPs,
 *    executable parameterized skills, and knowledge graph transitions.
 */
export class InteractiveUserDemoRecorder {
  private state: DemoRecorderState = 'idle';
  private demoId: string = '';
  private sessionTitle: string = 'User Interactive Demonstration';
  private targetApp: string = 'Desktop';
  private startedAt: number = 0;
  private stoppedAt: number = 0;
  private pauseStartedAt: number = 0;
  private totalPausedDurationMs: number = 0;

  private fps: number = 10;
  private resolution: { width: number; height: number } = { width: 1920, height: 1080 };
  private frames: VideoKeyframe[] = [];
  private actions: RecordedDemoAction[] = [];

  private videoDemoLearner: VideoDemoLearner;
  private skillLearner: IncrementalSkillLearner;
  private knowledgeGraph: ApplicationKnowledgeGraph;
  private lifelongEngine?: LifelongKnowledgeEngine;
  private memoryStore?: FastPersistentMemoryStore;

  private stateChangeListeners: Array<(from: DemoRecorderState, to: DemoRecorderState) => void> = [];

  constructor(options?: {
    videoDemoLearner?: VideoDemoLearner;
    skillLearner?: IncrementalSkillLearner;
    knowledgeGraph?: ApplicationKnowledgeGraph;
    lifelongEngine?: LifelongKnowledgeEngine;
    memoryStore?: FastPersistentMemoryStore;
  }) {
    this.videoDemoLearner = options?.videoDemoLearner || new VideoDemoLearner();
    this.skillLearner = options?.skillLearner || new IncrementalSkillLearner();
    this.knowledgeGraph = options?.knowledgeGraph || new ApplicationKnowledgeGraph();
    this.lifelongEngine = options?.lifelongEngine;
    this.memoryStore = options?.memoryStore;
  }

  public getState(): DemoRecorderState {
    return this.state;
  }

  public getDemoId(): string {
    return this.demoId;
  }

  public onStateChange(listener: (from: DemoRecorderState, to: DemoRecorderState) => void): () => void {
    this.stateChangeListeners.push(listener);
    return () => {
      this.stateChangeListeners = this.stateChangeListeners.filter(l => l !== listener);
    };
  }

  private transition(to: DemoRecorderState): void {
    const from = this.state;
    this.state = to;
    for (const listener of this.stateChangeListeners) {
      try {
        listener(from, to);
      } catch (err) {
        console.error('Error in stateChangeListener:', err);
      }
    }
  }

  /**
   * Begins interactive video and action recording when the user presses the Record button.
   */
  public pressRecord(options?: DemoRecordOptions): { demoId: string; status: DemoRecorderState } {
    if (this.state !== 'idle' && this.state !== 'completed') {
      throw new Error(`Cannot start recording from state "${this.state}". Must be "idle" or "completed".`);
    }

    this.demoId = `demo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.sessionTitle = options?.sessionTitle || 'User Interactive Demonstration';
    this.targetApp = options?.targetApp || 'Desktop';
    this.fps = options?.fps || 10;
    if (options?.resolution) {
      this.resolution = options.resolution;
    }

    this.startedAt = Date.now();
    this.stoppedAt = 0;
    this.pauseStartedAt = 0;
    this.totalPausedDurationMs = 0;
    this.frames = [];
    this.actions = [];

    this.transition('recording');
    return { demoId: this.demoId, status: this.state };
  }

  /**
   * Toggles pause state when the user presses the Pause button:
   * - If currently recording: pauses observation and video recording.
   * - If currently paused: resumes observation and video recording.
   */
  public pressPause(): { status: DemoRecorderState; pausedDurationMs: number } {
    if (this.state === 'recording') {
      this.pauseStartedAt = Date.now();
      this.transition('paused');
      return { status: this.state, pausedDurationMs: this.totalPausedDurationMs };
    } else if (this.state === 'paused') {
      const pausedSegment = Date.now() - this.pauseStartedAt;
      this.totalPausedDurationMs += pausedSegment;
      this.pauseStartedAt = 0;
      this.transition('recording');
      return { status: this.state, pausedDurationMs: this.totalPausedDurationMs };
    } else {
      throw new Error(`Cannot pause/resume demonstration in state "${this.state}". Recording must be active or paused.`);
    }
  }

  /**
   * Terminates observation when the user presses the Stop button.
   * Prompts the user to specify what was demonstrated.
   */
  public pressStop(): DemoStopResult {
    if (this.state !== 'recording' && this.state !== 'paused') {
      throw new Error(`Cannot stop demonstration in state "${this.state}". Recording must be active or paused.`);
    }

    if (this.state === 'paused') {
      const pausedSegment = Date.now() - this.pauseStartedAt;
      this.totalPausedDurationMs += pausedSegment;
      this.pauseStartedAt = 0;
    }

    this.stoppedAt = Date.now();
    this.transition('stopped');

    const totalDuration = this.stoppedAt - this.startedAt;
    const effectiveRecordingMs = Math.max(0, totalDuration - this.totalPausedDurationMs);

    const videoArtifact: VideoArtifact = {
      videoId: `vid-${this.demoId}`,
      format: 'raw_frames',
      fps: this.fps,
      resolution: this.resolution,
      totalDurationMs: totalDuration,
      pausedDurationMs: this.totalPausedDurationMs,
      effectiveRecordingMs,
      frameCount: this.frames.length,
      keyframes: [...this.frames],
    };

    const clarificationPrompt = 
      `Demonstration recording complete (${(effectiveRecordingMs / 1000).toFixed(1)}s active video captured across ${this.actions.length} user actions).\n` +
      `MCCA: What exactly did you demonstrate? Please specify the workflow name, target application, key parameter inputs, and desired outcome.`;

    this.transition('clarifying');

    return {
      demoId: this.demoId,
      videoArtifact,
      recordedActionsCount: this.actions.length,
      clarificationPrompt,
    };
  }

  /**
   * Ingests a new video keyframe during recording.
   * Silently discarded if recording is paused or idle.
   */
  public captureVideoFrame(frame: VideoKeyframe): boolean {
    if (this.state !== 'recording') {
      return false;
    }
    this.frames.push(frame);
    return true;
  }

  /**
   * Records a user UI action (mouse click, keyboard input, window change).
   * Actions performed while paused are dropped from the training trace.
   */
  public recordUserAction(
    action: ActionPrimitive,
    windowTitle: string,
    pHash?: string,
    notes?: string
  ): boolean {
    if (this.state !== 'recording') {
      return false;
    }

    const now = Date.now();
    const relativeTimeMs = Math.max(0, now - this.startedAt - this.totalPausedDurationMs);

    this.actions.push({
      timestamp: now,
      relativeTimeMs,
      action,
      windowTitle,
      pHash,
      notes,
    });

    return true;
  }

  /**
   * Called when the user specifies what was demonstrated.
   * Compiles the demonstration video and action trace into:
   * 1. A verified golden SOP playbook.
   * 2. An extracted, parameterized macro skill in IncrementalSkillLearner.
   * 3. Topology transitions in ApplicationKnowledgeGraph.
   * 4. Persistent demonstration records in FastPersistentMemoryStore.
   */
  public async specifyDemonstration(
    clarification: UserDemonstrationClarification
  ): Promise<SynthesizedDemonstration> {
    if (this.state !== 'clarifying') {
      throw new Error(`Cannot specify demonstration in state "${this.state}". Must be in "clarifying" state.`);
    }

    const totalDuration = this.stoppedAt - this.startedAt;
    const effectiveRecordingMs = Math.max(0, totalDuration - this.totalPausedDurationMs);

    const videoArtifact: VideoArtifact = {
      videoId: `vid-${this.demoId}`,
      format: 'raw_frames',
      fps: this.fps,
      resolution: this.resolution,
      totalDurationMs: totalDuration,
      pausedDurationMs: this.totalPausedDurationMs,
      effectiveRecordingMs,
      frameCount: this.frames.length,
      keyframes: [...this.frames],
    };

    // 1. Synthesize SOP steps from actions and keyframes
    const synthesizedSOP: SOPStep[] = this.compileDemonstrationToSOP(clarification);

    // 2. Synthesize parameterized skill
    const targetApp = clarification.targetApplication || this.targetApp;
    const skillName = clarification.taskName || this.generateSkillName(clarification.userExplanation);

    // Duration of each step = measured time until the next recorded action (last step: until Stop).
    const stepDurations = this.actions.map((a, i) => {
      const next = this.actions[i + 1]?.relativeTimeMs ?? effectiveRecordingMs;
      return Math.max(0, next - a.relativeTimeMs);
    });

    const rawTrace = this.actions.map((a, i) => {
      let actionType: 'click' | 'type' | 'shortcut' | 'wait' | 'scroll' = 'click';
      if (a.action.type === 'key_type_text') actionType = 'type';
      else if (a.action.type === 'key_press') actionType = 'shortcut';
      else if (a.action.type === 'mouse_click') actionType = 'click';

      return {
        actionType,
        targetSelector: a.windowTitle,
        inputValue: a.action.type === 'key_type_text' ? a.action.text : undefined,
        durationMs: stepDurations[i],
      };
    });

    const learnedSkill = this.skillLearner.extractSkillFromTrace(
      targetApp,
      skillName,
      clarification.userExplanation,
      rawTrace,
      clarification.parameterBindings || {}
    );

    // The demonstration is the skill's first (successful) execution; extractSkillFromTrace already
    // records it with the learner's prior confidence. Later runs adjust it via recordExecutionOutcome.
    learnedSkill.description = clarification.userExplanation;

    // 3. Update Application Knowledge Graph with observed transitions
    let graphEdgesAdded = 0;
    if (this.actions.length > 0) {
      let prevWindow = this.actions[0].windowTitle;
      for (let i = 1; i < this.actions.length; i++) {
        const currentWindow = this.actions[i].windowTitle;
        if (prevWindow !== currentWindow) {
          const edgeId = `trans-${prevWindow}->${currentWindow}`;
          this.knowledgeGraph.recordTransition({
            id: edgeId,
            fromStateId: prevWindow,
            toStateId: currentWindow,
            actionTrigger: this.actions[i - 1].action,
            success: true,
            // Measured: time from the triggering action to the first action in the new window.
            avgLatencyMs: Math.max(1, this.actions[i].relativeTimeMs - this.actions[i - 1].relativeTimeMs),
          });
          graphEdgesAdded++;
          prevWindow = currentWindow;
        }
      }
    }

    // 4. Save into LifelongKnowledgeEngine if attached
    if (this.lifelongEngine) {
      await this.lifelongEngine.ingestExperience({
        taskId: this.demoId,
        appName: targetApp,
        taskIntent: skillName,
        success: true,
        durationMs: effectiveRecordingMs,
        visitedWindows: [...new Set(this.actions.map((a) => a.windowTitle))],
        actionsTaken: rawTrace,
        parameterBindings: clarification.parameterBindings,
      });
    }

    // 5. Persist demonstration session into FastPersistentMemoryStore if present
    if (this.memoryStore) {
      await this.memoryStore.learn({
        key: `knowledge:demonstrations:${this.demoId}`,
        namespace: 'knowledge:demonstrations',
        content: clarification.userExplanation,
        data: {
          demoId: this.demoId,
          explanation: clarification.userExplanation,
          sopSteps: synthesizedSOP.length,
          skillId: learnedSkill.id,
          effectiveDurationMs: effectiveRecordingMs,
        },
        tags: ['demonstration', targetApp.toLowerCase()],
      });
    }

    this.transition('completed');

    return {
      demoId: this.demoId,
      title: this.sessionTitle,
      clarification,
      videoArtifact,
      recordedActions: [...this.actions],
      synthesizedSOP,
      learnedSkill,
      graphEdgesAdded,
      completedAt: Date.now(),
    };
  }

  private compileDemonstrationToSOP(clarification: UserDemonstrationClarification): SOPStep[] {
    if (this.actions.length === 0) {
      throw new Error('The demonstration contains no recorded user actions; nothing can be learned from it.');
    }

    return this.actions.map((rec, idx) => ({
      stepNumber: idx + 1,
      instruction: rec.notes || `Perform ${rec.action.type} in "${rec.windowTitle}" (${clarification.userExplanation})`,
      expectedUIAnchor: rec.windowTitle,
      actionSequence: [rec.action],
    }));
  }

  private generateSkillName(explanation: string): string {
    const cleaned = explanation
      .replace(/[^a-zA-Z0-9 ]/g, ' ')
      .trim()
      .split(/\s+/)
      .slice(0, 5)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join('');
    return cleaned ? `Demonstrated${cleaned}` : `DemonstratedSkill_${Date.now()}`;
  }
}
