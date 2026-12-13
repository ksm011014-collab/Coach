[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d+\.\d+\.\d+\.\d+$')]
    [string]$Version,
    [ValidateSet('stable', 'beta')]
    [string]$Channel = 'stable'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$layout = Join-Path $projectRoot "build\windows\$Channel\$Version\layout"
$settings = Get-Content -LiteralPath (Join-Path $layout 'appsettings.json') -Raw | ConvertFrom-Json
if ($settings.DataMode -ne 'supabase' -or !$settings.SupabaseUrl -or !$settings.SupabasePublishableKey) {
    throw 'Only a Supabase-connected release can be exported.'
}
foreach ($relative in @('BoxingCoach.Desktop.exe', 'worker\BoxingCoach.Worker.exe')) {
    if (!(Test-Path -LiteralPath (Join-Path $layout $relative) -PathType Leaf)) { throw "Missing release file: $relative" }
}
$releaseRoot = Join-Path $projectRoot 'release'
$destination = Join-Path $releaseRoot "BoxingCoach-$Version-$Channel"
$archive = "$destination.zip"
if ((Test-Path -LiteralPath $destination) -or (Test-Path -LiteralPath $archive)) {
    throw 'This release already exists. Choose a new version instead of overwriting it.'
}
New-Item -ItemType Directory -Path $destination -Force | Out-Null
Get-ChildItem -LiteralPath $layout | Copy-Item -Destination $destination -Recurse
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'create-shortcut.vbs') -Destination $destination
@'
JDC Windows 배포본

1. ZIP 전체를 원하는 위치에 압축 해제하세요. ZIP 안에서 직접 실행하지 마세요.
2. BoxingCoach.Desktop.exe를 더블 클릭하면 로컬 서버와 앱이 함께 시작됩니다.
3. create-shortcut.vbs를 한 번 실행하면 바탕화면에 JDC 아이콘을 만듭니다.
   이후에는 바탕화면 아이콘을 더블 클릭하세요. 폴더를 옮기면 바로가기를 다시 만드세요.
4. 기존 중앙 계정으로 로그인하세요. 계정과 기록 조회, AI 대화에는 인터넷이 필요합니다.
5. 카메라·마이크 권한을 허용하세요. 앱을 닫으면 함께 시작한 로컬 서버도 종료됩니다.

Windows 10/11 x64용입니다. Python과 .NET 런타임은 별도로 설치하지 않아도 됩니다.
Microsoft Edge WebView2 Runtime이 필요합니다. 없는 경우 Microsoft 공식 배포 페이지에서 설치하세요.
https://developer.microsoft.com/microsoft-edge/webview2/

EXE만 옮기지 말고 폴더 전체를 유지하세요. 워커·음성 모델·런타임이 함께 들어 있습니다.
녹화 영상은 녹화한 PC에 저장되므로 다른 PC로 자동 동기화되지 않습니다.
앱 데이터는 사용자 LocalAppData/BoxingCoach에 저장됩니다. 업데이트 시 삭제하지 마세요.
공개 클라이언트 연결 설정만 포함하며 관리자 비밀키·개인 계정·기존 기록은 포함하지 않습니다.
이 포터블 배포본에는 공인 코드 서명과 자동 업데이트가 없습니다.
Windows에서 미확인 게시자 경고가 표시될 수 있습니다. 배포자와 파일 출처를 확인하세요.
'@ | Set-Content -LiteralPath (Join-Path $destination 'README.txt') -Encoding UTF8
Compress-Archive -LiteralPath $destination -DestinationPath $archive -CompressionLevel Optimal
$shortcutShell = New-Object -ComObject WScript.Shell
$shortcut = $shortcutShell.CreateShortcut((Join-Path $releaseRoot 'JDC.lnk'))
$shortcut.TargetPath = Join-Path $destination 'BoxingCoach.Desktop.exe'
$shortcut.WorkingDirectory = $destination
$shortcut.Description = "JDC $Version ($Channel)"
$shortcut.IconLocation = "$(Join-Path $destination 'BoxingCoach.Desktop.exe'),0"
$shortcut.Save()
Write-Output "Executable: $(Join-Path $destination 'BoxingCoach.Desktop.exe')"
Write-Output "Archive: $archive"
