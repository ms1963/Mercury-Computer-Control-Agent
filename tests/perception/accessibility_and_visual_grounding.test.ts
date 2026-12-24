import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { AccessibilityGrounder, type A11yNode } from '../../src/perception/accessibility/AccessibilityGrounder.ts';
import { VisualGrounder } from '../../src/perception/VisualGrounder.ts';

describe('MCCA Enhanced Capabilities Test Suite', () => {
  test('1. AccessibilityGrounder: sub-5ms local UI queries', () => {
    const mockTree: A11yNode[] = [
      { id: 'btn-save', role: 'button', name: 'Save As PDF', bounds: { x: 120, y: 45, width: 80, height: 30 }, enabled: true },
      { id: 'txt-name', role: 'textfield', name: 'Document Title', bounds: { x: 250, y: 100, width: 200, height: 32 }, enabled: true },
      { id: 'btn-cancel', role: 'button', name: 'Cancel', bounds: { x: 500, y: 45, width: 60, height: 30 }, enabled: true }
    ];

    const a11y = new AccessibilityGrounder(mockTree);
    const result = a11y.queryElement('Save As PDF button');

    assert.strictEqual(result.found, true);
    assert.strictEqual(result.coordinates.x, 160); // 120 + 80/2
    assert.strictEqual(result.coordinates.y, 60);  // 45 + 30/2
    assert.ok(result.latencyMs < 5, `Expected latency < 5ms, got ${result.latencyMs}ms`);
    assert.ok(result.confidence >= 0.85);
  });

  test('2. VisualGrounder: Hybrid Fast-Path (A11y first, VLM fallback)', async () => {
    const mockTree: A11yNode[] = [
      { id: 'btn-export', role: 'button', name: 'Export Data', bounds: { x: 300, y: 150, width: 100, height: 40 }, enabled: true }
    ];

    const a11y = new AccessibilityGrounder(mockTree);
    // VLM double: the real providers need network/API keys; this one records the fallback call.
    let vlmCalls = 0;
    const vlm = {
      groundElement: async (_b64: string, target: string) => {
        vlmCalls++;
        return { found: true, label: target, role: 'button', box: { xmin: 10, ymin: 10, xmax: 30, ymax: 30 }, clickPoint: { x: 20, y: 20 }, confidence: 0.9 };
      },
    };
    const grounder = new VisualGrounder(vlm as any, a11y);

    const dummyCapture = {
      buffer: Buffer.from('dummy-screenshot'),
      timestamp: Date.now(),
      width: 1920,
      height: 1080,
      perceptualHash: '',
    };

    // Fast-path hit
    const resA11y = await grounder.ground(dummyCapture, 'Export Data');
    assert.ok(resA11y);
    assert.strictEqual(resA11y.source, 'accessibility-tree-fastpath');
    assert.strictEqual(resA11y.clickCoordinates.x, 350);
    assert.strictEqual(resA11y.clickCoordinates.y, 170);

    // VLM fallback when not in A11y tree
    const resVLM = await grounder.ground(dummyCapture, 'Non-existent element');
    assert.ok(resVLM);
    assert.strictEqual(resVLM.source, 'vlm-grounding');
    assert.strictEqual(vlmCalls, 1);

    // The offline default provider never guesses on non-simulated frames.
    const offline = new VisualGrounder(undefined, a11y);
    assert.strictEqual(await offline.ground(dummyCapture, 'Non-existent element'), null);
  });

});
