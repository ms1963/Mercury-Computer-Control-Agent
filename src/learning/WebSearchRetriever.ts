export interface SearchDocResult {
  title: string;
  snippet: string;
  url: string;
}

export interface ISearchProvider {
  search(query: string): Promise<SearchDocResult[]>;
}

export class MockSearchProvider implements ISearchProvider {
  public async search(query: string): Promise<SearchDocResult[]> {
    return [
      {
        title: 'Word Business Letter Guide',
        snippet: 'Launch Word, select Business Letter template from Start screen, type letter body, press Ctrl+S to save.',
        url: 'https://support.microsoft.com/word/business-letter',
      },
    ];
  }
}
