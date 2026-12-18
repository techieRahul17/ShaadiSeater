# Point THIS PowerShell window at the AWS tools in .tools (run with a leading dot):
#
#   . .\scripts\aws-env.ps1
#
# Tools, temp files and AWS credentials all stay inside the repository folder
# (.tools\aws\ holds the credentials and is git-ignored).

$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root ".tools"

if (-not (Test-Path "$tools\sam\Scripts\sam.exe")) {
    Write-Warning "AWS tools not installed yet. Run .\scripts\setup-aws-tools.ps1 first."
    return
}

# sam\Scripts first: `sam build` needs a python.exe 3.13 on PATH, and that venv has one.
$env:Path = "$tools\bin;$tools\sam\Scripts;" + $env:Path
$env:TMP = "$root\.cache\tmp"
$env:TEMP = $env:TMP
$env:AWS_CONFIG_FILE = "$tools\aws\config"
$env:AWS_SHARED_CREDENTIALS_FILE = "$tools\aws\credentials"
$env:AWS_DEFAULT_REGION = "ap-south-1"
$env:SAM_CLI_TELEMETRY = "0"

Write-Host "AWS tools ready (region ap-south-1, credentials in .tools\aws)." -ForegroundColor Green
sam --version
aws --version
