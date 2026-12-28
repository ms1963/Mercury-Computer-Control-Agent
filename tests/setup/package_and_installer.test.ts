import { describe, test, before } from 'node:test';
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { NPM_PACKAGE } from '../../src/runtime/InstallLayout.ts';
import { MCCA_VERSION } from '../../src/version.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mcca-pkg-${name}-`));

function listFiles(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  });
}

describe('npm package build (compiled JavaScript)', () => {
  const out = path.join(tmp('build'), 'package');
  before(() => {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-package.mjs'), '--out', out], { cwd: ROOT, stdio: 'pipe' });
  });

  test('contains only runtime files: JavaScript, the two pages, the logo, README and LICENSE', () => {
    const files = listFiles(out);
    assert.ok(files.includes('bin/mcca.js'));
    assert.ok(files.includes('src/runtime/InstallLayout.js'));
    for (const f of ['web/index.html', 'web/start.html', 'assets/logo.png', 'assets/favicon.png', 'README.md', 'LICENSE', 'package.json']) assert.ok(files.includes(f), f);
    assert.deepStrictEqual(files.filter((f) => /\.ts$|^tests?\/|\.env|\.pem$|\.sqlite/.test(f)), []);
    assert.ok(fs.readFileSync(path.join(out, 'bin', 'mcca.js'), 'utf8').startsWith('#!/usr/bin/env node\n'));
  });

  test('the manifest is publishable: name mcca, bin, engines, repository, MIT, no dependencies', () => {
    const m = JSON.parse(fs.readFileSync(path.join(out, 'package.json'), 'utf8'));
    assert.strictEqual(m.name, '@ms1963/mcca');
    assert.strictEqual(m.name, NPM_PACKAGE);
    assert.deepStrictEqual(m.bin, { mcca: 'bin/mcca.js' });
    assert.strictEqual(m.version, MCCA_VERSION);
    assert.deepStrictEqual(m.bin, { mcca: 'bin/mcca.js' });
    assert.strictEqual(m.engines.node, '>=22.13.0');
    assert.strictEqual(m.license, 'MIT');
    assert.match(m.repository.url, /github\.com\/ms1963\/Mercury-Computer-Control-Agent/);
    assert.strictEqual(m.private, undefined);
    assert.strictEqual(m.dependencies, undefined);
    assert.strictEqual(m.scripts, undefined, 'no install scripts run on the user machine');
  });

  test('the compiled CLI runs with plain node (no type-stripping flags)', () => {
    const env = { ...process.env, MCCA_HOME: tmp('home') };
    const v = spawnSync(process.execPath, [path.join(out, 'bin', 'mcca.js'), 'version'], { encoding: 'utf8', env, timeout: 60000 });
    assert.strictEqual(v.status, 0, v.stderr);
    assert.match(v.stdout, new RegExp(`v${MCCA_VERSION.replace(/\./g, '\\.')}`));
    const h = spawnSync(process.execPath, [path.join(out, 'bin', 'mcca.js'), 'help'], { encoding: 'utf8', env, timeout: 60000 });
    assert.strictEqual(h.status, 0, h.stderr);
    assert.match(h.stdout, /mcca start/);
  });
});

const unixOnly = process.platform === 'win32' ? 'install.sh is tested on Linux and macOS (install.ps1 runs in CI on Windows)' : false;

