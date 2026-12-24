import type { ActionPrimitive } from '../../types/action.ts';
import type { SOPStep } from '../../types/task.ts';

export interface VideoKeyframe {
  timestampMs: number;
  buffer: Buffer;
  detectedCursor?: { x: number; y: number };
  clickDetected?: boolean;
}

export interface AudioTranscriptSegment {
  startMs: number;
  endMs: number;
  transcript: string;
}

export interface VideoTrajectoryStep {
  stepIndex: number;
  timestampMs: number;
  spokenIntent: string;
  targetAnchor: string;
  normalizedCoords: { u: number; v: number };
  suggestedAction: ActionPrimitive;
}

/**
 * VideoDemoLearner transcribes video tutorials (e.g., YouTube demos, Loom recordings)
 * into actionable UI interaction trajectories by pairing speech intent with cursor optical flow.
 */
export class VideoDemoLearner {
  /**
   * Ingests keyframes and audio transcripts to synthesize an executable UI trajectory.
   */
  public async learnFromDemoVideo(
    keyframes: VideoKeyframe[],
    transcripts: AudioTranscriptSegment[],
    /** Resolution of the recorded video; used to normalise cursor coordinates. */
    frameSize: { width: number; height: number } = { width: 1920, height: 1080 }
  ): Promise<VideoTrajectoryStep[]> {
    const trajectory: VideoTrajectoryStep[] = [];

    let stepIndex = 1;

    for (const frame of keyframes) {
      if (frame.clickDetected && frame.detectedCursor) {
        // Find matching spoken audio transcript near this timestamp
        const matchingAudio = transcripts.find(
          t => frame.timestampMs >= t.startMs - 1000 && frame.timestampMs <= t.endMs + 1000
        );

        const spokenIntent = matchingAudio
          ? matchingAudio.transcript
          : `Click at (${frame.detectedCursor.x}, ${frame.detectedCursor.y})`;

        const targetAnchor = this.inferAnchorFromTranscript(spokenIntent);

        const u = Math.max(0, Math.min(1, frame.detectedCursor.x / Math.max(1, frameSize.width)));
        const v = Math.max(0, Math.min(1, frame.detectedCursor.y / Math.max(1, frameSize.height)));

        trajectory.push({
          stepIndex: stepIndex++,
          timestampMs: frame.timestampMs,
          spokenIntent,
          targetAnchor,
          normalizedCoords: { u, v },
          suggestedAction: {
            type: 'mouse_click',
            button: 'left',
            count: 1,
            x: frame.detectedCursor.x,
            y: frame.detectedCursor.y,
          },
        });
      }
    }

    return trajectory;
  }

  /**
   * Compiles video trajectories into Standard Operating Procedure (SOP) steps.
   */
  public compileTrajectoryToSOP(trajectory: VideoTrajectoryStep[]): SOPStep[] {
    return trajectory.map(t => ({
      stepNumber: t.stepIndex,
      instruction: t.spokenIntent,
      expectedUIAnchor: t.targetAnchor,
      actionSequence: [t.suggestedAction],
    }));
  }

  private inferAnchorFromTranscript(transcript: string): string {
    const t = transcript.toLowerCase();
    if (t.includes('file')) return 'File Menu';
    if (t.includes('save as') || t.includes('save')) return 'Save As';
    if (t.includes('template') || t.includes('business letter')) return 'Business Letter';
    if (t.includes('submit') || t.includes('confirm')) return 'Confirm Button';
    if (t.includes('export')) return 'Export Menu';
    return 'Interactive UI Element';
  }
}
