import { EventEmitter } from 'node:events';
import * as vm from 'node:vm';

export interface MicroPlugin {
  pluginId: string;
  name: string;
  description: string;
  language: 'javascript' | 'typescript' | 'shell';
  sourceCode: string;
  createdTimestamp: number;
  runCount: number;
  isVerified: boolean;
}

export interface PluginExecutionResult {
  success: boolean;
  output?: any;
  error?: string;
  executionDurationMs: number;
}

/**
 * Registry and runner for small generated helper scripts.
 *
 * SECURITY: node:vm is NOT a security sandbox. Code run here can escape the context and access the
 * host process. Only execute plugin source you trust (or that a human reviewed); never feed raw model
 * output or untrusted input into executeSandboxed(). The timeout only bounds synchronous execution.
 * This module is a library component and is not wired into the default agent runtime.
 */
export class DynamicMicroPluginSynthesizer extends EventEmitter {
  private registry: Map<string, MicroPlugin> = new Map();
  private maxExecutionTimeoutMs: number = 3000;

  public synthesizePlugin(
    name: string,
    description: string,
    sourceCode: string,
    language: 'javascript' | 'typescript' | 'shell' = 'javascript'
  ): MicroPlugin {
    const pluginId = `plugin-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
    const plugin: MicroPlugin = {
      pluginId,
      name,
      description,
      language,
      sourceCode,
      createdTimestamp: Date.now(),
      runCount: 0,
      isVerified: false
    };

    this.registry.set(pluginId, plugin);
    this.emit('plugin_synthesized', plugin);
    return plugin;
  }

  public async executeSandboxed(pluginId: string, contextVars: Record<string, any> = {}): Promise<PluginExecutionResult> {
    const plugin = this.registry.get(pluginId);
    if (!plugin) {
      return {
        success: false,
        error: `Plugin ${pluginId} not found in registry`,
        executionDurationMs: 0
      };
    }

    const start = Date.now();
    try {
      if (plugin.language === 'javascript') {
        // Run in isolated node vm context
        const sandbox: Record<string, any> = {
          ...contextVars,
          console: {
            log: (..._args: any[]) => {},
            error: (..._args: any[]) => {}
          },
          result: null
        };

        const vmContext = vm.createContext(sandbox);
        const script = new vm.Script(plugin.sourceCode);
        script.runInContext(vmContext, { timeout: this.maxExecutionTimeoutMs });

        plugin.runCount++;
        plugin.isVerified = true;
        const duration = Date.now() - start;

        return {
          success: true,
          output: sandbox.result !== undefined ? sandbox.result : sandbox,
          executionDurationMs: duration
        };
      } else {
        // Only JavaScript runs (in a node:vm context). TypeScript/shell plugins are not executed.
        return {
          success: false,
          error: `Plugin language '${plugin.language}' is not supported for execution (only 'javascript' runs in the vm sandbox)`,
          executionDurationMs: Date.now() - start
        };
      }
    } catch (err: any) {
      return {
        success: false,
        error: err.message || String(err),
        executionDurationMs: Date.now() - start
      };
    }
  }

  public getPlugin(pluginId: string): MicroPlugin | undefined {
    return this.registry.get(pluginId);
  }

  public listPlugins(): MicroPlugin[] {
    return Array.from(this.registry.values());
  }
}
