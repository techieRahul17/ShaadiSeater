# End-to-end check of the DEPLOYED API (run after `sam deploy`):
#
#   . .\scripts\aws-env.ps1
#   .\scripts\smoke-test.ps1
#
# Checks: 400-guest solve, late-RSVP re-solve, impossible request, dry run, guest replies, the assistant, bad request, latest-plan read.
# It uses a fresh eventId each run, so it never clashes with the demo's saved plans.

param([string]$ApiUrl = "")

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$seed = Join-Path $root "data\seed"

if (-not $ApiUrl) {
    $ApiUrl = aws cloudformation describe-stacks --stack-name shaadi-seating-solver `
        --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text
    if ($LASTEXITCODE -ne 0 -or -not $ApiUrl) { throw "Could not read ApiUrl. Is the stack deployed and aws-env.ps1 loaded?" }
}
$ApiUrl = $ApiUrl.TrimEnd("/")
Write-Host "API: $ApiUrl`n"

$failures = 0
function Check($ok, $label) {
    if ($ok) { Write-Host "  PASS  $label" -ForegroundColor Green }
    else { Write-Host "  FAIL  $label" -ForegroundColor Red; $script:failures++ }
}

function Solve($body) {
    $json = $body | ConvertTo-Json -Depth 20 -Compress
    $job = Invoke-RestMethod -Method Post -Uri "$ApiUrl/solve" -ContentType "application/json" -Body ([Text.Encoding]::UTF8.GetBytes($json))
    $sw = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 700
        $res = Invoke-RestMethod "$ApiUrl/plan/$($job.jobId)"
    } while ($res.status -eq "RUNNING" -and $sw.Elapsed.TotalSeconds -lt 60)
    Write-Host ("  ... {0} in {1:N1}s (job {2})" -f $res.status, $sw.Elapsed.TotalSeconds, $job.jobId)
    return $res
}

$eventId = "smoke-" + (Get-Date -Format "yyyyMMdd-HHmmss")
$wedding = Get-Content "$seed\wedding_400.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$wedding.eventId = $eventId

Write-Host "1. Solve the 400-guest wedding"
$first = Solve $wedding
Check ($first.status -eq "SOLVED") "status SOLVED"
Check ($first.plan.stats.seated -eq 388) "388 guests seated (got $($first.plan.stats.seated))"
Check ($first.version -eq 1) "saved as version 1"

Write-Host "`n2. Late family of 6 (re-solve)"
$late = Get-Content "$seed\late_family.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$resolve = $wedding | ConvertTo-Json -Depth 20 | ConvertFrom-Json
$resolve.mode = "incremental"
$resolve.baseVersion = 1
$resolve.parties = @($wedding.parties) + @($late.parties)
$resolve.guests = @($wedding.guests) + @($late.guests)
$second = Solve $resolve
Check ($second.status -eq "SOLVED") "status SOLVED"
Check ($second.version -eq 2) "saved as version 2 (previous plan loaded from DynamoDB)"
Check ($second.plan.newlySeated.Count -eq 6) "6 newly seated"
Check ($second.plan.stats.churn -le 12) "only $($second.plan.stats.churn) previously seated guests moved (max 12)"

Write-Host "`n3. Same re-solve again from stale version 1"
$stale = Solve $resolve
Check ($stale.status -eq "CONFLICT") "rejected as CONFLICT, not overwritten"

Write-Host "`n4. Impossible request"
$impossible = Get-Content "$seed\impossible.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$impossible.eventId = "$eventId-impossible"
$bad = Solve $impossible
Check ($bad.status -eq "INFEASIBLE") "status INFEASIBLE"
$codes = @($bad.problems | ForEach-Object { $_.code }) -join ","
Check ($codes -match "OVER_CAPACITY" -and $codes -match "KEEP_APART_IN_FAMILY") "both reasons reported ($codes)"

Write-Host "`n5. Compare the repair with planning from scratch"
$again = $resolve | ConvertTo-Json -Depth 20 | ConvertFrom-Json
$again.mode = "full"
$again.baseVersion = 0
$again | Add-Member -NotePropertyName dryRun -NotePropertyValue $true
$fresh = Solve $again
Check ($fresh.status -eq "SOLVED") "a dry run returns a plan"
$moved = @($first.plan.assignments.PSObject.Properties | Where-Object { $fresh.plan.assignments.($_.Name) -ne $_.Value }).Count
Check ($moved -gt $second.plan.stats.churn) "from scratch $moved guests would move, the repair moved $($second.plan.stats.churn)"

Write-Host "`n6. A guest replies that they can't come"
$who = $second.plan.newlySeated[0]
$job = Invoke-RestMethod -Method Post -Uri "$ApiUrl/events/$eventId/rsvp" -ContentType "application/json" -Body "{`"replies`":{`"$who`":`"no`"}}"
do { Start-Sleep -Milliseconds 700; $after = Invoke-RestMethod "$ApiUrl/plan/$($job.jobId)" } while ($after.status -eq "RUNNING")
Check ($after.status -eq "SOLVED" -and $after.version -eq 3) "saved as version 3"
Check ($after.plan.stats.churn -eq 0 -and @($after.plan.removed).Count -eq 1) "one seat freed, nobody else moved"

Write-Host "`n7. The assistant understands a command"
$ask = @{
    message = "Seat Ramesh Chacha's family at table 10"
    tables  = $wedding.tables
    parties = $wedding.parties
    guests  = @($wedding.guests | Select-Object id, name, partyId, rsvp, @{ n = "tableId"; e = { $first.plan.assignments.($_.id) } })
} | ConvertTo-Json -Depth 20 -Compress
$said = Invoke-RestMethod -Method Post -Uri "$ApiUrl/assistant" -ContentType "application/json" -Body ([Text.Encoding]::UTF8.GetBytes($ask))
Check (@($said.actions).Count -eq 1 -and $said.actions[0].type -eq "seat" -and $said.actions[0].tableId -eq "T10") "one action: seat them at table 10"
if ($said.engine -eq "bedrock") { Write-Host "  Answered by Amazon Bedrock ($($said.model))" }
else {
    Write-Host "  NOTE  Answered by the built-in reader, because Bedrock is not connected. To see why, run .\scripts\check-bedrock.ps1" -ForegroundColor Yellow
    foreach ($t in @($said.tried)) { if ($t) { Write-Host "        $($t.model): $($t.error)" -ForegroundColor Yellow } }
}

Write-Host "`n8. Bad request and latest plan"
try {
    Invoke-RestMethod -Method Post -Uri "$ApiUrl/solve" -ContentType "application/json" -Body '{"tables":[]}' | Out-Null
    Check $false "missing eventId returns 400"
} catch { Check ($_.Exception.Response.StatusCode.value__ -eq 400) "missing eventId returns 400" }
$latest = Invoke-RestMethod "$ApiUrl/events/$eventId/plan"
Check ($latest.version -eq 3) "GET /events/{eventId}/plan returns version 3 (the dry run saved nothing)"

Write-Host ""
if ($failures -eq 0) { Write-Host "ALL CHECKS PASSED" -ForegroundColor Green }
else { Write-Host "$failures CHECK(S) FAILED" -ForegroundColor Red; exit 1 }
