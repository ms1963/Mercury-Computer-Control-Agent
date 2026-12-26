import { PlannerError } from './IActionPlanner.ts';
import { cutOffMessage } from './OutputTokens.ts';

/** One raw model reply as returned by the provider call. */
export interface RawReply {
  text: string;
  cutOff: boolean;
  data: any;
}

/** A reply that arrived complete but could not be used (empty, no JSON, invalid fields). Only these are retried. */
export class MalformedReplyError extends PlannerError {
  constructor(message: string) {
    super(message);
    this.name = 'MalformedReplyError';
  }
}

/** Text appended to the user message of the retry, so the model knows what was wrong. */
export function retryNote(reason: string): string {
  return `Your previous reply could not be used: ${reason.slice(0, 300)}\nReply again with ONE valid JSON object exactly as specified in the instructions, and nothing else.`;
}

/**
 * Calls the model and parses the reply. A complete but unusable reply (empty text, no or broken JSON,
 * invalid action fields) is retried exactly once with a short correction note. Not retried: replies cut off
 * at MCCA_MAX_OUTPUT_TOKENS (the same limit would cut them off again), HTTP/network errors and anything else.
 * If the retry fails too, the error names both attempts.
 */
export async function decideWithOneRetry<T>(
  call: (note?: string) => Promise<RawReply>,
  parse: (text: string) => T,
  maxOutputTokens: number,
  onRetry: (reason: string) => void
): Promise<T> {
  const attempt = async (note?: string): Promise<T> => {
    const reply = await call(note);
    if (!reply.text.trim()) {
      if (reply.cutOff) throw new PlannerError(cutOffMessage(maxOutputTokens, reply.data, false));
      throw new MalformedReplyError('Model returned an empty reply.');
    }
    try {
      return parse(reply.text);
    } catch (err) {
      // A reply that stopped at the output limit is usually unparseable JSON: say why instead of "unterminated JSON".
      if (reply.cutOff) throw new PlannerError(cutOffMessage(maxOutputTokens, reply.data, true));
      if (err instanceof PlannerError) throw new MalformedReplyError(err.message);
      throw err;
    }
  };
  try {
    return await attempt();
  } catch (first) {
    if (!(first instanceof MalformedReplyError)) throw first;
    onRetry(first.message);
    try {
      return await attempt(retryNote(first.message));
    } catch (second) {
      if (!(second instanceof MalformedReplyError)) throw second;
      throw new PlannerError(`${second.message} (also after one automatic retry; the first reply failed with: ${first.message.slice(0, 200)})`);
    }
  }
}
