# Transforming a Next.js Dashboard to AWS-Native Architecture

This document details the complete transformation of the Next.js Learn Dashboard application
from a Supabase/direct-Postgres architecture to a fully AWS-native stack using AWS CDK.

---

## 1. Original Architecture (Course Default)

The Next.js Learn course uses a simple architecture:

- **Database**: Supabase (hosted Postgres) accessed via the `postgres` npm package
- **Authentication**: `next-auth` with bcrypt password hashing against the DB
- **Data fetching**: Direct SQL queries from Next.js Server Components (`app/lib/data.ts`)
- **Seeding**: A Next.js Route Handler at `app/seed/route.ts` that connects directly to Postgres
- **Query testing**: A Route Handler at `app/query/route.ts` for ad-hoc queries

The `data.ts` file contained raw SQL like:

```typescript
const sql = postgres(process.env.POSTGRES_URL!, { ssl: 'require' });

export async function fetchRevenue() {
  const data = await sql<Revenue[]>`SELECT * FROM revenue`;
  return data;
}
```

Every function opened a direct connection from the Next.js server process to Postgres.

---

## 2. Target Architecture (AWS-Native)

```
┌─────────────┐     ┌───────────────┐     ┌──────────────┐     ┌──────────────────┐
│  Next.js     │────▶│ API Gateway   │────▶│ Lambda       │────▶│ Aurora Serverless │
│  (Server     │     │ (REST API)    │     │ (Node.js 20) │     │ (PostgreSQL)      │
│  Components) │     │               │     │              │     │                   │
└─────────────┘     └───────┬───────┘     └──────┬───────┘     └──────────────────┘
                            │                     │
                    ┌───────┴───────┐     ┌──────┴───────┐
                    │ Cognito       │     │ Secrets      │
                    │ (Auth)        │     │ Manager      │
                    └───────────────┘     └──────────────┘
```

**AWS Services used:**

| Service | Purpose |
|---|---|
| Amazon Aurora Serverless v2 | PostgreSQL-compatible database in a private VPC subnet |
| AWS Lambda | Business logic handlers (Node.js 20 runtime) |
| Amazon API Gateway | REST API with rate limiting, CORS, request validation |
| Amazon Cognito | User authentication and JWT token issuance |
| AWS Secrets Manager | Database credential storage and rotation |
| Amazon VPC | Network isolation (private subnets for DB, Lambda VPC access) |
| AWS CloudWatch | API access logs, Lambda logs, X-Ray tracing |
| AWS SSM Parameter Store | Configuration storage (API endpoint, pool IDs) |

---

## 3. Monorepo Structure

```
nextjs-dashboard-aws-cdk/
├── apps/
│   ├── infra/                    # AWS CDK infrastructure
│   │   └── src/
│   │       ├── stacks/           # CloudFormation stacks
│   │       ├── constructs/       # Reusable CDK constructs
│   │       ├── helpers/          # Lambda wrappers, config
│   │       └── app.ts            # CDK app entry point
│   └── web/                      # Next.js frontend
│       └── app/
│           ├── lib/
│           │   ├── api-client.ts # API Gateway fetch wrapper
│           │   ├── data.ts       # Data fetching (calls API Gateway)
│           │   ├── definitions.ts
│           │   └── utils.ts
│           ├── dashboard/
│           └── ui/
├── packages/
│   ├── core/                     # Shared DB logic, repositories, gateway helpers
│   │   └── src/
│   │       ├── repository/
│   │       │   ├── customerRepository.ts
│   │       │   ├── invoiceRepository.ts
│   │       │   ├── revenueRepository.ts
│   │       │   ├── userRepository.ts
│   │       │   └── dashboardRepository.ts   # Aggregated queries
│   │       ├── database.ts                  # Connection pool via Secrets Manager
│   │       ├── gatewayResponse.ts           # Standardized API responses
│   │       └── appException.ts
│   ├── lambdas/                  # Lambda handler functions
│   │   ├── customers/index.ts
│   │   ├── invoices/index.ts
│   │   ├── revenue/index.ts
│   │   ├── users/index.ts
│   │   ├── dashboard/index.ts    # Aggregated dashboard queries
│   │   └── seed/index.ts
│   └── types/
```

---

## 4. CDK Stacks

Five stacks are deployed in dependency order:

### 4.1 SharedResourcesStack
- Lambda Layer with shared dependencies (`pg`, `@aws-sdk/client-secrets-manager`)

### 4.2 NetworkStack
- VPC with private and isolated subnets across 2 AZs
- Security groups for database (port 5432) and Lambda
- CloudWatch log group for API access logs

