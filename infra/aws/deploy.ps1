[CmdletBinding()]
param(
  [string]$Region = "ap-southeast-1",
  [string]$VpcId,
  [string[]]$PublicSubnetIds
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command aws -ErrorAction SilentlyContinue)) {
  throw "AWS CLI v2 is required. Install it and authenticate with aws configure sso."
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw "Docker with Buildx is required."
}
$null = docker buildx version
if ($LASTEXITCODE -ne 0) { throw "Docker Buildx is required." }

$identity = aws sts get-caller-identity --query Account --output text --region $Region
if ($LASTEXITCODE -ne 0 -or $identity -notmatch '^\d{12}$') {
  throw "AWS identity check failed. Authenticate with aws configure sso."
}

$GitHubAppIdSecretArn = Read-Host "Secrets Manager ARN for GITHUB_APP_ID"
$GitHubAppSlugSecretArn = Read-Host "Secrets Manager ARN for GITHUB_APP_SLUG"
$GitHubAppPrivateKeySecretArn = Read-Host "Secrets Manager ARN for GITHUB_APP_PRIVATE_KEY"
$GitHubSessionSecretArn = Read-Host "Secrets Manager ARN for GITHUB_SESSION_SECRET"
$secretArns = @(
  $GitHubAppIdSecretArn
  $GitHubAppSlugSecretArn
  $GitHubAppPrivateKeySecretArn
  $GitHubSessionSecretArn
)
foreach ($secretArn in $secretArns) {
  if ($secretArn -notmatch "^arn:[^:]+:secretsmanager:${Region}:\d{12}:secret:.+$") {
    throw "Each application secret must be a Secrets Manager ARN in region $Region."
  }
}

if (-not $VpcId) {
  $VpcId = aws ec2 describe-vpcs --filters "Name=isDefault,Values=true" --query "Vpcs[0].VpcId" --output text --region $Region
  if ($LASTEXITCODE -ne 0 -or $VpcId -eq "None") {
    throw "No default VPC found. Pass -VpcId and -PublicSubnetIds for an existing VPC."
  }
}

if (-not $PublicSubnetIds -or $PublicSubnetIds.Count -lt 2) {
  if ($PSBoundParameters.ContainsKey("VpcId")) {
    throw "Pass at least two public subnet IDs in different Availability Zones with -PublicSubnetIds."
  }
  $subnetRows = aws ec2 describe-subnets --filters "Name=vpc-id,Values=$VpcId" "Name=default-for-az,Values=true" --query "Subnets[*].[AvailabilityZone,SubnetId]" --output text --region $Region
  if ($LASTEXITCODE -ne 0) { throw "Could not list default public subnets." }
  $PublicSubnetIds = @($subnetRows | ForEach-Object { ($_ -split "\s+" | Where-Object { $_ })[1] } | Select-Object -First 2)
}

$subnetDetails = aws ec2 describe-subnets --subnet-ids $PublicSubnetIds --query "Subnets[*].[VpcId,AvailabilityZone,SubnetId]" --output text --region $Region
if ($LASTEXITCODE -ne 0) { throw "Could not validate the supplied public subnet IDs." }
$subnetRows = @($subnetDetails | ForEach-Object {
  $fields = @($_ -split "\s+" | Where-Object { $_ })
  if ($fields.Count -ge 3) {
    [PSCustomObject]@{ VpcId = $fields[0]; AvailabilityZone = $fields[1]; SubnetId = $fields[2] }
  }
})
if ($subnetRows.Count -lt 2 -or @($subnetRows | Where-Object { $_.VpcId -ne $VpcId }).Count -gt 0) {
  throw "Provide at least two valid subnets in the selected VPC."
}
if (@($subnetRows | Select-Object -ExpandProperty AvailabilityZone -Unique).Count -lt 2) {
  throw "The public subnets must be in different Availability Zones."
}
$PublicSubnetIds = @($subnetRows | Select-Object -ExpandProperty SubnetId -Unique)

$repositoryName = "codescope"
$registry = "$identity.dkr.ecr.$Region.amazonaws.com"
$repositoryUri = aws ecr describe-repositories --repository-names $repositoryName --query "repositories[0].repositoryUri" --output text --region $Region 2>$null
if ($LASTEXITCODE -ne 0) {
  $repositoryUri = aws ecr create-repository --repository-name $repositoryName --image-scanning-configuration scanOnPush=true --image-tag-mutability IMMUTABLE --query "repository.repositoryUri" --output text --region $Region
  if ($LASTEXITCODE -ne 0) { throw "Could not create the ECR repository." }
} else {
  aws ecr put-image-tag-mutability --repository-name $repositoryName --image-tag-mutability IMMUTABLE --region $Region | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not enable immutable image tags for the ECR repository." }
  aws ecr put-image-scanning-configuration --repository-name $repositoryName --image-scanning-configuration scanOnPush=true --region $Region | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not enable ECR image scanning." }
}

