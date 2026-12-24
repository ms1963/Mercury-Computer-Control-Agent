import { UIElementAnalyzer } from '../src/perception/UIElementAnalyzer.ts';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';

import { VirtualOSController } from '../src/os/VirtualOSController.ts';
import { WindowsController } from '../src/os/WindowsController.ts';
import { MacOSController } from '../src/os/MacOSController.ts';
import { LinuxController } from '../src/os/LinuxController.ts';
import { WorkerPool } from '../src/workers/WorkerPool.ts';
import { VisualGrounder, DefaultVLMProvider } from '../src/perception/VisualGrounder.ts';
import { ScreenCapturer } from '../src/perception/ScreenCapturer.ts';
import { AccessibilityTree } from '../src/perception/AccessibilityTree.ts';
import { ActionValidator } from '../src/safety/ActionValidator.ts';
import { EmergencyKillSwitch } from '../src/safety/EmergencyKillSwitch.ts';
import { AuditLogger } from '../src/safety/AuditLogger.ts';
import { SOPSynthesizer } from '../src/learning/SOPSynthesizer.ts';
import { StaticSearchProvider, DuckDuckGoSearchProvider } from '../src/learning/WebSearchRetriever.ts';
import { TerminalController } from '../src/cli/TerminalController.ts';
import { TaskPlanner } from '../src/orchestrator/TaskPlanner.ts';
import { ExecutionLoop } from '../src/orchestrator/ExecutionLoop.ts';
import { MercuryAgentClient } from '../src/integration/MercuryAgentClient.ts';
import { AppProfiler } from '../src/learning/AppProfiler.ts';
import { UIStateGraph } from '../src/learning/UIStateGraph.ts';
import { ReinforcementLearningEngine } from '../src/learning/ReinforcementLearningEngine.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Simulated-desktop test target (no user-specific paths).
const TEST_DOC = join(tmpdir(), 'mcca-test', 'mybusinessletter.docx');


