import { describe, test, before, after } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { isNpxCachePath, layoutFor, mcpLaunchCommand, STRIP_TYPES_FLAGS, type InstallLayout } from '../../src/runtime/InstallLayout.ts';
import { SetupWizard } from '../../src/cli/SetupWizard.ts';
import {
  checkPermissions,
  explainModelError,
  providerChoices,
  redactSecret,
  saveSetup,
  SetupInputError,
  setupState,
  START_PROVIDERS,
  testModelConnection,
} from '../../src/setup/FirstRun.ts';
import { findMissingLinuxTools, installCommand, TK_PACKAGES, WAYLAND_TOOLS, X11_TOOLS, type PackageManager } from '../../src/setup/LinuxTools.ts';
import { loadConfig, modelEnvOverrides, reloadUserEnv, type ResolvedConfig } from '../../src/config/ConfigLoader.ts';
import { PROVIDER_PRESETS } from '../../src/config/ProviderPresets.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mcca-firstrun-${name}-`));

/** Every environment variable that could make a test depend on the developer's own provider setup. */
function allModelEnvNames(): string[] {
  const names = new Set(['MCCA_LLM_PROVIDER', 'MCCA_VLM_PROVIDER', 'MCCA_LLM_API_KEY', 'MCCA_LLM_BASE_URL', 'MCCA_LLM_MODEL', 'MCCA_AGENT_MODE']);
  for (const p of Object.values(PROVIDER_PRESETS)) for (const k of p.keyEnv) names.add(k);
  return [...names];
}

/** Isolated MCCA_HOME without any provider variables; restores everything afterwards. */
function isolatedHome(name: string) {
  const home = tmp(name);
  const saved: Record<string, string | undefined> = {};
  return {
    home,
    enter() {
      for (const k of [...allModelEnvNames(), 'MCCA_HOME']) {
        saved[k] = process.env[k];
        delete process.env[k];
      }
      process.env.MCCA_HOME = home;
      reloadUserEnv(path.join(home, '.env'));
    },
    leave() {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      reloadUserEnv();
    },
  };
}

const fakeLayout = (over: Partial<InstallLayout>): InstallLayout => ({
  root: '/opt/mcca',
  compiled: true,
  entry: '/opt/mcca/bin/mcca.js',
  nodeFlags: [],
  ephemeral: false,
  ...over,
});

