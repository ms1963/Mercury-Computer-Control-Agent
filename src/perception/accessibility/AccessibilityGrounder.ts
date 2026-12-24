export interface A11yNode {
  id: string;
  role: 'button' | 'textfield' | 'menuitem' | 'checkbox' | 'tab' | 'window' | 'pane' | 'link' | 'generic';
  name: string;
  value?: string;
  bounds: { x: number; y: number; width: number; height: number };
  enabled: boolean;
  focused?: boolean;
}

export interface A11yQueryResult {
  found: boolean;
  coordinates: { x: number; y: number };
  node?: A11yNode;
  latencyMs: number;
  confidence: number;
  source: 'accessibility-tree-fastpath';
}

/**
 * Fast-path local UI element grounder utilizing OS Accessibility Trees
 * (Windows UI Automation / macOS NSAccessibility / Linux AT-SPI).
 * Runs locally against the supplied tree, without network calls or VLM token costs.
 */
export class AccessibilityGrounder {
  private activeTree: A11yNode[] = [];

  constructor(initialTree: A11yNode[] = []) {
    this.activeTree = initialTree;
  }

  public setAccessibilityTree(tree: A11yNode[]): void {
    this.activeTree = tree;
  }

  public getTreeSize(): number {
    return this.activeTree.length;
  }

  /**
   * Resolve target UI element from accessibility tree with sub-5ms latency.
   */
  public queryElement(targetDescription: string): A11yQueryResult {
    const startTime = performance.now();
    const queryNorm = targetDescription.toLowerCase().trim();

    let bestNode: A11yNode | null = null;
    let highestScore = 0;

    for (const node of this.activeTree) {
      if (!node.enabled) continue;

      const nameNorm = node.name.toLowerCase();
      let score = 0;

      if (nameNorm === queryNorm) {
        score = 1.0;
      } else if (nameNorm.includes(queryNorm)) {
        score = 0.85 + (queryNorm.length / nameNorm.length) * 0.1;
      } else if (queryNorm.includes(nameNorm)) {
        score = 0.75;
      } else {
        // Token overlap check
        const qTokens = queryNorm.split(/\s+/);
        const nTokens = nameNorm.split(/\s+/);
        const matches = qTokens.filter(t => nTokens.includes(t));
        if (matches.length > 0) {
          score = (matches.length / qTokens.length) * 0.6;
        }
      }

      // Role boost if mentioned
      if (queryNorm.includes(node.role)) {
        score = Math.min(1.0, score + 0.15);
      }

      if (score > highestScore) {
        highestScore = score;
        bestNode = node;
      }
    }

    const latencyMs = Math.round((performance.now() - startTime) * 100) / 100;

    if (bestNode && highestScore >= 0.7) {
      const centerX = Math.round(bestNode.bounds.x + bestNode.bounds.width / 2);
      const centerY = Math.round(bestNode.bounds.y + bestNode.bounds.height / 2);

      return {
        found: true,
        coordinates: { x: centerX, y: centerY },
        node: bestNode,
        latencyMs,
        confidence: Math.round(highestScore * 100) / 100,
        source: 'accessibility-tree-fastpath',
      };
    }

    return {
      found: false,
      coordinates: { x: 0, y: 0 },
      latencyMs,
      confidence: 0,
      source: 'accessibility-tree-fastpath',
    };
  }
}
