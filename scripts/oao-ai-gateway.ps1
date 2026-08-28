# OAO 本地 AI 统一网关 — 启动 / 迁移 AnythingLLM 端口
param(
    [ValidateSet('', 'ensure', 'migrate', 'start', 'status')]
    [string]$Action = '',
    [switch]$NoPause
)

# Windows PowerShell 5.1 + chcp 65001 会把中文打成「服服务务器器」。
if ($PSVersionTable.PSVersion.Major -ge 6) {
    $utf8 = [Text.UTF8Encoding]::new($false)
    [Console]::OutputEncoding = $utf8
    $OutputEncoding = $utf8
}
$ErrorActionPreference = 'Continue'

$Root = Split-Path $PSScriptRoot -Parent
$GatewayJs = Join-Path $PSScriptRoot 'oao-ai-gateway.js'
$GatewayPort = 18771
$AnythingLLMPort = 3001
$AnythingLLMFallbackPort = 3002

function Find-AnythingLLMStorageEnv {
    $candidates = @(
        (Join-Path $env:APPDATA 'anythingllm-desktop\storage\.env'),
        (Join-Path $env:APPDATA 'AnythingLLM\storage\.env'),
        (Join-Path $env:APPDATA 'anythingllm\storage\.env'),
        (Join-Path $env:USERPROFILE '.anythingllm\storage\.env')
    )
    foreach ($path in $candidates) {
        if (Test-Path -LiteralPath $path) { return $path }
    }
    return $null
}

function Test-HttpJsonService {
    param(
        [string]$Uri,
        [string]$MustMatch = '',
        [int]$TimeoutSec = 3
    )
    try {
        $r = Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec $TimeoutSec
        if ($r.StatusCode -lt 200 -or $r.StatusCode -ge 300) { return $false }
        if ($MustMatch -and $r.Content -notmatch $MustMatch) { return $false }
        return $true
    } catch {
        return $false
    }
}

function Test-OaoAiGateway {
    return Test-HttpJsonService -Uri "http://127.0.0.1:${GatewayPort}/health" -MustMatch 'oao-ai-gateway'
}

function Test-AnythingLLMOnPort {
    param(
        [int]$Port,
        [int]$TimeoutSec = 2
    )
    return Test-HttpJsonService -Uri "http://127.0.0.1:${Port}/api/ping" -MustMatch 'online' -TimeoutSec $TimeoutSec
}

function Get-AnythingLLMReadyPort {
    foreach ($port in @($AnythingLLMPort, $AnythingLLMFallbackPort)) {
        if (Test-AnythingLLMOnPort -Port $port -TimeoutSec 1) { return $port }
    }
    foreach ($line in @(netstat -ano 2>$null | Select-String 'LISTENING')) {
        if ($line.Line -match '127\.0\.0\.1:(\d+)') {
            $n = [int]$Matches[1]
            if ($n -lt 3000 -or $n -in @(8080, 8888, 8777, 8779, 11434, $GatewayPort, $AnythingLLMPort, $AnythingLLMFallbackPort)) {
                continue
            }
            if (Test-AnythingLLMOnPort -Port $n -TimeoutSec 1) { return $n }
        }
    }
    return 0
}

function Stop-OaoAiGatewayProcess {
    $killed = 0
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'oao-ai-gateway\.js' } |
        ForEach-Object {
            Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
            $killed++
        }
    if ($killed -gt 0) {
        Start-Sleep -Milliseconds 400
        return $true
    }
    return $false
}

function Test-HttpPort {
    param(
        [int]$Port,
        [string]$Path = '/',
        [int]$TimeoutSec = 3
    )
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:${Port}${Path}" -UseBasicParsing -TimeoutSec $TimeoutSec
        return ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500)
    } catch {
        return $false
    }
}

function Get-PortOwner {
    param([int]$Port)
    try {
        $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $conn) { return $null }
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)" -ErrorAction SilentlyContinue
        return [pscustomobject]@{
            Pid = $conn.OwningProcess
            Name = $proc.Name
            CommandLine = $proc.CommandLine
        }
    } catch {
        return $null
    }
}

