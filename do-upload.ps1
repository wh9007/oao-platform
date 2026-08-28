# OAO GitHub upload — called by upload-github.ps1
param(
    [ValidateSet('live', 'archive', 'archive-and-live')]
    [string]$Mode = 'live'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $Root

$LogFile = Join-Path $Root 'upload-log.txt'
$TokenFile = Join-Path $Root 'git-token.txt'
$RepoUrl = 'https://github.com/wh9007/oao-platform.git'
$NetworkScript = Join-Path $Root 'scripts\upload-network.ps1'
$VersioningScript = Join-Path $Root 'scripts\oao-versioning.ps1'

function Write-UploadLog($msg) {
    $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $msg"
    Add-Content -LiteralPath $script:LogFile -Value $line -Encoding UTF8
    Write-Host $msg
}

function Invoke-Git {
    param(
        [string[]]$GitArgs,
        [string]$ProxyUrl = ''
    )
    $allArgs = @('-c', 'http.version=HTTP/1.1', '-c', 'http.postBuffer=524288000')
    if ($ProxyUrl) {
        $allArgs += @('-c', "http.proxy=$ProxyUrl", '-c', "https.proxy=$ProxyUrl")
    }
    $allArgs += $GitArgs

    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $out = & git @allArgs 2>&1
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prev
    $out | ForEach-Object { Write-UploadLog $_ }
    return $code
}

function Invoke-GitWithRetry {
    param(
        [string[]]$GitArgs,
        [string]$ProxyUrl = '',
        [int]$MaxAttempts = 3,
        [string]$Label = 'git'
    )
    for ($i = 1; $i -le $MaxAttempts; $i++) {
        if ($i -gt 1) {
            Write-UploadLog "$Label 重试 $i/$MaxAttempts …"
            Start-Sleep -Seconds ([Math]::Min(8, 2 * $i))
        }
        $code = Invoke-Git -GitArgs $GitArgs -ProxyUrl $ProxyUrl
        if ($code -eq 0) { return 0 }
        $tail = Get-Content -LiteralPath $script:LogFile -Tail 6 -ErrorAction SilentlyContinue | Out-String
        if ($tail -notmatch 'Could not connect|curl 28|Failed to connect|timed out|Connection reset|RPC failed') {
            return $code
        }
    }
    return 1
}

function Test-AuthFailure {
    $tail = Get-Content -LiteralPath $script:LogFile -Tail 20 -ErrorAction SilentlyContinue | Out-String
    return ($tail -match 'Authentication failed|403|401|invalid credentials|Repository not found')
}

'' | Set-Content -LiteralPath $LogFile -Encoding UTF8
Write-UploadLog "Upload mode: $Mode"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-UploadLog 'ERROR: git not found — install from https://git-scm.com/download/win'
    exit 1
}

$token = (Get-Content -LiteralPath $TokenFile -Raw -ErrorAction SilentlyContinue).Trim()
if ($token -notmatch '^(ghp_|github_pat_)') {
    Write-UploadLog 'ERROR: invalid token in git-token.txt (must start with ghp_ or github_pat_)'
    exit 1
}

. $NetworkScript
. $VersioningScript

$net = Find-WorkingGithubProxy -OnLog { param($m) Write-UploadLog $m }
if ($net.mode -eq 'failed') {
    Write-UploadLog 'ERROR: GitHub network unreachable'
    (Get-GithubNetworkHelp) -split "`n" | ForEach-Object { Write-UploadLog $_ }
    exit 2
}

$proxy = [string]$net.proxy
if ($proxy) { Write-UploadLog "使用代理上传: $proxy" }
else { Write-UploadLog '使用直连上传' }

if (-not (Test-Path (Join-Path $Root '.git'))) {
    Invoke-Git @('init') -ProxyUrl $proxy | Out-Null
    Write-UploadLog 'git init'
}

Invoke-Git @('branch', '-M', 'main') -ProxyUrl $proxy | Out-Null

$hasOrigin = git remote 2>$null | Select-String -Pattern '^origin$'
if (-not $hasOrigin) { Invoke-Git @('remote', 'add', 'origin', $RepoUrl) -ProxyUrl $proxy | Out-Null }
else { Invoke-Git @('remote', 'set-url', 'origin', $RepoUrl) -ProxyUrl $proxy | Out-Null }

$authUrl = $RepoUrl -replace 'https://', "https://${token}@"

# 先 fetch，便于用 HEAD 冻结 v1
Write-UploadLog 'git fetch'
$code = Invoke-GitWithRetry -GitArgs @('fetch', $authUrl) -ProxyUrl $proxy -Label 'fetch'
if ($code -ne 0) {
    if (Test-AuthFailure) { Write-UploadLog 'ERROR: Token 无效或权限不足（需 repo 权限）'; exit 3 }
    (Get-GithubNetworkHelp) -split "`n" | ForEach-Object { Write-UploadLog $_ }
    exit 2
}

