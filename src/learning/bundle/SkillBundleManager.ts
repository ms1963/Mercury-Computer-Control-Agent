import type { LearnedSkill } from '../IncrementalSkillLearner.ts';
import type { SOPStep } from '../observation/ObservationalLearningEngine.ts';
import type { ApplicationKnowledgeGraph, AppNode, AppTransitionEdge } from '../ApplicationKnowledgeGraph.ts';
import type { FastPersistentMemoryStore } from '../storage/FastPersistentMemoryStore.ts';

export interface SkillBundleManifest {
  bundleId: string;
  name: string;
  version: string;
  author: string;
  createdTimestamp: number;
  targetApp: string;
  description: string;
  checksum: string;
}

export interface SkillBundle {
  manifest: SkillBundleManifest;
  skills: LearnedSkill[];
  sopSteps: SOPStep[];
  topology: {
    nodes: AppNode[];
    edges: AppTransitionEdge[];
  };
}

export interface SkillImportResult {
  success: boolean;
  bundleId: string;
  importedSkillsCount: number;
  importedStepsCount: number;
  importedNodesCount: number;
  importedEdgesCount: number;
  message: string;
}

/**
 * Portable Skill Bundle Manager (.mcca-skill).
 * Allows exporting learned desktop skills, SOPs, and graph topologies from one agent
 * and importing them into another agent's knowledge base.
 */
export class SkillBundleManager {
  public createBundle(
    manifestInfo: { name: string; version?: string; targetApp: string; description: string; author?: string },
    skills: LearnedSkill[],
    sopSteps: SOPStep[],
    graph?: ApplicationKnowledgeGraph
  ): SkillBundle {
    const bundleId = `mcca-skill-${manifestInfo.targetApp.toLowerCase().replace(/\s+/g, '_')}-${Date.now()}`;
    const rawContent = JSON.stringify({ skills, sopSteps });

    // Simple deterministic checksum
    let hash = 0;
    for (let i = 0; i < rawContent.length; i++) {
      hash = (hash << 5) - hash + rawContent.charCodeAt(i);
      hash |= 0;
    }
    const checksum = `sha256-sim-${Math.abs(hash).toString(16)}`;

    const manifest: SkillBundleManifest = {
      bundleId,
      name: manifestInfo.name,
      version: manifestInfo.version || '1.0.0',
      author: manifestInfo.author || 'MCCA Community',
      createdTimestamp: Date.now(),
      targetApp: manifestInfo.targetApp,
      description: manifestInfo.description,
      checksum,
    };

    const topology = graph
      ? { nodes: graph.getNodes(), edges: graph.getEdges() }
      : { nodes: [], edges: [] };

    return {
      manifest,
      skills: [...skills],
      sopSteps: [...sopSteps],
      topology,
    };
  }

  public serializeBundle(bundle: SkillBundle): string {
    return JSON.stringify(bundle, null, 2);
  }

  public deserializeBundle(bundleJson: string): SkillBundle {
    const parsed = JSON.parse(bundleJson);
    if (!parsed.manifest || !parsed.skills || !parsed.sopSteps) {
      throw new Error('Invalid MCCA Skill Bundle format: Missing mandatory sections');
    }
    return parsed as SkillBundle;
  }

  public importBundle(
    bundle: SkillBundle | string,
    targetGraph?: ApplicationKnowledgeGraph,
    memoryStore?: FastPersistentMemoryStore
  ): SkillImportResult {
    const data = typeof bundle === 'string' ? this.deserializeBundle(bundle) : bundle;

    // Checksum verification
    const rawContent = JSON.stringify({ skills: data.skills, sopSteps: data.sopSteps });
    let hash = 0;
    for (let i = 0; i < rawContent.length; i++) {
      hash = (hash << 5) - hash + rawContent.charCodeAt(i);
      hash |= 0;
    }
    const expectedChecksum = `sha256-sim-${Math.abs(hash).toString(16)}`;

    if (data.manifest.checksum !== expectedChecksum) {
      return {
        success: false,
        bundleId: data.manifest.bundleId,
        importedSkillsCount: 0,
        importedStepsCount: 0,
        importedNodesCount: 0,
        importedEdgesCount: 0,
        message: `Checksum mismatch: expected ${expectedChecksum}, got ${data.manifest.checksum}`,
      };
    }

    let importedNodesCount = 0;
    let importedEdgesCount = 0;

    // 1. Merge topology into target graph
    if (targetGraph && data.topology) {
      for (const node of data.topology.nodes || []) {
        targetGraph.recordState(node.appName, node.windowTitle, node.controls);
        importedNodesCount++;
      }
      for (const edge of data.topology.edges || []) {
        targetGraph.recordTransition(
          edge.fromNodeId,
          edge.toNodeId,
          edge.action,
          edge.successCount > 0,
          edge.averageLatencyMs
        );
        importedEdgesCount++;
      }
    }

    // 2. Ingest into fast persistent memory if provided
    if (memoryStore) {
      for (const skill of data.skills) {
        void memoryStore.learn({
          key: `imported_skill:${skill.id}`,
          namespace: `skills:${data.manifest.targetApp}`,
          content: `${skill.name}: ${skill.description}`,
          data: skill,
          tags: [data.manifest.targetApp, 'portable_skill', 'imported'],
          importance: 0.9,
        });
      }
    }

    return {
      success: true,
      bundleId: data.manifest.bundleId,
      importedSkillsCount: data.skills.length,
      importedStepsCount: data.sopSteps.length,
      importedNodesCount,
      importedEdgesCount,
      message: `Successfully imported skill bundle '${data.manifest.name}' for app '${data.manifest.targetApp}'.`,
    };
  }
}
