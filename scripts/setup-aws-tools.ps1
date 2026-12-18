# One-time install of AWS SAM CLI + AWS CLI into the repository's .tools folder.
# Nothing is installed system-wide, and temp files and caches stay on the repository's drive.
#
#   Set-ExecutionPolicy -Scope Process Bypass     # allows scripts in this window only
#   .\scripts\setup-aws-tools.ps1
#
# Needs Python 3.13 (python.org installer or `winget install Python.Python.3.13`).
# Safe to run again: it only installs what is missing.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root ".tools"
$cache = Join-Path $root ".cache"

New-Item -ItemType Directory -Force "$tools\bin", "$tools\aws", "$cache\tmp", "$cache\pip" | Out-Null
$env:TMP = "$cache\tmp"; $env:TEMP = $env:TMP
$env:PIP_CACHE_DIR = "$cache\pip"

# Find a Python 3.13 to build the venvs from.
$py = $null
foreach ($candidate in @("py -3.13", "python")) {
    try {
        $ver = Invoke-Expression "$candidate -c `"import sys; print('%d.%d' % sys.version_info[:2])`"" 2>$null
        if ($ver -eq "3.13") { $py = $candidate; break }
    } catch {}
}
if (-not $py) { throw "Python 3.13 not found. Install it, open a new PowerShell window, and run this again." }
Write-Host "Using $py"

function Install-Venv($name, $package, $check) {
    $venv = "$tools\$name"
    if (-not (Test-Path "$venv\Scripts\python.exe")) {
        Write-Host "Creating $venv"
        Invoke-Expression "$py -m venv `"$venv`""
    }
    if (-not (Test-Path "$venv\Scripts\$check")) {
        Write-Host "Installing $package (a few minutes)..."
        & "$venv\Scripts\python.exe" -m pip install --quiet --disable-pip-version-check $package
        if ($LASTEXITCODE -ne 0) { throw "pip install $package failed" }
    }
}

# Separate venvs: SAM CLI and AWS CLI v1 pin different botocore versions.
Install-Venv "sam" "aws-sam-cli" "sam.exe"
Install-Venv "awscli" "awscli" "aws"

# aws.cmd runs whichever python.exe is first on PATH; this shim always uses the AWS CLI's own.
Set-Content -Encoding ascii "$tools\bin\aws.cmd" '@"%~dp0..\awscli\Scripts\python.exe" "%~dp0..\awscli\Scripts\aws" %*'

Write-Host ""
Write-Host "Done. In every new PowerShell window, run:  . .\scripts\aws-env.ps1"
