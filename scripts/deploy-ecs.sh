#!/usr/bin/env bash
set -euo pipefail

# Usage: ./scripts/deploy-ecs.sh [--skip-cdk] [--skip-secrets]

SKIP_CDK=false
SKIP_SECRETS=false
for arg in "$@"; do
  case $arg in
    --skip-cdk) SKIP_CDK=true ;;
    --skip-secrets) SKIP_SECRETS=true ;;
  esac
done

REGION="${AWS_REGION:-us-east-1}"
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)

echo "==> Account: $ACCOUNT_ID | Region: $REGION"

# 1. Deploy CDK stacks
if [ "$SKIP_CDK" = false ]; then
  echo "==> Deploying CDK stacks..."
  cd apps/infra
  export AWS_ACCOUNT_ID="$ACCOUNT_ID"
  export AWS_REGION="$REGION"
  npx cdk deploy DashboardEcsStack --require-approval never
  cd ../..
fi

# 2. Get ECR URI
ECR_URI=$(aws ssm get-parameter --name /DashboardApp/EcrRepoUri --query Parameter.Value --output text --region "$REGION")
echo "==> ECR URI: $ECR_URI"

# 3. Populate secrets (first time only)
if [ "$SKIP_SECRETS" = false ]; then
  SECRET_ARN=$(aws secretsmanager describe-secret --secret-id DashboardApp/web-secrets --query ARN --output text --region "$REGION" 2>/dev/null || true)
  if [ -n "$SECRET_ARN" ]; then
    CURRENT=$(aws secretsmanager get-secret-value --secret-id DashboardApp/web-secrets --query SecretString --output text --region "$REGION")
    if echo "$CURRENT" | grep -q "CHANGE_ME"; then
      echo ""
      echo "==> Secrets need to be configured!"
      echo "    Run the following command with your actual values:"
      echo ""
      echo "    aws secretsmanager put-secret-value --secret-id DashboardApp/web-secrets \\"
      echo "      --secret-string '{\"AUTH_SECRET\":\"<your-auth-secret>\",\"COGNITO_CLIENT_SECRET\":\"<your-cognito-client-secret>\"}' \\"
      echo "      --region $REGION"
      echo ""
      read -rp "    Have you updated the secrets? (y/N): " answer
      if [[ ! "$answer" =~ ^[Yy]$ ]]; then
        echo "    Please update secrets and re-run with --skip-cdk"
        exit 1
      fi
    fi
  fi
fi

# 4. Build and push Docker image
echo "==> Logging into ECR..."
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$ECR_URI"

echo "==> Building Docker image..."
docker build -f apps/web/Dockerfile -t "$ECR_URI:latest" .

echo "==> Pushing to ECR..."
docker push "$ECR_URI:latest"

# 5. Force new deployment
echo "==> Updating ECS service..."
aws ecs update-service \
  --cluster dashboard-cluster \
  --service dashboard-web \
  --force-new-deployment \
  --region "$REGION" \
  --no-cli-pager

# 6. Wait for stable
echo "==> Waiting for service to stabilize..."
aws ecs wait services-stable \
  --cluster dashboard-cluster \
  --services dashboard-web \
  --region "$REGION"

ALB_DNS=$(aws cloudformation describe-stacks \
  --stack-name DashboardEcsStack \
  --query "Stacks[0].Outputs[?OutputKey=='LoadBalancerDNS'].OutputValue" \
  --output text --region "$REGION")

echo ""
echo "==> Deployment complete!"
echo "    URL: http://$ALB_DNS"
echo ""
echo "    IMPORTANT: Add this Cognito callback URL if not already done:"
echo "    http://$ALB_DNS/api/auth/callback/cognito"
echo ""
echo "    Set it via env before CDK deploy:"
echo "    export COGNITO_OAUTH_CALLBACK_URLS=http://$ALB_DNS/api/auth/callback/cognito"
echo "    export COGNITO_OAUTH_LOGOUT_URLS=http://$ALB_DNS"
