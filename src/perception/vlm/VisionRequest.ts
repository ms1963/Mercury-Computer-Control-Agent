import type { ModelWireFormat } from '../../config/ProviderPresets.ts';
import { extractJsonObject, postJson } from '../../planner/ModelHttp.ts';
import type { VLMGroundingRequest, VLMGroundingResponse, VLMWindowAnalysisRequest, VLMWindowAnalysisResponse } from './IVLMProvider.ts';
import { VLMUnavailableError } from './VLMErrors.ts';

export interface VisionEndpoint {
  providerName: string;
  format: ModelWireFormat;
  url: string;
  model: string;
  headers: Record<string, string>;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

const GROUNDING_PROMPT =
  'You locate UI elements in screenshots. Respond STRICTLY as JSON: {"found": boolean, "x": number, "y": number, "confidence": number, "reasoning": string} with x/y = centre of the element in screenshot pixels. Use {"found": false} if the element is not visible. Never guess.';
const ANALYSIS_PROMPT =
  'You analyse GUI screenshots. List the visible interactive elements. Respond STRICTLY as JSON: {"summary": string, "elements": [{"label": string, "role": string, "x": number, "y": number, "confidence": number}]} with x/y = element centre in screenshot pixels.';

/** Detects the image type from its magic bytes, so JPEG/WebP captures are not sent as PNG. */
export function imageMimeType(image: Buffer): string {
  if (image[0] === 0xff && image[1] === 0xd8) return 'image/jpeg';
  if (image.toString('latin1', 0, 4) === 'RIFF' && image.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return 'image/png';
}

function requestBody(ep: VisionEndpoint, system: string, text: string, image: Buffer, mimeType: string): unknown {
  const data = image.toString('base64');
  const max_tokens = ep.maxTokens ?? 4096;
  const temperature = ep.temperature ?? 0;
  if (ep.format === 'anthropic') {
    const content = [{ type: 'image', source: { type: 'base64', media_type: mimeType, data } }, { type: 'text', text }];
    return { model: ep.model, max_tokens, system, messages: [{ role: 'user', content }] };
  }
  if (ep.format === 'ollama') {
    return { model: ep.model, stream: false, format: 'json', options: { temperature }, messages: [{ role: 'system', content: system }, { role: 'user', content: text, images: [data] }] };
  }
  const content = [{ type: 'text', text }, { type: 'image_url', image_url: { url: `data:${mimeType};base64,${data}` } }];
  return { model: ep.model, max_tokens, temperature, messages: [{ role: 'system', content: system }, { role: 'user', content }] };
}

function replyText(format: ModelWireFormat, data: any): string {
  if (format === 'anthropic') return (data.content || []).map((c: any) => (c.type === 'text' ? c.text : '')).join('');
  if (format === 'ollama') return data.message?.content ?? '';
  const content = data.choices?.[0]?.message?.content;
  return Array.isArray(content) ? content.map((c: any) => c.text || '').join('') : (content ?? '');
}

/** Sends one screenshot plus a question to the model and returns the JSON object in its reply. */
async function askModel(ep: VisionEndpoint, system: string, text: string, image: Buffer, mimeType?: string): Promise<any> {
  try {
    const data = await postJson(ep.url, ep.headers, requestBody(ep, system, text, image, mimeType ?? imageMimeType(image)), { timeoutMs: ep.timeoutMs });
    return extractJsonObject(replyText(ep.format, data));
  } catch (err) {
    throw new VLMUnavailableError(ep.providerName, (err as Error).message);
  }
}

const confidence = (v: unknown): number | undefined => (typeof v === 'number' && v >= 0 && v <= 1 ? v : undefined);

/** Asks the model for the centre of one element. Rejects missing, non-numeric or off-screen coordinates. */
export async function groundTargetWithModel(ep: VisionEndpoint, req: VLMGroundingRequest): Promise<VLMGroundingResponse> {
  const size = req.displayBounds ? ` The screenshot is ${req.displayBounds.width}x${req.displayBounds.height} pixels.` : '';
  const j = await askModel(ep, GROUNDING_PROMPT, `Find this element: "${req.targetDescription}".${size}`, req.screenshot, req.mimeType);
  if (j.found === false) throw new VLMUnavailableError(ep.providerName, `"${req.targetDescription}" is not visible in the screenshot`);
  if (!Number.isFinite(j.x) || !Number.isFinite(j.y)) throw new VLMUnavailableError(ep.providerName, 'the model returned no usable coordinates');
  const x = Math.round(j.x);
  const y = Math.round(j.y);
  const b = req.displayBounds;
  if (x < 0 || y < 0 || (b && (x >= b.width || y >= b.height))) {
    throw new VLMUnavailableError(ep.providerName, `the model returned coordinates outside the screen (${x}, ${y})`);
  }
  return { x, y, confidence: confidence(j.confidence), label: req.targetDescription, reasoning: j.reasoning ? String(j.reasoning) : undefined };
}

/** Asks the model for a window summary and its elements. Entries without coordinates are dropped. */
export async function analyzeWindowWithModel(ep: VisionEndpoint, req: VLMWindowAnalysisRequest): Promise<VLMWindowAnalysisResponse> {
  const j = await askModel(ep, ANALYSIS_PROMPT, `Window title: "${req.windowTitle || 'unknown'}". Describe the window and list its elements.`, req.screenshot, req.mimeType);
  const elements: any[] = Array.isArray(j.elements) ? j.elements : [];
  return {
    summary: String(j.summary ?? ''),
    detectedElements: elements
      .filter((e) => Number.isFinite(e?.x) && Number.isFinite(e?.y))
      .map((e) => ({
        label: String(e.label ?? ''),
        role: String(e.role ?? 'unknown'),
        coordinates: { x: Math.round(e.x), y: Math.round(e.y) },
        confidence: confidence(e.confidence),
      })),
  };
}
