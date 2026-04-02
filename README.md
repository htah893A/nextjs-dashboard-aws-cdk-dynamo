# Next.js Dashboard with AWS CDK

A modern full-stack dashboard application built with Turborepo monorepo, combining Next.js 15 frontend deployed on AWS App Runner with a serverless AWS backend provisioned via AWS CDK.

## 🚀 Quick Start

1. **Deploy AWS Backend**
   ```bash
   cd apps/infra
   export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
   export AWS_REGION=us-east-1
   npx cdk deploy --all
   ```

2. **Deploy Frontend to App Runner**
   ```bash
   pnpm deploy:apprunner
   ```

3. **Configure Environment Variables**
   - Update secrets in Secrets Manager (prompted during deploy)

## 📚 Documentation

- **[PROJECT_DOCUMENTATION.md](./PROJECT_DOCUMENTATION.md)** - Complete technical documentation
- **[PROJECT_DOCUMENTATION_DYNAMO.md](./PROJECT_DOCUMENTATION_DYNAMO.md)** - DynamoDB data layer details

## 🏗️ Architecture

```
┌──────────────────┐
│    Route 53      │
│ (Custom Domain)  │
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│   App Runner     │
│  (Next.js App)   │
│  Auto TLS/Scale  │
└────────┬─────────┘
         │
         │ Direct Invoke / HTTPS
         ▼
┌─────────────────┐      ┌──────────────┐
│  AWS API Gateway│─────▶│ AWS Lambda   │
│                 │      │ Functions    │
└─────────────────┘      └──────┬───────┘
                                │
                                ▼
                         ┌──────────────┐
                         │  DynamoDB    │
                         │ (Single Table)│
                         └──────────────┘
```

## 🛠️ Tech Stack

### Frontend
- **Next.js 15** (App Router)
- **NextAuth v5** (Cognito OAuth)
- **Tailwind CSS**
- **TypeScript**
- **Turborepo**

### Backend
- **AWS CDK** (Infrastructure as Code)
- **App Runner** (Container hosting, auto TLS & scaling)
- **ECR** (Container registry)
- **DynamoDB** (Single-table design, on-demand)
- **API Gateway** (REST API + Cognito auth)
- **Lambda** (Node.js 20.x)
- **Cognito** (User authentication)
- **Secrets Manager** (Auth secrets)
- **Route 53** (DNS)
- **ACM** (TLS certificates)

## 📦 Monorepo Structure

```
├── apps/
│   ├── infra/          # AWS CDK infrastructure
│   └── web/            # Next.js application
├── packages/
│   ├── types/          # Shared TypeScript types
│   ├── core/           # DynamoDB client & repositories
│   ├── lambdas/        # Lambda function implementations
│   └── config-ts/      # Shared TypeScript config
└── turbo.json          # Turborepo configuration
```

## 🔑 Key Features

- **Dual-Path Architecture**:
  - Reads: Direct Lambda invocation (bypasses API Gateway)
  - Mutations: API Gateway with rate limiting
- **App Runner Hosting**: Auto-scaling (1-6 instances), built-in TLS, auto-deploy from ECR
- **HTTPS Everywhere**: App Runner managed TLS + custom domain
- **Serverless Backend**: DynamoDB on-demand + Lambda, auto-scaling, pay-per-use
- **Type-Safe**: End-to-end TypeScript
- **Monorepo**: Turborepo for efficient builds
- **OAuth Authentication**: Cognito + NextAuth v5
- **Production Ready**: CDK-managed infrastructure

## 🚦 Development

```bash
# Install dependencies
pnpm install

# Run Next.js dev server
pnpm web:dev

# Build all packages
pnpm build

# Run tests
pnpm test

# Lint & format
pnpm quality:check
pnpm quality:fix

# Deploy to App Runner (build, push, auto-deploy)
pnpm deploy:apprunner
```

## 📝 License

MIT
