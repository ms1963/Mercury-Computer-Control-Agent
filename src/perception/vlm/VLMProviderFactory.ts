import type { IVLMProvider } from './IVLMProvider.ts';
import { ClaudeVLMProvider } from './ClaudeVLMProvider.ts';
import { OpenAIVLMProvider } from './OpenAIVLMProvider.ts';
import { LocalOllamaVLMProvider } from './LocalOllamaVLMProvider.ts';
import { OpenRouterVLMProvider } from './OpenRouterVLMProvider.ts';
import { UniversalLLMProvider, type SupportedLLMProvider, type UniversalLLMConfig } from './UniversalLLMProvider.ts';

export type VLMProviderType =
  | 'claude'
  | 'anthropic'
  | 'openai'
  | 'ollama'
  | 'local'
  | 'openrouter'
  | 'abacus'
  | 'chatllm'
  | 'meta'
  | 'llama'
  | 'google'
  | 'gemini'
  | 'grok'
  | 'xai'
  | 'lmstudio'
  | 'mlx'
  | 'vllm'
  | 'custom'
  | 'default';

export class VLMProviderFactory {
  public static createProvider(type?: VLMProviderType, config?: UniversalLLMConfig): IVLMProvider {
    const selected = (type || process.env.MCCA_LLM_PROVIDER || process.env.MCCA_VLM_PROVIDER || 'claude').toLowerCase() as VLMProviderType;

    switch (selected) {
      case 'openrouter':
        return config ? new UniversalLLMProvider({ provider: 'openrouter', ...config }) : new OpenRouterVLMProvider();
      case 'openai':
        return config ? new UniversalLLMProvider({ provider: 'openai', ...config }) : new OpenAIVLMProvider();
      case 'ollama':
      case 'local':
        return config ? new UniversalLLMProvider({ provider: 'ollama', ...config }) : new LocalOllamaVLMProvider();
      case 'claude':
      case 'anthropic':
        return config ? new UniversalLLMProvider({ provider: 'anthropic', ...config }) : new ClaudeVLMProvider();
      case 'abacus':
      case 'chatllm':
        return new UniversalLLMProvider({ provider: 'abacus', ...config });
      case 'meta':
      case 'llama':
        return new UniversalLLMProvider({ provider: 'meta', ...config });
      case 'google':
      case 'gemini':
        return new UniversalLLMProvider({ provider: 'google', ...config });
      case 'grok':
      case 'xai':
        return new UniversalLLMProvider({ provider: 'grok', ...config });
      case 'lmstudio':
        return new UniversalLLMProvider({ provider: 'lmstudio', ...config });
      case 'mlx':
        return new UniversalLLMProvider({ provider: 'mlx', ...config });
      case 'vllm':
        return new UniversalLLMProvider({ provider: 'vllm', ...config });
      case 'custom':
      default:
        return new UniversalLLMProvider({ provider: selected, ...config });
    }
  }
}
