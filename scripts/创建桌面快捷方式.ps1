# 一键在桌面创建「无垠学堂」快捷方式
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe  = Join-Path $root "无垠学堂.exe"
if (-not (Test-Path $exe)) { Write-Host "找不到 无垠学堂.exe" -ForegroundColor Red; pause; exit 1 }
$lnkPath = Join-Path ([Environment]::GetFolderPath('Desktop')) "无垠学堂.lnk"
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut($lnkPath)
$lnk.TargetPath = $exe
$lnk.WorkingDirectory = $root
$lnk.IconLocation = "$exe,0"
$lnk.Description = "无垠学堂 · 教学智能体"
$lnk.Save()
Write-Host "已创建桌面快捷方式：$lnkPath" -ForegroundColor Green