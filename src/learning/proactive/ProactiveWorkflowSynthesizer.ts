import type { AppSemanticMap, UIAffordance } from './ProactiveAppCartographer.ts';
import { FastPersistentMemoryStore } from '../storage/FastPersistentMemoryStore.ts';

export interface PlaybookStep {
  stepNumber: number;
  instruction: string;
  targetAffordanceLabel: string;
  actionType: 'click' | 'keypress' | 'type_text' | 'select_menu';
  expectedOutcome: string;
}

export interface UseCasePlaybook {
  playbookId: string;
  useCaseName: string;
  targetAppId: string;
  appCategory: string;
  steps: PlaybookStep[];
  successCriteria: string;
  confidenceScore: number;
  synthesizedAt: number;
}

/**
 * Proactive Workflow & Use-Case Synthesizer.
 * Proactively constructs end-to-end operational playbooks and Standard Operating Procedures (SOPs)
 * from mapped UI affordances, and persists them into cognitive memory for instant recall.
 */
export class ProactiveWorkflowSynthesizer {
  private memoryStore?: FastPersistentMemoryStore;

  constructor(memoryStore?: FastPersistentMemoryStore) {
    this.memoryStore = memoryStore;
  }

  /**
   * Synthesizes actionable playbooks for an application's discovered capabilities.
   */
  public async synthesizePlaybooks(appMap: AppSemanticMap): Promise<UseCasePlaybook[]> {
    const playbooks: UseCasePlaybook[] = [];

    // Synthesize Export Workflow if export capability exists
    const exportAffordance = appMap.discoveredAffordances.find(a => a.capabilityTag === 'export');
    if (exportAffordance) {
      playbooks.push({
        playbookId: `playbook_${appMap.appId}_export`,
        useCaseName: `Export Report / Data in ${appMap.processName}`,
        targetAppId: appMap.appId,
        appCategory: appMap.category,
        steps: [
          {
            stepNumber: 1,
            instruction: `Locate and click '${exportAffordance.label}'`,
            targetAffordanceLabel: exportAffordance.label,
            actionType: 'click',
            expectedOutcome: 'Export dialog or format selector opens',
          },
          {
            stepNumber: 2,
            instruction: 'Select destination path or format',
            targetAffordanceLabel: 'File Format Selector',
            actionType: 'select_menu',
            expectedOutcome: 'Format confirmed',
          },
          {
            stepNumber: 3,
            instruction: 'Confirm export by clicking Save or OK',
            targetAffordanceLabel: 'Save',
            actionType: 'click',
            expectedOutcome: 'File exported to disk successfully',
          },
        ],
        successCriteria: 'Export file written to disk and confirmation banner shown',
        confidenceScore: 0.88,
        synthesizedAt: Date.now(),
      });
    }

    // Synthesize Data Creation Workflow if create & save capabilities exist
    const createAffordance = appMap.discoveredAffordances.find(a => a.capabilityTag === 'create_record');
    const saveAffordance = appMap.discoveredAffordances.find(a => a.capabilityTag === 'save');
    if (createAffordance && saveAffordance) {
      playbooks.push({
        playbookId: `playbook_${appMap.appId}_create_record`,
        useCaseName: `Create and Save New Record in ${appMap.processName}`,
        targetAppId: appMap.appId,
        appCategory: appMap.category,
        steps: [
          {
            stepNumber: 1,
            instruction: `Click '${createAffordance.label}' to initialize new record`,
            targetAffordanceLabel: createAffordance.label,
            actionType: 'click',
            expectedOutcome: 'Empty form fields initialized',
          },
          {
            stepNumber: 2,
            instruction: 'Populate required input fields with payload data',
            targetAffordanceLabel: 'Form Inputs',
            actionType: 'type_text',
            expectedOutcome: 'Fields filled with verified data',
          },
          {
            stepNumber: 3,
            instruction: `Click '${saveAffordance.label}' to commit record`,
            targetAffordanceLabel: saveAffordance.label,
            actionType: 'click',
            expectedOutcome: 'Record saved with unique ID',
          },
        ],
        successCriteria: 'New record persisted and status indicates success',
        confidenceScore: 0.92,
        synthesizedAt: Date.now(),
      });
    }

    // Persist synthesized playbooks into FastPersistentMemoryStore if available
    if (this.memoryStore) {
      for (const pb of playbooks) {
        await this.memoryStore.learn({
          key: `playbook:${pb.playbookId}`,
          content: JSON.stringify(pb),
          namespace: 'usecases:playbooks',
          importance: pb.confidenceScore,
          tags: ['usecase', 'playbook', pb.appCategory, 'proactive_learning'],
          metadata: {
            useCaseName: pb.useCaseName,
            targetAppId: pb.targetAppId,
            stepsCount: pb.steps.length,
          },
        });
      }
    }

    return playbooks;
  }
}
