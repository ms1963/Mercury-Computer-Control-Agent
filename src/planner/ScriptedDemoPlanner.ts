import type { IActionPlanner, PlannerDecision, PlannerObservation } from './IActionPlanner.ts';
import type { VisualGrounder } from '../perception/VisualGrounder.ts';
import type { ScreenCapture } from '../types/perception.ts';
import type { IOSController } from '../os/IOSController.ts';
import { defaultDocumentPath } from '../config/paths.ts';

/**
 * Scripted planner for the SIMULATED desktop only (VirtualOSController).
 * It knows exactly one scenario: create a Word/PowerPoint document and save it.
 * It exists for `mcca demo`, tests and offline presentations, and refuses every
 * other goal instead of pretending to succeed.
 */
export class ScriptedDemoPlanner implements IActionPlanner {
  public readonly name = 'scripted-demo (simulated desktop)';
  public readonly needsImage = false;
  private grounder: VisualGrounder;

  constructor(grounder: VisualGrounder) {
    this.grounder = grounder;
  }

  /** Goals the scripted demo can honestly complete. */
  public static supportsGoal(goal: string): boolean {
    const g = goal.toLowerCase();
    const mentionsDoc = /\b(word|powerpoint|document|letter|docx|pptx|deck|presentation|briefing|report)\b/.test(g);
    const createVerb = /\b(create|write|draft|compose|author|make|open|save|store)\b/.test(g);
    return mentionsDoc && createVerb;
  }

  public reset(): void {}

  /** The demo always starts by launching the simulated Word application (the only scripted flow). */
  public async prepare(os: IOSController, goal: string): Promise<void> {
    if (ScriptedDemoPlanner.supportsGoal(goal)) {
      await os.launchApplication('Word');
    }
  }

  private targetPath(obs: PlannerObservation): string {
    return obs.parameters?.targetPath || defaultDocumentPath('mybusinessletter.docx');
  }

  public async decide(obs: PlannerObservation): Promise<PlannerDecision> {
    if (!ScriptedDemoPlanner.supportsGoal(obs.goal)) {
      return {
        kind: 'fail',
        reason:
          'The simulated desktop only supports the "create and save a Word document" demo. ' +
          'Configure an AI provider (mcca setup) and run on a real desktop for other goals.',
      };
    }
    const targetPath = this.targetPath(obs);
    const fileName = (targetPath.split(/[\\/]/).pop() || 'saved').toLowerCase();
    const title = obs.window.title;
    const stage = (obs.window as any).stage;

    if (title.toLowerCase().includes(fileName) || stage === 'completed' || stage === 'saved') {
      return { kind: 'done', summary: 'Document created, written and saved (simulated desktop).', artifactPath: targetPath };
    }

    const capture: ScreenCapture = {
      buffer: obs.screenshot,
      width: obs.width,
      height: obs.height,
      timestamp: Date.now(),
      perceptualHash: '',
    };
    const clickOn = async (label: string): Promise<PlannerDecision> => {
      const grounded = await this.grounder.ground(capture, label);
      if (!grounded) return { kind: 'fail', reason: `Could not find "${label}" on the simulated screen.` };
      return {
        kind: 'actions',
        reasoning: `Click "${grounded.element.label}"`,
        targetLabel: grounded.element.label,
        actions: [{ type: 'mouse_click', button: 'left', count: 1, x: grounded.clickCoordinates.x, y: grounded.clickCoordinates.y }],
      };
    };

    if (title.includes('Templates')) return clickOn('Business Letter');
    if (title.includes('Save') || stage === 'save_dialog') {
      return {
        kind: 'actions',
        reasoning: 'Enter the target path and confirm',
        actions: [
          { type: 'key_type_text', text: targetPath },
          { type: 'key_press', key: 'Enter' },
        ],
      };
    }
    if (title.includes('Document 1')) {
      return {
        kind: 'actions',
        reasoning: 'Write the letter and press Ctrl+S',
        actions: [
          { type: 'key_type_text', text: 'Dear Colleague,\n\nRegarding our business objectives for Q1...\n\nBest regards' },
          { type: 'key_press', key: 's', modifiers: ['Ctrl'] },
        ],
      };
    }
    return clickOn('Save');
  }
}
