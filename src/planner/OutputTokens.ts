/**
 * Output budget (max_tokens) per model reply for the JSON planner and guidance mode.
 * 4096 leaves room for talkative and reasoning models: meta/muse-glimmer-1.5 once needed more than 1200
 * for one step, qwen/qwen3.8-27b more than 600 for one guidance reply. Providers bill the tokens used, not the limit.
 */
export const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
export const MIN_MAX_OUTPUT_TOKENS = 256;
export const MAX_MAX_OUTPUT_TOKENS = 65536;
export const MAX_OUTPUT_TOKENS_ENV = 'MCCA_MAX_OUTPUT_TOKENS';

/** Reads MCCA_MAX_OUTPUT_TOKENS. Unset or empty = default; anything else must be a whole number in range (throws otherwise). */
export function maxOutputTokensFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[MAX_OUTPUT_TOKENS_ENV]?.trim();
  if (!raw) return DEFAULT_MAX_OUTPUT_TOKENS;
  if (!/^\d+$/.test(raw)) throw new Error(`${MAX_OUTPUT_TOKENS_ENV}="${raw}" is not a whole number (allowed ${MIN_MAX_OUTPUT_TOKENS}-${MAX_MAX_OUTPUT_TOKENS}).`);
  const n = Number(raw);
  if (n < MIN_MAX_OUTPUT_TOKENS || n > MAX_MAX_OUTPUT_TOKENS) {
    throw new Error(`${MAX_OUTPUT_TOKENS_ENV}=${n} is out of range (allowed ${MIN_MAX_OUTPUT_TOKENS}-${MAX_MAX_OUTPUT_TOKENS}).`);
  }
  return n;
}

/** True when MCCA_MAX_OUTPUT_TOKENS is set explicitly (the native computer-use planners only use it then). */
export function maxOutputTokensSet(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!env[MAX_OUTPUT_TOKENS_ENV]?.trim();
}

/** Normalises the stop reason of OpenAI-compatible (finish_reason) and Anthropic (stop_reason) replies. */
export function wasCutOff(data: any): boolean {
  return data?.choices?.[0]?.finish_reason === 'length' || data?.stop_reason === 'max_tokens';
}

/** Message for a reply that ended at the output limit, with or without partial text. */
export function cutOffMessage(limit: number, data: any, hadText: boolean): string {
  const used = data?.usage?.completion_tokens ?? data?.usage?.output_tokens;
  const usedText = typeof used === 'number' ? `${used} ` : '';
  const what = hadText ? 'The model reply was cut off' : 'The model returned no text';
  return `${what}: it used all ${usedText}output tokens (limit ${limit}${hadText ? '' : ', probably on internal reasoning'}). Raise ${MAX_OUTPUT_TOKENS_ENV} (now ${limit}, max ${MAX_MAX_OUTPUT_TOKENS}) or choose a model that answers more briefly.`;
}
