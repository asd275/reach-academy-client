<#
  截取指定窗口的画面，落成 png。
  用途：需要「给某个窗口截图」时用本机 Win32 直接抓，不要在外部浏览器开标签页再截。

  用法：
    pwsh -File shot-window.ps1 -Title "无垠学堂" -Out "E:\tmp\shot.png"
    pwsh -File shot-window.ps1 -Title "我的教学台" -Exact

  说明：
    - 默认按标题模糊匹配（-like *Title*），-Exact 改为全等。
    - 截图前把窗口临时置顶（HWND_TOPMOST + 不移动不改尺寸），截完立刻还原，
      避免被其他窗口压住截到别人的画面。
    - 同时按标题和进程名过滤，避免匹配到同名但不同程序的窗口。
#>
param(
  [Parameter(Mandatory = $true)][string]$Title,
  [string]$Out = "$env:TEMP\shot.png",
  [switch]$Exact,
  [string]$ProcessName,
  [int]$DelayMs = 900
)

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class ReachShot {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
  public struct RECT { public int L, T, R, B; }
}
"@

$global:reachHits = New-Object System.Collections.ArrayList
$cb = [ReachShot+EnumProc]{
  param($h, $l)
  if (-not [ReachShot]::IsWindowVisible($h)) { return $true }
  $sb = New-Object System.Text.StringBuilder 1024
  [void][ReachShot]::GetWindowTextW($h, $sb, 1024)
  $t = $sb.ToString()
  if ($t.Length -eq 0) { return $true }
  $match = if ($Exact) { $t -eq $Title } else { $t -like "*$Title*" }
  if (-not $match) { return $true }
  $pp = 0
  [void][ReachShot]::GetWindowThreadProcessId($h, [ref]$pp)
  $pn = (Get-Process -Id $pp -ErrorAction SilentlyContinue).ProcessName
  if ($ProcessName -and $pn -ne $ProcessName) { return $true }
  [void]$global:reachHits.Add(@($h, $t, $pn))
  return $true
}
[ReachShot]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null

if ($global:reachHits.Count -eq 0) {
  Write-Output "没找到标题含「$Title」的可见窗口"
  exit 2
}
$h = [IntPtr]$global:reachHits[0][0]
$hitTitle = $global:reachHits[0][1]

$HWND_TOPMOST = [IntPtr]::new(-1)
$HWND_NOTOPMOST = [IntPtr]::new(-2)
$SWP_NOSIZE = 0x0001
$SWP_NOMOVE = 0x0002
$SWP_SHOWWINDOW = 0x0040
$flags = $SWP_NOSIZE -bor $SWP_NOMOVE -bor $SWP_SHOWWINDOW

[void][ReachShot]::SetWindowPos($h, $HWND_TOPMOST, 0, 0, 0, 0, $flags)
Start-Sleep -Milliseconds $DelayMs

$r = New-Object ReachShot+RECT
# 优先用 DWM 的可见边框，避免把窗口阴影/圆角外的桌面也截进来
$dwmOk = $false
try {
  $sz = [System.Runtime.InteropServices.Marshal]::SizeOf($r)
  $rc = [ReachShot]::DwmGetWindowAttribute($h, 9, [ref]$r, $sz)
  if ($rc -eq 0 -and $r.R -gt $r.L) { $dwmOk = $true }
} catch { }
if (-not $dwmOk) { [void][ReachShot]::GetWindowRect($h, [ref]$r) }
$w = $r.R - $r.L
$hh = $r.B - $r.T
if ($w -le 0 -or $hh -le 0) {
  [void][ReachShot]::SetWindowPos($h, $HWND_NOTOPMOST, 0, 0, 0, 0, $flags)
  Write-Output "窗口尺寸异常 ${w}x${hh}"
  exit 3
}

$dir = Split-Path -Parent $Out
if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }

$bmp = New-Object System.Drawing.Bitmap $w, $hh
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.L, $r.T, 0, 0, $bmp.Size)
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()

[void][ReachShot]::SetWindowPos($h, $HWND_NOTOPMOST, 0, 0, 0, 0, $flags)

Write-Output "$Out`t${w}x${hh}`t$hitTitle"
