#!/usr/bin/env node
import { MCCA_VERSION } from '../src/version.ts';
import { CliArgs } from '../src/cli/commands/CliArgs.ts';
import { cmdRun, cmdDemo, cmdShell } from '../src/cli/commands/run.ts';
import { cmdGuide } from '../src/cli/commands/guide.ts';
import { cmdSetup, cmdConfig } from '../src/cli/commands/setup.ts';
import { cmdMcp } from '../src/cli/commands/mcp.ts';
import { cmdListen } from '../src/cli/commands/listen.ts';
import { cmdWeb } from '../src/cli/commands/web.ts';
import { cmdAudit } from '../src/cli/commands/audit.ts';
import { cmdObserve } from '../src/cli/commands/observe.ts';
import { cmdDoctor } from '../src/cli/commands/doctor.ts';
import { cmdStart, isConfigured, START_HINT } from '../src/cli/commands/start.ts';
import { closestCommand } from '../src/cli/commands/suggest.ts';

function printUsage(): void {
  console.log(`
================================================================
  MCCA - Mercury Computer Control Agent v${MCCA_VERSION}
================================================================
New here? Run "mcca start": a page in your browser guides you through choosing an AI model,
checking permissions and a first real test task.

Usage:
  mcca start [--port 3000] [--no-browser]
                                     # Guided first run in the browser (provider, key, model test, permissions, test task)
  mcca setup                         # Interactive provider setup wizard (writes ~/.mcca/config.json + .env)
  mcca setup --provider P [--key K] [--model M] [--base-url U] [--lang en|de]   # Non-interactive setup
  mcca doctor [--online|--no-model]  # Check desktop access, tools and configuration (--online: test the model; --no-model: skip it, e.g. in CI)
  mcca run "<goal>" [--steps N] [--target <path>]
                                     # Let the configured model operate the real desktop
  mcca guide "<goal>" [--steps N] [--timeout S]
                                     # On-screen guidance: MCCA highlights each step, YOU click and type
                                     # (n + Enter = next, r = repeat, q = quit; --timeout: seconds per step)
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

/** Goals need a model: without one, say how to set it up instead of starting the agent. */
function needsModel(): boolean {
  if (isConfigured()) return true;
  console.error(START_HINT);
  process.exitCode = 1;
  return false;
}

async function main(): Promise<void> {
  const cli = new CliArgs(process.argv.slice(2));
  if (cli.simulate && cli.command !== 'demo') {
    console.error('--simulate is only available for "mcca demo". Every other command works on the real desktop.');
    process.exitCode = 1;
    return;
  }
  switch (cli.command) {
    case 'help':
    case '--help':
    case '-h':
      printUsage();
      // Plain "mcca" on a fresh install: point beginners to the guided setup.
      if (cli.args.length === 0 && !isConfigured()) console.log(`${START_HINT}\n`);
      return;
    case 'start':
      return cmdStart(cli);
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
      return cmdShell();
    case 'observe':
      return cmdObserve(cli);
    case 'demo':
      if (!cli.simulate && !needsModel()) return;
      return cmdDemo(cli);
    case 'web':
      return cmdWeb(cli);
    case 'audit':
      return cmdAudit();
    case 'doctor':
      return cmdDoctor(cli);
    case 'run':
      if (!needsModel()) return;
      return cmdRun(cli);
    case 'guide':
      if (!needsModel()) return;
      return cmdGuide(cli);
    default: {
      // Only a quoted sentence is a goal; a single unknown word is a typo and must not start the agent.
      if (/\s/.test(cli.args[0])) return needsModel() ? cmdRun(cli) : undefined;
      const hint = closestCommand(cli.command);
      console.error(`Unknown command "${cli.args[0]}".${hint ? ` Did you mean "mcca ${hint}"?` : ''} Run "mcca help" for all commands, or mcca run "<goal>".`);
      process.exitCode = 1;
    }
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
