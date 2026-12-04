#requires -Version 7.0
param([switch]$SkipScreenshot)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$manifest = Get-Content -LiteralPath (Join-Path $root 'manifest.json') -Raw -Encoding utf8 | ConvertFrom-Json
$dist = Join-Path $root 'dist'
$icons = Join-Path $root 'icons'
New-Item -ItemType Directory -Force -Path $dist, $icons | Out-Null

Add-Type -AssemblyName System.Drawing
function Paint-Mark($graphics, [int]$x, [int]$y, [int]$size) {
    $start = [Drawing.ColorTranslator]::FromHtml('#ff7938')
    $end = [Drawing.ColorTranslator]::FromHtml('#d73512')
    $bounds = [Drawing.Rectangle]::new($x, $y, $size, $size)
    $brush = [Drawing.Drawing2D.LinearGradientBrush]::new($bounds, $start, $end, 45)
    $path = [Drawing.Drawing2D.GraphicsPath]::new()
    $pen = [Drawing.Pen]::new([Drawing.Color]::White, ($size * 0.095))
    try {
        $diameter = [int]($size * 0.46)
        $path.AddArc($x, $y, $diameter, $diameter, 180, 90)
        $path.AddArc(($x + $size - $diameter), $y, $diameter, $diameter, 270, 90)
        $path.AddArc(($x + $size - $diameter), ($y + $size - $diameter), $diameter, $diameter, 0, 90)
        $path.AddArc($x, ($y + $size - $diameter), $diameter, $diameter, 90, 90)
        $path.CloseFigure()
        $graphics.FillPath($brush, $path)
        $pen.StartCap = $pen.EndCap = [Drawing.Drawing2D.LineCap]::Round
        $pen.LineJoin = [Drawing.Drawing2D.LineJoin]::Round
        $graphics.DrawLines($pen, [Drawing.PointF[]]@(
            [Drawing.PointF]::new(($x + 0.24*$size), ($y + 0.51*$size)),
            [Drawing.PointF]::new(($x + 0.42*$size), ($y + 0.69*$size)),
            [Drawing.PointF]::new(($x + 0.76*$size), ($y + 0.33*$size))
        ))
    } finally { $pen.Dispose(); $path.Dispose(); $brush.Dispose() }
}

$iconFile = Join-Path $icons 'alicolis-128.png'
$bitmap = [Drawing.Bitmap]::new(128, 128)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
try {
    $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.Clear([Drawing.Color]::Transparent)
    Paint-Mark $graphics 16 16 96
    $bitmap.Save($iconFile, [Drawing.Imaging.ImageFormat]::Png)
} finally { $graphics.Dispose(); $bitmap.Dispose() }

$tileFile = Join-Path $dist 'alicolis-440x280.png'
$tile = [Drawing.Bitmap]::new(440, 280, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
$graphics = [Drawing.Graphics]::FromImage($tile)
$title = [Drawing.Font]::new('Segoe UI', 36, [Drawing.FontStyle]::Bold, [Drawing.GraphicsUnit]::Pixel)
$subtitle = [Drawing.Font]::new('Segoe UI', 19, [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
$ink = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#321c26'))
try {
    $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $graphics.Clear([Drawing.ColorTranslator]::FromHtml('#fff2e9'))
    Paint-Mark $graphics 41 35 71
    $graphics.DrawString('AliColis', $title, $ink, 36, 124)
    $graphics.DrawString('Tes commandes AliExpress', $subtitle, $ink, 38, 182)
    $graphics.DrawString('et leurs mises à jour dans Chrome', $subtitle, $ink, 38, 209)
    $tile.Save($tileFile, [Drawing.Imaging.ImageFormat]::Png)
} finally { $ink.Dispose(); $subtitle.Dispose(); $title.Dispose(); $graphics.Dispose(); $tile.Dispose() }

$zip = Join-Path $dist ("alicolis-" + $manifest.version + ".zip")
$files = @('manifest.json', 'background.js', 'content.js', 'locale.js', 'offscreen.html', 'offscreen.js',
    'popup.html', 'popup.js', 'popup.css', 'settings.css', 'layout.css', 'notion.css', 'notion-fix.css', 'icons/alicolis-128.png')
$archive = [IO.Compression.ZipArchive]::new([IO.File]::Open($zip, [IO.FileMode]::Create), [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($relative in $files) {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $root $relative), $relative) | Out-Null
    }
} finally { $archive.Dispose() }

if (!$SkipScreenshot) {
    $chrome = Join-Path $env:ProgramFiles 'Google/Chrome/Application/chrome.exe'
    if (!(Test-Path -LiteralPath $chrome)) { throw "Chrome introuvable. Utilise -SkipScreenshot pour produire uniquement le paquet et les icônes." }
    $preview = Join-Path ([IO.Path]::GetTempPath()) ('AliColis-preview-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $preview | Out-Null
    foreach ($relative in $files | Where-Object { $_ -match '\.css$|^popup\.js$' }) {
        Copy-Item -LiteralPath (Join-Path $root $relative) -Destination $preview
    }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'store-preview.html'), (Join-Path $PSScriptRoot 'store-preview-data.js'), $iconFile -Destination $preview
    $popup = [IO.File]::ReadAllText((Join-Path $root 'popup.html')).Replace(
        '<script src="popup.js"></script>', '<script src="store-preview-data.js"></script><script src="popup.js"></script>')
    [IO.File]::WriteAllText((Join-Path $preview 'popup.html'), $popup, [Text.UTF8Encoding]::new($false))
    $settings = [Diagnostics.ProcessStartInfo]::new($chrome)
    $settings.CreateNoWindow = $true
    $screenshot = Join-Path $dist 'alicolis-capture-1280x800.png'
    foreach ($argument in @('--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--window-size=1280,800', '--virtual-time-budget=2000',
        "--user-data-dir=$(Join-Path $preview 'chrome-profile')", "--screenshot=$screenshot",
        [Uri]::new((Join-Path $preview 'store-preview.html')).AbsoluteUri)) {
        $settings.ArgumentList.Add($argument)
    }
    $process = [Diagnostics.Process]::Start($settings)
    if (!$process.WaitForExit(20000)) {
        $process.Kill()
        throw "La capture a dépassé le délai imparti."
    }
    if ($process.ExitCode -ne 0 -or !(Test-Path -LiteralPath $screenshot)) {
        throw "Impossible de produire la capture Chrome."
    }
}
Write-Output $zip
