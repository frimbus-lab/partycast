# Installs one PartyCast Windows installer silently for the current user, checks that the
# installed executable is built for the expected architecture, starts it and checks that
# it is still running after a while, then uninstalls it and checks that its folder is
# gone. Runs on a disposable CI runner (ci.yml, desktop-build.yml, release-desktop.yml);
# on a machine that already has PartyCast installed it would replace that copy.
#
# Usage: pwsh scripts/windows-package-test.ps1 -Installer <file.exe> -Arch <x64|arm64>
param(
  [Parameter(Mandatory = $true)] [string] $Installer,
  [Parameter(Mandatory = $true)] [ValidateSet('x64', 'arm64')] [string] $Arch
)
$ErrorActionPreference = 'Stop'

# IMAGE_FILE_HEADER.Machine of a PE file: 0x8664 is x64, 0xAA64 is arm64.
function Get-Machine([string] $Path) {
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  $pe = [System.BitConverter]::ToInt32($bytes, 0x3C)
  switch ([System.BitConverter]::ToUInt16($bytes, $pe + 4)) {
    0x8664 { return 'x64' }
    0xAA64 { return 'arm64' }
    default { return 'other' }
  }
}

# Where the installer put PartyCast, as its uninstall entry says.
function Get-UninstallEntry {
  Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -like 'PartyCast*' } | Select-Object -First 1
}

Write-Host "Installing $Installer ($Arch) on $env:PROCESSOR_ARCHITECTURE"
$setup = Start-Process -FilePath $Installer -ArgumentList '/S' -Wait -PassThru
if ($setup.ExitCode -ne 0) { throw "The installer exited with $($setup.ExitCode)" }
$entry = Get-UninstallEntry
if (-not $entry) { throw 'The installer registered no uninstall entry for PartyCast' }
# UninstallString is the quoted uninstaller, in the install folder, perhaps with arguments.
if (-not ($entry.UninstallString -match '^"([^"]+)"')) { throw "Unexpected UninstallString: $($entry.UninstallString)" }
$uninstaller = $Matches[1]
$dir = if ($entry.InstallLocation) { $entry.InstallLocation } else { Split-Path $uninstaller }
Write-Host "Installed $($entry.DisplayName) $($entry.DisplayVersion) in $dir"
Get-ChildItem $dir | Select-Object -ExpandProperty Name | Write-Host

$exe = Join-Path $dir 'partycast.exe'
if (-not (Test-Path $exe)) { throw "$exe is missing after the install" }
$machine = Get-Machine $exe
if ($machine -ne $Arch) { throw "partycast.exe is built for $machine, not $Arch" }
foreach ($license in 'LICENSE.txt', 'NOTICE.txt', 'THIRD_PARTY_NOTICES.txt', 'selfie-segmenter-NOTICE.txt') {
  if (-not (Test-Path (Join-Path $dir "resources\licenses\$license"))) { throw "licenses\$license is missing" }
}
# Background blur's model and WebAssembly ship in app.asar, whose header names them (ADR 0037).
$asar = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes((Join-Path $dir 'resources\app.asar')))
foreach ($asset in 'selfie_segmenter_landscape-', 'vision_wasm_module_internal-') {
  if (-not $asar.Contains($asset)) { throw "app.asar has no $asset*" }
}
Write-Host "partycast.exe is $machine."

$profileDir = Join-Path $env:RUNNER_TEMP 'partycast-profile'
$app = Start-Process -FilePath $exe -ArgumentList "--user-data-dir=$profileDir" -PassThru
Start-Sleep -Seconds 20
if ($app.HasExited) { throw "PartyCast exited during start, with $($app.ExitCode)" }
Write-Host 'PartyCast is running.'
Get-Process -Name partycast -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 3

# The uninstaller copies itself elsewhere and returns at once, so wait for the folder.
$uninstall = Start-Process -FilePath $uninstaller -ArgumentList '/S', '/currentuser' -Wait -PassThru
if ($uninstall.ExitCode -ne 0) { throw "The uninstaller exited with $($uninstall.ExitCode)" }
for ($i = 0; $i -lt 30 -and (Test-Path $exe); $i++) { Start-Sleep -Seconds 1 }
if (Test-Path $exe) { throw "$exe is still there after uninstalling" }
if (Get-UninstallEntry) { throw 'The uninstall entry is still registered' }
Write-Host "PASS: the $Arch installer installs, starts and uninstalls."
