import * as fs from 'node:fs';
import { loadConfig, type ResolvedConfig } from '../../config/ConfigLoader.ts';
import { canonicalProvider, modelEndpoint, providerPreset } from '../../config/ProviderPresets.ts';
import { checkOverlayPrerequisites } from '../../guide/overlay/GuidanceOverlay.ts';
import type { IOSController } from '../../os/IOSController.ts';
import { commandExists } from '../../os/native/CommandRunner.ts';
import { createOSController } from '../../os/OSControllerFactory.ts';
import { decodePng, isPng } from '../../perception/image/PngCodec.ts';
import { TesseractOCRFallback } from '../../perception/ocr/TesseractOCRFallback.ts';
import { postJson } from '../../planner/ModelHttp.ts';
import { createPlannerFromConfig } from '../../planner/PlannerFactory.ts';
import { costSettingsFromEnv, formatUsd, pricesConfigured } from '../../planner/UsageMeter.ts';
import { AuditLogger } from '../../safety/AuditLogger.ts';
import { GlobalStopHotkey } from '../../safety/GlobalStopHotkey.ts';
import { assessLaunch, launchAllowList } from '../../safety/guardrails/RiskClassifier.ts';
import { ScreenshotRedactor } from '../../safety/vault/ScreenshotRedactor.ts';
import { detectRecorder } from '../../voice/MicrophoneRecorder.ts';
import { MAX_OUTPUT_TOKENS_ENV, maxOutputTokensFromEnv, maxOutputTokensSet } from '../../planner/OutputTokens.ts';
import { installLayout, updateHint, type InstallLayout } from '../../runtime/InstallLayout.ts';
import type { CliArgs } from './CliArgs.ts';

export interface DoctorCheck {
  name: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
}

/** True when every pixel has the same colour: typical for a missing screen-recording permission. */
export function isBlankImage(png: Buffer): boolean {
  const { data } = decodePng(png);
  for (let i = 4; i < data.length; i += 4) {
    if (data[i] !== data[0] || data[i + 1] !== data[1] || data[i + 2] !== data[2]) return false;
  }
  return true;
}

export async function checkDesktop(createController: () => Promise<IOSController> = () => createOSController()): Promise<DoctorCheck[]> {
  let os: IOSController;
  try {
    os = await createController();
  } catch (err) {
    return [{ name: 'Desktop', status: 'fail', detail: (err as Error).message }];
  }
  const checks: DoctorCheck[] = [{ name: 'Desktop', status: 'ok', detail: `${os.getPlatform()} controller is ready` }];
  try {
    const { capture } = await os.captureActiveWindow();
    if (!isPng(capture.buffer)) checks.push({ name: 'Screenshot', status: 'fail', detail: 'the capture is not a PNG image' });
    else if (isBlankImage(capture.buffer)) {
      const hint = process.platform === 'darwin' ? ' (grant Screen Recording to your terminal in System Settings)' : '';
      checks.push({ name: 'Screenshot', status: 'warn', detail: `${capture.width}x${capture.height}, but every pixel has the same colour${hint}` });
    } else checks.push({ name: 'Screenshot', status: 'ok', detail: `${capture.width}x${capture.height}` });
  } catch (err) {
    checks.push({ name: 'Screenshot', status: 'fail', detail: (err as Error).message });
  }
  return checks;
}