function Stop-AnythingLLMProcesses {
    $procs = @(Get-Process -Name 'AnythingLLM' -ErrorAction SilentlyContinue)
    foreach ($p in $procs) {
        Write-Host "  (迁移) 关闭旧 AnythingLLM PID=$($p.Id)" -ForegroundColor Yellow
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    }
    if ($procs.Count -gt 0) { Start-Sleep -Seconds 3 }
}

function Test-GatewayOccupyingAnythingLLMPort {
    return Test-HttpJsonService -Uri 'http://127.0.0.1:3001/health' -MustMatch 'oao-ai-gateway' -TimeoutSec 1
}

function Restore-AnythingLLMOnPreferredPort {
    if (Test-AnythingLLMOnPort -Port $AnythingLLMPort -TimeoutSec 1) {
        Write-Host '  (正常) AnythingLLM 桌面版运行在 :3001' -ForegroundColor Green
        return $true
    }

    if (Test-GatewayOccupyingAnythingLLMPort) {
        Write-Host '  (整理) :3001 被 OAO 网关占用，正在释放给 AnythingLLM 桌面版' -ForegroundColor Yellow
        Stop-OaoAiGatewayProcess | Out-Null
        Start-Sleep -Milliseconds 800
    }

    if (Test-AnythingLLMOnPort -Port $AnythingLLMPort -TimeoutSec 2) {
        Write-Host '  (正常) AnythingLLM 桌面版运行在 :3001' -ForegroundColor Green
        return $true
    }

    $randomPort = Get-AnythingLLMReadyPort
    $running = @(Get-Process -Name 'AnythingLLM' -ErrorAction SilentlyContinue)
    $exe = $null
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\AnythingLLM\AnythingLLM.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\anythingllm-desktop\AnythingLLM.exe'),
        (Join-Path ${env:ProgramFiles} 'AnythingLLM\AnythingLLM.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'AnythingLLM\AnythingLLM.exe')
    )
    foreach ($p in $candidates) {
        if (Test-Path $p) { $exe = $p; break }
    }

    if ($running.Count -gt 0 -or $randomPort) {
        Write-Host '  (整理) AnythingLLM 不在 :3001（桌面版被挤到随机端口），正在重启桌面版' -ForegroundColor Yellow
        foreach ($p in $running) {
            Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        }
        Start-Sleep -Seconds 2
    }

    if (-not $exe) {
        Write-Host '  (提示) 未找到 AnythingLLM 桌面版，请先安装并打开' -ForegroundColor Yellow
        return $false
    }

    Write-Host '  (启动) 打开 AnythingLLM 桌面版，等待 :3001…' -ForegroundColor Yellow
    Start-Process -FilePath $exe
    for ($i = 1; $i -le 40; $i++) {
        Start-Sleep -Milliseconds 500
        if (Test-AnythingLLMOnPort -Port $AnythingLLMPort -TimeoutSec 1) {
            Write-Host '  (正常) AnythingLLM 已就绪 :3001' -ForegroundColor Green
            return $true
        }
        if ($i -eq 1 -or ($i % 8 -eq 0)) {
            Write-Host '  (等待) 桌面版启动中…' -ForegroundColor DarkGray
        }
    }
    $later = Get-AnythingLLMReadyPort
    if ($later) {
        Write-Host "  (警告) AnythingLLM 在 :$later，不在 :3001。请完全退出桌面版后重开。" -ForegroundColor Yellow
        return $false
    }
    Write-Host '  (提示) AnythingLLM API 尚未就绪；工作区请用 oaoeth / Query' -ForegroundColor Yellow
    return $false
}

function Migrate-AnythingLLMPort {
    return Restore-AnythingLLMOnPreferredPort
}

