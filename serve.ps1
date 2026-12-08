# Bio Glow mini web server (no Python needed). Serves this folder at http://localhost:8000
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$port = 8000
$mime = @{ ".html"="text/html; charset=utf-8"; ".css"="text/css"; ".js"="text/javascript"; ".csv"="text/csv"; ".ico"="image/x-icon"; ".png"="image/png" }

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$port/")
try { $listener.Start() } catch {
  Write-Host "Could not start. Is another Bio Glow window already open (port $port)?"
  Read-Host "Press Enter to close"; exit
}
Write-Host "Bio Glow is running at http://localhost:$port"
Write-Host "Keep this window open. Press Ctrl+C to stop."
Write-Host "Put your DATA.CSV in this folder: $root"
Start-Process "http://localhost:$port/"

while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  try {
    $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart("/"))
    if ($rel -eq "") { $rel = "index.html" }
    $file = Join-Path $root $rel
    if ((Test-Path $file -PathType Leaf) -and ((Resolve-Path $file).Path.StartsWith($root))) {
      # open with sharing so it works even while another program is writing the file
      $fs = [System.IO.File]::Open($file, 'Open', 'Read', 'ReadWrite')
      $ms = New-Object System.IO.MemoryStream
      $fs.CopyTo($ms); $fs.Close()
      $bytes = $ms.ToArray()
      $ext = [System.IO.Path]::GetExtension($file).ToLower()
      $ctx.Response.ContentType = $(if ($mime.ContainsKey($ext)) { $mime[$ext] } else { "application/octet-stream" })
      $ctx.Response.Headers.Add("Cache-Control", "no-store")
      $ctx.Response.ContentLength64 = $bytes.Length
      $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    } else { $ctx.Response.StatusCode = 404 }
  } catch { $ctx.Response.StatusCode = 500 }
  $ctx.Response.Close()
}