describe('Install layout (source checkout, compiled package, npx cache)', () => {
  test('a .ts module means the source checkout with strip-types flags', () => {
    const l = layoutFor(pathToFileURL(path.join(ROOT, 'src', 'runtime', 'InstallLayout.ts')).href);
    assert.strictEqual(l.root, ROOT);
    assert.strictEqual(l.compiled, false);
    assert.strictEqual(l.entry, path.join(ROOT, 'bin', 'mcca.ts'));
    assert.deepStrictEqual(l.nodeFlags, STRIP_TYPES_FLAGS);
    assert.strictEqual(l.ephemeral, false);
  });

  test('a .js module means the compiled package without flags', () => {
    const root = path.join(os.tmpdir(), 'lib', 'node_modules', 'mcca');
    const l = layoutFor(pathToFileURL(path.join(root, 'src', 'runtime', 'InstallLayout.js')).href);
    assert.strictEqual(l.root, root);
    assert.strictEqual(l.compiled, true);
    assert.strictEqual(l.entry, path.join(root, 'bin', 'mcca.js'));
    assert.deepStrictEqual(l.nodeFlags, []);
  });

  test('npx cache paths are recognised on POSIX and Windows', () => {
    assert.ok(isNpxCachePath('/home/a/.npm/_npx/0123abcd/node_modules/mcca'));
    assert.ok(isNpxCachePath('C:\\Users\\a\\AppData\\Local\\npm-cache\\_npx\\0123\\node_modules\\mcca'));
    assert.ok(!isNpxCachePath('/usr/local/lib/node_modules/mcca'));
    assert.ok(!isNpxCachePath('/home/a/.mcca/app/0.9.0'));
  });

  test('MCP launch command: plain node for the package, flags for the source, npx for the temporary cache', () => {
    const pkg = mcpLaunchCommand(fakeLayout({}), '0.9.0', 'linux', '/usr/bin/node');
    assert.deepStrictEqual(pkg, { command: '/usr/bin/node', args: ['/opt/mcca/bin/mcca.js', 'mcp'] });

    const src = mcpLaunchCommand(fakeLayout({ compiled: false, entry: '/src/bin/mcca.ts', nodeFlags: [...STRIP_TYPES_FLAGS] }), '0.9.0', 'darwin', '/n');
    assert.deepStrictEqual(src.args, [...STRIP_TYPES_FLAGS, '/src/bin/mcca.ts', 'mcp']);
    assert.strictEqual(src.note, undefined);

    const npx = mcpLaunchCommand(fakeLayout({ ephemeral: true }), '0.9.0', 'linux', '/n');
    assert.deepStrictEqual({ c: npx.command, a: npx.args }, { c: 'npx', a: ['-y', '@ms1963/mcca@0.9.0', 'mcp'] });
    assert.match(npx.note ?? '', /npm install -g @ms1963\/mcca/);

    const win = mcpLaunchCommand(fakeLayout({ ephemeral: true }), '0.9.0', 'win32', 'C:\\node.exe');
    assert.deepStrictEqual({ c: win.command, a: win.args }, { c: 'cmd', a: ['/c', 'npx', '-y', '@ms1963/mcca@0.9.0', 'mcp'] });
  });

  test('SetupWizard writes the right MCP command for each layout and never a temporary path', async () => {
    const dir = tmp('mcp');
    const target = path.join(dir, 'claude_desktop_config.json');
    fs.writeFileSync(target, JSON.stringify({ mcpServers: { other: { command: 'x' } } }));

    const pkg = await new SetupWizard(dir, fakeLayout({})).installMcpServer(target);
    assert.ok(pkg.success, pkg.message);
    let cfg = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.strictEqual(cfg.mcpServers.mcca.command, process.execPath);
    assert.deepStrictEqual(cfg.mcpServers.mcca.args, ['/opt/mcca/bin/mcca.js', 'mcp']);
    assert.deepStrictEqual(cfg.mcpServers.other, { command: 'x' }, 'other MCP servers are kept');

    const cache = '/home/a/.npm/_npx/abc/node_modules/mcca';
    const viaNpx = await new SetupWizard(dir, fakeLayout({ root: cache, entry: `${cache}/bin/mcca.js`, ephemeral: true })).installMcpServer(target);
    assert.ok(viaNpx.success);
    assert.match(viaNpx.message, /npx -y @ms1963\/mcca@/);
    cfg = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.ok(!JSON.stringify(cfg.mcpServers.mcca).includes('_npx'), 'the npx cache path must not be written');
    assert.ok(cfg.mcpServers.mcca.args.includes('mcp'));
  });
});

