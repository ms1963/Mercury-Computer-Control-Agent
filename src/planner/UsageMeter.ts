/**
 * Token and cost accounting for model calls.
 *
 * Token counts come only from the usage fields the provider returns. A cost is only ever:
 *  - the cost the provider reports (OpenRouter: usage.cost), or
 *  - computed from prices the user configured (MCCA_PRICE_INPUT_PER_MTOK / MCCA_PRICE_OUTPUT_PER_MTOK, USD per
 *    million tokens).
 * Otherwise the cost is unknown. MCCA never ships or guesses a price list.
 */

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  /** USD for this call, when the provider reported it or prices are configured. */
  costUsd?: number;
  costSource: 'provider' | 'configured' | 'unknown';
}

export interface UsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Sum of all call costs; undefined as soon as one call has no known cost. */
  costUsd?: number;
  costKnown: boolean;
  /** Calls whose response had no usage fields at all. */
  callsWithoutUsage: number;
}

export interface CostSettings {
  inputPerMTok?: number;
  outputPerMTok?: number;
  maxCostUsd?: number;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

function parseAmount(name: string, raw: string | undefined, positive: boolean): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const t = raw.trim();
  const v = Number(t);
  if (!/^\d+(\.\d+)?$/.test(t) || !Number.isFinite(v) || (positive && v <= 0)) {
    throw new Error(`${name} must be a ${positive ? 'positive' : 'non-negative'} number in US dollars (got "${raw}").`);
  }
  return v;
}

/** Reads and validates MCCA_PRICE_INPUT_PER_MTOK, MCCA_PRICE_OUTPUT_PER_MTOK and MCCA_MAX_COST_USD. Throws on bad values. */
export function costSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): CostSettings {
  const inputPerMTok = parseAmount('MCCA_PRICE_INPUT_PER_MTOK', env.MCCA_PRICE_INPUT_PER_MTOK, false);
  const outputPerMTok = parseAmount('MCCA_PRICE_OUTPUT_PER_MTOK', env.MCCA_PRICE_OUTPUT_PER_MTOK, false);
  if ((inputPerMTok === undefined) !== (outputPerMTok === undefined)) {
    throw new Error('Set both MCCA_PRICE_INPUT_PER_MTOK and MCCA_PRICE_OUTPUT_PER_MTOK, or neither.');
  }
  const maxCostUsd = parseAmount('MCCA_MAX_COST_USD', env.MCCA_MAX_COST_USD, true);
  return { inputPerMTok, outputPerMTok, maxCostUsd };
}

export function pricesConfigured(s: CostSettings): boolean {
  return s.inputPerMTok !== undefined && s.outputPerMTok !== undefined;
}

/** True for endpoints whose responses carry a per-call cost (OpenRouter's usage accounting). */
export function reportsCost(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith('openrouter.ai');
  } catch {
    return false;
  }
}

/**
 * Extracts usage from a provider response: OpenAI chat (prompt_tokens/completion_tokens), OpenAI Responses and
 * Anthropic (input_tokens/output_tokens, Anthropic cache tokens counted as input) and native Ollama
 * (prompt_eval_count/eval_count). Returns null when the response has no usage fields.
 */
export function extractUsage(data: any): ModelUsage | null {
  const u = data?.usage;
  let input: number | undefined;
  let output: number | undefined;
  let providerCost: number | undefined;
  if (u && typeof u === 'object') {
    input = num(u.prompt_tokens) ?? num(u.input_tokens);
    output = num(u.completion_tokens) ?? num(u.output_tokens);
    if (input !== undefined && num(u.prompt_tokens) === undefined) {
      input += (num(u.cache_creation_input_tokens) ?? 0) + (num(u.cache_read_input_tokens) ?? 0);
    }
    providerCost = num(u.cost);
  } else if (num(data?.prompt_eval_count) !== undefined || num(data?.eval_count) !== undefined) {
    input = num(data.prompt_eval_count);
    output = num(data.eval_count);
  }
  if (input === undefined && output === undefined) return null;
  const usage: ModelUsage = { inputTokens: input ?? 0, outputTokens: output ?? 0, costSource: 'unknown' };
  if (providerCost !== undefined) {
    usage.costUsd = providerCost;
    usage.costSource = 'provider';
  }
  return usage;
}

