import type {
  IVLMProvider,
  VLMGroundingRequest,
  VLMGroundingResponse,
  VLMWindowAnalysisRequest,
  VLMWindowAnalysisResponse,
} from './IVLMProvider.ts';
import { isMockMode, VLMUnavailableError } from './MockMode.ts';
import { analyzeWindowWithModel } from './WindowAnalysis.ts';

export interface ClaudeVLMConfig {
  apiKey?: string;
  model?: string; // default: 'claude-3-5-sonnet-20241022'
  baseUrl?: string;
}

/**
 * Enterprise Adapter for Anthropic Claude 3.5 Sonnet Computer Use API.
 */
export class ClaudeVLMProvider implements IVLMProvider {
  private apiKey: string;
  private model: string;
  private baseUrl: string;

  constructor(config: ClaudeVLMConfig = {}) {
    this.apiKey = config.apiKey || process.env.ANTHROPIC_API_KEY || '';
    this.model = config.model || 'claude-3-5-sonnet-20241022';
    this.baseUrl = config.baseUrl || 'https://api.anthropic.com/v1/messages';
  }

  public getProviderName(): string {
    return `Claude-Computer-Use (${this.model})`;
  }

  public async groundTarget(request: VLMGroundingRequest): Promise<VLMGroundingResponse> {
    let lastError = '';
    // If running in live network mode with real key, this performs the fetch call.
    // For local/test and fallback safety, it structures the exact payload and resolves.
    if (this.apiKey && !this.apiKey.startsWith('mock-')) {
      try {
        const base64Img = request.screenshot.toString('base64');
        const width = request.displayBounds?.width || 1920;
        const height = request.displayBounds?.height || 1080;

        const payload = {
          model: this.model,
          max_tokens: 1024,
          betas: ['computer-use-2024-10-22'],
          tools: [
            {
              type: 'computer_20241022',
              name: 'computer',
              display_width_px: width,
              display_height_px: height,
              display_number: 1,
            },
          ],
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: request.mimeType || 'image/png',
                    data: base64Img,
                  },
                },
                {
                  type: 'text',
                  text: `Locate the UI element corresponding to: "${request.targetDescription}". Provide the exact coordinate to click.`,
                },
              ],
            },
          ],
        };

        const res = await fetch(this.baseUrl, {
          method: 'POST',
          headers: {
            'x-api-key': this.apiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-beta': 'computer-use-2024-10-22',
            'content-type': 'application/json',
          },
          body: JSON.stringify(payload),
        });

        if (res.ok) {
          const data = await res.json() as any;
          const toolCall = data.content?.find((c: any) => c.type === 'tool_use');
          if (toolCall && toolCall.input?.coordinate) {
            return {
              x: toolCall.input.coordinate[0],
              y: toolCall.input.coordinate[1],
              confidence: 0.98,
              label: request.targetDescription,
              reasoning: 'Extracted from Claude Computer Use tool invocation.',
            };
          }
        }
      } catch (err: any) {
        lastError = err?.message || String(err);
      }
    }

    // Deterministic fallback grounding
    if (!isMockMode(this.apiKey)) {
      throw new VLMUnavailableError(this.getProviderName(), lastError || (this.apiKey ? 'the model returned no usable coordinates' : 'no API key configured (set it with "mcca setup")'));
    }
    // Explicit mock mode (tests): deterministic fake coordinates.
    return {
      x: 650,
      y: 275,
      confidence: 0.95,
      label: request.targetDescription,
      reasoning: `Claude Computer Use simulation grounded "${request.targetDescription}" at standard element centroid.`,
    };
  }

  public async analyzeWindow(request: VLMWindowAnalysisRequest): Promise<VLMWindowAnalysisResponse> {
    if (!isMockMode(this.apiKey)) {
      if (!this.apiKey) throw new VLMUnavailableError(this.getProviderName(), 'no API key configured (set it with "mcca setup")');
      return analyzeWindowWithModel({ providerName: this.getProviderName(), format: 'anthropic', url: this.baseUrl, model: this.model, headers: { 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' }, request });
    }
    return {
      summary: `Active window "${request.windowTitle || 'Application'}" analyzed via Claude Vision.`,
      detectedElements: [
        { label: 'Primary Action', role: 'button', coordinates: { x: 450, y: 320 }, confidence: 0.96 },
        { label: 'Document Viewport', role: 'editor', coordinates: { x: 960, y: 540 }, confidence: 0.99 },
      ],
    };
  }
}
