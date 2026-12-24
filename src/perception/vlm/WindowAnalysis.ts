import type { VLMWindowAnalysisRequest, VLMWindowAnalysisResponse } from './IVLMProvider.ts';
import { VLMUnavailableError } from './MockMode.ts';

/** Wire format of the vision endpoint. */
export type VisionWireFormat = 'openai' | 'anthropic' | 'ollama';

const SYSTEM_PROMPT =
  'You analyse GUI screenshots. List the visible interactive elements. Respond STRICTLY as JSON: {"summary": string, "elements": [{"label": string, "role": string, "x": number, "y": number, "confidence": number}]} with x/y = element centre in screenshot pixels.';

/**
 * Real window analysis: sends the screenshot to a vision model and parses the JSON element list.
 * Throws VLMUnavailableError on HTTP errors or unparsable output (never returns invented elements).
 */
export async function analyzeWindowWithModel(opts: {
  providerName: string;
  format: VisionWireFormat;
  url: string;
  model: string;
  headers: Record<string, string>;
  request: VLMWindowAnalysisRequest;
  fetchImpl?: typeof fetch;
}): Promise<VLMWindowAnalysisResponse> {
  const { request, format } = opts;
  const b64 = request.screenshot.toString('base64');
  const userText = `Window title: "${request.windowTitle || 'unknown'}". Describe the window and list its elements.`;
  let body: unknown;
  if (format === 'anthropic') {
    body = {
      model: opts.model,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: b64 } },
        { type: 'text', text: userText },
      ] }],
    };
  } else if (format === 'ollama') {
    body = {
      model: opts.model,
      stream: false,
      format: 'json',
      messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userText, images: [b64] }],
    };
  } else {
    body = {
      model: opts.model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: [{ type: 'text', text: userText }, { type: 'image_url', image_url: { url: `data:image/png;base64,${b64}` } }] },
      ],
      response_format: { type: 'json_object' },
    };
  }
  let res: Response;
  try {
    res = await (opts.fetchImpl || fetch)(opts.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...opts.headers }, body: JSON.stringify(body) });
  } catch (e) {
    throw new VLMUnavailableError(opts.providerName, (e as Error).message);
  }
  if (!res.ok) throw new VLMUnavailableError(opts.providerName, `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as any;
  const content = String(
    format === 'anthropic' ? (data.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('')
      : format === 'ollama' ? data.message?.content ?? ''
      : data.choices?.[0]?.message?.content ?? ''
  );
  return parseWindowAnalysis(opts.providerName, content);
}

export function parseWindowAnalysis(providerName: string, content: string): VLMWindowAnalysisResponse {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  let parsed: any;
  try {
    parsed = JSON.parse(content.slice(start, end + 1));
  } catch {
    throw new VLMUnavailableError(providerName, 'the model did not return valid JSON for window analysis');
  }
  return {
    summary: String(parsed.summary ?? ''),
    detectedElements: (Array.isArray(parsed.elements) ? parsed.elements : [])
      .filter((e: any) => typeof e?.x === 'number' && typeof e?.y === 'number')
      .map((e: any) => ({
        label: String(e.label ?? ''),
        role: String(e.role ?? 'unknown'),
        coordinates: { x: Math.round(e.x), y: Math.round(e.y) },
        confidence: typeof e.confidence === 'number' ? e.confidence : 0.5,
      })),
  };
}
