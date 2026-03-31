# Next.js Dashboard with AWS CDK

A modern full-stack dashboard application built with Turborepo monorepo, combining Next.js 15 frontend deployed on Vercel with a serverless AWS backend provisioned via AWS CDK.

## 🚀 Quick Start

1. **Deploy AWS Backend**
   ```bash
   cd apps/infra
   export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
   export AWS_REGION=us-east-1
   npx cdk deploy --all
   ```

2. **Deploy Frontend to Vercel**
   ```bash
   vercel
   # Or connect via GitHub at vercel.com/new
   ```

3. **Configure Environment Variables**
   - See [VERCEL_DEPLOYMENT.md](./VERCEL_DEPLOYMENT.md) for detailed setup

## 📚 Documentation

- **[PROJECT_DOCUMENTATION.md](./PROJECT_DOCUMENTATION.md)** - Complete technical documentation
- **[VERCEL_DEPLOYMENT.md](./VERCEL_DEPLOYMENT.md)** - Vercel deployment guide

## 🏗️ Architecture

```
┌─────────────────┐
│  Vercel         │
│  (Next.js App)  │
└────────┬────────┘
         │
         │ HTTPS
         ▼
┌─────────────────┐      ┌──────────────┐
│  AWS API Gateway│─────▶│ AWS Lambda   │
│                 │      │ Functions    │
└─────────────────┘      └──────┬───────┘
                                │
                                ▼
                         ┌──────────────┐
                         │ Aurora DB    │
                         │ (PostgreSQL) │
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
- **Aurora Serverless v2** (PostgreSQL)
- **RDS Proxy** (Connection pooling)
- **API Gateway** (REST API + Cognito auth)
- **Lambda** (Node.js 20.x)
- **Cognito** (User authentication)
- **Secrets Manager** (Database credentials)

## 📦 Monorepo Structure

```
├── apps/
│   ├── infra/          # AWS CDK infrastructure
│   └── web/            # Next.js application
├── packages/
│   ├── types/          # Shared TypeScript types
│   ├── lambdas/        # Lambda function implementations
│   └── config-ts/      # Shared TypeScript config
├── vercel.json         # Vercel configuration
└── turbo.json          # Turborepo configuration
```

## 🔑 Key Features

- **Dual-Path Architecture**:
  - Reads: Direct Lambda invocation (bypasses API Gateway)
  - Mutations: API Gateway with rate limiting
- **Serverless Backend**: Auto-scaling, pay-per-use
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
```

## 📊 Why Vercel?

✅ Native Turborepo support (Vercel owns Turborepo)
✅ Zero-config Next.js deployments
✅ Preview deployments for every PR
✅ Global edge network
✅ Better developer experience than AWS Amplify

## 📝 License

MIT
