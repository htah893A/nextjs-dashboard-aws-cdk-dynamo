# Project Documentation

Complete technical documentation for the Next.js Dashboard application — how the AWS CDK backend and infrastructure integrates with the Next.js frontend on ECS/Fargate.

## Table of Contents

- [System Overview](#system-overview)
- [Monorepo Structure](#monorepo-structure)
- [Data Flow Architecture](#data-flow-architecture)
- [Frontend (Next.js)](#frontend-nextjs)
- [Backend (AWS CDK)](#backend-aws-cdk)
- [Authentication Flow](#authentication-flow)
- [Infrastructure Stacks](#infrastructure-stacks)
- [Environment Variables](#environment-variables)
- [Shared Packages](#shared-packages)

---

## System Overview

The application is a full-stack dashboard built as a **Turborepo monorepo**. The Next.js frontend runs on **ECS Fargate** behind an ALB with HTTPS. It communicates with the backend via two paths:

- **Reads** — Next.js Server Components invoke Lambda functions **directly** via the AWS SDK (bypasses API Gateway for lower latency)
- **Mutations** — Server Actions call **API Gateway** endpoints (rate-limited, Cognito-authorized)

Both paths hit the same Lambda functions, which connect to **Aurora Serverless v2 PostgreSQL** through **RDS Proxy**.

```
Browser
  │
  ▼
ECS Fargate (Next.js 15 — App Router)
  │
  ├── Server Components (reads)
  │     │
  │     ▼ AWS SDK — lambda:InvokeFunction
  │   Lambda Functions ──▶ RDS Proxy ──▶ Aurora PostgreSQL
  │
  └── Server Actions (mutations)
        │
        ▼ HTTPS + Cognito ID Token
      API Gateway ──▶ Lambda Functions ──▶ RDS Proxy ──▶ Aurora PostgreSQL
```

---

## Monorepo Structure

```
├── apps/
│   ├── infra/                    # AWS CDK infrastructure
│   │   ├── bin/app.js            # Compiled CDK entry point
│   │   ├── src/
│   │   │   ├── app.ts            # Stack definitions and wiring
│   │   │   ├── stacks/           # CDK stacks (Network, DB, API, Cognito, ECS)
│   │   │   ├── constructs/       # Reusable CDK constructs (services)
│   │   │   ├── helpers/          # Lambda wrapper, config, paths
│   │   │   └── utils/            # Constants (SSM prefix)
│   │   └── cdk.json
│   └── web/                      # Next.js 15 application
│       ├── app/
│       │   ├── api/auth/          # NextAuth route handler
│       │   ├── dashboard/         # Dashboard pages (invoices, customers)
│       │   ├── lib/
│       │   │   ├── data.ts        # Server Component data fetchers (Lambda invoke)
│       │   │   ├── lambda-client.ts  # Direct Lambda invocation client
│       │   │   ├── api-client.ts     # API Gateway client (mutations)
│       │   │   └── actions/          # Server Actions (create/update/delete)
│       │   ├── login/             # Login page
│       │   └── ui/               # React components
│       ├── auth.ts               # NextAuth v5 config (Cognito provider)
│       ├── middleware.ts          # Auth middleware for /dashboard/*
│       ├── Dockerfile            # Multi-stage production build
│       └── next.config.ts        # standalone output mode
├── packages/
│   ├── types/                    # Shared TypeScript types (Invoice, Customer, Revenue)
│   ├── lambdas/                  # Lambda function implementations
│   │   ├── customers/            # CRUD handlers
│   │   ├── invoices/             # CRUD handlers
│   │   ├── revenue/              # Revenue handlers
│   │   ├── dashboard/            # Aggregation queries
│   │   ├── users/                # User handlers
│   │   ├── seed/                 # Database seeding
│   │   └── layers/common/        # Shared Lambda layer (pg, utilities)
│   └── config-ts/                # Shared TypeScript configs
├── scripts/
│   └── deploy-ecs.sh             # One-command ECS deployment
├── .dockerignore
├── turbo.json
└── pnpm-workspace.yaml
```

---

## Data Flow Architecture

### Reads — Direct Lambda Invocation

Server Components in Next.js call Lambda functions directly using the AWS SDK. This bypasses API Gateway entirely for read operations, reducing latency and cost.

**Flow:** `Server Component` → `data.ts` → `lambda-client.ts` → `AWS SDK InvokeCommand` → `Lambda` → `RDS Proxy` → `Aurora`

```typescript
// apps/web/app/lib/data.ts
export async function fetchRevenue() {
  return await lambdaInvoke<Revenue[]>(process.env.LAMBDA_GET_REVENUE!);
}
```

```typescript
// apps/web/app/lib/lambda-client.ts
export async function lambdaInvoke<T>(functionName: string, options?) {
  const session = await auth();
  // Builds a synthetic APIGatewayProxyEvent so Lambda handlers work unchanged
  const event = {
    httpMethod: 'GET',
    queryStringParameters: options?.queryStringParameters ?? null,
    requestContext: {
      authorizer: { claims: decodeIdTokenClaims(session.idToken) },
    },
  };
  const command = new InvokeCommand({
    FunctionName: functionName,
    Payload: Buffer.from(JSON.stringify(event)),
  });
  const response = await client.send(command);
  return JSON.parse(JSON.parse(Buffer.from(response.Payload).toString()).body);
}
```

**Key insight:** The Lambda client constructs a fake `APIGatewayProxyEvent` so the same Lambda handler code works for both direct invocation and API Gateway requests.

### Mutations — API Gateway

Server Actions (form submissions) go through API Gateway, which provides rate limiting, request validation, and Cognito authorization.

**Flow:** `Server Action` → `api-client.ts` → `HTTPS + ID Token` → `API Gateway` → `Cognito Authorizer` → `Lambda` → `RDS Proxy` → `Aurora`

```typescript
// apps/web/app/lib/actions/invoices.ts
export async function createInvoice(formData: FormData) {
  await apiFetch('/invoices', {
    method: 'POST',
    body: JSON.stringify({ customer_id, amount, status, date }),
  });
  revalidatePath('/dashboard/invoices');
  redirect('/dashboard/invoices');
}
```

```typescript
// apps/web/app/lib/api-client.ts
export async function apiFetch<T>(path: string, init?: RequestInit) {
  const session = await auth();
  const res = await fetch(`${API_ENDPOINT}${path}`, {
    ...init,
    headers: { Authorization: session.idToken },
  });
  return res.json();
}
```

### Why Two Paths?

| | Direct Lambda (Reads) | API Gateway (Mutations) |
|---|---|---|
| **Latency** | ~50ms (no API GW overhead) | ~100-200ms |
| **Cost** | Lambda invoke only | API GW + Lambda |
| **Rate limiting** | None (server-to-server) | 100 req/s, 10K/day |
| **Auth** | ID token decoded in Lambda | Cognito authorizer |
| **Use case** | Dashboard data, lists, search | Create, update, delete |

---

## Frontend (Next.js)

### Key Files

| File | Purpose |
|------|---------|
| `auth.ts` | NextAuth v5 configuration — Cognito OAuth provider, JWT callbacks, token refresh |
| `middleware.ts` | Protects `/dashboard/*` routes — redirects unauthenticated users to `/login` |
| `app/lib/lambda-client.ts` | Direct Lambda invocation via AWS SDK for read operations |
| `app/lib/api-client.ts` | API Gateway client for mutations (sends Cognito ID token) |
| `app/lib/data.ts` | All data fetching functions used by Server Components |
| `app/lib/actions/invoices.ts` | Server Actions for invoice CRUD (calls API Gateway) |

### Next.js App Router Pages

| Route | Type | Data Source |
|-------|------|-------------|
| `/` | Static | None (landing page) |
| `/login` | Dynamic | NextAuth sign-in |
| `/dashboard` | Dynamic | `fetchRevenue`, `fetchLatestInvoices`, `fetchCardData` (Lambda) |
| `/dashboard/invoices` | Dynamic | `fetchFilteredInvoices`, `fetchInvoicesPages` (Lambda) |
| `/dashboard/invoices/create` | Dynamic | `fetchCustomers` (Lambda), `createInvoice` (API Gateway) |
| `/dashboard/invoices/[id]/edit` | Dynamic | `fetchInvoiceById`, `fetchCustomers` (Lambda), `updateInvoice` (API Gateway) |
| `/dashboard/customers` | Dynamic | `fetchFilteredCustomers` (Lambda) |

### Docker Build

The Next.js app is containerized using a multi-stage Dockerfile:

1. **base** — Node 22 Alpine + pnpm
2. **deps** — Install dependencies from lockfile
3. **builder** — Build `@dashboard-app/types`, then `@dashboard-app/web` (standalone output)
4. **runner** — Minimal image with only standalone output, static files, and public assets

The `output: 'standalone'` config in `next.config.ts` produces a self-contained `server.js` that includes only the dependencies needed at runtime (~50MB vs ~500MB full node_modules).

---

## Backend (AWS CDK)

### Lambda Functions

All Lambda functions are in `packages/lambdas/` and bundled with esbuild via `aws-cdk-lib/aws-lambda-nodejs`. They share:

- **Runtime:** Node.js 20.x
- **Common Layer:** `pg` (PostgreSQL client) and shared utilities
- **VPC:** Deployed in private subnets with access to RDS Proxy
- **Secrets:** Database credentials from Secrets Manager

| Service | Lambda Functions | API Gateway Routes |
|---------|-----------------|-------------------|
| **CustomerService** | GetCustomers, GetCustomerById, CreateCustomer, UpdateCustomer, DeleteCustomer | `GET/POST /customers`, `GET/PUT/DELETE /customers/{id}` |
| **InvoiceService** | GetInvoices, CreateInvoice, GetInvoiceById, UpdateInvoice, DeleteInvoice | `GET/POST /invoices`, `GET/PUT/DELETE /invoices/{id}` |
| **RevenueService** | GetRevenue, GetRevenueByMonth, UpsertRevenue, DeleteRevenue | `GET/POST/DELETE /revenue`, `GET /revenue/{month}` |
| **DashboardService** | GetLatestInvoices, GetCardData, GetFilteredInvoices, GetInvoicesPages, GetFilteredCustomers | `GET /dashboard/*` |
| **UserService** | GetUsers | `GET /users` |
| **SeedService** | Seed | Manual invocation only |

### CDK Constructs

Each service is a CDK construct in `apps/infra/src/constructs/` that:
1. Creates API Gateway resources (routes)
2. Creates Lambda functions with the `setupServiceRoutes` helper
3. Grants Secrets Manager access for database credentials
4. Attaches Cognito authorizer to API Gateway methods

### Database

- **Aurora Serverless v2** (PostgreSQL 16.6) — scales 0.5→4 ACU
- **RDS Proxy** — connection pooling, TLS required, 90% max connections
- **Writer + Reader** instances with Performance Insights
- **Isolated subnets** — no internet access
- Credentials auto-generated and stored in **Secrets Manager**

---

## Authentication Flow

```
Browser                    ECS (Next.js)              Cognito              Lambda
  │                            │                        │                    │
  ├── GET /dashboard ─────────▶│                        │                    │
  │                            ├── middleware checks ───▶│                    │
  │                            │   session cookie        │                    │
  │◀── 302 /login ────────────┤   (no session)          │                    │
  │                            │                        │                    │
  ├── Click "Log in" ────────▶│                        │                    │
  │                            ├── redirect to ─────────▶│                    │
  │◀── Cognito Hosted UI ─────┤   /oauth2/authorize     │                    │
  │                            │                        │                    │
  ├── Enter credentials ──────────────────────────────▶│                    │
  │◀── 302 /api/auth/callback/cognito?code=xxx ────────┤                    │
  │                            │                        │                    │
  ├── GET /api/auth/callback ─▶│                        │                    │
  │                            ├── exchange code ───────▶│                    │
  │                            │◀── id_token + refresh ──┤                    │
  │                            ├── set session cookie    │                    │
  │◀── 302 /dashboard ────────┤                        │                    │
  │                            │                        │                    │
  ├── GET /dashboard ─────────▶│                        │                    │
  │                            ├── lambdaInvoke(FN, {   │                    │
  │                            │     claims: id_token   │                    │
  │                            │   }) ──────────────────────────────────────▶│
  │                            │◀── data ───────────────────────────────────┤
  │◀── HTML (SSR) ────────────┤                        │                    │
```

### Key Components

- **NextAuth v5** (`auth.ts`) — Cognito OAuth provider with authorization code grant
- **JWT Callbacks** — Stores `id_token` and `refresh_token` in the session
- **Token Refresh** — Automatically refreshes expired tokens via Cognito's `/oauth2/token` endpoint
- **Middleware** (`middleware.ts`) — Protects `/dashboard/*` routes
- **trustHost: true** — Required behind ALB so NextAuth trusts forwarded headers

---

## Infrastructure Stacks

### 1. SharedResourcesStack
- Lambda common layer (pg, shared utilities)
- IAM policies for Secrets Manager and SSM access
- SSM parameter prefix (`/DashboardApp`)

### 2. NetworkStack
- VPC with 2 AZs: public, private (with NAT), and isolated subnets
- Security groups: API, Database, Lambda, ECS
- NAT Gateway for private subnet internet access
- VPC Flow Logs to CloudWatch

### 3. CognitoStack
- User Pool with email sign-in, password policy, MFA-ready
- OAuth Client (authorization code grant, openid/email/profile scopes)
- Web Client (SRP auth for direct API access)
- Identity Pool with authenticated/unauthenticated roles
- Cognito Domain (`dashboard-app-{account_id}`)

### 4. DatabaseStack
- Aurora Serverless v2 cluster (PostgreSQL 16.6)
- Writer + Reader instances in isolated subnets
- RDS Proxy in private subnets (TLS, connection pooling)
- Auto-generated credentials in Secrets Manager
- 7-day backup retention, deletion protection, encryption at rest

### 5. ApiStack
- REST API Gateway with Cognito authorizer
- Lambda functions for all CRUD operations
- Usage plan: 100 req/s, 200 burst, 10K/day quota
- CloudWatch logging with access logs
- SSM parameters for all Lambda function names (consumed by ECS)

### 6. EcsStack
- ECR repository with lifecycle rules (keep 5 images)
- ECS Cluster with Container Insights
- Fargate task definition (512 CPU, 1024 MB)
- Fargate service (2 tasks, auto-scale 2→6)
- ALB with HTTPS (ACM certificate) and HTTP→HTTPS redirect
- Route 53 alias record
- Secrets Manager integration (AUTH_SECRET, COGNITO_CLIENT_SECRET)
- IAM task role with `lambda:InvokeFunction` for read Lambdas
- Sticky sessions for NextAuth, circuit breaker with rollback

---

## Environment Variables

### ECS Container (set by CDK)

| Variable | Source | Purpose |
|----------|--------|---------|
| `NODE_ENV` | Hardcoded | `production` |
| `AWS_REGION` | CDK | `us-east-1` |
| `AUTH_URL` | CDK | `https://dashboard.testapps24.com` |
| `AUTH_SECRET` | Secrets Manager | NextAuth encryption key |
| `COGNITO_USER_POOL_ID` | CognitoStack | Cognito issuer URL construction |
| `COGNITO_CLIENT_ID` | CognitoStack | OAuth client ID |
| `COGNITO_CLIENT_SECRET` | Secrets Manager | OAuth client secret |
| `COGNITO_DOMAIN_PREFIX` | CDK | Hosted UI domain for token endpoint |
| `API_ENDPOINT` | ApiStack | API Gateway URL for mutations |
| `LAMBDA_GET_REVENUE` | ApiStack | Lambda function name |
| `LAMBDA_GET_LATEST_INVOICES` | ApiStack | Lambda function name |
| `LAMBDA_GET_CARD_DATA` | ApiStack | Lambda function name |
| `LAMBDA_GET_FILTERED_INVOICES` | ApiStack | Lambda function name |
| `LAMBDA_GET_INVOICES_PAGES` | ApiStack | Lambda function name |
| `LAMBDA_GET_INVOICE_BY_ID` | ApiStack | Lambda function name |
| `LAMBDA_GET_CUSTOMERS` | ApiStack | Lambda function name |
| `LAMBDA_GET_FILTERED_CUSTOMERS` | ApiStack | Lambda function name |

### Lambda Functions (set by CDK)

| Variable | Purpose |
|----------|---------|
| `DB_SECRET_ARN` | Secrets Manager ARN for database credentials |
| `DB_HOST` | RDS Proxy endpoint |
| `ALLOWED_ORIGINS` | CORS allowed origins |
| `NODE_ENV` | `production` |

---

## Shared Packages

### @dashboard-app/types

Shared TypeScript types used by both frontend and Lambda functions:

- `Revenue` — `{ month: string; revenue: number }`
- `Invoice`, `InvoiceForm`, `InvoicesTable`, `LatestInvoiceRaw`
- `Customer`, `CustomerField`, `CustomersTableType`
- `User`

### @dashboard-app/config-ts

Shared TypeScript configuration files (`base.json`, `nextjs.json`, `react.json`) extended by all packages.

### packages/lambdas

Lambda function implementations organized by domain. Each handler:
1. Reads database credentials from Secrets Manager (cached)
2. Connects to Aurora via RDS Proxy using `pg`
3. Executes SQL queries
4. Returns `APIGatewayProxyResult` format (statusCode + JSON body)

The same handler format works for both API Gateway requests and direct Lambda invocations from the Next.js frontend.
