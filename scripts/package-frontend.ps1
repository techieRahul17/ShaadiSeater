# Build the frontend against the deployed API and zip it for Amplify "Deploy without Git":
#
#   . .\scripts\aws-env.ps1
#   .\scripts\package-frontend.ps1
#
# Output: frontend-dist.zip in the repository root (git-ignored). Drag it into the Amplify console.

param([string]$ApiUrl = "")

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

if (-not $ApiUrl) {
    $ApiUrl = aws cloudformation describe-stacks --stack-name shaadi-seating-solver `
        --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text
    if ($LASTEXITCODE -ne 0 -or -not $ApiUrl) { throw "Could not read ApiUrl. Deploy the backend first, or pass -ApiUrl." }
}

$env:VITE_API_URL = $ApiUrl.TrimEnd("/")
$env:npm_config_cache = "$root\.cache\npm"
Write-Host "Building frontend for $env:VITE_API_URL"

Push-Location "$root\frontend"
try {
    npm ci # every time, so a pulled change to the packages is never missed
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
} finally {
    Pop-Location
    Remove-Item Env:VITE_API_URL
}

$zip = "$root\frontend-dist.zip"
if (Test-Path $zip) { Remove-Item $zip }
# Zip the CONTENTS of dist (index.html at the top level), with forward-slash paths.
# (Windows PowerShell's Compress-Archive writes "assets\x.js", which Amplify's Linux hosts can't serve.)
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$dist = (Resolve-Path "$root\frontend\dist").Path
$archive = [IO.Compression.ZipFile]::Open($zip, [IO.Compression.ZipArchiveMode]::Create)
try {
    Get-ChildItem $dist -Recurse -File | ForEach-Object {
        $entry = $_.FullName.Substring($dist.Length + 1).Replace("\", "/")
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, $entry) | Out-Null
    }
} finally {
    $archive.Dispose()
}
Write-Host "Wrote $zip" -ForegroundColor Green
