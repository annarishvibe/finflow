param([switch]$NoBrowser)

# FinFlow - tiny local static server for Windows.
# No Python or Node.js required.
# Run: double-click start-finflow.cmd
# Serves this folder at http://localhost:3000/

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$port = 3000
$prefix = "http://localhost:$port/"

$types = @{
  '.html' = 'text/html; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.ico'  = 'image/x-icon'
  '.txt'  = 'text/plain; charset=utf-8'
  '.md'   = 'text/plain; charset=utf-8'
  '.sql'  = 'text/plain; charset=utf-8'
  '.webmanifest' = 'application/manifest+json'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($prefix)
try {
  $listener.Start()
} catch {
  $errText = "$(Get-Date -Format o) $($_.Exception.GetType().FullName): $($_.Exception.Message)"
  try { [System.IO.File]::WriteAllText((Join-Path $env:TEMP 'finflow-server.log'), $errText) } catch {}
  Write-Host "Cannot start the server on port $port." -ForegroundColor Red
  Write-Host $errText -ForegroundColor DarkRed
  Write-Host "Maybe it is already running - just open $prefix in your browser."
  Read-Host "Press Enter to close"
  exit 1
}

Write-Host ""
Write-Host " FinFlow is running: $prefix" -ForegroundColor Green
Write-Host " Keep this window open while you use the app."
Write-Host " Stop the server: Ctrl+C or close this window."
Write-Host ""

if (-not $NoBrowser) {
  Start-Process $prefix
}

while ($listener.IsListening) {
  try {
    $ctx = $listener.GetContext()
  } catch {
    break
  }

  $req = $ctx.Request
  $res = $ctx.Response
  try {
    $path = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)
    if ([string]::IsNullOrWhiteSpace($path) -or $path -eq '/') { $path = '/index.html' }
    $path = $path.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
    if ($path.StartsWith([System.IO.Path]::DirectorySeparatorChar)) {
      $path = $path.Substring(1)
    }

    $full = [System.IO.Path]::GetFullPath((Join-Path $root $path))
    $rootFull = [System.IO.Path]::GetFullPath($root)
    if (-not $full.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase)) {
      throw "forbidden"
    }

    if (Test-Path -LiteralPath $full -PathType Container) {
      $full = Join-Path $full 'index.html'
    }

    if (Test-Path -LiteralPath $full -PathType Leaf) {
      $bytes = [System.IO.File]::ReadAllBytes($full)
      $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
      $res.ContentType = if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' }
      $res.Headers['Cache-Control'] = 'no-store'
      $res.ContentLength64 = $bytes.Length
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
      $res.StatusCode = 404
      $msg = [System.Text.Encoding]::UTF8.GetBytes("404 - file not found: $path")
      $res.ContentType = 'text/plain; charset=utf-8'
      $res.ContentLength64 = $msg.Length
      $res.OutputStream.Write($msg, 0, $msg.Length)
    }
  } catch {
    try {
      $res.StatusCode = 500
    } catch {}
  } finally {
    try { $res.OutputStream.Close() } catch {}
    try { $res.Close() } catch {}
  }
}
