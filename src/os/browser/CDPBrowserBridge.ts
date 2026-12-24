export interface DOMNodeInfo {
  nodeId: number;
  selector: string;
  tagName: string;
  innerText: string;
  /** Viewport coordinates in CSS pixels. */
  bounds: { x: number; y: number; width: number; height: number };
}

/** Minimal CDP connection: send a command, receive its result. Injectable for tests. */
export interface CDPTransport {
  send(method: string, params?: Record<string, unknown>): Promise<any>;
  /** Resolves when the next event with this name arrives (or rejects after timeoutMs). */
  waitForEvent?(method: string, timeoutMs: number): Promise<any>;
  close(): void;
}

export interface CDPConfig {
  host?: string; // default: '127.0.0.1'
  port?: number; // default: 9222
  /** Pre-built transport (tests or custom tunnels). Skips HTTP discovery. */
  transport?: CDPTransport;
  /** Per-command timeout in ms (default 15000). */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** WebSocket transport to one DevTools target (Node >= 22 provides a global WebSocket). */
class WebSocketTransport implements CDPTransport {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private waiters = new Map<string, Array<(params: any) => void>>();
  private timeoutMs: number;

  private constructor(ws: WebSocket, timeoutMs: number) {
    this.ws = ws;
    this.timeoutMs = timeoutMs;
    ws.addEventListener('message', (ev: MessageEvent) => this.onMessage(String(ev.data)));
    ws.addEventListener('close', () => {
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('CDP connection closed'));
      }
      this.pending.clear();
    });
  }

  static open(url: string, timeoutMs: number): Promise<WebSocketTransport> {
    if (typeof WebSocket !== 'function') {
      return Promise.reject(new Error('This Node.js version has no global WebSocket (Node >= 22 required).'));
    }
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error(`Timed out connecting to ${url}`));
      }, timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(new WebSocketTransport(ws, timeoutMs));
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error(`WebSocket connection to ${url} failed`));
      });
    });
  }

  private onMessage(raw: string): void {
    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof msg.id === 'number') {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
      else p.resolve(msg.result);
    } else if (msg.method) {
      const list = this.waiters.get(msg.method);
      if (list?.length) {
        this.waiters.delete(msg.method);
        for (const w of list) w(msg.params);
      }
    }
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command ${method} timed out`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  waitForEvent(method: string, timeoutMs: number): Promise<any> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${method}`)), timeoutMs);
      const list = this.waiters.get(method) || [];
      list.push((params) => {
        clearTimeout(timer);
        resolve(params);
      });
      this.waiters.set(method, list);
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

/**
 * CDPBrowserBridge drives a Chromium-based browser (Chrome, Edge, Brave, Chromium) through the
 * Chrome DevTools Protocol. Start the browser with a debugging port, e.g.
 *   google-chrome --remote-debugging-port=9222 --user-data-dir=$HOME/.mcca/chrome-profile
 * The bridge attaches to the first open page target. All operations act on the real page;
 * when no browser is reachable, connect() returns false and getLastError() explains why.
 */
export class CDPBrowserBridge {
  private host: string;
  private port: number;
  private timeoutMs: number;
  private fetchImpl: typeof fetch;
  private transport: CDPTransport | null = null;
  private injected: CDPTransport | undefined;
  private connected = false;
  private lastError: string | null = null;
  private targetInfo: { id?: string; url?: string; title?: string } = {};

  constructor(config: CDPConfig = {}) {
    this.host = config.host || '127.0.0.1';
    this.port = config.port || 9222;
    this.timeoutMs = config.timeoutMs ?? 15000;
    this.fetchImpl = config.fetchImpl || fetch;
    this.injected = config.transport;
  }

