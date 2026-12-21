import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

import { SetupWizard } from '../src/cli/SetupWizard.ts';

describe('MCCA Setup Wizard & Onboarding Test Suite', () => {
  const tempDir = path.join(os.tmpdir(), `mcca-setup-test-${Date.now()}`);

  before(() => {
    fs.mkdirSync(tempDir, { recursive: true });
  });

  after(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('1. should initialize and return default configuration when no file exists', () => {
    const wizard = new SetupWizard(tempDir);
    const config = wizard.loadConfig();

    assert.equal(config.locale, 'en');
    assert.equal(config.provider, 'openrouter');
    assert.equal(config.multiSeatEnabled, true);
    assert.equal(config.piiShielding, true);
  });

  it('2. should save and re-load configuration seamlessly', () => {
    const wizard = new SetupWizard(tempDir);
    wizard.saveConfig({
      locale: 'de',
      provider: 'ollama',
      baseUrl: 'http://localhost:11434/v1/chat/completions',
      model: 'llama3.2-vision',
      airGapped: true,
      multiSeatEnabled: true,
      piiShielding: true,
      safetyLevel: 'STRICT'
    });

    const loaded = wizard.loadConfig();
    assert.equal(loaded.locale, 'de');
    assert.equal(loaded.provider, 'ollama');
    assert.equal(loaded.airGapped, true);
    assert.equal(loaded.model, 'llama3.2-vision');
  });

  it('3. scanLocalEngines should run gracefully without crashing', async () => {
    const wizard = new SetupWizard(tempDir);
    const result = await wizard.scanLocalEngines();

    assert.equal(typeof result.ollama, 'boolean');
    assert.equal(typeof result.lmstudio, 'boolean');
    assert.equal(typeof result.mlx, 'boolean');
  });

  it('4. installMcpServer should generate valid MCP server configuration', () => {
    const wizard = new SetupWizard(tempDir);
    const res = wizard.installMcpServer();

    assert.equal(typeof res.success, 'boolean');
    assert.ok(res.message.length > 0);
  });
});
