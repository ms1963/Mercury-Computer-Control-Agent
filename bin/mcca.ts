#!/usr/bin/env node
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import * as readline from 'node:readline';
import { ObservationalLearningEngine } from '../src/learning/observation/ObservationalLearningEngine.ts';
import { MCCAShell } from '../src/cli/MCCAShell.ts';
import { SetupWizard } from '../src/cli/SetupWizard.ts';
import { VirtualOSController } from '../src/os/VirtualOSController.ts';
import { ScreenCapturer } from '../src/perception/ScreenCapturer.ts';
import { VisualGrounder, DefaultVLMProvider } from '../src/perception/VisualGrounder.ts';
import { ActionValidator } from '../src/safety/ActionValidator.ts';
import { EmergencyKillSwitch } from '../src/safety/EmergencyKillSwitch.ts';
import { AuditLogger } from '../src/safety/AuditLogger.ts';
import { ExecutionLoop } from '../src/orchestrator/ExecutionLoop.ts';
import { MercuryAgentClient } from '../src/integration/MercuryAgentClient.ts';
import { MCPServer } from '../src/mcp/MCPServer.ts';
import { MCCAAgent } from '../src/agent/MCCAAgent.ts';
import { ConversationalVoiceBridge } from '../src/voice/ConversationalVoiceBridge.ts';

const args = process.argv.slice(2);
const command = args[0]?.toLowerCase() || 'help';

function printUsage() {
  console.log(`
================================================================
  MCCA — Mercury Computer Control Agent (CLI) 💠
================================================================
Usage:
  mcca setup                         # Interactive 30-sec perception & provider setup wizard
  mcca run "<goal>" [--target <path>] # Execute an autonomous desktop workflow
  mcca shell                         # Interactive administrative terminal & REPL
  mcca demo [--app word|powerpoint]  # Run automated desktop demonstration
  mcca observe <approve|run|pause|stop|status>  # Multi-screen observational learning mode
  mcca listen                        # Start hands-free bidirectional duplex voice assistant
  mcca mcp [install]                 # Run as Model Context Protocol (MCP) server or install to Claude Desktop
  mcca config                        # Show active configuration settings
  mcca web [--port 3000]             # Launch embedded web dashboard & live visualizer
  mcca audit                         # Verify cryptographic SHA-256 Merkle audit ledger
  mcca version                       # Display version info
  mcca help                          # Show this help message

Shortcuts:
  mcca "<goal>"                      # Directly execute a desktop goal without typing 'run'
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
      {
        const pkgPath = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'package.json');
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        console.log(`Mercury Computer Control Agent (MCCA) v${pkg.version}`);
      }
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
      console.log(`[MCCA Config] Config path: ${wizard.getConfigPath()}`);
      console.log(JSON.stringify(wizard.loadConfig(), null, 2));
      break;
    }

    case 'mcp': {
      const sub = args[1]?.toLowerCase();
      if (sub === 'install') {
        const wizard = new SetupWizard();
        const res = wizard.installMcpServer();
        console.log(`[MCCA MCP Install]: ${res.message} ${res.targetFile ? `(${res.targetFile})` : ''}`);
      } else {
        const server = new MCPServer(new MCCAAgent());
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
      const agent = new MCCAAgent();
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
      console.log('💠 Hands-free voice assistant listening. Say "Mercury, open Word and draft report"...');
      break;
    }

    case 'shell': {
      const shell = new MCCAShell();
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
      const app = args[1] || 'Word';
      console.log(`[MCCA CLI] Executing automated demonstration for: ${app}...`);
      const os = new VirtualOSController();
      await os.initialize();
      const loop = new ExecutionLoop(
        os,
        new VisualGrounder(new DefaultVLMProvider()),
        new ScreenCapturer(os),
        new ActionValidator(),
        new EmergencyKillSwitch(),
        new AuditLogger()
      );
      const client = new MercuryAgentClient(loop);

      const targetPath = app.toLowerCase() === 'powerpoint'
        ? '/home/michael/documents/mydeck.pptx'
        : '/home/michael/documents/mybusinessletter.docx';

      const res = await client.submitTask({
        taskId: `cli-demo-${Date.now()}`,
        goal: `Create ${app} document and save to ${targetPath}`,
        maxIterations: 10,
        environment: 'desktop',
        parameters: { targetPath }
      });

      console.log(`Status: ${res.success ? 'SUCCESS' : 'FAILED'} | Iterations: ${res.iterations} | Target: ${res.generatedArtifactPath}`);
      break;
    }

    case 'run':
    default: {
      // If user typed: mcca run "goal" OR directly mcca "goal"
      const goal = (command === 'run') ? args[1] : args[0];
      if (!goal || goal === 'run') {
        console.error('Error: Please provide a goal in quotes. E.g. mcca run "Create presentation" or mcca "Open calc"');
        process.exit(1);
      }

      let targetPath = '/home/michael/documents/output.docx';
      const targetIdx = args.indexOf('--target');
      if (targetIdx !== -1 && args[targetIdx + 1]) {
        targetPath = args[targetIdx + 1];
      }

      console.log(`[MCCA CLI] Running task: "${goal}" -> ${targetPath}`);
      const os = new VirtualOSController();
      await os.initialize();
      const loop = new ExecutionLoop(
        os,
        new VisualGrounder(new DefaultVLMProvider()),
        new ScreenCapturer(os),
        new ActionValidator(),
        new EmergencyKillSwitch(),
        new AuditLogger()
      );
      const client = new MercuryAgentClient(loop);

      const res = await client.submitTask({
        taskId: `cli-run-${Date.now()}`,
        goal,
        maxIterations: 12,
        environment: 'desktop',
        parameters: { targetPath }
      });

      console.log(`Result: ${res.success ? 'COMPLETED' : 'FAILED'} in ${res.iterations} iterations. Artifact: ${res.generatedArtifactPath}`);
      break;
    }

    case 'web': {
      let port = 3000;
      const portIdx = args.indexOf('--port');
      if (portIdx !== -1 && args[portIdx + 1]) {
        port = parseInt(args[portIdx + 1], 10) || 3000;
      }

      const htmlPath = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'web', 'index.html');
      console.log(`[MCCA Web] Serving MCCA Control Console on http://localhost:${port}...`);

      const server = http.createServer((req, res) => {
        if (fs.existsSync(htmlPath)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(fs.readFileSync(htmlPath));
        } else {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Web UI not found. Build web/index.html first.');
        }
      });

      server.listen(port, () => {
        console.log(`MCCA Web Console ready at http://localhost:${port}`);
        console.log('Press Ctrl+C to stop.');
      });
      break;
    }

    case 'audit': {
      const audit = new AuditLogger();
      console.log(`[MCCA Audit] Verified Merkle Integrity: ${audit.verifyIntegrity() ? 'PASS' : 'FAIL'}`);
      break;
    }
  }
}

main().catch(err => {
  console.error('[MCCA CLI Error]:', err);
  process.exit(1);
});
