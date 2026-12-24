import { UniversalLLMProvider, type UniversalLLMConfig } from './UniversalLLMProvider.ts';

export type ClaudeVLMConfig = Omit<UniversalLLMConfig, 'provider'>;

/** Claude vision through the Anthropic Messages API. */
export class ClaudeVLMProvider extends UniversalLLMProvider {
  constructor(config: ClaudeVLMConfig = {}) {
    super({ ...config, provider: 'anthropic' });
  }
}
