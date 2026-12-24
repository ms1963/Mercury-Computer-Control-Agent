import { UniversalLLMProvider, type UniversalLLMConfig } from './UniversalLLMProvider.ts';

export type OllamaVLMConfig = Omit<UniversalLLMConfig, 'provider' | 'apiKey'>;

/** Local Ollama server through its native /api/chat endpoint. OLLAMA_HOST may be "host:port" or a URL. */
export class LocalOllamaVLMProvider extends UniversalLLMProvider {
  constructor(config: OllamaVLMConfig = {}) {
    super({ ...config, provider: 'ollama', baseUrl: config.baseUrl || process.env.OLLAMA_HOST || 'http://localhost:11434' }, 'ollama');
  }
}
