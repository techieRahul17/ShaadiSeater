# Finds out why Amazon Bedrock does or doesn't answer, and what to do about it.
#
#   . .\scripts\aws-env.ps1
#   .\scripts\check-bedrock.ps1
#
# Sends each model one short message with your own AWS sign-in (this costs a fraction of a cent and, for
# Claude, also starts the AWS Marketplace subscription), then asks the deployed assistant.

param(
    [string[]]$Models = @("global.anthropic.claude-opus-5-5", "global.amazon.nova-2-lite-v1:0"),
    [string]$Region = "ap-south-1",
    [string]$Stack = "shaadi-seating-solver"
)

# The AWS CLI writes its errors to stderr, which must not stop this script.
$ErrorActionPreference = "Continue"
function Invoke-Aws { $text = (& aws @args 2>&1 | ForEach-Object { "$_" }) -join "`n"; return @{ ok = ($LASTEXITCODE -eq 0); text = $text.Trim() } }

function Get-Advice($text) {
    switch -Regex ($text) {
        "INVALID_PAYMENT|payment" { return "AWS can't charge your payment method for AWS Marketplace, which sells Claude. Indian accounts often can't pay for it by card. Nothing to fix in the code: the assistant uses the Amazon Nova model instead." }
        "use case" { return "Open the model in the Bedrock console, fill in the short use case form, and wait 15 minutes." }
        "marketplace|subscription" { return "Claude's Marketplace subscription isn't active. Wait 15 minutes and run this again. If it stays, sign in as a user with the AdministratorAccess or AmazonBedrockFullAccess policy." }
        "not authorized to perform: *bedrock" { return "This AWS user may not call Bedrock. Attach the AmazonBedrockFullAccess policy to it in IAM." }
        "explicit deny|service control" { return "A rule in your AWS organization blocks this. Its administrator has to allow it." }
        "Operation not allowed" { return "AWS hasn't opened Bedrock for this account. Create a case in AWS Support: Account and billing, and quote this message." }
        "Throttling|Too many" { return "The account's Bedrock quota is used up or still zero. Try again in a few minutes. If it stays, ask for an increase in Service Quotas, Amazon Bedrock." }
        "Unable to locate credentials|ExpiredToken|InvalidClientToken|UnrecognizedClient" { return "You aren't signed in. Run: aws configure" }
        "Invalid choice|Unknown options" { return "This AWS CLI is too old. Run .\scripts\setup-aws-tools.ps1 again." }
        "model identifier is invalid|ResourceNotFound|AccessDenied" { return "The account has no access to this model. Open it in the Bedrock console, region Mumbai, send one message in the playground and read the message there." }
        default { return "Send this message to the team." }
    }
}

Write-Host "`n1. Your AWS sign-in"
$who = Invoke-Aws sts get-caller-identity --query Arn --output text
if (-not $who.ok) { Write-Host "  FAIL  $($who.text)" -ForegroundColor Red; Write-Host "  DO    $(Get-Advice $who.text)"; exit 1 }
Write-Host "  PASS  signed in" -ForegroundColor Green

$working = 0
Write-Host "`n2. Each model, with your sign-in"
foreach ($model in $Models) {
    $said = Invoke-Aws bedrock-runtime converse --region $Region --model-id $model --messages "role=user,content=[{text=Hello}]" --query stopReason --output text
    if ($said.ok) { Write-Host "  PASS  $model answered" -ForegroundColor Green; $working++ }
    else {
        Write-Host "  FAIL  $model" -ForegroundColor Red
        Write-Host "        $($said.text)"
        Write-Host "  DO    $(Get-Advice $said.text)" -ForegroundColor Yellow
    }
}

Write-Host "`n3. The deployed assistant"
$url = Invoke-Aws cloudformation describe-stacks --region $Region --stack-name $Stack --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text
if (-not $url.ok -or -not $url.text) { Write-Host "  FAIL  the stack '$Stack' isn't deployed" -ForegroundColor Red; exit 1 }
$body = '{"message":"Could you shift Dadi over to ten please","tables":[{"id":"T1","name":"Table 1","capacity":8},{"id":"T10","name":"Table 10","capacity":8}],"parties":[],"guests":[{"id":"G1","name":"Dadi","rsvp":"yes","tableId":"T1"}]}'
try { $live = Invoke-RestMethod -Method Post -Uri "$($url.text.TrimEnd('/'))/assistant" -ContentType "application/json" -Body $body }
catch { Write-Host "  FAIL  $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
if ($live.engine -eq "bedrock") {
    Write-Host "  PASS  answered by $($live.model)" -ForegroundColor Green
    Write-Host "`nBEDROCK WORKS" -ForegroundColor Green
    exit 0
}
Write-Host "  FAIL  Bedrock did not answer the assistant" -ForegroundColor Red
foreach ($t in @($live.tried)) { if ($t) { Write-Host "        $($t.model): $($t.error)" } }
if ($null -eq $live.PSObject.Properties["tried"]) { Write-Host "  DO    The backend is an older version. Pull main, then run sam build and sam deploy." -ForegroundColor Yellow }
elseif ($working) { Write-Host "  DO    Your sign-in works, so wait two minutes and run this again. If it still fails, send the message below to the team." -ForegroundColor Yellow }
else { Write-Host "  DO    Fix step 2 first." -ForegroundColor Yellow }

$fn = Invoke-Aws cloudformation describe-stack-resource --region $Region --stack-name $Stack --logical-resource-id ApiAssistantFunction --query StackResourceDetail.PhysicalResourceId --output text
if ($fn.ok) {
    $since = [DateTimeOffset]::UtcNow.AddMinutes(-60).ToUnixTimeMilliseconds()
    $log = Invoke-Aws logs filter-log-events --region $Region --log-group-name "/aws/lambda/$($fn.text)" --start-time $since --filter-pattern "assistant" --query "events[-3:].message" --output text
    if ($log.ok -and $log.text) { Write-Host "`nWhat the assistant logged:`n$($log.text)" }
}
exit 1
