import type { IVLMProvider } from './IVLMProvider.ts';
import { ClaudeVLMProvider } from './ClaudeVLMProvider.ts';
import { OpenAIVLMProvider } from './OpenAIVLMProvider.ts';
import { LocalOllamaVLMProvider } from './LocalOllamaVLMProvider.ts';
import { OpenRouterVLMProvider } from './OpenRouterVLMProvider.ts';

export type VLMProviderType = 'claude' | 'openai' | 'ollama' | 'openrouter' | 'default';

export class VLMProviderFactory {
  public static createProvider(type?: VLMProviderType): IVLMProvider {
    const selected = type || (process.env.MCCA_VLM_PROVIDER as VLMProviderType) || 'claude';

    switch (selected.toLowerCase()) {
      case 'openrouter':
        return new OpenRouterVLMProvider();
      case 'openai':
        return new OpenAIVLMProvider();
      case 'ollama':
      case 'local':
        return new LocalOllamaVLMProvider();
      case 'claude':
      case 'anthropic':
      default:
        return new ClaudeVLMProvider();
    }
  }
}