### 4.3 CognitoStack
- User Pool with email sign-in, password policy, self-signup
- User Pool Client with `USER_PASSWORD_AUTH` and `USER_SRP_AUTH` flows
- Identity Pool for federated access
- Authenticated/Unauthenticated IAM roles

### 4.4 DatabaseStack
- Aurora Serverless v2 PostgreSQL cluster in isolated subnets
- Auto-generated credentials stored in Secrets Manager
- Minimum 0.5 ACU, maximum 4 ACU scaling

### 4.5 ApiStack
- API Gateway REST API with Cognito authorizer
- Shared RequestValidator across all methods
- Usage plan with rate limiting (100 req/s, 10K/day)
- CORS configured for `http://localhost:3000`
- Six service constructs:
  - **UserService** — CRUD on `/users`
  - **CustomerService** — CRUD on `/customers`
  - **InvoiceService** — CRUD on `/invoices`
  - **RevenueService** — CRUD on `/revenue`
  - **DashboardService** — Aggregated read queries on `/dashboard/*`
  - **SeedService** — Database seeding Lambda (invoked directly, not via API Gateway)

---

## 5. Key Transformation: Data Fetching Layer

### 5.1 The Problem

The course's `data.ts` uses direct SQL queries that require a `POSTGRES_URL` connection string.
Aurora Serverless lives in a private VPC — the Next.js process (running locally or on a hosting
platform) cannot connect directly without a VPN or bastion host.

Additionally, the course's approach of embedding SQL in the Next.js app couples the frontend
to the database schema and exposes connection credentials in the server environment.

### 5.2 The Solution

We replaced direct database access with an API Gateway layer:

**Before** (direct Postgres):
```typescript
import postgres from 'postgres';
const sql = postgres(process.env.POSTGRES_URL!, { ssl: 'require' });

export async function fetchRevenue() {
  const data = await sql<Revenue[]>`SELECT * FROM revenue`;
  return data;
}
```

**After** (API Gateway):
```typescript
import { apiFetch } from './api-client';

export async function fetchRevenue() {
  return await apiFetch<Revenue[]>('/revenue');
}
```

The `apiFetch` helper handles authentication and error handling:

