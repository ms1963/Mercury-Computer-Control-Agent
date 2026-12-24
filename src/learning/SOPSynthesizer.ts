import { defaultDocumentPath } from '../config/paths.ts';
import type { SOPStep } from '../types/task.ts';
import { type ISearchProvider, MockSearchProvider } from './WebSearchRetriever.ts';

/**
 * Demo-only SOP template for the simulated Word business-letter scenario.
 * Real tasks are planned step by step by the model-driven ExecutionLoop (see src/planner).
 */
export class SOPSynthesizer {
  private searchProvider: ISearchProvider;

  constructor(searchProvider: ISearchProvider = new MockSearchProvider()) {
    this.searchProvider = searchProvider;
  }

  public async learnAndSynthesize(appName: string, taskGoal: string): Promise<SOPStep[]> {
    const query = `${appName} manual tutorial how to ${taskGoal}`;
    const docs = await this.searchProvider.search(query);

    return [
      {
        stepNumber: 1,
        instruction: `Launch ${appName}`,
        expectedUIAnchor: 'Start screen or templates view',
        actionSequence: [],
      },
      {
        stepNumber: 2,
        instruction: 'Select Business Letter template',
        expectedUIAnchor: 'Business Letter card',
        actionSequence: [{ type: 'mouse_click', button: 'left', count: 1 }],
      },
      {
        stepNumber: 3,
        instruction: 'Write letter content and format',
        expectedUIAnchor: 'Document Body Editor',
        actionSequence: [{ type: 'key_type_text', text: 'Business letter body text' }],
      },
      {
        stepNumber: 4,
        instruction: 'Save document',
        expectedUIAnchor: 'Save dialog',
        actionSequence: [
          { type: 'key_press', key: 's', modifiers: ['Ctrl'] },
          { type: 'key_type_text', text: defaultDocumentPath('mybusinessletter.docx') },
          { type: 'key_press', key: 'Enter' },
        ],
      },
    ];
  }
}
