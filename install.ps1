# External Windows x64 CLI installer; no Task, Node, Rust or administrator access.
param(
    [string]$Version = '',
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'WorkAnything\bin'),
    [switch]$NoModifyPath,
    [switch]$Force
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
if ($Version -and $Version -cnotmatch '^v[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.-]+)?$') { throw 'Use -Version v1.2.3 or v1.2.3-rc.1' }
$arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if ($arch -ne 'AMD64') { throw 'The Windows CLI currently supports x64 only. Windows ARM64 is not a published target.' }
if (-not [IO.Path]::IsPathRooted($InstallDir)) { throw 'InstallDir must be an absolute path' }
$archive = 'workanything-cli-win32-x64.zip'
$base = 'https://github.com/ev3rlit/workanything/releases'
$base += if ($Version) { "/download/$Version" } else { '/latest/download' }
$temporary = Join-Path ([IO.Path]::GetTempPath()) ('workanything-install-' + [guid]::NewGuid())
$staged = $null
New-Item -ItemType Directory -Path $temporary | Out-Null
try {
    try {
        Invoke-WebRequest -UseBasicParsing -Uri "$base/$archive" -OutFile (Join-Path $temporary $archive)
        Invoke-WebRequest -UseBasicParsing -Uri "$base/SHA256SUMS" -OutFile (Join-Path $temporary 'SHA256SUMS')
    } catch {
        throw "Download failed: $($_.Exception.Message). The repository is currently private; anonymous installation requires public release assets. This installer does not request GitHub credentials."
    }
    $entries = @(Get-Content -LiteralPath (Join-Path $temporary 'SHA256SUMS') | Where-Object { $_ -cmatch ('^[0-9a-f]{64}  ' + [regex]::Escape($archive) + '$') })
    if ($entries.Count -ne 1) { throw 'Missing or ambiguous SHA256SUMS entry' }
    $expected = $entries[0].Substring(0, 64)
    $actual = (Get-FileHash -LiteralPath (Join-Path $temporary $archive) -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -cne $expected) { throw 'CLI checksum mismatch; existing installation was preserved' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead((Join-Path $temporary $archive))
    try {
        foreach ($entry in $zip.Entries) {
            $name = $entry.FullName.Replace('\', '/')
            if ($name.StartsWith('/') -or $name -match '(^|/)\.\.(/|$)' -or $name -match ':') { throw 'Invalid archive path' }
            if ($name -notin @('wa.exe', 'VERSION', 'notices/') -and -not $name.StartsWith('notices/')) { throw "Unexpected archive entry: $name" }
        }
    } finally { $zip.Dispose() }
    $package = Join-Path $temporary 'package'
    Expand-Archive -LiteralPath (Join-Path $temporary $archive) -DestinationPath $package
    $binary = Join-Path $package 'wa.exe'
    $installedVersion = (Get-Content -LiteralPath (Join-Path $package 'VERSION') -Raw).Trim()
    if ($Version -and $installedVersion -cne $Version) { throw 'CLI version mismatch' }
    & $binary --help | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'CLI executable failed its initial --help check' }
    $destination = Join-Path $InstallDir 'wa.exe'
    $metadata = Join-Path $InstallDir '.workanything-cli'
    if ((Test-Path -LiteralPath $destination) -and -not (Test-Path -LiteralPath (Join-Path $metadata 'VERSION')) -and -not $Force) { throw "Refusing to replace an existing $destination. Choose -InstallDir or explicitly use -Force." }
    New-Item -ItemType Directory -Path $metadata -Force | Out-Null
    $staged = Join-Path $InstallDir ('.wa-install-' + [guid]::NewGuid() + '.exe')
    Copy-Item -LiteralPath $binary -Destination $staged
    Copy-Item -LiteralPath (Join-Path $package 'notices') -Destination $metadata -Recurse -Force
    Move-Item -LiteralPath $staged -Destination $destination -Force
    $staged = $null
    Copy-Item -LiteralPath (Join-Path $package 'VERSION') -Destination (Join-Path $metadata 'VERSION') -Force
    if (-not $NoModifyPath) {
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        if ($InstallDir -notin @($userPath -split ';')) {
            $newPath = if ($userPath) { "$userPath;$InstallDir" } else { $InstallDir }
            [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
        }
        if ($InstallDir -notin @($env:Path -split ';')) { $env:Path += ";$InstallDir" }
    }
    Write-Host "Installed WorkAnything CLI $installedVersion`: $destination"
    Write-Host 'Run: wa --help'
} finally {
    if ($staged -and (Test-Path -LiteralPath $staged)) { Remove-Item -LiteralPath $staged -Force }
    Remove-Item -LiteralPath $temporary -Recurse -Force
}
