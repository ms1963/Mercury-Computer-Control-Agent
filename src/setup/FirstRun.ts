import { execFile, spawn } from 'node:child_process';
import { loadConfig, modelEnvOverrides, reloadUserEnv, type ResolvedConfig } from '../config/ConfigLoader.ts';
import { canonicalProvider, PROVIDER_PRESETS, providerPreset } from '../config/ProviderPresets.ts';
import { SetupWizard, type MCCAConfig } from '../cli/SetupWizard.ts';
import { checkDesktop, checkModel, type DoctorCheck } from '../cli/commands/doctor.ts';
import type { IOSController } from '../os/IOSController.ts';
import { findMissingLinuxTools, type MissingTools } from './LinuxTools.ts';

/**
 * The logic behind `mcca start` (guided first run in the browser). It reuses the setup wizard (same files,
 * same 0600 permissions) and the doctor checks; the web console only exposes it behind its token.
 */

/** Providers offered on the start page, in this order. Local ones need no key. */
export const START_PROVIDERS = ['openrouter', 'anthropic', 'openai', 'google', 'grok', 'abacus', 'ollama', 'lmstudio'] as const;

/** Where a beginner gets a key, per provider. */
const KEY_PAGES: Record<string, string> = {
  openrouter: 'https://openrouter.ai/keys',
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/app/apikey',
  grok: 'https://console.x.ai/',
  abacus: 'https://abacus.ai/app/profile/apikey',
};

export interface ProviderChoice {
  id: string;
  name: string;
  keyRequired: boolean;
  defaultModel: string;
  keyPage: string | null;
  local: boolean;
}

export function providerChoices(): ProviderChoice[] {
  return START_PROVIDERS.map((id) => {
    const p = PROVIDER_PRESETS[id];
    return { id, name: p.name, keyRequired: p.keyRequired, defaultModel: p.model, keyPage: KEY_PAGES[id] ?? null, local: !p.keyRequired };
  });
}

export class SetupInputError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'SetupInputError';
  }
}

export interface SetupInput {
  provider?: unknown;
  apiKey?: unknown;
  model?: unknown;
  baseUrl?: unknown;
}

/** Visible ASCII only: keys, model names and URLs never contain spaces or line breaks (a line break would inject lines into .env). */
const SAFE_VALUE = /^[\x21-\x7e]+$/;

function optionalText(v: unknown, what: string, max: number): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new SetupInputError(`${what} must be text.`);
  const t = v.trim();
  if (!t) return undefined;
  if (t.length > max) throw new SetupInputError(`${what} is too long.`);
  if (!SAFE_VALUE.test(t)) throw new SetupInputError(`${what} must not contain spaces or line breaks. Copy it again without extra characters.`);
  return t;
}

/** What the start page may know about the configuration. Never the key, not even a part of it. */
export interface SetupState {
  configured: boolean;
  provider: string | null;
  providerName: string | null;
  model: string | null;
  apiKeySet: boolean;
  /** Environment variables that override what the page saves. */
  envOverrides: string[];
  providers: ProviderChoice[];
  platform: NodeJS.Platform;
}

export function setupState(cfg: ResolvedConfig = loadConfig()): SetupState {
  const id = cfg.provider ? canonicalProvider(cfg.provider) : null;
  return {
    configured: cfg.configured,
    provider: id,
    providerName: id && PROVIDER_PRESETS[id] ? PROVIDER_PRESETS[id].name : null,
    model: cfg.model ?? (id && PROVIDER_PRESETS[id] ? PROVIDER_PRESETS[id].model : null),
    apiKeySet: !!cfg.apiKey,
    envOverrides: modelEnvOverrides(process.env, id ?? ''),
    providers: providerChoices(),
    platform: process.platform,
  };
}

/**
 * Saves the provider choice exactly like `mcca setup --provider ... --key ...` and reloads it into this process.
 * An empty key keeps the saved key of the same provider; a key is never echoed back.
 */
