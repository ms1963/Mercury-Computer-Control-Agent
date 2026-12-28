#!/usr/bin/env node
// Writes the winget manifests (schema 1.28.0, multi-file: version, defaultLocale, installer) for ms1963.MCCA.
//
//   node scripts/winget-manifests.mjs --version 0.10.0 --sha256 <hex> [--url <zip url>] [--release-date YYYY-MM-DD] [--out <dir>]
//
// Default url: the release asset mcca-v<version>-windows-x64-portable.zip on GitHub.
// Default out: packaging/winget/manifests/m/ms1963/MCCA/<version> (the same path as in microsoft/winget-pkgs).
// The package is a zip with a portable mcca.exe (launcher) plus node\ and app\ folders; winget extracts it into
// %LOCALAPPDATA%\Microsoft\WinGet\Packages\<id>_<source> and adds that folder to the user PATH (no administrator rights).
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_ID = 'ms1963.MCCA';
export const MANIFEST_VERSION = '1.28.0';
const REPO = 'https://github.com/ms1963/Mercury-Computer-Control-Agent';

export function portableZipName(version) {
  return `mcca-v${version}-windows-x64-portable.zip`;
}

export function wingetManifests({ version, sha256, url, releaseDate }) {
  if (!/^\d+\.\d+\.\d+([-.+][0-9A-Za-z.-]+)?$/.test(version ?? '')) throw new Error(`invalid version: ${version}`);
  if (!/^[0-9a-fA-F]{64}$/.test(sha256 ?? '')) throw new Error('sha256 must be 64 hex characters');
  if (releaseDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) throw new Error('release date must be YYYY-MM-DD');
  if (url !== undefined && !/^https?:\/\/\S+$/.test(url)) throw new Error(`invalid url: ${url}`);
  const installerUrl = url ?? `${REPO}/releases/download/v${version}/${portableZipName(version)}`;
  const head = (type) => `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.${MANIFEST_VERSION}.schema.json\n\n`;
  const files = {};
  files[`${PACKAGE_ID}.yaml`] =
    head('version') +
    `PackageIdentifier: ${PACKAGE_ID}
PackageVersion: ${version}
DefaultLocale: en-US
ManifestType: version
ManifestVersion: ${MANIFEST_VERSION}
`;
  files[`${PACKAGE_ID}.locale.en-US.yaml`] =
    head('defaultLocale') +
    `PackageIdentifier: ${PACKAGE_ID}
PackageVersion: ${version}
PackageLocale: en-US
Publisher: Michael Stal
PublisherUrl: https://github.com/ms1963
PublisherSupportUrl: ${REPO}/issues
Author: Michael Stal
PackageName: Mercury Computer Control Agent (MCCA)
PackageUrl: ${REPO}
License: MIT
LicenseUrl: ${REPO}/blob/main/LICENSE
Copyright: Copyright (c) Michael Stal
ShortDescription: AI agent that operates the real desktop through screenshots, mouse and keyboard, with safety gates and a signed audit log.
Description: |-
  MCCA (Mercury Computer Control Agent) lets a vision-language model of your choice (OpenRouter, OpenAI, Anthropic, Gemini, Ollama and others)
  carry out tasks on your desktop by looking at screenshots and using the mouse and keyboard. It asks before risky actions, can be stopped
  with a global hotkey, keeps a signed audit log, and offers a command line, a local web console and an MCP server for Claude Desktop.
  This package contains its own copy of Node.js. Settings and data are stored in %USERPROFILE%\\.mcca.
Moniker: mcca
Tags:
- agent
- ai
- automation
- computer-use
- desktop-automation
- mcp
- vision
ReleaseNotesUrl: ${REPO}/releases/tag/v${version}
Documentations:
- DocumentLabel: Installation guide
  DocumentUrl: ${REPO}/blob/main/docs/INSTALL.md
ManifestType: defaultLocale
ManifestVersion: ${MANIFEST_VERSION}
`;
  files[`${PACKAGE_ID}.installer.yaml`] =
    head('installer') +
    `PackageIdentifier: ${PACKAGE_ID}
PackageVersion: ${version}
Platform:
- Windows.Desktop
MinimumOSVersion: 10.0.17763.0
InstallerType: zip
NestedInstallerType: portable
NestedInstallerFiles:
- RelativeFilePath: mcca.exe
ArchiveBinariesDependOnPath: true
Scope: user
UpgradeBehavior: uninstallPrevious
Commands:
- mcca
${releaseDate ? `ReleaseDate: ${releaseDate}\n` : ''}Installers:
- Architecture: x64
  InstallerUrl: ${installerUrl}
  InstallerSha256: ${sha256.toUpperCase()}
ManifestType: installer
ManifestVersion: ${MANIFEST_VERSION}
`;
  return files;
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i];
    if (!k.startsWith('--') || argv[i + 1] === undefined) throw new Error(`bad argument: ${k}`);
    o[k.slice(2)] = argv[i + 1];
  }
  return o;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const a = parseArgs(process.argv.slice(2));
    const files = wingetManifests({ version: a.version, sha256: a.sha256, url: a.url, releaseDate: a['release-date'] });
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const out = a.out ?? path.join(root, 'packaging', 'winget', 'manifests', 'm', 'ms1963', 'MCCA', a.version);
    fs.mkdirSync(out, { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(out, name), text);
    console.log(`Wrote ${Object.keys(files).length} winget manifests to ${out}`);
  } catch (err) {
    console.error(`winget-manifests: ${err.message}`);
    process.exit(2);
  }
}
