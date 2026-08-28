# Configure Google Sheet write for Discovery approve → Apps Script
# Prerequisites:
#   1. Open your OAO nav Google Sheet → Extensions → Apps Script
#   2. Paste cloudflare/apps-script/discovery-sheet-write.gs
#   3. Project Settings → Script properties → add OAO_APPEND_SECRET = <same secret below>
#   4. Deploy → New deployment → Web app
#        Execute as: Me
#        Who has access: Anyone
#   5. Copy the Web App URL, then run this script

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

Write-Host ''
Write-Host '=== OAO Discovery → Google Sheet write setup ===' -ForegroundColor Cyan
Write-Host 'Paste Apps Script Web App URL (ends with /exec):'
$url = (Read-Host).Trim()
if (-not $url -or $url -notmatch 'script\.google\.com') {
    throw 'Invalid URL. Expect a script.google.com/.../exec Web App URL.'
}

Write-Host 'Paste shared secret (same as Apps Script property OAO_APPEND_SECRET):'
$secret = (Read-Host).Trim()
if (-not $secret -or $secret.Length -lt 8) {
    throw 'Secret too short. Use at least 8 characters.'
}

Write-Host ''
Write-Host '[1/3] wrangler secret put GOOGLE_SHEET_APPEND_URL ...'
$url | & npx --yes wrangler secret put GOOGLE_SHEET_APPEND_URL
if ($LASTEXITCODE -ne 0) { throw 'Failed to set GOOGLE_SHEET_APPEND_URL' }

Write-Host '[2/3] wrangler secret put GOOGLE_SHEET_APPEND_SECRET ...'
$secret | & npx --yes wrangler secret put GOOGLE_SHEET_APPEND_SECRET
if ($LASTEXITCODE -ne 0) { throw 'Failed to set GOOGLE_SHEET_APPEND_SECRET' }

Write-Host '[3/3] Deploy Worker so code + secrets are live ...'
& npx --yes wrangler deploy
if ($LASTEXITCODE -ne 0) { throw 'wrangler deploy failed' }

Write-Host ''
Write-Host 'Done. Open 系统管理平台 → Discovery → 批量批准 to write rows.' -ForegroundColor Green
Write-Host 'Verify: GET https://oao-ai.wh529007.workers.dev/admin/api/discovery/write-config (with admin JWT)'
Write-Host ''
