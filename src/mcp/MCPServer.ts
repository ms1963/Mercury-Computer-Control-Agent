import { MCCAAgent } from '../agent/MCCAAgent.ts';
import { MCCA_VERSION } from '../version.ts';
import { prepareScreenshotForModel } from '../perception/image/ScreenshotScaler.ts';
import type { TaskContext } from '../types/task.ts';

/** Newest protocol revision this server speaks. */
export const MCP_PROTOCOL_VERSION = "2026-07-01";
const SUPPORTED_PROTOCOL_VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25', MCP_PROTOCOL_VERSION];

type McpContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

/** A tool result that carries more than one JSON text block. */
class McpToolContent {
  readonly content: McpContent[];
  constructor(content: McpContent[]) {
    this.content = content;
  }
}

export interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, any>;
    required?: string[];
  };
}

class UnknownToolError extends Error {}

export class MCPServer {
  private agent: MCCAAgent;
  private initialized: boolean = false;
  private goalRunning = false;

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
        description: "Works on a goal on the real desktop: looks at the screen, plans with the configured model, moves the mouse and types. Risky actions are refused. One goal at a time.",
        inputSchema: {
          type: "object",
          properties: {
            goal: { type: "string", description: "The natural language instruction, e.g. 'Open Word and write a letter'" },
            maxIterations: { type: "number", description: "Max steps before stopping (1-200, default 25)" },
            parameters: { type: "object", description: "Optional key-value parameter mappings" }
          },
          required: ["goal"]
        }
      },
      {
        name: "mcca_guide_goal",
        description: "Guides the human user through a goal on the real desktop: highlights the next control with an on-screen overlay and a short instruction, waits until the user has done the step and shows the next one. MCCA itself never clicks or types in this mode. One goal at a time; mcca_stop ends it.",
        inputSchema: {
          type: "object",
          properties: {
            goal: { type: "string", description: "What the user wants to learn or do, e.g. 'Show me how to multiply 9 by 8 in the calculator'" },
            maxSteps: { type: "number", description: "Max guidance steps (1-100, default 25)" },
            stepTimeoutSeconds: { type: "number", description: "How long to wait for the user per step (5-3600, default 300)" }
          },
          required: ["goal"]
        }
      },
      {
        name: "mcca_inspect_screen",
        description: "Returns the active window title, the number of open windows and a screenshot of the desktop.",
        inputSchema: {
          type: "object",
          properties: {}
        }
      },
      {
        name: "mcca_stop",
        description: "Emergency stop: ends the running goal before its next action.",
        inputSchema: {
          type: "object",
          properties: {}
        }
      },
      {
        name: "mcca_system_status",
        description: "Returns the controller and planner state, learning statistics and the result of the audit log check.",
        inputSchema: {
          type: "object",
          properties: {}
        }
      },
      {
        name: "mcca_remember_knowledge",
        description: "Looks up an entry in MCCA's persistent memory by key.",
        inputSchema: {
          type: "object",
          properties: {
            key: { type: "string", description: "The key of the memory entry" }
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

    if (!req || typeof req !== 'object' || Array.isArray(req) || typeof req.method !== 'string') {
      return JSON.stringify({ jsonrpc: "2.0", id: req?.id ?? null, error: { code: -32600, message: 'Invalid request' } });
    }
    const { id, method, params } = req;
    if (id === undefined) return ""; // notifications never get a response

    switch (method) {
      case "initialize":
        // The desktop starts with the first tool call, so a client can list tools on a machine without one.
        return JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: {
              name: "mcca-desktop-controller",
              version: MCCA_VERSION
            }
          }
        });

      case "ping":
        return JSON.stringify({ jsonrpc: "2.0", id, result: {} });

      case "tools/list":
        return JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: {
            tools: this.getTools()
          }
        });

      case "tools/call": {
        const toolName = params?.name;
        const args = params?.arguments || {};
        try {
          const result = await this.callTool(toolName, args);
          const content: McpContent[] = result instanceof McpToolContent
            ? result.content
            : [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }];
          return JSON.stringify({ jsonrpc: "2.0", id, result: { content } });
        } catch (err) {
          if (err instanceof UnknownToolError) {
            return JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32602, message: err.message } });
          }
          // MCP: execution errors belong in the result, so that the calling model can see them.
          const text = `Tool execution failed: ${(err as Error).message}`;
          return JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: 'text', text }], isError: true } });
        }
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
    if (!this.getTools().some((t) => t.name === name)) throw new UnknownToolError(`Unknown tool: ${name}`);
    if (name === 'mcca_stop') {
      if (!this.goalRunning) return { stopped: false, message: 'No goal is running.' };
      this.agent.getKillSwitch().triggerKill('Stopped by the MCP client');
      return { stopped: true, message: 'The running goal ends before its next action.' };
    }
    if (name === 'mcca_execute_goal' || name === 'mcca_guide_goal') {
      if (typeof args.goal !== 'string' || !args.goal.trim()) throw new Error('"goal" must be a non-empty string.');
      if (this.goalRunning) throw new Error('Another goal is still running. Wait for it or call mcca_stop.');
    }
    if (name === 'mcca_remember_knowledge' && (typeof args.key !== 'string' || !args.key)) throw new Error('"key" must be a non-empty string.');

    // Set before the first await: two calls arriving together must not both start.
    const isGoal = name === 'mcca_execute_goal' || name === 'mcca_guide_goal';
    if (isGoal) this.goalRunning = true;
    try {
      await this.initialize();
      return await this.runTool(name, args);
    } finally {
      if (isGoal) this.goalRunning = false;
    }
  }

  private async runTool(name: string, args: any): Promise<any> {
    switch (name) {
      case "mcca_execute_goal": {
        const context: TaskContext = {
          taskId: `mcp-${Date.now()}`,
          goal: args.goal,
          maxIterations: Math.max(1, Math.min(200, Math.trunc(Number(args.maxIterations)) || 25)),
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
          auditSignature: taskRes.auditSignature,
          ...(taskRes.usage ? { usage: taskRes.usage } : {})
        };
      }

      case "mcca_guide_goal": {
        const timeoutS = Math.trunc(Number(args.stepTimeoutSeconds)) || 300;
        const res = await this.agent.guide(args.goal, {
          taskId: `mcp-guide-${Date.now()}`,
          maxSteps: Math.max(1, Math.min(100, Math.trunc(Number(args.maxSteps)) || 25)),
          stepTimeoutMs: Math.max(5, Math.min(3600, timeoutS)) * 1000,
        });
        return {
          success: res.success,
          taskId: res.taskId,
          message: res.message,
          steps: res.guidanceSteps ?? 0,
          blocked: !!res.blocked,
          aborted: !!res.aborted,
          userQuit: !!res.userQuit,
          timedOut: !!res.timedOut,
          auditSignature: res.auditSignature,
          ...(res.usage ? { usage: res.usage } : {})
        };
      }

      case "mcca_inspect_screen": {
        const windows = await this.agent.getOS().listWindows();
        const { capture, window } = await this.agent.getOS().captureActiveWindow();
        const info = {
          activeWindow: window.title,
          openWindowsCount: windows.length,
          screen: { width: capture.width, height: capture.height },
          simulated: this.agent.isSimulated(),
        };
        const content: McpContent[] = [{ type: 'text', text: JSON.stringify(info, null, 2) }];
        if (!info.simulated) {
          const shot = prepareScreenshotForModel(capture, 1366);
          content.push({ type: 'image', data: shot.buffer.toString('base64'), mimeType: shot.mimeType });
        }
        return new McpToolContent(content);
      }

      case "mcca_system_status": {
        return await this.agent.getSystemStatus();
      }

      case "mcca_remember_knowledge": {
        const memory = await this.agent.remember(args.key);
        return memory ? memory : { message: `No knowledge found for key: ${args.key}` };
      }

      default:
        throw new UnknownToolError(`Unknown tool: ${name}`);
    }
  }
}
