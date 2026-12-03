# Maintainer script: builds the VSIX and packages it into release\VS-Next-Setup-<version>.exe.
# -NoBuild reuses the existing vs-next.vsix next to this script (to repackage only).
param([switch]$NoBuild)
# Bump $Version for every release you hand out.
$Version = '0.1.0'
$ErrorActionPreference = 'Stop'

if (-not $NoBuild) {
    # Git Bash GNU tar breaks on C: paths in script/ffmpeg-helper.ts; Windows bsdtar works.
    $env:Path = "$env:WINDIR\System32;$env:Path"
    Push-Location (Join-Path $PSScriptRoot '..\packages\kilo-vscode')
    try { bun run snapshot:build; if ($LASTEXITCODE -ne 0) { throw 'bun run snapshot:build failed' } }
    finally { Pop-Location }

    $snap = Join-Path ([IO.Path]::GetTempPath()) 'kilo-vscode-snapshots'
    $vsix = Get-ChildItem -LiteralPath $snap -Filter *.vsix | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $vsix) { throw "No .vsix found in $snap" }
    Copy-Item -LiteralPath $vsix.FullName -Destination (Join-Path $PSScriptRoot 'vs-next.vsix') -Force
}

$release = Join-Path $PSScriptRoot 'release'
New-Item -ItemType Directory -Force -Path $release | Out-Null
$exe = Join-Path $release "VS-Next-Setup-$Version.exe"

# The exe is setup.cs with payload.zip embedded, compiled by the C# compiler that ships with Windows.
$payload = Join-Path $env:TEMP 'vs-next-payload.zip'
$files = 'install.ps1', 'uninstall.ps1', 'vs-next.vsix' | ForEach-Object { Join-Path $PSScriptRoot $_ }
Compress-Archive -LiteralPath $files -DestinationPath $payload -Force
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /target:exe /platform:x64 /optimize "/out:$exe" "/resource:$payload,payload.zip" `
    /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll `
    (Join-Path $PSScriptRoot 'setup.cs')
if ($LASTEXITCODE -ne 0) { throw "csc failed (exit $LASTEXITCODE)" }
Remove-Item -LiteralPath $payload -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.txt') -Destination $release -Force

Write-Host "Built $exe"
Write-Host 'To publish, run:'
Write-Host "  gh release create v$Version `"$exe`" `"$release\README.txt`" --title `"VS Next $Version`" --notes `"VS Next $Version`""