$ecrPassword = aws ecr get-login-password --region $Region
if ($LASTEXITCODE -ne 0) { throw "Could not retrieve ECR login credentials." }
$ecrPassword | docker login --username AWS --password-stdin $registry | Out-Null
$ecrPassword = $null
if ($LASTEXITCODE -ne 0) { throw "ECR login failed." }

$commit = (git rev-parse --short HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw "Run this script from the CodeScope Git repository." }
if (git status --porcelain) { Write-Warning "The image includes current working-tree changes; commit them if you need a reproducible release." }
$tag = "build-$(Get-Date -Format 'yyyyMMddHHmmss')-$commit-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
$imageUri = "${registry}/${repositoryName}:${tag}"
docker buildx build --platform linux/amd64 --tag $imageUri --push .
if ($LASTEXITCODE -ne 0) { throw "Container build or ECR push failed." }

$originSecretName = "codescope/origin-verify"
$originSecretArn = aws secretsmanager describe-secret --secret-id $originSecretName --query ARN --output text --region $Region 2>$null
if ($LASTEXITCODE -ne 0) {
  $originSecretArn = aws secretsmanager create-secret --name $originSecretName --generate-secret-string '{"PasswordLength":48,"ExcludePunctuation":true}' --query ARN --output text --region $Region
  if ($LASTEXITCODE -ne 0) { throw "Could not create the persistent CloudFront origin-verification secret." }
}

# Resolve the CloudFront origin-facing managed prefix list ID (pl-xxxxxxxx).
# The security group references the ID, not the name, because CloudFormation
# SourcePrefixListId expects a prefix list ID.
$cloudFrontPrefixListId = aws ec2 describe-managed-prefix-lists `
  --filters "Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing" `
  --query "PrefixLists[0].PrefixListId" --output text --region $Region
if ($LASTEXITCODE -ne 0 -or -not $cloudFrontPrefixListId -or $cloudFrontPrefixListId -eq "None") {
  throw "Could not resolve the CloudFront origin-facing managed prefix list in region $Region. Verify EC2 describe-managed-prefix-lists access."
}
$cloudFrontPrefixListId = $cloudFrontPrefixListId.Trim()
if ($cloudFrontPrefixListId -notmatch "^pl-[0-9a-f]+$") {
  throw "Unexpected CloudFront prefix list ID: $cloudFrontPrefixListId"
}
Write-Output "Using CloudFront origin-facing prefix list: $cloudFrontPrefixListId"

# The CloudFront prefix list weighs 55 against the default 60-rule security-group
# quota, so confirm the ALB security group's rules do not exceed the remaining 5.
$sgQuota = aws service-quotas get-service-quota `
  --service-code vpc `
  --quota-code L-0EA8095F `
  --query "Quota.Value" --output text --region $Region 2>$null
if ($LASTEXITCODE -eq 0 -and $sgQuota -match '^\d+(\.\d+)?$') {
  [double]$sgQuotaValue = $sgQuota
  if ($sgQuotaValue -lt 60) {
    Write-Warning "Security-group rule quota is $sgQuotaValue; the CloudFront prefix list alone consumes 55 rules. Request an increase if this security group already carries other rules."
  }
} else {
  Write-Warning "Could not read the security-group rule quota (L-0EA8095F). The CloudFront prefix list consumes 55 rules of the default 60."
}

$parameters = @(
  "VpcId=$VpcId"
  "PublicSubnetIds=$($PublicSubnetIds -join ',')"
  "ImageUri=$imageUri"
  "GitHubAppIdSecretArn=$GitHubAppIdSecretArn"
  "GitHubAppSlugSecretArn=$GitHubAppSlugSecretArn"
  "GitHubAppPrivateKeySecretArn=$GitHubAppPrivateKeySecretArn"
  "GitHubSessionSecretArn=$GitHubSessionSecretArn"
  "OriginVerifySecretArn=$originSecretArn"
  "CloudFrontPrefixListId=$cloudFrontPrefixListId"
)
aws cloudformation deploy --template-file infra/aws/ecs-fargate.yaml --stack-name codescope --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset --parameter-overrides $parameters --region $Region
if ($LASTEXITCODE -ne 0) { throw "ECS deployment failed. Review CloudFormation stack events for details." }

$serviceUrl = aws cloudformation describe-stacks --stack-name codescope --query "Stacks[0].Outputs[?OutputKey=='ServiceUrl'].OutputValue | [0]" --output text --region $Region
if ($LASTEXITCODE -ne 0) { throw "Deployment completed but the service URL could not be retrieved." }
Write-Output "CodeScope is available at: $serviceUrl"
