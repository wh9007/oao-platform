# OAO static site versioning helpers for GitHub Pages
# versions/v1 冻结后不会被覆盖；仓库根目录 = 线上当前版（域名默认入口）

function Get-OaoVersionsRoot {
    param([string]$ProjectRoot)
    return (Join-Path $ProjectRoot 'versions')
}

function Get-OaoSiteSnapshotItems {
    @(
        'OAO.html'
        'index.html'
        'profile.html'
        'assets'
        'admin'
        'ipfs-ens'
        'oao-translate'
        'oao-audit'
    )
}

function Get-OaoExistingVersionIds {
    param([string]$ProjectRoot)
    $root = Get-OaoVersionsRoot $ProjectRoot
    if (-not (Test-Path $root)) { return @() }
    return @(
        Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '^v\d+$' } |
            ForEach-Object {
                [pscustomobject]@{
                    Name = $_.Name
                    Num  = [int]($_.Name.Substring(1))
                    Path = $_.FullName
                }
            } |
            Sort-Object Num
    )
}

function Get-OaoNextVersionName {
    param([string]$ProjectRoot)
    $list = @(Get-OaoExistingVersionIds $ProjectRoot)
    if ($list.Count -eq 0) { return 'v1' }
    $max = ($list | Measure-Object -Property Num -Maximum).Maximum
    return ('v{0}' -f ($max + 1))
}

function Test-OaoVersionExists {
    param([string]$ProjectRoot, [string]$VersionName)
    return (Test-Path -LiteralPath (Join-Path (Get-OaoVersionsRoot $ProjectRoot) $VersionName))
}

function Write-OaoVersionMeta {
    param([string]$DestDir)
    $name = Split-Path $DestDir -Leaf
    $meta = Join-Path $DestDir 'VERSION.txt'
    @(
        "version=$name"
        "created=$(Get-Date -Format 'yyyy-MM-ddTHH:mm:ssK')"
        'immutable=true'
        'note=Frozen snapshot. versions/v1 must never be overwritten.'
    ) -join "`n" | Set-Content -LiteralPath $meta -Encoding UTF8

    $verIndex = Join-Path $DestDir 'index.html'
    if (-not (Test-Path -LiteralPath $verIndex)) {
        @(
            '<!DOCTYPE html>'
            '<html lang="zh-CN"><head>'
            '<meta charset="UTF-8">'
            '<meta http-equiv="refresh" content="0;url=./OAO.html">'
            '<title>OAO Version</title>'
            '<script>location.replace("./OAO.html"+location.search+location.hash);</script>'
            '</head><body><p><a href="./OAO.html">Open OAO</a></p></body></html>'
        ) -join "`n" | Set-Content -LiteralPath $verIndex -Encoding UTF8
    }
}

function Copy-OaoSiteSnapshotFromWorkdir {
    param([string]$ProjectRoot, [string]$DestDir)
    if (Test-Path -LiteralPath $DestDir) {
        throw "目标版本目录已存在，拒绝覆盖: $DestDir"
    }
    New-Item -ItemType Directory -Path $DestDir -Force | Out-Null
    foreach ($rel in (Get-OaoSiteSnapshotItems)) {
        $src = Join-Path $ProjectRoot $rel
        if (-not (Test-Path -LiteralPath $src)) { continue }
        $dst = Join-Path $DestDir $rel
        $parent = Split-Path $dst -Parent
        if ($parent -and -not (Test-Path -LiteralPath $parent)) {
            New-Item -ItemType Directory -Path $parent -Force | Out-Null
        }
        Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
    }
    Write-OaoVersionMeta -DestDir $DestDir
}

