# ==============================================================================
# Mercury Computer Control Agent (MCCA) - one-line installer for Windows (PowerShell 5.1 or newer)
#   irm https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.ps1 | iex
#
# What it does (nothing else):
#   1. Uses your Node.js if it is new enough (>= 22.13; 23.x needs >= 23.4). Otherwise it downloads the
#      official Node.js build from nodejs.org into %USERPROFILE%\.mcca\node and checks its SHA-256.
#      Your system Node.js is never changed.
#   2. Downloads the MCCA release package from GitHub, checks its SHA-256 and installs it into %USERPROFILE%\.mcca\app.
#   3. Writes the launcher %USERPROFILE%\.mcca\bin\mcca.cmd and adds that folder to your user PATH.
#   Your settings, keys, memory and audit log in %USERPROFILE%\.mcca are never deleted or overwritten.
#
# Uninstall: delete the folders %USERPROFILE%\.mcca\app, %USERPROFILE%\.mcca\node and %USERPROFILE%\.mcca\bin
#            (delete %USERPROFILE%\.mcca to also remove settings and data) and remove ...\.mcca\bin from your user PATH.
#
# Options (environment variables): MCCA_VERSION, MCCA_RELEASE_URL, MCCA_NODE_DIST_URL, MCCA_NODE_MAJOR,
#   MCCA_USE_PRIVATE_NODE=1, MCCA_NO_START=1, MCCA_ASSUME_NO=1, MCCA_NO_PATH_EDIT=1 (same meaning as in install.sh)
# ==============================================================================
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

function Step($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m) { Write-Host "OK  $m" -ForegroundColor Green }
function Note($m) { Write-Host "Note: $m" -ForegroundColor Yellow }
function Fail($m) { Write-Host "Error: $m" -ForegroundColor Red; throw "MCCA installation failed: $m" }

