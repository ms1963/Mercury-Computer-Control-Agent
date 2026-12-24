import { UniversalLLMProvider, type UniversalLLMConfig } from './UniversalLLMProvider.ts';

export type OpenAIVLMConfig = Omit<UniversalLLMConfig, 'provider'>;

/** OpenAI vision through chat completions. */
export class OpenAIVLMProvider extends UniversalLLMProvider {
  constructor(config: OpenAIVLMConfig = {}) {
    super({ ...config, provider: 'openai' });
  }
}
