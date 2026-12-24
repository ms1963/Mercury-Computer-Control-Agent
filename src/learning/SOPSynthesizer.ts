import { defaultDocumentPath } from '../config/paths.ts';
import type { SOPStep } from '../types/task.ts';
import { type ISearchProvider, type SearchDocResult, createSearchProviderFromEnv } from './WebSearchRetriever.ts';

/**
 * SIMULATION-ONLY: returns the fixed SOP template of the `--simulate` Word business-letter demo.
 * The steps do NOT depend on the goal. Real tasks are planned step by step by the
 * model-driven ExecutionLoop (see src/planner). The web search is real (SearXNG / Brave /
 * DuckDuckGo, see createSearchProviderFromEnv); its results are exposed as `lastReferences`.
 */
export class SOPSynthesizer {
  private searchProvider: ISearchProvider;
  public lastReferences: SearchDocResult[] = [];
  public lastSearchError: string | null = null;

  constructor(searchProvider: ISearchProvider = createSearchProviderFromEnv()) {
    this.searchProvider = searchProvider;
  }

  public async learnAndSynthesize(appName: string, taskGoal: string): Promise<SOPStep[]> {
    const query = `${appName} manual tutorial how to ${taskGoal}`;
    this.lastSearchError = null;
    try {
      this.lastReferences = await this.searchProvider.search(query);
    } catch (e) {
      this.lastReferences = [];
      this.lastSearchError = (e as Error).message;
    }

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
