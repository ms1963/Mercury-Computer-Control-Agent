#!/usr/bin/env node
import { ObservationalLearningEngine } from '../src/learning/observation/ObservationalLearningEngine.ts';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import { MCCAShell } from '../src/cli/MCCAShell.ts';
import { VirtualOSController } from '../src/os/VirtualOSController.ts';
import { ScreenCapturer } from '../src/perception/ScreenCapturer.ts';
import { VisualGrounder, DefaultVLMProvider } from '../src/perception/VisualGrounder.ts';
import { ActionValidator } from '../src/safety/ActionValidator.ts';
import { EmergencyKillSwitch } from '../src/safety/EmergencyKillSwitch.ts';
import { AuditLogger } from '../src/safety/AuditLogger.ts';
import { ExecutionLoop } from '../src/orchestrator/ExecutionLoop.ts';
import { MercuryAgentClient } from '../src/integration/MercuryAgentClient.ts';

const args = process.argv.slice(2);
const command = args[0]?.toLowerCase() || 'help';

function printUsage() {
  console.log(`
================================================================
  MCCA — Mercury Computer Control Agent (CLI)
================================================================
Usage:
  mcca run "<goal>" [--target <path>] [--steps <n>]
  mcca demo [--app word|powerpoint]
  mcca observe <approve|run|pause|stop|status>
  mcca shell
  mcca rag <ingest|query> <args...>
  mcca audit
  mcca web [--port 3000]
  mcca help
`);
}

async function main() {
  switch (command) {
    case 'help':
    case '--help':
    case '-h':
      printUsage();
      break;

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

    case 'run': {
      const goal = args[1];
      if (!goal) {
        console.error('Error: Please provide a goal in quotes. E.g. mcca run "Create presentation"');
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

    default:
      console.log(`Unknown command "${command}".`);
      printUsage();
      process.exit(1);
  }
}

main().catch(err => {
  console.error('[MCCA CLI Error]:', err);
  process.exit(1);
});
