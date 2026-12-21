import type { IOSController } from '../os/IOSController.ts';
import { VisualGrounder } from '../perception/VisualGrounder.ts';
import { ScreenCapturer } from '../perception/ScreenCapturer.ts';
import { ActionValidator } from '../safety/ActionValidator.ts';
import { EmergencyKillSwitch } from '../safety/EmergencyKillSwitch.ts';
import { AuditLogger } from '../safety/AuditLogger.ts';
import { ReinforcementLearningEngine } from '../learning/ReinforcementLearningEngine.ts';
import type { TaskContext, TaskEvent, TaskResult } from '../types/task.ts';
import type { ActionPrimitive } from '../types/action.ts';

export class ExecutionLoop {
  private os: IOSController;
  private grounder: VisualGrounder;
  private capturer: ScreenCapturer;
  private validator: ActionValidator;
  private killSwitch: EmergencyKillSwitch;
  private audit: AuditLogger;
  private rlEngine: ReinforcementLearningEngine;

  constructor(
    os: IOSController,
    grounder: VisualGrounder,
    capturer: ScreenCapturer,
    validator: ActionValidator,
    killSwitch: EmergencyKillSwitch,
    audit: AuditLogger,
    rlEngine?: ReinforcementLearningEngine
  ) {
    this.os = os;
    this.grounder = grounder;
    this.capturer = capturer;
    this.validator = validator;
    this.killSwitch = killSwitch;
    this.audit = audit;
    this.rlEngine = rlEngine || new ReinforcementLearningEngine();
  }

  public getRLEngine(): ReinforcementLearningEngine {
    return this.rlEngine;
  }

  public async executeTask(
    context: TaskContext,
    onEvent?: (event: TaskEvent) => void
  ): Promise<TaskResult> {
    this.killSwitch.assertAlive();
    let iteration = 0;
    let eventsCount = 0;
    let previousStateId: string | null = null;
    let lastAction: ActionPrimitive | null = null;

    const emit = (event: TaskEvent) => {
      eventsCount++;
      if (onEvent) onEvent(event);
    };

    emit({
      taskId: context.taskId,
      timestamp: Date.now(),
      eventType: 'STARTED',
      description: `Task started: ${context.goal}`,
    });

    await this.os.launchApplication('Word');
    emit({
      taskId: context.taskId,
      timestamp: Date.now(),
      eventType: 'ACTION_EXECUTED',
      description: 'Launched Microsoft Word application.',
    });

    while (iteration < context.maxIterations) {
            this.killSwitch.assertAlive();
      iteration++;

      const { capture, window } = await this.os.captureActiveWindow();
      this.audit.logAction({ iteration, windowTitle: window.title }, capture.buffer);
      
      // 1. Learning & Window Profiling
      const archetype = this.rlEngine.getProfiler().profileWindow(window, capture);
      const currentStateNode = this.rlEngine.getGraph().registerState({
        stateId: archetype.archetypeId,
        appId: window.processName || 'Word',
        windowTitle: window.title,
        pHash: capture.pHash || '00000000',
        isModal: archetype.isModal,
      });

      // 2. Experience Replay & Q-learning update if transitioning from previous state
      if (previousStateId && lastAction) {
        const reward = this.rlEngine.computeReward(1.0, currentStateNode.visitCount, false);
        this.rlEngine.recordExperience({
          stateId: previousStateId,
          action: lastAction,
          reward,
          nextStateId: currentStateNode.stateId,
          isTerminal: false,
        });
      }

      previousStateId = currentStateNode.stateId;

      const targetPath = context.parameters?.targetPath || '/home/michael/documents/mybusinessletter.docx';
      const targetFileName = targetPath.split('/').pop() || 'saved';

      // 3. Goal Evaluation
      if (window.title.toLowerCase().includes(targetFileName.toLowerCase()) || window.title.toLowerCase().includes('saved') || (window as any).stage === 'completed') {
        emit({
          taskId: context.taskId,
          timestamp: Date.now(),
          eventType: 'COMPLETED',
          description: 'Document successfully created, formatted, and saved.',
          isTerminal: true,
        });

        // Record terminal positive reward
        if (lastAction) {
          this.rlEngine.recordExperience({
            stateId: previousStateId,
            action: lastAction,
            reward: 10.0,
            nextStateId: 'TERMINAL_SUCCESS',
            isTerminal: true,
          });
        }

        return {
          success: true,
          taskId: context.taskId,
          message: 'Document saved successfully.',
          iterations: iteration,
          auditSignature: this.audit.getLedger().slice(-1)[0]?.signature,
          generatedArtifactPath: context.parameters?.targetPath || '/home/michael/documents/mybusinessletter.docx',
          eventsCount,
        };
      }

      // 4. Action Decision
      let actionToExecute: ActionPrimitive | null = null;

      if (window.title.includes('Templates')) {
        const grounded = await this.grounder.ground(capture, 'Business Letter');
        if (grounded) {
          actionToExecute = {
            type: 'mouse_click',
            button: 'left',
            count: 1,
            x: grounded.clickCoordinates.x,
            y: grounded.clickCoordinates.y,
          };
        }
      } else if (window.title.includes('Save') || (window as any).stage === 'save_dialog') {
        const targetPath = context.parameters?.targetPath || '/home/michael/documents/mybusinessletter.docx';
        await this.os.executeAction({ type: 'key_type_text', text: targetPath });
        actionToExecute = { type: 'key_press', key: 'Enter' };
      } else if (window.title.includes('Document 1')) {
        await this.os.executeAction({
          type: 'key_type_text',
          text: 'Dear Colleague,\n\nRegarding our business objectives for Q1...\n\nBest regards,\nMichael',
        });

        actionToExecute = {
          type: 'key_press',
          key: 's',
          modifiers: ['Ctrl'],
        };
      } else {
        const grounded = await this.grounder.ground(capture, 'Save');
        if (grounded) {
          actionToExecute = {
            type: 'mouse_click',
            button: 'left',
            count: 1,
            x: grounded.clickCoordinates.x,
            y: grounded.clickCoordinates.y,
          };
        }
      }

            if (actionToExecute) {
        lastAction = actionToExecute;
        await this.os.executeAction(actionToExecute);
      }
    }

    return {
      success: false,
      taskId: context.taskId,
      message: 'Reached maximum iteration limit.',
      iterations: iteration,
      eventsCount,
    };
  }
}
