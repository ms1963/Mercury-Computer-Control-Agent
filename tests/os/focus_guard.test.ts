import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { FocusGuard } from '../../src/os/window/FocusGuard.ts';

describe('MCCA V2 Enterprise Performance & Robustness Enhancements', () => {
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

});
