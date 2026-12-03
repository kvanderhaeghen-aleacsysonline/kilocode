param([switch]$RemoveModels)
# VS Next uninstaller. Windows PowerShell 5.1, per-user.
$ErrorActionPreference = 'Stop'

if (Get-Process llama-server -ErrorAction SilentlyContinue) {
    Get-Process llama-server | Stop-Process -Force
    Write-Host '[OK] Stopped llama-server'
}

$code = $null
$cmd = Get-Command code -ErrorAction SilentlyContinue
if ($cmd) { $code = $cmd.Source }
else {
    foreach ($p in "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd", 'C:\Program Files\Microsoft VS Code\bin\code.cmd') {
        if (Test-Path -LiteralPath $p) { $code = $p; break }
    }
}
if ($code) {
    $ErrorActionPreference = 'Continue'   # native stderr must not abort
    & $code --uninstall-extension vs-next.vs-next 2>&1 | Out-Null
    $ErrorActionPreference = 'Stop'
    Write-Host '[OK] Removed VS Code extension vs-next.vs-next'
} else { Write-Host '[WARN] VS Code CLI not found, extension not removed' }

$paths = @("$env:LOCALAPPDATA\Programs\vs-next", "$env:LOCALAPPDATA\vs-next")
if ($RemoveModels) {
    foreach ($root in "$env:LOCALAPPDATA\llama.cpp", "$env:USERPROFILE\.cache\huggingface\hub") {
        if (Test-Path -LiteralPath $root) { $paths += (Get-ChildItem -LiteralPath $root -Filter '*sweep-next-edit*' | ForEach-Object { $_.FullName }) }
    }
}
foreach ($p in $paths) {
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force; Write-Host "[OK] Removed $p" }
}
Write-Host 'Done.'
