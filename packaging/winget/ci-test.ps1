# winget test used by CI on windows-latest (administrator, winget preinstalled): real winget commands, no simulation.
#   pwsh packaging/winget/ci-test.ps1 -NewZip <portable zip of this build> -OldZip <portable zip of an older release>
# 1. serves both zips on http://127.0.0.1 and writes local manifests (scripts/winget-manifests.mjs) with their checksums,
# 2. winget validate, enable local manifests, winget install (old) and winget upgrade --manifest (new),
# 3. mcca --version / smoke test (help, doctor --no-model, web console, MCP initialize, mcp install) through the PATH,
# 4. winget uninstall: package folder and PATH entry gone, %USERPROFILE%\.mcca kept.
param(
  [Parameter(Mandatory = $true)][string]$NewZip,
  [Parameter(Mandatory = $true)][string]$OldZip
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Invoke-Native([string]$what, [scriptblock]$cmd) {
  & $cmd
  if ($LASTEXITCODE -ne 0) { throw "$what failed with exit code $LASTEXITCODE" }
}
function Update-SessionPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Get-ZipVersion($zip) { if ((Split-Path $zip -Leaf) -match '^mcca-v(.+)-windows-x64-portable\.zip$') { return $Matches[1] }; throw "unexpected file name $zip" }

$serve = Join-Path $env:RUNNER_TEMP 'winget-serve'
New-Item -ItemType Directory -Force $serve | Out-Null
Copy-Item $NewZip, $OldZip $serve
$NewVersion = Get-ZipVersion $NewZip
$OldVersion = Get-ZipVersion $OldZip

Step "winget $(winget --version)"
function Get-WingetVersion { [version]((winget --version).Trim().TrimStart('v') -replace '-.*$', '') }
$wv = Get-WingetVersion
if ($wv -lt [version]'1.28.0') {
  Step "winget $wv cannot read manifest schema 1.28.0: updating the winget client (Microsoft.WinGet.Client, Repair-WinGetPackageManager -Latest)"
  try {
    Set-PSRepository -Name PSGallery -InstallationPolicy Trusted
    Install-Module Microsoft.WinGet.Client -Force -Scope CurrentUser -AllowClobber -Repository PSGallery
    Import-Module Microsoft.WinGet.Client
    Repair-WinGetPackageManager -Latest -Force
  } catch { Write-Host "Repair-WinGetPackageManager failed: $($_.Exception.Message)" }
  Update-SessionPath
  $wv = Get-WingetVersion
  if ($wv -lt [version]'1.28.0') {
    Step "Still winget ${wv}: installing the latest winget-cli release from GitHub (msixbundle and its x64 dependencies)"
    $rel = Invoke-RestMethod https://api.github.com/repos/microsoft/winget-cli/releases/latest -Headers @{ 'User-Agent' = 'mcca-ci' }
    $dl = Join-Path $env:RUNNER_TEMP 'winget-cli'
    New-Item -ItemType Directory -Force $dl | Out-Null
    $bundle = Join-Path $dl 'winget.msixbundle'
    $deps = Join-Path $dl 'deps.zip'
    Invoke-WebRequest ($rel.assets | Where-Object name -eq 'Microsoft.DesktopAppInstaller_8wekyb3d8bbwe.msixbundle').browser_download_url -OutFile $bundle -UseBasicParsing
    Invoke-WebRequest ($rel.assets | Where-Object name -eq 'DesktopAppInstaller_Dependencies.zip').browser_download_url -OutFile $deps -UseBasicParsing
    Expand-Archive $deps (Join-Path $dl 'deps') -Force
    $appx = @(Get-ChildItem (Join-Path $dl 'deps') -Recurse -Include *.appx, *.msix | Where-Object { $_.FullName -match 'x64' } | ForEach-Object FullName)
    $list = ($appx | ForEach-Object { "'$_'" }) -join ','
    powershell.exe -NoProfile -Command "Add-AppxPackage -Path '$bundle' -DependencyPath $list -ForceApplicationShutdown"
    if ($LASTEXITCODE -ne 0) { throw "Add-AppxPackage failed ($LASTEXITCODE)" }
    Update-SessionPath
    $wv = Get-WingetVersion
  }
  Write-Host "winget is now $wv"
  if ($wv -lt [version]'1.28.0') { throw "could not update winget to 1.28 or newer (still $wv)" }
}

Step 'Serve the zips on http://127.0.0.1:8765'
$server = Start-Process python -ArgumentList '-m', 'http.server', '8765', '--bind', '127.0.0.1', '--directory', $serve -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 2

Step 'Write and validate the manifests'
$manifests = @{}
foreach ($v in @($OldVersion, $NewVersion)) {
  $zip = Join-Path $serve "mcca-v$v-windows-x64-portable.zip"
  $sha = (Get-FileHash -Algorithm SHA256 $zip).Hash
  $dir = Join-Path $env:RUNNER_TEMP "manifests\$v"
  Invoke-Native 'winget-manifests.mjs' { node (Join-Path $Repo 'scripts\winget-manifests.mjs') --version $v --sha256 $sha --url "http://127.0.0.1:8765/mcca-v$v-windows-x64-portable.zip" --release-date (Get-Date -Format 'yyyy-MM-dd') --out $dir }
  Invoke-Native "winget validate ($v)" { winget validate --manifest $dir --disable-interactivity }
  $manifests[$v] = $dir
}

Step 'Allow local manifests (administrator setting)'
Invoke-Native 'winget settings --enable LocalManifestFiles' { winget settings --enable LocalManifestFiles }

$common = @('--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity')
Step "winget install --manifest (MCCA $OldVersion)"
Invoke-Native 'winget install' { winget install --manifest $manifests[$OldVersion] @common }
Update-SessionPath
$v = (mcca --version | Out-String).Trim()
Write-Host $v
if ($v -notmatch [regex]::Escape("v$OldVersion")) { throw "expected v$OldVersion, got: $v" }
$keep = Join-Path $env:USERPROFILE '.mcca\ci-keep.txt'
New-Item -ItemType Directory -Force (Split-Path $keep) | Out-Null
Set-Content $keep 'keep'

if ($OldVersion -ne $NewVersion) {
  Step "winget upgrade --manifest (MCCA $NewVersion)"
  Invoke-Native 'winget upgrade' { winget upgrade --manifest $manifests[$NewVersion] @common }
} else {
  Step "Same version: winget install --manifest --force (MCCA $NewVersion)"
  Invoke-Native 'winget install --force' { winget install --manifest $manifests[$NewVersion] --force @common }
}
Update-SessionPath
$cmd = Get-Command mcca -ErrorAction Stop
Write-Host "mcca on PATH: $($cmd.Source)"
if ($cmd.Source -notmatch '\\WinGet\\Packages\\') { throw "mcca does not come from the winget package folder: $($cmd.Source)" }
$PackageDir = Split-Path $cmd.Source
$v = (mcca --version | Out-String).Trim()
Write-Host $v
if ($v -notmatch [regex]::Escape("v$NewVersion")) { throw "expected v$NewVersion after the upgrade, got: $v" }
Invoke-Native 'winget list' { winget list --id ms1963.MCCA --disable-interactivity }

Step 'Smoke test through the installed command (exit codes, stdin/stdout pipes, MCP config)'
$env:MCCA_SMOKE_EXPECT_INSTALL = 'winget'
Invoke-Native 'smoke test' { node (Join-Path $Repo 'scripts\smoke-package.mjs') $cmd.Source }
Remove-Item Env:MCCA_SMOKE_EXPECT_INSTALL
& mcca definitely-not-a-command *> $null
if ($LASTEXITCODE -eq 0) { throw 'an unknown command returned exit code 0 through the launcher' }
Write-Host "Exit codes pass through the launcher (unknown command -> $LASTEXITCODE)"

Step 'winget uninstall'
# A package installed from a local manifest is not linked to a winget source, so it is uninstalled through the same manifest.
Invoke-Native 'winget uninstall' { winget uninstall --manifest $manifests[$NewVersion] --disable-interactivity --accept-source-agreements }
Update-SessionPath
if (Test-Path $PackageDir) { throw "package folder still there: $PackageDir" }
if (Get-Command mcca -ErrorAction SilentlyContinue) { throw 'mcca is still on PATH' }
if (-not (Test-Path $keep)) { throw 'the user data folder %USERPROFILE%\.mcca was removed' }
Remove-Item $keep
Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
Write-Host "`nWINGET TEST PASSED" -ForegroundColor Green
