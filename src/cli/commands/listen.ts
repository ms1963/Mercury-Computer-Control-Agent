import { SIMULATION_BANNER } from '../../runtime/AgentRuntime.ts';
import { MCCAAgent } from '../../agent/MCCAAgent.ts';
import { ConversationalVoiceBridge } from '../../voice/ConversationalVoiceBridge.ts';
import { SpeechToTextEngine } from '../../voice/SpeechToTextEngine.ts';
import { TextToSpeechEngine } from '../../voice/TextToSpeechEngine.ts';
import { WhisperApiTranscriber } from '../../voice/WhisperTranscriber.ts';
import { MicrophoneRecorder, detectRecorder } from '../../voice/MicrophoneRecorder.ts';
import { type CliArgs, printResult } from './CliArgs.ts';

/** mcca listen: microphone -> VAD -> Whisper-compatible transcription -> agent. */
export async function cmdListen(cli: CliArgs): Promise<void> {
  const transcriber = WhisperApiTranscriber.fromEnv();
  if (!transcriber) {
    console.error('[MCCA Voice] No speech-to-text endpoint configured. Set MCCA_STT_API_KEY (or OPENAI_API_KEY) and optionally MCCA_STT_BASE_URL / MCCA_STT_MODEL.');
    process.exit(1);
  }
  const recorderCmd = await detectRecorder(16000);
  if (!recorderCmd) {
    console.error('[MCCA Voice] No audio recorder found. Install arecord (alsa-utils), sox or ffmpeg, or set MCCA_MIC_COMMAND.');
    process.exit(1);
  }
  const agent = new MCCAAgent({ simulate: cli.simulate, persistAudit: true, approvalHandler: async () => false });
  await agent.initialize();
  if (agent.isSimulated()) console.log(SIMULATION_BANNER);
  const stt = new SpeechToTextEngine({ transcriber, sampleRate: 16000 });
  // --no-speech: answers are printed only (the silent TTS backend), nothing is spoken.
  const tts = new TextToSpeechEngine({ provider: cli.has('--no-speech') ? 'mock' : 'native-os' });
  const bridge = new ConversationalVoiceBridge(stt, tts, { wakeWordRequired: !cli.has('--no-wake-word') });
  bridge.onUserCommand(async (spoken) => {
    console.log(`[MCCA Voice] Heard: "${spoken}"`);
    const res = await agent.submitTask({ taskId: `voice-${Date.now()}`, goal: spoken, maxIterations: 25, environment: 'desktop' });
    printResult(res);
    return res.success ? `Done: ${spoken}` : `I could not complete that. ${res.message || ''}`;
  });
  stt.onError((err) => console.error(`[MCCA Voice] ${err.message}`));
  const mic = new MicrophoneRecorder(recorderCmd);
  stt.startListening();
  mic.start(
    (pcm) => stt.processAudioChunk(pcm),
    (err) => {
      console.error(`[MCCA Voice] Microphone error: ${err.message}`);
      process.exit(1);
    }
  );
  console.log(`[MCCA Voice] Recording with: ${mic.describe()}`);
  console.log(`[MCCA Voice] Transcribing with: ${transcriber.name}`);
  console.log('[MCCA Voice] Say "Mercury, <goal>". Risky goals are denied in voice mode. Press Ctrl+C to stop.');
  process.on('SIGINT', () => {
    mic.stop();
    process.exit(0);
  });
}
