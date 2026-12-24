import { SetupWizard } from '../SetupWizard.ts';
import { loadConfig, describeConfig } from '../../config/ConfigLoader.ts';
import { PROVIDER_PRESETS, canonicalProvider } from '../../config/ProviderPresets.ts';
import type { CliArgs } from './CliArgs.ts';

/** mcca setup [--provider P --key K --model M --base-url U --lang en|de] */
export async function cmdSetup(cli: CliArgs): Promise<void> {
  const wizard = new SetupWizard();
  if (!cli.has('--provider')) {
    await wizard.runInteractiveWizard();
    return;
  }

  const provider = canonicalProvider(cli.flag('--provider') || 'openrouter');
  const preset = PROVIDER_PRESETS[provider];
  if (!preset) {
    console.error(`[MCCA Setup] Unknown provider "${provider}". Available: ${Object.keys(PROVIDER_PRESETS).join(', ')}`);
    process.exitCode = 1;
    return;
  }
  const key = cli.flag('--key');
  // Anthropic and OpenAI pick their default model per agent mode, so none is pinned here.
  const picksModelByMode = provider === 'anthropic' || provider === 'openai';
  wizard.saveConfig({
    locale: cli.flag('--lang') === 'de' ? 'de' : 'en',
    provider,
    apiKey: key,
    baseUrl: cli.flag('--base-url') ?? (preset.keyRequired ? undefined : preset.url),
    model: cli.flag('--model') ?? (picksModelByMode ? undefined : preset.model),
  });
  console.log(`[MCCA Setup] Config written to ${wizard.getConfigPath()} and ${wizard.getEnvPath()}`);
  if (preset.keyRequired && !key) console.warn(`[MCCA Setup] No --key given: ${provider} needs an API key before the first run.`);
  console.log('[MCCA Setup] Next: run "mcca doctor --online" to check the desktop and the model.');
}

export async function cmdConfig(): Promise<void> {
  console.log(`[MCCA Config] Config file: ${new SetupWizard().getConfigPath()}`);
  console.log(JSON.stringify(describeConfig(loadConfig()), null, 2));
}
