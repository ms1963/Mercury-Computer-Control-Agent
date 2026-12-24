import { test, describe } from 'node:test';
import * as fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { encodePng, decodePng } from '../src/perception/image/PngCodec.ts';

const HAS = (bin: string) => spawnSync('which', [bin]).status === 0;
import * as assert from 'node:assert/strict';

import { DisplayManager } from '../src/os/display/DisplayManager.ts';
import { NativeOSBridge } from '../src/os/native/NativeOSBridge.ts';
import { VLMProviderFactory } from '../src/perception/vlm/VLMProviderFactory.ts';
import { SQLiteWorldModelStorage } from '../src/learning/storage/SQLiteWorldModelStorage.ts';
import { EdgeDetectionSegmenter } from '../src/perception/ocr/EdgeDetectionSegmenter.ts';
import { TesseractOCRFallback } from '../src/perception/ocr/TesseractOCRFallback.ts';
import { HumanTakeoverManager } from '../src/safety/hitl/HumanTakeoverManager.ts';
import { UISettleDetector } from '../src/perception/motion/UISettleDetector.ts';
import { CredentialVault } from '../src/safety/vault/CredentialVault.ts';
import { PIIRedactor } from '../src/safety/vault/PIIRedactor.ts';
import { BacktrackingManager } from '../src/learning/recovery/BacktrackingManager.ts';
import { VisualHUDOverlay } from '../src/os/hud/VisualHUDOverlay.ts';
import { CDPBrowserBridge } from '../src/os/browser/CDPBrowserBridge.ts';
import { HybridEngineRouter } from '../src/os/browser/HybridEngineRouter.ts';
import { VirtualOSController } from '../src/os/VirtualOSController.ts';

