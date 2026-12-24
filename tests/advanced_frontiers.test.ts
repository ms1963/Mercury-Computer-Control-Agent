import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { encodePng, decodePng } from '../src/perception/image/PngCodec.ts';

import {
  NativeAudioLoopbackBridge,
  PrivilegedSystemDaemon,
  RemoteStreamInterceptor,
  WebRTCSwarmSignaler,
  MultiSeatDesktopManager
} from '../src/index.ts';

describe('MCCA Advanced Frontiers Verification Suite', () => {

  describe('Frontier 1: NativeAudioLoopbackBridge', () => {
    it('should initialize and capture native hardware loopback buffer', async () => {
      const bridge = new NativeAudioLoopbackBridge({
        sampleRate: 48000,
        channels: 2,
        backend: 'feed'
      });

      const status = bridge.getStatus();
      assert.equal(status.sampleRate, 48000);
      assert.equal(status.channels, 2);

      let packetReceived = false;
      bridge.on('audio_packet', (packet) => {
        assert.ok(packet.timestamp > 0);
        assert.equal(packet.samples.length, 2048);
        assert.ok(packet.peakRms >= 0);
        packetReceived = true;
      });

      const started = await bridge.startCapture();
      assert.equal(started, true);

      // No device on the feed backend: nothing captured yet, so reading must fail loudly
      assert.throws(() => bridge.readNativeHardwareBuffer());

      // Feed raw s16le PCM (2 channels x 1024 frames) as a recorder would
      const pcm = Buffer.alloc(1024 * 2 * 2);
      for (let i = 0; i < 2048; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 10) * 8000), i * 2);
      bridge.pushPcm16(pcm);
      const buffer = bridge.readNativeHardwareBuffer();
      assert.equal(buffer.samples.length, 2048);
      assert.ok(buffer.peakRms > 0.1);
      bridge.stopCapture();

      assert.equal(bridge.getStatus().isCapturing, false);
      assert.equal(packetReceived, true);
    });
  });

  describe('Frontier 2: PrivilegedSystemDaemon', () => {
    it('should detect Windows UAC secure desktop transitions and refuse elevated actions (no privileged helper)', async () => {
      const daemon = new PrivilegedSystemDaemon();
      daemon.startDaemon();

      const uacState = daemon.detectSecureDesktopTransition('User Account Control - Do you want to allow this app?', 'consent.exe');
      assert.equal(uacState.isActive, true);
      assert.equal(uacState.promptType, 'WINDOWS_UAC');

      const actionResult = await daemon.executeElevatedAction({
        commandId: 'cmd-elev-1',
        targetSession: 'SECURE_DESKTOP',
        action: 'click',
        parameters: { x: 500, y: 400 }
      });

      assert.equal(actionResult.success, false);
      assert.equal(actionResult.executedInSession, 'NONE');
      assert.equal(uacState.sessionIsolationBypassAvailable, false);
      assert.equal(daemon.getExecutionLog().length, 1);

      daemon.stopDaemon();
    });

    it('should detect macOS TCC and Linux Polkit transitions', () => {
      const daemon = new PrivilegedSystemDaemon();
      const macState = daemon.detectSecureDesktopTransition('App wants to make changes to your Privacy & Security settings');
      assert.equal(macState.isActive, true);
      assert.equal(macState.promptType, 'MACOS_TCC');

      const linuxState = daemon.detectSecureDesktopTransition('Authentication Required', 'pkexec');
      assert.equal(linuxState.isActive, true);
      assert.equal(linuxState.promptType, 'LINUX_POLKIT');
    });
  });

  describe('Frontier 3: RemoteStreamInterceptor', () => {
    it('should detect Citrix ICA sessions and perform bidirectional coordinate translation', () => {
      const interceptor = new RemoteStreamInterceptor();
      const session = interceptor.detectRemoteSession('Citrix Workspace - SAP Production', 'wfica32.exe', {
        x: 100,
        y: 100,
        width: 1280,
        height: 720
      });

      assert.ok(session);
      assert.equal(session.protocol, 'CITRIX_ICA');

      // Local to Remote coordinate translation
      const remoteCoords = interceptor.translateLocalToRemoteCoordinates(session.sessionId, 740, 460);
      assert.ok(remoteCoords.remoteX > 0);
      assert.ok(remoteCoords.remoteY > 0);

      // Remote to Local translation back
      const localCoords = interceptor.translateRemoteToLocalCoordinates(session.sessionId, remoteCoords.remoteX, remoteCoords.remoteY);
      assert.equal(Math.abs(localCoords.localX - 740) <= 2, true);
      assert.equal(Math.abs(localCoords.localY - 460) <= 2, true);

      // Frame enhancement
      assert.equal(session.hasVirtualChannelAccess, false);
      // Frame enhancement on a real PNG: a soft edge (100 | 150 | 200) must get steeper.
      const w = 3, h = 1;
      const px = Buffer.from([100,100,100,255, 150,150,150,255, 200,200,200,255]);
      const frame = encodePng({ width: w, height: h, data: px });
      const enhanced = interceptor.enhanceLossyStreamFrame(frame, 1);
      assert.equal(enhanced.filterApplied, 'UNSHARP_MASK_3x3');
      const outImg = decodePng(Buffer.from(enhanced.enhancedPayload, 'base64'));
      assert.ok(outImg.data[0] < 100 && outImg.data[8] > 200);
      assert.equal(outImg.data[4], 150);
      assert.throws(() => interceptor.enhanceLossyStreamFrame('notapng'));
    });
  });

  describe('Frontier 4: WebRTCSwarmSignaler', () => {
    it('should exchange offers/answers and deliver data over real HTTP between two nodes', async () => {
      const nodeA = new WebRTCSwarmSignaler('node-münchen-hq', { token: 't0k' });
      const nodeB = new WebRTCSwarmSignaler('node-erlangen-cad', { token: 't0k' });
      await nodeA.listen();
      await nodeB.listen();
      try {
        const offer = nodeA.createOffer('node-erlangen-cad');
        assert.equal(offer.type, 'offer');
        assert.equal(offer.fromNodeId, 'node-münchen-hq');
        assert.ok(offer.endpoint.startsWith('http://127.0.0.1:'));

        const answer = await nodeB.acceptOffer(offer);
        assert.equal(answer.type, 'answer');
        await nodeA.handleAnswer(answer);
        assert.equal(nodeA.getPeerLink('node-erlangen-cad')?.channelOpen, true);
        assert.equal(nodeB.getPeerLink('node-münchen-hq')?.channelOpen, true);

        const received = new Promise<Buffer>(r => nodeB.once('data', (e: any) => r(e.data)));
        const sent = await nodeA.sendData('node-erlangen-cad', 'SCREEN_DELTA_FRAME_PAYLOAD_CHUNK');
        assert.equal(sent, true);
        assert.equal((await received).toString(), 'SCREEN_DELTA_FRAME_PAYLOAD_CHUNK');
        assert.equal(nodeA.getPeerLink('node-erlangen-cad')?.bytesSent, 32);
        assert.equal(nodeB.getPeerLink('node-münchen-hq')?.bytesReceived, 32);
      } finally {
        await nodeA.close();
        await nodeB.close();
      }
    });
  });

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
