# Runs on the hosted Windows runner using the actual newly packaged CLI.
param([string]$ArchivePath = (Join-Path $PSScriptRoot '../../dist/releases/workanything-cli-win32-x64.zip'))
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$temporary = Join-Path ([IO.Path]::GetTempPath()) ('wa-install-test-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $temporary | Out-Null
$script:assets = Join-Path $temporary 'assets'
New-Item -ItemType Directory -Path $script:assets | Out-Null
$archive = 'workanything-cli-win32-x64.zip'
Copy-Item -LiteralPath $ArchivePath -Destination (Join-Path $script:assets $archive)
$hash = (Get-FileHash -LiteralPath (Join-Path $script:assets $archive)).Hash.ToLowerInvariant()
[IO.File]::WriteAllText((Join-Path $script:assets 'SHA256SUMS'), "$hash  $archive`n")
$fixtureAssets = $script:assets
$download = {
    param([switch]$UseBasicParsing, [string]$Uri, [string]$OutFile)
    $name = ([Uri]$Uri).Segments[-1]
    Copy-Item -LiteralPath (Join-Path $fixtureAssets $name) -Destination $OutFile
}.GetNewClosure()
Set-Item -Path Function:Invoke-WebRequest -Value $download
try {
    $directory = Join-Path $temporary 'user bin'
    & (Join-Path $root 'install.ps1') -InstallDir $directory -NoModifyPath
    if ($LASTEXITCODE -ne 0) { throw 'Installed CLI did not execute successfully' }
    $binary = Join-Path $directory 'wa.exe'
    $before = (Get-FileHash -LiteralPath $binary).Hash
    & $binary --help | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Installed CLI help failed' }
    if ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) {
        $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
        $dumpbin = @(& $vswhere -latest -products '*' -find 'VC\Tools\MSVC\**\bin\Hostx64\x64\dumpbin.exe')[0]
        if (-not $dumpbin) { throw 'MSVC dependency inspection tool was not found' }
        $dependencies = (& $dumpbin /dependents $binary | Out-String)
        if ($LASTEXITCODE -ne 0) { throw 'Windows dependency inspection failed' }
        if ($dependencies -match '(?i)(VCRUNTIME|MSVCP|MSVCR)[0-9_]*\.dll') { throw 'CLI unexpectedly requires a separate Visual C++ runtime installation' }
    }
    [IO.File]::WriteAllText((Join-Path $script:assets 'SHA256SUMS'), (('0' * 64) + "  $archive`n"))
    $rejected = $false
    try { & (Join-Path $root 'install.ps1') -InstallDir $directory -NoModifyPath } catch { $rejected = $_.Exception.Message -match 'checksum mismatch' }
    if (-not $rejected) { throw 'Corrupted checksum was accepted' }
    if ((Get-FileHash -LiteralPath $binary).Hash -ne $before) { throw 'Failed update changed the installed CLI' }
    $hostScope = if ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) { 'Windows native CLI' } else { 'non-Windows PowerShell logic fixture' }
    Write-Host "PASS $hostScope`: user directory, checksum rejection and existing installation preservation"
} finally { Remove-Item -LiteralPath $temporary -Recurse -Force }
