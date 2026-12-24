#!/usr/bin/env node
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import * as readline from 'node:readline';
import { ObservationalLearningEngine } from '../src/learning/observation/ObservationalLearningEngine.ts';
import { MCCAShell } from '../src/cli/MCCAShell.ts';
import { SetupWizard } from '../src/cli/SetupWizard.ts';
import { fileURLToPath } from 'node:url';
import { AuditLogger } from '../src/safety/AuditLogger.ts';
import { createAgentRuntime, SIMULATION_BANNER } from '../src/runtime/AgentRuntime.ts';
import { ttyApprovalHandler, askYesNo } from '../src/cli/TtyApproval.ts';
import { loadConfig, describeConfig } from '../src/config/ConfigLoader.ts';
import { defaultDocumentPath, mccaPath } from '../src/config/paths.ts';
import { MCCA_VERSION } from '../src/version.ts';
import type { TaskResult } from '../src/types/task.ts';
import { MCPServer } from '../src/mcp/MCPServer.ts';
import { MCCAAgent } from '../src/agent/MCCAAgent.ts';
import { ConversationalVoiceBridge } from '../src/voice/ConversationalVoiceBridge.ts';

const args = process.argv.slice(2);
const command = args[0]?.toLowerCase() || 'help';
const SIMULATE = args.includes('--simulate');
const HERE = path.dirname(fileURLToPath(import.meta.url));

function flagValue(name: string): string | undefined {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : undefined;
}

/** First positional argument after the command, skipping --flags and their values. */
function positional(startIndex: number): string | undefined {
  const valueFlags = new Set(['--target', '--steps', '--port', '--app', '--provider', '--key', '--lang']);
  for (let i = startIndex; i < args.length; i++) {
    if (valueFlags.has(args[i])) { i++; continue; }
    if (args[i].startsWith('--')) continue;
    return args[i];
  }
  return undefined;
}

function printResult(res: TaskResult): void {
  const tag = res.simulated ? ' [SIMULATED]' : '';
  const status = res.success ? 'COMPLETED' : res.blocked ? 'BLOCKED' : res.aborted ? 'ABORTED' : 'FAILED';
  console.log(`Result${tag}: ${status} after ${res.iterations} step(s). ${res.message || ''}`.trim());
  if (res.generatedArtifactPath) console.log(`Artifact${tag}: ${res.generatedArtifactPath}`);
}

async function runGoal(goal: string, targetPath: string | undefined, maxSteps: number): Promise<TaskResult> {
  const runtime = await createAgentRuntime({ simulate: SIMULATE, approvalHandler: ttyApprovalHandler, plannerOptions: {
    approveSafetyChecks: async (checks) => askYesNo(`[MCCA Safety] The model provider flagged: ${checks.map(c => c.message || c.code).join('; ')}. Continue?`),
  } });
  if (runtime.simulated) console.log(SIMULATION_BANNER);
  else {
    console.log(`[MCCA] Controlling the REAL ${runtime.os.getPlatform()} desktop with planner: ${runtime.planner?.name ?? 'none'}`);
    console.log(`[MCCA] Emergency stop: press Ctrl+C or create the file ${runtime.killSwitch.getStopFile() ?? mccaPath('STOP')}`);
  }
  runtime.client.onEvent((e) => {
    if (e.eventType === 'ACTION_EXECUTED' || e.eventType === 'HUMAN_APPROVAL_REQUIRED' || e.eventType === 'STARTED') {
      console.log(`  - ${e.description}`);
    }
  });
  return runtime.client.submitTask({
    taskId: `cli-run-${Date.now()}`,
    goal,
    maxIterations: maxSteps,
    environment: 'desktop',
    parameters: targetPath ? { targetPath } : {},
  });
}

