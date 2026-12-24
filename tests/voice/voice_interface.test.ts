import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { SpeechToTextEngine } from '../../src/voice/SpeechToTextEngine.ts';
import { TextToSpeechEngine } from '../../src/voice/TextToSpeechEngine.ts';
import { ConversationalVoiceBridge } from '../../src/voice/ConversationalVoiceBridge.ts';

describe('MCCA Bidirectional Voice & Speech Interface Test Suite', () => {
  test('1. SpeechToTextEngine: VAD processing, wake-word detection and text ingestion', async () => {
    const stt = new SpeechToTextEngine({ wakeWords: ['mercury', 'hey mercury', 'mcca'] });
    stt.startListening();
    assert.strictEqual(stt.isActive(), true);

    let eventReceived: any = null;
    stt.onTranscript((event) => {
      eventReceived = event;
    });

    // Ingest spoken utterance with wake word
    const evt = await stt.ingestSpokenText('Hey Mercury, open Excel and analyze the revenue table');
    assert.strictEqual(evt.hasWakeWord, true);
    assert.strictEqual(evt.text, 'open Excel and analyze the revenue table');
    assert.strictEqual(eventReceived?.text, 'open Excel and analyze the revenue table');

    // Test audio chunk RMS VAD
    const silentBuffer = Buffer.alloc(3200, 0);
    stt.processAudioChunk(silentBuffer);

    stt.stopListening();
    assert.strictEqual(stt.isActive(), false);
  });

  test('2. TextToSpeechEngine: Synthesis, speech history, and barge-in interruption', async () => {
    const tts = new TextToSpeechEngine({ provider: 'silent' });

    const utt = await tts.speak('Executing export task in background');
    assert.ok(utt.id.startsWith('utt_'));
    assert.strictEqual(utt.text, 'Executing export task in background');

    const history = tts.getSpeechHistory();
    assert.strictEqual(history.length, 1);
    assert.strictEqual(history[0].text, 'Executing export task in background');

    // Test barge-in stop
    tts.stopSpeaking();
    assert.strictEqual(tts.isSpeaking(), false);
  });

  test('3. ConversationalVoiceBridge: Duplex voice loop, command dispatch, and spoken feedback', async () => {
    const stt = new SpeechToTextEngine();
    const tts = new TextToSpeechEngine({ provider: 'silent' });
    const bridge = new ConversationalVoiceBridge(stt, tts, { autoSpeakStatusUpdates: true });

    stt.startListening();
    assert.strictEqual(bridge.isVoiceActive(), true);

    // Register user command handler
    let handledCommand = '';
    bridge.onUserCommand(async (command) => {
      handledCommand = command;
      return `Confirmed: I am now processing your request to ${command}`;
    });

    // Simulate user speaking
    await stt.ingestSpokenText('Mercury, export sales report to PDF');

    assert.strictEqual(handledCommand, 'export sales report to PDF');

    const dialog = bridge.getDialogHistory();
    assert.strictEqual(dialog.length, 2);
    assert.strictEqual(dialog[0].speaker, 'user');
    assert.strictEqual(dialog[0].transcript, 'export sales report to PDF');
    assert.strictEqual(dialog[1].speaker, 'agent');
    assert.ok(dialog[1].transcript.includes('Confirmed: I am now processing'));

    // Test mute & unmute
    bridge.mute();
    assert.strictEqual(bridge.isVoiceActive(), false);
    bridge.unmute();
    assert.strictEqual(bridge.isVoiceActive(), true);
  });
});
