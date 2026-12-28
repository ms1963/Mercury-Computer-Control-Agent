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

fs.rmSync(home, { recursive: true, force: true });
console.log('SMOKE PASSED');
process.exit(0);
