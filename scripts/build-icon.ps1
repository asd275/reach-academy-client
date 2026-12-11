<#
  从矢量几何生成应用图标（png 512 + ico 多尺寸）。
  几何与 assets/reach-logo.svg 同源：28×29 单位、线宽 3、内容占画布 62%。

  用法：
    pwsh -File scripts/build-icon.ps1
    pwsh -File scripts/build-icon.ps1 -OutDir "E:\tmp"
#>
param(
  [string]$OutDir = (Join-Path $PSScriptRoot '..\assets')
)

Add-Type -AssemblyName System.Drawing

$BgColor = [System.Drawing.Color]::FromArgb(30, 39, 64)   # #1E2740，取自平台页头
$FgColor = [System.Drawing.Color]::White

# 单位几何（W=28 H=29）
$UnitW = 28.0
$UnitH = 29.0
$LineW = 3.0
$FillRatio = 0.62

# 四条矩形：(x, y, w, h) 单位
$Bars = @(
  @(0.0,  0.0,  12.0, 3.0),   # 左上横
  @(0.0,  0.0,  3.0,  14.0),  # 左上竖
  @(25.0, 11.0, 3.0,  17.0),  # 右下竖
  @(15.0, 26.0, 13.0, 3.0)    # 右下横
)

function New-IconBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear($BgColor)

  $s = ($size * $FillRatio) / $UnitW
  $contentW = $UnitW * $s
  $contentH = $UnitH * $s
  $ox = ($size - $contentW) / 2.0
  $oy = ($size - $contentH) / 2.0

  # 小尺寸时线宽保底，避免糊成灰
  $minLine = [Math]::Max(1.5, $size * 0.05)
  $lw = [Math]::Max($LineW * $s, $minLine)
  $scale = $lw / $LineW

  $brush = New-Object System.Drawing.SolidBrush $FgColor
  foreach ($b in $Bars) {
    $x = $ox + $b[0] * $s
    $y = $oy + $b[1] * $s
    $w = $b[2] * $s
    $h = $b[3] * $s
    # 三像素宽的那一维用保底线宽，另一维等比拉长保持转角对齐
    if ($b[2] -le $LineW) { $w = $lw } else { $w = $w }
    if ($b[3] -le $LineW) { $h = $lw }
    $g.FillRectangle($brush, [single]$x, [single]$y, [single]$w, [single]$h)
  }

  $brush.Dispose()
  $g.Dispose()
  return $bmp
}

function Get-PngBytes([System.Drawing.Bitmap]$bmp) {
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bytes = $ms.ToArray()
  $ms.Dispose()
  return , $bytes
}

if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null }
$OutDir = (Resolve-Path $OutDir).Path

# 1) 主 png（512）
$b512 = New-IconBitmap 512
$pngPath = Join-Path $OutDir 'reach-icon.png'
$b512.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
$b512.Dispose()
Write-Output "png: $pngPath"

# 2) 预览 png（256，便于直接看）
$b256 = New-IconBitmap 256
$prevPath = Join-Path $OutDir 'reach-icon-preview.png'
$b256.Save($prevPath, [System.Drawing.Imaging.ImageFormat]::Png)
$b256.Dispose()
Write-Output "preview: $prevPath"

# 3) 多尺寸 ico（PNG 压缩型，Vista 之后通用）
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$pngBlobs = @()
foreach ($sz in $sizes) {
  $b = New-IconBitmap $sz
  $pngBlobs += , (Get-PngBytes $b)
  $b.Dispose()
}

$ms = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter $ms
$bw.Write([UInt16]0)        # reserved
$bw.Write([UInt16]1)        # type=icon
$bw.Write([UInt16]$sizes.Count)

$dataOffset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $sz = $sizes[$i]
  $bw.Write([Byte]$(if ($sz -ge 256) { 0 } else { $sz }))
  $bw.Write([Byte]$(if ($sz -ge 256) { 0 } else { $sz }))
  $bw.Write([Byte]0)        # colorCount
  $bw.Write([Byte]0)        # reserved
  $bw.Write([UInt16]1)      # planes
  $bw.Write([UInt16]32)     # bpp
  $bw.Write([UInt32]$pngBlobs[$i].Length)
  $bw.Write([UInt32]$dataOffset)
  $dataOffset += $pngBlobs[$i].Length
}
foreach ($blob in $pngBlobs) { $bw.Write($blob) }
$bw.Flush()
$icoPath = Join-Path $OutDir 'reach-icon.ico'
[System.IO.File]::WriteAllBytes($icoPath, $ms.ToArray())
$bw.Dispose()
$ms.Dispose()
Write-Output "ico: $icoPath ($((Get-Item $icoPath).Length) 字节, $($sizes.Count) 个尺寸)"