export async function checkModel(cfg: ResolvedConfig, online: boolean): Promise<DoctorCheck[]> {
  if (!cfg.configured || !cfg.provider) return [{ name: 'Model', status: 'fail', detail: 'no model provider is configured; run "mcca start" (guided, in the browser) or "mcca setup"' }];
  const id = canonicalProvider(cfg.provider);
  const preset = providerPreset(id);
  const model = cfg.model ?? preset.model;
  const checks: DoctorCheck[] = [{ name: 'Model', status: 'ok', detail: `${preset.name}, ${model}` }];
  if (!online) return [...checks, { name: 'Model reply', status: 'warn', detail: 'not tested; use "mcca doctor --online" (sends one short request)' }];

  const url = modelEndpoint(cfg.baseUrl, preset.format, preset.url);
  const headers: Record<string, string> = { ...preset.extraHeaders };
  if (cfg.apiKey && preset.format === 'anthropic') {
    headers['x-api-key'] = cfg.apiKey;
    headers['anthropic-version'] = process.env.MCCA_ANTHROPIC_VERSION || '2023-06-01';
  } else if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  const messages = [{ role: 'user', content: 'Reply with OK.' }];
  // OpenAI's own API rejects max_tokens for its current models; compatible servers often know nothing else.
  const limit = id === 'openai' ? { max_completion_tokens: 64 } : { max_tokens: 64 };
  const started = Date.now();
  try {
    const reply = await postJson(url, headers, { model, messages, ...limit }, { timeoutMs: 30000 });
    const answered = Array.isArray(reply?.choices) || Array.isArray(reply?.content);
    checks.push({
      name: 'Model reply',
      status: answered ? 'ok' : 'fail',
      detail: answered ? `answered in ${Date.now() - started} ms` : 'the endpoint sent an unexpected response format',
    });
  } catch (err) {
    checks.push({ name: 'Model reply', status: 'fail', detail: (err as Error).message });
  }
  return checks;
}

async function checkOptionalTools(): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const add = (name: string, found: boolean, ok: string, missing: string) =>
    checks.push({ name, status: found ? 'ok' : 'warn', detail: found ? ok : missing });

  if (process.platform === 'linux') {
    add('Clipboard', (await commandExists('xclip')) || (await commandExists('xsel')), 'available', 'install xclip');
  }
  add('OCR', await new TesseractOCRFallback().isAvailable(), 'tesseract found', 'install tesseract to read text without the model');
  const recorder = await detectRecorder(16000);
  add('Microphone', !!recorder, `uses ${recorder?.cmd}`, 'no recorder found (arecord, sox or ffmpeg); needed only for "mcca listen"');
  const speech = process.platform === 'darwin' ? ['say'] : process.platform === 'win32' ? ['powershell'] : ['espeak', 'espeak-ng'];
  const found = [];
  for (const cmd of speech) if (await commandExists(cmd)) found.push(cmd);
  add('Speech output', found.length > 0, `uses ${found[0]}`, `install ${speech.join(' or ')}; needed only for "mcca listen"`);
  return checks;
}

/** Starts the real global stop-hotkey listener for a moment to prove it works on this desktop. */
async function checkStopHotkey(): Promise<DoctorCheck> {
  const hk = new GlobalStopHotkey();
  const st = await hk.start();
  hk.stop();
  if (st.active) return { name: 'Stop hotkey', status: 'ok', detail: `${st.combo} stops a running task from any window` };
  return { name: 'Stop hotkey', status: 'warn', detail: `not available: ${st.reason}; Ctrl+C and ~/.mcca/STOP still work` };
}

/** The on-screen overlay used by "mcca guide". Optional: agent mode works without it, so a gap is a warning. */
export async function checkGuidanceOverlay(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): Promise<DoctorCheck> {
  const r = await checkOverlayPrerequisites(platform, env);
  return { name: 'Guide overlay', status: r.ok ? 'ok' : 'warn', detail: r.ok ? r.detail : `"mcca guide" cannot run: ${r.detail}` };
}

/** Checks MCCA_LAUNCH_ALLOW: entries that can never start are errors; on Linux/Windows reports which are installed. */
export async function checkLaunchAllowList(
  env: NodeJS.ProcessEnv = process.env,
  exists: (cmd: string) => Promise<boolean> = commandExists,
  platform: NodeJS.Platform = process.platform
): Promise<DoctorCheck> {
  const list = launchAllowList(env);
  const custom = !!env.MCCA_LAUNCH_ALLOW?.trim();
  if (list.length === 0) return { name: 'Launch list', status: 'ok', detail: 'MCCA_LAUNCH_ALLOW=none: every program start asks for approval' };
  const invalid = custom ? list.filter((a) => assessLaunch(a, [], env).riskLevel === 'CRITICAL_BLOCKED') : [];
  if (invalid.length) {
    return { name: 'Launch list', status: 'fail', detail: `MCCA_LAUNCH_ALLOW contains programs that are always blocked or not plain names: ${invalid.join(', ')}` };
  }
  const source = custom ? 'MCCA_LAUNCH_ALLOW' : 'default list';
  // macOS entries are application names ("Calculator"), which a PATH lookup cannot find.
  if (platform === 'darwin') return { name: 'Launch list', status: 'ok', detail: `${source}: ${list.join(', ')} start without asking` };
  const installed: string[] = [];
  for (const a of list) if (await exists(a)) installed.push(a);
  if (installed.length === 0) {
    return { name: 'Launch list', status: 'warn', detail: `${source}: none of ${list.join(', ')} is installed; other programs still start after approval` };
  }
  return { name: 'Launch list', status: 'ok', detail: `${source}: ${installed.join(', ')} start without asking (${list.length - installed.length} other entries not installed)` };
}

