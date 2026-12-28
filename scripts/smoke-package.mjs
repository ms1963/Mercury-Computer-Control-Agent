#!/usr/bin/env node
// Smoke test for an installed MCCA (npm install -g, npx or the one-line installer), used by CI:
//   node scripts/smoke-package.mjs <mcca command or launcher path>
// Checks: help, version, doctor --no-model, the web console serving both pages, and the MCP server answering
// "initialize". Runs with an empty MCCA_HOME so no user settings are read or changed. No model is called.
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const cmd = process.argv[2] || 'mcca';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcca-smoke-'));
const env = { ...process.env, MCCA_HOME: home };
for (const k of Object.keys(env)) if (/^MCCA_(LLM_|VLM_|API_KEY|PROVIDER|MODEL)|_API_KEY$/.test(k)) delete env[k];
// npm's global bin on Windows is a .cmd script, which only starts through a shell.
const shell = process.platform === 'win32';
const quoted = shell && /\s/.test(cmd) ? `"${cmd}"` : cmd;

function run(args, opts = {}) {
  const r = spawnSync(quoted, args, { env, encoding: 'utf8', shell, timeout: 120000, ...opts });
  if (r.error) throw r.error;
  return r;
}
function check(ok, what, detail = '') {
  if (!ok) {
    console.error(`FAIL ${what}${detail ? `\n${detail}` : ''}`);
    process.exit(1);
  }
  console.log(`ok   ${what}`);
}

const help = run(['help']);
check(help.status === 0 && /mcca start/.test(help.stdout), 'mcca help lists "mcca start"', help.stdout + help.stderr);

const version = run(['version']);
check(version.status === 0 && /MCCA\) v\d+\.\d+\.\d+/.test(version.stdout), `mcca version: ${version.stdout.trim()}`, version.stderr);

const doctor = run(['doctor', '--no-model', '--json']);
let report = null;
try {
  report = JSON.parse(doctor.stdout);
} catch {}
const model = report?.checks?.find((c) => c.name.startsWith('Model'));
check(model?.status === 'warn', `mcca doctor --no-model ran ${report?.checks?.length ?? 0} checks (exit ${doctor.status})`, doctor.stdout + doctor.stderr);
const failed = report.checks.filter((c) => c.status === 'fail').map((c) => `${c.name}: ${c.detail}`);
if (failed.length) console.log(`     (failed checks on this machine: ${failed.join('; ')})`);
const install = report.checks.find((c) => c.name === 'Installation');
console.log(`     installation: ${install?.detail ?? 'not reported'}`);
// MCCA_SMOKE_EXPECT_INSTALL=homebrew|winget|npm|installer|...: the install channel MCCA must detect (CI sets it per job).
const LABELS = { source: 'source checkout', npm: 'npm package', npx: 'npx', installer: 'one-line installer', homebrew: 'Homebrew', winget: 'winget', 'windows-portable': 'Windows portable zip' };
const expected = process.env.MCCA_SMOKE_EXPECT_INSTALL;
if (expected) check(!!install?.detail.startsWith(LABELS[expected] ?? expected), `MCCA detects its installation as ${expected}`, install?.detail);

// Web console: both pages are served on 127.0.0.1.
const port = 3900 + Math.floor(Math.random() * 90);
const web = spawn(quoted, ['web', '--port', String(port)], { env, shell, stdio: ['ignore', 'pipe', 'pipe'] });
let webLog = '';
web.stdout.on('data', (d) => (webLog += d));
web.stderr.on('data', (d) => (webLog += d));
let index = '';
for (let i = 0; i < 100 && !index; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/`);
    if (r.ok) index = await r.text();
  } catch {}
  if (!index) await new Promise((r) => setTimeout(r, 300));
}
check(/MCCA/.test(index), 'mcca web serves the console page', webLog);
const start = await (await fetch(`http://127.0.0.1:${port}/start`)).text();
check(/X-MCCA-Token/.test(start), 'mcca web serves the guided setup page (/start)');
const api = await fetch(`http://127.0.0.1:${port}/api/status`);
check(api.status === 401, 'the API refuses requests without the token');
if (shell) spawnSync('taskkill', ['/pid', String(web.pid), '/T', '/F'], { stdio: 'ignore' });
else web.kill();

// MCP server: answers initialize on stdio and exits when stdin closes.
const init = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } })}\n`;
const mcp = run(['mcp'], { input: init, timeout: 60000 });
const reply = mcp.stdout.split(/\r?\n/).find((l) => l.includes('"id":1'));
check(!!reply && /"serverInfo"/.test(reply), 'mcca mcp answers initialize', mcp.stdout + mcp.stderr);

// mcca mcp install (into a throw-away home folder): the configured command must exist, survive upgrades and really start the server.
const fakeHome = path.join(home, 'home');
const appData = path.join(fakeHome, 'AppData', 'Roaming');
fs.mkdirSync(appData, { recursive: true });
const homeEnv = { ...env, HOME: fakeHome, USERPROFILE: fakeHome, APPDATA: appData };
const inst = run(['mcp', 'install'], { env: homeEnv });
const cfgFile =
  process.platform === 'darwin'
    ? path.join(fakeHome, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
    : process.platform === 'win32'
      ? path.join(appData, 'Claude', 'claude_desktop_config.json')
      : path.join(fakeHome, '.config', 'Claude', 'claude_desktop_config.json');
check(inst.status === 0 && fs.existsSync(cfgFile), 'mcca mcp install writes the Claude Desktop configuration', inst.stdout + inst.stderr);
const server = JSON.parse(fs.readFileSync(cfgFile, 'utf8')).mcpServers?.mcca;
console.log(`     MCP command: ${JSON.stringify(server)}`);
const viaNpx = server && (server.command === 'npx' || (server.command === 'cmd' && server.args.includes('npx')));
if (server && !viaNpx) {
  const program = server.command === 'cmd' ? server.args[1] : server.command;
  check(fs.existsSync(program), `the configured MCP program exists (${program})`);
  check(!/[\\/]Cellar[\\/]/.test(JSON.stringify(server)), 'the MCP configuration contains no versioned Homebrew Cellar path');
  // Started exactly as Claude Desktop does: no shell, a minimal environment.
  const direct = spawnSync(server.command, server.args, { env: { ...homeEnv, PATH: process.platform === 'win32' ? process.env.SystemRoot + '\\System32' : '/usr/bin:/bin' }, input: init, encoding: 'utf8', timeout: 60000 });
  const directReply = (direct.stdout ?? '').split(/\r?\n/).find((l) => l.includes('"id":1'));
  check(!!directReply && /"serverInfo"/.test(directReply), 'the configured MCP command answers initialize without a shell or PATH', `${direct.error ?? ''}${direct.stdout}${direct.stderr}`);
}

fs.rmSync(home, { recursive: true, force: true });
console.log('SMOKE PASSED');
process.exit(0);