function printUsage() {
  console.log(`
================================================================
  MCCA - Mercury Computer Control Agent v${MCCA_VERSION}
================================================================
Usage:
  mcca setup                         # Interactive 30-sec perception & provider setup wizard
  mcca run "<goal>" [--steps N] [--target <path>] [--simulate]
                                     # Let the configured model operate the real desktop
                                     # (--simulate: offline demo on the simulated desktop)
  mcca shell                         # Interactive administrative terminal & REPL
  mcca demo [word|powerpoint]        # Scripted demo on the SIMULATED desktop (no AI, no real OS)
  mcca observe <approve|run|pause|stop|status>  # Multi-screen observational learning mode
  mcca listen                        # Start hands-free bidirectional duplex voice assistant
  mcca mcp [install]                 # Run as Model Context Protocol (MCP) server or install to Claude Desktop
  mcca config                        # Show active configuration settings
  mcca web [--port 3000]             # Serve the web console on 127.0.0.1 only
  mcca audit                         # Verify the signed, persistent audit log
  mcca version                       # Display version info
  mcca help                          # Show this help message

Shortcuts:
  mcca "<goal>"                      # Same as mcca run "<goal>"

Emergency stop during a run: Ctrl+C, or create the file ~/.mcca/STOP
`);
}

async function main() {
  switch (command) {
    case 'help':
    case '--help':
    case '-h':
      printUsage();
      break;

    case 'version':
    case '-v':
    case '--version':
      console.log(`Mercury Computer Control Agent (MCCA) v${MCCA_VERSION}`);
      break;

    case 'setup': {
      const wizard = new SetupWizard();
      // Check for non-interactive flags
      const providerIdx = args.indexOf('--provider');
      const keyIdx = args.indexOf('--key');
      const langIdx = args.indexOf('--lang');

      if (providerIdx !== -1) {
        const provider = args[providerIdx + 1] || 'openrouter';
        const apiKey = keyIdx !== -1 ? args[keyIdx + 1] : undefined;
        const locale = (langIdx !== -1 && args[langIdx + 1] === 'de') ? 'de' : 'en';

        wizard.saveConfig({
          locale,
          provider,
          apiKey,
          model: provider === 'ollama' ? 'llama3.2-vision' : 'anthropic/claude-3.5-sonnet',
          multiSeatEnabled: true,
          piiShielding: true,
          safetyLevel: 'STRICT'
        });
        console.log(`[MCCA Setup] Non-interactive setup complete. Config written to ${wizard.getConfigPath()} and ${wizard.getEnvPath()}`);
      } else {
        await wizard.runInteractiveWizard();
      }
      break;
    }

    case 'config': {
      const wizard = new SetupWizard();
      console.log(`[MCCA Config] Config file: ${wizard.getConfigPath()}`);
      console.log(JSON.stringify(describeConfig(loadConfig()), null, 2));
      break;
    }

    case 'mcp': {
      const sub = args[1]?.toLowerCase();
      if (sub === 'install') {
        const wizard = new SetupWizard();
        const res = wizard.installMcpServer();
        console.log(`[MCCA MCP Install]: ${res.message} ${res.targetFile ? `(${res.targetFile})` : ''}`);
      } else {
        const server = new MCPServer(new MCCAAgent({ simulate: SIMULATE, persistAudit: true }));
        await server.initialize();

        const rl = readline.createInterface({
          input: process.stdin,
          output: process.stdout,
          terminal: false
        });

        rl.on('line', async (line) => {
          if (!line.trim()) return;
          try {
            // handleJsonRpc parses the raw line and returns a serialized JSON-RPC response
            const resp = await server.handleJsonRpc(line.trim());
            if (resp) process.stdout.write(resp + '\n');
          } catch (err: any) {
            process.stdout.write(JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32603, message: err.message }
            }) + '\n');
          }
        });
      }
      break;
    }

    case 'listen': {
      console.log('[MCCA Voice] Initializing bidirectional duplex voice assistant...');
      const agent = new MCCAAgent({ simulate: SIMULATE, persistAudit: true });
      await agent.initialize();
      // Bridge signature is (stt?, tts?, config); default engines are used here.
      const bridge = new ConversationalVoiceBridge(undefined, undefined, { wakeWordRequired: true });
      bridge.onUserCommand(async (command) => {
        const res = await agent.submitTask({
          taskId: `voice-${Date.now()}`,
          goal: command,
          maxIterations: 12,
          environment: 'desktop'
        });
        return res.success ? `Done: ${command}` : `I could not complete: ${command}`;
      });
      bridge.getSTT().startListening();
      console.log('[MCCA Voice] Listening. Say "Mercury, <goal>". Press Ctrl+C to stop.');
      break;
    }

    case 'shell': {
      const shell = new MCCAShell({ simulate: SIMULATE, persistAudit: true });
      await shell.startInteractiveREPL();
      break;
    }

    case 'observe': {
      const sub = args[1]?.toLowerCase() || 'status';
      const obs = new ObservationalLearningEngine();
      if (sub === 'approve') {
        obs.grantApproval();
        console.log('[MCCA Observational Learning] User approval GRANTED. Ready to observe multi-screen desktop.');
      } else if (sub === 'run' || sub === 'play') {
        obs.grantApproval();
        const res = obs.clickRun();
        console.log(`[MCCA Observational Learning] Mini Dialog: [RUN] -> ${res.message}`);
      } else if (sub === 'pause') {
        obs.grantApproval();
        obs.clickRun();
        const res = obs.clickPause();
        console.log(`[MCCA Observational Learning] Mini Dialog: [PAUSE] -> ${res.message}`);
      } else if (sub === 'stop') {
        obs.grantApproval();
        obs.clickRun();
        const res = await obs.clickStop();
        console.log(`[MCCA Observational Learning] Mini Dialog: [STOP] -> ${res.message}`);
      } else {
        const state = obs.getDialogState();
        console.log(`[MCCA Observational Learning] Mini Dialog Status:`);
        console.log(`  Mode: ${state.mode} | Approval: ${state.approvalStatus}`);
        console.log(`  Connected Monitors: ${state.activeDisplays.map(d => `${d.name} (${d.resolution})`).join(', ')}`);
        console.log(`  Controls: mcca observe approve | mcca observe run | mcca observe pause | mcca observe stop`);
      }
      break;
    }

    case 'demo': {
      const app = (positional(1) || flagValue('--app') || 'word').toLowerCase();
      const isDeck = app === 'powerpoint';
      const runtime = await createAgentRuntime({ simulate: true });
      console.log(SIMULATION_BANNER);
      const targetPath = defaultDocumentPath(isDeck ? 'mydeck.pptx' : 'mybusinessletter.docx');
      const res = await runtime.client.submitTask({
        taskId: `cli-demo-${Date.now()}`,
        goal: `Create ${isDeck ? 'PowerPoint presentation' : 'Word document'} and save to ${targetPath}`,
        maxIterations: 10,
        environment: 'desktop',
        parameters: { targetPath }
      });
      printResult(res);
      break;
    }

    case 'run':
    default: {
      // mcca run "goal"  or  mcca "goal"
      const goal = command === 'run' ? positional(1) : positional(0);
      if (!goal) {
        console.error('Error: Please provide a goal in quotes, e.g. mcca run "Open the calculator"');
        process.exit(1);
      }
      const steps = Math.max(1, Math.min(200, parseInt(flagValue('--steps') || '25', 10) || 25));
      const res = await runGoal(goal, flagValue('--target'), steps);
      printResult(res);
      process.exitCode = res.success ? 0 : 2;
      break;
    }

    case 'web': {
      let port = 3000;
      const portIdx = args.indexOf('--port');
      if (portIdx !== -1 && args[portIdx + 1]) {
        port = parseInt(args[portIdx + 1], 10) || 3000;
      }

      const htmlPath = path.join(HERE, '..', 'web', 'index.html');

      const server = http.createServer((req, res) => {
        if (fs.existsSync(htmlPath)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(fs.readFileSync(htmlPath));
        } else {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Web UI not found. Build web/index.html first.');
        }
      });

      // Bound to loopback only: the console must not be reachable from other machines.
      server.listen(port, '127.0.0.1', () => {
        console.log(`MCCA Web Console ready at http://127.0.0.1:${port} (local only)`);
        console.log('Press Ctrl+C to stop.');
      });
      break;
    }

    case 'audit': {
      const audit = AuditLogger.persistent();
      const report = audit.verifyLog();
      console.log(`[MCCA Audit] Log: ${report.file ?? '(in-memory only)'}`);
      console.log(`[MCCA Audit] Entries: ${report.entries} | Hash chain + Ed25519 signatures: ${report.ok ? 'PASS' : 'FAIL'}${report.error ? ` (${report.error})` : ''}`);
      process.exitCode = report.ok ? 0 : 3;
      break;
    }
  }
}

main().catch(err => {
  if (err?.name === 'OSControllerUnavailableError' || err?.name === 'PlannerError') {
    console.error(`[MCCA] ${err.message}`);
  } else {
    console.error('[MCCA CLI Error]:', process.env.MCCA_DEBUG ? err : err?.message || err);
  }
  process.exit(1);
});
