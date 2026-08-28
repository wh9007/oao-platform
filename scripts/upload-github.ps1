# GitHub 一键上传 - 中文界面（含版本选项）
param(
    [switch]$NoPause,
    [ValidateSet('live', 'archive', 'archive-and-live', '')]
    [string]$Mode = ''
)

$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)

$Root = Split-Path $PSScriptRoot -Parent
$TokenFile = Join-Path $Root 'git-token.txt'
$LogFile = Join-Path $Root 'upload-log.txt'
$VersioningScript = Join-Path $Root 'scripts\oao-versioning.ps1'

Write-Host ''
Write-Host ' ============================================================' -ForegroundColor Cyan
Write-Host '   OAO 一键上传 GitHub（版本可选）' -ForegroundColor Cyan
Write-Host ' ============================================================' -ForegroundColor Cyan
Write-Host ''

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host ' [缺少 Git] 请先安装: https://git-scm.com/download/win' -ForegroundColor Red
    if (-not $NoPause) { Read-Host '按回车关闭' }
    exit 1
}

Set-Location -LiteralPath $Root
. $VersioningScript

if (-not (Test-Path $TokenFile)) {
    New-Item -ItemType File -Path $TokenFile -Force | Out-Null
}

function Test-TokenInFile {
    param([string]$Path)
    if (-not (Test-Path $Path)) { return $false }
    foreach ($line in (Get-Content $Path -ErrorAction SilentlyContinue)) {
        if ($line -match '^(ghp_|github_pat_)') { return $true }
    }
    return $false
}

$hasToken = Test-TokenInFile $TokenFile

if (-not $hasToken) {
    Write-Host ' 正在打开记事本，请粘贴 Token（一行，ghp_ 或 github_pat_ 开头），保存后关闭。'
    Write-Host ' 获取地址: https://github.com/settings/tokens/new?scopes=repo'
    Write-Host ' 请勾选 repo 权限（Classic Token 推荐）'
    Write-Host ' 脚本将自动检测 Token（最多等待 2 分钟）…'
    Write-Host ''
    Start-Process notepad $TokenFile
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Seconds 2
        if (Test-TokenInFile $TokenFile) {
            $hasToken = $true
            Write-Host ' 已检测到 Token，继续…' -ForegroundColor Green
            break
        }
    }
}

if (-not $hasToken) {
    Write-Host ' [错误] 未检测到有效 Token。请写入 git-token.txt 后重新运行。' -ForegroundColor Red
    if (-not $NoPause) { Read-Host '按回车关闭' }
    exit 1
}

$proxyHint = Join-Path $Root 'upload-proxy.txt'
if (-not (Test-Path $proxyHint)) {
    $proxyExample = Join-Path $Root 'upload-proxy.txt.example'
    if (Test-Path $proxyExample) {
        Write-Host ' 提示: 若 GitHub 连接失败，可复制 upload-proxy.txt.example -> upload-proxy.txt 并填写代理' -ForegroundColor DarkYellow
    }
}

# —— 版本选项 ——
$existing = @(Get-OaoExistingVersionIds -ProjectRoot $Root)
$nextHint = Get-OaoNextVersionName -ProjectRoot $Root
$hasV1 = Test-OaoVersionExists -ProjectRoot $Root -VersionName 'v1'

Write-Host ' 线上入口（始终可用）:'
Write-Host '   https://wh9007.github.io/oao-platform/' -ForegroundColor Yellow
Write-Host '   （根目录 = 当前版；历史版在 /versions/vN/）'
Write-Host ''
if ($hasV1) {
    Write-Host ' 已冻结: versions/v1 （不会被覆盖）' -ForegroundColor Green
} else {
    Write-Host ' 尚未冻结 v1：首次「更新线上」或「归档并上线」时，会自动把旧线上快照存为 v1' -ForegroundColor DarkYellow
}
if ($existing.Count -gt 0) {
    $names = ($existing | ForEach-Object { $_.Name }) -join ', '
    Write-Host " 已有归档: $names"
}
Write-Host " 下一个新版本号: $nextHint"
Write-Host ''
Write-Host ' 请选择上传方式:' -ForegroundColor Cyan
Write-Host '   [1] 更新线上当前版'
Write-Host '       → 推送根目录；域名立即看到新内容'
Write-Host '       → 若无 v1，先冻结旧线上为 v1'
Write-Host '   [2] 仅归档为新版本（不改线上）'
Write-Host "       → 写入 versions/$nextHint ；根目录/域名不变"
Write-Host '   [3] 归档为新版本，并设为线上当前版'
Write-Host "       → 写入 versions/$nextHint ，同时更新根目录"
Write-Host '   [0] 取消'
Write-Host ''

