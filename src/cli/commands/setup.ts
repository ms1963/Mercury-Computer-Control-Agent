import { SetupWizard } from '../SetupWizard.ts';
import { loadConfig, describeConfig } from '../../config/ConfigLoader.ts';
import type { CliArgs } from './CliArgs.ts';

/** mcca setup [--provider P --key K --lang en|de] */
export async function cmdSetup(cli: CliArgs): Promise<void> {
  const wizard = new SetupWizard();
  const provider = cli.flag('--provider');
  if (cli.has('--provider')) {
    const p = provider || 'openrouter';
    wizard.saveConfig({
      locale: cli.flag('--lang') === 'de' ? 'de' : 'en',
      provider: p,
      apiKey: cli.flag('--key'),
      model: p === 'ollama' ? 'llama3.2-vision' : 'anthropic/claude-3.5-sonnet',
      multiSeatEnabled: true,
      piiShielding: true,
      safetyLevel: 'STRICT',
    });
    console.log(`[MCCA Setup] Non-interactive setup complete. Config written to ${wizard.getConfigPath()} and ${wizard.getEnvPath()}`);
  } else {
    await wizard.runInteractiveWizard();
  }
}

export async function cmdConfig(): Promise<void> {
  console.log(`[MCCA Config] Config file: ${new SetupWizard().getConfigPath()}`);
  console.log(JSON.stringify(describeConfig(loadConfig()), null, 2));
}