describe('install.sh (local release folder, no network)', { skip: unixOnly }, () => {
  const work = tmp('installer');
  const rel = path.join(work, 'release');
  const pkgName = `mcca-v${MCCA_VERSION}-package.tgz`;
  const pathEnv = [path.dirname(process.execPath), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');

  function run(home: string, extra: NodeJS.ProcessEnv = {}) {
    return spawnSync('bash', [path.join(ROOT, 'install.sh')], {
      encoding: 'utf8',
      timeout: 120000,
      input: '',
      env: {
        HOME: home,
        PATH: pathEnv,
        SHELL: '/bin/bash',
        MCCA_RELEASE_URL: `file://${rel}`,
        MCCA_NO_START: '1',
        MCCA_ASSUME_NO: '1',
        MCCA_NO_PATH_EDIT: '1',
        TMPDIR: work,
        ...extra,
      },
    });
  }
  const sums = (good: boolean) => {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(rel, pkgName))).digest('hex');
    fs.writeFileSync(path.join(rel, 'SHA256SUMS.txt'), `${good ? sha : '0'.repeat(64)}  ${pkgName}\n`);
  };

  before(() => {
    const out = path.join(work, 'build', 'package');
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-package.mjs'), '--out', out], { cwd: ROOT, stdio: 'pipe' });
    fs.mkdirSync(rel);
    execFileSync('tar', ['-czf', path.join(rel, pkgName), '-C', path.dirname(out), 'package']);
    sums(true);
  });

  test('the script is valid bash', () => {
    const r = spawnSync('bash', ['-n', path.join(ROOT, 'install.sh')], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
  });

  test('fresh install: verified package, working launcher, settings untouched, changed old git copy backed up', () => {
    const home = path.join(work, 'home1');
    const mcca = path.join(home, '.mcca');
    fs.mkdirSync(path.join(mcca, 'repo', '.git'), { recursive: true }); // a git copy git cannot check counts as changed
    fs.writeFileSync(path.join(mcca, 'repo', 'notes.txt'), 'my change');
    fs.writeFileSync(path.join(mcca, 'config.json'), '{"provider":"ollama"}');
    fs.writeFileSync(path.join(mcca, '.env'), 'MCCA_LLM_PROVIDER=ollama\n');
    fs.mkdirSync(path.join(mcca, 'memory'));
    fs.writeFileSync(path.join(mcca, 'memory', 'm.json'), '{}');

    const r = run(home);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /downloaded and verified/);
    assert.match(r.stdout, /mcca start/);
    const launcher = path.join(home, '.local', 'bin', 'mcca');
    const v = spawnSync(launcher, ['version'], { encoding: 'utf8', env: { PATH: pathEnv, HOME: home } });
    assert.match(v.stdout, new RegExp(`v${MCCA_VERSION.replace(/\./g, '\\.')}`));
    assert.strictEqual(fs.readFileSync(path.join(mcca, 'config.json'), 'utf8'), '{"provider":"ollama"}');
    assert.strictEqual(fs.readFileSync(path.join(mcca, '.env'), 'utf8'), 'MCCA_LLM_PROVIDER=ollama\n');
    assert.ok(fs.existsSync(path.join(mcca, 'memory', 'm.json')));
    assert.ok(!fs.existsSync(path.join(mcca, 'repo')));
    const backup = fs.readdirSync(mcca).find((f) => f.startsWith('repo-backup-'));
    assert.ok(backup, 'the changed copy was moved, not deleted');
    assert.strictEqual(fs.readFileSync(path.join(mcca, backup, 'notes.txt'), 'utf8'), 'my change');
    assert.ok(!fs.existsSync(path.join(home, '.bashrc')), 'MCCA_NO_PATH_EDIT leaves shell files alone');
  });

  test('a damaged download is refused and the installed version keeps working', () => {
    const home = path.join(work, 'home1');
    sums(false);
    try {
      const r = run(home);
      assert.notStrictEqual(r.status, 0);
      assert.match(r.stderr, /checksum .* does not match/);
      const v = spawnSync(path.join(home, '.local', 'bin', 'mcca'), ['version'], { encoding: 'utf8', env: { PATH: pathEnv, HOME: home } });
      assert.strictEqual(v.status, 0, 'the previous installation still starts');
    } finally {
      sums(true);
    }
  });

  test('a missing release folder fails clearly without changing anything', () => {
    const home = path.join(work, 'home2');
    fs.mkdirSync(home);
    const r = run(home, { MCCA_RELEASE_URL: `file://${path.join(work, 'nothing-here')}` });
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stderr, /Could not download the MCCA checksum list/);
    assert.ok(!fs.existsSync(path.join(home, '.local', 'bin', 'mcca')));
  });

  test('upgrade over a clean git install removes the old copy and adds ~/.local/bin to the PATH once', () => {
    const home = path.join(work, 'home3');
    const repo = path.join(home, '.mcca', 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'pipe' });
    git('init', '-q');
    fs.writeFileSync(path.join(repo, 'README.md'), 'old');
    git('add', 'README.md');
    git('commit', '-qm', 'old');
    for (let i = 0; i < 2; i++) {
      const r = run(home, { MCCA_NO_PATH_EDIT: '' });
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    }
    assert.ok(!fs.existsSync(repo));
    assert.ok(!fs.readdirSync(path.join(home, '.mcca')).some((f) => f.startsWith('repo-backup-')));
    const profile = fs.readFileSync(path.join(home, '.profile'), 'utf8');
    assert.strictEqual(profile.split('added by the MCCA installer').length - 1, 1);
  });
});
