import { describe, test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { MCCA_VERSION } from '../../src/version.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const tmp = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `mcca-pm-${name}-`));
const runScript = (script: string, args: string[]) =>
  spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { cwd: ROOT, encoding: 'utf8' });
const SHA = 'ab'.repeat(32);

describe('Homebrew formula', () => {
  const formula = read('Formula/mcca.rb');

  test('installs the checksummed npm tarball with Homebrew node', () => {
    assert.match(formula, /^class Mcca < Formula$/m);
    assert.match(formula, /^ {2}url "https:\/\/registry\.npmjs\.org\/@ms1963\/mcca\/-\/mcca-\d+\.\d+\.\d+\.tgz"$/m);
    assert.match(formula, /^ {2}sha256 "[0-9a-f]{64}"$/m);
    assert.match(formula, /^ {2}license "MIT"$/m);
    assert.match(formula, /^ {2}depends_on "node"$/m);
    assert.match(formula, /std_npm_args/);
    assert.match(formula, /bin\.install_symlink/);
  });

  test('has a test block that checks version, help and MCP initialize', () => {
    const block = formula.slice(formula.indexOf('test do'));
    assert.ok(block.length > 10, 'test do block present');
    assert.match(block, /--version/);
    assert.match(block, /mcca start/);
    assert.match(block, /initialize/);
    assert.match(block, /serverInfo/);
    assert.match(block, /MCCA_HOME/);
  });

  test('update-formula.mjs rewrites url and sha256 and nothing else', () => {
    const dir = tmp('formula');
    const copy = path.join(dir, 'mcca.rb');
    fs.writeFileSync(copy, formula);
    const url = 'https://registry.npmjs.org/@ms1963/mcca/-/mcca-9.8.7.tgz';
    const r = runScript('update-formula.mjs', ['9.8.7', '--url', url, '--sha256', SHA.toUpperCase(), '--formula', copy]);
    assert.strictEqual(r.status, 0, r.stderr);
    const out = fs.readFileSync(copy, 'utf8');
    assert.ok(out.includes(`  url "${url}"`));
    assert.ok(out.includes(`  sha256 "${SHA}"`));
    const strip = (t: string) => t.replace(/^\s*(url|sha256) ".*"$/gm, '');
    assert.strictEqual(strip(out), strip(formula));
  });

  test('update-formula.mjs refuses bad input', () => {
    const dir = tmp('formula-bad');
    const copy = path.join(dir, 'mcca.rb');
    fs.writeFileSync(copy, formula);
    assert.notStrictEqual(runScript('update-formula.mjs', ['nope']).status, 0);
    assert.notStrictEqual(runScript('update-formula.mjs', ['1.0.0', '--url', 'https://x/y.tgz', '--sha256', 'xyz', '--formula', copy]).status, 0);
    fs.writeFileSync(copy, 'class Mcca < Formula\nend\n');
    const r = runScript('update-formula.mjs', ['1.0.0', '--url', 'https://x/y.tgz', '--sha256', SHA, '--formula', copy]);
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stderr, /no url\/sha256/);
  });

  test('Formula/ and packaging/ are not part of the npm package', () => {
    const files = JSON.parse(read('package.json')).files as string[] | undefined;
    if (files) for (const f of files) assert.ok(!/^(Formula|packaging)\b/.test(f), f);
  });
});