/** MCCA_REDACT_SCREENSHOTS needs Tesseract; a broken setting is an error because tasks would refuse to start. */
export async function checkRedaction(env: NodeJS.ProcessEnv = process.env, redactor?: ScreenshotRedactor | null): Promise<DoctorCheck> {
  let r: ScreenshotRedactor | null;
  try {
    r = redactor !== undefined ? redactor : ScreenshotRedactor.fromEnv(env);
  } catch (err) {
    return { name: 'Redaction', status: 'fail', detail: (err as Error).message };
  }
  if (!r) return { name: 'Redaction', status: 'ok', detail: 'off (MCCA_REDACT_SCREENSHOTS=1 masks secrets and card/IBAN numbers before screenshots leave the machine)' };
  try {
    await r.assertReady();
    return { name: 'Redaction', status: 'ok', detail: `on: ${r.types.join(', ')} are masked in screenshots sent to the model` };
  } catch (err) {
    return { name: 'Redaction', status: 'fail', detail: (err as Error).message };
  }
}

/** MCCA_MAX_OUTPUT_TOKENS: valid value and the effective reply budget. */
export function checkReplyLength(env: NodeJS.ProcessEnv = process.env): DoctorCheck {
  try {
    const n = maxOutputTokensFromEnv(env);
    return { name: 'Reply length', status: 'ok', detail: `${n} output tokens per model reply${maxOutputTokensSet(env) ? ` (${MAX_OUTPUT_TOKENS_ENV})` : ` (default; set ${MAX_OUTPUT_TOKENS_ENV} to change)`}` };
  } catch (err) {
    return { name: 'Reply length', status: 'fail', detail: (err as Error).message };
  }
}

/** MCCA_PRICE_* and MCCA_MAX_COST_USD: valid values, and whether a set limit can actually be enforced. */
export function checkCost(cfg: ResolvedConfig = loadConfig(), env: NodeJS.ProcessEnv = process.env): DoctorCheck {
  let s: ReturnType<typeof costSettingsFromEnv>;
  try {
    s = costSettingsFromEnv(env);
  } catch (err) {
    return { name: 'Cost', status: 'fail', detail: (err as Error).message };
  }
  let providerReports = false;
  try {
    providerReports = !!createPlannerFromConfig(cfg)?.reportsCost;
  } catch {
    /* the Model check reports configuration errors */
  }
  const prices = pricesConfigured(s)
    ? `configured prices ${formatUsd(s.inputPerMTok as number)} input / ${formatUsd(s.outputPerMTok as number)} output per million tokens`
    : providerReports
      ? 'cost reported by the provider (OpenRouter usage accounting)'
      : null;
  if (s.maxCostUsd !== undefined) {
    if (!prices) {
      return {
        name: 'Cost',
        status: 'fail',
        detail: `MCCA_MAX_COST_USD=${s.maxCostUsd} cannot be enforced: this provider reports no cost and MCCA_PRICE_INPUT_PER_MTOK / MCCA_PRICE_OUTPUT_PER_MTOK are not set (tasks would stop at once)`,
      };
    }
    return { name: 'Cost', status: 'ok', detail: `limit ${formatUsd(s.maxCostUsd)} per task; ${prices}` };
  }
  return { name: 'Cost', status: 'ok', detail: prices ? `tokens and ${prices}; no limit (MCCA_MAX_COST_USD)` : 'tokens from the provider usage fields; cost unknown (set MCCA_PRICE_INPUT_PER_MTOK and MCCA_PRICE_OUTPUT_PER_MTOK)' };
}

