import { loadConfig, type ResolvedConfig } from '../config/ConfigLoader.ts';
import type { IActionPlanner } from './IActionPlanner.ts';
import { VLMActionPlanner } from './VLMActionPlanner.ts';
import { AnthropicComputerUsePlanner } from './AnthropicComputerUsePlanner.ts';
import { OpenAIComputerUsePlanner } from './OpenAIComputerUsePlanner.ts';

/** Chat-completions endpoints and default vision models per provider. */
const CHAT_PRESETS: Record<string, { url: string; model: string }> = {
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', model: 'anthropic/claude-sonnet-4.5' },
  openai: { url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o' },
  abacus: { url: 'https://routellm.abacus.ai/v1/chat/completions', model: 'gpt-4o' },
  google: { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'gemini-2.0-flash' },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'gemini-2.0-flash' },
  grok: { url: 'https://api.x.ai/v1/chat/completions', model: 'grok-2-vision-1212' },
  xai: { url: 'https://api.x.ai/v1/chat/completions', model: 'grok-2-vision-1212' },
  ollama: { url: 'http://localhost:11434/v1/chat/completions', model: 'qwen2.5vl:7b' },
  lmstudio: { url: 'http://localhost:1234/v1/chat/completions', model: 'local-model' },
  mlx: { url: 'http://localhost:8080/v1/chat/completions', model: 'mlx-community/Qwen2-VL-7B-Instruct-4bit' },
  vllm: { url: 'http://localhost:8000/v1/chat/completions', model: 'Qwen/Qwen2-VL-7B-Instruct' },
  custom: { url: 'http://localhost:8000/v1/chat/completions', model: 'default-model' },
};

export const DEFAULT_ANTHROPIC_CU_MODEL = 'claude-opus-5-6';
export const DEFAULT_OPENAI_CU_MODEL = 'gpt-6-astra';

/** Normalizes a configured base URL to a full chat/completions endpoint. */
function chatEndpoint(baseUrl: string | undefined, fallback: string): string {
  if (!baseUrl) return fallback;
  const u = baseUrl.replace(/\/+$/, '');
  if (/\/chat\/completions$/.test(u) || /\/messages$/.test(u) || /\/responses$/.test(u)) return u;
  return `${u}/chat/completions`;
}

/** Normalizes an Anthropic base URL ("https://host", ".../v1" or ".../v1/messages") to the Messages endpoint. */
export function anthropicMessagesEndpoint(baseUrl: string | undefined): string | undefined {
  if (!baseUrl) return undefined;
  const u = baseUrl.replace(/\/+$/, '');
  if (u.endsWith('/v1/messages')) return u;
  if (u.endsWith('/v1')) return `${u}/messages`;
  return `${u}/v1/messages`;
}

export interface PlannerFactoryOptions {
  approveSafetyChecks?: (checks: Array<{ id: string; code?: string; message?: string }>) => Promise<boolean>;
}

/**
 * Builds the model-driven planner from `mcca setup` / environment configuration.
 * Returns null when no provider is configured (the caller must then refuse real runs).
 *  - agentMode "computer-use": native computer-use tool (anthropic or openai)
 *  - agentMode "json": any vision chat model returning JSON actions
 *  - agentMode "auto" (default): computer-use for anthropic, JSON for everything else
 */
export function createPlannerFromConfig(cfg: ResolvedConfig = loadConfig(), opts: PlannerFactoryOptions = {}): IActionPlanner | null {
  if (!cfg.configured || !cfg.provider) return null;
  const provider = cfg.provider === 'claude' ? 'anthropic' : cfg.provider;
  const mode = cfg.agentMode === 'auto' ? (provider === 'anthropic' ? 'computer-use' : 'json') : cfg.agentMode;

  if (mode === 'computer-use') {
    if (provider === 'anthropic') {
      return new AnthropicComputerUsePlanner({
        apiKey: cfg.apiKey || '',
        model: cfg.model || DEFAULT_ANTHROPIC_CU_MODEL,
        baseUrl: anthropicMessagesEndpoint(cfg.baseUrl),
      });
    }
    if (provider === 'openai') {
      return new OpenAIComputerUsePlanner({
        apiKey: cfg.apiKey || '',
        model: cfg.model || DEFAULT_OPENAI_CU_MODEL,
        baseUrl: cfg.baseUrl ? `${cfg.baseUrl.replace(/\/+$/, '').replace(/\/responses$/, '')}/responses` : undefined,
        approveSafetyChecks: opts.approveSafetyChecks,
      });
    }
    throw new Error(`Computer-use mode is only available for the anthropic and openai providers (configured: ${provider}). Use MCCA_AGENT_MODE=json.`);
  }

  if (provider === 'anthropic') {
    return new VLMActionPlanner({
      provider: 'anthropic',
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl || 'https://api.anthropic.com/v1/messages',
      model: cfg.model || 'claude-sonnet-4-5',
    });
  }
  const preset = CHAT_PRESETS[provider] || CHAT_PRESETS.custom;
  const extraHeaders: Record<string, string> =
    provider === 'openrouter' ? { 'HTTP-Referer': 'https://github.com/ms1963/Mercury-Computer-Control-Agent', 'X-Title': 'MCCA' } : {};
  return new VLMActionPlanner({
    provider,
    apiKey: cfg.apiKey,
    baseUrl: chatEndpoint(cfg.baseUrl, preset.url),
    model: cfg.model || preset.model,
    extraHeaders,
  });
}
