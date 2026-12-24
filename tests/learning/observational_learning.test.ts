import { DisplayManager } from '../../src/os/display/DisplayManager.ts';
import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { ObservationalLearningEngine } from '../../src/learning/observation/ObservationalLearningEngine.ts';

describe('MCCA Multi-Screen Observational Learning & Mini Dialog Test Suite', () => {
  test('1. Consent & User Approval Protocol', () => {
    const engine = new ObservationalLearningEngine();

    // Initially pending
    assert.strictEqual(engine.getApprovalStatus(), 'PENDING');
    assert.strictEqual(engine.isApproved(), false);

    // Attempting to run without approval prompts for consent
    const runAttempt = engine.clickRun();
    assert.strictEqual(runAttempt.mode, 'AWAITING_APPROVAL');
    assert.strictEqual(engine.getDialogMode(), 'AWAITING_APPROVAL');

    // Trying to record without approval returns false
    const recorded = engine.observeUserAction(
      { type: 'mouse_click', button: 'left', count: 1, x: 100, y: 200 },
      'display-1',
      'Confidential Window'
    );
    assert.strictEqual(recorded, false);

    // Granting approval
    engine.grantApproval();
    assert.strictEqual(engine.isApproved(), true);
    assert.strictEqual(engine.getApprovalStatus(), 'GRANTED');
    assert.strictEqual(engine.getDialogMode(), 'OBSERVING');
  });

  test('2. Mini Dialog Window State Transitions (Run, Pause, Resume, Stop)', async () => {
    const engine = new ObservationalLearningEngine();
    engine.grantApproval();

    // Run mode
    const runRes = engine.clickRun();
    assert.strictEqual(runRes.mode, 'OBSERVING');
    assert.strictEqual(engine.getDialogState().isObserving, true);

    // Pause mode: recording suspended
    const pauseRes = engine.clickPause();
    assert.strictEqual(pauseRes.mode, 'PAUSED');
    assert.strictEqual(engine.getDialogState().isPaused, true);

    // Action during pause is not recorded
    const ignored = engine.observeUserAction(
      { type: 'mouse_click', button: 'left', count: 1, x: 50, y: 50 },
      'display-1',
      'Paused Window'
    );
    assert.strictEqual(ignored, false);

    // Click pause again toggles back to observing (resume)
    const resumeRes = engine.clickPause();
    assert.strictEqual(resumeRes.mode, 'OBSERVING');
    assert.strictEqual(engine.getDialogState().isObserving, true);

    // Stop mode: halts and triggers synthesis
    const stopRes = await engine.clickStop();
    assert.strictEqual(stopRes.mode, 'STOPPED');
    assert.strictEqual(engine.getDialogState().isStopped, true);

    // Click Run restarts observation
    const restartRes = engine.clickRun();
    assert.strictEqual(restartRes.mode, 'OBSERVING');
  });

  test('3. Multi-Screen Action Capture & Incremental Learning Synthesis', async () => {
    const engine = new ObservationalLearningEngine(
      new DisplayManager([
        { id: 'display-1', name: 'Primary', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1, isPrimary: true, orientation: 'landscape' },
        { id: 'display-2', name: 'Secondary', bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, workArea: { x: 1920, y: 0, width: 2560, height: 1400 }, scaleFactor: 1, isPrimary: false, orientation: 'landscape' },
      ])
    );
    engine.grantApproval();
    engine.clickRun();

    // Verify multi-screen setup (2 displays configured)
    const displays = engine.getDisplayManager().getDisplays();
    assert.strictEqual(displays.length, 2);

    // User interacts on Screen 1 (Word on Primary Display)
    const act1 = engine.observeUserAction(
      { type: 'mouse_click', button: 'left', count: 1, x: 250, y: 300 },
      'display-1',
      'Corporate Word Template Selector',
      { x: 250, y: 300 },
      'hash_screen1',
      'Select Corporate Template'
    );
    assert.strictEqual(act1, true);

    // User switches to Screen 2 (Excel Data Reference on Secondary Display)
    const act2 = engine.observeUserAction(
      { type: 'mouse_click', button: 'left', count: 1, x: 2200, y: 500 },
      'display-2',
      'Q1 Financial Metrics.xlsx',
      { x: 2200, y: 500 },
      'hash_screen2',
      'Copy Revenue Metric'
    );
    assert.strictEqual(act2, true);

    // User switches back to Screen 1 and types briefing
    const act3 = engine.observeUserAction(
      { type: 'key_type_text', text: 'Confirmed Q1 Revenue Growth: +14.2% YoY' },
      'display-1',
      'Executive Brief.docx - Word',
      { x: 400, y: 600 },
      'hash_screen1_typed',
      'Type briefing summary'
    );
    assert.strictEqual(act3, true);

    // User presses Ctrl+S to save
    const act4 = engine.observeUserAction(
      { type: 'key_press', key: 's', modifiers: ['Ctrl'] },
      'display-1',
      'Executive Brief.docx - Word',
      { x: 400, y: 600 },
      'hash_screen1_saved',
      'Save document shortcut'
    );
    assert.strictEqual(act4, true);

    // Stop and synthesize learning
    const stopResult = await engine.clickStop();
    assert.strictEqual(stopResult.mode, 'STOPPED');
    assert.ok(stopResult.learningResult);

    const learn = stopResult.learningResult;
    assert.strictEqual(learn.compiledSOP.length, 4);
    assert.strictEqual(learn.totalScreensObserved, 2);
    assert.ok(learn.rlTransitionsLearned >= 3);
    assert.ok(learn.proceduralChunksIngested >= 1);

    // Verify agent leverages what it learned via DocRAG
    const ragMatches = await engine.getRAG().queryManual('how to select corporate template and copy revenue');
    assert.ok(ragMatches.length > 0);
    assert.ok(ragMatches[0].extractedSOPSteps.length > 0);

    // Verify RL graph has learned states
    const rlStats = engine.getRLEngine().getStats();
    assert.ok(rlStats.uniqueStates >= 3);
    assert.ok(rlStats.totalTransitions >= 3);
  });
});
