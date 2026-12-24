import { PlannerError } from './IActionPlanner.ts';

export interface HttpOptions {
  timeoutMs?: number;
  /** Injected for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

/** POSTs JSON and returns the parsed response; HTTP errors become PlannerErrors with the server's message. */
export async function postJson(url: string, headers: Record<string, string>, body: unknown, opts: HttpOptions = {}): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 120000);
  const doFetch = opts.fetchImpl ?? fetch;
  let res: Response;
  let text: string;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    // Read the body inside the timeout: a server can send headers and then stall.
    text = await res.text();
  } catch (err: any) {
    throw new PlannerError(err?.name === 'AbortError' ? `Request to ${url} timed out` : `Request to ${url} failed: ${err?.message || err}`, err);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let detail = text.slice(0, 500);
    try {
      const j = JSON.parse(text);
      detail = j.error?.message || j.message || detail;
    } catch {
      /* keep raw text */
    }
    throw new PlannerError(`HTTP ${res.status} from ${new URL(url).host}: ${detail}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new PlannerError(`Invalid JSON response from ${new URL(url).host}`);
  }
}

/** Extracts the first balanced JSON object from model text (handles ```json fences and prose around it). */
export function extractJsonObject(text: string): any {
  const start = text.indexOf('{');
  if (start < 0) throw new PlannerError(`Model reply contained no JSON object: ${text.slice(0, 200)}`);
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch (err: any) {
        throw new PlannerError(`Model reply contained malformed JSON: ${err.message}`);
      }
    }
  }
  throw new PlannerError('Model reply contained an unterminated JSON object.');
}
