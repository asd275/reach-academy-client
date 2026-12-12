# 守护课件服务.ps1
# 作用：持续监控 uvicorn(8123) 与课件 cloudflared 命名隧道，进程退出或健康检查失败即自动拉起；由计划任务开机自启。
# 识别隧道用完整 token 匹配，避免误判 dsh-mobile 的 cloudflared（它用 --config 且端口不同）。
$ErrorActionPreference = 'Continue'

$root      = 'C:\Users\Administrator\Doubao\chats\2026-11-09\new-chat'
$site      = Join-Path $root 'course-site'
$cfExe     = Join-Path $root 'cf-tunnel\cloudflared-2026.10.7\cloudflared.exe'
# 解释器：改用 course-site\.venv（系统 Python 3.14 建，独立不受 sandbox 清理影响）
# 2026-11-27：原 sandbox base 772984… 已被清空（Lib 下只剩 site-packages、无标准库），
# 每 20 秒拉起即崩，导致 8123 长期无服务。改为项目自带 venv。
$pythonExe = Join-Path $site '.venv\Scripts\python.exe'
$tunnelId  = 'bd2781c8-499d-45fa-9553-287eade9f6c8'
$token = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'secrets\cloudflared-token.txt') -Raw).Trim()
$metrics   = '127.0.0.1:59114'
$logPath   = Join-Path $root 'cf-tunnel\守护日志.txt'

function Write-Log([string]$msg) {
    $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $msg
    Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8
}

function Test-UvicornHealth {
    # 真实 HTTP 健康检查，而不只是进程存在：进程僵死也能识别
    try {
        $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8123/api/config' -UseBasicParsing -Proxy $null -TimeoutSec 8
        return ($r.StatusCode -eq 200)
    } catch { return $false }
}

function Get-CourseUvicorn {
    Get-CimInstance Win32_Process -Filter "Name='python.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'uvicorn server:app' }
}

function Get-CourseTunnel {
    # 用完整 token 匹配，避免误判 dsh-mobile（它用 --config，命令行不含本 token）
    Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match [regex]::Escape($token) }
}

Write-Log '==== 守护进程已启动（隧道 course-site-4 / cloudflared 2026.10.7）===='
while ($true) {
    try {
        # 1) uvicorn：健康检查失败则先清理残留再拉起
        if (-not (Test-UvicornHealth)) {
            Write-Log 'uvicorn 健康检查失败，清理残留进程并重新拉起'
            Get-CourseUvicorn | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
            Start-Sleep -Seconds 2
            Start-Process -FilePath $pythonExe `
                -ArgumentList '-m','uvicorn','server:app','--host','127.0.0.1','--port','8123' `
                -WorkingDirectory $site -WindowStyle Hidden
            Start-Sleep -Seconds 8
        }

        # 2) 隧道：进程不存在则拉起（--protocol http2，独立 metrics 端口）
        if (-not (Get-CourseTunnel)) {
            Write-Log '检测到课件隧道未运行，正在拉起（--protocol http2）'
            Start-Process -FilePath $cfExe `
                -ArgumentList 'tunnel','--no-autoupdate','--protocol','http2','--metrics',$metrics,'run','--token',$token `
                -WindowStyle Hidden
            Start-Sleep -Seconds 10
        }
    }
    catch {
        Write-Log ('循环异常: ' + $_.Exception.Message)
        Start-Sleep -Seconds 5
    }
    Start-Sleep -Seconds 10
}