  public getEndpoint(): string {
    return `http://${this.host}:${this.port}`;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public getTargetInfo(): { id?: string; url?: string; title?: string } {
    return { ...this.targetInfo };
  }

  /** Discovers a page target via /json/list and attaches to it. Returns false if no browser is reachable. */
  public async connect(): Promise<boolean> {
    if (this.connected) return true;
    try {
      if (this.injected) {
        this.transport = this.injected;
      } else {
        const list = await this.getJson('/json/list');
        let page = Array.isArray(list) ? list.find((t: any) => t.type === 'page' && t.webSocketDebuggerUrl) : null;
        if (!page) page = await this.getJson('/json/new?about:blank', 'PUT');
        if (!page?.webSocketDebuggerUrl) throw new Error('No page target with a debugger URL found');
        this.targetInfo = { id: page.id, url: page.url, title: page.title };
        this.transport = await WebSocketTransport.open(page.webSocketDebuggerUrl, this.timeoutMs);
      }
      await this.transport.send('Page.enable');
      await this.transport.send('Runtime.enable');
      this.connected = true;
      this.lastError = null;
      return true;
    } catch (err: any) {
      this.lastError = `Cannot reach a DevTools browser at ${this.getEndpoint()}: ${err?.message || err}`;
      this.transport?.close();
      this.transport = null;
      this.connected = false;
      return false;
    }
  }

  private async getJson(pathname: string, method: 'GET' | 'PUT' = 'GET'): Promise<any> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(this.timeoutMs, 5000));
    try {
      const res = await this.fetchImpl(`${this.getEndpoint()}${pathname}`, { method, signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${pathname}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  public isConnected(): boolean {
    return this.connected;
  }

  private async ensure(): Promise<CDPTransport> {
    if (!this.connected && !(await this.connect())) throw new Error(this.lastError || 'CDP not connected');
    return this.transport!;
  }

  /** Evaluates a JavaScript expression in the page and returns its JSON value. */
  public async evaluate<T = unknown>(expression: string): Promise<T> {
    const t = await this.ensure();
    const res = await t.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res?.exceptionDetails) {
      throw new Error(`Page script error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res?.result?.value as T;
  }

  public async querySelector(selector: string): Promise<DOMNodeInfo | null> {
    const t = await this.ensure();
    const sel = JSON.stringify(selector);
    const info = await this.evaluate<{ tagName: string; innerText: string; x: number; y: number; width: number; height: number } | null>(
      `(() => { const el = document.querySelector(${sel}); if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return { tagName: el.tagName, innerText: (el.innerText ?? el.value ?? '').toString().slice(0, 2000),
                 x: r.x, y: r.y, width: r.width, height: r.height }; })()`
    );
    if (!info) return null;
    let nodeId = 0;
    try {
      const doc = await t.send('DOM.getDocument', { depth: 0 });
      const q = await t.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
      nodeId = q?.nodeId || 0;
    } catch {
      /* nodeId is informational */
    }
    return {
      nodeId,
      selector,
      tagName: info.tagName,
      // biome-ignore lint/performance/useDomNodeTextContent: plain data field, not a DOM node
      innerText: info.innerText,
      bounds: { x: info.x, y: info.y, width: info.width, height: info.height },
    };
  }

  /** Clicks the centre of the element with real mouse events (so page handlers run as for a user). */
  public async clickElement(selector: string): Promise<boolean> {
    const node = await this.querySelector(selector);
    if (!node || node.bounds.width <= 0 || node.bounds.height <= 0) return false;
    const t = await this.ensure();
    const x = node.bounds.x + node.bounds.width / 2;
    const y = node.bounds.y + node.bounds.height / 2;
    await t.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await t.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await t.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    return true;
  }

  /** Focuses the element, replaces its current value and inserts the text as keyboard input. */
  public async typeText(selector: string, text: string): Promise<boolean> {
    const sel = JSON.stringify(selector);
    const focused = await this.evaluate<boolean>(
      `(() => { const el = document.querySelector(${sel}); if (!el) return false; el.focus();
        if ('value' in el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
        return document.activeElement === el; })()`
    );
    if (!focused) return false;
    const t = await this.ensure();
    await t.send('Input.insertText', { text });
    return true;
  }

  /** Navigates to an http(s) URL and waits for the load event. */
  public async navigateTo(url: string, waitMs = 15000): Promise<boolean> {
    if (!/^https?:\/\//i.test(url)) return false;
    const t = await this.ensure();
    const loaded = t.waitForEvent ? t.waitForEvent('Page.loadEventFired', waitMs).catch(() => null) : Promise.resolve(null);
    const res = await t.send('Page.navigate', { url });
    if (res?.errorText) {
      this.lastError = `Navigation failed: ${res.errorText}`;
      return false;
    }
    await loaded;
    this.targetInfo.url = url;
    return true;
  }

  public async getPageInfo(): Promise<{ url: string; title: string }> {
    return this.evaluate<{ url: string; title: string }>('({ url: location.href, title: document.title })');
  }

  public disconnect(): void {
    this.transport?.close();
    this.transport = null;
    this.connected = false;
  }
}
