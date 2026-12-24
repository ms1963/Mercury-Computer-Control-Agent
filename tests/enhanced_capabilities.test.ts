import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { AccessibilityGrounder, type A11yNode } from '../src/perception/accessibility/AccessibilityGrounder.ts';
import { VisualGrounder } from '../src/perception/VisualGrounder.ts';
import { FoveatedScreenCropper } from '../src/perception/foveated/FoveatedScreenCropper.ts';
import { ContinuousMotionController } from '../src/os/motion/ContinuousMotionController.ts';
import { HierarchicalContextManager } from '../src/agent/HierarchicalContextManager.ts';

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

  test('3. FoveatedScreenCropper: High-DPI lossless zoom and coordinate mapping', () => {
    const cropper = new FoveatedScreenCropper();
    const canvas = { width: 3840, height: 2160 }; // 4K canvas
    const activeWindow = { x: 500, y: 300, width: 1200, height: 800 };

    const crop = cropper.computeFoveatedCrop(canvas, activeWindow, 20);
    assert.strictEqual(crop.isCropped, true);
    assert.strictEqual(crop.region.x, 480); // 500 - 20
    assert.strictEqual(crop.region.y, 280); // 300 - 20

    // Coordinate mapping from crop space to global canvas
    const globalCoords = cropper.mapLocalToGlobal({ x: 150, y: 80 }, crop);
    assert.strictEqual(globalCoords.x, 480 + 150);
    assert.strictEqual(globalCoords.y, 280 + 80);
  });

  test('4. ContinuousMotionController: Vector dragging trajectory generation', () => {
    const motion = new ContinuousMotionController();
    const trajectory = motion.generateTrajectory({
      startX: 100,
      startY: 200,
      endX: 500,
      endY: 600,
      steps: 5,
      easing: 'ease-in-out'
    });

    assert.strictEqual(trajectory.length, 6);
    assert.strictEqual(trajectory[0].x, 100);
    assert.strictEqual(trajectory[0].y, 200);
    assert.strictEqual(trajectory[5].x, 500);
    assert.strictEqual(trajectory[5].y, 600);
  });

  test('5. HierarchicalContextManager: Sub-goal management and cycle detection', () => {
    const manager = new HierarchicalContextManager('Export Quarterly Report');
    manager.setSubGoals(['Open ERP', 'Filter by Q3', 'Click Export']);

    assert.strictEqual(manager.getActiveSubGoal(), 'Open ERP');
    manager.advanceSubGoal();
    assert.strictEqual(manager.getActiveSubGoal(), 'Filter by Q3');

    // Test loop detection
    manager.recordAction({ actionType: 'click', result: 'success', timestamp: Date.now() }, 'hash-state-A');
    manager.recordAction({ actionType: 'click', result: 'retry', timestamp: Date.now() }, 'hash-state-A');
    const loop = manager.recordAction({ actionType: 'click', result: 'retry', timestamp: Date.now() }, 'hash-state-A');

    assert.strictEqual(loop, true);
    assert.strictEqual(manager.isLoopDetected(), true);

    const compact = manager.getCompactContext();
    assert.strictEqual(compact.isLoopDetected, true);
    assert.strictEqual(compact.recentActions.length, 3);
  });
});