```typescript
// apps/web/app/lib/api-client.ts
const API_ENDPOINT = process.env.API_ENDPOINT!;
const API_AUTH_TOKEN = process.env.API_AUTH_TOKEN;

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (API_AUTH_TOKEN) {
    headers['Authorization'] = API_AUTH_TOKEN;
  }
  const res = await fetch(`${API_ENDPOINT}${path}`, {
    ...init,
    headers: { ...headers, ...init?.headers },
    cache: init?.cache ?? 'no-store',
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API error ${res.status}: ${body}`);
  }
  return res.json();
}
```

This still works perfectly in React Server Components — the `fetch` runs on the server,
so no secrets are exposed to the client browser.

### 5.3 Dashboard Aggregation Endpoints

The course's `data.ts` had several complex joined/aggregated queries that don't map to
simple CRUD endpoints (e.g., latest invoices with customer names, card data with counts
and sums, filtered invoices with search and pagination). We created a dedicated
`DashboardRepository` and `DashboardService` to handle these:

| Endpoint | Purpose | SQL Complexity |
|---|---|---|
| `GET /dashboard/latest-invoices` | 5 most recent invoices with customer info | JOIN + ORDER + LIMIT |
| `GET /dashboard/card-data` | Invoice/customer counts, paid/pending totals | 3 parallel COUNT/SUM queries |
| `GET /dashboard/filtered-invoices?query=&page=` | Search across multiple fields with pagination | JOIN + ILIKE + LIMIT/OFFSET |
| `GET /dashboard/invoices-pages?query=` | Total page count for search results | JOIN + ILIKE + COUNT |
| `GET /dashboard/filtered-customers?query=` | Customers with invoice totals | LEFT JOIN + GROUP BY + SUM |

---

## 6. Files Changed

### 6.1 New Files Created

| File | Purpose |
|---|---|
| `packages/core/src/repository/dashboardRepository.ts` | Aggregated SQL queries for dashboard views |
| `packages/lambdas/dashboard/index.ts` | 5 Lambda handlers for dashboard API endpoints |
| `apps/infra/src/constructs/DashboardService.ts` | CDK construct wiring Lambdas to `/dashboard/*` routes |
| `apps/web/app/lib/api-client.ts` | Typed fetch wrapper with Cognito auth |
| `apps/web/.env.local` | API endpoint URL and auth token |

### 6.2 Modified Files

| File | Change |
|---|---|
| `packages/core/src/index.ts` | Added `DashboardRepository` export |
| `apps/infra/src/constructs/index.ts` | Added `DashboardService` export |
| `apps/infra/src/stacks/ApiStack.ts` | Imported and instantiated `DashboardService` |
| `apps/infra/src/constructs/RestApiService.ts` | Changed per-method RequestValidators to a single shared one (API Gateway limit fix) |
| `apps/web/app/lib/data.ts` | Rewrote all functions to call API Gateway instead of direct Postgres |
| `apps/web/package.json` | Removed `postgres`, `bcrypt`, `@types/bcrypt` dependencies |

### 6.3 Removed Files

| File | Reason |
|---|---|
| `apps/web/app/query/route.ts` | Replaced by API Gateway endpoints |
| `apps/web/app/seed/route.ts` | Replaced by Lambda-based `SeedService` |

---

## 7. Deployment Issue & Fix: API Gateway RequestValidator Limit

During deployment, CloudFormation failed with:

```
Maximum number of Request Validators for this API has been reached.
```

**Root cause**: The `RestApiService.addLambdaMethod()` was creating a new `RequestValidator`
for every single API method. With 20+ methods across all services, this exceeded the
API Gateway limit.

**Fix**: Replaced per-method validators with a single shared `RequestValidator` created
once in the `RestApiService` constructor and reused by all methods.

---

## 8. Authentication Setup

### 8.1 Cognito User Creation

```bash
# Create user
aws cognito-idp admin-create-user \
  --user-pool-id us-east-1_bosZc1tWU \
  --username dashboardadmin \
  --user-attributes Name=email,Value=admin@dashboard.local Name=email_verified,Value=true \
  --temporary-password 'TempPass1!' \
  --message-action SUPPRESS

# Set permanent password
aws cognito-idp admin-set-user-password \
  --user-pool-id us-east-1_bosZc1tWU \
  --username dashboardadmin \
  --password '<password>' \
  --permanent
```

### 8.2 Getting an ID Token

```bash
aws cognito-idp initiate-auth \
  --client-id 7dqj1f7s2o9m4gqdapvno6tak6 \
  --auth-flow USER_PASSWORD_AUTH \
  --auth-parameters USERNAME=dashboardadmin,PASSWORD='<password>' \
  --query 'AuthenticationResult.IdToken' \
  --output text
```

The returned `IdToken` is set as `API_AUTH_TOKEN` in `apps/web/.env.local`.
Tokens expire after 1 hour and must be refreshed.

---

## 9. Build & Deploy Commands

```bash
# 1. Build core package (must be first — Lambdas depend on compiled output)
cd packages/core && npx tsc

# 2. Build CDK infra (cdk.json uses compiled JS via bin/app.js → dist/app.js)
cd apps/infra && npx tsc

# 3. Synthesize CloudFormation templates
AWS_ACCOUNT_ID=<account-id> AWS_REGION=us-east-1 npx cdk synth

# 4. Deploy all stacks
AWS_ACCOUNT_ID=<account-id> AWS_REGION=us-east-1 npx cdk deploy --all --require-approval never

# 5. Install web dependencies (after removing postgres/bcrypt)
cd apps/web && pnpm install

# 6. Start Next.js dev server
pnpm dev
```

---

## 10. Architecture Comparison

| Aspect | Course (Supabase) | AWS-Native |
|---|---|---|
| Database | Supabase Postgres (public endpoint) | Aurora Serverless v2 (private VPC) |
| DB access | Direct SQL from Next.js process | Lambda → Aurora via Secrets Manager |
| Auth | next-auth + bcrypt in DB | Cognito User Pool + JWT authorizer |
| API layer | Optional Route Handlers | API Gateway + Lambda (mandatory) |
| Secrets | `POSTGRES_URL` env var | Secrets Manager (auto-rotatable) |
| Network | Public internet | VPC with private/isolated subnets |
| Scaling | Supabase managed | Aurora ACU auto-scaling (0.5–4) |
| Rate limiting | None | API Gateway usage plans (100 req/s) |
| Observability | Console logs | CloudWatch Logs + X-Ray tracing |
| IaC | None | AWS CDK (5 stacks, TypeScript) |
| Cost model | Supabase free/pro tier | Pay-per-use (Lambda, Aurora, API GW) |

---

## 11. How Server Components Still Work

The course emphasizes that React Server Components can query the database directly
because they run on the server. This benefit is preserved in our architecture:

1. Server Components call functions in `data.ts`
2. `data.ts` calls `apiFetch()` which uses `fetch()` — this runs on the Next.js server
3. The `API_AUTH_TOKEN` env var is only available server-side, never sent to the browser
4. API Gateway validates the Cognito token and forwards to Lambda
5. Lambda queries Aurora via the VPC and returns JSON

The end result is identical from the user's perspective — pages are server-rendered with
fresh data — but the data path goes through a secure, scalable API layer instead of a
direct database connection.
