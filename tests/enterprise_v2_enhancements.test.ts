import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { SpeculativeActionPipeline } from '../src/planner/SpeculativeActionPipeline.ts';
import { DifferentialCaptureEngine } from '../src/perception/differential/DifferentialCaptureEngine.ts';
import { DeterministicEventBarrier } from '../src/os/barriers/DeterministicEventBarrier.ts';
import { SyntheticClipboardBridge } from '../src/os/clipboard/SyntheticClipboardBridge.ts';
import { FocusGuard } from '../src/os/window/FocusGuard.ts';
import { AutonomousViewportScroller } from '../src/perception/viewport/AutonomousViewportScroller.ts';

describe('MCCA V2 Enterprise Performance & Robustness Enhancements', () => {
  test('1. SpeculativeActionPipeline: Macro chunk execution with verification barrier', async () => {
    const pipeline = new SpeculativeActionPipeline();
    pipeline
      .addAction({ id: '1', type: 'mouse_click', params: { target: 'Name' }, description: 'Click Name' })
      .addAction({ id: '2', type: 'key_type_text', params: { text: 'Michael' }, description: 'Type Name' })
      .addAction({ id: '3', type: 'key_press', params: { key: 'Tab' }, description: 'Press Tab' })
      .addAction({ id: '4', type: 'key_type_text', params: { text: 'Stal' }, description: 'Type Surname' });

    assert.strictEqual(pipeline.getQueueLength(), 4);

    const done: string[] = [];
    const result = await pipeline.executeChunk(async (action) => {
      done.push(action.id);
      return true;
    });
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.executedActions, 4);
    assert.deepStrictEqual(done, ['1', '2', '3', '4']);

    // A failed verification stops the chunk after the action it checked.
    const verified = await pipeline.executeChunk(async () => true, { verifyAfterEach: async (a) => a.id !== '2' });
    assert.strictEqual(verified.success, false);
    assert.strictEqual(verified.executedActions, 2);
    assert.match(verified.failureReason!, /Verification failed after step 2/);
  });

  test('2. DifferentialCaptureEngine: Dirty bounding box and bandwidth reduction', () => {
    const engine = new DifferentialCaptureEngine(1920, 1080);
    const frame1 = Buffer.alloc(1000, 10);
    const frame2 = Buffer.alloc(1000, 10); // identical
    const frame3 = Buffer.alloc(1000, 20); // changed

    const res1 = engine.computeDirtyRegion(frame1);
    assert.strictEqual(res1.isDirty, true);
    assert.strictEqual(res1.dirtyPercentage, 100);

    // Identical frame -> 0% dirty
    const res2 = engine.computeDirtyRegion(frame2);
    assert.strictEqual(res2.isDirty, false);
    assert.strictEqual(res2.dirtyPercentage, 0);

    // Changed frame -> dirty
    const res3 = engine.computeDirtyRegion(frame3);
    assert.strictEqual(res3.isDirty, true);
    assert.ok(res3.dirtyPercentage > 0);
  });

  test('3. DeterministicEventBarrier: Cursor state and spinner readiness', async () => {
    const barrier = new DeterministicEventBarrier();
    assert.strictEqual(barrier.isReady(), true);

    // Set cursor to hourglass / wait
    barrier.setCursorState('wait');
    assert.strictEqual(barrier.isReady(), false);

    // Transition back to pointer
    barrier.setCursorState('pointer');
    assert.strictEqual(barrier.isReady(), true);

    // Activate spinner
    barrier.setSpinnerActive(true);
    assert.strictEqual(barrier.isReady(), false);

    // Deactivate spinner
    barrier.setSpinnerActive(false);
    const settleResult = await barrier.waitForReady({ maxTimeoutMs: 500 });
    assert.strictEqual(settleResult.ready, true);
    assert.ok(settleResult.elapsedMs < 50);
  });

  test('4. SyntheticClipboardBridge: Instantaneous tabular data IPC transfer', () => {
    const bridge = new SyntheticClipboardBridge();
    const testMatrix = [
      ['ID', 'Product', 'Price'],
      ['101', 'INDUSTRIAL PLC-1500', '1250.00'],
      ['102', 'SINAMICS S210', '890.50'],
    ];

    const injected = bridge.injectTable(testMatrix, 'tsv');
    assert.strictEqual(injected.rowCount, 3);
    assert.strictEqual(injected.columnCount, 3);
    assert.ok(injected.data.includes('INDUSTRIAL PLC-1500\t1250.00'));

    const readBack = bridge.readTable('tsv');
    assert.strictEqual(readBack.length, 3);
    assert.strictEqual(readBack[1][1], 'INDUSTRIAL PLC-1500');
    assert.strictEqual(readBack[2][2], '890.50');
  });

  test('5. FocusGuard: Detection and remediation of focus-stealing popups', async () => {
    // Controller double that records focus changes (stands in for the real OS controller).
    let focusedId = 'w-excel';
    const windows = [
      { id: 'w-excel', title: 'Budget2026.xlsx', ownerProcess: 'excel.exe', bounds: { x: 0, y: 0, width: 800, height: 600 }, isFocused: false },
      { id: 'w-toast', title: 'New Message', ownerProcess: 'TeamsNotificationToast.exe', bounds: { x: 0, y: 0, width: 300, height: 80 }, isFocused: false },
    ];
    const controller: any = {
      listWindows: async () => windows.map(w => ({ ...w, isFocused: w.id === focusedId })),
      focusWindow: async (id: string) => { focusedId = id; return true; },
    };
    const target = { windowId: 'w-excel', pid: 1234, processName: 'excel.exe', windowTitle: 'Budget2026.xlsx', isForeground: true };
    const guard = new FocusGuard(target, controller);

    assert.strictEqual((await guard.enforceFocus()).focusRestored, true);

    focusedId = 'w-toast'; // toast steals focus
    await guard.refresh();
    assert.strictEqual(guard.isFocusIntact(), false);

    const restored = await guard.enforceFocus();
    assert.strictEqual(restored.focusRestored, true);
    assert.strictEqual(restored.stolenByTransientPopup, true);
    assert.strictEqual(focusedId, 'w-excel');
    assert.strictEqual(guard.isFocusIntact(), true);

    // Without a controller nothing can be restored, and the guard says so.
    const blind = new FocusGuard(target);
    blind.setForegroundWindow({ pid: 9999, processName: 'TeamsNotificationToast.exe', windowTitle: 'New Message', isForeground: true });
    const r = await blind.enforceFocus();
    assert.strictEqual(r.focusRestored, false);
    assert.ok(r.reason);
  });

  test('6. AutonomousViewportScroller: Below-the-fold virtual scrolling', () => {
    const scroller = new AutonomousViewportScroller();
    const container = {
      x: 100,
      y: 100,
      width: 800,
      height: 600,
      scrollTop: 0,
      scrollHeight: 1800,
    };

    // Target element is at Y=1200 (below the initial 600px viewport)
    assert.strictEqual(scroller.isElementVisible(1200, container), false);

    // Scroll down 400px
    const step1 = scroller.scrollDown(container, 400);
    assert.strictEqual(step1.newScrollTop, 400);
    assert.strictEqual(step1.canScrollMore, true);

    // Scroll down another 400px (scrollTop = 800, viewport visible: 800..1400)
    scroller.scrollDown(container, 400);
    assert.strictEqual(scroller.isElementVisible(1200, container), true);
  });
});
