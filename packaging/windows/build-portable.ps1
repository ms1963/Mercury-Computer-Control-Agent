# Builds the Windows portable package mcca-v<version>-windows-x64-portable.zip (the file winget installs).
#
#   pwsh packaging/windows/build-portable.ps1 -PackageTgz dist\mcca-0.10.0.tgz -OutDir dist\winget
#
# Contents:  mcca.exe (launcher, compiled here from McaLauncher.cs with the .NET Framework C# compiler of Windows)
#            node\node.exe + node\LICENSE (official Node.js build from nodejs.org, SHA-256 checked against SHASUMS256.txt)
#            app\ (the MCCA npm package: compiled JavaScript, no dependencies)   LICENSE   README.txt
# Nothing needs administrator rights; settings and data stay in %USERPROFILE%\.mcca.
param(
  [Parameter(Mandatory = $true)][string]$PackageTgz,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string]$NodeMajor = '22',
  [string]$NodeDist = 'https://nodejs.org/dist'
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$work = Join-Path ([IO.Path]::GetTempPath()) ("mcca-portable-" + [Guid]::NewGuid().ToString('N'))
$stage = Join-Path $work 'stage'
New-Item -ItemType Directory -Force -Path $stage, $OutDir | Out-Null
try {
  # 1. MCCA package
  tar -xzf $PackageTgz -C $work
  if ($LASTEXITCODE -ne 0) { throw "could not unpack $PackageTgz" }
  $pkgJson = Get-Content (Join-Path $work 'package\package.json') -Raw | ConvertFrom-Json
  $version = $pkgJson.version
  Move-Item (Join-Path $work 'package') (Join-Path $stage 'app')

  # 2. Node.js (official build, checksum verified)
  $sums = Join-Path $work 'SHASUMS256.txt'
  Invoke-WebRequest "$NodeDist/latest-v$NodeMajor.x/SHASUMS256.txt" -OutFile $sums -UseBasicParsing
  $line = Get-Content $sums | Where-Object { $_ -match '\s(node-v[0-9][^\s]*-win-x64\.zip)$' } | Select-Object -First 1
  if (-not $line) { throw "nodejs.org has no Node.js $NodeMajor build for win-x64" }
  $expected, $zipName = $line -split '\s+'
  $nodeZip = Join-Path $work $zipName
  Invoke-WebRequest "$NodeDist/latest-v$NodeMajor.x/$zipName" -OutFile $nodeZip -UseBasicParsing
  $got = (Get-FileHash -Algorithm SHA256 $nodeZip).Hash.ToLowerInvariant()
  if ($got -ne $expected) { throw "checksum mismatch for $zipName (expected $expected, got $got)" }
  Expand-Archive $nodeZip -DestinationPath (Join-Path $work 'node') -Force
  $nodeSrc = Get-ChildItem (Join-Path $work 'node') -Directory | Select-Object -First 1
  New-Item -ItemType Directory -Force -Path (Join-Path $stage 'node') | Out-Null
  Copy-Item (Join-Path $nodeSrc.FullName 'node.exe') (Join-Path $stage 'node\node.exe')
  Copy-Item (Join-Path $nodeSrc.FullName 'LICENSE') (Join-Path $stage 'node\LICENSE')
  $nodeVersion = (& (Join-Path $stage 'node\node.exe') -v).Trim()
  Write-Host "Node.js $nodeVersion ($zipName, SHA-256 $got)"

  # 3. Launcher
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
  if (-not (Test-Path $csc)) { throw 'the .NET Framework 4 C# compiler (csc.exe) was not found' }
  $src = Join-Path $work 'McaLauncher.cs'
  $numeric = ($version -replace '[-+].*$', '')
  (Get-Content (Join-Path $PSScriptRoot 'McaLauncher.cs') -Raw).Replace('@VERSION@', $numeric) | Set-Content -Encoding UTF8 $src
  & $csc /nologo /optimize+ /target:exe /platform:anycpu "/out:$(Join-Path $stage 'mcca.exe')" $src
  if ($LASTEXITCODE -ne 0) { throw 'compiling the launcher failed' }

  # 4. Licences and a short read-me
  Copy-Item (Join-Path $stage 'app\LICENSE') (Join-Path $stage 'LICENSE')
  @"
Mercury Computer Control Agent (MCCA) $version - Windows portable package (x64)
https://github.com/ms1963/Mercury-Computer-Control-Agent

mcca.exe        starts MCCA (it runs node\node.exe app\bin\mcca.js with your arguments)
node\           Node.js $nodeVersion, official build from nodejs.org (licence: node\LICENSE)
app\            MCCA $version (licence: LICENSE, MIT)

First step: open a terminal in this folder and type  .\mcca.exe start
Settings, keys, memory and the audit log are kept in %USERPROFILE%\.mcca, not in this folder.
The files are not code-signed: Windows SmartScreen or antivirus programs may warn about mcca.exe.
"@ | Set-Content -Encoding UTF8 (Join-Path $stage 'README.txt')

  # 5. Smoke test of the staged package, then zip (forward slashes in entry names)
  $v = (& (Join-Path $stage 'mcca.exe') --version | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or $v -notmatch [regex]::Escape("v$version")) { throw "the staged mcca.exe does not start correctly: $v" }
  Write-Host "Staged package works: $v"
  $zip = Join-Path (Resolve-Path $OutDir) "mcca-v$version-windows-x64-portable.zip"
  if (Test-Path $zip) { Remove-Item $zip }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip, [IO.Compression.CompressionLevel]::Optimal, $false)
  $sha = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLowerInvariant()
  Write-Host "Built $zip"
  Write-Host "SHA256 $sha"
  [pscustomobject]@{ Zip = $zip; Sha256 = $sha; Version = $version; Node = $nodeVersion } | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $OutDir 'portable.json')
}
finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
