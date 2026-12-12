# 切换到 QUIC 并测量（先停守护，再停 http2，启动 QUIC）
$ErrorActionPreference = 'Continue'
$root = 'C:\Users\Administrator\Doubao\chats\2026-11-09\new-chat'
$cfExe = Join-Path $root 'cf-tunnel\cloudflared-2026.10.7\cloudflared.exe'
# 隧道 token 不进仓库：优先读环境变量 CF_TUNNEL_TOKEN，其次读 secrets\cloudflared-token.txt
$token = $env:CF_TUNNEL_TOKEN
if (-not $token) {
    $tf = Join-Path $PSScriptRoot 'secrets\cloudflared-token.txt'
    if (Test-Path -LiteralPath $tf) { $token = (Get-Content -LiteralPath $tf -Raw).Trim() }
}
if (-not $token) { throw '缺少隧道 token：设环境变量 CF_TUNNEL_TOKEN，或把 token 写进 cf-tunnel\secrets\cloudflared-token.txt' }

# 1) 停守护脚本，避免它用 http2 抢拉起
Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'powershell' -and $_.CommandLine -like '*守护课件服务*' } |
    ForEach-Object { Write-Output ("停守护 PID " + $_.ProcessId); Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2

# 2) 停当前 http2 隧道（PID 404 / 含 59114 的 cloudflared）
Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" | Where-Object { $_.CommandLine -match '59114' } |
    ForEach-Object { Write-Output ("停 http2 隧道 PID " + $_.ProcessId); Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 3

# 3) 用 QUIC 启动（同 metrics 端口，便于对照）
Start-Process -FilePath $cfExe `
    -ArgumentList 'tunnel','--no-autoupdate','--protocol','quic','--metrics','127.0.0.1:59114','run','--token',$token `
    -WindowStyle Hidden
Write-Output "QUIC 隧道已启动，等待连接建立..."
Start-Sleep -Seconds 12
Write-Output "=== 当前 cloudflared 进程 ==="
Get-Process cloudflared | Select-Object Id,ProcessName | Format-Table -AutoSize
