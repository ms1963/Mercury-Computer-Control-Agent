/**
 * Mock mode for the grounding providers. Fake coordinates are ONLY returned when explicitly
 * requested (API key starting with "mock-" or MCCA_MOCK_VLM=1), e.g. in unit tests.
 * Otherwise a missing key or a failed request raises an error instead of inventing a result.
 */
export function isMockMode(apiKey?: string): boolean {
  return process.env.MCCA_MOCK_VLM === '1' || (!!apiKey && apiKey.startsWith('mock-'));
}

export class VLMUnavailableError extends Error {
  constructor(provider: string, detail: string) {
    super(`${provider}: ${detail}`);
    this.name = 'VLMUnavailableError';
  }
}
