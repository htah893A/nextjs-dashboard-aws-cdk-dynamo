# Project Documentation

Complete technical documentation for the Next.js Dashboard application — how the AWS CDK backend and infrastructure integrates with the Next.js frontend on App Runner.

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

The application is a full-stack dashboard built as a **Turborepo monorepo**. The Next.js frontend runs on **AWS App Runner** with built-in TLS and auto-scaling. It communicates with the backend via two paths:

- **Reads** — Next.js Server Components invoke Lambda functions **directly** via the AWS SDK (bypasses API Gateway for lower latency)
- **Mutations** — Server Actions call **API Gateway** endpoints (rate-limited, Cognito-authorized)

Both paths hit the same Lambda functions, which use the **AWS SDK v3 DynamoDB Document Client** to read/write a single DynamoDB table.

```
Browser
  │
  ▼
App Runner (Next.js 15 — App Router)
  │
  ├── Server Components (reads)
  │     │
  │     ▼ AWS SDK — lambda:InvokeFunction
  │   Lambda Functions ──▶ DynamoDB
  │
  └── Server Actions (mutations)
        │
        ▼ HTTPS + Cognito ID Token
      API Gateway ──▶ Lambda Functions ──▶ DynamoDB
```

---

## Monorepo Structure

```
├── apps/
│   ├── infra/                    # AWS CDK infrastructure
│   │   ├── bin/app.js            # Compiled CDK entry point
│   │   ├── src/
│   │   │   ├── app.ts            # Stack definitions and wiring
│   │   │   ├── stacks/           # CDK stacks (Network, DB, API, Cognito, AppRunner)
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
│   ├── types/                    # Shared TypeScript types + DynamoDB key helpers
│   ├── core/                     # DynamoDB Document Client + repositories
│   ├── lambdas/                  # Lambda function implementations
│   │   ├── customers/            # CRUD handlers
│   │   ├── invoices/             # CRUD handlers
│   │   ├── revenue/              # Revenue handlers
│   │   ├── dashboard/            # Aggregation queries
│   │   ├── users/                # User handlers
│   │   ├── seed/                 # Database seeding
│   │   └── layers/common/        # Shared Lambda layer
│   └── config-ts/                # Shared TypeScript configs
├── scripts/
│   └── deploy-apprunner.sh       # One-command App Runner deployment
├── .dockerignore
├── turbo.json
└── pnpm-workspace.yaml
```

---

## Data Flow Architecture

### Reads — Direct Lambda Invocation

Server Components in Next.js call Lambda functions directly using the AWS SDK. This bypasses API Gateway entirely for read operations, reducing latency and cost.

**Flow:** `Server Component` → `data.ts` → `lambda-client.ts` → `AWS SDK InvokeCommand` → `Lambda` → `DynamoDB`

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

**Flow:** `Server Action` → `api-client.ts` → `HTTPS + ID Token` → `API Gateway` → `Cognito Authorizer` → `Lambda` → `DynamoDB`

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
- **Common Layer:** Shared utilities
- **Database:** DynamoDB via AWS SDK v3 Document Client (no VPC required)
- **Environment:** `TABLE_NAME` pointing to the DynamoDB table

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
3. Grants `table.grantReadWriteData(fn)` for DynamoDB access
4. Attaches Cognito authorizer to API Gateway methods

### Database

- **DynamoDB** single-table design with composite keys (`PK`/`SK`)
- **On-demand** billing (PAY_PER_REQUEST)
- **3 GSIs** for status queries, latest invoices, and email lookups
- **Point-in-time recovery** enabled
- **TransactWrite** for multi-item consistency (invoices, stats counters)

See [PROJECT_DOCUMENTATION_DYNAMO.md](./PROJECT_DOCUMENTATION_DYNAMO.md) for full table design, key patterns, and access patterns.

---

## Authentication Flow

```
Browser                    App Runner (Next.js)       Cognito              Lambda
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
- **trustHost: true** — Required so NextAuth trusts forwarded headers

---

## Infrastructure Stacks

### 1. SharedResourcesStack
- Lambda common layer (shared utilities)
- SSM parameter prefix (`/DashboardApp`)

### 2. NetworkStack
- VPC with 2 AZs: public and private (with NAT) subnets
- Security groups: API
- NAT Gateway for private subnet internet access
- VPC Flow Logs to CloudWatch

### 3. CognitoStack
- User Pool with email sign-in, password policy, MFA-ready
- OAuth Client (authorization code grant, openid/email/profile scopes)
- Web Client (SRP auth for direct API access)
- Identity Pool with authenticated/unauthenticated roles
- Cognito Domain (`dashboard-app-{account_id}`)

### 4. DatabaseStack
- DynamoDB table (`dashboard`) with on-demand billing
- 3 Global Secondary Indexes (GSI1–GSI3)
- Point-in-time recovery enabled
- SSM parameter for table name

### 5. ApiStack
- REST API Gateway with Cognito authorizer
- Lambda functions for all CRUD operations
- Usage plan: 100 req/s, 200 burst, 10K/day quota
- CloudWatch logging with access logs
- SSM parameters for all Lambda function names (consumed by App Runner)

### 6. AppRunnerStack
- ECR repository with lifecycle rules (keep 5 images)
- App Runner service with auto-deploy from ECR
- Auto-scaling (1-6 instances, 100 max concurrency)
- Built-in TLS (no ACM certificate needed)
- Secrets Manager integration (AUTH_SECRET, COGNITO_CLIENT_SECRET)
- IAM instance role with `lambda:InvokeFunction` for read Lambdas
- Health check on `/login`

---

## Environment Variables

### App Runner Container (set by CDK)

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
| `TABLE_NAME` | DynamoDB table name |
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
- DynamoDB key helpers (`keys`, `gsiKeys`, `ENTITY`, `normalizeEmail`)

### @dashboard-app/core

DynamoDB Document Client and repository implementations:

- `getDocumentClient()` — Singleton DynamoDB Document Client
- `CustomerRepository`, `InvoiceRepository`, `RevenueRepository`, `UserRepository`, `DashboardRepository`
- Exception classes and gateway response helpers

### @dashboard-app/config-ts

Shared TypeScript configuration files (`base.json`, `nextjs.json`, `react.json`) extended by all packages.

### packages/lambdas

Lambda function implementations organized by domain. Each handler:
1. Reads `TABLE_NAME` from environment
2. Uses the DynamoDB Document Client from `@dashboard-app/core`
3. Executes DynamoDB operations (Get, Query, Scan, TransactWrite)
4. Returns `APIGatewayProxyResult` format (statusCode + JSON body)

The same handler format works for both API Gateway requests and direct Lambda invocations from the Next.js frontend.