/** Collects usage records inside a planner until the execution loop drains them after each decision. */
export class UsageRecorder {
  private pending: Array<ModelUsage | null> = [];

  /** Records one provider response; a response without usage fields is kept as null (tokens unknown). */
  public record(data: any): void {
    this.pending.push(extractUsage(data));
  }

  public drain(): Array<ModelUsage | null> {
    const out = this.pending;
    this.pending = [];
    return out;
  }
}

/** Running totals for one task, with an optional spending limit. Configured prices apply where the provider reported no cost. */
export class CostTracker {
  private totals: UsageTotals = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, costKnown: true, callsWithoutUsage: 0 };
  private settings: CostSettings;
  public readonly maxCostUsd?: number;

  constructor(settings: CostSettings = {}) {
    this.settings = settings;
    this.maxCostUsd = settings.maxCostUsd;
  }

  /** Applies configured prices to a call without a provider-reported cost. */
  public price(usage: ModelUsage | null): ModelUsage | null {
    if (!usage || usage.costSource === 'provider' || !pricesConfigured(this.settings)) return usage;
    const costUsd = (usage.inputTokens * (this.settings.inputPerMTok as number) + usage.outputTokens * (this.settings.outputPerMTok as number)) / 1e6;
    return { ...usage, costUsd, costSource: 'configured' };
  }

  /** Adds one call (prices applied) and returns the priced record. */
  public add(raw: ModelUsage | null): ModelUsage | null {
    const usage = this.price(raw);
    const t = this.totals;
    t.calls++;
    if (!usage) {
      t.callsWithoutUsage++;
      t.costKnown = false;
      t.costUsd = undefined;
      return null;
    }
    t.inputTokens += usage.inputTokens;
    t.outputTokens += usage.outputTokens;
    if (usage.costUsd === undefined) {
      t.costKnown = false;
      t.costUsd = undefined;
    } else if (t.costKnown) {
      t.costUsd = (t.costUsd ?? 0) + usage.costUsd;
    }
    return usage;
  }

  public get(): UsageTotals {
    return { ...this.totals };
  }

  /** Reason to stop the task, or null. With a limit set, an unknown cost is a stop reason too. */
  public limitReason(): string | null {
    if (this.maxCostUsd === undefined || this.totals.calls === 0) return null;
    if (!this.totals.costKnown) {
      return `MCCA_MAX_COST_USD is set (${formatUsd(this.maxCostUsd)}), but the cost of the model calls cannot be determined: the provider reported no cost and MCCA_PRICE_INPUT_PER_MTOK / MCCA_PRICE_OUTPUT_PER_MTOK are not set. Stopped instead of ignoring the limit.`;
    }
    if ((this.totals.costUsd ?? 0) >= this.maxCostUsd) {
      return `Cost limit reached: ${formatUsd(this.totals.costUsd ?? 0)} of MCCA_MAX_COST_USD ${formatUsd(this.maxCostUsd)} spent.`;
    }
    return null;
  }
}

export function formatUsd(v: number): string {
  return `$${v < 0.01 && v > 0 ? v.toFixed(6) : v.toFixed(4)}`;
}

/** One-line summary, e.g. "3 model calls, 4,210 input + 380 output tokens, cost $0.0123 (provider)" or "... cost unknown". */
export function formatUsage(t: UsageTotals): string {
  if (t.calls === 0) return 'no model calls';
  const tokens = `${t.inputTokens.toLocaleString('en-US')} input + ${t.outputTokens.toLocaleString('en-US')} output tokens`;
  const missing = t.callsWithoutUsage ? ` (${t.callsWithoutUsage} call(s) without usage data)` : '';
  const cost = t.costKnown && t.costUsd !== undefined ? `cost ${formatUsd(t.costUsd)}` : 'cost unknown';
  return `${t.calls} model call${t.calls === 1 ? '' : 's'}, ${tokens}${missing}, ${cost}`;
}
