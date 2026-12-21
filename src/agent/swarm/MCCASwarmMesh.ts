import { EventEmitter } from 'node:events';

export type NodeRole = 'sap' | 'cad' | 'terminal' | 'browser' | 'office' | 'general';

export interface SwarmNode {
  nodeId: string;
  hostname: string;
  platform: 'win32' | 'darwin' | 'linux';
  roles: NodeRole[];
  loadFactor: number; // 0.0 to 1.0
  lastHeartbeat: number;
  status: 'ONLINE' | 'BUSY' | 'OFFLINE';
}

export interface SwarmTask {
  taskId: string;
  requiredRole: NodeRole;
  instruction: string;
  payload: any;
  assignedNodeId?: string;
  status: 'PENDING' | 'ASSIGNED' | 'EXECUTING' | 'COMPLETED' | 'FAILED';
  result?: any;
}

export interface MeshSharedClipboard {
  lastUpdated: number;
  originNodeId: string;
  contentType: 'text' | 'json' | 'image';
  content: string;
}

export class MCCASwarmMesh extends EventEmitter {
  private localNodeId: string;
  private nodes: Map<string, SwarmNode> = new Map();
  private tasks: Map<string, SwarmTask> = new Map();
  private sharedClipboard: MeshSharedClipboard | null = null;
  private heartbeatIntervalMs: number = 3000;

  constructor(localNodeId: string = `node-${Date.now().toString(36)}`) {
    super();
    this.localNodeId = localNodeId;
    this.registerNode({
      nodeId: this.localNodeId,
      hostname: 'localhost',
      platform: process.platform as any,
      roles: ['general', 'office', 'terminal'],
      loadFactor: 0.1,
      lastHeartbeat: Date.now(),
      status: 'ONLINE'
    });
  }

  public registerNode(node: SwarmNode): void {
    this.nodes.set(node.nodeId, node);
    this.emit('node_joined', node);
  }

  public unregisterNode(nodeId: string): boolean {
    const deleted = this.nodes.delete(nodeId);
    if (deleted) this.emit('node_left', { nodeId });
    return deleted;
  }

  public heartbeat(nodeId: string, loadFactor?: number): boolean {
    const node = this.nodes.get(nodeId);
    if (!node) return false;
    node.lastHeartbeat = Date.now();
    if (loadFactor !== undefined) node.loadFactor = loadFactor;
    node.status = 'ONLINE';
    return true;
  }

  public allocateTask(instruction: string, requiredRole: NodeRole, payload: any = {}): SwarmTask {
    const eligibleNodes = Array.from(this.nodes.values()).filter(
      n => n.status === 'ONLINE' && n.roles.includes(requiredRole)
    );

    if (eligibleNodes.length === 0) {
      // Fall back to general node if available
      const generalNodes = Array.from(this.nodes.values()).filter(
        n => n.status === 'ONLINE' && n.roles.includes('general')
      );
      if (generalNodes.length === 0) {
        throw new Error(`No available swarm nodes supporting role: ${requiredRole}`);
      }
      eligibleNodes.push(...generalNodes);
    }

    // Select least-loaded node
    eligibleNodes.sort((a, b) => a.loadFactor - b.loadFactor);
    const targetNode = eligibleNodes[0];

    const task: SwarmTask = {
      taskId: `swarm-task-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      requiredRole,
      instruction,
      payload,
      assignedNodeId: targetNode.nodeId,
      status: 'ASSIGNED'
    };

    targetNode.loadFactor = Math.min(1.0, targetNode.loadFactor + 0.2);
    this.tasks.set(task.taskId, task);
    this.emit('task_allocated', { taskId: task.taskId, nodeId: targetNode.nodeId });
    return task;
  }

  public completeTask(taskId: string, result: any): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;
    task.status = 'COMPLETED';
    task.result = result;

    if (task.assignedNodeId) {
      const node = this.nodes.get(task.assignedNodeId);
      if (node) {
        node.loadFactor = Math.max(0.0, node.loadFactor - 0.2);
      }
    }

    this.emit('task_completed', task);
    return true;
  }

  public syncClipboard(originNodeId: string, content: string, contentType: 'text' | 'json' | 'image' = 'text'): MeshSharedClipboard {
    this.sharedClipboard = {
      lastUpdated: Date.now(),
      originNodeId,
      contentType,
      content
    };
    this.emit('clipboard_synced', this.sharedClipboard);
    return this.sharedClipboard;
  }

  public getSharedClipboard(): MeshSharedClipboard | null {
    return this.sharedClipboard;
  }

  public getFleetStatus() {
    return {
      localNodeId: this.localNodeId,
      totalNodes: this.nodes.size,
      onlineNodes: Array.from(this.nodes.values()).filter(n => n.status === 'ONLINE').length,
      activeTasks: Array.from(this.tasks.values()).filter(t => t.status === 'ASSIGNED' || t.status === 'EXECUTING').length,
      nodes: Array.from(this.nodes.values())
    };
  }
}
