import { describe, test, before, after } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  detectChannel,
  homebrewPrefix,
  isNpxCachePath,
  layoutFor,
  mcpLaunchCommand,
  stableBrewPath,
  STRIP_TYPES_FLAGS,
  updateHint,
  type InstallLayout,
} from '../../src/runtime/InstallLayout.ts';
import { checkInstallation } from '../../src/cli/commands/doctor.ts';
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

  test('install channels: source, npm, npx, installer, Homebrew, winget and the Windows portable zip', () => {
    const none = () => false;
    assert.deepStrictEqual(detectChannel('/src/mcca', false, none), { channel: 'source' });
    assert.deepStrictEqual(detectChannel('/usr/local/lib/node_modules/@ms1963/mcca', true, none), { channel: 'npm' });
    assert.deepStrictEqual(detectChannel('/home/a/.npm/_npx/01/node_modules/@ms1963/mcca', true, none), { channel: 'npx' });
    assert.deepStrictEqual(detectChannel('/home/a/.mcca/app/0.10.0', true, none), { channel: 'installer' });
    assert.deepStrictEqual(detectChannel('/home/a/.mcca/app/0.10.0', true, (p) => p === '/home/a/.local/bin/mcca'), { channel: 'installer', launcher: '/home/a/.local/bin/mcca' });
    assert.deepStrictEqual(detectChannel('C:\\Users\\a b\\.mcca\\app\\0.10.0', true, (p) => p === 'C:\\Users\\a b\\.mcca\\bin\\mcca.cmd'), {
      channel: 'installer',
      launcher: 'C:\\Users\\a b\\.mcca\\bin\\mcca.cmd',
    });
    assert.deepStrictEqual(detectChannel('C:\\Users\\a\\.mcca\\app\\0.10.0', true, none), { channel: 'installer' });
    assert.deepStrictEqual(detectChannel('/opt/homebrew/Cellar/mcca/0.10.0/libexec/lib/node_modules/@ms1963/mcca', true, none), {
      channel: 'homebrew',
      brewPrefix: '/opt/homebrew',
    });
    assert.deepStrictEqual(detectChannel('/home/linuxbrew/.linuxbrew/Cellar/mcca/0.10.0_1/libexec/lib/node_modules/@ms1963/mcca', true, none).brewPrefix, '/home/linuxbrew/.linuxbrew');
    // Another formula's Cellar is not a Homebrew install of MCCA.
    assert.strictEqual(detectChannel('/opt/homebrew/Cellar/node/25.0.0/lib/node_modules/@ms1963/mcca', true, none).channel, 'npm');
    const pkgDir = 'C:\\Users\\a\\AppData\\Local\\Microsoft\\WinGet\\Packages\\ms1963.MCCA_Microsoft.Winget.Source_8wekyb3d8bbwe';
    const launcher = `${pkgDir}\\mcca.exe`;
    assert.deepStrictEqual(detectChannel(`${pkgDir}\\app`, true, (p) => p === launcher), { channel: 'winget', launcher });
    assert.deepStrictEqual(detectChannel('D:\\tools\\mcca\\app', true, (p) => p === 'D:\\tools\\mcca\\mcca.exe'), {
      channel: 'windows-portable',
      launcher: 'D:\\tools\\mcca\\mcca.exe',
    });
    // An app\ folder without the launcher is not the portable package.
    assert.strictEqual(detectChannel('D:\\tools\\mcca\\app', true, none).channel, 'npm');
  });

  test('Homebrew Cellar paths are rewritten to the upgrade-stable opt paths', () => {
    assert.strictEqual(
      stableBrewPath('/opt/homebrew/Cellar/mcca/0.10.0/libexec/lib/node_modules/@ms1963/mcca/bin/mcca.js'),
      '/opt/homebrew/opt/mcca/libexec/lib/node_modules/@ms1963/mcca/bin/mcca.js'
    );
    assert.strictEqual(stableBrewPath('/usr/local/Cellar/node/25.2.1/bin/node'), '/usr/local/opt/node/bin/node');
    assert.strictEqual(stableBrewPath('/usr/bin/node'), '/usr/bin/node');
    assert.strictEqual(homebrewPrefix('/usr/local/Cellar/mcca/0.10.0'), '/usr/local');
    assert.strictEqual(homebrewPrefix('/usr/local/Cellar/node/25.2.1/bin/node'), undefined);

    // Homebrew does not exist on Windows; there a POSIX file URL resolves to a drive path.
    if (process.platform === 'win32') return;
    const cellar = '/opt/homebrew/Cellar/mcca/0.10.0/libexec/lib/node_modules/@ms1963/mcca';
    const l = layoutFor(pathToFileURL(`${cellar}/src/runtime/InstallLayout.js`).href, () => false);
    assert.strictEqual(l.channel, 'homebrew');
    assert.strictEqual(l.root, cellar);
    assert.strictEqual(l.entry, '/opt/homebrew/opt/mcca/libexec/lib/node_modules/@ms1963/mcca/bin/mcca.js');
    const mcp = mcpLaunchCommand(l, '0.10.0', 'darwin', '/opt/homebrew/Cellar/node/25.2.1/bin/node');
    assert.deepStrictEqual(mcp, {
      command: '/opt/homebrew/opt/node/bin/node',
      args: ['/opt/homebrew/opt/mcca/libexec/lib/node_modules/@ms1963/mcca/bin/mcca.js', 'mcp'],
    });
    assert.ok(!JSON.stringify(mcp).includes('Cellar'));
  });

  test('winget / portable zip: MCP clients start the mcca.exe launcher, not the versioned files', () => {
    const launcher = 'C:\\Users\\a\\AppData\\Local\\Microsoft\\WinGet\\Packages\\ms1963.MCCA_x\\mcca.exe';
    const l = fakeLayout({ root: 'C:\\x\\app', entry: 'C:\\x\\app\\bin\\mcca.js', channel: 'winget', launcher });
    assert.deepStrictEqual(mcpLaunchCommand(l, '0.10.0', 'win32', 'C:\\x\\node\\node.exe'), { command: launcher, args: ['mcp'] });
  });

  test('installer: MCP clients start the installer launcher (cmd /c for mcca.cmd), not the versioned app folder', () => {
    const unix = fakeLayout({ root: '/h/.mcca/app/0.10.0', entry: '/h/.mcca/app/0.10.0/bin/mcca.js', channel: 'installer', launcher: '/h/.local/bin/mcca' });
    assert.deepStrictEqual(mcpLaunchCommand(unix, '0.10.0', 'linux', '/h/.mcca/node/bin/node'), { command: '/h/.local/bin/mcca', args: ['mcp'] });
    const win = fakeLayout({ root: 'C:\\h\\.mcca\\app\\0.10.0', channel: 'installer', launcher: 'C:\\h\\.mcca\\bin\\mcca.cmd' });
    assert.deepStrictEqual(mcpLaunchCommand(win, '0.10.0', 'win32', 'C:\\node.exe'), { command: 'cmd', args: ['/c', 'C:\\h\\.mcca\\bin\\mcca.cmd', 'mcp'] });
    // Without the launcher (unusual), the Node.js + entry script fallback still works.
    const bare = fakeLayout({ channel: 'installer' });
    assert.deepStrictEqual(mcpLaunchCommand(bare, '0.10.0', 'linux', '/usr/bin/node'), { command: '/usr/bin/node', args: ['/opt/mcca/bin/mcca.js', 'mcp'] });
  });

  test('update hints name the right command for each channel', () => {
    assert.strictEqual(updateHint(fakeLayout({ channel: 'homebrew' })), 'brew update && brew upgrade mcca');
    assert.match(updateHint(fakeLayout({ channel: 'winget' })), /winget upgrade ms1963\.MCCA/);
    assert.match(updateHint(fakeLayout({ channel: 'windows-portable' })), /windows-x64-portable\.zip/);
    assert.match(updateHint(fakeLayout({ channel: 'npm' })), /npm install -g @ms1963\/mcca@latest/);
    assert.match(updateHint(fakeLayout({ channel: 'installer' }), 'linux'), /install\.sh \| bash/);
    assert.match(updateHint(fakeLayout({ channel: 'installer' }), 'win32'), /install\.ps1 \| iex/);
    assert.match(updateHint(fakeLayout({ channel: 'source', root: '/src/mcca' })), /git pull in \/src\/mcca/);
    const doc = checkInstallation(fakeLayout({ channel: 'homebrew', root: '/r' }), 'darwin');
    assert.strictEqual(doc.status, 'ok');
    assert.match(doc.detail, /^Homebrew \(\/r\); update: brew update && brew upgrade mcca$/);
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