describe('Guided first run: saving the provider', () => {
  const h = isolatedHome('save');
  before(() => h.enter());
  after(() => h.leave());

  test('the provider list starts with OpenRouter and includes local providers without a key', () => {
    const list = providerChoices();
    assert.deepStrictEqual(list.map((p) => p.id), [...START_PROVIDERS]);
    const ollama = list.find((p) => p.id === 'ollama');
    assert.ok(ollama?.local && !ollama.keyRequired && ollama.keyPage === null);
    assert.ok(list.find((p) => p.id === 'openrouter')?.keyPage?.startsWith('https://'));
  });

  test('input is validated with plain-language messages', () => {
    const w = new SetupWizard(h.home);
    assert.throws(() => saveSetup({}, w), (e: Error) => e instanceof SetupInputError && /Choose a provider/.test(e.message));
    assert.throws(() => saveSetup({ provider: 'nope' }, w), /Unknown provider/);
    assert.throws(() => saveSetup({ provider: 'openrouter' }, w), /needs an API key/);
    assert.throws(() => saveSetup({ provider: 'openrouter', apiKey: 'sk-or has space' }, w), /spaces or line breaks/);
    assert.throws(() => saveSetup({ provider: 'openrouter', apiKey: 'sk-or-1\nMCCA_X=1' }, w), /spaces or line breaks/);
    assert.throws(() => saveSetup({ provider: 'openrouter', apiKey: 'short' }, w), /too short/);
    assert.throws(() => saveSetup({ provider: 'openrouter', apiKey: 42 }, w), /must be text/);
    assert.throws(() => saveSetup({ provider: 'ollama', baseUrl: 'ftp://x' }, w), /http:\/\//);
    assert.ok(!fs.existsSync(path.join(h.home, 'config.json')), 'nothing is written for invalid input');
  });

  test('a key is stored like "mcca setup" (0600), loaded into this process and never returned', () => {
    const w = new SetupWizard(h.home);
    const key = 'sk-or-v1-testkeyvalue0123456789';
    const state = saveSetup({ provider: 'openrouter', apiKey: key, model: 'openai/gpt-test' }, w);
    assert.strictEqual(state.configured, true);
    assert.strictEqual(state.provider, 'openrouter');
    assert.strictEqual(state.model, 'openai/gpt-test');
    assert.strictEqual(state.apiKeySet, true);
    assert.ok(!JSON.stringify(state).includes(key), 'the state must not contain the key');
    assert.ok(!JSON.stringify(state).includes(key.slice(-8)), 'not even a part of it');
    const env = fs.readFileSync(path.join(h.home, '.env'), 'utf8');
    assert.match(env, /MCCA_LLM_API_KEY=sk-or-v1-testkeyvalue0123456789/);
    if (process.platform !== 'win32') {
      for (const f of ['config.json', '.env']) assert.strictEqual(fs.statSync(path.join(h.home, f)).mode & 0o777, 0o600, f);
    }
    assert.strictEqual(loadConfig().apiKey, key, 'the running process uses the new key without a restart');
  });

  test('an empty key keeps the saved key of the same provider; another provider needs its own', () => {
    const w = new SetupWizard(h.home);
    const state = saveSetup({ provider: 'openrouter', apiKey: '' }, w);
    assert.strictEqual(state.apiKeySet, true);
    assert.match(fs.readFileSync(path.join(h.home, '.env'), 'utf8'), /MCCA_LLM_API_KEY=sk-or-v1-testkeyvalue/);
    assert.throws(() => saveSetup({ provider: 'anthropic', apiKey: '' }, w), /Anthropic|needs an API key/);
  });

  test('a local provider (Ollama) needs no key and gets its local address', () => {
    const state = saveSetup({ provider: 'ollama' }, new SetupWizard(h.home));
    assert.strictEqual(state.provider, 'ollama');
    assert.strictEqual(state.apiKeySet, false);
    const cfg = JSON.parse(fs.readFileSync(path.join(h.home, 'config.json'), 'utf8'));
    assert.strictEqual(cfg.apiKey, undefined, 'the OpenRouter key is not carried over to another provider');
    assert.match(cfg.baseUrl, /^http:\/\/(localhost|127\.0\.0\.1)/);
    assert.deepStrictEqual(setupState().envOverrides, []);
  });

  test('environment variables that override the page are listed by name (only for the chosen provider)', () => {
    // Only variables from the real environment of the process count, so this runs in a fresh process.
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, MCCA_HOME: tmp('envover'), ANTHROPIC_API_KEY: 'x', MCCA_LLM_MODEL: 'y' };
    const code = `import { modelEnvOverrides as m } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'config', 'ConfigLoader.ts')).href)};
      console.log(JSON.stringify([m(process.env, 'ollama'), m(process.env, 'anthropic').sort(), m(process.env, '')]));`;
    const out = execFileSync(process.execPath, [...STRIP_TYPES_FLAGS, '--input-type=module', '-e', code], { env, encoding: 'utf8' });
    assert.deepStrictEqual(JSON.parse(out), [['MCCA_LLM_MODEL'], ['ANTHROPIC_API_KEY', 'MCCA_LLM_MODEL'], ['MCCA_LLM_MODEL']]);
    assert.deepStrictEqual(modelEnvOverrides(process.env, 'openrouter'), [], 'values that came from the .env file are not overrides');
  });
});

