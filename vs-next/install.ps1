# VS Next installer. Windows PowerShell 5.1, per-user, no admin, safe to re-run.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'
$ProgressPreference = 'SilentlyContinue'

$LlamaBuild = 'b12843'
$Model7B    = 'henrik3/sweep-next-edit-v2-7B-GGUF:q4_k_m'  # community GGUF of sweepai/sweep-next-edit-v2-7B
$Port       = 18080
$Model15B   = 'sweepai/sweep-next-edit-1.5B:Q8_0'

# llama.cpp release asset names (fix here if upstream renames them)
$AssetCuda   = "llama-$LlamaBuild-bin-win-cuda-12.4-x64.zip"
$AssetCudart = 'cudart-llama-bin-win-cuda-12.4-x64.zip'
$AssetVulkan = "llama-$LlamaBuild-bin-win-vulkan-x64.zip"

$AppDir    = Join-Path $env:LOCALAPPDATA 'Programs\vs-next'
$LlamaDir  = Join-Path $AppDir 'llama.cpp'
$LlamaExe  = Join-Path $LlamaDir 'llama-server.exe'
$ConfigDir = Join-Path $env:LOCALAPPDATA 'vs-next'

function Step($name, [scriptblock]$body) {
    try { & $body; Write-Host "[OK] $name" }
    catch {
        Write-Host "[FAIL] $name"
        Write-Host "       $($_.Exception.Message)"
        exit 1
    }
}

# Native tools may write to stderr; don't let that abort under 'Stop'.
function Invoke-Native($exe, [string[]]$arguments) {
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { $out = & $exe @arguments 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $old }
    if ($LASTEXITCODE -ne 0) { throw "$exe $($arguments -join ' ') failed (exit $LASTEXITCODE): $($out -join ' ')" }
    return $out
}

function Get-HealthCode {
    try { return [int](Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 5).StatusCode }
    catch {
        if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
        return 0
    }
}

$code = $null
Step 'Find VS Code' {
    $cmd = Get-Command code -ErrorAction SilentlyContinue
    if ($cmd) { $script:code = $cmd.Source; return }
    foreach ($p in "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd", 'C:\Program Files\Microsoft VS Code\bin\code.cmd') {
        if (Test-Path -LiteralPath $p) { $script:code = $p; return }
    }
    throw 'Install VS Code first (https://code.visualstudio.com), then run this again.'
}

$flavor = 'vulkan'; $model = $Model15B; $ctx = 8192
Step 'Detect GPU' {
    $smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
    $smiPath = $null
    if ($smi) { $smiPath = $smi.Source }
    else {
        foreach ($p in "$env:WINDIR\System32\nvidia-smi.exe", 'C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe') {
            if (Test-Path -LiteralPath $p) { $smiPath = $p; break }
        }
    }
    $mib = 0
    if ($smiPath) {
        $lines = Invoke-Native $smiPath @('--query-gpu=memory.total', '--format=csv,noheader,nounits')
        foreach ($l in $lines) { $n = 0; if ([int]::TryParse($l.Trim(), [ref]$n) -and $n -gt $mib) { $mib = $n } }
    }
    if ($mib -ge 12288) {
        $script:flavor = 'cuda'; $script:ctx = 24576
        if ($Model7B -ne 'REPLACE_7B') { $script:model = $Model7B }
    }
    elseif ($mib -ge 4096) { $script:flavor = 'cuda' }
    else { Write-Host '[WARN] No NVIDIA GPU with 4 GB+ found: using Vulkan, it will be slower.' }
    Write-Host "       GPU memory: $mib MiB, build: $flavor, model: $($script:model)"
}

Step 'Install llama.cpp' {
    $marker = Join-Path $LlamaDir 'build.txt'
    $want = "$LlamaBuild-$flavor"
    if ((Test-Path -LiteralPath $LlamaExe) -and (Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -Raw).Trim() -eq $want)) {
        Write-Host '       already installed'; return
    }
    # Wait for exit: Windows keeps the DLLs locked until the process is gone.
    $running = Get-Process llama-server -ErrorAction SilentlyContinue
    if ($running) { $running | Stop-Process -Force; $running | Wait-Process -Timeout 15 -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $LlamaDir) { Remove-Item -LiteralPath $LlamaDir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $LlamaDir | Out-Null
    $base = "https://github.com/ggml-org/llama.cpp/releases/download/$LlamaBuild"
    if ($flavor -eq 'cuda') { $assets = @($AssetCuda, $AssetCudart) } else { $assets = @($AssetVulkan) }
    foreach ($a in $assets) {
        $zip = Join-Path $env:TEMP $a
        Write-Host "       downloading $a"
        Invoke-WebRequest -UseBasicParsing -Uri "$base/$a" -OutFile $zip
        Expand-Archive -LiteralPath $zip -DestinationPath $LlamaDir -Force
        Remove-Item -LiteralPath $zip -Force
    }
    if (-not (Test-Path -LiteralPath $LlamaExe)) { throw "llama-server.exe not found in $LlamaDir after extract" }
    [IO.File]::WriteAllText($marker, $want)
}

Step 'Write config' {
    New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
    $json = @{ llamaServer = $LlamaExe; model = $model; ctx = $ctx; port = $Port } | ConvertTo-Json
    [IO.File]::WriteAllText((Join-Path $ConfigDir 'config.json'), $json, (New-Object Text.UTF8Encoding $false))
    # The setup .exe runs from a temp folder that is deleted afterwards; keep the uninstaller.
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'uninstall.ps1') -Destination $ConfigDir -Force
}

Step 'Download and start model' {
    if ((Get-HealthCode) -eq 200) { Write-Host '       server already running'; return }
    # These args MUST match what the VS Next extension uses to start the server.
    $srvArgs = @('-hf', $model, '--host', '127.0.0.1', '--port', "$Port", '-ngl', '99', '-c', "$ctx", '--cache-reuse', '256')
    $proc = Start-Process -FilePath $LlamaExe -ArgumentList $srvArgs -WindowStyle Hidden -PassThru
    Write-Host '       downloading/loading model (first run can take several minutes)' -NoNewline
    $deadline = (Get-Date).AddMinutes(15)
    while ($true) {
        if ($proc.HasExited) { Write-Host ''; throw "llama-server exited (code $($proc.ExitCode))" }
        if ((Get-HealthCode) -eq 200) { break }   # 503 = still loading
        if ((Get-Date) -gt $deadline) { Write-Host ''; throw 'Timed out after 15 minutes waiting for the model' }
        Write-Host '.' -NoNewline
        Start-Sleep -Seconds 3
    }
    Write-Host ''
}

Step 'Install VS Code extension' {
    $vsix = Join-Path $PSScriptRoot 'vs-next.vsix'
    if (-not (Test-Path -LiteralPath $vsix)) { throw "vs-next.vsix not found next to install.ps1 ($PSScriptRoot)" }
    $installed = Invoke-Native $code @('--list-extensions')
    if ($installed -match '(?i)^kilocode\.kilo-code$') { Invoke-Native $code @('--uninstall-extension', 'kilocode.kilo-code') | Out-Null }
    Invoke-Native $code @('--install-extension', $vsix, '--force') | Out-Null
}

Write-Host 'Done. Restart VS Code. If Copilot is on, VS Next will offer to turn its suggestions off.'
