$cb = "?cb=" + (Get-Date -Format "HHmmss")
try {
    $cfg = (Invoke-WebRequest -Uri "https://awe.raysun.asia/api/config$cb" -UseBasicParsing).Content
    Write-Output "config: $cfg"

    $homeHtml = (Invoke-WebRequest -Uri "https://awe.raysun.asia/$cb" -UseBasicParsing).Content
    $marks = ($homeHtml | Select-String -Pattern "view-intake|view-outline|view-progress|view-done" -AllMatches).Matches.Value | Sort-Object -Unique
    Write-Output ("首页视图标记: " + ($marks -join ", "))

    $co = Invoke-WebRequest -Uri "https://awe.raysun.asia/courses/9564467691.html$cb" -UseBasicParsing
    Write-Output "产物 status: $($co.StatusCode), bytes: $($co.RawContentLength)"
} catch {
    Write-Output ("ERR: " + $_.Exception.Message)
}
