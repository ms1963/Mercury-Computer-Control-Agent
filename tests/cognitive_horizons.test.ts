import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { DuplexVisualStreamingEngine } from '../src/perception/streaming/DuplexVisualStreamingEngine.ts';
import { MCCASwarmMesh } from '../src/agent/swarm/MCCASwarmMesh.ts';
import { InProcessAccessibilitySpy } from '../src/perception/accessibility/InProcessAccessibilitySpy.ts';
import { EnterpriseSOPMiner } from '../src/learning/mining/EnterpriseSOPMiner.ts';
import { DynamicMicroPluginSynthesizer } from '../src/agent/plugins/DynamicMicroPluginSynthesizer.ts';
import { AcousticPerceptionMonitor } from '../src/perception/audio/AcousticPerceptionMonitor.ts';
import { ComplianceAttestor } from '../src/safety/attestation/ComplianceAttestor.ts';

describe('Cognitive Horizons 1 through 7 Test Suite', () => {

  it('Horizon 1: DuplexVisualStreamingEngine generates frame tokens and detects barge-in', () => {
    const engine = new DuplexVisualStreamingEngine({ targetFps: 30 });
    let tokenCount = 0;
    let bargeInDetected = false;

    engine.on('frame_token', () => tokenCount++);
    engine.on('visual_barge_in', () => { bargeInDetected = true; });

    // Frame 1: baseline
    const f1 = engine.processNextFrame({ base64: 'abc1', width: 1920, height: 1080, hash: 'AAAA1111' });
    assert.equal(f1.isKeyframe, true);

    // Frame 2: subtle change
    const f2 = engine.processNextFrame({ base64: 'abc2', width: 1920, height: 1080, hash: 'AAAA1112' });
    assert.equal(f2.deltaScore < 0.5, true);

    // Frame 3: abrupt change (triggers barge-in interrupt)
    const f3 = engine.processNextFrame({ base64: 'abc3', width: 1920, height: 1080, hash: 'ZZZZ9999' });
    assert.equal(bargeInDetected, true);
    assert.equal(tokenCount, 3);
  });

  it('Horizon 2: MCCASwarmMesh registers nodes, allocates by role and syncs clipboard', () => {
    const mesh = new MCCASwarmMesh('local-primary');
    mesh.registerNode({
      nodeId: 'worker-sap-1',
      hostname: 'sap-host',
      platform: 'win32',
      roles: ['sap'],
      loadFactor: 0.2,
      lastHeartbeat: Date.now(),
      status: 'ONLINE'
    });

    const task = mesh.allocateTask('Run transaction VA01 in SAP GUI', 'sap', { orderType: 'OR' });
    assert.equal(task.assignedNodeId, 'worker-sap-1');
    assert.equal(task.status, 'ASSIGNED');

    // Clipboard sync
    const synced = mesh.syncClipboard('worker-sap-1', 'PO-984210', 'text');
    assert.equal(synced.content, 'PO-984210');
    assert.equal(mesh.getSharedClipboard()?.originNodeId, 'worker-sap-1');

    // Complete task
    const completed = mesh.completeTask(task.taskId, { success: true });
    assert.equal(completed, true);
  });

  it('Horizon 3: InProcessAccessibilitySpy indexes DOM tree and resolves center coordinates', async () => {
    const spy = new InProcessAccessibilitySpy();
    // No DevTools endpoint on this port: attach must fail honestly.
    const attached = await spy.attach({ targetApp: 'VS Code', debugPort: 1, fetchImpl: (async () => { throw new Error('ECONNREFUSED'); }) as any });
    assert.equal(attached, false);
    assert.ok(spy.getLastError());

    spy.injectDOMSnapshot({
      backendNodeId: 1,
      nodeName: 'window',
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      attributes: {},
      isClickable: false,
      isFocused: true,
      children: [
        {
          backendNodeId: 2,
          nodeName: 'button',
          name: 'Save All',
          role: 'button',
          bounds: { x: 100, y: 200, width: 80, height: 30 },
          attributes: { 'data-testid': 'save-all-btn' },
          isClickable: true,
          isFocused: false
        }
      ]
    });

    const result = spy.queryElement('Save All');
    assert.equal(result.found, true);
    assert.equal(result.center?.x, 140);
    assert.equal(result.center?.y, 215);

    const testIdResult = spy.queryElement('test-id:save-all-btn');
    assert.equal(testIdResult.found, true);
  });

  it('Horizon 4: EnterpriseSOPMiner clusters video demonstrations and extracts parameters', () => {
    const miner = new EnterpriseSOPMiner();
    miner.ingestVideoDemo({
      videoId: 'demo-1',
      sourcePath: '/recordings/sap_create_po_1.mp4',
      applicationName: 'SAP S/4HANA',
      durationSeconds: 45,
      keyframes: [
        { timestampMs: 1000, screenTitle: 'Login', detectedAction: 'type', targetControl: 'UsernameInput', inputValue: 'MSTAL' },
        { timestampMs: 5000, screenTitle: 'Menu', detectedAction: 'click', targetControl: 'CreatePurchaseOrderBtn' },
        { timestampMs: 12000, screenTitle: 'Header', detectedAction: 'type', targetControl: 'VendorField', inputValue: 'VEND-9942' }
      ]
    });

    const clusters = miner.mineWorkflows();
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0].supportCount, 1);
    assert.equal(clusters[0].parametersExtracted.length, 2);

    const bundle = miner.exportMinedSkillBundle(clusters[0].clusterId);
    assert.equal(bundle.bundleType, 'mined-enterprise-sop');
    assert.equal(bundle.metadata.app, 'SAP S/4HANA');
  });

  it('Horizon 5: DynamicMicroPluginSynthesizer safely executes sandboxed scripts', async () => {
    const synth = new DynamicMicroPluginSynthesizer();
    const plugin = synth.synthesizePlugin(
      'RowExtractor',
      'Extract row count from structured context',
      'result = items.filter(x => x.active).length;'
    );

    const execResult = await synth.executeSandboxed(plugin.pluginId, {
      items: [{ active: true }, { active: false }, { active: true }]
    });

    assert.equal(execResult.success, true);
    assert.equal(execResult.output, 2);
    assert.equal(plugin.isVerified, true);
  });

  it('Horizon 6: AcousticPerceptionMonitor classifies audio cues and alerts', () => {
    const monitor = new AcousticPerceptionMonitor();
    monitor.startListening();

    // Generate 44100Hz audio samples of 2000Hz sine wave (chime)
    const samples = new Float32Array(4410); // 100ms
    for (let i = 0; i < samples.length; i++) {
      samples[i] = 0.5 * Math.sin(2 * Math.PI * 2000 * (i / 44100));
    }

    const event = monitor.processAudioBuffer(samples, 44100);
    assert.equal(event.type, 'CHIME_SUCCESS');
    assert.equal(event.confidence > 0.8, true);
  });

  it('Horizon 7: ComplianceAttestor signs (Ed25519) and verifies compliance attestations', () => {
    const prover = new ComplianceAttestor();
    const statement = {
      policyId: 'BOUNDED_UI_EXECUTION',
      description: 'Bounded UI execution within Word app bounds',
      targetApp: 'Microsoft Word',
      actionType: 'click',
      timestamp: 1735000000000
    };

    const validWitness = {
      clickedCoordinates: { x: 500, y: 400 },
      authorizedAppBounds: { minX: 100, minY: 100, maxX: 1200, maxY: 900 },
      piiItemsDetected: [] // Zero PII leaked
    };

    const proof = prover.attest(statement, validWitness);
    assert.equal(proof.results.boundsConstraintSatisfied, true);
    assert.equal(proof.results.piiZeroLeaked, true);
    assert.equal(proof.algorithm, 'ed25519');

    assert.equal(prover.verify(proof).isValid, true);
    assert.equal(ComplianceAttestor.verifyWith(proof, prover.getPublicKeyBase64()).isValid, true);

    // Tamper resistance: flipping a result breaks the signature
    const tamperedProof = JSON.parse(JSON.stringify(proof));
    tamperedProof.results.boundsConstraintSatisfied = false;
    const tamperedVerification = prover.verify(tamperedProof);
    assert.equal(tamperedVerification.isValid, false);
    assert.match(tamperedVerification.reason!, /Signature/);

    // A different key is not trusted
    assert.equal(new ComplianceAttestor().verify(proof).isValid, false);

    // Out-of-bounds click: validly signed, but the policy check fails
    const bad = prover.attest(statement, { ...validWitness, clickedCoordinates: { x: 5, y: 5 } });
    assert.equal(prover.verify(bad).isValid, false);
    assert.match(prover.verify(bad).reason!, /bounds/);
  });

});