describe('Guided first run: model test and friendly errors', () => {
  const cfg = (over: Partial<ResolvedConfig> = {}): ResolvedConfig => ({ ...loadConfig({ loadEnv: false, configFile: '/nonexistent' }), configured: true, provider: 'openrouter', ...over });

  test('the key is removed from any text shown to the user', () => {
    assert.strictEqual(redactSecret('bad key sk-123456 here sk-123456', 'sk-123456'), 'bad key [your key] here [your key]');
    assert.strictEqual(redactSecret('text', undefined), 'text');
  });

  test('error explanations say what to do next', () => {
    assert.match(explainModelError('HTTP 401 Unauthorized', cfg()), /rejected the key/);
    assert.match(explainModelError('402 insufficient credit', cfg()), /no credit/);
    assert.match(explainModelError('404 no such model', cfg()), /model name/);
    assert.match(explainModelError('429 rate limited', cfg()), /Wait a minute/);
    assert.match(explainModelError('The operation timed out', cfg()), /too long/);
    assert.match(explainModelError('fetch failed ECONNREFUSED', cfg({ provider: 'ollama' })), /ollama serve/);
    assert.match(explainModelError('fetch failed', cfg({ provider: 'lmstudio' })), /LM Studio/);
    assert.match(explainModelError('ENOTFOUND', cfg()), /internet connection/);
  });

  test('success, failure (with redaction) and "not configured" results', async () => {
    const ok = await testModelConnection(cfg(), async () => [
      { name: 'Model', status: 'ok', detail: 'OpenRouter / m' },
      { name: 'Model reply', status: 'ok', detail: 'answered in 900 ms' },
    ]);
    assert.deepStrictEqual([ok.ok, ok.title], [true, 'The model answered']);

    const bad = await testModelConnection(cfg({ apiKey: 'sk-secret-123456' }), async () => [
      { name: 'Model', status: 'ok', detail: 'OpenRouter / m' },
      { name: 'Model reply', status: 'fail', detail: 'HTTP 401: key sk-secret-123456 invalid' },
    ]);
    assert.strictEqual(bad.ok, false);
    assert.ok(!bad.message.includes('sk-secret-123456'));
    assert.match(bad.next ?? '', /rejected the key/);

    const none = await testModelConnection(cfg({ configured: false, provider: undefined as any }), async () => {
      throw new Error('must not be called');
    });
    assert.strictEqual(none.ok, false);
    assert.match(none.next ?? '', /step 1/);
  });
});