export function saveSetup(input: SetupInput, wizard: SetupWizard = new SetupWizard()): SetupState {
  const raw = optionalText(input.provider, 'Provider', 40);
  if (!raw) throw new SetupInputError('Choose a provider first.');
  const provider = canonicalProvider(raw);
  if (!PROVIDER_PRESETS[provider]) throw new SetupInputError(`Unknown provider "${raw}".`);
  const preset = providerPreset(provider);
  let apiKey = optionalText(input.apiKey, 'The API key', 512);
  const model = optionalText(input.model, 'The model name', 200);
  const baseUrl = optionalText(input.baseUrl, 'The server address', 500);
  if (baseUrl && !/^https?:\/\/[^/]+/i.test(baseUrl)) throw new SetupInputError('The server address must start with http:// or https://');

  const previous = wizard.loadConfig();
  if (!apiKey && previous.apiKey && canonicalProvider(previous.provider || '') === provider) apiKey = previous.apiKey;
  if (preset.keyRequired && !apiKey && !preset.keyEnv.some((k) => process.env[k])) {
    throw new SetupInputError(`${preset.name} needs an API key. Paste it into the key field.`);
  }
  if (apiKey && apiKey.length < 8) throw new SetupInputError('This key looks too short. Copy the whole key.');

  const picksModelByMode = provider === 'anthropic' || provider === 'openai';
  const cfg: MCCAConfig = {
    locale: previous.locale === 'de' ? 'de' : 'en',
    provider,
    baseUrl: baseUrl ?? (preset.keyRequired ? undefined : preset.url),
    model: model ?? (picksModelByMode ? undefined : preset.model),
  };
  if (apiKey) cfg.apiKey = apiKey;
  wizard.saveConfig(cfg);
  reloadUserEnv(wizard.getEnvPath());
  return setupState(loadConfig());
}

export interface FriendlyResult {
  ok: boolean;
  title: string;
  /** What happened, in plain words. */
  message: string;
  /** What to do next when it did not work. */
  next?: string;
}

/** Removes the key from any text that might be shown (error bodies sometimes echo request data). */
export function redactSecret(text: string, secret?: string): string {
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join('[your key]');
}

export function explainModelError(message: string, cfg: ResolvedConfig): string {
  const id = canonicalProvider(cfg.provider || '');
  const name = PROVIDER_PRESETS[id]?.name ?? 'the provider';
  if (/ECONNREFUSED|fetch failed|ENOTFOUND|EAI_AGAIN|ECONNRESET|connect/i.test(message)) {
    if (id === 'ollama') return 'Ollama does not answer. Start the Ollama app (or run "ollama serve") and download a vision model with "ollama pull llama3.2-vision", then test again.';
    if (id === 'lmstudio') return 'LM Studio does not answer. Open LM Studio, load a vision model and start its local server, then test again.';
    return `${name} could not be reached. Check your internet connection and test again.`;
  }
  if (/\b401\b|\b403\b|unauthori[sz]ed|invalid.*key|authentication/i.test(message)) return `${name} rejected the key. Copy the whole key again from your account page and save it.`;
  if (/\b402\b|credit|balance|insufficient|quota|billing/i.test(message)) return `Your ${name} account has no credit left for this model. Add credit on the provider's website or choose another model.`;
  if (/\b404\b|not.?found|no such model|does not exist|model/i.test(message)) return `${name} does not know this model name. Leave the model field empty to use the default, or copy the exact name from the provider's model list.`;
  if (/\b429\b|rate/i.test(message)) return `${name} is limiting requests right now. Wait a minute and test again.`;
  if (/timeout|timed out|abort/i.test(message)) return `${name} took too long to answer. Test again; if it keeps happening, choose a faster model.`;
  return 'Check the provider, the key and the model name, then test again.';
}