function Copy-OaoSiteSnapshotFromHead {
    param([string]$ProjectRoot, [string]$DestDir)
    if (Test-Path -LiteralPath $DestDir) {
        throw "目标版本目录已存在，拒绝覆盖: $DestDir"
    }

    git -C $ProjectRoot rev-parse --verify HEAD 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw '当前仓库没有 HEAD，无法从线上历史冻结 v1'
    }

    $existing = @()
    foreach ($rel in (Get-OaoSiteSnapshotItems)) {
        git -C $ProjectRoot cat-file -e "HEAD:$rel" 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
            $existing += $rel
            continue
        }
        # directory?
        $listed = git -C $ProjectRoot ls-tree --name-only "HEAD:$rel" 2>$null
        if ($LASTEXITCODE -eq 0 -and $listed) { $existing += $rel }
    }
    if ($existing.Count -eq 0) {
        throw 'HEAD 中未找到可归档的站点文件'
    }

    $tmpZip = Join-Path $env:TEMP ('oao-ver-' + [guid]::NewGuid().ToString('n') + '.zip')
    $tmpExtract = Join-Path $env:TEMP ('oao-ver-' + [guid]::NewGuid().ToString('n'))
    try {
        $archiveArgs = @('-C', $ProjectRoot, 'archive', '--format=zip', '-o', $tmpZip, 'HEAD', '--') + $existing
        & git @archiveArgs
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $tmpZip)) {
            throw 'git archive 失败，无法从 HEAD 导出快照'
        }
        New-Item -ItemType Directory -Path $tmpExtract -Force | Out-Null
        Expand-Archive -LiteralPath $tmpZip -DestinationPath $tmpExtract -Force
        New-Item -ItemType Directory -Path $DestDir -Force | Out-Null
        Get-ChildItem -LiteralPath $tmpExtract | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $DestDir $_.Name) -Recurse -Force
        }
        Write-OaoVersionMeta -DestDir $DestDir
    } finally {
        Remove-Item -LiteralPath $tmpZip -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $tmpExtract -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function New-OaoVersionSnapshot {
    param(
        [string]$ProjectRoot,
        [string]$VersionName,
        [ValidateSet('workdir', 'head')]
        [string]$Source = 'workdir'
    )
    if ($VersionName -eq 'v1' -and (Test-OaoVersionExists -ProjectRoot $ProjectRoot -VersionName 'v1')) {
        throw 'versions/v1 已存在，按规则禁止覆盖第一版。'
    }
    if (Test-OaoVersionExists -ProjectRoot $ProjectRoot -VersionName $VersionName) {
        throw "版本已存在，禁止覆盖: $VersionName"
    }
    $dest = Join-Path (Get-OaoVersionsRoot $ProjectRoot) $VersionName
    if ($Source -eq 'head') {
        Copy-OaoSiteSnapshotFromHead -ProjectRoot $ProjectRoot -DestDir $dest
    } else {
        Copy-OaoSiteSnapshotFromWorkdir -ProjectRoot $ProjectRoot -DestDir $dest
    }
    return $dest
}

function Ensure-OaoV1FrozenFromHead {
    param([string]$ProjectRoot)
    if (Test-OaoVersionExists -ProjectRoot $ProjectRoot -VersionName 'v1') {
        return $false
    }
    New-OaoVersionSnapshot -ProjectRoot $ProjectRoot -VersionName 'v1' -Source head | Out-Null
    return $true
}

function Update-OaoVersionsIndex {
    param([string]$ProjectRoot)
    $root = Get-OaoVersionsRoot $ProjectRoot
    if (-not (Test-Path -LiteralPath $root)) {
        New-Item -ItemType Directory -Path $root -Force | Out-Null
    }
    $list = @(Get-OaoExistingVersionIds $ProjectRoot)
    $rows = foreach ($v in $list) {
        $note = if ($v.Name -eq 'v1') { '（首版冻结）' } else { '' }
        "    <li><a href=`"./$($v.Name)/OAO.html`">$($v.Name)</a> $note</li>"
    }
    if ($rows.Count -eq 0) { $rows = @('    <li>暂无归档版本</li>') }
    $html = @"
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>OAO 版本归档</title>
  <style>
    body{font-family:system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;line-height:1.5;color:#152033}
    a{color:#0b57d0}
    .live{margin:16px 0;padding:12px;border:1px solid #ddd;border-radius:8px;background:#f7f9fc}
  </style>
</head>
<body>
  <h1>OAO 版本归档</h1>
  <p>仓库<strong>根目录</strong>是线上当前版（GitHub Pages / oao.eth 默认入口）。下方为冻结快照，不会互相覆盖。</p>
  <div class="live"><a href="../OAO.html">打开线上当前版（根目录）</a></div>
  <h2>历史版本</h2>
  <ul>
$($rows -join "`n")
  </ul>
</body>
</html>
"@
    Set-Content -LiteralPath (Join-Path $root 'index.html') -Value $html -Encoding UTF8
}