$Repo = 'ms1963/Mercury-Computer-Control-Agent'
# %USERPROFILE% is the home folder Node.js (and therefore MCCA) uses on Windows.
$UserHome = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
$McCaDir = Join-Path $UserHome '.mcca'
$AppDir = Join-Path $McCaDir 'app'
$NodeDir = Join-Path $McCaDir 'node'
$BinDir = Join-Path $McCaDir 'bin'
$NodeDist = if ($env:MCCA_NODE_DIST_URL) { $env:MCCA_NODE_DIST_URL.TrimEnd('/') } else { 'https://nodejs.org/dist' }
$NodeMajor = if ($env:MCCA_NODE_MAJOR) { $env:MCCA_NODE_MAJOR } else { '22' }
$Tmp = Join-Path ([IO.Path]::GetTempPath()) ("mcca-install-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Tmp -Force | Out-Null

function Get-File($url, $file) {
  if ($url -like 'file://*') { Copy-Item -LiteralPath ([Uri]$url).LocalPath -Destination $file -Force; return }
  Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing
}
function Assert-Sha256($file, $expected, $what) {
  if (-not $expected) { Fail "No checksum found for $what; refusing to install it." }
  $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
  if ($got -ne $expected.ToLowerInvariant()) { Fail "The checksum of $what does not match (expected $expected, got $got). The download may be damaged or tampered with; nothing was changed." }
}
function Test-NodeVersion($v) {
  if (-not $v) { return $false }
  $m = [regex]::Match($v.Trim(), '^v?(\d+)\.(\d+)\.')
  if (-not $m.Success) { return $false }
  $major = [int]$m.Groups[1].Value; $minor = [int]$m.Groups[2].Value
  return ($major -gt 23) -or ($major -eq 23 -and $minor -ge 4) -or ($major -eq 22 -and $minor -ge 13)
}
function Get-NodeVersion($exe) { try { return (& $exe -v 2>$null | Out-String).Trim() } catch { return '' } }
$Interactive = ($env:MCCA_ASSUME_NO -ne '1') -and [Environment]::UserInteractive -and -not [Console]::IsInputRedirected
function Ask($q, $defaultYes) {
  if (-not $Interactive) { return $false }
  $suffix = if ($defaultYes) { '[Y/n]' } else { '[y/N]' }
  $a = Read-Host "$q $suffix"
  if (-not $a) { return $defaultYes }
  return $a -match '^[Yy]'
}

try {
  Write-Host ""
  Write-Host "Mercury Computer Control Agent (MCCA) installer" -ForegroundColor White
  Write-Host "https://github.com/$Repo`n"

  # ---------- platform ----------
  $arch = $null
  try { $arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() } catch { }
  if (-not $arch) { $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE } }
  switch -Regex ($arch) {
    '^(X64|AMD64)$' { $NodeArch = 'x64' }
    '^(Arm64|ARM64)$' { $NodeArch = 'arm64' }
    default { Fail "Unsupported processor $arch. MCCA supports Windows x64 and arm64." }
  }
  Ok "Platform: Windows $NodeArch"

  # ---------- Node.js ----------
  $NodeExe = $null
  if ($env:MCCA_USE_PRIVATE_NODE -ne '1') {
    $sys = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($sys) {
      $v = Get-NodeVersion $sys.Source
      if (Test-NodeVersion $v) { $NodeExe = $sys.Source; Ok "Using your Node.js $v ($NodeExe)" }
      else { Note "Your Node.js $v is too old for MCCA (needs 22.13 or newer). MCCA gets its own copy; your Node.js stays as it is." }
    }
  }
  $privateExe = Join-Path $NodeDir 'node.exe'
  if (-not $NodeExe -and (Test-Path $privateExe) -and (Test-NodeVersion (Get-NodeVersion $privateExe))) {
    $NodeExe = $privateExe; Ok "Using MCCA's private Node.js $(Get-NodeVersion $privateExe) ($NodeDir)"
  }
  if (-not $NodeExe) {
    Step "Downloading Node.js $NodeMajor for MCCA from $NodeDist (only for MCCA, into $NodeDir)"
    $sums = Join-Path $Tmp 'SHASUMS256.txt'
    Get-File "$NodeDist/latest-v$NodeMajor.x/SHASUMS256.txt" $sums
    $line = Get-Content $sums | Where-Object { $_ -match "\s(node-v[0-9][^\s]*-win-$NodeArch\.zip)$" } | Select-Object -First 1
    if (-not $line) { Fail "nodejs.org has no Node.js $NodeMajor build for win-$NodeArch." }
    $parts = $line -split '\s+'
    $zipName = $parts[1]; $zip = Join-Path $Tmp $zipName
    Get-File "$NodeDist/latest-v$NodeMajor.x/$zipName" $zip
    Assert-Sha256 $zip $parts[0] $zipName
    $unz = Join-Path $Tmp 'node'
    Expand-Archive -LiteralPath $zip -DestinationPath $unz -Force
    $inner = Get-ChildItem -LiteralPath $unz -Directory | Select-Object -First 1
    if (-not (Test-NodeVersion (Get-NodeVersion (Join-Path $inner.FullName 'node.exe')))) { Fail "The downloaded Node.js does not start or is too old." }
    New-Item -ItemType Directory -Path $McCaDir -Force | Out-Null
    $old = "$NodeDir.old"
    if (Test-Path $old) { Remove-Item -Recurse -Force $old }
    if (Test-Path $NodeDir) { Move-Item -LiteralPath $NodeDir -Destination $old }
    Move-Item -LiteralPath $inner.FullName -Destination $NodeDir
    if (Test-Path $old) { Remove-Item -Recurse -Force $old }
    $NodeExe = $privateExe
    Ok "Node.js $(Get-NodeVersion $NodeExe) installed for MCCA (checksum verified)"
  }

  # ---------- MCCA release package ----------
  if ($env:MCCA_RELEASE_URL) { $Base = $env:MCCA_RELEASE_URL.TrimEnd('/') }
  elseif ($env:MCCA_VERSION) { $Base = "https://github.com/$Repo/releases/download/v$($env:MCCA_VERSION.TrimStart('v'))" }
  else { $Base = "https://github.com/$Repo/releases/latest/download" }
  Step "Downloading MCCA from $Base"
  $relSums = Join-Path $Tmp 'SHA256SUMS.txt'
  try { Get-File "$Base/SHA256SUMS.txt" $relSums } catch { Fail "Could not download the MCCA checksum list from $Base ($($_.Exception.Message)). Nothing was changed." }
  $entries = Get-Content $relSums | ForEach-Object { $p = $_ -split '\s+', 2; if ($p.Count -eq 2) { [pscustomobject]@{ Sum = $p[0]; Name = $p[1].TrimStart('*').Trim() } } }
  if ($env:MCCA_VERSION) { $Pkg = "mcca-v$($env:MCCA_VERSION.TrimStart('v'))-package.tgz" }
  else { $Pkg = ($entries | Where-Object { $_.Name -match '^mcca-v[0-9][0-9A-Za-z.+-]*-package\.tgz$' } | Select-Object -First 1).Name }
  if (-not $Pkg) { Fail "This release has no installable package (mcca-v<version>-package.tgz)." }
  $PkgSum = ($entries | Where-Object { $_.Name -eq $Pkg } | Select-Object -First 1).Sum
  $Version = $Pkg -replace '^mcca-v', '' -replace '-package\.tgz$', ''
  $tgz = Join-Path $Tmp $Pkg
  try { Get-File "$Base/$Pkg" $tgz } catch { Fail "Could not download $Pkg; nothing was changed." }
  Assert-Sha256 $tgz $PkgSum $Pkg
  $ext = Join-Path $Tmp 'pkg'
  New-Item -ItemType Directory -Path $ext -Force | Out-Null
  $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (-not (Test-Path $tar)) { $tar = 'tar' }
  & $tar -xzf $tgz -C $ext
  if ($LASTEXITCODE -ne 0) { Fail "Could not unpack $Pkg (tar.exe failed); nothing was changed." }
  $entry = Join-Path $ext 'package\bin\mcca.js'
  if (-not (Test-Path $entry)) { Fail "$Pkg does not contain bin\mcca.js; nothing was changed." }
  & $NodeExe $entry version | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail "The downloaded MCCA $Version does not start with $NodeExe; nothing was changed." }
  New-Item -ItemType Directory -Path $AppDir -Force | Out-Null
  $dest = Join-Path $AppDir $Version
  $destOld = "$dest.old"
  if (Test-Path $destOld) { Remove-Item -Recurse -Force $destOld }
  if (Test-Path $dest) { Move-Item -LiteralPath $dest -Destination $destOld }
  Move-Item -LiteralPath (Join-Path $ext 'package') -Destination $dest
  if (Test-Path $destOld) { Remove-Item -Recurse -Force $destOld }
  Ok "MCCA $Version downloaded and verified"

  # ---------- launcher (written to a temporary file, then moved into place) ----------
  New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
  $launcher = Join-Path $BinDir 'mcca.cmd'
  $content = "@echo off`r`nrem MCCA launcher written by install.ps1`r`n`"$NodeExe`" `"$dest\bin\mcca.js`" %*`r`n"
  $tmpLauncher = Join-Path $Tmp 'mcca.cmd'
  [IO.File]::WriteAllText($tmpLauncher, $content, (New-Object System.Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $tmpLauncher -Destination $launcher -Force
  # Older installers (<= 0.8.x) wrote mcca.cmd into WindowsApps, which comes first on PATH: point it at the new version too.
  $legacy = Join-Path $UserHome 'AppData\Local\Microsoft\WindowsApps\mcca.cmd'
  if (Test-Path $legacy) { [IO.File]::WriteAllText($legacy, $content, (New-Object System.Text.UTF8Encoding($false))); Ok "Updated the old launcher $legacy" }
  Get-ChildItem -LiteralPath $AppDir -Directory | Where-Object { $_.FullName -ne $dest } | ForEach-Object { Remove-Item -Recurse -Force $_.FullName }
  $ver = (& $launcher version | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) { Fail "The launcher $launcher does not work." }
  Ok "Installed: $ver"

  # ---------- old git-based installation (MCCA <= 0.8.x) ----------
  $oldRepo = Join-Path $McCaDir 'repo'
  if (Test-Path $oldRepo) {
    $clean = $false
    $git = Get-Command git -ErrorAction SilentlyContinue
    if ($git -and (Test-Path (Join-Path $oldRepo '.git'))) {
      try {
        $status = & git -C $oldRepo status --porcelain 2>$null
        if ($LASTEXITCODE -eq 0 -and -not $status) { $clean = $true }
      } catch { $clean = $false }
    }
    if ($clean) { Remove-Item -Recurse -Force $oldRepo; Ok "Removed the old git-based copy in $oldRepo (it had no local changes)." }
    else {
      $backup = Join-Path $McCaDir ("repo-backup-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
      Move-Item -LiteralPath $oldRepo -Destination $backup
      Note "The old copy in $oldRepo had local changes (or could not be checked). It was moved to $backup. Delete it when you no longer need it."
    }
  }

  # ---------- PATH ----------
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not $userPath) { $userPath = '' }
  $onUserPath = ($userPath -split ';' | Where-Object { $_.TrimEnd('\') -ieq $BinDir.TrimEnd('\') }).Count -gt 0
  if (-not $onUserPath -and $env:MCCA_NO_PATH_EDIT -ne '1') {
    $newPath = if ($userPath) { "$($userPath.TrimEnd(';'));$BinDir" } else { $BinDir }
    [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
    Ok "Added $BinDir to your user PATH. New terminal windows find `"mcca`" automatically."
  }
  if (($env:Path -split ';') -notcontains $BinDir) { $env:Path = "$BinDir;$env:Path" }

  Write-Host ""
  Write-Host "MCCA $Version is installed." -ForegroundColor Green
  Write-Host ""
  Write-Host "Next step: type  mcca start" -ForegroundColor White
  Write-Host "  A page opens in your browser. It helps you choose an AI model, paste your key,"
  Write-Host "  check that MCCA may use your screen, and run a first small test task."
  Write-Host ""
  Write-Host "Update: run this installer again."
  Write-Host "Uninstall: delete $AppDir, $NodeDir and $BinDir, and remove $BinDir from your user PATH."
  Write-Host "(Your settings and data stay in $McCaDir; delete that folder too to remove everything.)"
  Write-Host ""
  if ($env:MCCA_NO_START -ne '1' -and (Ask 'Start the guided setup now?' $true)) { & $launcher start }
}
finally {
  Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
}
