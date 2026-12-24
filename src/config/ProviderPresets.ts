/** Wire format spoken by a vision/chat endpoint. */
export type ModelWireFormat = 'openai' | 'anthropic' | 'ollama';

export interface ProviderPreset {
  /** Human-readable name. */
  name: string;
  /** Full default endpoint. */
  url: string;
  model: string;
  format: ModelWireFormat;
  /** Environment variables that hold THIS provider's key (never another vendor's). */
  keyEnv: string[];
  /** Local servers and custom endpoints work without a key. */
  keyRequired: boolean;
  extraHeaders?: Record<string, string>;
}

/** Single source of truth for endpoints, default vision models and key variables per provider. */
export const PROVIDER_PRESETS: Record<string, ProviderPreset> = {
  openrouter: {
    name: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'anthropic/claude-sonnet-5.6',
    format: 'openai',
    keyEnv: ['OPENROUTER_API_KEY'],
    keyRequired: true,
    extraHeaders: { 'HTTP-Referer': 'https://github.com/ms1963/Mercury-Computer-Control-Agent', 'X-Title': 'MCCA' },
  },
  abacus: {
    name: 'Abacus.AI RouteLLM',
    url: 'https://routellm.abacus.ai/v1/chat/completions',
    model: 'gpt-6-sol',
    format: 'openai',
    keyEnv: ['ABACUS_API_KEY'],
    keyRequired: true,
  },
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-6-sol', format: 'openai', keyEnv: ['OPENAI_API_KEY'], keyRequired: true },
  anthropic: {
    name: 'Anthropic Claude',
    url: 'https://api.anthropic.com/v1/messages',
    model: 'claude-sonnet-5-6',
    format: 'anthropic',
    keyEnv: ['ANTHROPIC_API_KEY'],
    keyRequired: true,
  },
  google: {
    name: 'Google Gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    model: 'gemini-3.8-flash',
    format: 'openai',
    keyEnv: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    keyRequired: true,
  },
  grok: { name: 'xAI Grok', url: 'https://api.x.ai/v1/chat/completions', model: 'grok-4.7', format: 'openai', keyEnv: ['XAI_API_KEY'], keyRequired: true },
  meta: { name: 'Meta Llama (local)', url: 'http://localhost:11434/v1/chat/completions', model: 'llama3.2-vision:11b', format: 'openai', keyEnv: [], keyRequired: false },
  ollama: { name: 'Ollama', url: 'http://localhost:11434/v1/chat/completions', model: 'llama3.2-vision', format: 'openai', keyEnv: [], keyRequired: false },
  lmstudio: { name: 'LM Studio', url: 'http://localhost:1234/v1/chat/completions', model: 'local-model', format: 'openai', keyEnv: [], keyRequired: false },
  mlx: { name: 'MLX server', url: 'http://localhost:8080/v1/chat/completions', model: 'mlx-community/Qwen2-VL-7B-Instruct-4bit', format: 'openai', keyEnv: [], keyRequired: false },
  vllm: { name: 'vLLM', url: 'http://localhost:8000/v1/chat/completions', model: 'Qwen/Qwen2-VL-7B-Instruct', format: 'openai', keyEnv: [], keyRequired: false },
  custom: { name: 'Custom endpoint', url: 'http://localhost:8000/v1/chat/completions', model: 'default-model', format: 'openai', keyEnv: [], keyRequired: false },
};

const ALIASES: Record<string, string> = { claude: 'anthropic', gemini: 'google', xai: 'grok', chatllm: 'abacus', llama: 'meta', local: 'ollama' };

/** Maps aliases such as "claude" or "gemini" to the canonical provider id. */
export function canonicalProvider(provider: string): string {
  const p = provider.toLowerCase();
  return ALIASES[p] ?? p;
}

export function providerPreset(provider: string): ProviderPreset {
  return PROVIDER_PRESETS[canonicalProvider(provider)] ?? PROVIDER_PRESETS.custom;
}

/** Key for exactly this provider: its own variable, or MCCA_LLM_API_KEY when it is the configured provider. */
export function providerKeyFromEnv(provider: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const id = canonicalProvider(provider);
  for (const k of providerPreset(id).keyEnv) if (env[k]) return env[k];
  const configured = env.MCCA_LLM_PROVIDER || env.MCCA_VLM_PROVIDER;
  return configured && canonicalProvider(configured) === id ? env.MCCA_LLM_API_KEY || undefined : undefined;
}

/** Normalizes a configured base URL ("host", ".../v1" or the full endpoint) for a wire format. */
export function modelEndpoint(baseUrl: string | undefined, format: ModelWireFormat, fallback: string): string {
  if (!baseUrl) return fallback;
  let u = baseUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  if (/\/(chat\/completions|messages|responses|api\/chat)$/.test(u)) return u;
  if (format === 'anthropic') return u.endsWith('/v1') ? `${u}/messages` : `${u}/v1/messages`;
  if (format === 'ollama') return `${u}/api/chat`;
  return `${u}/chat/completions`;
}