/** Sends one short real request to the configured model (the same request as "mcca doctor --online"). */
export async function testModelConnection(
  cfg: ResolvedConfig = loadConfig(),
  check: (c: ResolvedConfig, online: boolean) => Promise<DoctorCheck[]> = checkModel
): Promise<FriendlyResult> {
  if (!cfg.configured || !cfg.provider) {
    return { ok: false, title: 'No model chosen yet', message: 'MCCA does not know which AI model to use.', next: 'Go back to step 1, choose a provider and save.' };
  }
  const checks = await check(cfg, true);
  const reply = checks.find((c) => c.name === 'Model reply');
  const setup = checks.find((c) => c.name === 'Model');
  if (reply?.status === 'ok') {
    return { ok: true, title: 'The model answered', message: `${setup?.detail ?? 'Model'}: ${reply.detail}.` };
  }
  const raw = redactSecret(reply?.detail ?? setup?.detail ?? 'no answer', cfg.apiKey);
  return { ok: false, title: 'The model did not answer', message: raw, next: explainModelError(raw, cfg) };
}

export type SettingsPane = 'accessibility' | 'screen-recording';

/** macOS System Settings pages for the two permissions MCCA needs. */
export const MACOS_SETTINGS_URLS: Record<SettingsPane, string> = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  'screen-recording': 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
};

export interface PermissionItem {
  id: string;
  title: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
  /** Plain-language fix. */
  fix?: string;
  /** Exact terminal command for the fix (Linux packages). */
  command?: string;
  /** macOS settings page the user has to open. */
  settings?: SettingsPane;
}

export interface PermissionReport {
  platform: NodeJS.Platform;
  ready: boolean;
  items: PermissionItem[];
}

export interface PermissionDeps {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  linuxTools?: () => Promise<MissingTools>;
  desktop?: (createController?: () => Promise<IOSController>) => Promise<DoctorCheck[]>;
}

