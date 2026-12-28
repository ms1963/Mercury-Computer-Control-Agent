#!/usr/bin/env node
// Points the Homebrew formula at a released version.
//
//   node scripts/update-formula.mjs <version>                       release check: downloads SHA256SUMS.txt of the GitHub release
//                                                                    and the npm registry tarball, requires both checksums to match
//   node scripts/update-formula.mjs <version> --url <u> --sha256 <h> (CI tests with a locally built tarball; no download)
//   ... [--formula <path>]                                           default: Formula/mcca.rb
//
// The formula installs the npm registry tarball (https://registry.npmjs.org/@ms1963/mcca/-/mcca-<version>.tgz), which is
// byte-identical to the release asset mcca-v<version>-package.tgz; this script refuses to write a checksum it did not verify.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'ms1963/Mercury-Computer-Control-Agent';

export function registryUrl(version) {
  return `https://registry.npmjs.org/@ms1963/mcca/-/mcca-${version}.tgz`;
}

/** Replaces the url and sha256 lines of the formula; throws when either is missing. */
export function rewriteFormula(text, url, sha256) {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('sha256 must be 64 lowercase hex characters');
  const urlRe = /^(\s*)url "[^"]*"$/m;
  const shaRe = /^(\s*)sha256 "[0-9a-f]*"$/m;
  if (!urlRe.test(text) || !shaRe.test(text)) throw new Error('the formula has no url/sha256 lines');
  return text.replace(urlRe, `$1url "${url}"`).replace(shaRe, `$1sha256 "${sha256}"`);
}

async function download(url) {
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

async function main(argv) {
  const version = (argv[0] ?? '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+([-.+][0-9A-Za-z.-]+)?$/.test(version)) throw new Error('usage: update-formula.mjs <version> [--url U --sha256 H] [--formula PATH]');
  const opt = {};
  for (let i = 1; i < argv.length; i += 2) opt[argv[i].replace(/^--/, '')] = argv[i + 1];
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const formula = path.resolve(opt.formula ?? path.join(root, 'Formula', 'mcca.rb'));
  let url = opt.url;
  let sha = opt.sha256?.toLowerCase();
  if (!url || !sha) {
    if (url || sha) throw new Error('--url and --sha256 go together');
    const asset = `mcca-v${version}-package.tgz`;
    const sums = (await download(`https://github.com/${REPO}/releases/download/v${version}/SHA256SUMS.txt`)).toString('utf8');
    const line = sums.split(/\r?\n/).find((l) => l.trim().endsWith(` ${asset}`) || l.trim().endsWith(`*${asset}`));
    if (!line) throw new Error(`SHA256SUMS.txt of v${version} lists no ${asset}`);
    const released = line.trim().split(/\s+/)[0].toLowerCase();
    url = registryUrl(version);
    const tgz = await download(url);
    sha = createHash('sha256').update(tgz).digest('hex');
    if (sha !== released) throw new Error(`the npm tarball (${sha}) differs from the release asset ${asset} (${released}); not updating`);
    console.log(`Verified: npm tarball = ${asset} = ${sha}`);
  }
  fs.writeFileSync(formula, rewriteFormula(fs.readFileSync(formula, 'utf8'), url, sha));
  console.log(`Updated ${formula}: ${url} (${sha})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`update-formula: ${err.message}`);
    process.exit(1);
  });
}
