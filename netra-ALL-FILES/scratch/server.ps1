param(
    [int]$Port = 8080
)

$baseDir = Split-Path -Parent $PSScriptRoot
if (-not $baseDir) {
    $baseDir = "C:\Users\NAVEEN\OneDrive\Desktop\netra-ALL-FILES"
}

$listener = $null
$started = $false
$currentPort = $Port

# Try port, if busy try next ports
while (-not $started -and $currentPort -lt ($Port + 10)) {
    try {
        $listener = New-Object System.Net.HttpListener
        $prefix = "http://localhost:$currentPort/"
        $listener.Prefixes.Add($prefix)
        $listener.Start()
        $started = $true
        Write-Host "==========================================================" -ForegroundColor Cyan
        Write-Host " NETRA Web Application Running at: $prefix" -ForegroundColor Green
        Write-Host " Open in browser: $prefix" -ForegroundColor Yellow
        Write-Host " Press Ctrl+C to stop the server" -ForegroundColor Gray
        Write-Host "==========================================================" -ForegroundColor Cyan
    } catch {
        if ($listener) {
            $listener.Close()
        }
        $currentPort++
    }
}

if (-not $started) {
    Write-Error "Could not bind to ports $Port to $($Port + 10). Please close any running servers."
    exit 1
}

$mimeTypes = @{
    ".html" = "text/html"
    ".css"  = "text/css"
    ".js"   = "application/javascript"
    ".mjs"  = "application/javascript"
    ".json" = "application/json"
    ".png"  = "image/png"
    ".jpg"  = "image/jpeg"
    ".svg"  = "image/svg+xml"
    ".pjs"  = "text/plain"
}

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $request = $context.Request
        $response = $context.Response

        $path = $request.Url.LocalPath
        if ($path -eq "/" -or $path -eq "") {
            $path = "/index.html"
        }

        $filePath = [System.IO.Path]::Combine($baseDir, $path.TrimStart('/').Replace('/', [System.IO.Path]::DirectorySeparatorChar))

        # Add CORS headers
        $response.AddHeader("Access-Control-Allow-Origin", "*")
        $response.AddHeader("Access-Control-Allow-Headers", "*")
        $response.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

        if ($request.HttpMethod -eq "OPTIONS") {
            $response.StatusCode = 200
            $response.Close()
            continue
        }

        if ([System.IO.File]::Exists($filePath)) {
            $ext = [System.IO.Path]::GetExtension($filePath).ToLower()
            $mime = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { "application/octet-stream" }
            $response.ContentType = $mime

            $bytes = [System.IO.File]::ReadAllBytes($filePath)
            $response.ContentLength64 = $bytes.Length
            $response.OutputStream.Write($bytes, 0, $bytes.Length)
            $response.StatusCode = 200
        } else {
            $response.StatusCode = 404
            $err = [System.Text.Encoding]::UTF8.GetBytes("File Not Found: $path")
            $response.OutputStream.Write($err, 0, $err.Length)
        }
        $response.Close()
    }
} finally {
    if ($listener -and $listener.IsListening) {
        $listener.Stop()
        $listener.Close()
    }
}