# 尽量对齐远程 main，避免归档基准漂移（不强制成功）
Invoke-GitWithRetry -GitArgs @('pull', '--rebase', $authUrl, 'main') -ProxyUrl $proxy -Label 'pull' | Out-Null

$createdVersion = ''
$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'

try {
    if ($Mode -eq 'live') {
        # 若尚无 v1：先把上传前的 HEAD（旧线上）冻成 v1，再提交本地新根目录
        if (-not (Test-OaoVersionExists -ProjectRoot $Root -VersionName 'v1')) {
            git rev-parse --verify HEAD 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) {
                Write-UploadLog '首次更新线上：冻结当前 Git HEAD 为 versions/v1（之后不会覆盖）'
                Ensure-OaoV1FrozenFromHead -ProjectRoot $Root | Out-Null
                $createdVersion = 'v1'
            } else {
                Write-UploadLog '提示: 无历史 HEAD，跳过自动冻结 v1'
            }
        }
        Update-OaoVersionsIndex -ProjectRoot $Root
        Invoke-Git @('add', '-A') -ProxyUrl $proxy | Out-Null
        $commitMsg = "Update live site $stamp"
        if ($createdVersion) { $commitMsg = "Freeze $createdVersion + update live site $stamp" }
    }
    elseif ($Mode -eq 'archive') {
        # 仅归档本地当前站点 → versions/vN；不把本地根目录改动推上去（只提交 versions/）
        $next = Get-OaoNextVersionName -ProjectRoot $Root
        if ($next -eq 'v1' -and -not (Test-OaoVersionExists -ProjectRoot $Root -VersionName 'v1')) {
            Write-UploadLog '创建 versions/v1（首版冻结）'
        } else {
            Write-UploadLog "归档本地当前站点为 $next（不修改线上根目录）"
        }
        New-OaoVersionSnapshot -ProjectRoot $Root -VersionName $next -Source workdir | Out-Null
        $createdVersion = $next
        Update-OaoVersionsIndex -ProjectRoot $Root
        Invoke-Git @('add', '--', 'versions') -ProxyUrl $proxy | Out-Null
        $commitMsg = "Archive site snapshot $next $stamp"
    }
    elseif ($Mode -eq 'archive-and-live') {
        if (-not (Test-OaoVersionExists -ProjectRoot $Root -VersionName 'v1')) {
            git rev-parse --verify HEAD 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) {
                Write-UploadLog '冻结旧线上 HEAD 为 versions/v1'
                Ensure-OaoV1FrozenFromHead -ProjectRoot $Root | Out-Null
            }
        }
        $next = Get-OaoNextVersionName -ProjectRoot $Root
        Write-UploadLog "归档本地为 $next，并更新线上根目录"
        New-OaoVersionSnapshot -ProjectRoot $Root -VersionName $next -Source workdir | Out-Null
        $createdVersion = $next
        Update-OaoVersionsIndex -ProjectRoot $Root
        Invoke-Git @('add', '-A') -ProxyUrl $proxy | Out-Null
        $commitMsg = "Archive $next and update live site $stamp"
    }
} catch {
    Write-UploadLog ("ERROR: versioning failed — " + $_.Exception.Message)
    exit 1
}

$status = git status --porcelain
if ($status) {
    $code = Invoke-Git -GitArgs @(
        '-c', 'user.name=OAO Site',
        '-c', 'user.email=wh9007@users.noreply.github.com',
        'commit', '-m', $commitMsg
    ) -ProxyUrl $proxy
    if ($code -ne 0) { exit 1 }
} else {
    Write-UploadLog 'No local changes; syncing remote only'
}

if (-not $status) {
    $ErrorActionPreference = 'Continue'
    $behind = [int](git rev-list --count HEAD..FETCH_HEAD 2>$null)
    $ahead = [int](git rev-list --count FETCH_HEAD..HEAD 2>$null)
    $ErrorActionPreference = 'Stop'
    if ($behind -eq 0 -and $ahead -eq 0) {
        Write-UploadLog 'Already up to date with GitHub — 无需 push'
        Write-UploadLog 'SUCCESS'
        if ($createdVersion) { Write-UploadLog "VERSION=$createdVersion" }
        Write-UploadLog "MODE=$Mode"
        exit 0
    }
}

Write-UploadLog 'git push'
$code = Invoke-GitWithRetry -GitArgs @('push', $authUrl, 'main') -ProxyUrl $proxy -Label 'push'
if ($code -ne 0) {
    if (Test-AuthFailure) { Write-UploadLog 'ERROR: Token 无效或权限不足（需 repo 权限）'; exit 3 }
    (Get-GithubNetworkHelp) -split "`n" | ForEach-Object { Write-UploadLog $_ }
    exit 2
}

Write-UploadLog 'SUCCESS'
if ($createdVersion) { Write-UploadLog "VERSION=$createdVersion" }
Write-UploadLog "MODE=$Mode"
exit 0
