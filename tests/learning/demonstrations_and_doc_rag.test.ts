import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';

import { VideoDemoLearner } from '../../src/learning/multimodal/VideoDemoLearner.ts';
import { DemonstrationRecorder } from '../../src/learning/multimodal/DemonstrationRecorder.ts';
import { DocRAGRetriever } from '../../src/learning/multimodal/DocRAGRetriever.ts';

describe('MCCA Multimodal Learning: Video Demos, Shadow Mode (LfD), and Doc RAG', () => {
  test('1. VideoDemoLearner: Ingests keyframes & audio transcripts into UI trajectories', async () => {
    const learner = new VideoDemoLearner();

    const keyframes = [
      {
        timestampMs: 1200,
        buffer: Buffer.from('frame-1'),
        detectedCursor: { x: 100, y: 50 },
        clickDetected: false,
      },
      {
        timestampMs: 2500,
        buffer: Buffer.from('frame-2'),
        detectedCursor: { x: 550, y: 250 },
        clickDetected: true,
      },
      {
        timestampMs: 6000,
        buffer: Buffer.from('frame-3'),
        detectedCursor: { x: 200, y: 300 },
        clickDetected: true,
      },
    ];

    const transcripts = [
      {
        startMs: 2000,
        endMs: 3000,
        transcript: 'First, click on the Business Letter template.',
      },
      {
        startMs: 5500,
        endMs: 7000,
        transcript: 'Then, click Save As to store your document.',
      },
    ];

    const trajectory = await learner.learnFromDemoVideo(keyframes, transcripts);

    assert.strictEqual(trajectory.length, 2);
    assert.strictEqual(trajectory[0].stepIndex, 1);
    assert.ok(trajectory[0].spokenIntent.includes('Business Letter'));
    assert.strictEqual(trajectory[0].targetAnchor, 'Business Letter');
    assert.ok(trajectory[0].normalizedCoords.u > 0 && trajectory[0].normalizedCoords.u < 1);

    assert.strictEqual(trajectory[1].stepIndex, 2);
    assert.ok(trajectory[1].spokenIntent.includes('Save As'));
    assert.strictEqual(trajectory[1].targetAnchor, 'Save As');

    // SOP compilation
    const sop = learner.compileTrajectoryToSOP(trajectory);
    assert.strictEqual(sop.length, 2);
    assert.strictEqual(sop[0].expectedUIAnchor, 'Business Letter');
    assert.strictEqual(sop[0].actionSequence[0].type, 'mouse_click');
  });

  test('2. DemonstrationRecorder: Shadow mode (LfD) golden SOP generation', () => {
    const recorder = new DemonstrationRecorder();
    assert.strictEqual(recorder.isRecording(), false);

    const sessionId = recorder.startSession('Operator Word Authoring');
    assert.ok(sessionId.startsWith('session-'));
    assert.strictEqual(recorder.isRecording(), true);

    recorder.recordAction(
      { type: 'mouse_click', button: 'left', count: 1, x: 650, y: 275 },
      'Word - Templates',
      'hash-1111',
      'Select Business Letter template'
    );

    recorder.recordAction(
      { type: 'key_type_text', text: 'Dear Colleague,\nQ1 Objectives...' },
      'Document 1 - Word',
      'hash-2222',
      'Type letter contents'
    );

    recorder.recordAction(
      { type: 'key_press', key: 's', modifiers: ['Ctrl'] },
      'Document 1 - Word',
      'hash-2222',
      'Trigger save dialog'
    );

    const session = recorder.stopSession();
    assert.strictEqual(session.totalActions, 3);
    assert.strictEqual(recorder.isRecording(), false);

    // SOP compilation
    const sop = recorder.compileToSOP(session);
    assert.strictEqual(sop.length, 3);
    assert.strictEqual(sop[0].instruction, 'Select Business Letter template');
    assert.strictEqual(sop[1].instruction, 'Type letter contents');
    assert.strictEqual(sop[2].instruction, 'Trigger save dialog');

    // Export & import
    const exportedJson = recorder.exportSessionJSON(session);
    assert.ok(exportedJson.includes('Operator Word Authoring'));

    const imported = recorder.importSessionJSON(exportedJson);
    assert.strictEqual(imported.id, session.id);
    assert.strictEqual(imported.totalActions, 3);
  });

  test('3. DocRAGRetriever: User guide chunking, vector search & procedural step extraction', async () => {
    const rag = new DocRAGRetriever();

    const sampleManual = `
# Microsoft Word Enterprise Guide

## Creating a Document from Template
To create a standard business letter:
1. Open Word and navigate to the Templates ribbon.
2. Select the Business Letter card.
3. Replace the placeholder text with your company letterhead.

## Saving Documents to Protected Storage
To save your work securely:
* Press Ctrl+S to open the Save As dialog.
* Enter the full destination path under your user directory.
* Press Enter to confirm and lock file permissions.
`;

    const chunkCount = await rag.ingestManual('doc-word-01', 'Word Enterprise Manual', sampleManual);
    assert.strictEqual(chunkCount, 3);
    assert.strictEqual(rag.getIndexedChunkCount(), 3);

    // Query template instructions
    const resultsTmpl = await rag.queryManual('how to select business letter template');
    assert.ok(resultsTmpl.length > 0);
    assert.strictEqual(resultsTmpl[0].chunk.section, 'Creating a Document from Template');
    assert.ok(resultsTmpl[0].extractedSOPSteps.length >= 2);
    assert.ok(resultsTmpl[0].extractedSOPSteps.some(s => s.includes('Business Letter card')));

    // Query saving instructions
    const resultsSave = await rag.queryManual('save file to protected storage with shortcut');
    assert.ok(resultsSave.length > 0);
    assert.strictEqual(resultsSave[0].chunk.section, 'Saving Documents to Protected Storage');
    assert.ok(resultsSave[0].extractedSOPSteps.some(s => s.includes('Ctrl+S')));

    rag.clear();
    assert.strictEqual(rag.getIndexedChunkCount(), 0);
  });
});
