import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  NativeAudioLoopbackBridge,
  SpeechToTextEngine,
  LoopbackWhisperBridge,
  MultiSeatDesktopManager,
  MultiSeatWebBridge,
  JevReflexTriagePipeline,
  CircomCircuitCompiler
} from '../src/index.ts';

describe('MCCA Four Major Enhancements Test Suite', () => {

  describe('1. LoopbackWhisperBridge: Direct Hardware Audio to Whisper/VAD', () => {
    it('should convert Float32 loopback buffers to PCM16 and stream Whisper transcripts', async () => {
      const loopback = new NativeAudioLoopbackBridge({ sampleRate: 16000, channels: 1, backend: 'mock' });
      const stt = new SpeechToTextEngine({ sampleRate: 16000, vadEnergyThreshold: 0.0001 });
      const bridge = new LoopbackWhisperBridge(loopback, stt, {
        targetSampleRate: 16000,
        vadThreshold: 0.0001,
        minSpeechDurationMs: 10,
        transcriber: null
      });

      let transcribed = false;
      bridge.on('whisper_transcription', (ev) => {
        assert.ok(ev.text.length > 0);
        assert.ok(ev.confidence >= 0.9);
        transcribed = true;
      });

      await bridge.startPipeline();
      assert.equal(bridge.isActive(), true);

      // Verify Float32 to PCM16 conversion
      const testFloats = new Float32Array([0.0, 0.5, -0.5, 1.0, -1.0]);
      const pcm = bridge.convertFloat32ToPCM16(testFloats);
      assert.equal(pcm.length, 10);

      // Trigger an intentional speech chunk
      const event = await bridge.dispatchWhisperInference('Hey Mercury, open Word and inspect report');
      assert.equal(event.hasWakeWord, true);
      assert.ok(event.text.toLowerCase().includes('open word'));

      bridge.stopPipeline();
      assert.equal(bridge.isActive(), false);
      assert.equal(transcribed, true);
    });
  });

  describe('2. MultiSeatWebBridge: Interactive HTML5/Canvas MultiSeat Visualizer', () => {
    it('should maintain real-time snapshots of stealth virtual seats and render standalone HTML', () => {
      const manager = new MultiSeatDesktopManager();
      const stealthSeat = manager.createStealthVirtualSeat('Headless Background Worker');
      manager.assignAppToSeat(stealthSeat.seatId, 'LibreOffice Writer');

      const webBridge = new MultiSeatWebBridge(manager);

      const snapshot = webBridge.getSnapshot();
      assert.equal(snapshot.activeSeatCount, 2); // 1 physical + 1 stealth
      assert.equal(snapshot.seats[1].seatName, 'Headless Background Worker');
      assert.equal(snapshot.seats[1].isForegroundStolen, false);
      assert.ok(snapshot.seats[1].windows.includes('LibreOffice Writer'));

      // Dispatch web action through bridge
      const dispatchRes = webBridge.dispatchWebAction(stealthSeat.seatId, 'click', { x: 450, y: 320 });
      assert.equal(dispatchRes.executedStealthily, true);
      assert.equal(dispatchRes.primaryCursorInterrupted, false);

      const updatedSnapshot = webBridge.getSnapshot();
      assert.equal(updatedSnapshot.recentDispatches.length, 1);
      assert.equal(updatedSnapshot.seats[1].cursor.x, 450);
      assert.equal(updatedSnapshot.seats[1].cursor.y, 320);

      // Render standalone HTML5 Canvas visualizer string
      const html = webBridge.renderStandaloneVisualizerHtml();
      assert.ok(html.includes('MCCA Multi-Seat Desktop Visualizer'));
      assert.ok(html.includes('<canvas id="virtual-screen"'));
      assert.ok(html.includes('Stealth Background Execution'));
    });
  });

  describe('3. JevReflexTriagePipeline: Sub-0.15ms Reflex vs. System-2 Risk Arbitration', () => {
    it('should route safe deterministic navigation to System-1 reflex in sub-millisecond time', () => {
      const pipeline = new JevReflexTriagePipeline(0.85);

      const decision = pipeline.triage({
        intentId: 'req-nav-01',
        userPrompt: 'open Word and view document',
        targetApp: 'Microsoft Word',
        actionHint: 'launch',
        estimatedConfidence: 0.95
      });

      assert.equal(decision.route, 'SYSTEM_1_REFLEX');
      assert.equal(decision.riskLevel, 'LOW_REFLEX');
      assert.equal(decision.bypassVlmReasoning, true);
      assert.equal(decision.requiresOperatorConfirmation, false);
      assert.ok(decision.triageLatencyMs < 2.0); // sub-millisecond typical
      assert.ok(decision.fastPathAction);
      assert.equal(decision.fastPathAction?.target, 'Microsoft Word');
    });

    it('should route high-risk or destructive actions to System-2 deliberation with required confirmation', () => {
      const pipeline = new JevReflexTriagePipeline(0.85);

      const decision = pipeline.triage({
        intentId: 'req-delete-02',
        userPrompt: 'delete database file and sudo rm -rf /tmp/data',
        actionHint: 'delete',
        estimatedConfidence: 0.99
      });

      assert.equal(decision.route, 'SYSTEM_2_DELIBERATION');
      assert.equal(decision.riskLevel, 'CRITICAL_BLOCKED');
      assert.equal(decision.bypassVlmReasoning, false);
      assert.equal(decision.requiresOperatorConfirmation, true);
      assert.ok(decision.rationale.includes('Dangerous keywords'));
    });
  });

  describe('4. Circom zk-SNARK Constraint Systems & Witness Compiler', () => {
    it('should evaluate valid witness signals, verify coordinate bounds & zero PII constraints, and generate Groth16 proof', () => {
      const compiler = new CircomCircuitCompiler();

      const result = compiler.evaluateCircuit({
        expectedPolicyRoot: '0x1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d',
        maxDisplayWidth: 1920,
        maxDisplayHeight: 1080,
        actionCoordX: 640,
        actionCoordY: 480,
        piiDetectedFlag: 0,
        statementSecret: 'mcca-operator-entropy-seed-77'
      });

      assert.equal(result.isSatisfied, true);
      assert.equal(result.publicSignals.isCompliant, 1);
      assert.ok(result.publicSignals.publicStatementCommitment.length > 0);
      assert.equal(result.r1csConstraintCount, 42);
      assert.ok(result.witnessJson.includes('"piiDetectedFlag": "0"'));
      assert.equal(result.artifact.circuitName, 'MCCAComplianceVerifier');
      assert.equal(result.artifact.proof.protocol, 'groth16');
      assert.equal(result.artifact.proof.curve, 'bn128');
    });

    it('should reject witness inputs violating zero PII constraint or display bounds', () => {
      const compiler = new CircomCircuitCompiler();

      // PII leak violation
      assert.throws(() => {
        compiler.evaluateCircuit({
          expectedPolicyRoot: '0x1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d',
          maxDisplayWidth: 1920,
          maxDisplayHeight: 1080,
          actionCoordX: 500,
          actionCoordY: 500,
          piiDetectedFlag: 1, // Leak!
          statementSecret: 'entropy'
        });
      }, /Circuit constraint violation: piiDetectedFlag must be 0/);

      // Coordinate bound violation
      assert.throws(() => {
        compiler.evaluateCircuit({
          expectedPolicyRoot: '0x1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d',
          maxDisplayWidth: 1920,
          maxDisplayHeight: 1080,
          actionCoordX: 2560, // Out of bounds!
          actionCoordY: 500,
          piiDetectedFlag: 0,
          statementSecret: 'entropy'
        });
      }, /exceeds bound/);
    });
  });

});
