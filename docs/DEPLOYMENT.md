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

[AWS App Runner is no longer available to new AWS customers](https://docs.aws.amazon.com/apprunner/latest/dg/apprunner-availability-change.html). Use the included [ECS Fargate CloudFormation template](../infra/aws/ecs-fargate.yaml) instead. It provisions an ECS Fargate service, an internet-facing Application Load Balancer, and a CloudFront distribution that provides the public HTTPS endpoint. CloudFront disables caching, forwards the headers/cookies/query strings needed by API and GitHub session routes, and adds a persistent random origin-verification header; direct requests to the load balancer receive HTTP 403. The Fargate task has a public IP for outbound GitHub HTTPS access, but its security group accepts inbound traffic only from the load balancer.

### Prerequisites

- An AWS account with AWS CLI v2 configured and permission to create ECR repositories, ECS/Fargate resources, CloudFront distributions, CloudFormation stacks, IAM roles, load balancers, security groups, and CloudWatch log groups. The caller also needs `iam:PassRole`, `secretsmanager:GetSecretValue` for the origin-verification secret, and permission to create service-linked roles if ECS has not been used in the account.
- Docker with Buildx and an AWS region that supports ECS Fargate and ECR. CloudFront is a global service.
- A GitHub App configured as described in [GitHub App connection setup](GITHUB_APP_SETUP.md).
- Four separate AWS Secrets Manager secrets (in the deployment region) containing `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, and `GITHUB_SESSION_SECRET`. The session secret must be at least 32 characters. Keep credential values in Secrets Manager, not in source files or image build arguments. If you encrypt secrets with a customer-managed KMS key, add `kms:Decrypt` for that key to the task execution role in the template.

Authenticate to AWS (prefer `aws configure sso`) and confirm the account with `aws sts get-caller-identity` before creating resources. The commands below use the default VPC and its first two default public subnets. If the account has no default VPC, provide an existing VPC ID and at least two public subnet IDs in different Availability Zones instead. Public subnets must have a route to an internet gateway for the load balancer and for Fargate tasks (which receive public IPs).

### Deploy (PowerShell)

Authenticate with `aws configure sso`, then run this from the repository root. The script prompts for the four Secrets Manager ARNs (never for their values), creates or reuses the ECR repository, builds and pushes a uniquely tagged Linux image, creates and reuses a random origin-verification secret, deploys the CloudFormation stack, and prints the public HTTPS URL. CloudFormation resolves the origin token directly from Secrets Manager; the token is not passed as a command-line parameter.

```powershell
.\infra\aws\deploy.ps1 -Region ap-southeast-1
```

By default, the script selects the first two default public subnets in the default VPC. If no default VPC exists, provide an existing VPC and two public subnet IDs in different Availability Zones:

```powershell
.\infra\aws\deploy.ps1 -Region ap-southeast-1 -VpcId vpc-0123456789abcdef0 -PublicSubnetIds @("subnet-0123456789abcdef0", "subnet-0fedcba9876543210")
```

After deployment, test the CloudFront HTTPS URL, connect the GitHub App, and run a public-repository analysis. The optional GitHub OAuth callback URL, if configured, must use the CloudFront URL.

### Operations and production notes

The template starts one Fargate task and keeps application logs in CloudWatch Logs for 30 days. Monitor CPU/memory, task restarts, load-balancer health, CloudFront requests, and costs; add ECS autoscaling and AWS WAF/CloudFront rate controls before exposing the service to significant or untrusted traffic. The app itself does not rate-limit analysis requests. CloudFront provides HTTPS for viewers; its origin connection to the load balancer uses HTTP and is protected by the unguessable origin-verification header. Do not remove the listener rule or expose the token. Use a custom domain by adding an ACM certificate in `us-east-1` and a CloudFront alias/certificate configuration before changing DNS.

To release an update, rerun `.\infra\aws\deploy.ps1` with the same region and VPC/subnet options. It builds and pushes a new uniquely tagged image, reuses the existing origin-verification secret, and updates the stack. To remove the deployment, delete the `codescope` CloudFormation stack; the independently created ECR repository and Secrets Manager secrets are retained and must be removed separately if no longer needed.
