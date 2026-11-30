# Deployment

## Build

From the workspace root on a machine with Node.js 24+ and pnpm 11.25.0, run

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
```

The engine compiles to `packages/analysis-engine/dist`. Next.js builds static pages and assets plus dynamic server routes under `apps/web/.next`. The API routes need a Node.js-capable Next.js host; this application is not a static-only export.

## Serve the explorer

Run the production server from the workspace root with

```sh
pnpm --filter @codescope/web start
```

The service serves the app and handles `POST /api/analyze`, `GET /api/github/repositories`, and GitHub App setup/session routes. Deploy the Next.js server output to a supported Node.js host, or use a platform adapter that preserves these routes. Static pages may be cached, but do not cache authenticated API responses.

## Operating model

The web server performs imports and analysis in memory and needs outbound HTTPS access to GitHub's API, app-installation, and archive endpoints. Configure a GitHub App with read-only Contents and Metadata permissions and set `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, and `GITHUB_SESSION_SECRET` as server environment secrets. See [GitHub App connection setup](GITHUB_APP_SETUP.md). Host over HTTPS and apply your hosting provider's request/logging controls. CodeScope stores a signed installation ID in an HttpOnly cookie and creates temporary read-only installation tokens server-side; it does not persist those tokens or the repository contents. Following an evidence link opens the referenced revision on GitHub. No application database or hosted analysis service is required.

The root [Dockerfile](../Dockerfile) builds Next.js standalone output in a separate builder stage and runs the production server as the unprivileged `node` user on port `3000`.

## Security operations

The analysis and understanding JSON endpoints reject request bodies larger than 16 KiB and 256 KiB, respectively. They do not provide application-level rate limiting. Configure host or edge limits for request frequency, concurrent imports, and request duration; apply them to all public API routes, including repository analysis and optional AI enhancement. Avoid logging request bodies, authorization headers, `x-goog-api-key`, or server environment values.

Store GitHub and Gemini credentials only in the host's server-side secret manager. If a credential has ever been committed, treat it as exposed: revoke/rotate it even after deleting the working-tree file. The optional GitHub OAuth collaborator flow requires GitHub's broad `repo` scope, which includes write access; prefer the read-only GitHub App flow unless that broader grant is an explicit requirement.

## AWS ECS Fargate

