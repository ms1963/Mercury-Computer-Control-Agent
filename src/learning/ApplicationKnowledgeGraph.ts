export interface UIControlSignature {
  id: string;
  role: string;
  name: string;
  relativeCoords?: { x: number; y: number };
  shortcut?: string;
  confidence: number;
}

export interface AppNode {
  id: string;
  appName: string;
  windowTitle: string;
  controls: UIControlSignature[];
  visitCount: number;
  lastVisited: number;
}

export interface AppTransitionEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  action: string;
  successCount: number;
  failCount: number;
  averageLatencyMs: number;
  confidence: number; // 0.0 to 1.0
}

/**
 * Application Knowledge Graph (AKG).
 * Tracks application window topologies, dialog transitions, control affordances,
 * and empirical transition probabilities over time.
 */
export class ApplicationKnowledgeGraph {
  private nodes: Map<string, AppNode> = new Map();
  private edges: Map<string, AppTransitionEdge> = new Map();

  public recordState(appName: string, windowTitle: string, controls: UIControlSignature[] = []): AppNode {
    const id = `${appName.toLowerCase().replace(/\s+/g, '_')}:${windowTitle.toLowerCase().replace(/\s+/g, '_')}`;
    let node = this.nodes.get(id);

    if (!node) {
      node = {
        id,
        appName,
        windowTitle,
        controls: [...controls],
        visitCount: 1,
        lastVisited: Date.now(),
      };
      this.nodes.set(id, node);
    } else {
      node.visitCount++;
      node.lastVisited = Date.now();
      // Merge control signatures
      for (const ctrl of controls) {
        const existing = node.controls.find(c => c.id === ctrl.id || (c.role === ctrl.role && c.name === ctrl.name));
        if (existing) {
          existing.confidence = Math.min(1.0, existing.confidence + 0.05);
          if (ctrl.relativeCoords) existing.relativeCoords = ctrl.relativeCoords;
          if (ctrl.shortcut) existing.shortcut = ctrl.shortcut;
        } else {
          node.controls.push({ ...ctrl });
        }
      }
    }

    return node;
  }

  public recordTransition(
    fromNodeIdOrObj: string | any,
    toNodeId?: string,
    action?: string,
    success: boolean = true,
    latencyMs: number = 300
  ): AppTransitionEdge {
    let from = fromNodeIdOrObj;
    let to = toNodeId;
    let act = action || 'action';
    let succ = success;
    let lat = latencyMs;

    if (typeof fromNodeIdOrObj === 'object' && fromNodeIdOrObj !== null) {
      from = fromNodeIdOrObj.fromStateId || fromNodeIdOrObj.fromNodeId;
      to = fromNodeIdOrObj.toStateId || fromNodeIdOrObj.toNodeId;
      act = typeof fromNodeIdOrObj.actionTrigger === 'string'
        ? fromNodeIdOrObj.actionTrigger
        : (fromNodeIdOrObj.actionTrigger?.type || 'action');
      succ = fromNodeIdOrObj.success !== undefined ? fromNodeIdOrObj.success : true;
      lat = fromNodeIdOrObj.avgLatencyMs || 300;
    }

    const edgeId = `${from}->${act}->${to}`;
    let edge = this.edges.get(edgeId);

    if (!edge) {
      edge = {
        id: edgeId,
        fromNodeId: from,
        toNodeId: to,
        fromStateId: from,
        toStateId: to,
        action: act,
        successCount: succ ? 1 : 0,
        failCount: succ ? 0 : 1,
        averageLatencyMs: lat,
        confidence: succ ? 0.6 : 0.2,
      } as any;
      this.edges.set(edgeId, edge!);
    } else {
      (edge as any).fromStateId = from;
      (edge as any).toStateId = to;
      if (succ) {
        edge.successCount++;
        edge.confidence = Math.min(1.0, edge.confidence + 0.08);
      } else {
        edge.failCount++;
        edge.confidence = Math.max(0.1, edge.confidence - 0.15);
      }
      edge.averageLatencyMs = Math.round((edge.averageLatencyMs * 0.7) + (lat * 0.3));
    }

    return edge!;
  }

  public getTransitions(fromStateId?: string): any[] {
    const all = Array.from(this.edges.values()).map(e => ({
      ...e,
      fromStateId: (e as any).fromStateId || e.fromNodeId,
      toStateId: (e as any).toStateId || e.toNodeId,
    }));
    if (!fromStateId) return all;
    return all.filter(e => e.fromStateId === fromStateId || e.fromNodeId === fromStateId);
  }

  public getNode(id: string): AppNode | undefined {
    return this.nodes.get(id);
  }

  public getNodes(): AppNode[] {
    return Array.from(this.nodes.values());
  }

  public getEdges(): AppTransitionEdge[] {
    return Array.from(this.edges.values());
  }

