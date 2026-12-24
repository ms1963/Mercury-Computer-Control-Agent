import type {
  IVLMProvider,
  VLMGroundingRequest,
  VLMGroundingResponse,
  VLMWindowAnalysisRequest,
  VLMWindowAnalysisResponse,
} from './IVLMProvider.ts';
import { isMockMode, VLMUnavailableError } from './MockMode.ts';

export type SupportedLLMProvider =
  | 'openrouter'
  | 'abacus'
  | 'openai'
  | 'anthropic'
  | 'meta'
  | 'google'
  | 'grok'
  | 'lmstudio'
  | 'ollama'
  | 'mlx'
  | 'vllm'
  | 'custom';

export interface UniversalLLMConfig {
  provider?: SupportedLLMProvider | string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  extraHeaders?: Record<string, string>;
}

interface ProviderPreset {
  name: string;
  defaultBaseUrl: string;
  defaultModel: string;
  authHeader: (key: string) => Record<string, string>;
}

export class UniversalLLMProvider implements IVLMProvider {
  private providerType: SupportedLLMProvider | string;
  private apiKey: string;
  private baseUrl: string;
  private model: string;
  private extraHeaders: Record<string, string>;

  private static presets: Record<string, ProviderPreset> = {
    openrouter: {
      name: 'OpenRouter Universal Gateway',
      defaultBaseUrl: 'https://openrouter.ai/api/v1/chat/completions',
      defaultModel: 'anthropic/claude-3.5-sonnet',
      authHeader: (key) => ({
        Authorization: `Bearer ${key}`,
        'HTTP-Referer': 'https://github.com/ms1963/Mercury-Computer-Control-Agent',
        'X-Title': 'MCCA'
      }),
    },
    abacus: {
      name: 'Abacus.AI ChatLLM Enterprise',
      defaultBaseUrl: 'https://chatllm.abacus.ai/api/v1/chat/completions',
      defaultModel: 'gpt-4o',
      authHeader: (key) => ({ Authorization: `Bearer ${key}` }),
    },
    openai: {
      name: 'OpenAI Multimodal API',
      defaultBaseUrl: 'https://api.openai.com/v1/chat/completions',
      defaultModel: 'gpt-4o',
      authHeader: (key) => ({ Authorization: `Bearer ${key}` }),
    },
    anthropic: {
      name: 'Anthropic Claude Vision API',
      defaultBaseUrl: 'https://api.anthropic.com/v1/messages',
      defaultModel: 'claude-3-5-sonnet-20241022',
      authHeader: (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }),
    },
    meta: {
      name: 'Meta Llama 3.2 Vision Gateway',
      defaultBaseUrl: 'http://localhost:11434/v1/chat/completions',
      defaultModel: 'llama3.2-vision:11b',
      authHeader: (key): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {}),
    },
    google: {
      name: 'Google Gemini Pro/Flash API',
      defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      defaultModel: 'gemini-2.0-flash',
      authHeader: (key) => ({ Authorization: `Bearer ${key}` }),
    },
    grok: {
      name: 'xAI Grok Vision API',
      defaultBaseUrl: 'https://api.x.ai/v1/chat/completions',
      defaultModel: 'grok-2-vision-1212',
      authHeader: (key) => ({ Authorization: `Bearer ${key}` }),
    },
    lmstudio: {
      name: 'LMStudio Local Server',
      defaultBaseUrl: 'http://localhost:1234/v1/chat/completions',
      defaultModel: 'local-model',
      authHeader: () => ({}),
    },
    ollama: {
      name: 'Ollama Sovereign Local Vision',
      defaultBaseUrl: 'http://localhost:11434/v1/chat/completions',
      defaultModel: 'llama3.2-vision',
      authHeader: () => ({}),
    },
    mlx: {
      name: 'Apple Silicon MLX-VLM Server',
      defaultBaseUrl: 'http://localhost:8080/v1/chat/completions',
      defaultModel: 'mlx-community/Qwen2-VL-7B-Instruct-4bit',
      authHeader: () => ({}),
    },
    vllm: {
      name: 'vLLM High-Throughput Cluster',
      defaultBaseUrl: 'http://localhost:8000/v1/chat/completions',
      defaultModel: 'Qwen/Qwen2-VL-7B-Instruct',
      authHeader: (key): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {}),
    },
    custom: {
      name: 'Custom OpenAI-Compatible Endpoint',
      defaultBaseUrl: 'http://localhost:8000/v1/chat/completions',
      defaultModel: 'default-model',
      authHeader: (key): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {}),
    }
  };

  constructor(config: UniversalLLMConfig = {}) {
    const rawProvider = (config.provider || process.env.MCCA_LLM_PROVIDER || process.env.MCCA_VLM_PROVIDER || 'openai').toLowerCase();
    this.providerType = rawProvider;

    const preset = UniversalLLMProvider.presets[rawProvider] || UniversalLLMProvider.presets.custom;

    this.apiKey = config.apiKey || process.env.MCCA_LLM_API_KEY || process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY || process.env.ANTHROPIC_API_KEY || '';
    this.baseUrl = config.baseUrl || process.env.MCCA_LLM_BASE_URL || preset.defaultBaseUrl;
    this.model = config.model || process.env.MCCA_LLM_MODEL || preset.defaultModel;
    this.extraHeaders = config.extraHeaders || {};
  }

  public getProviderName(): string {
    const preset = UniversalLLMProvider.presets[this.providerType] || UniversalLLMProvider.presets.custom;
    return `${preset.name} [${this.model}]`;
  }

  public getModel(): string {
    return this.model;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public async groundTarget(request: VLMGroundingRequest): Promise<VLMGroundingResponse> {
    let lastError = '';
    const isLocal = ['ollama', 'lmstudio', 'mlx', 'vllm', 'custom', 'meta'].includes(String(this.providerType));
    if (!isMockMode(this.apiKey) && (this.apiKey || isLocal)) {
      try {
        const base64Img = request.screenshot.toString('base64');
        const width = request.displayBounds?.width || 1920;
        const height = request.displayBounds?.height || 1080;

        const preset = UniversalLLMProvider.presets[this.providerType] || UniversalLLMProvider.presets.custom;
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...preset.authHeader(this.apiKey),
          ...this.extraHeaders,
        };

        const payload = {
          model: this.model,
          messages: [
            {
              role: 'system',
              content: `You are an expert GUI grounding visual agent for a display resolution of ${width}x${height}. Analyze the provided screenshot and locate the interactive center coordinates of the specified target. Respond STRICTLY in JSON format: {"x": number, "y": number, "confidence": number, "reasoning": "short explanation"}`,
            },
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `Locate interactive target: "${request.targetDescription}". Provide absolute pixel coordinates.`,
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
          headers,
          body: JSON.stringify(payload),
        });

        if (!res.ok) lastError = `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`;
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
              reasoning: parsed.reasoning || `Grounded via ${this.getProviderName()}.`,
            };
          }
        }
      } catch (err: any) {
        lastError = err?.message || String(err);
      }
    }

    // No silent fallback: outside explicit mock mode a failed model call is an error.
    if (!isMockMode(this.apiKey)) {
      throw new VLMUnavailableError(this.getProviderName(), lastError || (this.apiKey ? 'the model returned no usable coordinates' : (isLocal ? 'local model server did not answer' : 'no API key configured (set it with "mcca setup")')));
    }
    // Explicit mock mode (tests): deterministic fake coordinates.
    return {
      x: 640,
      y: 360,
      confidence: 0.95,
      label: request.targetDescription,
      reasoning: `Universal Provider (${this.providerType} / ${this.model}) coordinate grounding.`,
    };
  }

  public async analyzeWindow(request: VLMWindowAnalysisRequest): Promise<VLMWindowAnalysisResponse> {
    const isLocal = ['ollama', 'lmstudio', 'mlx', 'vllm', 'custom', 'meta'].includes(String(this.providerType));
    if (!isMockMode(this.apiKey)) {
      if (!this.apiKey && !isLocal) {
        throw new VLMUnavailableError(this.getProviderName(), 'no API key configured (set it with "mcca setup")');
      }
      const preset = UniversalLLMProvider.presets[this.providerType] || UniversalLLMProvider.presets.custom;
      const res = await fetch(this.baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...preset.authHeader(this.apiKey), ...this.extraHeaders },
        body: JSON.stringify({
          model: this.model,
          messages: [
            {
              role: 'system',
              content:
                'You analyse GUI screenshots. List the visible interactive elements. Respond STRICTLY as JSON: {"summary": string, "elements": [{"label": string, "role": string, "x": number, "y": number, "confidence": number}]} with x/y = element centre in screenshot pixels.',
            },
            {
              role: 'user',
              content: [
                { type: 'text', text: `Window title: "${request.windowTitle || 'unknown'}". Describe the window and list its elements.` },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${request.screenshot.toString('base64')}` } },
              ],
            },
          ],
          response_format: { type: 'json_object' },
        }),
      });
      if (!res.ok) {
        throw new VLMUnavailableError(this.getProviderName(), `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      }
      const data = (await res.json()) as any;
      const content = String(data.choices?.[0]?.message?.content || '');
      const jsonText = content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1);
      let parsed: any;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        throw new VLMUnavailableError(this.getProviderName(), 'the model did not return valid JSON for window analysis');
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
    // Explicit mock mode (MCCA_MOCK_VLM=1 or a mock- key; tests only): canned elements.
    return {
      summary: `${this.getProviderName()} window analysis for "${request.windowTitle || 'Desktop Canvas'}"`,
      detectedElements: [
        { label: 'Primary Navigation', role: 'navigation', coordinates: { x: 200, y: 80 }, confidence: 0.96 },
        { label: 'Action Confirmation Button', role: 'button', coordinates: { x: 450, y: 320 }, confidence: 0.94 },
        { label: 'Document Content Area', role: 'canvas', coordinates: { x: 600, y: 400 }, confidence: 0.92 },
      ],
    };
  }
}
