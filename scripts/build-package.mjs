#!/usr/bin/env node
// Builds the npm package `@ms1963/mcca` (command: mcca) into dist/npm: compiled JavaScript (Node refuses TypeScript stripping
// for files under node_modules), the web console page, the logo, README and LICENSE. Nothing else:
// no tests, no TypeScript sources, no env files, no runtime dependencies.
//
//   node scripts/build-package.mjs            -> dist/npm
//   node scripts/build-package.mjs --pack     -> also runs `npm pack` and prints the tarball path (dist/mcca-<version>.tgz)
//   node scripts/build-package.mjs --out DIR  -> build into DIR instead (tests)
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outArg = process.argv.indexOf('--out');
const OUT = outArg !== -1 ? path.resolve(process.argv[outArg + 1]) : path.join(ROOT, 'dist', 'npm');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
execFileSync(process.execPath, [tsc, '-p', path.join(ROOT, 'tsconfig.build.json'), '--outDir', OUT], { stdio: 'inherit', cwd: ROOT });

// Runtime files outside the compiled code.
const copies = [
  ['web/index.html', 'web/index.html'],
  ['web/start.html', 'web/start.html'],
  ['assets/logo.png', 'assets/logo.png'],
  ['assets/favicon.png', 'assets/favicon.png'],
  ['README.md', 'README.md'],
  ['LICENSE', 'LICENSE'],
];
for (const [from, to] of copies) {
  const src = path.join(ROOT, from);
  if (!fs.existsSync(src)) throw new Error(`Missing package file: ${from}`);
  fs.mkdirSync(path.dirname(path.join(OUT, to)), { recursive: true });
  fs.copyFileSync(src, path.join(OUT, to));
}

const manifest = {
  name: pkg.name,
  version: pkg.version,
  description: pkg.description,
  type: 'module',
  main: './src/index.js',
  bin: { mcca: 'bin/mcca.js' },
  files: ['bin/', 'src/', 'web/', 'assets/'],
  engines: pkg.engines,
  keywords: pkg.keywords,
  author: pkg.author,
  license: pkg.license,
  repository: pkg.repository,
  homepage: pkg.homepage,
  bugs: pkg.bugs,
};
fs.writeFileSync(path.join(OUT, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
fs.chmodSync(path.join(OUT, 'bin', 'mcca.js'), 0o755);

// Guard rails: the package must be plain JavaScript and contain no tests or secrets files.
const all = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else all.push(path.relative(OUT, p).split(path.sep).join('/'));
  }
};
walk(OUT);
const bad = all.filter((f) => /\.ts$|(^|\/)tests?\/|(^|\/)\.env|\.pem$|\.sqlite/.test(f));
if (bad.length) throw new Error(`Unexpected files in the package: ${bad.join(', ')}`);
if (!fs.readFileSync(path.join(OUT, 'bin', 'mcca.js'), 'utf8').startsWith('#!/usr/bin/env node')) throw new Error('bin/mcca.js lost its shebang');
const tsImport = all.filter((f) => f.endsWith('.js')).find((f) => /from\s+['"]\.[^'"]*\.ts['"]/.test(fs.readFileSync(path.join(OUT, f), 'utf8')));
if (tsImport) throw new Error(`${tsImport} still imports a .ts file`);
console.log(`Built ${manifest.name}@${manifest.version} in ${path.relative(ROOT, OUT)} (${all.length} files)`);

if (process.argv.includes('--pack')) {
  const dest = path.join(ROOT, 'dist');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const out = execFileSync(npm, ['pack', '--json', '--pack-destination', dest], { cwd: OUT, encoding: 'utf8', shell: process.platform === 'win32' });
  const info = JSON.parse(out)[0];
  // npm names a scoped tarball ms1963-mcca-<version>.tgz; keep the short name the workflows and docs use.
  const tgz = path.join(dest, `mcca-${manifest.version}.tgz`);
  fs.renameSync(path.join(dest, info.filename), tgz);
  console.log(tgz);
}
