import { test, describe } from 'node:test';
import assert from 'node:assert';
import { InteractiveUserDemoRecorder } from '../../src/learning/multimodal/InteractiveUserDemoRecorder.ts';
import { IncrementalSkillLearner } from '../../src/learning/IncrementalSkillLearner.ts';
import { ApplicationKnowledgeGraph } from '../../src/learning/ApplicationKnowledgeGraph.ts';

describe('MCCA Interactive Video Demonstration Mode Test Suite', () => {
  test('1. State Machine: Record -> Pause -> Resume -> Stop lifecycle with clarification prompt', async () => {
    const recorder = new InteractiveUserDemoRecorder();
    assert.strictEqual(recorder.getState(), 'idle');

    // 1. Press Record
    const recordResult = recorder.pressRecord({
      sessionTitle: 'SAP Monthly Report Export',
      targetApp: 'SAP GUI',
      fps: 15,
    });
    assert.strictEqual(recordResult.status, 'recording');
    assert.strictEqual(recorder.getState(), 'recording');
    assert.ok(recordResult.demoId.startsWith('demo-'));

    // Ingest simulated video frame and user action
    recorder.captureVideoFrame({
      timestampMs: 100,
      buffer: Buffer.from('mock_frame_1'),
      detectedCursor: { x: 450, y: 320 },
      clickDetected: true,
    });

    recorder.recordUserAction(
      { type: 'mouse_click', button: 'left', count: 1, x: 450, y: 320 },
      'SAP GUI - Main Menu',
      'phash-001',
      'Click Reports Menu'
    );

    // 2. Press Pause (Pauses observation and video recording)
    const pauseResult = recorder.pressPause();
    assert.strictEqual(pauseResult.status, 'paused');
    assert.strictEqual(recorder.getState(), 'paused');

    // Actions attempted while paused must be dropped
    const droppedAction = recorder.recordUserAction(
      { type: 'mouse_click', button: 'left', count: 1, x: 10, y: 10 },
      'Private Chat Window'
    );
    assert.strictEqual(droppedAction, false, 'Actions while paused should be dropped');

    // 3. Press Pause again (Resumes observation)
    const resumeResult = recorder.pressPause();
    assert.strictEqual(resumeResult.status, 'recording');
    assert.strictEqual(recorder.getState(), 'recording');

    // Record follow-up action
    recorder.recordUserAction(
      { type: 'key_type_text', text: '/nFB03' },
      'SAP GUI - Transaction Input',
      'phash-002',
      'Enter transaction code'
    );

    // 4. Press Stop
    const stopResult = recorder.pressStop();
    assert.strictEqual(recorder.getState(), 'clarifying');
    assert.strictEqual(stopResult.recordedActionsCount, 2);
    assert.ok(stopResult.clarificationPrompt.includes('What exactly did you demonstrate?'));
    assert.ok(stopResult.videoArtifact.effectiveRecordingMs >= 0);
    assert.strictEqual(stopResult.videoArtifact.fps, 15);
  });

  test('2. Timing Telemetry: Accurate exclusion of paused duration', async () => {
    const recorder = new InteractiveUserDemoRecorder();
    recorder.pressRecord({ sessionTitle: 'Timing Test' });

    // Wait 50ms active recording
    await new Promise(r => setTimeout(r, 50));

    // Pause for 100ms
    recorder.pressPause();
    assert.strictEqual(recorder.getState(), 'paused');
    await new Promise(r => setTimeout(r, 100));

    // Resume for 50ms
    recorder.pressPause();
    assert.strictEqual(recorder.getState(), 'recording');
    await new Promise(r => setTimeout(r, 50));

    const stopResult = recorder.pressStop();
    const { totalDurationMs, pausedDurationMs, effectiveRecordingMs } = stopResult.videoArtifact;

    assert.ok(totalDurationMs >= 180, `Total duration should be >= 180ms, got ${totalDurationMs}`);
    assert.ok(pausedDurationMs >= 90, `Paused duration should be >= 90ms, got ${pausedDurationMs}`);
    assert.ok(
      effectiveRecordingMs < totalDurationMs,
      `Effective recording time (${effectiveRecordingMs}ms) must be less than total (${totalDurationMs}ms)`
    );
  });

  test('3. Post-Demonstration Clarification: Synthesizes SOP, extracts Skill, and updates Topology Graph', async () => {
    const skillLearner = new IncrementalSkillLearner();
    const knowledgeGraph = new ApplicationKnowledgeGraph();

    const recorder = new InteractiveUserDemoRecorder({
      skillLearner,
      knowledgeGraph,
    });

    recorder.pressRecord({ sessionTitle: 'Invoice PDF Export', targetApp: 'Accounting Suite' });

    // Action 1 in Window A
    recorder.recordUserAction(
      { type: 'mouse_click', button: 'left', count: 1, x: 200, y: 150 },
      'Accounting Suite - Invoices',
      'phash-inv',
      'Click Export Button'
    );

    // Action 2 transitioning to Window B
    recorder.recordUserAction(
      { type: 'key_type_text', text: 'Invoice_2026_Q4.pdf' },
      'Accounting Suite - Save As Dialog',
      'phash-save',
      'Type PDF file name'
    );

    // Action 3 in Window B
    recorder.recordUserAction(
      { type: 'key_press', key: 'Enter' },
      'Accounting Suite - Save As Dialog',
      'phash-save',
      'Confirm Save'
    );

    recorder.pressStop();
    assert.strictEqual(recorder.getState(), 'clarifying');

    // Operator clarifies what was demonstrated
    const learnedDemo = await recorder.specifyDemonstration({
      userExplanation: 'Export quarterly invoice as PDF and save with standard nomenclature',
      taskName: 'ExportQuarterlyInvoicePDF',
      targetApplication: 'Accounting Suite',
      parameterBindings: { quarter: 'Q4', year: '2026' },
      tags: ['finance', 'pdf', 'sap'],
    });

    assert.strictEqual(recorder.getState(), 'completed');
    assert.strictEqual(learnedDemo.title, 'Invoice PDF Export');
    assert.strictEqual(learnedDemo.synthesizedSOP.length, 3);
    assert.strictEqual(learnedDemo.synthesizedSOP[0].instruction, 'Click Export Button');

    // Skill registered with the learner's prior confidence for one observed success (not a fixed boost)
    assert.ok(learnedDemo.learnedSkill);
    assert.strictEqual(learnedDemo.learnedSkill.name, 'ExportQuarterlyInvoicePDF');
    assert.strictEqual(learnedDemo.learnedSkill.confidence, 0.75);
    assert.strictEqual(learnedDemo.videoArtifact.format, 'raw_frames');
    assert.strictEqual(learnedDemo.videoArtifact.videoPath, undefined);
    assert.strictEqual(learnedDemo.learnedSkill.successCount, 1);

    // Verify Application Knowledge Graph recorded transition between Invoices -> Save As Dialog
    assert.ok(learnedDemo.graphEdgesAdded >= 1);
    const transitions = knowledgeGraph.getTransitions('Accounting Suite - Invoices');
    assert.strictEqual(transitions.length, 1);
    assert.strictEqual(transitions[0].toStateId, 'Accounting Suite - Save As Dialog');
  });

  test('4. A demonstration without recorded actions is rejected instead of producing a placeholder step', async () => {
    const recorder = new InteractiveUserDemoRecorder();
    recorder.pressRecord({ sessionTitle: 'Empty' });
    recorder.pressStop();
    await assert.rejects(
      recorder.specifyDemonstration({ userExplanation: 'nothing happened' }),
      /no recorded user actions/
    );
  });
});
