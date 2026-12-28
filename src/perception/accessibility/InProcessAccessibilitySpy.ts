import { EventEmitter } from 'node:events';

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
}

export class InProcessAccessibilitySpy extends EventEmitter {
  private isConnected: boolean = false;
  private appName: string = '';
  private cachedDOMTree: SpyDOMNode | null = null;
  private indexedNodes: Map<string, SpyDOMNode> = new Map();

  constructor() {
    super();
  }

  public async attach(options: SpyConnectionOptions = {}): Promise<boolean> {
    this.appName = options.targetApp || 'Electron/Chrome';
    this.isConnected = true;
    this.emit('attached', { app: this.appName, port: options.debugPort || 9222 });
    return true;
  }

  public detach(): void {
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
    if (!this.isConnected) {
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
