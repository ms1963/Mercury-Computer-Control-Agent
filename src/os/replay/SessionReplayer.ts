import type { IOSController } from '../IOSController.ts';
import type { KeyModifier } from '../../types/action.ts';

export type TraceEventType =
  | 'mouse_move'
  | 'click'
  | 'double_click'
  | 'type_text'
  | 'hotkey'
  | 'screen_assert';

export interface TraceEvent {
  id: string;
  type: TraceEventType;
  timestampMs: number;
  x?: number;
  y?: number;
  button?: 'left' | 'right' | 'middle';
  text?: string;
  key?: string;
  modifiers?: string[];
  expectedScreenHash?: string;
}

export interface SessionTrace {
  traceId: string;
  sessionName: string;
  startTime: number;
  endTime: number;
  durationMs: number;
  environment: {
    osType: string;
    resolution: { width: number; height: number };
  };
  events: TraceEvent[];
}

export interface ReplayExecutionReport {
  traceId: string;
  success: boolean;
  totalEvents: number;
  executedEvents: number;
  driftedEvents: number;
  durationMs: number;
  eventLogs: string[];
}

/**
 * Deterministic Session Trace Recorder.
 * Records desktop interactions into serializable JSON traces for reproducible regression testing.
 */
export class SessionTraceRecorder {
  private isRecording: boolean = false;
  private traceId: string = '';
  private sessionName: string = '';
  private startTime: number = 0;
  private events: TraceEvent[] = [];
  private environment: { osType: string; resolution: { width: number; height: number } } = {
    osType: 'virtual',
    resolution: { width: 1920, height: 1080 },
  };

  public startRecording(sessionName: string, env?: { osType?: string; width?: number; height?: number }): void {
    this.isRecording = true;
    this.traceId = `trace-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.sessionName = sessionName;
    this.startTime = performance.now();
    this.events = [];
    if (env) {
      this.environment = {
        osType: env.osType || 'virtual',
        resolution: { width: env.width || 1920, height: env.height || 1080 },
      };
    }
  }

  public recordEvent(event: Omit<TraceEvent, 'id' | 'timestampMs'>): void {
    if (!this.isRecording) return;
    const timestampMs = Math.round(performance.now() - this.startTime);
    this.events.push({
      id: `evt-${this.events.length + 1}`,
      timestampMs,
      ...event,
    });
  }

  public stopRecording(): SessionTrace {
    this.isRecording = false;
    const endTime = performance.now();
    const durationMs = Math.round(endTime - this.startTime);

    return {
      traceId: this.traceId,
      sessionName: this.sessionName,
      startTime: Math.round(this.startTime),
      endTime: Math.round(endTime),
      durationMs,
      environment: this.environment,
      events: [...this.events],
    };
  }
}

/**
 * Deterministic Session Trace Replayer.
 * Replays session traces against any IOSController with drift verification and assertion checking.
 */
export class SessionTraceReplayer {
  public async replay(
    trace: SessionTrace,
    targetOS: IOSController,
    options: { playbackSpeedFactor?: number; failOnDrift?: boolean } = {}
  ): Promise<ReplayExecutionReport> {
    const startTime = performance.now();
    const logs: string[] = [];
    let executedEvents = 0;
    let driftedEvents = 0;

    for (const evt of trace.events) {
      logs.push(`[+${evt.timestampMs}ms] Replaying ${evt.type}...`);

      switch (evt.type) {
        case 'mouse_move':
          if (evt.x !== undefined && evt.y !== undefined) {
            await targetOS.executeAction({ type: 'mouse_move', x: evt.x, y: evt.y });
          }
          break;

        case 'click':
          if (evt.x !== undefined && evt.y !== undefined) {
            await targetOS.executeAction({
              type: 'mouse_click',
              x: evt.x,
              y: evt.y,
              button: evt.button || 'left',
              count: 1,
            });
          }
          break;

        case 'double_click':
          if (evt.x !== undefined && evt.y !== undefined) {
            await targetOS.executeAction({
              type: 'mouse_click',
              x: evt.x,
              y: evt.y,
              button: evt.button || 'left',
              count: 2,
            });
          }
          break;

        case 'type_text':
          if (evt.text) {
            await targetOS.executeAction({ type: 'key_type_text', text: evt.text });
          }
          break;

        case 'hotkey':
          if (evt.key) {
            await targetOS.executeAction({
              type: 'key_press',
              key: evt.key,
              modifiers: (evt.modifiers || []) as KeyModifier[],
            });
          }
          break;

        case 'screen_assert': {
          const currentScreen = await targetOS.captureScreen();
          if (evt.expectedScreenHash && currentScreen.perceptualHash !== evt.expectedScreenHash) {
            driftedEvents++;
            logs.push(`WARNING: Visual drift detected at event ${evt.id}!`);
            if (options.failOnDrift) {
              return {
                traceId: trace.traceId,
                success: false,
                totalEvents: trace.events.length,
                executedEvents,
                driftedEvents,
                durationMs: Math.round(performance.now() - startTime),
                eventLogs: logs,
              };
            }
          }
          break;
        }
      }

      executedEvents++;
    }

    const durationMs = Math.round(performance.now() - startTime);

    return {
      traceId: trace.traceId,
      success: driftedEvents === 0 || !options.failOnDrift,
      totalEvents: trace.events.length,
      executedEvents,
      driftedEvents,
      durationMs,
      eventLogs: logs,
    };
  }
}
