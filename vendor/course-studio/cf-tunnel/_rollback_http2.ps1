# 回退：停 QUIC，恢复 http2 守护（守护脚本会自动用 http2 拉起隧道）
$root = 'C:\Users\Administrator\Doubao\chats\2026-11-09\new-chat'

# 1) 停 QUIC 隧道（含 59114 的 cloudflared，勿动 dsh-mobile 19460）
Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" | Where-Object { $_.CommandLine -match '59114' } |
    ForEach-Object { Write-Output ("停 QUIC 隧道 PID " + $_.ProcessId); Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 3

# 2) 重新启动守护脚本（隐藏窗口），它检测到隧道缺失会用 http2 拉起
Start-Process -FilePath 'powershell.exe' `
    -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $root 'cf-tunnel\守护课件服务.ps1') `
    -WindowStyle Hidden
Write-Output "守护脚本已启动，等待 http2 隧道建立..."
Start-Sleep -Seconds 16
Write-Output "=== 当前 cloudflared ==="
Get-Process cloudflared | Select-Object Id,ProcessName | Format-Table -AutoSize