describe('MCCA Enterprise Production Hardening Test Suite', () => {
  test('1. DisplayManager: Multi-monitor, DPI scaling & coordinate normalization', () => {
    const dm = new DisplayManager([
      {
        id: 'disp-main',
        name: '4K Main Monitor',
        bounds: { x: 0, y: 0, width: 3840, height: 2160 },
        workArea: { x: 0, y: 0, width: 3840, height: 2100 },
        scaleFactor: 1.5,
        isPrimary: true,
        orientation: 'landscape',
      },
      {
        id: 'disp-left',
        name: 'FHD Side Monitor',
        bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
        workArea: { x: -1920, y: 0, width: 1920, height: 1080 },
        scaleFactor: 1.0,
        isPrimary: false,
        orientation: 'landscape',
      },
    ]);

    // Primary display identification
    assert.strictEqual(dm.getPrimaryDisplay().id, 'disp-main');

    // Negative desktop point lookup
    const leftTarget = dm.getDisplayForPoint(-500, 400);
    assert.strictEqual(leftTarget.id, 'disp-left');

    // Coordinate normalization and denormalization
    const norm = dm.normalizeCoordinates(1920, 1080, 'disp-main');
    assert.strictEqual(norm.u, 0.5);
    assert.strictEqual(norm.v, 0.5);

    const denorm = dm.denormalizeCoordinates(0.5, 0.5, 'disp-main');
    assert.strictEqual(denorm.x, 1920);
    assert.strictEqual(denorm.y, 1080);

    // DPI scaling
    assert.strictEqual(dm.scaleToPhysical(100, 'disp-main'), 150);
    assert.strictEqual(dm.scaleToVirtual(150, 'disp-main'), 100);

    // Combined bounds
    const combined = dm.getCombinedVirtualDesktopBounds();
    assert.strictEqual(combined.x, -1920);
    assert.strictEqual(combined.width, 5760);
  });

  test('2. NativeOSBridge: Low-latency binding abstraction', { skip: !(process.platform === 'linux' && process.env.DISPLAY && HAS('xdotool')) && 'needs a Linux X display with xdotool' }, async () => {
    const bridge = new NativeOSBridge();
    assert.ok(bridge.getPlatform());
    const binding = bridge.getBinding();
    assert.ok(binding.isAvailable());

    const mouseOk = await binding.sendMouseMove(100, 200);
    assert.strictEqual(mouseOk, true);

    // A bare X server (CI) has no windows, so open one to enumerate.
    const app = HAS('xcalc') ? spawn('xcalc', [], { stdio: 'ignore' }) : null;
    try {
      let handles: unknown[] = await binding.enumerateWindowHandles();
      for (let i = 0; app && handles.length === 0 && i < 30; i++) {
        await new Promise((r) => setTimeout(r, 100));
        handles = await binding.enumerateWindowHandles();
      }
      assert.ok(Array.isArray(handles));
      if (app) assert.ok(handles.length > 0, 'xcalc window was not enumerated');
    } finally {
      app?.kill();
    }
  });

  test('3. Multimodal VLM Providers: Claude, OpenAI, Ollama & Factory', async () => {
    const claude = VLMProviderFactory.createProvider('claude');
    assert.ok(claude.getProviderName().includes('Claude'));

    // Without an API key the real provider refuses instead of inventing an answer.
    if (!process.env.ANTHROPIC_API_KEY && !process.env.MCCA_LLM_API_KEY) {
      await assert.rejects(claude.groundTarget({ screenshot: Buffer.from('not-a-png'), targetDescription: 'Save Button' }), /no API key/);
    }

    const openai = VLMProviderFactory.createProvider('openai');
    assert.ok(openai.getProviderName().includes('OpenAI'));

    const ollama = VLMProviderFactory.createProvider('ollama');
    assert.ok(ollama.getProviderName().includes('Ollama'));
  });

  test('4. SQLiteWorldModelStorage: ACID relational world model', async () => {
    const storage = new SQLiteWorldModelStorage({ dbPath: ':memory:' });
    await storage.initialize();

    // Save & get state node
    await storage.saveStateNode({
      stateId: 'state-doc-1',
      appId: 'word',
      windowTitle: 'Document 1 - Word',
      pHash: '',
      visitCount: 1,
      isModal: false,
      discoveredAt: Date.now(),
    });

    const loadedNode = await storage.getStateNode('state-doc-1');
    assert.ok(loadedNode);
    assert.strictEqual(loadedNode?.windowTitle, 'Document 1 - Word');

    // Transitions
    await storage.recordTransition('state-doc-1', 'key:Ctrl+s', 'state-save-dialog');
    const transitions = await storage.getTransitions('state-doc-1');
    assert.strictEqual(transitions.length, 1);
    assert.strictEqual(transitions[0].toState, 'state-save-dialog');

    // Q-values
    await storage.saveQValue('state-doc-1', 'key:Ctrl+s', 4.5);
    const qvals = await storage.getQValues('state-doc-1');
    assert.strictEqual(qvals['key:Ctrl+s'], 4.5);

    // App profile
    await storage.saveAppProfile({
      appIdentifier: 'word',
      processName: 'Microsoft Word',
      knownWindowArchetypes: new Map(),
      frequentShortcuts: new Map([['Save Document', 'Ctrl+S']]),
      averageActionLatencyMs: 120,
      totalInteractions: 3,
    });

    const prof = await storage.getAppProfile('word');
    assert.strictEqual(prof?.processName, 'Microsoft Word');
    assert.strictEqual(prof?.frequentShortcuts.get('Save Document'), 'Ctrl+S');

    await storage.close();
  });

  test('5. OCR & Edge Detection Fallback Engine', async () => {
    const png = fs.readFileSync(new URL('./fixtures/ocr_save_button.png', import.meta.url));
    const segmenter = new EdgeDetectionSegmenter();
    const contours = segmenter.segmentInteractiveRegions(png);
    assert.ok(contours.length >= 1);
    // The drawn button (40,90)-(200,140) is found as a region.
    assert.ok(contours.some(c => c.box.xmin <= 50 && c.box.xmax >= 190 && c.box.ymin <= 100 && c.box.ymax >= 130), JSON.stringify(contours));
    assert.deepStrictEqual(segmenter.segmentInteractiveRegions(Buffer.alloc(2048)), []); // non-PNG: nothing invented

    const parsed = TesseractOCRFallback.parseTsv('level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n5\t1\t1\t1\t1\t1\t70\t100\t60\t30\t95.5\tSave\n');
    assert.strictEqual(parsed.items.length, 1);
    assert.strictEqual(parsed.items[0].text, 'Save');

    if (HAS('tesseract')) {
      const result = await new TesseractOCRFallback().recognize(png);
      assert.ok(result.items.length > 0);
      assert.ok(result.fullText.includes('Save'), result.fullText);
    }
  });

  test('6. HumanTakeoverManager: HITL takeover, timer, and resolution', async () => {
    const hitl = new HumanTakeoverManager();
    assert.strictEqual(hitl.isTakeoverActive(), false);

    const takeoverPromise = hitl.requestTakeover({
      reason: '2FA Duo push required',
      triggerType: '2fa_mfa',
      timeoutMs: 5000,
    });

    assert.strictEqual(hitl.isTakeoverActive(), true);
    assert.strictEqual(hitl.getActiveRequest()?.triggerType, '2fa_mfa');

    // Resolve intervention
    const resolved = hitl.resolveTakeover('User approved push on phone.');
    assert.strictEqual(resolved, true);

    const outcome = await takeoverPromise;
    assert.strictEqual(outcome.status, 'resolved');
    assert.strictEqual(hitl.isTakeoverActive(), false);
  });

  test('7. UISettleDetector: pHash distance and motion stabilization', async () => {
    const os = new VirtualOSController();
    await os.initialize();
    await os.launchApplication('Word');

    const settle = new UISettleDetector();
    assert.strictEqual(settle.computeHammingDistance('0000', '0000'), 0);
    assert.strictEqual(settle.computeHammingDistance('0000', '0011'), 2);

    const res = await settle.waitForSettle(os, { maxWaitMs: 400, pollIntervalMs: 50, stableFrameCount: 1 });
    assert.strictEqual(res.isSettled, true);
    assert.ok(res.finalPHash.length > 0);
  });

  test('8. CredentialVault & PIIRedactor: AES-256-GCM and image masking', async () => {
    const os = new VirtualOSController();
    await os.initialize();
    await os.launchApplication('Word');

    const vault = new CredentialVault('test-master-passphrase-32b-long!');
    vault.storeSecret('sso_token', 'SuperSecretToken12345');

    assert.strictEqual(vault.hasSecret('sso_token'), true);
    assert.strictEqual(vault.retrieveSecret('sso_token'), 'SuperSecretToken12345');

    // Secure injection
    const injected = await vault.injectSecretSecurely(os, 'sso_token');
    assert.strictEqual(injected, true);

    // Text masking
    const masked = vault.maskText('Authorization: Bearer SuperSecretToken12345 in request');
    assert.ok(!masked.includes('SuperSecretToken12345'));
    assert.ok(masked.includes('***REDACTED_SSO_TOKEN***'));

    // PII Redactor
    const redactor = new PIIRedactor();
    const sensitive = redactor.identifySensitiveElements([
      {
        label: 'Enter Password',
        role: 'password',
        purpose: 'Authentication',
        bounds: { xmin: 100, ymin: 200, xmax: 400, ymax: 250 },
        confidence: 0.99,
      },
    ]);
    assert.strictEqual(sensitive.length, 1);

    const white = encodePng({ width: 500, height: 300, data: Buffer.alloc(500 * 300 * 4, 0xff) });
    const redacted = decodePng(redactor.redactBuffer(white, sensitive));
    const px = (x: number, y: number) => redacted.data[(y * 500 + x) * 4];
    assert.strictEqual(px(250, 225), 0);   // inside the password box: blacked out
    assert.strictEqual(px(50, 50), 0xff);  // outside: untouched
    assert.throws(() => redactor.redactBuffer(Buffer.alloc(100, 0xff), sensitive), /PNG/);
  });

  test('9. BacktrackingManager: Cycle detection and multi-stage recovery', async () => {
    const os = new VirtualOSController();
    await os.initialize();

    const recovery = new BacktrackingManager();

    // Not stuck yet
    assert.strictEqual(recovery.recordStateVisit('dialog-save-stuck'), false);
    assert.strictEqual(recovery.recordStateVisit('dialog-save-stuck'), false);

    // 3rd visit triggers cycle detection
    const isCycle = recovery.recordStateVisit('dialog-save-stuck');
    assert.strictEqual(isCycle, true);

    // Recovery stage 1: Escape
    const step1 = await recovery.executeRecovery(os, 'dialog-save-stuck');
    assert.strictEqual(step1.stage, 'escape');
    assert.strictEqual(step1.action.type, 'key_press');
    assert.strictEqual(step1.action.key, 'Escape');

    // Recovery stage 2: Undo
    const step2 = await recovery.executeRecovery(os, 'dialog-save-stuck');
    assert.strictEqual(step2.stage, 'undo');
    assert.strictEqual((step2.action as { key?: string }).key, 'z');

    // Recovery stage 3: Close Dialog
    const step3 = await recovery.executeRecovery(os, 'dialog-save-stuck');
    assert.strictEqual(step3.stage, 'close_dialog');
    assert.strictEqual((step3.action as { key?: string }).key, 'F4');
  });

  test('10. VisualHUDOverlay: Action spotlight telemetry', async () => {
    const hud = new VisualHUDOverlay();
    const ev = await hud.highlightTarget(
      {
        label: 'Confirm Submit',
        box: { xmin: 500, ymin: 400, xmax: 650, ymax: 440 },
        actionType: 'mouse_click',
        confidence: 0.97,
      },
      20
    );

    assert.strictEqual(ev.active, true);
    assert.strictEqual(hud.getActiveHighlight()?.label, 'Confirm Submit');

    hud.clearHighlight();
    assert.strictEqual(hud.getActiveHighlight(), null);
    assert.strictEqual(hud.getTelemetryLog().length, 2);
  });

  test('11. CDPBrowserBridge & HybridEngineRouter: Dual DOM / Native routing', async () => {
    const os = new VirtualOSController();
    await os.initialize();

    // Fake DevTools transport: a two-element page, answering the CDP commands the bridge sends.
    const dom: Record<string, { tagName: string; value: string; rect: number[] }> = {
      'input#search-query': { tagName: 'INPUT', value: '', rect: [300, 120, 400, 40] },
      'button.btn-submit': { tagName: 'BUTTON', value: 'Submit Order', rect: [720, 120, 120, 40] },
    };
    const sent: string[] = [];
    let focused = '';
    const transport = {
      async send(method: string, params: any = {}) {
        sent.push(method);
        if (method === 'Runtime.evaluate') {
          const sel = Object.keys(dom).find((k) => params.expression.includes(JSON.stringify(k)));
          if (!sel) return { result: { value: params.expression.includes('focus') ? false : null } };
          const n = dom[sel];
          if (params.expression.includes('focus')) { focused = sel; n.value = ''; return { result: { value: true } }; }
          const [x, y, width, height] = n.rect;
          return { result: { value: { tagName: n.tagName, innerText: n.value, x, y, width, height } } };
        }
        if (method === 'Input.insertText') dom[focused].value += params.text;
        if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
        if (method === 'DOM.querySelector') return { nodeId: 7 };
        return {};
      },
      close() {},
    };
    const cdp = new CDPBrowserBridge({ transport });
    assert.strictEqual(await cdp.connect(), true);
    assert.strictEqual(cdp.isConnected(), true);

    const searchInput = await cdp.querySelector('input#search-query');
    assert.ok(searchInput);
    assert.strictEqual(searchInput?.tagName, 'INPUT');

    const typed = await cdp.typeText('input#search-query', 'Product Catalog');
    assert.strictEqual(typed, true);

    const router = new HybridEngineRouter(cdp);

    // Web browser window -> CDP execution mode
    const browserMode = router.detectTargetMode({
      id: 'win-chrome-1',
      title: 'Google Chrome - Enterprise Portal',
      ownerProcess: 'chrome',
      isFocused: true,
      bounds: { xmin: 0, ymin: 0, xmax: 1920, ymax: 1080 },
    });
    assert.strictEqual(browserMode, 'browser_cdp');

    // Word window -> Desktop vision mode
    const desktopMode = router.detectTargetMode({
      id: 'win-word-1',
      title: 'Word - Templates',
      ownerProcess: 'winword',
      isFocused: true,
      bounds: { xmin: 0, ymin: 0, xmax: 1920, ymax: 1080 },
    });
    assert.strictEqual(desktopMode, 'desktop_vision');

    // Routed action execution
    const res = await router.executeRoutedAction(
      { type: 'mouse_click', button: 'left', count: 1, x: 750, y: 140 },
      { id: 'win-chrome-1', title: 'Google Chrome', ownerProcess: 'chrome', isFocused: true, bounds: { xmin: 0, ymin: 0, xmax: 1920, ymax: 1080 } },
      os,
      'button.btn-submit'
    );
    assert.strictEqual(res.executedVia, 'browser_cdp');
    assert.strictEqual(res.success, true);
    assert.strictEqual(dom['input#search-query'].value, 'Product Catalog');
    assert.ok(sent.includes('Input.dispatchMouseEvent'), 'click is sent as real mouse events');

    // Without a reachable browser connect() reports false with a reason instead of pretending.
    const offline = new CDPBrowserBridge({ port: 9, timeoutMs: 1000 });
    assert.strictEqual(await offline.connect(), false);
    assert.ok(offline.getLastError()?.includes('Cannot reach'));
  });
});