function checkAudit(): DoctorCheck {
  const file = AuditLogger.defaultLogFile();
  if (!fs.existsSync(file)) return { name: 'Audit log', status: 'ok', detail: 'empty, no task has run yet' };
  const keyFile = file.replace(/audit[\\/]audit\.jsonl$/, 'audit-key.pub.pem');
  try {
    const res = AuditLogger.verifyFile(file, fs.readFileSync(keyFile, 'utf8'));
    return res.ok
      ? { name: 'Audit log', status: 'ok', detail: `${res.entries} entries, chain and signatures valid` }
      : { name: 'Audit log', status: 'fail', detail: `invalid at entry ${res.brokenAt}: ${res.error}` };
  } catch (err) {
    return { name: 'Audit log', status: 'fail', detail: (err as Error).message };
  }
}

const CHANNEL_LABEL: Record<string, string> = {
  source: 'source checkout',
  npm: 'npm package',
  npx: 'npx (temporary cache)',
  installer: 'one-line installer',
  homebrew: 'Homebrew',
  winget: 'winget',
  'windows-portable': 'Windows portable zip',
};

/** How MCCA was installed and how to update it (informational, never fails). */
export function checkInstallation(layout: InstallLayout = installLayout(), platform: NodeJS.Platform = process.platform): DoctorCheck {
  const label = CHANNEL_LABEL[layout.channel ?? 'npm'] ?? layout.channel;
  return { name: 'Installation', status: 'ok', detail: `${label} (${layout.root}); update: ${updateHint(layout, platform)}` };
}

/** Shown instead of the model checks with --no-model: visible as a warning, never a silent pass. */
export const MODEL_SKIPPED: DoctorCheck = { name: 'Model', status: 'warn', detail: 'not checked (--no-model); goals need a model provider, run "mcca start" or "mcca setup"' };

export async function runDoctor(online: boolean, skipModel = false): Promise<DoctorCheck[]> {
  const [major, minor] = process.versions.node.split('.').map(Number);
  // node:sqlite is available without a flag from 22.13 (and 23.4); TypeScript stripping from 22.6.
  const nodeOk = major >= 24 || (major === 22 && minor >= 13) || (major === 23 && minor >= 4);
  return [
    { name: 'Node.js', status: nodeOk ? 'ok' : 'fail', detail: `${process.versions.node}${nodeOk ? '' : ', 22.13 or newer is required (node:sqlite)'}` },
    checkInstallation(),
    ...(await checkDesktop()),
    ...(skipModel ? [MODEL_SKIPPED] : await checkModel(loadConfig(), online)),
    ...(await checkOptionalTools()),
    await checkStopHotkey(),
    await checkGuidanceOverlay(),
    await checkLaunchAllowList(),
    await checkRedaction(),
    checkReplyLength(),
    checkCost(),
    checkAudit(),
  ];
}

/**
 * mcca doctor [--online] [--no-model] [--json]: checks everything a goal needs before the first run.
 * --no-model skips the model checks (for CI machines and desktop checks without an API key); it cannot be combined with --online.
 */
export async function cmdDoctor(cli: CliArgs): Promise<void> {
  if (cli.has('--no-model') && cli.has('--online')) {
    console.error('mcca doctor: --online tests the model and --no-model skips it; use one of them.');
    process.exitCode = 2;
    return;
  }
  const checks = await runDoctor(cli.has('--online'), cli.has('--no-model'));
  const failed = checks.filter((c) => c.status === 'fail').length;
  if (cli.has('--json')) console.log(JSON.stringify({ ok: failed === 0, checks }, null, 2));
  else {
    const label = { ok: 'OK  ', warn: 'WARN', fail: 'FAIL' };
    for (const c of checks) console.log(`${label[c.status]}  ${c.name.padEnd(14)} ${c.detail}`);
    console.log(failed ? `\n${failed} required check(s) failed.` : '\nMCCA is ready. Try: mcca run "Open the calculator and compute 9 * 8"');
  }
  if (failed) process.exitCode = 1;
}