function Start-OaoAiGateway {
    if (-not (Test-Path -LiteralPath $GatewayJs)) {
        Write-Host '  (错误) 未找到 scripts\oao-ai-gateway.js' -ForegroundColor Red
        return $false
    }

    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        Write-Host '  (错误) 未检测到 Node.js，无法启动本地 AI 网关' -ForegroundColor Red
        return $false
    }

    if (Test-GatewayOccupyingAnythingLLMPort) {
        Write-Host '  (整理) 结束占用 :3001 的旧网关' -ForegroundColor Yellow
        Stop-OaoAiGatewayProcess | Out-Null
        Start-Sleep -Milliseconds 600
    }

    if (Test-OaoAiGateway) {
        Write-Host "  (正常) OAO 本地 AI 网关已运行 (:$GatewayPort)" -ForegroundColor Green
        return $true
    }

    $owner = Get-PortOwner -Port $GatewayPort
    if ($owner -and $owner.CommandLine -notmatch 'oao-ai-gateway\.js') {
        Write-Host "  (警告) 端口 $GatewayPort 被 $($owner.Name) 占用，跳过可选网关" -ForegroundColor Yellow
        return $false
    }

    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
    Write-Host "  (启动) 可选本地 AI 网关 :$GatewayPort（不占用 3001）…" -ForegroundColor DarkGray
    $log = Join-Path $Root 'oao-services.log'
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    $cmd = "/c `"`"$node`" `"$GatewayJs`" >> `"$log`" 2>&1`""
    $env:OAO_GATEWAY_PORT = "$GatewayPort"
    $env:OAO_ANYTHINGLLM_UPSTREAM = 'http://127.0.0.1:3001'
    Start-Process -FilePath 'cmd.exe' -ArgumentList $cmd -WorkingDirectory $Root -WindowStyle Hidden

    for ($i = 1; $i -le 10; $i++) {
        Start-Sleep -Milliseconds 400
        if (Test-OaoAiGateway) {
            Write-Host "  (正常) 可选网关已启动 (:$GatewayPort)" -ForegroundColor Green
            return $true
        }
    }
    return $false
}

function Ensure-OaoAiGateway {
    if (Test-GatewayOccupyingAnythingLLMPort) {
        Write-Host '  (整理) 释放 :3001 上的旧网关' -ForegroundColor Yellow
        Stop-OaoAiGatewayProcess | Out-Null
    }
    Restore-AnythingLLMOnPreferredPort | Out-Null
    Start-OaoAiGateway | Out-Null
    return (Test-AnythingLLMOnPort -Port $AnythingLLMPort -TimeoutSec 1)
}

function Show-OaoAiGatewayStatus {
    Write-Host ''
    Write-Host '--- OAO 本地 AI 统一网关 ---' -ForegroundColor Cyan
    Write-Host ' 网关(可选) http://127.0.0.1:18771/health'
    Write-Host ' AnythingLLM http://127.0.0.1:3001/api/ping'
    Write-Host ' Ollama     http://127.0.0.1:11434/api/tags'
    Write-Host ' SearXNG    http://127.0.0.1:8080/search?q=test&format=json'
    Write-Host ''
    Write-Host ('  网关: ' + $(if (Test-OaoAiGateway) { 'OK' } else { '未运行' }))
    Write-Host ('  AnythingLLM: ' + $(if (Test-AnythingLLMOnPort -Port $AnythingLLMPort) { 'OK :3001' } else { '未在 :3001' }))
    Write-Host ('  Ollama: ' + $(if (Test-HttpPort -Port 11434 -Path '/api/tags') { 'OK' } else { '未运行' }))
    Write-Host ('  SearXNG: ' + $(if (Test-HttpPort -Port 8080 -Path '/search?q=test&format=json') { 'OK' } else { '未运行' }))
}

if ($MyInvocation.InvocationName -eq '.') { return }

switch ($Action) {
    'migrate' { Migrate-AnythingLLMPort | Out-Null; if (-not $NoPause) { Read-Host '按回车关闭' } }
    'start'   { Start-OaoAiGateway | Out-Null; if (-not $NoPause) { Read-Host '按回车关闭' } }
    'status'  { Show-OaoAiGatewayStatus; if (-not $NoPause) { Read-Host '按回车关闭' } }
    default   { Ensure-OaoAiGateway | Out-Null; if (-not $NoPause) { Read-Host '按回车关闭' } }
}
