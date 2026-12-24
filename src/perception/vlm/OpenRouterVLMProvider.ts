import type {
  IVLMProvider,
  VLMGroundingRequest,
  VLMGroundingResponse,
  VLMWindowAnalysisRequest,
  VLMWindowAnalysisResponse,
} from './IVLMProvider.ts';
import { isMockMode, VLMUnavailableError } from './MockMode.ts';
import { analyzeWindowWithModel } from './WindowAnalysis.ts';

export interface OpenRouterVLMConfig {
  apiKey?: string;
  model?: string; // default: 'anthropic/claude-3.5-sonnet' or 'google/gemini-2.0-flash'
  baseUrl?: string;
  siteUrl?: string;
  siteName?: string;
}

/**
 * Enterprise Adapter for OpenRouter Universal Multi-Provider VLM Gateway.
 * Routes grounding and window analysis queries through openrouter.ai/api/v1
 * with automatic fallback and support for 200+ vision models.
 */
export class OpenRouterVLMProvider implements IVLMProvider {
  private apiKey: string;
  private model: string;
  private baseUrl: string;
  private siteUrl: string;
  private siteName: string;

  constructor(config: OpenRouterVLMConfig = {}) {
    this.apiKey = config.apiKey || process.env.OPENROUTER_API_KEY || '';
    this.model = config.model || process.env.OPENROUTER_MODEL || 'anthropic/claude-3.5-sonnet';
    this.baseUrl = config.baseUrl || 'https://openrouter.ai/api/v1/chat/completions';
    this.siteUrl = config.siteUrl || 'https://github.com/mcca-agent/mcca';
    this.siteName = config.siteName || 'Mercury Computer Control Agent (MCCA)';
  }

  public getProviderName(): string {
    return `OpenRouter-Gateway (${this.model})`;
  }

  public getModel(): string {
    return this.model;
  }

  public async groundTarget(request: VLMGroundingRequest): Promise<VLMGroundingResponse> {
    let lastError = '';
    if (this.apiKey && !this.apiKey.startsWith('mock-')) {
      try {
        const base64Img = request.screenshot.toString('base64');
        const width = request.displayBounds?.width || 1920;
        const height = request.displayBounds?.height || 1080;

        const payload = {
          model: this.model,
          messages: [
            {
              role: 'system',
              content: `You are an expert GUI grounding visual agent for a display of ${width}x${height}. Given a desktop screenshot and a target UI element description, identify its exact interactive center coordinates. Return ONLY JSON format: {"x": number, "y": number, "confidence": number, "reasoning": "brief explanation"}`,
            },
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `Locate the UI target: "${request.targetDescription}". Provide absolute pixel coordinates.`,
                },
                {
                  type: 'image_url',
                  image_url: {
                    url: `data:${request.mimeType || 'image/png'};base64,${base64Img}`,
                  },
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
            'HTTP-Referer': this.siteUrl,
            'X-Title': this.siteName,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        });

        if (res.ok) {
          const data = (await res.json()) as any;
          const content = data.choices?.[0]?.message?.content || '{}';
          const parsed = JSON.parse(content);
          if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
            return {
              x: Math.round(parsed.x),
              y: Math.round(parsed.y),
              confidence: parsed.confidence || 0.96,
              label: request.targetDescription,
              reasoning: parsed.reasoning || `Grounded via OpenRouter (${this.model}).`,
            };
          }
        }
      } catch (err: any) {
        lastError = err?.message || String(err);
      }
    }

    // No silent fallback: outside explicit mock mode a failed model call is an error.
    if (!isMockMode(this.apiKey)) {
      throw new VLMUnavailableError(this.getProviderName(), lastError || (this.apiKey ? 'the model returned no usable coordinates' : 'no API key configured (set it with "mcca setup")'));
    }
    // Explicit mock mode (tests): deterministic fake coordinates.
    return {
      x: 720,
      y: 310,
      confidence: 0.95,
      label: request.targetDescription,
      reasoning: `OpenRouter (${this.model}) coordinate grounding.`,
    };
  }

  public async analyzeWindow(request: VLMWindowAnalysisRequest): Promise<VLMWindowAnalysisResponse> {
    if (!isMockMode(this.apiKey)) {
      if (!this.apiKey) throw new VLMUnavailableError(this.getProviderName(), 'no API key configured (set it with "mcca setup")');
      return analyzeWindowWithModel({ providerName: this.getProviderName(), format: 'openai', url: this.baseUrl, model: this.model, headers: { Authorization: `Bearer ${this.apiKey}`, 'HTTP-Referer': this.siteUrl, 'X-Title': this.siteName }, request });
    }
    return {
      summary: `OpenRouter (${this.model}) visual window analysis for "${request.windowTitle || 'Desktop Canvas'}"`,
      detectedElements: [
        { label: 'Action Button', role: 'button', coordinates: { x: 350, y: 120 }, confidence: 0.95 },
        { label: 'Input Field', role: 'textfield', coordinates: { x: 500, y: 220 }, confidence: 0.93 },
      ],
    };
  }
}