describe('Guided first run: permission checks', () => {
  const desktopOk = async () => [
    { name: 'Desktop', status: 'ok' as const, detail: 'ok' },
    { name: 'Screenshot', status: 'ok' as const, detail: '1280x800' },
  ];

  test('Linux: missing required tools give the exact install command and stop there', async () => {
    let desktopCalled = false;
    const r = await checkPermissions({
      platform: 'linux',
      linuxTools: async () => ({
        session: 'x11',
        missing: [
          { purpose: 'mouse and keyboard control', required: true, package: 'xdotool' },
          { purpose: 'copy and paste', required: false, package: 'xclip' },
        ],
        packageManager: 'apt-get',
        command: 'sudo apt-get install -y xdotool xclip',
      }),
      desktop: async () => {
        desktopCalled = true;
        return [];
      },
    });
    assert.strictEqual(r.ready, false);
    assert.strictEqual(r.items[0].command, 'sudo apt-get install -y xdotool xclip');
    assert.match(r.items[0].fix ?? '', /Check again/);
    assert.ok(!desktopCalled);
  });

  test('Linux: everything installed and the desktop works means ready', async () => {
    const r = await checkPermissions({ platform: 'linux', linuxTools: async () => ({ session: 'x11', missing: [], packageManager: 'apt-get', command: null }), desktop: desktopOk });
    assert.strictEqual(r.ready, true);
    assert.deepStrictEqual(r.items.map((i) => i.status), ['ok', 'ok', 'ok']);
  });

  test('macOS: denied permissions link to the right settings pages', async () => {
    const r = await checkPermissions({
      platform: 'darwin',
      desktop: async () => [{ name: 'Desktop', status: 'fail', detail: 'Accessibility permission is missing' }],
    });
    assert.strictEqual(r.ready, false);
    assert.deepStrictEqual(r.items.map((i) => i.settings), ['accessibility', 'screen-recording']);
    const ok = await checkPermissions({ platform: 'darwin', desktop: desktopOk });
    assert.strictEqual(ok.ready, true);
    assert.ok(ok.items.every((i) => !i.settings));
  });

  test('Windows: a failing desktop check says what to do', async () => {
    const r = await checkPermissions({ platform: 'win32', desktop: async () => [{ name: 'Desktop', status: 'fail', detail: 'no desktop' }] });
    assert.strictEqual(r.ready, false);
    assert.match(r.items[0].fix ?? '', /not elevated/);
  });
});

describe('Linux helper programs and install.sh', () => {
  test('install commands per package manager (sudo only when not root)', () => {
    assert.strictEqual(installCommand('apt-get', ['xdotool', 'xclip'], false), 'sudo apt-get install -y xdotool xclip');
    assert.strictEqual(installCommand('dnf', ['xdotool'], true), 'dnf install -y xdotool');
    assert.strictEqual(installCommand('pacman', ['xdotool'], false), 'sudo pacman -S --needed --noconfirm xdotool');
    assert.strictEqual(installCommand('zypper', ['xdotool'], false), 'sudo zypper install -y xdotool');
  });

  test('missing tools are found per session type', async () => {
    const have = new Set(['apt-get', 'xdotool', 'scrot']);
    const x11 = await findMissingLinuxTools({ env: { DISPLAY: ':0' }, exists: async (c) => have.has(c), tkinter: async () => true, isRoot: false });
    assert.strictEqual(x11.session, 'x11');
    assert.deepStrictEqual(x11.missing.map((m) => m.package), ['xclip', 'x11-xserver-utils']);
    assert.ok(x11.missing.every((m) => !m.required));
    assert.strictEqual(x11.command, 'sudo apt-get install -y xclip x11-xserver-utils');

    const way = await findMissingLinuxTools({ env: { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' }, exists: async (c) => c === 'dnf', isRoot: true });
    assert.strictEqual(way.session, 'wayland');
    assert.deepStrictEqual(way.missing.map((m) => m.package), ['grim', 'wtype']);
    assert.strictEqual(way.command, 'dnf install -y grim wtype');

    const none = await findMissingLinuxTools({ env: { DISPLAY: ':0' }, exists: async () => false, tkinter: async () => false });
    assert.strictEqual(none.command, null, 'no known package manager: no command');
    assert.ok(none.missing.some((m) => /guidance/.test(m.purpose)));
  });

  test('install.sh uses the same commands and packages as the TypeScript table', () => {
    const sh = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
    const pms: PackageManager[] = ['apt-get', 'dnf', 'pacman', 'zypper'];
    for (const tool of [...X11_TOOLS, ...WAYLAND_TOOLS]) {
      const line = `have_any ${tool.commands.join(' ')} || add "${tool.purpose}`;
      assert.ok(sh.includes(line), `install.sh misses: ${line}`);
      assert.ok(sh.includes(`$(pkg_for ${pms.map((pm) => tool.packages[pm]).join(' ')})`), `install.sh packages differ for ${tool.purpose}`);
    }
    assert.ok(sh.includes(`$(pkg_for ${pms.map((pm) => TK_PACKAGES[pm]).join(' ')})`), 'install.sh Tk packages differ');
  });
});
