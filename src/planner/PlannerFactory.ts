import { loadConfig, type ResolvedConfig } from '../config/ConfigLoader.ts';
import { canonicalProvider, modelEndpoint, providerPreset } from '../config/ProviderPresets.ts';
import type { IActionPlanner } from './IActionPlanner.ts';
import { VLMActionPlanner } from './VLMActionPlanner.ts';
import { AnthropicComputerUsePlanner } from './AnthropicComputerUsePlanner.ts';
import { OpenAIComputerUsePlanner } from './OpenAIComputerUsePlanner.ts';
import { maxOutputTokensFromEnv, maxOutputTokensSet } from './OutputTokens.ts';

export const DEFAULT_ANTHROPIC_CU_MODEL = 'claude-opus-5-6';
export const DEFAULT_OPENAI_CU_MODEL = 'gpt-6-astra';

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
  const provider = canonicalProvider(cfg.provider);
  const preset = providerPreset(provider);
  const mode = cfg.agentMode === 'auto' ? (provider === 'anthropic' ? 'computer-use' : 'json') : cfg.agentMode;
  // Invalid values fail here with the reason (no silent fallback to the default).
  const maxOutputTokens = maxOutputTokensFromEnv();

  if (mode === 'computer-use') {
    if (provider === 'anthropic') {
      return new AnthropicComputerUsePlanner({
        apiKey: cfg.apiKey || '',
        model: cfg.model || DEFAULT_ANTHROPIC_CU_MODEL,
        baseUrl: cfg.baseUrl ? modelEndpoint(cfg.baseUrl, 'anthropic', preset.url) : undefined,
        // Native computer-use keeps its own default (2048) unless MCCA_MAX_OUTPUT_TOKENS is set.
        ...(maxOutputTokensSet() ? { maxTokens: maxOutputTokens } : {}),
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

  return new VLMActionPlanner({
    provider,
    apiKey: cfg.apiKey,
    baseUrl: modelEndpoint(cfg.baseUrl, preset.format, preset.url),
    model: cfg.model || preset.model,
    extraHeaders: preset.extraHeaders,
    maxOutputTokens,
  });
}
