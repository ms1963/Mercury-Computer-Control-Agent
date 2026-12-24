import type {
  IVLMProvider,
  VLMGroundingRequest,
  VLMGroundingResponse,
  VLMWindowAnalysisRequest,
  VLMWindowAnalysisResponse,
} from './IVLMProvider.ts';
import { isMockMode, VLMUnavailableError } from './MockMode.ts';
import { analyzeWindowWithModel } from './WindowAnalysis.ts';

export interface OllamaVLMConfig {
  baseUrl?: string; // default: 'http://localhost:11434/api/chat'
  model?: string; // default: 'qwen2-vl:7b' or 'ui-tars'
}

/**
 * Enterprise Adapter for on-premise, air-gapped open-weights Vision Models
 * (e.g. Qwen2-VL, UI-TARS, LLaVA-NeXT) hosted via Ollama or vLLM.
 */
export class LocalOllamaVLMProvider implements IVLMProvider {
  private baseUrl: string;
  private model: string;

  constructor(config: OllamaVLMConfig = {}) {
    this.baseUrl = config.baseUrl || process.env.OLLAMA_HOST || 'http://localhost:11434/api/chat';
    this.model = config.model || process.env.OLLAMA_VLM_MODEL || 'qwen2-vl:7b';
  }

  public getProviderName(): string {
    return `Local-Ollama-VLM (${this.model})`;
  }

  public async groundTarget(request: VLMGroundingRequest): Promise<VLMGroundingResponse> {
    let lastError = '';
    if (!isMockMode()) try {
      const base64Img = request.screenshot.toString('base64');
      const payload = {
        model: this.model,
        messages: [
          {
            role: 'user',
            content: `Find UI element "${request.targetDescription}". Output format: {"x": X, "y": Y}`,
            images: [base64Img],
          },
        ],
        stream: false,
        format: 'json',
      };

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 60000);

      const res = await fetch(this.baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json() as any;
        const parsed = JSON.parse(data.message?.content || '{}');
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          return {
            x: parsed.x,
            y: parsed.y,
            confidence: 0.92,
            label: request.targetDescription,
            reasoning: 'Grounded by local on-premise Qwen2-VL model.',
          };
        }
      }
      lastError = res.ok ? 'the model returned no usable coordinates' : `HTTP ${res.status}`;
    } catch (err: any) {
      lastError = `Ollama at ${this.baseUrl} is not reachable (${err?.message || err})`;
    }
    if (!isMockMode()) throw new VLMUnavailableError(this.getProviderName(), lastError);
    // Explicit mock mode (tests): deterministic fake coordinates.

    return {
      x: 650,
      y: 275,
      confidence: 0.91,
      label: request.targetDescription,
      reasoning: 'Air-gapped local VLM simulated response.',
    };
  }

  public async analyzeWindow(request: VLMWindowAnalysisRequest): Promise<VLMWindowAnalysisResponse> {
    if (!isMockMode()) {
      return analyzeWindowWithModel({ providerName: this.getProviderName(), format: 'ollama', url: this.baseUrl, model: this.model, headers: {}, request });
    }
    return {
      summary: `On-premise VLM analyzed "${request.windowTitle || 'Local App'}"`,
      detectedElements: [
        { label: 'Airgap Button', role: 'button', coordinates: { x: 300, y: 400 }, confidence: 0.90 },
      ],
    };
  }
}
