import { EventEmitter } from 'node:events';
import { CDPBrowserBridge, type CDPTransport } from '../../os/browser/CDPBrowserBridge.ts';

export interface SpyDOMNode {
  backendNodeId: number;
  nodeName: string;
  role?: string;
  name?: string;
  value?: string;
  bounds: { x: number; y: number; width: number; height: number };
  attributes: Record<string, string>;
  children?: SpyDOMNode[];
  isClickable: boolean;
  isFocused: boolean;
}

export interface SpyConnectionOptions {
  debugPort?: number;
  wsEndpoint?: string;
  targetApp?: string;
  host?: string;
  /** Custom CDP transport (tests / tunnels). */
  transport?: CDPTransport;
  fetchImpl?: typeof fetch;
}

/**
 * Page-side script: walks interactive/labelled elements and returns a flat list
 * with viewport bounds. Evaluated in the target via Runtime.evaluate.
 */
const DOM_WALK_SCRIPT = `(() => {
  const sel = 'a,button,input,select,textarea,[role],[aria-label],[data-testid],[tabindex],[onclick],label,h1,h2,h3';
  const out = [];
  let id = 2;
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const attrs = {};
    for (const a of ['id','class','type','href','placeholder','data-testid','aria-label','title']) {
      const v = el.getAttribute(a); if (v) attrs[a] = String(v).slice(0, 200);
    }
    const tag = el.tagName.toLowerCase();
    const name = (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('placeholder') || el.getAttribute('title') || '').trim().slice(0, 120);
    out.push({ backendNodeId: id++, nodeName: tag, role: el.getAttribute('role') || undefined, name: name || undefined,
      value: (el.value !== undefined && el.value !== '') ? String(el.value).slice(0, 200) : undefined,
      bounds: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
      attributes: attrs,
      isClickable: ['a','button','select','input','textarea'].includes(tag) || el.hasAttribute('onclick') || el.getAttribute('role') === 'button',
      isFocused: document.activeElement === el });
    if (out.length >= 2000) break;
  }
  return { title: document.title, width: innerWidth, height: innerHeight, nodes: out };
})()`;

/**
 * Accessibility spy for Chromium/Electron apps over the Chrome DevTools Protocol.
 * `attach()` really connects to the app's remote-debugging port (start the app with
 * `--remote-debugging-port=<port>`) and snapshots the DOM; it returns false if the
 * connection fails. `injectDOMSnapshot()` lets callers/tests supply a tree directly.
 */
export class InProcessAccessibilitySpy extends EventEmitter {
  private isConnected: boolean = false;
  private appName: string = '';
  private cachedDOMTree: SpyDOMNode | null = null;
  private indexedNodes: Map<string, SpyDOMNode> = new Map();
  private bridge: CDPBrowserBridge | null = null;
  private lastError: string | null = null;

  constructor() {
    super();
  }

  public async attach(options: SpyConnectionOptions = {}): Promise<boolean> {
    this.appName = options.targetApp || 'Electron/Chrome';
    const port = options.debugPort || 9222;
    this.bridge = new CDPBrowserBridge({ host: options.host, port, transport: options.transport, fetchImpl: options.fetchImpl, timeoutMs: 10000 });
    const ok = await this.bridge.connect();
    if (!ok) {
      this.lastError = this.bridge.getLastError() || `Could not connect to DevTools on port ${port}`;
      this.bridge = null;
      this.isConnected = false;
      return false;
    }
    this.isConnected = true;
    try {
      await this.refresh();
    } catch (e) {
      this.lastError = (e as Error).message;
      this.detach();
      return false;
    }
    this.emit('attached', { app: this.appName, port });
    return true;
  }

  /** Re-reads the DOM from the attached target. */
  public async refresh(): Promise<number> {
    if (!this.bridge || !this.isConnected) throw new Error('InProcessAccessibilitySpy is not attached to any process.');
    const snap = await this.bridge.evaluate<{ title: string; width: number; height: number; nodes: SpyDOMNode[] }>(DOM_WALK_SCRIPT);
    if (!snap || !Array.isArray(snap.nodes)) throw new Error('DOM snapshot returned no data');
    this.injectDOMSnapshot({
      backendNodeId: 1,
      nodeName: 'document',
      name: snap.title || undefined,
      bounds: { x: 0, y: 0, width: snap.width, height: snap.height },
      attributes: {},
      isClickable: false,
      isFocused: false,
      children: snap.nodes
    });
    return this.indexedNodes.size;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public detach(): void {
    this.bridge?.disconnect();
    this.bridge = null;
    this.isConnected = false;
    this.cachedDOMTree = null;
    this.indexedNodes.clear();
    this.emit('detached');
  }

  public injectDOMSnapshot(snapshot: SpyDOMNode): void {
    this.cachedDOMTree = snapshot;
    this.indexedNodes.clear();
    this.indexRecursive(snapshot);
    this.emit('dom_refreshed', { totalNodes: this.indexedNodes.size });
  }

  private indexRecursive(node: SpyDOMNode): void {
    if (node.name) {
      this.indexedNodes.set(node.name.toLowerCase(), node);
    }
    if (node.attributes && node.attributes['data-testid']) {
      this.indexedNodes.set(`test-id:${node.attributes['data-testid']}`, node);
    }
    if (node.children) {
      for (const child of node.children) {
        this.indexRecursive(child);
      }
    }
  }

  public queryElement(selectorOrText: string): { found: boolean; node?: SpyDOMNode; center?: { x: number; y: number } } {
    if (!this.isConnected && !this.cachedDOMTree) {
      throw new Error('InProcessAccessibilitySpy is not attached to any process.');
    }

    const key = selectorOrText.toLowerCase();
    const node = this.indexedNodes.get(key);

    if (node) {
      return {
        found: true,
        node,
        center: {
          x: Math.round(node.bounds.x + node.bounds.width / 2),
          y: Math.round(node.bounds.y + node.bounds.height / 2)
        }
      };
    }

    // Substring search fallback
    for (const [k, n] of this.indexedNodes.entries()) {
      if (k.includes(key)) {
        return {
          found: true,
          node: n,
          center: {
            x: Math.round(n.bounds.x + n.bounds.width / 2),
            y: Math.round(n.bounds.y + n.bounds.height / 2)
          }
        };
      }
    }

    return { found: false };
  }

  public getHierarchyDepth(node: SpyDOMNode = this.cachedDOMTree!): number {
    if (!node || !node.children || node.children.length === 0) return 1;
    let max = 0;
    for (const c of node.children) {
      max = Math.max(max, this.getHierarchyDepth(c));
    }
    return 1 + max;
  }

  public isSpyActive(): boolean {
    return this.isConnected;
  }
}
