[CmdletBinding()]
param(
  [string]$Profile = "codescope-deployer",
  [string]$Region = "ap-southeast-1",
  [string]$ServiceName = "codescope-app",
  [string]$RepositoryName = "codescope",
  [string]$ExpectedAccount = "226643485925"
)

# Windows PowerShell 5.1: native CLI stderr must not terminate the script.
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"

function Invoke-AwsRaw {
  param([Parameter(Mandatory=$true)][string[]]$AwsArgs)
  $raw = & aws @AwsArgs 2>&1
  $code = $LASTEXITCODE
  $text = (($raw | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine).Trim()
  return [PSCustomObject]@{ ExitCode = $code; Text = $text }
}

function Invoke-Aws {
  param([Parameter(Mandatory=$true)][string[]]$AwsArgs)
  $r = Invoke-AwsRaw -AwsArgs $AwsArgs
  if ($r.ExitCode -ne 0) {
    throw ("AWS CLI failed (exit {0}):`n{1}" -f $r.ExitCode, $r.Text)
  }
  return $r.Text
}

function Get-LightsailService {
  $json = Invoke-Aws @("lightsail", "get-container-services", "--profile", $Profile, "--region", $Region, "--no-cli-pager", "--output", "json")
  $response = $json | ConvertFrom-Json
  $matches = @($response.containerServices | Where-Object { $_.containerServiceName -eq $ServiceName })
  if ($matches.Count -eq 0) { return $null }
  return $matches[0]
}

function Get-SecretString {
  param([string]$SecretName)
  $value = Invoke-Aws @("secretsmanager", "get-secret-value", "--secret-id", $SecretName, "--query", "SecretString", "--output", "text", "--profile", $Profile, "--region", $Region, "--no-cli-pager")
  if ([string]::IsNullOrWhiteSpace($value) -or $value -eq "None") {
    throw "Secret $SecretName is empty or missing."
  }
  return $value
}

function Wait-ForServiceReady {
  param([int]$TimeoutMinutes = 20)
  $deadline = (Get-Date).AddMinutes($TimeoutMinutes)
  while ((Get-Date) -lt $deadline) {
    $svc = Get-LightsailService
    if (-not $svc) { throw "Lightsail service $ServiceName disappeared." }
    $detail = ""
    if ($svc.stateDetail -and $svc.stateDetail.code) { $detail = " ($($svc.stateDetail.code))" }
    Write-Host ("Lightsail service state: {0}{1}" -f $svc.state, $detail)
    if ($svc.state -eq "READY" -or $svc.state -eq "RUNNING") { return $svc }
    if ($svc.state -eq "DISABLED" -or $svc.state -eq "DELETING") {
      throw "Lightsail service entered unexpected state: $($svc.state)"
    }
    Start-Sleep -Seconds 10
  }
  throw "Timed out waiting for Lightsail service to become READY."
}

Write-Host "=== CodeScope HTTPS fallback: Amazon Lightsail ===" -ForegroundColor Cyan
Write-Host "This bypasses the blocked CloudFront creation path."
Write-Host "Region: $Region | Profile: $Profile | Service: $ServiceName"
Write-Host ""
Write-Host "Cost notice: medium capacity is 1 vCPU / 2 GB RAM and costs up to about USD 40/month (billed hourly). Delete the Lightsail service after the hackathon to stop charges." -ForegroundColor Yellow
$approval = Read-Host "Type DEPLOY to create/use this paid Lightsail service"
if ($approval -cne "DEPLOY") { Write-Host "Cancelled; no Lightsail resources created."; exit 0 }

# Verify account/profile.
$identityJson = Invoke-Aws @("sts", "get-caller-identity", "--profile", $Profile, "--region", $Region, "--no-cli-pager", "--output", "json")
$identity = $identityJson | ConvertFrom-Json
if ($identity.Account -ne $ExpectedAccount) {
  throw "Wrong AWS account. Expected $ExpectedAccount but got $($identity.Account)."
}
Write-Host "AWS account verified: $($identity.Account)" -ForegroundColor Green

# Read app credentials from Secrets Manager without printing their values.
Write-Host "Reading the four GitHub App secrets from Secrets Manager..."
$appId = Get-SecretString "codescope/github-app-id"
$appSlug = Get-SecretString "codescope/github-app-slug"
$privateKey = Get-SecretString "codescope/github-app-private-key"
$sessionSecret = Get-SecretString "codescope/github-session-secret"
if ($appId -match "replace-with|your-" -or $appSlug -match "replace-with|your-") {
  throw "A GitHub App ID or slug secret still contains a placeholder."
}
Write-Host "All four GitHub App secrets retrieved (values not displayed)." -ForegroundColor Green

# Select the newest immutable ECR image already uploaded by the successful Docker build.
$tag = Invoke-Aws @("ecr", "describe-images", "--repository-name", $RepositoryName, "--query", "sort_by(imageDetails[?imageTags!=null],&imagePushedAt)[-1].imageTags[0]", "--output", "text", "--profile", $Profile, "--region", $Region, "--no-cli-pager")
if ([string]::IsNullOrWhiteSpace($tag) -or $tag -eq "None") {
  throw "No tagged image found in ECR repository $RepositoryName. The successful Docker push should have created one."
}
$imageUri = "$ExpectedAccount.dkr.ecr.$Region.amazonaws.com/$RepositoryName`:$tag"
Write-Host "Using existing ECR image: $imageUri" -ForegroundColor Green

# Create or reuse the Lightsail container service with its ECR image-puller role enabled.
$service = Get-LightsailService
if (-not $service) {
  Write-Host "Creating Lightsail container service (medium, 1 node)..."
  $null = Invoke-Aws @("lightsail", "create-container-service", "--service-name", $ServiceName, "--power", "medium", "--scale", "1", "--private-registry-access", "ecrImagePullerRole={isActive=true}", "--profile", $Profile, "--region", $Region, "--no-cli-pager", "--output", "json")
} else {
  Write-Host "Reusing existing Lightsail service: $ServiceName"
  if ($service.power -ne "medium") {
    Write-Host "Updating service capacity to medium (1 vCPU / 2 GB)..."
    $null = Invoke-Aws @("lightsail", "update-container-service", "--service-name", $ServiceName, "--power", "medium", "--scale", "1", "--profile", $Profile, "--region", $Region, "--no-cli-pager", "--output", "json")
  }
  if (-not $service.privateRegistryAccess.ecrImagePullerRole.isActive) {
    $null = Invoke-Aws @("lightsail", "update-container-service", "--service-name", $ServiceName, "--private-registry-access", "ecrImagePullerRole={isActive=true}", "--profile", $Profile, "--region", $Region, "--no-cli-pager", "--output", "json")
  }
}

$service = Wait-ForServiceReady

# Wait for Lightsail to create its ECR image-puller principal.
$principalArn = $null
for ($i = 0; $i -lt 18; $i++) {
  $service = Get-LightsailService
  if ($service.privateRegistryAccess -and $service.privateRegistryAccess.ecrImagePullerRole) {
    $principalArn = $service.privateRegistryAccess.ecrImagePullerRole.principalArn
  }
  if (-not [string]::IsNullOrWhiteSpace($principalArn)) { break }
  Start-Sleep -Seconds 5
}
if ([string]::IsNullOrWhiteSpace($principalArn)) {
  throw "Lightsail ECR image-puller role ARN was not returned. Check Lightsail service permissions/status."
}
Write-Host "Lightsail ECR pull role is ready." -ForegroundColor Green

# Add a narrowly scoped ECR repository policy statement, preserving any existing statements.
Write-Host "Granting this Lightsail service read-only access to the CodeScope ECR repository..."
$policyResult = Invoke-AwsRaw @("ecr", "get-repository-policy", "--repository-name", $RepositoryName, "--profile", $Profile, "--region", $Region, "--no-cli-pager", "--output", "json")
if ($policyResult.ExitCode -eq 0) {
  $policyEnvelope = $policyResult.Text | ConvertFrom-Json
  $policyObject = $policyEnvelope.policyText | ConvertFrom-Json
} elseif ($policyResult.Text -match "RepositoryPolicyNotFoundException") {
  $policyObject = [PSCustomObject]@{ Version = "2012-10-17"; Statement = @() }
} else {
  throw "Could not read ECR repository policy: $($policyResult.Text)"
}

$sid = "AllowLightsailCodescopeAppPull"
$statements = @($policyObject.Statement | Where-Object { $_.Sid -ne $sid })
$newStatement = [PSCustomObject]@{
  Sid = $sid
  Effect = "Allow"
  Principal = [PSCustomObject]@{ AWS = $principalArn }
  Action = @("ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer")
}
$statements += $newStatement
$policyObject.Statement = $statements

$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("codescope-lightsail-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
try {
  $policyFile = Join-Path $tempDir "ecr-policy.json"
  $policyJson = $policyObject | ConvertTo-Json -Depth 20
  [System.IO.File]::WriteAllText($policyFile, $policyJson, ([System.Text.UTF8Encoding]::new($false)))
  $null = Invoke-Aws @("ecr", "set-repository-policy", "--repository-name", $RepositoryName, "--policy-text", "file://$policyFile", "--profile", $Profile, "--region", $Region, "--no-cli-pager", "--output", "json")

  # Lightsail stores deployment environment variables in its deployment configuration.
  # The temporary JSON file is restricted to the current user's temp directory and deleted in finally.
  $environment = [ordered]@{
    NODE_ENV = "production"
    PORT = "3000"
    HOSTNAME = "0.0.0.0"
    NEXT_TELEMETRY_DISABLED = "1"
    GITHUB_APP_ID = $appId
    GITHUB_APP_SLUG = $appSlug
    GITHUB_APP_PRIVATE_KEY = $privateKey
    GITHUB_SESSION_SECRET = $sessionSecret
  }
  $deployment = [ordered]@{
    serviceName = $ServiceName
    containers = [ordered]@{
      codescope = [ordered]@{
        image = $imageUri
        environment = $environment
        ports = [ordered]@{ "3000" = "HTTP" }
      }
    }
    publicEndpoint = [ordered]@{
      containerName = "codescope"
      containerPort = 3000
      healthCheck = [ordered]@{
        healthyThreshold = 2
        unhealthyThreshold = 3
        timeoutSeconds = 5
        intervalSeconds = 10
        path = "/"
        successCodes = "200-399"
      }
    }
  }
  $deploymentFile = Join-Path $tempDir "deployment.json"
  $deploymentJson = $deployment | ConvertTo-Json -Depth 20
  [System.IO.File]::WriteAllText($deploymentFile, $deploymentJson, ([System.Text.UTF8Encoding]::new($false)))

  Write-Host "Creating HTTPS container deployment..."
  $null = Invoke-Aws @("lightsail", "create-container-service-deployment", "--cli-input-json", "file://$deploymentFile", "--profile", $Profile, "--region", $Region, "--no-cli-pager", "--output", "json")

  # Wait for the new deployment to become active.
  $deadline = (Get-Date).AddMinutes(20)
  $ready = $false
  while ((Get-Date) -lt $deadline) {
    $service = Get-LightsailService
    $deploymentState = $null
    if ($service.currentDeployment) { $deploymentState = $service.currentDeployment.state }
    Write-Host ("Service state: {0}; deployment state: {1}" -f $service.state, $deploymentState)
    if ($service.state -eq "RUNNING" -and $deploymentState -eq "ACTIVE") { $ready = $true; break }
    if ($deploymentState -eq "FAILED") { throw "Lightsail deployment failed. Open Lightsail > Container services > $ServiceName > Logs to inspect container logs." }
    Start-Sleep -Seconds 10
  }
  if (-not $ready) { throw "Timed out waiting for the Lightsail deployment to become RUNNING/ACTIVE." }

  $service = Get-LightsailService
  $url = $service.url
  if ([string]::IsNullOrWhiteSpace($url)) { throw "Deployment is active but Lightsail did not return a public URL." }

  Write-Host "" 
  Write-Host "SUCCESS: CodeScope is live at $url" -ForegroundColor Green
  Write-Host "GitHub App Setup URL: $url/api/github/setup" -ForegroundColor Cyan
  Write-Host "Update the Setup URL in GitHub Developer Settings to the URL above."
  Write-Host "The Lightsail endpoint provides HTTPS automatically."
} finally {
  $appId = $null
  $appSlug = $null
  $privateKey = $null
  $sessionSecret = $null
  if (Test-Path $tempDir) { Remove-Item $tempDir -Recurse -Force -ErrorAction SilentlyContinue }
}
