import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  I18nEngine,
  t,
  VLMProviderFactory,
  UniversalLLMProvider
} from '../../src/index.ts';

describe('MCCA Internationalization (i18n) & Universal LLM Providers Test Suite', () => {

  describe('1. I18nEngine (English & German)', () => {
    it('should translate and interpolate strings in English (EN)', () => {
      const engine = new I18nEngine({ defaultLocale: 'en' });

      assert.equal(engine.getLocale(), 'en');
      assert.equal(engine.getLocaleDisplayName('en'), 'English');

      const welcome = engine.t('cli.welcome', { version: '0.5.0' });
      assert.ok(welcome.includes('MCCA'));
      assert.ok(welcome.includes('v0.5.0'));

      const blocked = engine.t('safety.riskBlocked', { command: 'rm -rf /' });
      assert.ok(blocked.includes('Destructive command "rm -rf /" prohibited'));

      const multiseat = engine.t('multiseat.stealthDispatch', { action: 'click', seatId: 'seat-10' });
      assert.ok(multiseat.includes('without moving primary cursor'));
    });

    it('should translate and interpolate strings in German (DE)', () => {
      const engine = new I18nEngine({ defaultLocale: 'en' });
      engine.setLocale('de');

      assert.equal(engine.getLocale(), 'de');
      assert.equal(engine.getLocaleDisplayName('de'), 'Deutsch');

      const welcome = engine.t('cli.welcome', { version: '0.5.0' });
      assert.ok(welcome.includes('Enterprise Shell v0.5.0'));

      const blocked = engine.t('safety.riskBlocked', { command: 'rm -rf /' });
      assert.ok(blocked.includes('Zerstörerischer Befehl "rm -rf /"'));

      const multiseat = engine.t('multiseat.stealthDispatch', { action: 'Klick', seatId: 'arbeitsplatz-10' });
      assert.ok(multiseat.includes('ohne den Hauptcursor zu bewegen'));

      const pii = engine.t('safety.piiDetected', { type: 'Kreditkarte' });
      assert.ok(pii.includes('PII-Schutz: Sensible Daten maskiert'));
    });

    it('should support global t() helper and fallback smoothly on missing keys', () => {
      const engine = I18nEngine.getInstance();
      engine.setLocale('en');

      const ready = t('common.ready');
      assert.equal(ready, 'Ready');

      const missing = t('non.existent.key');
      assert.equal(missing, 'non.existent.key');
    });
  });

  describe('2. Universal LLM / VLM Connectivity (11+ Providers)', () => {
    const providers = [
      'openrouter',
      'abacus',
      'openai',
      'anthropic',
      'meta',
      'google',
      'grok',
      'lmstudio',
      'ollama',
      'mlx',
      'vllm',
      'custom'
    ] as const;

    for (const p of providers) {
      it(`should send a grounding request and parse the reply via ${p}`, async (t) => {
        // No network in unit tests: only the HTTP layer is replaced.
        const realFetch = globalThis.fetch;
        t.after(() => { globalThis.fetch = realFetch; });
        const text = JSON.stringify({ found: true, x: 640, y: 360, confidence: 0.95, reasoning: 'visible' });
        globalThis.fetch = (async () => {
          const body = p === 'anthropic' ? { content: [{ type: 'text', text }] } : { choices: [{ message: { content: text } }], message: { content: text } };
          return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        }) as typeof fetch;
        const provider = VLMProviderFactory.createProvider(p, { apiKey: 'unit-test' });
        assert.ok(provider.getProviderName().length > 0);

        const res = await provider.groundTarget({
          screenshot: Buffer.from('fake-img-data'),
          targetDescription: 'Submit Order Button',
          displayBounds: { width: 1920, height: 1080 }
        });

        assert.equal(typeof res.x, 'number');
        assert.equal(typeof res.y, 'number');
        assert.ok(res.x >= 0 && res.x <= 1920);
        assert.ok(res.y >= 0 && res.y <= 1080);
        assert.ok((res.confidence ?? 1) > 0.8);
      });
    }

    it('should allow custom BaseURL, API Key, and Model configuration', async (t) => {
      // Fake HTTP endpoint (no network): verifies the request really targets the configured URL/key/model.
      const realFetch = globalThis.fetch;
      const seen: { url?: string; auth?: string; model?: string } = {};
      (globalThis as any).fetch = async (url: any, init: any) => {
        seen.url = String(url);
        const h = init?.headers || {};
        seen.auth = h.Authorization || h.authorization;
        seen.model = JSON.parse(init.body).model;
        const content = JSON.stringify({
          summary: 'Enterprise Accounting Portal main ledger view',
          elements: [{ label: 'Save', role: 'button', x: 35, y: 20, confidence: 0.9 }]
        });
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
          status: 200, headers: { 'content-type': 'application/json' }
        });
      };
      t.after(() => { (globalThis as any).fetch = realFetch; });
      const customProvider = new UniversalLLMProvider({
        provider: 'custom',
        baseUrl: 'http://127.0.0.1:9000/v1/chat/completions',
        apiKey: 'custom-secret-token',
        model: 'deepseek-ai/DeepSeek-VL2'
      });

      assert.equal(customProvider.getBaseUrl(), 'http://127.0.0.1:9000/v1/chat/completions');
      assert.equal(customProvider.getModel(), 'deepseek-ai/DeepSeek-VL2');
      assert.ok(customProvider.getProviderName().includes('deepseek-ai/DeepSeek-VL2'));

      const analysis = await customProvider.analyzeWindow({
        screenshot: Buffer.from('fake-window-data'),
        windowTitle: 'Enterprise Accounting Portal'
      });

      assert.ok(analysis.summary.includes('Enterprise Accounting Portal'));
      assert.ok(analysis.detectedElements.length > 0);
      assert.equal(seen.url, 'http://127.0.0.1:9000/v1/chat/completions');
      assert.equal(seen.auth, 'Bearer custom-secret-token');
      assert.equal(seen.model, 'deepseek-ai/DeepSeek-VL2');
    });
  });

});
