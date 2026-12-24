export interface SearchDocResult {
  title: string;
  snippet: string;
  url: string;
}

export interface ISearchProvider {
  search(query: string): Promise<SearchDocResult[]>;
}

/** Fixed result list. For tests only; never used as a default. */
export class StaticSearchProvider implements ISearchProvider {
  private results: SearchDocResult[];
  constructor(results: SearchDocResult[] = []) {
    this.results = results;
  }
  public async search(_query: string): Promise<SearchDocResult[]> {
    return [...this.results];
  }
}

/** SearXNG instance with the JSON API enabled (MCCA_SEARXNG_URL). */
export class SearxngSearchProvider implements ISearchProvider {
  private baseUrl: string;
  private fetchImpl: typeof fetch;
  constructor(baseUrl: string, fetchImpl: typeof fetch = fetch) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
  }
  public async search(query: string): Promise<SearchDocResult[]> {
    const res = await this.fetchImpl(`${this.baseUrl}/search?format=json&q=${encodeURIComponent(query)}`);
    if (!res.ok) throw new Error(`SearXNG search failed: HTTP ${res.status}`);
    const json: any = await res.json();
    return (json.results || []).slice(0, 10).map((r: any) => ({ title: String(r.title || ''), snippet: String(r.content || ''), url: String(r.url || '') }));
  }
}

/** Brave Search API (BRAVE_API_KEY). */
export class BraveSearchProvider implements ISearchProvider {
  private apiKey: string;
  private fetchImpl: typeof fetch;
  constructor(apiKey: string, fetchImpl: typeof fetch = fetch) {
    this.apiKey = apiKey;
    this.fetchImpl = fetchImpl;
  }
  public async search(query: string): Promise<SearchDocResult[]> {
    const res = await this.fetchImpl(`https://api.search.brave.com/res/v1/web/search?count=10&q=${encodeURIComponent(query)}`, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': this.apiKey },
    });
    if (!res.ok) throw new Error(`Brave search failed: HTTP ${res.status}`);
    const json: any = await res.json();
    return (json.web?.results || []).map((r: any) => ({ title: String(r.title || ''), snippet: stripTags(String(r.description || '')), url: String(r.url || '') }));
  }
}

/** DuckDuckGo HTML endpoint (no key). Parses result links/snippets from the HTML page. */
export class DuckDuckGoSearchProvider implements ISearchProvider {
  private fetchImpl: typeof fetch;
  constructor(fetchImpl: typeof fetch = fetch) {
    this.fetchImpl = fetchImpl;
  }
  public async search(query: string): Promise<SearchDocResult[]> {
    const res = await this.fetchImpl('https://html.duckduckgo.com/html/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Mozilla/5.0 (MCCA)' },
      body: `q=${encodeURIComponent(query)}`,
    });
    if (!res.ok) throw new Error(`DuckDuckGo search failed: HTTP ${res.status}`);
    return DuckDuckGoSearchProvider.parseHtml(await res.text());
  }

  public static parseHtml(html: string): SearchDocResult[] {
    const out: SearchDocResult[] = [];
    const linkRe = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    const snippetRe = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    const snippets: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = snippetRe.exec(html))) snippets.push(stripTags(m[1]));
    let i = 0;
    while ((m = linkRe.exec(html)) && out.length < 10) {
      let url = decodeEntities(m[1]);
      const uddg = /[?&]uddg=([^&]+)/.exec(url);
      if (uddg) url = decodeURIComponent(uddg[1]);
      out.push({ title: stripTags(m[2]), snippet: snippets[i] || '', url });
      i++;
    }
    return out;
  }
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'");
}

function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

/** Picks a real provider from the environment: SearXNG, then Brave, then DuckDuckGo HTML. */
export function createSearchProviderFromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): ISearchProvider {
  if (env.MCCA_SEARXNG_URL) return new SearxngSearchProvider(env.MCCA_SEARXNG_URL, fetchImpl);
  if (env.BRAVE_API_KEY) return new BraveSearchProvider(env.BRAVE_API_KEY, fetchImpl);
  return new DuckDuckGoSearchProvider(fetchImpl);
}
