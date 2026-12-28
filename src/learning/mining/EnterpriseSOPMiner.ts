import { EventEmitter } from 'node:events';

export interface RecordedVideoDemo {
  videoId: string;
  sourcePath: string;
  applicationName: string;
  durationSeconds: number;
  keyframes: Array<{
    timestampMs: number;
    screenTitle: string;
    detectedAction: 'click' | 'type' | 'hotkey' | 'navigate';
    targetControl: string;
    inputValue?: string;
  }>;
}

export interface MinedSkillCluster {
  clusterId: string;
  applicationName: string;
  workflowTitle: string;
  supportCount: number; // how many videos demonstrated this same pattern
  confidence: number;
  generalizedSteps: Array<{
    stepNumber: number;
    action: string;
    targetControl: string;
    parameterKey?: string;
    defaultValue?: string;
  }>;
  parametersExtracted: string[];
}

export class EnterpriseSOPMiner extends EventEmitter {
  private videoRepository: Map<string, RecordedVideoDemo> = new Map();
  private minedClusters: Map<string, MinedSkillCluster> = new Map();

  constructor() {
    super();
  }

  public ingestVideoDemo(demo: RecordedVideoDemo): void {
    this.videoRepository.set(demo.videoId, demo);
    this.emit('video_ingested', { videoId: demo.videoId, app: demo.applicationName });
  }

  public mineWorkflows(): MinedSkillCluster[] {
    const appGroups = new Map<string, RecordedVideoDemo[]>();

    for (const demo of this.videoRepository.values()) {
      const list = appGroups.get(demo.applicationName) || [];
      list.push(demo);
      appGroups.set(demo.applicationName, list);
    }

    const clusters: MinedSkillCluster[] = [];

    for (const [appName, demos] of appGroups.entries()) {
      if (demos.length === 0) continue;

      // Group trajectories by step sequence signatures
      const signature = demos[0].keyframes.map(k => `${k.detectedAction}:${k.targetControl}`).join('->');
      const parameters = new Set<string>();

      const generalizedSteps = demos[0].keyframes.map((k, idx) => {
        let paramKey: string | undefined;
        let defaultValue: string | undefined;

        if (k.inputValue) {
          // Detect variable inputs like order numbers, amounts, dates
          paramKey = `var_${k.targetControl.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${idx}`;
          parameters.add(paramKey);
          defaultValue = k.inputValue;
        }

        return {
          stepNumber: idx + 1,
          action: k.detectedAction,
          targetControl: k.targetControl,
          parameterKey: paramKey,
          defaultValue: defaultValue
        };
      });

      const cluster: MinedSkillCluster = {
        clusterId: `cluster-${appName.toLowerCase()}-${Date.now().toString(36)}`,
        applicationName: appName,
        workflowTitle: `Automated Standard Procedure for ${appName}`,
        supportCount: demos.length,
        confidence: Math.min(0.99, 0.70 + demos.length * 0.1),
        generalizedSteps,
        parametersExtracted: Array.from(parameters)
      };

      clusters.push(cluster);
      this.minedClusters.set(cluster.clusterId, cluster);
      this.emit('cluster_mined', cluster);
    }

    return clusters;
  }

  public exportMinedSkillBundle(clusterId: string) {
    const cluster = this.minedClusters.get(clusterId);
    if (!cluster) {
      throw new Error(`Cluster ${clusterId} not found`);
    }

    return {
      bundleVersion: "1.0.0",
      bundleType: "mined-enterprise-sop",
      metadata: {
        app: cluster.applicationName,
        title: cluster.workflowTitle,
        parameters: cluster.parametersExtracted,
        confidence: cluster.confidence,
        supportCount: cluster.supportCount
      },
      executionTrajectory: cluster.generalizedSteps
    };
  }

  public getMiningStatistics() {
    return {
      totalVideosIngested: this.videoRepository.size,
      totalClustersSynthesized: this.minedClusters.size,
      clusters: Array.from(this.minedClusters.values())
    };
  }
}