[AWS App Runner is no longer available to new AWS customers](https://docs.aws.amazon.com/apprunner/latest/dg/apprunner-availability-change.html). Use the included [ECS Fargate CloudFormation template](../infra/aws/ecs-fargate.yaml) instead. It provisions an ECS Fargate service behind an internet-facing Application Load Balancer (ALB), without CloudFront. HTTP/80 is public by default; when an issued ACM certificate and matching domain are supplied, the template also opens HTTPS/443 and redirects HTTP to HTTPS. The Fargate task has a public IP for outbound GitHub HTTPS access, but its security group accepts inbound port 3000 only from the ALB.

### Prerequisites

- An AWS account with AWS CLI v2 configured, an existing `codescope` ECR repository in the target region, and permission to push images and inspect ECR, CloudFormation, VPC/subnet/route-table, Secrets Manager, and (when used) ACM metadata. The caller also needs permission to create/update the stack's ECS, ALB, security group, log group, and IAM resources, `iam:PassRole`, and permission to create service-linked roles if ECS has not been used in the account.
- Docker with Buildx for a new image build, and a region that supports ECS Fargate and ECR. To avoid a build, pass `-ImageTag` for an image already in the repository.
- A GitHub App configured as described in [GitHub App connection setup](GITHUB_APP_SETUP.md).
- Four separate AWS Secrets Manager secrets (in the deployment region) containing `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, and `GITHUB_SESSION_SECRET`. The session secret must be at least 32 characters. Keep credential values in Secrets Manager, not in source files or image build arguments. If you encrypt secrets with a customer-managed KMS key, add `kms:Decrypt` for that key to the task execution role in the template.
- At least two public subnets in different Availability Zones in the selected VPC. The deployment script checks that each subnet has an active IPv4 default route to an Internet Gateway. The ALB and Fargate tasks use these subnets; no NAT Gateway is added.

The script uses the AWS CLI's active/default profile (including `$env:AWS_PROFILE`) and the requested region; verify the account before running it. It inspects the supplied VPC, subnets, route tables, required secret metadata, existing ECR repository, and optional ACM certificate. It never reads secret values, creates or deletes ECR repositories or Secrets Manager secrets, or deletes a failed stack.

### Deploy (PowerShell)

Authenticate with `aws configure sso` (or select an already configured profile) and run these commands from the repository root. The first command only confirms the identity and does not create resources. The script prompts for the four required Secrets Manager ARNs (never their values), builds and pushes a uniquely tagged Linux image to the existing repository, deploys the revised stack, and prints the service URL and ALB DNS name:

```powershell
aws sts get-caller-identity --region ap-southeast-1
.\infra\aws\deploy.ps1 -Region ap-southeast-1
```

With an existing non-default VPC, pass its VPC ID and two public subnets in different Availability Zones:

```powershell
.\infra\aws\deploy.ps1 -Region ap-southeast-1 -VpcId vpc-0123456789abcdef0 -PublicSubnetIds @("subnet-0123456789abcdef0", "subnet-0fedcba9876543210")
```

If the existing stack is in `ROLLBACK_COMPLETE`, delete that stack explicitly and wait for deletion before rerunning deployment. This does not delete the separately managed ECR repository or GitHub secrets:

```powershell
aws cloudformation delete-stack --stack-name codescope --region ap-southeast-1
aws cloudformation wait stack-delete-complete --stack-name codescope --region ap-southeast-1
```

By default the public endpoint is HTTP on the ALB DNS name. For full GitHub App and optional OAuth sign-in, use HTTPS: obtain an ACM certificate in `ap-southeast-1` for a domain you control, complete its validation, point that domain at the ALB DNS name printed by the script, and supply both values:

```powershell
.\infra\aws\deploy.ps1 -Region ap-southeast-1 `
  -DomainName "codescope.example.com" `
  -AcmCertificateArn "arn:aws:acm:ap-southeast-1:123456789012:certificate/00000000-0000-0000-0000-000000000000"
```

Route 53 is not required; configure DNS with your domain provider. The script verifies that the ACM certificate is issued and covers the supplied hostname. If using the optional GitHub OAuth collaborator feature, also pass the two OAuth client secret ARNs; the callback URL is set to `https://<domain>/api/github/account/callback`:

```powershell
.\infra\aws\deploy.ps1 -Region ap-southeast-1 `
  -DomainName "codescope.example.com" `
  -AcmCertificateArn "arn:aws:acm:ap-southeast-1:123456789012:certificate/00000000-0000-0000-0000-000000000000" `
  -GitHubOAuthClientIdSecretArn "arn:aws:secretsmanager:ap-southeast-1:123456789012:secret:codescope/oauth-client-id-AbCdEf" `
  -GitHubOAuthClientSecretArn "arn:aws:secretsmanager:ap-southeast-1:123456789012:secret:codescope/oauth-client-secret-GhIjKl"
```

To redeploy infrastructure without rebuilding/pushing the application, select a previously pushed tag:

```powershell
.\infra\aws\deploy.ps1 -Region ap-southeast-1 -ImageTag "build-20261130100000-a1b2c3d-12345678"
```

Use the same VPC/subnet, domain/certificate, and optional OAuth arguments used for the stack. After deployment, test the printed URL, connect the GitHub App, and run a public-repository analysis.

### Operations and production notes

The template starts one Fargate task and keeps application logs in CloudWatch Logs for 30 days. It retains the ECS deployment circuit breaker and automatic service rollback. The ALB security group exposes only HTTP/80 by default, plus HTTPS/443 when a certificate is configured; the task security group exposes port 3000 only to the ALB. Monitor CPU/memory, task restarts, load-balancer health, and costs. The app does not rate-limit analysis requests; consider suitable request controls before exposing it to significant or untrusted traffic.

Without a domain and validated ACM certificate, the ALB DNS endpoint is HTTP-only. The production app marks GitHub session cookies `Secure`, and the OAuth collaborator flow requires an HTTPS callback, so GitHub authentication/session flows are not usable over the temporary HTTP endpoint. Do not weaken cookie security to work around that limitation. With an issued certificate for a domain you control, the ALB terminates HTTPS and redirects HTTP to HTTPS. The certificate must be in the same region as the ALB; no CloudFront distribution or `us-east-1` certificate is needed.

To release an application update, rerun `.\infra\aws\deploy.ps1` with the same deployment options; it builds and pushes a new unique image tag. For infrastructure-only updates, pass `-ImageTag` to reuse an existing image. Deleting the stack is a separate, explicit operation; the ECR repository and Secrets Manager secrets are not managed by the stack and are not deleted by the deployment script.
