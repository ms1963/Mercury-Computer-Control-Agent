import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseEnv } from 'node:util';
import { mccaHome } from './paths.ts';
import { canonicalProvider, PROVIDER_PRESETS, providerPreset } from './ProviderPresets.ts';

/** Providers that run locally and therefore do not need an API key. */
export const LOCAL_PROVIDERS = new Set(Object.keys(PROVIDER_PRESETS).filter((p) => !PROVIDER_PRESETS[p].keyRequired));

export type AgentMode = 'auto' | 'computer-use' | 'json';

export interface ResolvedConfig {
  provider?: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  /** 'computer-use' = native Anthropic/OpenAI computer-use tool; 'json' = generic vision model with JSON actions. */
  agentMode: AgentMode;
  locale: string;
  /** True when a provider is configured well enough to attempt real model calls. */
  configured: boolean;
  sources: string[];
}

let envLoaded = false;
/** Variables that came from the .env file (not from the real environment), so a reload can replace them. */
const keysFromFile = new Set<string>();
/** Variables that were set before the file was read: they override the file and config.json. */
let externalEnvKeys: string[] | null = null;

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
  for (const k of Object.keys(process.env)) if (!(k in before)) keysFromFile.add(k);
  externalEnvKeys ??= Object.keys(before);
  // The file belongs to the provider chosen in the wizard. If the caller selected another provider,
  // the file's key, endpoint and model must not be sent to that other vendor.
  const chosen = before.MCCA_LLM_PROVIDER || before.MCCA_VLM_PROVIDER;
  const fromFile = parseEnv(fs.readFileSync(envFile, 'utf8')).MCCA_LLM_PROVIDER;
  if (chosen && fromFile && canonicalProvider(chosen) !== canonicalProvider(fromFile)) {
    for (const k of ['MCCA_LLM_API_KEY', 'MCCA_LLM_BASE_URL', 'MCCA_LLM_MODEL']) if (before[k] === undefined) delete process.env[k];
  }
  return true;
}

/**
 * Re-reads ~/.mcca/.env after `mcca setup` / `mcca start` rewrote it in this process: values that came from the
 * old file are removed first, values from the real environment stay (and keep winning).
 */
export function reloadUserEnv(envFile: string = path.join(mccaHome(), '.env')): boolean {
  for (const k of keysFromFile) delete process.env[k];
  keysFromFile.clear();
  envLoaded = false;
  return loadUserEnv(envFile);
}

/**
 * Variables that select or configure the model, set in the real environment (they override config.json).
 * With a provider ("" = none chosen yet), only that provider's key variables are listed besides the generic MCCA ones.
 */
export function modelEnvOverrides(env: NodeJS.ProcessEnv = process.env, provider?: string): string[] {
  const names = new Set(['MCCA_LLM_PROVIDER', 'MCCA_VLM_PROVIDER', 'MCCA_LLM_API_KEY', 'MCCA_LLM_BASE_URL', 'MCCA_LLM_MODEL', 'MCCA_AGENT_MODE']);
  const presets = provider === undefined ? Object.values(PROVIDER_PRESETS) : [PROVIDER_PRESETS[provider]].filter(Boolean);
  for (const p of presets) for (const k of p.keyEnv) names.add(k);
  return [...names].filter((k) => env[k] && !keysFromFile.has(k) && (externalEnvKeys === null || externalEnvKeys.includes(k)));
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

  const fileProvider = typeof file.provider === 'string' ? canonicalProvider(file.provider) : undefined;
  const provider = pick(['MCCA_LLM_PROVIDER', 'MCCA_VLM_PROVIDER'], 'provider')?.toLowerCase();
  // Key, endpoint and model in config.json are only valid for the provider they were saved with.
  if (provider && fileProvider && canonicalProvider(provider) !== fileProvider) {
    delete file.apiKey;
    delete file.baseUrl;
    delete file.model;
  }
  const apiKey = pick(['MCCA_LLM_API_KEY', ...(provider ? providerPreset(provider).keyEnv : [])], 'apiKey');
  const baseUrl = pick(['MCCA_LLM_BASE_URL'], 'baseUrl');
  const model = pick(['MCCA_LLM_MODEL'], 'model');
  const agentMode = (pick(['MCCA_AGENT_MODE'], 'agentMode') || 'auto') as AgentMode;

  const configured = !!provider && (!!apiKey || LOCAL_PROVIDERS.has(canonicalProvider(provider)));
  return {
    provider,
    apiKey,
    baseUrl,
    model,
    agentMode,
    locale: pick(['MCCA_LOCALE'], 'locale') || 'en',
    configured,
    sources,
  };
}

/** Same as loadConfig() but with the API key masked, for display. */
export function describeConfig(cfg: ResolvedConfig): Record<string, unknown> {
  return { ...cfg, apiKey: cfg.apiKey ? `${cfg.apiKey.slice(0, 4)}…(${cfg.apiKey.length} chars)` : undefined };
}
