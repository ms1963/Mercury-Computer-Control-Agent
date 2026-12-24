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

  // Fake OpenRouter endpoint (OpenAI chat format) so the REAL request/parse path is exercised offline.
  const fakeFetch = (reply: unknown, seen: any[]) => (async (url: string, init: any) => {
    seen.push({ url, body: JSON.parse(init.body), headers: init.headers });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  test('3. Target Grounding & Coordinate Resolution', async (t) => {
    const seen: any[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = fakeFetch({ x: 812, y: 455, confidence: 0.93, reasoning: 'button bottom right' }, seen);
    t.after(() => { globalThis.fetch = orig; });
    const provider = new OpenRouterVLMProvider({ apiKey: 'sk-or-test' });
    const result = await provider.groundTarget({
      screenshot: Buffer.from('dummy-screenshot-data'),
      targetDescription: 'Save As PDF button',
      displayBounds: { width: 1920, height: 1080 }
    });
    assert.strictEqual(result.x, 812);
    assert.strictEqual(result.y, 455);
    assert.strictEqual(result.label, 'Save As PDF button');
    assert.strictEqual(seen.length, 1);
    assert.strictEqual(seen[0].headers.Authorization, 'Bearer sk-or-test');
  });

  test('4. Window Structural Analysis', async (t) => {
    const seen: any[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = fakeFetch({ summary: 'SAP finance window', elements: [{ label: 'Post', role: 'button', x: 100, y: 200, confidence: 0.9 }, { label: 'bad' }] }, seen);
    t.after(() => { globalThis.fetch = orig; });
    const provider = new OpenRouterVLMProvider({ apiKey: 'sk-or-test' });
    const analysis = await provider.analyzeWindow({
      screenshot: Buffer.from('dummy-screenshot-data'),
      windowTitle: 'SAP S/4HANA Finance'
    });
    assert.strictEqual(analysis.summary, 'SAP finance window');
    assert.strictEqual(analysis.detectedElements.length, 1); // element without coordinates dropped
    assert.strictEqual(analysis.detectedElements[0].role, 'button');
    assert.deepStrictEqual(analysis.detectedElements[0].coordinates, { x: 100, y: 200 });
    assert.ok(seen[0].body.messages[1].content.some((c: any) => c.type === 'image_url'));
  });

  test('5. No key, no invented answer', async () => {
    const provider = new OpenRouterVLMProvider({ apiKey: '' });
    if (!process.env.OPENROUTER_API_KEY) {
      await assert.rejects(provider.analyzeWindow({ screenshot: Buffer.from('x') }), /no API key/);
    }
  });
});