if (-not $Mode) {
    $choice = Read-Host ' 输入选项数字'
    switch ($choice) {
        '1' { $Mode = 'live' }
        '2' { $Mode = 'archive' }
        '3' { $Mode = 'archive-and-live' }
        '0' {
            Write-Host ' 已取消。'
            if (-not $NoPause) { Read-Host '按回车关闭' }
            exit 0
        }
        default {
            Write-Host ' [错误] 无效选项。' -ForegroundColor Red
            if (-not $NoPause) { Read-Host '按回车关闭' }
            exit 1
        }
    }
}

$modeLabel = @{
    'live'             = '更新线上当前版'
    'archive'          = '仅归档新版本'
    'archive-and-live' = '归档并设为线上'
}[$Mode]

Write-Host ''
Write-Host " 已选择: $modeLabel ($Mode)" -ForegroundColor Green
Write-Host ' 正在上传，请稍候…'
Write-Host " 详细过程见: upload-log.txt"
Write-Host ''

$uploadScript = Join-Path $Root 'do-upload.ps1'
& $uploadScript -Mode $Mode
$ok = $LASTEXITCODE

Write-Host ''
if (Test-Path $LogFile) { Get-Content $LogFile -Tail 40 }
Write-Host ''

$createdVersion = ''
if (Test-Path $LogFile) {
    $verLine = Get-Content $LogFile -ErrorAction SilentlyContinue | Where-Object { $_ -match 'VERSION=(v\d+)' } | Select-Object -Last 1
    if ($verLine -match 'VERSION=(v\d+)') { $createdVersion = $Matches[1] }
}

if ($ok -eq 0) {
    Write-Host ' ============================================================' -ForegroundColor Green
    Write-Host '  [上传成功]'
    Write-Host '  线上当前版: https://wh9007.github.io/oao-platform/'
    Write-Host '  版本列表:   https://wh9007.github.io/oao-platform/versions/'
    if ($createdVersion) {
        Write-Host "  本次归档:   https://wh9007.github.io/oao-platform/versions/$createdVersion/"
    }
    if ($Mode -eq 'archive') {
        Write-Host '  说明: 本次未改根目录，域名显示内容保持原样。' -ForegroundColor DarkYellow
    } else {
        Write-Host '  若页面仍是旧版，请按 Ctrl+F5 强制刷新'
    }
    Write-Host ' ============================================================' -ForegroundColor Green
    Push-Location $Root
    try {
        $cfFiles = git diff-tree --no-commit-id --name-only -r HEAD 2>$null |
            Where-Object { $_ -match '^cloudflare[/\\]' }
        if ($cfFiles -and $Mode -ne 'archive') {
            Write-Host ''
            Write-Host ' 检测到 cloudflare/ 变更，正在同步部署 Worker…' -ForegroundColor Cyan
            $deploy = Join-Path $Root 'cloudflare\deploy-worker-quick.ps1'
            if (Test-Path $deploy) {
                & powershell -NoProfile -ExecutionPolicy Bypass -File $deploy -NoPause
            }
        }
    } finally {
        Pop-Location
    }
    if ($Mode -eq 'archive' -and $createdVersion) {
        Start-Process "https://wh9007.github.io/oao-platform/versions/$createdVersion/"
    } else {
        Start-Process 'https://wh9007.github.io/oao-platform/'
    }
} elseif ($ok -eq 2) {
    Write-Host ' ============================================================' -ForegroundColor Red
    Write-Host '  [上传失败] 无法连接 GitHub（网络/代理问题，不是 Token）'
    Write-Host '  1. 打开 Clash/V2Ray，确认浏览器能打开 https://github.com'
    Write-Host '  2. 复制 upload-proxy.txt.example -> upload-proxy.txt'
    Write-Host '     写入代理，例如: http://127.0.0.1:7890'
    Write-Host '  3. 重新运行本脚本'
    Write-Host '  详情: upload-log.txt'
    Write-Host ' ============================================================' -ForegroundColor Red
} elseif ($ok -eq 3) {
    Write-Host ' ============================================================' -ForegroundColor Red
    Write-Host '  [上传失败] GitHub Token 无效或权限不足'
    Write-Host '  请重新生成 Classic Token（勾选 repo）写入 git-token.txt'
    Write-Host ' ============================================================' -ForegroundColor Red
    Start-Process 'https://github.com/settings/tokens/new?scopes=repo'
} else {
    Write-Host ' ============================================================' -ForegroundColor Red
    Write-Host '  [上传失败] 请看 upload-log.txt'
    Write-Host ' ============================================================' -ForegroundColor Red
}

Write-Host ''
if ($NoPause) {
    if ($ok -eq 0) {
        Write-Host ' 3 秒后自动关闭…'
        Start-Sleep -Seconds 3
    }
} else {
    Write-Host ' 看完结果后按回车关闭。'
    Read-Host
}

exit $ok