describe('Mercury Computer Control Agent (MCCA) Full Test Suite', () => {
  let virtualOS: VirtualOSController;
  let workerPool: WorkerPool;

  before(async () => {
    virtualOS = new VirtualOSController();
    await virtualOS.initialize();

    workerPool = new WorkerPool(2, 5000, true);
    await workerPool.initialize();
  });

  after(async () => {
    await workerPool.terminate();
  });

  test('OS Controllers - Windows, MacOS, Linux, and Virtual OS', async () => {
    assert.strictEqual(virtualOS.isReady(), true);
    assert.ok(virtualOS.getPlatform());

    const win = new WindowsController('dummy', async () => ({
      stdout: JSON.stringify({ status: 'OK', windows: [{ id: 'w1', title: 'Test', ownerProcess: 'p', bounds: { ymin: 0, xmin: 0, ymax: 100, xmax: 100 }, isFocused: true }] }),
      stderr: '',
      exitCode: 0,
    }));
    await win.initialize();
    assert.strictEqual(win.getPlatform(), 'win32');
    const winList = await win.listWindows();
    assert.strictEqual(winList.length, 1);
    const winFocused = await win.focusWindow('w1');
    assert.strictEqual(winFocused, true);
    const winLaunched = await win.launchApplication('notepad.exe');
    assert.strictEqual(winLaunched, true);
    const winClosed = await win.closeApplication('notepad.exe');
    assert.strictEqual(winClosed, true);
    await win.executeAction({ type: 'wait', durationMs: 10 });

    const mac = new MacOSController('dummy', async (cmd, args) => {
      if (args.includes('--check-accessibility')) {
        return { stdout: 'AUTHORIZED', stderr: '', exitCode: 0 };
      }
      return { stdout: JSON.stringify({ status: 'OK', windows: [{ id: 'm1', title: 'Finder', ownerProcess: 'com.apple.finder', bounds: { ymin: 0, xmin: 0, ymax: 100, xmax: 100 }, isFocused: true }] }), stderr: '', exitCode: 0 };
    });
    await mac.initialize();
    assert.strictEqual(mac.getPlatform(), 'darwin');
    const macList = await mac.listWindows();
    assert.strictEqual(macList.length, 1);
    await mac.launchApplication('com.apple.Safari');
    await mac.closeApplication('com.apple.Safari');
    await mac.executeAction({ type: 'wait', durationMs: 10 });

    const linux = new LinuxController(async (cmd, args) => {
      if (cmd === 'which') return { stdout: '/usr/bin/xdotool', stderr: '', exitCode: 0 };
      if (cmd === 'wmctrl') return { stdout: '0x01 Desktop host Linux Window', stderr: '', exitCode: 0 };
      return { stdout: 'OK', stderr: '', exitCode: 0 };
    });
    await linux.initialize();
    assert.strictEqual(linux.getPlatform(), 'linux');
    const linList = await linux.listWindows();
    assert.strictEqual(linList.length, 1);
    await linux.executeAction({ type: 'mouse_move', x: 100, y: 100 });
    await linux.executeAction({ type: 'mouse_click', button: 'left', count: 1, x: 100, y: 100 });
    await linux.executeAction({ type: 'key_type_text', text: 'hello' });
    await linux.executeAction({ type: 'key_press', key: 'Return' });
    await linux.executeAction({ type: 'wait', durationMs: 10 });
    await linux.launchApplication('gedit');
    await linux.closeApplication('gedit');
  });

  test('Worker Pool - Multithreaded tasks and inline fallback', async () => {
    assert.strictEqual(workerPool.isUsingFallback(), true);

    const hashRes = await workerPool.dispatch<Buffer, { hash: string }>('perceptual_hash', Buffer.from('test screen frame'));
    assert.ok(hashRes && hashRes.hash);

    const analyzeRes = await workerPool.dispatch<any, any>('perception_analyze', {
      bufferString: JSON.stringify({ elements: [{ id: '1', role: 'button', label: 'Save', box: { ymin: 0, xmin: 0, ymax: 10, xmax: 10 }, isClickable: true, confidence: 1 }] }),
      targetQuery: 'Save',
    });
    assert.strictEqual(analyzeRes.count, 1);

    const auditRes = await workerPool.dispatch<any, any>('audit_crypto_hash', {
      action: { type: 'mouse_click' },
      screenshotBase64: 'base64sample',
      previousHash: 'PREV_HASH',
    });
    assert.ok(auditRes && auditRes.hash);
  });

  test('Perception Engine - Screen capturing, pHash, and Visual Grounding', async () => {
    const capturer = new ScreenCapturer(virtualOS, workerPool);
    const capture = await capturer.capture();
    assert.ok(capture.buffer.length > 0);
    assert.strictEqual(capturer.hasScreenChanged(capture), false);
    assert.ok(capturer.getLastCapture() !== null);

    // Offline DefaultVLMProvider never guesses coordinates.
    assert.strictEqual(await new VisualGrounder(new DefaultVLMProvider()).ground(capture, 'Start Menu'), null);
    // VLM double (real providers need network/API keys).
    const vlmDouble = {
      groundElement: async (_b64: string, target: string) => ({
        found: true, label: target, role: 'button', box: { xmin: 0, ymin: 860, xmax: 60, ymax: 900 },
        clickPoint: { x: 30, y: 880 }, confidence: 0.9,
      }),
    };
    const grounder = new VisualGrounder(vlmDouble as any);
    const grounded = await grounder.ground(capture, 'Start Menu');
    assert.ok(grounded !== null);
    assert.strictEqual(grounded?.element.label, 'Start Menu');
    assert.ok(grounded?.clickCoordinates.x > 0);

    const axTree = new AccessibilityTree();
    const parsedElements = axTree.parseNode({
      id: 'root',
      role: 'window',
      name: 'Main Window',
      bounds: { ymin: 0, xmin: 0, ymax: 500, xmax: 500 },
      children: [
        {
          id: 'btn1',
          role: 'button',
          name: 'Submit',
          bounds: { ymin: 100, xmin: 100, ymax: 140, xmax: 200 },
        },
      ],
    });
    assert.strictEqual(parsedElements.length, 2);
    const found = axTree.findElementByLabel(parsedElements, 'Submit');
    assert.strictEqual(found?.id, 'btn1');
  });

  test('Safety Engine - Action validation, KillSwitch, and Audit Ledger', async () => {
    const validator = new ActionValidator();
    assert.strictEqual(validator.assessRisk({ type: 'mouse_click', button: 'left', count: 1 }).riskLevel, 'safe');
    assert.strictEqual(validator.assessRisk({ type: 'key_type_text', text: 'rm -rf / --no-preserve-root' }).riskLevel, 'blocked');
    assert.strictEqual(validator.assessRisk({ type: 'key_type_text', text: 'sudo reboot' }).riskLevel, 'needs_confirmation');
    assert.strictEqual(validator.assessRisk({ type: 'key_press', key: 'Delete', modifiers: ['Ctrl', 'Alt'] }).riskLevel, 'blocked');
    assert.strictEqual(await validator.requestUserApproval({ type: 'mouse_click', button: 'left', count: 1 }), true);

    const killSwitch = new EmergencyKillSwitch();
    assert.strictEqual(killSwitch.isEmergencyStopped(), false);
    killSwitch.assertAlive();
    killSwitch.triggerKill('Manual user interrupt');
    assert.strictEqual(killSwitch.isEmergencyStopped(), true);
    assert.throws(() => killSwitch.assertAlive(), /kill-switch is active/);
    killSwitch.reset();
    assert.strictEqual(killSwitch.isEmergencyStopped(), false);

    const logger = new AuditLogger();
    logger.logAction({ type: 'mouse_click' }, Buffer.from('screenshot1'));
    logger.logAction({ type: 'key_press' }, Buffer.from('screenshot2'));
    assert.strictEqual(logger.getLedger().length, 2);
    assert.strictEqual(logger.verifyIntegrity(), true);
  });

  test('Learning & CLI Engines & TaskPlanner', async () => {
    const synthesizer = new SOPSynthesizer(new StaticSearchProvider([{ title: 'Guide', snippet: 'Use templates', url: 'https://example.com' }]));
    const sop = await synthesizer.learnAndSynthesize('Word', 'create business letter');
    assert.strictEqual(sop.length, 4);
    assert.strictEqual(synthesizer.lastReferences.length, 1);

    const planner = new TaskPlanner(synthesizer);
    const plan = await planner.plan({
      taskId: 'plan-1',
      goal: 'Write a Word document',
      maxIterations: 5,
      environment: 'desktop',
    });
    assert.strictEqual(plan.length, 4);

    const cli = new TerminalController();
    const res = await cli.runCommand('echo MCCA CLI Test');
    assert.strictEqual(res.exitCode, 0);
    assert.strictEqual(res.stdout, 'MCCA CLI Test');
  });

  test('End-to-End Execution: Word document business letter use case', async () => {
    const os = new VirtualOSController();
    await os.initialize();

    const grounder = new VisualGrounder(new DefaultVLMProvider());
    const capturer = new ScreenCapturer(os);
    const validator = new ActionValidator();
    const killSwitch = new EmergencyKillSwitch();
    const audit = new AuditLogger();

    const loop = new ExecutionLoop(os, grounder, capturer, validator, killSwitch, audit);
    const client = new MercuryAgentClient(loop);

    const events: string[] = [];
    client.on('task_event', (e) => events.push(e.eventType));

    const result = await client.submitTask({
      taskId: 'task-business-letter-001',
      goal: `Write a Word document and store it under ${TEST_DOC}`,
      maxIterations: 10,
      environment: 'desktop',
      parameters: {
        targetPath: TEST_DOC,
      },
    });

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.generatedArtifactPath, TEST_DOC);
    assert.ok(events.includes('STARTED'));
    assert.ok(events.includes('COMPLETED'));
    assert.strictEqual(audit.verifyIntegrity(), true);

    // Verify RL and UI learning occurred during task execution
    const rlStats = loop.getRLEngine().getStats();
    assert.ok(rlStats.uniqueStates >= 2, 'Should have learned at least 2 distinct UI window states');
    assert.ok(rlStats.totalTransitions >= 2, 'Should have recorded state transitions into replay buffer');
    assert.ok(rlStats.averageReward > 0, 'Average reward should be positive upon successful task execution');

    const abortOk = await client.abortTask('task-business-letter-001', 'testing abort');
    assert.strictEqual(abortOk, true);
  });

  test('UI Learning Engine - AppProfiler, Window Archetypes, and Topology Graph', async () => {
    const profiler = new AppProfiler();
    const fakeCapture = {
      buffer: Buffer.from('fake'),
      width: 1920,
      height: 1080,
      timestamp: 0,
      perceptualHash: 'a1b2c3d4e5f60718',
      accessibilityNodes: [{ id: 'n1', role: 'button', name: 'File', bounds: { xmin: 0, ymin: 0, xmax: 50, ymax: 20 } }],
    };

    const windowInfo = {
      id: 'w1',
      title: 'Word - Templates',
      ownerProcess: 'Word',
      isFocused: true,
      processName: 'Word',
      bounds: { xmin: 0, ymin: 0, xmax: 1920, ymax: 1080 },
    };

    const archetype = profiler.profileWindow(windowInfo, fakeCapture);
    assert.ok(archetype.archetypeId.includes('word'));
    assert.strictEqual(archetype.interactionCount, 1);
    assert.strictEqual(archetype.isModal, false);

    // Re-profiling increments count
    const archetype2 = profiler.profileWindow(windowInfo, fakeCapture);
    assert.strictEqual(archetype2.interactionCount, 2);

    // Modal dialog profiling
    const saveDialogInfo = {
      id: 'w2',
      title: 'Save As Dialog',
      ownerProcess: 'Word',
      isFocused: true,
      processName: 'Word',
      bounds: { xmin: 200, ymin: 200, xmax: 800, ymax: 600 },
    };
    const modalArch = profiler.profileWindow(saveDialogInfo, fakeCapture);
    assert.strictEqual(modalArch.isModal, true);

    // Profile retrieval and shortcut registration
    profiler.registerShortcut('Word', 'print', 'Ctrl+P');
    profiler.recordInteractionLatency('Word', 150);
    const profile = profiler.getProfile('Word');
    assert.ok(profile);
    assert.strictEqual(profile?.frequentShortcuts.get('print'), 'Ctrl+P');
    assert.ok((profile?.averageActionLatencyMs || 0) > 0);
  });

  test('Reinforcement Learning Engine - Curiosity Rewards, Replay Buffer, and Policy', async () => {
    const graph = new UIStateGraph();
    const profiler = new AppProfiler();
    const rlEngine = new ReinforcementLearningEngine(graph, profiler);

    // Register states in topology graph
    const s1 = graph.registerState({
      stateId: 'word_templates',
      appId: 'Word',
      windowTitle: 'Word - Templates',
      pHash: '11223344',
      isModal: false,
    });
    assert.strictEqual(s1.visitCount, 1);

    const s2 = graph.registerState({
      stateId: 'word_editor',
      appId: 'Word',
      windowTitle: 'Document 1 - Word',
      pHash: '55667788',
      isModal: false,
    });

    // Record transition
    const clickAction = { type: 'mouse_click', button: 'left', count: 1, x: 500, y: 300 } as const;
    graph.recordTransition(s1.stateId, clickAction, s2.stateId, 2.5);

    const best = graph.getBestAction(s1.stateId);
    assert.ok(best);
    assert.strictEqual(best?.expectedReward, 2.5);

    // Curiosity reward: less visited state yields higher novelty bonus
    const highCuriosityReward = rlEngine.computeReward(1.0, 1, false);
    const lowCuriosityReward = rlEngine.computeReward(1.0, 100, false);
    assert.ok(highCuriosityReward > lowCuriosityReward);

    // Action selection under exploitation
    const selectedAction = rlEngine.selectAction(s1.stateId, [
      { type: 'wait', durationMs: 500 },
      clickAction,
    ]);
    assert.ok(selectedAction);

    // Replay buffer recording and sampling
    rlEngine.recordExperience({
      stateId: s1.stateId,
      action: clickAction,
      reward: 3.0,
      nextStateId: s2.stateId,
      isTerminal: false,
    });

    const stats = rlEngine.getStats();
    assert.strictEqual(stats.totalTransitions, 1);
    assert.strictEqual(stats.uniqueStates, 2);

    const batch = rlEngine.sampleReplayBuffer(10);
    assert.strictEqual(batch.length, 1);
  });

  test('Perception Engine - UIElementAnalyzer Window Screenshot & Semantics', async () => {
    const os = new VirtualOSController();
    await os.initialize();
    await os.launchApplication('Word');

    const analyzer = new UIElementAnalyzer(os);
    const report = await analyzer.analyzeActiveWindow();

    assert.ok(report);
    assert.strictEqual(report.windowTitle, 'Word - Templates');
    assert.ok(report.elementCount >= 2);
    assert.ok(report.functionalSummary.length > 0);

    const letterBtn = analyzer.findElementByLabel(report, 'Business Letter');
    assert.ok(letterBtn);
    assert.strictEqual(letterBtn?.role, 'button');
    assert.ok(letterBtn?.affordances.includes('clickable'));
    assert.ok(letterBtn?.purpose.includes('business letter'));
    assert.strictEqual(letterBtn?.suggestedAction?.type, 'mouse_click');

    const searchInput = analyzer.findElementByPurpose(report, 'filter');
    assert.ok(searchInput);
    assert.strictEqual(searchInput?.role, 'input');
    assert.ok(searchInput?.affordances.includes('editable'));
  });
});
