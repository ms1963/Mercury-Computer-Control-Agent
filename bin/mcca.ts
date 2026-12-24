#!/usr/bin/env node
import { MCCA_VERSION } from '../src/version.ts';
import { CliArgs } from '../src/cli/commands/CliArgs.ts';
import { cmdRun, cmdDemo, cmdShell } from '../src/cli/commands/run.ts';
import { cmdSetup, cmdConfig } from '../src/cli/commands/setup.ts';
import { cmdMcp } from '../src/cli/commands/mcp.ts';
import { cmdListen } from '../src/cli/commands/listen.ts';
import { cmdWeb } from '../src/cli/commands/web.ts';
import { cmdAudit } from '../src/cli/commands/audit.ts';
import { cmdObserve } from '../src/cli/commands/observe.ts';

function printUsage(): void {
  console.log(`
================================================================
  MCCA - Mercury Computer Control Agent v${MCCA_VERSION}
================================================================
Usage:
  mcca setup                         # Interactive provider setup wizard (writes ~/.mcca/config.json + .env)
  mcca run "<goal>" [--steps N] [--target <path>] [--simulate]
                                     # Let the configured model operate the real desktop
                                     # (--simulate: offline demo on the simulated desktop)
  mcca shell                         # Interactive administrative terminal & REPL
  mcca demo [--steps N]              # REAL demo: the model opens a calculator and computes 6*7 on your desktop
  mcca demo --simulate [word|powerpoint]  # Scripted offline demo on the SIMULATED desktop (no AI, no real OS)
  mcca observe [record ["name"]]     # Record your own mouse/keyboard demonstration (Linux/X11, asks for consent)
  mcca observe list | show <id> | replay <id>   # Learned procedures (replay runs through the safety guardrails)
  mcca listen [--no-wake-word]       # Voice commands: microphone + Whisper-compatible STT
                                     # (needs MCCA_STT_API_KEY or OPENAI_API_KEY, and arecord/sox/ffmpeg)
  mcca mcp [install]                 # Run as Model Context Protocol (MCP) server or install to Claude Desktop
  mcca config                        # Show active configuration settings
  mcca web [--port 3000]             # Operator console + /metrics on 127.0.0.1 only (token-protected API)
  mcca audit                         # Verify the signed, persistent audit log
  mcca version                       # Display version info
  mcca help                          # Show this help message

Shortcuts:
  mcca "<goal>"                      # Same as mcca run "<goal>"

Emergency stop during a run: Ctrl+C, or create the file ~/.mcca/STOP
`);
}

async function main(): Promise<void> {
  const cli = new CliArgs(process.argv.slice(2));
  switch (cli.command) {
    case 'help':
    case '--help':
    case '-h':
      return printUsage();
    case 'version':
    case '-v':
    case '--version':
      console.log(`Mercury Computer Control Agent (MCCA) v${MCCA_VERSION}`);
      return;
    case 'setup':
      return cmdSetup(cli);
    case 'config':
      return cmdConfig();
    case 'mcp':
      return cmdMcp(cli);
    case 'listen':
      return cmdListen(cli);
    case 'shell':
      return cmdShell(cli);
    case 'observe':
      return cmdObserve(cli);
    case 'demo':
      return cmdDemo(cli);
    case 'web':
      return cmdWeb(cli);
    case 'audit':
      return cmdAudit();
    case 'run':
    default:
      return cmdRun(cli);
  }
}

main().catch((err) => {
  if (err?.name === 'OSControllerUnavailableError' || err?.name === 'PlannerError') {
    console.error(`[MCCA] ${err.message}`);
  } else {
    console.error('[MCCA CLI Error]:', process.env.MCCA_DEBUG ? err : err?.message || err);
  }
  process.exit(1);
});
