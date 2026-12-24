import * as fs from 'node:fs';
import * as path from 'node:path';
import { mccaHome } from './paths.ts';

/** Providers that run locally and therefore do not need an API key. */
export const LOCAL_PROVIDERS = new Set(['ollama', 'lmstudio', 'mlx', 'vllm', 'custom', 'meta', 'local']);

export type AgentMode = 'auto' | 'computer-use' | 'json';

export interface ResolvedConfig {
  provider?: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  /** 'computer-use' = native Anthropic/OpenAI computer-use tool; 'json' = generic vision model with JSON actions. */
  agentMode: AgentMode;
  locale: string;
  safetyLevel: string;
  /** True when a provider is configured well enough to attempt real model calls. */
  configured: boolean;
  sources: string[];
}

let envLoaded = false;

/**
 * Loads ~/.mcca/.env into process.env once. Values that are already set in the
 * environment win, so `FOO=bar mcca run ...` always overrides the file.
 */
export function loadUserEnv(envFile: string = path.join(mccaHome(), '.env')): boolean {
  if (envLoaded || !fs.existsSync(envFile)) return false;
  envLoaded = true;
  const before = { ...process.env };
  try {
    process.loadEnvFile(envFile);
  } catch (err: any) {
    console.warn(`[MCCA Config] Could not read ${envFile}: ${err.message}`);
    return false;
  }
  for (const [k, v] of Object.entries(before)) process.env[k] = v;
  return true;
}

function readJson(file: string): Record<string, any> | null {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err: any) {
    console.warn(`[MCCA Config] Ignoring unreadable config ${file}: ${err.message}`);
    return null;
  }
}

/**
 * Resolves the effective configuration: environment variables > ~/.mcca/config.json.
 * This is what `mcca setup` writes and what `mcca run` / the agent use.
 */
export function loadConfig(options: { configFile?: string; loadEnv?: boolean } = {}): ResolvedConfig {
  if (options.loadEnv !== false) loadUserEnv();
  const configFile = options.configFile || path.join(mccaHome(), 'config.json');
  const file = readJson(configFile) || {};
  const env = process.env;
  const sources: string[] = [];
  if (Object.keys(file).length) sources.push(configFile);

  const pick = (envKeys: string[], fileKey: string): string | undefined => {
    for (const k of envKeys) {
      if (env[k]) {
        if (!sources.includes('env')) sources.push('env');
        return env[k];
      }
    }
    return file[fileKey] || undefined;
  };

  const provider = pick(['MCCA_LLM_PROVIDER', 'MCCA_VLM_PROVIDER'], 'provider')?.toLowerCase();
  const providerKeyEnv: Record<string, string[]> = {
    openrouter: ['OPENROUTER_API_KEY'],
    anthropic: ['ANTHROPIC_API_KEY'],
    claude: ['ANTHROPIC_API_KEY'],
    openai: ['OPENAI_API_KEY'],
    google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    grok: ['XAI_API_KEY'],
    xai: ['XAI_API_KEY'],
    abacus: ['ABACUS_API_KEY'],
  };
  const apiKey = pick(['MCCA_LLM_API_KEY', ...(providerKeyEnv[provider || ''] || [])], 'apiKey');
  const baseUrl = pick(['MCCA_LLM_BASE_URL'], 'baseUrl');
  const model = pick(['MCCA_LLM_MODEL'], 'model');
  const agentMode = (pick(['MCCA_AGENT_MODE'], 'agentMode') || 'auto') as AgentMode;

  const configured = !!provider && (!!apiKey || LOCAL_PROVIDERS.has(provider));
  return {
    provider,
    apiKey,
    baseUrl,
    model,
    agentMode,
    locale: pick(['MCCA_LOCALE'], 'locale') || 'en',
    safetyLevel: pick(['MCCA_SAFETY_LEVEL'], 'safetyLevel') || 'STRICT',
    configured,
    sources,
  };
}

/** Same as loadConfig() but with the API key masked, for display. */
export function describeConfig(cfg: ResolvedConfig): Record<string, unknown> {
  return { ...cfg, apiKey: cfg.apiKey ? `${cfg.apiKey.slice(0, 4)}…(${cfg.apiKey.length} chars)` : undefined };
}
