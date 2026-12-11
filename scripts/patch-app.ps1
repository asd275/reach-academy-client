# 给解包后的 DSH app 目录打两块必需补丁（幂等，可重复运行）
#
# 1) package.json 的 name：官方值是 @deepseek-ai/dsh-desktop。Electron 用它算默认 userData
#    （%APPDATA%\@deepseek-ai\dsh-desktop），与用户机器上正在跑的官方 DeepSeek Harness 同一个目录。
#    两者抢同一个 lockfile，后启动的那份 requestSingleInstanceLock() 返回 false，
#    直接 app.quit()：退出码 0、无窗口、无日志，表现为「双击没反应」。
#
# 2) main.js 头部固定 userData/DSH_HOME：reach-host.mjs 是 main.js 末尾动态 import 的，
#    它里面的 app.setPath('userData') 执行时单实例锁早已判完，等于没生效。
#    必须把设置挪到 requestSingleInstanceLock 之前。
#
# 用法：powershell -ExecutionPolicy Bypass -File scripts\patch-app.ps1 -AppDir 'E:\插件\无垠学堂\resources\app'

param(
    [Parameter(Mandatory = $true)][string]$AppDir
)

$ErrorActionPreference = 'Stop'
$pkg = Join-Path $AppDir 'package.json'
$main = Join-Path $AppDir 'lib\main.js'

foreach ($p in @($pkg, $main)) {
    if (-not (Test-Path -LiteralPath $p)) { throw "缺少文件: $p" }
}

# --- 1. 应用名唯一化 ---
$raw = Get-Content -LiteralPath $pkg -Raw
if ($raw -match '"name":\s*"wuyan-academy"') {
    Write-Host '[skip] package.json name 已是 wuyan-academy'
} else {
    if ($raw -notmatch '"name":\s*"@deepseek-ai/dsh-desktop"') {
        throw 'package.json 里没找到预期的 name 字段，官方结构可能变了，先人工确认'
    }
    $raw = $raw.Replace('"name": "@deepseek-ai/dsh-desktop"', '"name": "wuyan-academy"')
    Set-Content -LiteralPath $pkg -Value $raw -NoNewline -Encoding utf8
    Write-Host '[ok] package.json name -> wuyan-academy'
}

# --- 2. 主进程头部固定数据目录 ---
$src = Get-Content -LiteralPath $main -Raw
if ($src -match '\[reach\] 固定 Electron 数据目录') {
    Write-Host '[skip] main.js 已有数据目录固定段'
} else {
    $anchor = 'import { REMOTE_STREAM_MUX_PATH, parseRemoteStreamServerMessage } from "@deepseek-ai/dsh-api-gateway/stream-protocol";'
    if (-not $src.Contains($anchor)) { throw 'main.js 里没找到 stream-protocol 那行 import，锚点失效，先人工确认' }
    $inject = @'
import { REMOTE_STREAM_MUX_PATH, parseRemoteStreamServerMessage } from "@deepseek-ai/dsh-api-gateway/stream-protocol";
// [reach] 固定 Electron 数据目录，必须在下方 requestSingleInstanceLock 之前执行。
// 否则 app.getName() 仍算出 %APPDATA%\@deepseek-ai\dsh-desktop，与正在运行的官方 DeepSeek Harness
// 争用同一个 lockfile，第二个实例拿不到单实例锁会静默 app.quit()（退出码 0、无窗口、无日志）。
if (!process.env.DSH_HOME) process.env.DSH_HOME = path.join(process.env.LOCALAPPDATA || app.getPath("appData"), "无垠学堂", "dsh");
try { app.setPath("userData", path.join(process.env.LOCALAPPDATA || app.getPath("appData"), "无垠学堂", "electron")); } catch (e) {}
'@
    $src = $src.Replace($anchor, $inject.TrimEnd())
    Set-Content -LiteralPath $main -Value $src -NoNewline -Encoding utf8
    Write-Host '[ok] main.js 头部已注入数据目录固定段'
}

# --- 3. 自检 ---
$after = Get-Content -LiteralPath $pkg -Raw
if ($after -notmatch '"name":\s*"wuyan-academy"') { throw '自检失败：name 未改成功' }
$afterMain = Get-Content -LiteralPath $main -Raw
if ($afterMain -notmatch 'requestSingleInstanceLock') { throw '自检失败：main.js 结构异常' }
Write-Host '[done] 补丁完成，可以重新编译安装包'
