import { canonicalProvider, PROVIDER_PRESETS } from '../../config/ProviderPresets.ts';
import { ClaudeVLMProvider } from './ClaudeVLMProvider.ts';
import type { IVLMProvider } from './IVLMProvider.ts';
import { LocalOllamaVLMProvider } from './LocalOllamaVLMProvider.ts';
import { OpenAIVLMProvider } from './OpenAIVLMProvider.ts';
import { OpenRouterVLMProvider } from './OpenRouterVLMProvider.ts';
import { type SupportedLLMProvider, UniversalLLMProvider, type UniversalLLMConfig } from './UniversalLLMProvider.ts';

export type VLMProviderType = SupportedLLMProvider | 'claude' | 'local' | 'chatllm' | 'llama' | 'gemini' | 'xai';

// biome-ignore lint/complexity/noStaticOnlyClass: stable public API
export class VLMProviderFactory {
  /** Creates the provider named by `type`, or the configured one (MCCA_LLM_PROVIDER, default anthropic). */
  public static createProvider(type?: VLMProviderType, config: UniversalLLMConfig = {}): IVLMProvider {
    const requested = type || process.env.MCCA_LLM_PROVIDER || process.env.MCCA_VLM_PROVIDER || 'anthropic';
    const provider = canonicalProvider(requested);
    if (!PROVIDER_PRESETS[provider]) {
      throw new Error(`Unknown model provider "${requested}". Supported: ${Object.keys(PROVIDER_PRESETS).join(', ')}.`);
    }
    switch (provider) {
      case 'openrouter':
        return new OpenRouterVLMProvider(config);
      case 'openai':
        return new OpenAIVLMProvider(config);
      case 'anthropic':
        return new ClaudeVLMProvider(config);
      case 'ollama':
        return new LocalOllamaVLMProvider(config);
      default:
        return new UniversalLLMProvider({ ...config, provider });
    }
  }
}
