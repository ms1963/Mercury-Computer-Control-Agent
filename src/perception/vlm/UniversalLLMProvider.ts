import { canonicalProvider, modelEndpoint, type ModelWireFormat, providerKeyFromEnv, type ProviderPreset, providerPreset } from '../../config/ProviderPresets.ts';
import type { IVLMProvider, VLMGroundingRequest, VLMGroundingResponse, VLMWindowAnalysisRequest, VLMWindowAnalysisResponse } from './IVLMProvider.ts';
import { VLMUnavailableError } from './VLMErrors.ts';
import { analyzeWindowWithModel, groundTargetWithModel, type VisionEndpoint } from './VisionRequest.ts';

export type SupportedLLMProvider =
  | 'openrouter' | 'abacus' | 'openai' | 'anthropic' | 'meta' | 'google' | 'grok' | 'lmstudio' | 'ollama' | 'mlx' | 'vllm' | 'custom';

export interface UniversalLLMConfig {
  provider?: SupportedLLMProvider | string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
}

/**
 * Element grounding and window analysis through any vision model (OpenAI-compatible, Anthropic
 * Messages or native Ollama API). MCCA_LLM_BASE_URL / MCCA_LLM_MODEL apply only when this is the
 * provider selected with MCCA_LLM_PROVIDER, so settings and keys never reach another vendor.
 */
export class UniversalLLMProvider implements IVLMProvider {
  private readonly preset: ProviderPreset;
  private readonly format: ModelWireFormat;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly key: string | undefined;
  private readonly config: UniversalLLMConfig;

  constructor(config: UniversalLLMConfig = {}, format?: ModelWireFormat) {
    const env = process.env;
    const selected = env.MCCA_LLM_PROVIDER || env.MCCA_VLM_PROVIDER;
    const provider = canonicalProvider(config.provider || selected || 'openai');
    const isSelected = !!selected && canonicalProvider(selected) === provider;
    this.config = config;
    this.preset = providerPreset(provider);
    this.format = format ?? this.preset.format;
    const url = config.baseUrl || (isSelected ? env.MCCA_LLM_BASE_URL : undefined);
    this.baseUrl = modelEndpoint(url, this.format, this.preset.url);
    this.model = config.model || (isSelected && env.MCCA_LLM_MODEL) || this.preset.model;
    this.key = config.apiKey ?? providerKeyFromEnv(provider);
  }

  public getProviderName(): string {
    return `${this.preset.name} (${this.model})`;
  }

  public getModel(): string {
    return this.model;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public async groundTarget(request: VLMGroundingRequest): Promise<VLMGroundingResponse> {
    return groundTargetWithModel(this.endpoint(), request);
  }

  public async analyzeWindow(request: VLMWindowAnalysisRequest): Promise<VLMWindowAnalysisResponse> {
    return analyzeWindowWithModel(this.endpoint(), request);
  }

  private endpoint(): VisionEndpoint {
    const { key, format } = this;
    if (!key && this.preset.keyRequired) {
      throw new VLMUnavailableError(this.getProviderName(), `no API key configured (run "mcca setup" or set ${this.preset.keyEnv[0]})`);
    }
    const auth: Record<string, string> = format === 'anthropic' ? { 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01' } : key ? { Authorization: `Bearer ${key}` } : {};
    return {
      providerName: this.getProviderName(),
      format,
      url: this.baseUrl,
      model: this.model,
      headers: { ...auth, ...this.preset.extraHeaders, ...this.config.extraHeaders },
      temperature: this.config.temperature,
      maxTokens: this.config.maxTokens,
      timeoutMs: this.config.timeoutMs,
    };
  }
}
