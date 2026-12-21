export interface TelemetrySnapshot {
  totalTasksExecuted: number;
  totalActionsDispatched: number;
  a11yFastPathHits: number;
  vlmGroundingHits: number;
  selfHealingRecoveries: number;
  fastPathRatio: number;
  averageActionLatencyMs: number;
  averageSpeedupFactor: number;
  uptimeSeconds: number;
}

/**
 * Enterprise Agent Telemetry & Observability Collector.
 * Collects execution metrics, fast-path hit ratios, self-healing recovery rates,
 * and OpenTelemetry/Prometheus compatible metrics.
 */
export class AgentTelemetryCollector {
  private startTime: number = Date.now();
  private totalTasks: number = 0;
  private totalActions: number = 0;
  private a11yHits: number = 0;
  private vlmHits: number = 0;
  private recoveries: number = 0;
  private latencySumMs: number = 0;
  private speedupSum: number = 0;
  private speedupEntries: number = 0;

  public recordTask(): void {
    this.totalTasks++;
  }

  public recordAction(latencyMs: number, source: 'a11y' | 'vlm'): void {
    this.totalActions++;
    this.latencySumMs += latencyMs;
    if (source === 'a11y') {
      this.a11yHits++;
    } else {
      this.vlmHits++;
    }
  }

  public recordRecovery(): void {
    this.recoveries++;
  }

  public recordPipelineSpeedup(speedup: number): void {
    this.speedupSum += speedup;
    this.speedupEntries++;
  }

  public getSnapshot(): TelemetrySnapshot {
    const totalGroundings = this.a11yHits + this.vlmHits;
    const fastPathRatio = totalGroundings > 0 ? Math.round((this.a11yHits / totalGroundings) * 100) / 100 : 0;
    const averageActionLatencyMs = this.totalActions > 0 ? Math.round(this.latencySumMs / this.totalActions) : 0;
    const averageSpeedupFactor = this.speedupEntries > 0 ? Math.round((this.speedupSum / this.speedupEntries) * 10) / 10 : 1.0;
    const uptimeSeconds = Math.round((Date.now() - this.startTime) / 1000);

    return {
      totalTasksExecuted: this.totalTasks,
      totalActionsDispatched: this.totalActions,
      a11yFastPathHits: this.a11yHits,
      vlmGroundingHits: this.vlmHits,
      selfHealingRecoveries: this.recoveries,
      fastPathRatio,
      averageActionLatencyMs,
      averageSpeedupFactor,
      uptimeSeconds,
    };
  }

  public toOpenTelemetryFormat(): Record<string, any> {
    const snap = this.getSnapshot();
    return {
      resource: {
        attributes: {
          'service.name': 'mcca-computer-control-agent',
          'service.version': '2.2.0',
        },
      },
      metrics: [
        { name: 'mcca_tasks_total', value: snap.totalTasksExecuted },
        { name: 'mcca_actions_total', value: snap.totalActionsDispatched },
        { name: 'mcca_a11y_fastpath_hits', value: snap.a11yFastPathHits },
        { name: 'mcca_vlm_grounding_hits', value: snap.vlmGroundingHits },
        { name: 'mcca_self_healing_recoveries', value: snap.selfHealingRecoveries },
        { name: 'mcca_fastpath_hit_ratio', value: snap.fastPathRatio },
        { name: 'mcca_action_latency_ms_avg', value: snap.averageActionLatencyMs },
      ],
    };
  }
}