/** Real checks of everything the test task needs: helper programs, desktop access, screenshots. */
export async function checkPermissions(deps: PermissionDeps = {}): Promise<PermissionReport> {
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const desktop = deps.desktop ?? ((c) => checkDesktop(c));
  const items: PermissionItem[] = [];

  if (platform === 'linux') {
    const tools = await (deps.linuxTools ?? (() => findMissingLinuxTools({ env })))();
    const requiredMissing = tools.missing.filter((m) => m.required);
    const optionalMissing = tools.missing.filter((m) => !m.required);
    const fixFor = (list: typeof tools.missing) =>
      tools.command
        ? 'Copy this command into a terminal, run it (it asks for your password), then press "Check again".'
        : `Install these programs with your system's software manager: ${list.map((m) => m.package ?? m.purpose).join(', ')}.`;
    if (requiredMissing.length) {
      items.push({
        id: 'linux-tools',
        title: 'Helper programs',
        status: 'fail',
        detail: `Missing: ${requiredMissing.map((m) => m.purpose).join(', ')}${optionalMissing.length ? `; optional: ${optionalMissing.map((m) => m.purpose).join(', ')}` : ''}.`,
        fix: fixFor(tools.missing),
        command: tools.command ?? undefined,
      });
      return { platform, ready: false, items };
    }
    items.push({
      id: 'linux-tools',
      title: 'Helper programs',
      status: optionalMissing.length ? 'warn' : 'ok',
      detail: optionalMissing.length
        ? `Everything needed is installed. Optional, for ${optionalMissing.map((m) => m.purpose).join(' and ')}: not installed.`
        : `Everything is installed (${tools.session === 'wayland' ? 'Wayland' : 'X11'} desktop).`,
      fix: optionalMissing.length ? fixFor(optionalMissing) : undefined,
      command: optionalMissing.length ? (tools.command ?? undefined) : undefined,
    });
  }

  const checks = await desktop();
  const ctl = checks.find((c) => c.name === 'Desktop');
  const shot = checks.find((c) => c.name === 'Screenshot');
  if (platform === 'darwin') {
    const axDenied = ctl?.status === 'fail' && /accessibility/i.test(ctl.detail);
    items.push({
      id: 'accessibility',
      title: 'Accessibility (mouse and keyboard)',
      status: ctl?.status === 'ok' ? 'ok' : 'fail',
      detail: ctl?.status === 'ok' ? 'Allowed.' : (ctl?.detail ?? 'not checked'),
      fix: axDenied || ctl?.status !== 'ok'
        ? 'Open the settings page, switch on the app you started MCCA from (for example Terminal or iTerm), then quit and reopen that app, run "mcca start" again and press "Check again".'
        : undefined,
      settings: ctl?.status === 'ok' ? undefined : 'accessibility',
    });
    const shotOk = shot?.status === 'ok';
    items.push({
      id: 'screen-recording',
      title: 'Screen Recording (screenshots)',
      status: shot ? (shotOk ? 'ok' : 'fail') : 'fail',
      detail: shot ? (shotOk ? `Allowed (${shot.detail}).` : shot.detail) : 'Not checked yet: Accessibility must be allowed first.',
      fix: shotOk ? undefined : 'Open the settings page, switch on the app you started MCCA from, then quit and reopen that app, run "mcca start" again and press "Check again".',
      settings: shotOk ? undefined : 'screen-recording',
    });
  } else {
    items.push({
      id: 'desktop',
      title: 'Desktop control',
      status: ctl?.status === 'ok' ? 'ok' : 'fail',
      detail: ctl?.status === 'ok' ? 'MCCA can use the mouse and keyboard.' : (ctl?.detail ?? 'not checked'),
      fix: ctl?.status === 'ok' ? undefined : platform === 'linux' ? 'Start "mcca start" from a terminal inside your desktop session (not over SSH), then press "Check again".' : 'Start "mcca start" from a normal (not elevated) terminal on this desktop, then press "Check again".',
    });
    if (shot) {
      items.push({
        id: 'screenshot',
        title: 'Screenshots',
        status: shot.status,
        detail: shot.status === 'ok' ? `Working (${shot.detail}).` : shot.detail,
        fix: shot.status === 'ok' ? undefined : 'MCCA could not take a usable screenshot. Make sure the screen is not locked, then press "Check again".',
      });
    }
  }
  return { platform, ready: items.every((i) => i.status !== 'fail'), items };
}

/** Opens a macOS settings page. Only the two fixed pages above can be opened. */
export function openMacSettings(pane: unknown, run: (cmd: string, args: string[]) => Promise<void> = runDetached): Promise<void> {
  if (process.platform !== 'darwin') return Promise.reject(new SetupInputError('Settings pages can only be opened on macOS.'));
  const url = typeof pane === 'string' ? MACOS_SETTINGS_URLS[pane as SettingsPane] : undefined;
  if (!url) return Promise.reject(new SetupInputError('Unknown settings page.'));
  return run('open', [url]);
}

function runDetached(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 10000 }, (err) => (err ? reject(err) : resolve()));
  });
}

/** Opens the default browser; resolves false when no browser could be started (the caller then prints the URL). */
export function openBrowser(url: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  let cmd: string;
  let args: string[];
  if (platform === 'darwin') [cmd, args] = ['open', [url]];
  else if (platform === 'win32') [cmd, args] = ['cmd', ['/c', 'start', '""', url]];
  else {
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return Promise.resolve(false);
    [cmd, args] = ['xdg-open', [url]];
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (!settled) {
        settled = true;
        resolve(ok);
      }
    };
    try {
      // Detached: xdg-open can stay alive as long as the browser runs; MCCA must not wait for it or kill it.
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: platform === 'win32' });
      child.once('error', () => done(false));
      child.once('exit', (code) => done(code === 0));
      // Still running after 3 s means a browser was started and is in use.
      setTimeout(() => done(true), 3000).unref();
      child.unref();
    } catch {
      done(false);
    }
  });
}
