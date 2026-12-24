import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import { MultiSeatDesktopManager } from '../../src/index.ts';

describe('MCCA Advanced Frontiers Verification Suite', () => {

  describe('Frontier 6: MultiSeatDesktopManager', () => {
    it('should start a real Xvfb seat, act on it with xdotool and shut it down', { skip: !(process.platform === 'linux' && ['Xvfb', 'xdotool'].every(b => spawnSync('which', [b]).status === 0)) && 'Xvfb/xdotool not installed' }, async () => {
      const manager = new MultiSeatDesktopManager({ firstDisplay: 150 });
      assert.equal(manager.listSeats().length, 1); // Physical seat registered

      const stealthSeat = await manager.createStealthVirtualSeat('SAP Background Automation Worker', { width: 1024, height: 768 });
      try {
        assert.equal(stealthSeat.isForegroundStolen, false);
        assert.match(stealthSeat.displayIdentifier, /^:\d+$/);

        assert.throws(() => manager.launchAppOnSeat(stealthSeat.seatId, 'mcca-no-such-program-xyz'), /Could not start/);
        // xterm or xcalc (x11-apps); both accept -title.
        const app = ['xterm', 'xcalc'].find(b => spawnSync('which', [b]).status === 0);
        if (app) {
          const pid = manager.launchAppOnSeat(stealthSeat.seatId, app, ['-title', 'MCCA-Seat-Test']);
          assert.ok(pid > 0);
          let titles: string[] = [];
          for (let i = 0; i < 40 && !titles.includes('MCCA-Seat-Test'); i++) {
            await new Promise(r => setTimeout(r, 100));
            titles = await manager.listWindowTitles(stealthSeat.seatId);
          }
          assert.ok(titles.includes('MCCA-Seat-Test'), `titles: ${titles}`);
        }

        const result = await manager.dispatchStealthAction({ actionId: 'act-sap-bg-1', seatId: stealthSeat.seatId, action: 'click', coordinates: { x: 340, y: 520 } });
        assert.equal(result.success, true, result.error);
        assert.equal(result.executedStealthily, true);
        assert.equal(result.primaryCursorInterrupted, false);
        assert.equal(stealthSeat.virtualCursorPosition.x, 340);
        assert.equal(stealthSeat.virtualCursorPosition.y, 520);
      } finally {
        // Always stop the Xvfb seat, or the test process never exits.
        assert.equal(await manager.closeSeat(stealthSeat.seatId), true);
      }
      assert.equal(manager.listSeats().length, 1);
    });
  });

});
