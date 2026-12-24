import { MCCAAgent } from '../agent/MCCAAgent.ts';
import { MCCA_VERSION } from '../version.ts';
import type { TaskContext } from '../types/task.ts';

export const MCP_PROTOCOL_VERSION = "2026-07-01";

export interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, any>;
    required?: string[];
  };
}

export class MCPServer {
  private agent: MCCAAgent;
  private initialized: boolean = false;

  constructor(agent?: MCCAAgent) {
    this.agent = agent || new MCCAAgent();
  }

  public async initialize(): Promise<void> {
    if (!this.initialized) {
      await this.agent.initialize();
      this.initialized = true;
    }
  }

  public getTools(): MCPToolDefinition[] {
    return [
      {
        name: "mcca_execute_goal",
        description: "Executes an autonomous multimodal desktop task using GUI perception, OS control, and self-healing.",
        inputSchema: {
          type: "object",
          properties: {
            goal: { type: "string", description: "The natural language instruction, e.g. 'Open Word and write a letter'" },
            maxIterations: { type: "number", description: "Max steps before stopping (default: 25)" },
            parameters: { type: "object", description: "Optional key-value parameter mappings" }
          },
          required: ["goal"]
        }
      },
      {
        name: "mcca_inspect_screen",
        description: "Inspects the current desktop screen, active window title, and connected monitor geometry.",
        inputSchema: {
          type: "object",
          properties: {}
        }
      },
      {
        name: "mcca_system_status",
        description: "Retrieves MCCA health status, reinforcement learning metrics, and Merkle audit ledger integrity.",
        inputSchema: {
          type: "object",
          properties: {}
        }
      },
      {
        name: "mcca_remember_knowledge",
        description: "Recalls learned persistent cognitive knowledge or application topologies by key.",
        inputSchema: {
          type: "object",
          properties: {
            key: { type: "string", description: "The lookup key or semantic namespace" }
          },
          required: ["key"]
        }
      }
    ];
  }

  public async handleJsonRpc(rawRequest: string): Promise<string> {
    let req: any;
    try {
      req = JSON.parse(rawRequest);
    } catch (e: any) {
      return JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: `Parse error: ${e.message}` }
      });
    }

    const { id, method, params } = req;

    switch (method) {
      case "initialize":
        await this.initialize();
        return JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: {
              name: "mcca-desktop-controller",
              version: MCCA_VERSION
            }
          }
        });

      case "notifications/initialized":
        return ""; // MCP spec: notification has no response

      case "tools/list":
        return JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: {
            tools: this.getTools()
          }
        });

      case "tools/call":
        const toolName = params?.name;
        const args = params?.arguments || {};
        try {
          const result = await this.callTool(toolName, args);
          return JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: typeof result === "string" ? result : JSON.stringify(result, null, 2)
                }
              ]
            }
          });
        } catch (err: any) {
          return JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32603, message: `Tool execution failed: ${err.message}` }
          });
        }

      default:
        return JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${method}` }
        });
    }
  }

  public async callTool(name: string, args: any): Promise<any> {
    await this.initialize();

    switch (name) {
      case "mcca_execute_goal": {
        const context: TaskContext = {
          taskId: `mcp-${Date.now()}`,
          goal: args.goal,
          maxIterations: args.maxIterations || 25,
          environment: 'desktop',
          parameters: args.parameters || {}
        };
        const taskRes = await this.agent.submitTask(context);
        return {
          success: taskRes.success,
          taskId: taskRes.taskId,
          message: taskRes.message,
          iterations: taskRes.iterations,
          simulated: !!taskRes.simulated,
          blocked: !!taskRes.blocked,
          auditSignature: taskRes.auditSignature
        };
      }

      case "mcca_inspect_screen": {
        const status = await this.agent.getSystemStatus();
        return {
          activeWindow: status.activeWindow,
          openWindowsCount: status.openWindowsCount,
          connectedMonitorsCount: status.connectedMonitorsCount,
          simulated: status.simulated
        };
      }

      case "mcca_system_status": {
        return await this.agent.getSystemStatus();
      }

      case "mcca_remember_knowledge": {
        const memory = await this.agent.remember(args.key);
        return memory ? memory : { message: `No knowledge found for key: ${args.key}` };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }
}
