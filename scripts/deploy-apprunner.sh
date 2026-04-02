#!/usr/bin/env bash
set -euo pipefail

# Usage: ./scripts/deploy-apprunner.sh [--skip-cdk] [--skip-secrets]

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
  npx cdk deploy DashboardAppRunnerStack --require-approval never
  cd ../..
fi

# 2. Get ECR URI
ECR_URI=$(aws ssm get-parameter --name /DashboardApp/EcrRepoUri --query Parameter.Value --output text --region "$REGION")
echo "==> ECR URI: $ECR_URI"

# 3. Populate secrets (first time only)
if [ "$SKIP_SECRETS" = false ]; then
  CURRENT=$(aws secretsmanager get-secret-value --secret-id DashboardApp/web-secrets --query SecretString --output text --region "$REGION" 2>/dev/null || echo "")
  if echo "$CURRENT" | grep -q "CHANGE_ME"; then
    echo ""
    echo "==> Secrets need to be configured!"
    echo "    Run:"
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

# 4. Build and push Docker image (App Runner auto-deploys on ECR push)
echo "==> Logging into ECR..."
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$ECR_URI"

echo "==> Building Docker image..."
docker build -f apps/web/Dockerfile -t "$ECR_URI:latest" .

echo "==> Pushing to ECR (App Runner will auto-deploy)..."
docker push "$ECR_URI:latest"

# 5. Show custom domain DNS validation info
SERVICE_ARN=$(aws ssm get-parameter --name /DashboardApp/AppRunnerServiceArn --query Parameter.Value --output text --region "$REGION" 2>/dev/null || echo "")
if [ -n "$SERVICE_ARN" ]; then
  echo ""
  echo "==> Custom domain DNS records (add these to your DNS provider):"
  aws apprunner describe-custom-domains --service-arn "$SERVICE_ARN" --region "$REGION" \
    --query 'CustomDomains[].CertificateValidationRecords[].{Name:Name,Value:Value}' \
    --output table 2>/dev/null || echo "    (Run 'aws apprunner describe-custom-domains --service-arn $SERVICE_ARN' manually)"
fi

SERVICE_URL=$(aws cloudformation describe-stacks \
  --stack-name DashboardAppRunnerStack \
  --query "Stacks[0].Outputs[?OutputKey=='ServiceUrl'].OutputValue" \
  --output text --region "$REGION" 2>/dev/null || echo "unknown")

echo ""
echo "==> Deployment complete!"
echo "    App Runner URL: $SERVICE_URL"
echo ""
echo "    IMPORTANT: Add Cognito callback URL if not already done:"
echo "    $SERVICE_URL/api/auth/callback/cognito"
