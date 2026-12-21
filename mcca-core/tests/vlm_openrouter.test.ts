import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { OpenRouterVLMProvider } from '../src/perception/vlm/OpenRouterVLMProvider.ts';
import { VLMProviderFactory } from '../src/perception/vlm/VLMProviderFactory.ts';

describe('OpenRouter Universal Multi-Provider VLM Gateway Test Suite', () => {
  test('1. Factory creation: Instantiates OpenRouter provider correctly', () => {
    const provider = VLMProviderFactory.createProvider('openrouter');
    assert.ok(provider instanceof OpenRouterVLMProvider);
    assert.ok(provider.getProviderName().includes('OpenRouter-Gateway'));
  });

  test('2. Custom Model & Configuration', () => {
    const provider = new OpenRouterVLMProvider({
      apiKey: 'mock-key-test',
      model: 'google/gemini-2.0-flash-exp:free',
      siteName: 'MCCA Enterprise'
    });

    assert.strictEqual(provider.getModel(), 'google/gemini-2.0-flash-exp:free');
    assert.strictEqual(provider.getProviderName(), 'OpenRouter-Gateway (google/gemini-2.0-flash-exp:free)');
  });

  test('3. Target Grounding & Coordinate Resolution', async () => {
    const provider = new OpenRouterVLMProvider();
    const result = await provider.groundTarget({
      screenshot: Buffer.from('dummy-screenshot-data'),
      targetDescription: 'Save As PDF button',
      displayBounds: { width: 1920, height: 1080 }
    });

    assert.strictEqual(typeof result.x, 'number');
    assert.strictEqual(typeof result.y, 'number');
    assert.ok(result.x > 0);
    assert.ok(result.y > 0);
    assert.strictEqual(result.label, 'Save As PDF button');
    assert.ok(result.confidence > 0.9);
  });

  test('4. Window Structural Analysis', async () => {
    const provider = new OpenRouterVLMProvider();
    const analysis = await provider.analyzeWindow({
      screenshot: Buffer.from('dummy-screenshot-data'),
      windowTitle: 'SAP S/4HANA Finance'
    });

    assert.ok(analysis.summary.includes('OpenRouter'));
    assert.ok(analysis.detectedElements.length >= 1);
    assert.strictEqual(analysis.detectedElements[0].role, 'button');
  });
});
