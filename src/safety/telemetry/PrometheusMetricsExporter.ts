import * as crypto from "node:crypto";
import { MCCA_VERSION } from '../../version.ts';
export interface MetricCounter {
  name: string;
  help: string;
  values: Map<string, number>;
}

export interface MetricGauge {
  name: string;
  help: string;
  value: number;
}

export interface OpenTelemetrySpan {
  traceId: string;
  spanId: string;
  name: string;
  startTimeUnixNano: string;
  endTimeUnixNano?: string;
  durationMs?: number;
  attributes: Record<string, any>;
  status: { code: 'OK' | 'ERROR'; message?: string };
}

/**
 * Enterprise Prometheus & OpenTelemetry Exporter.
 * Exposes standard Prometheus text format metrics and OTLP trace spans for Datadog / Grafana integration.
 */
export class PrometheusMetricsExporter {
  private counters: Map<string, MetricCounter> = new Map();
  private gauges: Map<string, MetricGauge> = new Map();
  private activeSpans: Map<string, OpenTelemetrySpan> = new Map();
  private completedSpans: OpenTelemetrySpan[] = [];

  /** @param withStandardMetrics register the in-process standard metric set (default true). */
  constructor(withStandardMetrics: boolean = true) {
    if (withStandardMetrics) this.initStandardMetrics();
  }

  private initStandardMetrics(): void {
    this.registerCounter('mcca_tasks_total', 'Total number of autonomous workflows executed by MCCA');
    this.registerCounter('mcca_action_count_total', 'Total OS level interaction events executed');
    this.registerCounter('mcca_vlm_tokens_total', 'Total tokens consumed across VLM providers');
    this.registerCounter('mcca_self_healing_recoveries_total', 'Total self-healing recovery interventions triggered');
    this.registerCounter('mcca_risk_events_total', 'Total action risk evaluations by security level');

    this.registerGauge('mcca_grounding_confidence', 'Latest UI grounding confidence ratio (0.0 - 1.0)', 1.0);
    this.registerGauge('mcca_memory_entries_count', 'Current active cognitive memory entries count', 0);
  }

  public registerCounter(name: string, help: string): void {
    this.counters.set(name, { name, help, values: new Map() });
  }

  public registerGauge(name: string, help: string, initialValue: number = 0): void {
    this.gauges.set(name, { name, help, value: initialValue });
  }

  public incrementCounter(name: string, labels: Record<string, string> = {}, value: number = 1): void {
    const counter = this.counters.get(name);
    if (!counter) return;

    const labelKey = Object.entries(labels)
      .map(([k, v]) => `${k}="${v}"`)
      .sort()
      .join(',');

    const current = counter.values.get(labelKey) || 0;
    counter.values.set(labelKey, current + value);
  }

  public setGauge(name: string, value: number): void {
    const gauge = this.gauges.get(name);
    if (gauge) {
      gauge.value = value;
    }
  }

  /**
   * Generates standard Prometheus text-based exposition format (# HELP, # TYPE, metrics)
   */
  public generatePrometheusText(): string {
    const lines: string[] = [
      '# MCCA Enterprise Telemetry Exporter',
      `# Generated at ${new Date().toISOString()}`,
      '',
    ];

    for (const [name, counter] of this.counters) {
      lines.push(`# HELP ${name} ${counter.help}`);
      lines.push(`# TYPE ${name} counter`);
      if (counter.values.size === 0) {
        lines.push(`${name} 0`);
      } else {
        for (const [labels, val] of counter.values) {
          const formattedLabels = labels.length > 0 ? `{${labels}}` : '';
          lines.push(`${name}${formattedLabels} ${val}`);
        }
      }
      lines.push('');
    }

    for (const [name, gauge] of this.gauges) {
      lines.push(`# HELP ${name} ${gauge.help}`);
      lines.push(`# TYPE ${name} gauge`);
      lines.push(`${name} ${gauge.value}`);
      lines.push('');
    }

    return lines.join('\n');
  }

  /**
   * Starts an OpenTelemetry trace span
   */
  public startSpan(name: string, attributes: Record<string, any> = {}): string {
    const spanId = crypto.randomBytes(8).toString("hex");
    const traceId = crypto.randomBytes(16).toString("hex");
    const startTimeUnixNano = (BigInt(Date.now()) * 1_000_000n).toString();

    const span: OpenTelemetrySpan = {
      traceId,
      spanId,
      name,
      startTimeUnixNano,
      attributes: {
        'service.name': 'mcca',
        'service.version': MCCA_VERSION,
        ...attributes,
      },
      status: { code: 'OK' },
    };

    this.activeSpans.set(spanId, span);
    return spanId;
  }

  /**
   * Ends an active OpenTelemetry trace span
   */
  public endSpan(spanId: string, status: 'OK' | 'ERROR' = 'OK', errorMessage?: string): OpenTelemetrySpan | undefined {
    const span = this.activeSpans.get(spanId);
    if (!span) return undefined;

    const endTimeUnixNano = (BigInt(Date.now()) * 1_000_000n).toString();
    const durationMs = Number((BigInt(endTimeUnixNano) - BigInt(span.startTimeUnixNano)) / 1_000_000n);

    span.endTimeUnixNano = endTimeUnixNano;
    span.durationMs = durationMs;
    span.status = { code: status, message: errorMessage };

    this.activeSpans.delete(spanId);
    this.completedSpans.push(span);

    // Keep bounded history
    if (this.completedSpans.length > 1000) {
      this.completedSpans.shift();
    }

    return span;
  }

  /**
   * Exports spans formatted according to OpenTelemetry JSON ResourceSpans schema
   */
  public exportOTLPJson(): object {
    return {
      resourceSpans: [
        {
          resource: {
            attributes: [
              { key: 'service.name', value: { stringValue: 'mcca-core' } },
              { key: 'telemetry.sdk.language', value: { stringValue: 'typescript' } },
            ],
          },
          scopeSpans: [
            {
              scope: { name: 'mcca.autonomous.execution' },
              spans: this.completedSpans.map(s => ({
                traceId: s.traceId,
                spanId: s.spanId,
                name: s.name,
                startTimeUnixNano: s.startTimeUnixNano,
                endTimeUnixNano: s.endTimeUnixNano,
                attributes: Object.entries(s.attributes).map(([k, v]) => ({
                  key: k,
                  value: { stringValue: String(v) },
                })),
                status: { code: s.status.code === 'OK' ? 1 : 2, message: s.status.message },
              })),
            },
          ],
        },
      ],
    };
  }
}