  /**
   * Calculates the overall mastery confidence of an application (0.0 to 1.0).
   */
  public getAppMasteryScore(appName: string): number {
    const appNodes = this.getNodes().filter(n => n.appName.toLowerCase() === appName.toLowerCase());
    if (appNodes.length === 0) return 0.0;

    const nodeIds = new Set(appNodes.map(n => n.id));
    const appEdges = this.getEdges().filter(e => nodeIds.has(e.fromNodeId));

    if (appEdges.length === 0) return Math.min(0.4, appNodes.length * 0.1);

    const avgEdgeConfidence = appEdges.reduce((acc, e) => acc + e.confidence, 0) / appEdges.length;
    const coverageBonus = Math.min(0.3, appNodes.length * 0.05);

    return Math.min(1.0, parseFloat((avgEdgeConfidence * 0.7 + coverageBonus).toFixed(2)));
  }

  /**
   * Finds the shortest, highest-confidence transition path between two window states.
   */
  public findShortestPath(fromNodeId: string, toNodeId: string): AppTransitionEdge[] | null {
    if (fromNodeId === toNodeId) return [];

    const queue: Array<{ nodeId: string; path: AppTransitionEdge[] }> = [{ nodeId: fromNodeId, path: [] }];
    const visited = new Set<string>([fromNodeId]);

    while (queue.length > 0) {
      const current = queue.shift()!;
      const outgoing = this.getEdges().filter(e => e.fromNodeId === current.nodeId && e.confidence >= 0.4);

      // Sort by confidence descending
      outgoing.sort((a, b) => b.confidence - a.confidence);

      for (const edge of outgoing) {
        if (edge.toNodeId === toNodeId) {
          return [...current.path, edge];
        }
        if (!visited.has(edge.toNodeId)) {
          visited.add(edge.toNodeId);
          queue.push({ nodeId: edge.toNodeId, path: [...current.path, edge] });
        }
      }
    }

    return null;
  }

  /**
   * Visual Export: Generates a Mermaid flowchart diagram of the application knowledge graph
   */
  public toMermaid(options: { direction?: 'TD' | 'LR'; includeControls?: boolean } = {}): string {
    const dir = options.direction || 'TD';
    const lines: string[] = [`graph ${dir}`];

    const sanitizeId = (id: string) => id.replace(/[^a-zA-Z0-9_]/g, '_');

    for (const node of this.nodes.values()) {
      const sId = sanitizeId(node.id);
      const title = `${node.appName}: ${node.windowTitle}`;
      const ctrlCount = options.includeControls ? `<br>affordances: ${node.controls.length}` : '';
      lines.push(`  ${sId}["${title}${ctrlCount}"]`);
    }

    for (const edge of this.edges.values()) {
      const fromId = sanitizeId(edge.fromNodeId);
      const toId = sanitizeId(edge.toNodeId);
      const pct = Math.round(edge.confidence * 100);
      lines.push(`  ${fromId} -->|"${edge.action} (${pct}%)"| ${toId}`);
    }

    return lines.join('\n');
  }

  /**
   * Visual Export: Generates a Graphviz DOT representation
   */
  public toGraphvizDOT(): string {
    const lines: string[] = [
      'digraph ApplicationKnowledgeGraph {',
      '  rankdir=LR;',
      '  node [shape=box, style="rounded,filled", fillcolor="#f0f4f8", fontname="Helvetica"];',
      '  edge [fontname="Helvetica", fontsize=10];',
    ];

    for (const node of this.nodes.values()) {
      const label = `${node.appName}\\n${node.windowTitle}\\n(visits: ${node.visitCount})`;
      lines.push(`  "${node.id}" [label="${label}"];`);
    }

    for (const edge of this.edges.values()) {
      const pct = Math.round(edge.confidence * 100);
      lines.push(`  "${edge.fromNodeId}" -> "${edge.toNodeId}" [label="${edge.action} [${pct}%]"];`);
    }

    lines.push('}');
    return lines.join('\n');
  }

  /**
   * Visual Export: Generates Cytoscape / JSON-LD graph structure for web dashboards
   */
  public toCytoscapeJSON(): { elements: { nodes: any[]; edges: any[] } } {
    const nodes = Array.from(this.nodes.values()).map(n => ({
      data: {
        id: n.id,
        label: `${n.appName} - ${n.windowTitle}`,
        appName: n.appName,
        windowTitle: n.windowTitle,
        visitCount: n.visitCount,
        controlsCount: n.controls.length,
      },
    }));

    const edges = Array.from(this.edges.values()).map(e => ({
      data: {
        id: e.id,
        source: e.fromNodeId,
        target: e.toNodeId,
        label: e.action,
        confidence: e.confidence,
        avgLatencyMs: e.averageLatencyMs,
      },
    }));

    return { elements: { nodes, edges } };
  }

  public toJSON(): { nodes: AppNode[]; edges: AppTransitionEdge[] } {
    return {
      nodes: this.getNodes(),
      edges: this.getEdges(),
    };
  }

  public fromJSON(data: { nodes: AppNode[]; edges: AppTransitionEdge[] }): void {
    this.nodes.clear();
    this.edges.clear();
    for (const n of data.nodes) this.nodes.set(n.id, n);
    for (const e of data.edges) this.edges.set(e.id, e);
  }
}
