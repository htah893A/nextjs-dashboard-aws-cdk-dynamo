# ECS/Fargate Deployment Guide

Complete documentation for deploying the Next.js Dashboard on AWS ECS/Fargate.

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [AWS Stacks](#aws-stacks)
- [Files Created & Modified](#files-created--modified)
- [Deployment Journey & Lessons Learned](#deployment-journey--lessons-learned)
- [Current Live Infrastructure](#current-live-infrastructure)
- [Key CLI Commands Reference](#key-cli-commands-reference)
- [Future Deployment Options](#future-deployment-options)
- [Troubleshooting](#troubleshooting)

---

## Architecture Overview

```
                         ┌──────────────────────────────┐
                         │       Route 53               │
                         │  dashboard.testapps24.com     │
                         └──────────────┬───────────────┘
                                        │ A Record (Alias)
                                        ▼
                         ┌──────────────────────────────┐
                         │   Application Load Balancer   │
                         │   (Public Subnets)            │
                         │                              │
                         │  :80  → 301 redirect → :443  │
                         │  :443 → ACM TLS termination  │
                         └──────────────┬───────────────┘
                                        │ Port 3000
                         ┌──────────────▼───────────────┐
                         │   ECS Fargate Service         │
                         │   (Private Subnets)           │
                         │                              │
                         │   2 Tasks (auto-scale 2→6)   │
                         │   512 CPU / 1024 MB           │
                         │   Non-root container          │
                         └──────┬───────────┬───────────┘
                                │           │
                    Direct Invoke           │ HTTPS
                                │           │
                         ┌──────▼──┐  ┌─────▼──────────┐
                         │ Lambda  │  │  API Gateway    │
                         │ (Reads) │  │  (Mutations)    │
                         └────┬────┘  └──────┬──────────┘
                              │              │
                              ▼              ▼
                         ┌──────────────────────────────┐
                         │   Aurora Serverless v2        │
                         │   (PostgreSQL via RDS Proxy)  │
                         └──────────────────────────────┘
```

## AWS Stacks

Six CDK stacks deployed in dependency order:

| # | Stack Name | Purpose | Key Resources |
|---|-----------|---------|---------------|
| 1 | `DashboardSharedResourcesStack` | Shared resources | Lambda Layer, IAM policies, SSM params |
| 2 | `DashboardNetworkStack` | Network infrastructure | VPC (2 AZs, public/private/isolated subnets), NAT Gateway, Security Groups (API, DB, Lambda, ECS), VPC Flow Logs |
| 3 | `DashboardCognitoStack` | Authentication | User Pool, OAuth Client (authorization code grant), Identity Pool, Cognito Domain |
| 4 | `DashboardDatabaseStack` | Database | Aurora Serverless v2 (PostgreSQL 16.6), RDS Proxy, Secrets Manager credentials |
| 5 | `DashboardApiStack` | API layer | API Gateway (REST), Lambda functions (Node.js 20.x), Usage plans & rate limiting |
| 6 | `DashboardEcsStack` | Frontend hosting | ECR, ECS Cluster, Fargate Service, ALB, ACM Certificate, Route 53 alias, Secrets Manager |

### Stack Dependencies

```
SharedResources ──┐
                  ├──▶ DatabaseStack ──┐
NetworkStack ─────┤                    ├──▶ ApiStack ──┐
                  │                    │               ├──▶ EcsStack
CognitoStack ─────┴────────────────────┘               │
NetworkStack ──────────────────────────────────────────┘
CognitoStack ──────────────────────────────────────────┘
```

## Files Created & Modified

### New Files

| File | Purpose |
|------|---------|
| `apps/web/Dockerfile` | Multi-stage Docker build optimized for Next.js standalone output in a pnpm monorepo |
| `.dockerignore` | Excludes node_modules, .next, .turbo, cdk.out from Docker context |
| `apps/infra/src/stacks/EcsStack.ts` | CDK stack: Fargate service, ALB, ECR, ACM, Route 53, auto-scaling, Secrets Manager |
| `scripts/deploy-ecs.sh` | One-command deployment script (CDK deploy → secrets check → Docker build/push → ECS update) |

### Modified Files

| File | Change |
|------|--------|
| `apps/web/next.config.ts` | Added `output: 'standalone'` (required for Docker deployment) |
| `apps/web/app/page.tsx` | Changed welcome message to "Welcome Anzish" |
| `apps/infra/src/app.ts` | Wired `EcsStack` with domain/zone props and stack dependencies |
| `apps/infra/src/stacks/NetworkStack.ts` | Added ECS security group |
| `apps/infra/src/stacks/index.ts` | Exported `EcsStack` |
| `package.json` | Added `deploy:ecs` script |

### Dockerfile Breakdown

```dockerfile
# Stage 1: Base — Node 22 Alpine + pnpm
# Stage 2: Deps — Install dependencies using lockfile
# Stage 3: Builder — Build types package, then Next.js (standalone output)
# Stage 4: Runner — Minimal Alpine image, non-root user, only standalone output + static files
```

Key design decisions:
- Built from **monorepo root** (not apps/web) so pnpm workspace resolution works
- Copies `packages/types` and `packages/config-ts` package.json files for dependency resolution
- Builds `@dashboard-app/types` before `@dashboard-app/web` (dependency order)
- Final image runs as `nextjs` user (UID 1001) — not root
- Public folder copied to `./apps/web/public` (not `./public`) — monorepo standalone output expects assets relative to `apps/web/server.js`

---

## Deployment Journey & Lessons Learned

### Problem 1: Chicken-and-Egg — No Image in ECR

**What happened:** First `cdk deploy` created the ECR repository and Fargate service simultaneously. The service tried to pull `latest` from an empty ECR repo → circuit breaker triggered → stack rolled back.

**Solution:** Deploy with `desiredCount: 0` first, push the Docker image, then update to `desiredCount: 2`.

```bash
# Step 1: Deploy with desiredCount: 0
npx cdk deploy DashboardEcsStack

# Step 2: Build and push image
docker build -f apps/web/Dockerfile -t <ECR_URI>:latest .
docker push <ECR_URI>:latest

# Step 3: Update service to desired count
aws ecs update-service --cluster dashboard-cluster --service dashboard-web \
  --desired-count 2 --force-new-deployment
```

### Problem 2: Health Check Failures

**What happened:** Container health check used `wget -qO- http://localhost:3000/` but the app redirects `/` to `/login` (NextAuth middleware). The redirect caused `wget` to return non-zero → health check failed → tasks kept restarting.

**Solution:** Changed health check path to `/login` which returns HTTP 200 directly.

```bash
# Container health check (in task definition)
wget -q --spider http://localhost:3000/login || exit 1

# ALB target group health check
aws elbv2 modify-target-group --target-group-arn <TG_ARN> --health-check-path "/login"
```

### Problem 3: CloudFormation Too Slow for Iteration

**What happened:** Each `cdk deploy` cycle took 5-10+ minutes because CloudFormation waits for ECS service stabilization. When health checks fail, the circuit breaker adds another 5-10 minutes of rollback time.

**Solution:** Bypassed CloudFormation for iterative fixes using direct AWS CLI commands:

```bash
# Register new task definition (instant)
aws ecs register-task-definition --cli-input-json file://taskdef.json

# Update service (starts immediately, no CF wait)
aws ecs update-service --cluster dashboard-cluster --service dashboard-web \
  --task-definition <FAMILY>:<REVISION> --force-new-deployment

# Fix ALB health check (instant)
aws elbv2 modify-target-group --target-group-arn <TG_ARN> --health-check-path "/login"
```

### Problem 4: Cognito Requires HTTPS for Callbacks

**What happened:** Cognito rejects `http://` callback URLs (except localhost). We needed HTTPS before OAuth login could work.

**Solution:** Set up ACM certificate + HTTPS listener + Route 53 alias via CLI, then updated Cognito callback URLs.

### Problem 5: Images Not Loading (Public Folder Path)

**What happened:** After deploying, all images (hero images, customer avatars) returned 404. The Dockerfile copied `public` to `/app/public` but the standalone server runs from `/app/apps/web/server.js` and looks for public assets at `/app/apps/web/public`.

**Solution:** Fixed the COPY path in the Dockerfile:
```dockerfile
# Wrong (flat project)
COPY --from=builder /app/apps/web/public ./public

# Correct (monorepo)
COPY --from=builder /app/apps/web/public ./apps/web/public
```

### Problem 6: ALB Security Group Missing Port 443

**What happened:** After adding the HTTPS listener, connections to port 443 timed out. The ALB security group only had port 80 open (CDK only created the HTTP listener originally).

**Solution:**
```bash
aws ec2 authorize-security-group-ingress --group-id <ALB_SG_ID> \
  --protocol tcp --port 443 --cidr 0.0.0.0/0
```

---

## Current Live Infrastructure

### What's Running

| Resource | Details |
|----------|---------|
| **URL** | `https://dashboard.testapps24.com` |
| **ALB DNS** | `dashboard-web-alb-1353146154.us-east-1.elb.amazonaws.com` |
| **ECS Cluster** | `dashboard-cluster` |
| **ECS Service** | `dashboard-web` (2 tasks, auto-scale 2→6) |
| **ECR Repo** | `541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web` |
| **Task Definition** | `DashboardEcsStackTaskDefB5F07773:5` |
| **ACM Certificate** | `arn:aws:acm:us-east-1:541527326636:certificate/df159f56-adb1-4bb6-8bb0-d53b0357002d` |
| **Secrets** | `DashboardApp/web-secrets` (AUTH_SECRET, COGNITO_CLIENT_SECRET) |

### Environment Variables in Container

| Variable | Source |
|----------|--------|
| `NODE_ENV` | `production` |
| `AWS_REGION` | `us-east-1` |
| `AUTH_URL` | `https://dashboard.testapps24.com` |
| `COGNITO_USER_POOL_ID` | From CognitoStack |
| `COGNITO_CLIENT_ID` | From CognitoStack (OAuth client) |
| `COGNITO_DOMAIN_PREFIX` | `dashboard-app-541527326636` |
| `API_ENDPOINT` | From ApiStack |
| `LAMBDA_*` | Lambda function names from ApiStack |
| `AUTH_SECRET` | From Secrets Manager |
| `COGNITO_CLIENT_SECRET` | From Secrets Manager |

### Security Configuration

- Fargate tasks in **private subnets** (no public IP)
- ALB in **public subnets** (internet-facing)
- **HTTP → HTTPS redirect** (301)
- **ACM TLS certificate** on ALB
- **Non-root container** user (UID 1001)
- **Secrets Manager** for sensitive env vars (not hardcoded)
- **IAM least-privilege** — task role only has `lambda:InvokeFunction` on read Lambda ARNs
- **Circuit breaker** with automatic rollback on failed deployments
- **Sticky sessions** (lb_cookie, 24h) for NextAuth session consistency
- **Container Insights** enabled for monitoring
- **CloudWatch Logs** with 1-month retention

### Quick App Update Workflow (Proven)

When making code changes (e.g. updating text, UI, etc.), this is the exact workflow used:

```bash
# 1. Login to ECR
aws ecr get-login-password --region us-east-1 | \
  docker login --username AWS --password-stdin 541527326636.dkr.ecr.us-east-1.amazonaws.com

# 2. Build from monorepo root
docker build -f apps/web/Dockerfile -t 541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web:latest .

# 3. Push to ECR
docker push 541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web:latest

# 4. Rolling deploy (new tasks pull latest image)
aws ecs update-service --cluster dashboard-cluster --service dashboard-web \
  --force-new-deployment --region us-east-1

# 5. (Optional) Wait for stable (~2-3 min)
aws ecs wait services-stable --cluster dashboard-cluster --services dashboard-web --region us-east-1
```

This was used to:
- Fix the `public` folder path for images (Dockerfile change)
- Update the home page welcome message to "Welcome Anzish" (code change)

Total time per deploy: **~3-5 minutes** (build + push + rolling update).

### Current State: CDK vs Manual

The CDK `EcsStack.ts` has been updated to include all features (HTTPS, Route 53, ACM, AUTH_URL), but the **current live stack was configured via CLI**. Some resources (ACM cert, HTTPS listener, Route 53 alias) exist outside CloudFormation's knowledge. See [Future Deployment Options](#future-deployment-options) for how to reconcile.

---

## Key CLI Commands Reference

### ⭐ Full Deploy (Copy-Paste Ready)

The single most common workflow — deploy a code change end to end:

```bash
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin 541527326636.dkr.ecr.us-east-1.amazonaws.com
docker build -f apps/web/Dockerfile -t 541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web:latest .
docker push 541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web:latest
aws ecs update-service --cluster dashboard-cluster --service dashboard-web --force-new-deployment --region us-east-1
```

### ECR — Build & Push

```bash
# Login to ECR
aws ecr get-login-password --region us-east-1 | \
  docker login --username AWS --password-stdin 541527326636.dkr.ecr.us-east-1.amazonaws.com

# Build from monorepo root
docker build -f apps/web/Dockerfile -t 541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web:latest .

# Push
docker push 541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web:latest
```

### ECS — Service Management

```bash
# Force new deployment (pulls latest image)
aws ecs update-service --cluster dashboard-cluster --service dashboard-web \
  --force-new-deployment --region us-east-1

# Update task definition and deploy
aws ecs update-service --cluster dashboard-cluster --service dashboard-web \
  --task-definition DashboardEcsStackTaskDefB5F07773:<REVISION> \
  --force-new-deployment --region us-east-1

# Check service status
aws ecs describe-services --cluster dashboard-cluster --services dashboard-web \
  --region us-east-1 \
  --query "services[0].{desired:desiredCount,running:runningCount,pending:pendingCount}"

# View recent events
aws ecs describe-services --cluster dashboard-cluster --services dashboard-web \
  --region us-east-1 --query "services[0].events[:5]"

# Scale manually
aws ecs update-service --cluster dashboard-cluster --service dashboard-web \
  --desired-count 3 --region us-east-1
```

### ALB — Health & Listeners

```bash
# Check target health
aws elbv2 describe-target-health \
  --target-group-arn "arn:aws:elasticloadbalancing:us-east-1:541527326636:targetgroup/Dashbo-ALBHt-KHWOVLA0EREB/c835a775243fc3cc" \
  --region us-east-1

# Modify health check path
aws elbv2 modify-target-group --target-group-arn <TG_ARN> \
  --health-check-path "/login" --region us-east-1
```

### Secrets Manager

```bash
# Update secrets
aws secretsmanager put-secret-value --secret-id DashboardApp/web-secrets \
  --secret-string '{"AUTH_SECRET":"<value>","COGNITO_CLIENT_SECRET":"<value>"}' \
  --region us-east-1

# View current secrets
aws secretsmanager get-secret-value --secret-id DashboardApp/web-secrets \
  --region us-east-1 --query SecretString --output text
```

### Cognito — OAuth URLs

```bash
# Update callback URLs
aws cognito-idp update-user-pool-client \
  --user-pool-id us-east-1_bosZc1tWU \
  --client-id 1vm8hlum8me00mvbgkef5pn1l7 \
  --supported-identity-providers COGNITO \
  --allowed-o-auth-flows code \
  --allowed-o-auth-scopes openid email profile \
  --allowed-o-auth-flows-user-pool-client \
  --callback-urls \
    "http://localhost:3000/api/auth/callback/cognito" \
    "https://dashboard.testapps24.com/api/auth/callback/cognito" \
  --logout-urls \
    "http://localhost:3000" \
    "https://dashboard.testapps24.com" \
  --region us-east-1
```

### CloudFormation — Stack Management

```bash
# Check stack status
aws cloudformation describe-stacks --stack-name DashboardEcsStack \
  --query "Stacks[0].StackStatus" --output text --region us-east-1

# Cancel stuck update
aws cloudformation cancel-update-stack --stack-name DashboardEcsStack --region us-east-1

# Delete stack
aws cloudformation delete-stack --stack-name DashboardEcsStack --region us-east-1
```

### Logs

```bash
# View latest container logs
aws logs get-log-events \
  --log-group-name /ecs/dashboard-web \
  --log-stream-name $(aws logs describe-log-streams \
    --log-group-name /ecs/dashboard-web \
    --order-by LastEventTime --descending --limit 1 \
    --query "logStreams[0].logStreamName" --output text --region us-east-1) \
  --limit 30 --region us-east-1 \
  --query "events[*].message" --output text
```

---

## Future Deployment Options

### Option A: Quick Deploy (CLI Only — Recommended for Code Changes)

Use this when you only changed Next.js code and need to redeploy. No CDK involved.

```bash
# 1. Build & push
aws ecr get-login-password --region us-east-1 | \
  docker login --username AWS --password-stdin 541527326636.dkr.ecr.us-east-1.amazonaws.com
docker build -f apps/web/Dockerfile -t 541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web:latest .
docker push 541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web:latest

# 2. Rolling deploy
aws ecs update-service --cluster dashboard-cluster --service dashboard-web \
  --force-new-deployment --region us-east-1

# 3. (Optional) Wait for stable
aws ecs wait services-stable --cluster dashboard-cluster --services dashboard-web --region us-east-1
```

**Time:** ~3-5 minutes

### Option B: Deploy Script

```bash
pnpm deploy:ecs --skip-cdk --skip-secrets
```

Runs the `scripts/deploy-ecs.sh` script which automates Option A.

### Option C: Full CDK Clean Deploy (For New Environments or Major Infra Changes)

Use this when setting up a new environment or if you want CDK to fully own all resources.

**Important:** The current live stack has resources created via CLI (ACM cert, HTTPS listener, Route 53 alias) that CDK doesn't know about. To do a clean CDK deploy:

```bash
# 1. Delete manually-created resources
aws elbv2 delete-listener --listener-arn <HTTPS_LISTENER_ARN> --region us-east-1
aws route53 change-resource-record-sets --hosted-zone-id Z02399901OAZZ6ALVER07 --change-batch '{
  "Changes": [{"Action":"DELETE","ResourceRecordSet":{
    "Name":"dashboard.testapps24.com","Type":"A",
    "AliasTarget":{"HostedZoneId":"Z35SXDOTRQ7X7K",
    "DNSName":"dashboard-web-alb-1353146154.us-east-1.elb.amazonaws.com",
    "EvaluateTargetHealth":true}}}]}'
aws acm delete-certificate --certificate-arn arn:aws:acm:us-east-1:541527326636:certificate/df159f56-adb1-4bb6-8bb0-d53b0357002d --region us-east-1

# 2. Delete the ECS stack
aws cloudformation delete-stack --stack-name DashboardEcsStack --region us-east-1
aws cloudformation wait stack-delete-complete --stack-name DashboardEcsStack --region us-east-1

# 3. Deploy fresh via CDK (with desiredCount: 0 initially)
# Edit EcsStack.ts: set desiredCount: 0
export AWS_ACCOUNT_ID=541527326636
export AWS_REGION=us-east-1
cd apps/infra && npx tsc && npx cdk deploy DashboardEcsStack --require-approval never

# 4. Build & push Docker image
aws ecr get-login-password --region us-east-1 | \
  docker login --username AWS --password-stdin 541527326636.dkr.ecr.us-east-1.amazonaws.com
docker build -f apps/web/Dockerfile -t 541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web:latest .
docker push 541527326636.dkr.ecr.us-east-1.amazonaws.com/dashboard-web:latest

# 5. Populate secrets
aws secretsmanager put-secret-value --secret-id DashboardApp/web-secrets \
  --secret-string '{"AUTH_SECRET":"<value>","COGNITO_CLIENT_SECRET":"<value>"}' \
  --region us-east-1

# 6. Set desiredCount back to 2 and redeploy
# Edit EcsStack.ts: set desiredCount: 2
cd apps/infra && npx tsc && npx cdk deploy DashboardEcsStack --require-approval never

# 7. Update Cognito callback URLs
aws cognito-idp update-user-pool-client --user-pool-id us-east-1_bosZc1tWU \
  --client-id 1vm8hlum8me00mvbgkef5pn1l7 \
  --supported-identity-providers COGNITO \
  --allowed-o-auth-flows code \
  --allowed-o-auth-scopes openid email profile \
  --allowed-o-auth-flows-user-pool-client \
  --callback-urls "http://localhost:3000/api/auth/callback/cognito" "https://dashboard.testapps24.com/api/auth/callback/cognito" \
  --logout-urls "http://localhost:3000" "https://dashboard.testapps24.com" \
  --region us-east-1
```

**Time:** ~15-20 minutes

### Option D: Environment Variables for Different Domains

The EcsStack supports different domains via environment variables:

```bash
export WEB_DOMAIN=app.example.com
export HOSTED_ZONE_ID=Z0123456789
export ZONE_NAME=example.com
npx cdk deploy DashboardEcsStack
```

Defaults (if not set): `dashboard.testapps24.com` / `Z02399901OAZZ6ALVER07` / `testapps24.com`

---

## Troubleshooting

### Tasks keep restarting
1. Check container logs: `aws logs get-log-events --log-group-name /ecs/dashboard-web ...`
2. Check health check path returns 200: `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/login`
3. Verify the health check command in the task definition

### Circuit breaker triggered
- CloudFormation will show `CREATE_FAILED` or `UPDATE_ROLLBACK_IN_PROGRESS`
- Wait for rollback to complete, fix the issue, then redeploy
- Use `aws cloudformation cancel-update-stack` to speed up rollback

### Connection timeout on HTTPS
- Check ALB security group allows inbound port 443: `aws ec2 describe-security-groups --group-ids <SG_ID>`
- Verify ACM certificate status: `aws acm describe-certificate --certificate-arn <ARN>`
- Check DNS resolution: `python3 -c "import socket; print(socket.gethostbyname('dashboard.testapps24.com'))"`

### OAuth login not working
- Verify Cognito callback URLs include `https://dashboard.testapps24.com/api/auth/callback/cognito`
- Check `AUTH_URL` env var is set to `https://dashboard.testapps24.com` in the task definition
- Verify `COGNITO_CLIENT_SECRET` in Secrets Manager matches the OAuth client secret

### Slow deployments
- Use CLI-based deploys (Option A) instead of CDK for code-only changes
- CDK deploy is slow because CloudFormation waits for ECS service stabilization (~5-10 min)
- For iterative debugging, update task definitions and services directly via CLI
