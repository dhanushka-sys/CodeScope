# Workload: CodeScope (run 20261130T025922Z-w7r4)

CodeScope: Next.js 16 web app that follows requests through a pinned GitHub
repository via static analysis. Deployed on ECS Fargate in ap-southeast-1
behind CloudFront, for an AWS hackathon submission. Business criticality:
standard (demo/evaluation workload, no production SLA).

Key evidence (Observed in code/IaC):
- infra/aws/ecs-fargate.yaml: CFN stack (ECS Fargate, ALB, CloudFront, IAM, logs)
- infra/aws/deploy.ps1: manual deploy script (docker buildx -> ECR -> CFN deploy)
- Dockerfile: node:24-bookworm-slim, standalone Next.js, USER node (non-root)
- apps/web: Next.js 16.4.6 app + API routes; pnpm monorepo; no data store
  (in-memory analysis; stateless); no app telemetry/metrics/tracing code
- packages/analysis-engine: static analysis engine (TypeScript, tar-stream)

Infrastructure facts:
- Service: DesiredCount 1, FARGATE, 1 vCPU / 2 GB, no ServiceAutoScaling,
  deployment circuit breaker + rollback enabled, public subnets 2 AZs,
  AssignPublicIp ENABLED
- Edge: CloudFront (http2and3, IPv6, default certificate, PriceClass_100),
  cache policy TTL 0 (no cache), origin ALB over http-only:80
- ALB: internet-facing, listener 80 default 403; forward rule requires
  X-Origin-Verify header from Secrets Manager secret; SG ingress 0.0.0.0/0:80
- Task SG: port 3000 from LB SG only
- Secrets: GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY,
  GITHUB_SESSION_SECRET from Secrets Manager (per-secret ARN in execution role
  policy); origin-verify secret shared CloudFront/ALB
- ECR: immutable tags, scan-on-push enabled
- Observability: awslogs to /ecs/codescope, retention 30 days, container
  insights disabled; no CloudWatch alarms, dashboards, or metrics; no
  distributed tracing
- No resource tagging; no WAF; no HTTPS to origin; no CI/CD pipeline
  (single-command local deploy script); no load or resilience tests
- Identity: end users anonymous (public repo analysis); GitHub App
  installation flow for private repos; no Cognito/IAM for app users

Focus: ECS Fargate (single task), ECR, CloudFront + ALB edge (http-only origin,
0.0.0.0/0:80 on LB SG), Secrets Manager, IAM execution role, GitHub App
identity, no data store, no auto scaling, no alarms, no tagging, manual deploy.

Org-level evidence: none (single-account hackathon environment, no AWS
Organizations/landing-zone code in scope).

Embedded instructions: none
