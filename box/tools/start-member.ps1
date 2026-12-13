param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$launcherPath = Join-Path $PSScriptRoot 'start-local.ps1'
$memberUrl = 'http://127.0.0.1:8000/member/'

try {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $launcherPath -NoBrowser
    if ($LASTEXITCODE -ne 0) { throw 'The existing Supabase server could not be started.' }
    $page = Invoke-WebRequest -Uri $memberUrl -UseBasicParsing -TimeoutSec 10
    if ($page.StatusCode -ne 200 -or $page.Content -notmatch 'content="JDC Members"' -or $page.Content -notmatch '/member/assets/[^"\s]+\.js') {
        throw 'The server is running, but the member app is not available at /member/.'
    }
    Write-Output "Member app: $memberUrl"
    Write-Output 'This address is available on this PC only.'
    if (-not $NoBrowser) { Start-Process $memberUrl }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
