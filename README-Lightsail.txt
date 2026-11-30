CodeScope emergency AWS hosting fallback (CloudFront account verification workaround)

Why this exists
- The AWS account currently refuses CloudFront distribution creation until AWS Customer Service verifies the account.
- This deployment uses Amazon Lightsail Container Services instead. Its default public endpoint is HTTPS and does not require a CloudFront distribution.
- It deploys the latest image already pushed to the private ECR repository `codescope` in ap-southeast-1.

Install
1. Copy deploy-lightsail.ps1 and deploy-lightsail.cmd into the project's infra\aws\ folder.
2. From the CodeScope repository root, run:
   .\infra\aws\deploy-lightsail.cmd
3. Type DEPLOY when prompted to confirm the paid service creation.

Configuration used
- AWS profile: codescope-deployer
- Region: ap-southeast-1
- Account: 226643485925
- ECR repository: codescope
- Lightsail service: codescope-app
- Capacity: medium (1 vCPU / 2 GB RAM)
- Secrets read from Secrets Manager:
  codescope/github-app-id
  codescope/github-app-slug
  codescope/github-app-private-key
  codescope/github-session-secret

Important cost/security notes
- Lightsail medium is listed at up to USD 40/month per node and is billed hourly. Delete the container service after the hackathon to stop charges.
- Lightsail container deployment environment variables are stored in the service deployment configuration. This is less restrictive than the ECS task's direct Secrets Manager injection. Limit Lightsail read access to trusted administrators, and rotate the GitHub App private key/session secret after the demo if you no longer need the service.
- The failed CloudFormation stack `codescope` is separate. Do not delete ECR or Secrets Manager resources. A ROLLBACK_COMPLETE stack does not need to be deleted to use Lightsail.

After success
- The script prints the HTTPS URL and the GitHub App Setup URL.
- In GitHub Developer Settings > your GitHub App > Post installation > Setup URL, set the printed Setup URL.
- Open the HTTPS URL and test Connect to GitHub and a public repository analysis.

Required AWS permissions
- lightsail:CreateContainerService, lightsail:GetContainerServices, lightsail:UpdateContainerService, lightsail:CreateContainerServiceDeployment
- ecr:DescribeImages, ecr:GetRepositoryPolicy, ecr:SetRepositoryPolicy
- secretsmanager:GetSecretValue for the four codescope GitHub App secrets
- sts:GetCallerIdentity
