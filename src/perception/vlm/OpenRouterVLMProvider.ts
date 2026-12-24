import { UniversalLLMProvider, type UniversalLLMConfig } from './UniversalLLMProvider.ts';

export interface OpenRouterVLMConfig extends Omit<UniversalLLMConfig, 'provider'> {
  siteUrl?: string;
  siteName?: string;
}

/** OpenRouter gateway: any vision model behind one key. */
export class OpenRouterVLMProvider extends UniversalLLMProvider {
  constructor(config: OpenRouterVLMConfig = {}) {
    const { siteUrl, siteName, ...rest } = config;
    const site: Record<string, string> = {};
    if (siteUrl) site['HTTP-Referer'] = siteUrl;
    if (siteName) site['X-Title'] = siteName;
    super({ ...rest, provider: 'openrouter', extraHeaders: { ...site, ...rest.extraHeaders } });
  }
}