describe('winget manifests', () => {
  const generate = (args: string[]) => {
    const out = tmp('winget');
    const r = runScript('winget-manifests.mjs', [...args, '--out', out]);
    return { r, out };
  };

  test('writes the three 1.28.0 manifests with the release asset as default url', () => {
    const { r, out } = generate(['--version', '0.10.0', '--sha256', SHA, '--release-date', '2026-12-28']);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(fs.readdirSync(out).sort(), ['ms1963.MCCA.installer.yaml', 'ms1963.MCCA.locale.en-US.yaml', 'ms1963.MCCA.yaml']);
    const version = fs.readFileSync(path.join(out, 'ms1963.MCCA.yaml'), 'utf8');
    const locale = fs.readFileSync(path.join(out, 'ms1963.MCCA.locale.en-US.yaml'), 'utf8');
    const inst = fs.readFileSync(path.join(out, 'ms1963.MCCA.installer.yaml'), 'utf8');
    for (const [text, type] of [[version, 'version'], [locale, 'defaultLocale'], [inst, 'installer']] as const) {
      assert.ok(text.startsWith(`# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.1.28.0.schema.json`), type);
      assert.match(text, /^PackageIdentifier: ms1963\.MCCA$/m);
      assert.match(text, /^PackageVersion: 0\.10\.0$/m);
      assert.match(text, new RegExp(`^ManifestType: ${type}$`, 'm'));
      assert.match(text, /^ManifestVersion: 1\.28\.0$/m);
      assert.ok(!text.includes('\t'), 'no tabs in YAML');
    }
    assert.match(version, /^DefaultLocale: en-US$/m);
    assert.match(locale, /^License: MIT$/m);
    assert.match(locale, /^Publisher: Michael Stal$/m);
    assert.match(locale, /^ShortDescription: .{10,256}$/m);
    assert.match(inst, /^InstallerType: zip$/m);
    assert.match(inst, /^NestedInstallerType: portable$/m);
    assert.match(inst, /^- RelativeFilePath: mcca\.exe$/m);
    assert.match(inst, /^ArchiveBinariesDependOnPath: true$/m);
    assert.ok(!/^Scope:/m.test(inst), 'winget warns about Scope for portable packages');
    assert.match(inst, /^ReleaseDate: 2026-12-28$/m);
    assert.match(inst, /^ {2}InstallerUrl: https:\/\/github\.com\/ms1963\/Mercury-Computer-Control-Agent\/releases\/download\/v0\.10\.0\/mcca-v0\.10\.0-windows-x64-portable\.zip$/m);
    assert.match(inst, new RegExp(`^ {2}InstallerSha256: ${SHA.toUpperCase()}$`, 'm'));
  });

  test('accepts a custom url (local CI server) and leaves out the release date when not given', () => {
    const { r, out } = generate(['--version', '1.2.3', '--sha256', SHA, '--url', 'http://127.0.0.1:8765/x.zip']);
    assert.strictEqual(r.status, 0, r.stderr);
    const inst = fs.readFileSync(path.join(out, 'ms1963.MCCA.installer.yaml'), 'utf8');
    assert.match(inst, /InstallerUrl: http:\/\/127\.0\.0\.1:8765\/x\.zip/);
    assert.ok(!inst.includes('ReleaseDate'));
  });

  test('refuses invalid version, checksum, date or url', () => {
    for (const args of [
      ['--version', 'v1', '--sha256', SHA],
      ['--version', '1.0.0', '--sha256', 'abc'],
      ['--version', '1.0.0', '--sha256', SHA, '--release-date', '28.12.2026'],
      ['--version', '1.0.0', '--sha256', SHA, '--url', 'ftp://x/y.zip'],
      ['--version'],
    ]) {
      const { r } = generate(args);
      assert.strictEqual(r.status, 2, args.join(' '));
      assert.match(r.stderr, /winget-manifests:/);
    }
  });
});

describe('release and CI workflows for the package managers', () => {
  const release = read('.github/workflows/release.yml');
  const ci = read('.github/workflows/ci.yml');

  test('release builds the Windows portable zip and checksums every asset after collecting them', () => {
    assert.match(release, /windows-portable:/);
    assert.match(release, /build-portable\.ps1/);
    assert.match(release, /windows-x64-portable\.zip/);
    const publish = release.slice(release.indexOf('publish-release:'));
    assert.ok(release.indexOf('publish-release:') > 0);
    assert.match(publish, /needs: \[build-and-release, windows-portable\]/);
    assert.match(publish, /sha256sum \* > SHA256SUMS\.txt/);
  });

  test('CI runs the Homebrew and winget jobs', () => {
    assert.match(ci, /^ {2}homebrew:$/m);
    assert.match(ci, /packaging\/homebrew\/ci-test\.sh/);
    assert.match(ci, /^ {2}winget:$/m);
    assert.match(ci, /packaging\/winget\/ci-test\.ps1/);
    assert.match(read('packaging/winget/ci-test.ps1'), /winget validate/);
    for (const cmd of ['brew test', 'brew style', 'brew audit --strict', 'brew uninstall']) assert.ok(read('packaging/homebrew/ci-test.sh').includes(cmd), cmd);
  });

  test('the portable build verifies the Node.js download and ships its license', () => {
    const ps = read('packaging/windows/build-portable.ps1');
    assert.match(ps, /SHASUMS256/);
    assert.match(ps, /LICENSE/);
    assert.match(read('packaging/windows/McaLauncher.cs'), /@VERSION@/);
  });

  test('docs name the current version for brew and winget', () => {
    const install = read('docs/INSTALL.md');
    assert.ok(install.includes('brew install ms1963/mcca/mcca'));
    assert.ok(install.includes('winget install ms1963.MCCA'));
    assert.ok(install.includes(`mcca-v${MCCA_VERSION}-windows-x64-portable.zip`), 'portable zip of the current release');
  });
});
