import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { MCCAAgent } from '../../src/agent/MCCAAgent.ts';
import * as os from 'node:os';
import * as path from 'node:path';

describe('MCCAAgent Unified Enterprise Facade Test Suite', () => {
  test('1. Initialization & System Status Telemetry', async () => {
    const agent = new MCCAAgent({ simulate: true });
    await agent.initialize();

    const status = await agent.getSystemStatus();
    assert.strictEqual(status.agent, 'Mercury Computer Control Agent (MCCA)');
    assert.strictEqual(status.osOnline, true);
    assert.ok(status.connectedMonitorsCount >= 1);
    assert.strictEqual(status.observationApproval, 'PENDING');
  });

  test('2. Autonomous Task Execution via Unified Facade', async () => {
    const agent = new MCCAAgent({ simulate: true });
    await agent.initialize();

    const result = await agent.submitTask({
      taskId: `agent-task-${Date.now()}`,
      goal: 'Create business letter in Word',
      maxIterations: 10,
      environment: 'desktop',
      parameters: { targetPath: path.join(os.tmpdir(), 'mcca-test', 'briefing.docx') }
    });

    assert.strictEqual(result.success, true);
    assert.ok(result.iterations <= 10);
    assert.ok(result.generatedArtifactPath?.includes('briefing.docx'));
  });

  test('3. Observational Learning Mini Dialog via Unified Facade', async () => {
    const agent = new MCCAAgent({ simulate: true });
    await agent.initialize();

    // 1. Cannot observe without approval
    const runBlocked = agent.dialogRun();
    assert.strictEqual(runBlocked.mode, 'AWAITING_APPROVAL');

    // 2. Grant approval
    agent.grantObservationApproval();
    assert.strictEqual(agent.getApprovalStatus(), 'GRANTED');

    // 3. Run mode starts observing
    const runActive = agent.dialogRun();
    assert.strictEqual(runActive.mode, 'OBSERVING');
    assert.strictEqual(agent.getDialogState().isObserving, true);

    // 4. Pause mode
    const pauseRes = agent.dialogPause();
    assert.strictEqual(pauseRes.mode, 'PAUSED');
    assert.strictEqual(agent.getDialogState().isPaused, true);

    // 5. Resume mode
    const resumeRes = agent.dialogPause();
    assert.strictEqual(resumeRes.mode, 'OBSERVING');
    assert.strictEqual(agent.getDialogState().isObserving, true);

    // 6. Stop mode triggers synthesis
    const stopRes = await agent.dialogStop();
    assert.strictEqual(stopRes.mode, 'STOPPED');
    assert.strictEqual(agent.getDialogState().isStopped, true);
  });
});
