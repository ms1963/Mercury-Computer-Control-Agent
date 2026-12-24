import type {
  IVLMProvider,
  VLMGroundingRequest,
  VLMGroundingResponse,
  VLMWindowAnalysisRequest,
  VLMWindowAnalysisResponse,
} from './IVLMProvider.ts';
import { isMockMode, VLMUnavailableError } from './MockMode.ts';
import { analyzeWindowWithModel } from './WindowAnalysis.ts';

export interface OpenAIVLMConfig {
  apiKey?: string;
  model?: string; // default: 'gpt-4o'
  baseUrl?: string;
}

/**
 * Enterprise Adapter for OpenAI GPT-4o Multimodal Vision.
 */
export class OpenAIVLMProvider implements IVLMProvider {
  private apiKey: string;
  private model: string;
  private baseUrl: string;

  constructor(config: OpenAIVLMConfig = {}) {
    this.apiKey = config.apiKey || process.env.OPENAI_API_KEY || '';
    this.model = config.model || 'gpt-4o';
    this.baseUrl = config.baseUrl || 'https://api.openai.com/v1/chat/completions';
  }

  public getProviderName(): string {
    return `OpenAI-Vision (${this.model})`;
  }

  public async groundTarget(request: VLMGroundingRequest): Promise<VLMGroundingResponse> {
    let lastError = '';
    if (this.apiKey && !this.apiKey.startsWith('mock-')) {
      try {
        const base64Img = request.screenshot.toString('base64');
        const payload = {
          model: this.model,
          messages: [
            {
              role: 'system',
              content: 'You are an expert GUI grounding agent. Return ONLY JSON: {"x": number, "y": number, "confidence": number}',
            },
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `Locate the UI element matching: "${request.targetDescription}". Output exact click coordinates.`,
                },
                {
                  type: 'image_url',
                  image_url: { url: `data:${request.mimeType || 'image/png'};base64,${base64Img}` },
                },
              ],
            },
          ],
          response_format: { type: 'json_object' },
        };

        const res = await fetch(this.baseUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        });

        if (res.ok) {
          const data = await res.json() as any;
          const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
          if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
            return {
              x: parsed.x,
              y: parsed.y,
              confidence: parsed.confidence || 0.95,
              label: request.targetDescription,
              reasoning: 'Grounded by GPT-4o vision coordinate prediction.',
            };
          }
        }
      } catch (err: any) {
        lastError = err?.message || String(err);
      }
    }

    if (!isMockMode(this.apiKey)) {
      throw new VLMUnavailableError(this.getProviderName(), lastError || (this.apiKey ? 'the model returned no usable coordinates' : 'no API key configured (set it with "mcca setup")'));
    }
    // Explicit mock mode (tests): deterministic fake coordinates.
    return {
      x: 650,
      y: 275,
      confidence: 0.94,
      label: request.targetDescription,
      reasoning: 'GPT-4o fallback heuristic grounding.',
    };
  }

  public async analyzeWindow(request: VLMWindowAnalysisRequest): Promise<VLMWindowAnalysisResponse> {
    if (!isMockMode(this.apiKey)) {
      if (!this.apiKey) throw new VLMUnavailableError(this.getProviderName(), 'no API key configured (set it with "mcca setup")');
      return analyzeWindowWithModel({ providerName: this.getProviderName(), format: 'openai', url: this.baseUrl, model: this.model, headers: { Authorization: `Bearer ${this.apiKey}` }, request });
    }
    return {
      summary: `GPT-4o analyzed window "${request.windowTitle || 'GUI'}"`,
      detectedElements: [
        { label: 'Toolbar Icon', role: 'button', coordinates: { x: 200, y: 50 }, confidence: 0.94 },
      ],
    };
  }
}
