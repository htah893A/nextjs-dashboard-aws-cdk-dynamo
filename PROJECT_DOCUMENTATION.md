# Next.js Dashboard with AWS CDK

A full-stack dashboard application built as a Turborepo monorepo that pairs a Next.js frontend with a fully serverless AWS backend provisioned via AWS CDK.

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Technology Stack](#technology-stack)
3. [Monorepo Structure](#monorepo-structure)
4. [AWS CDK Infrastructure](#aws-cdk-infrastructure)
5. [How Next.js Connects to AWS CDK](#how-nextjs-connects-to-aws-cdk)
6. [Authentication — Migration from Course to Cognito](#authentication--migration-from-course-to-cognito)
7. [Data Flow](#data-flow)
8. [Shared Packages](#shared-packages)
9. [Development & Deployment](#development--deployment)
10. [Troubleshooting](#troubleshooting)

---

## Architecture Overview

```
                              ┌─── Server Components (reads) ───┐
                              │    AWS SDK lambda.invoke()       │
┌─────────────────────┐       │                                  ▼
│                     │       │                       ┌──────────────────────┐
│   Next.js (web)     │───────┤                       │   Lambda Functions   │
│   App Router        │       │                       │   (Node.js 20.x)    │
│                     │       │                       └──────────┬───────────┘
└─────────────────────┘       │                                  │
                              │                       ┌──────────▼───────────┐
                              │                       │    RDS Proxy        │
                              │                       └──────────┬───────────┘
                              │                                  │
                              │                       ┌──────────▼───────────┐
                              │                       │  Aurora Serverless   │
                              │                       │  PostgreSQL v2       │
                              │                       └──────────────────────┘
                              │
                              └─── Server Actions (mutations) ──┐
                                   HTTPS + Cognito ID Token     │
                                                                ▼
                                                     ┌──────────────────────┐
                                                     │   API Gateway (REST) │
                                                     │   + Cognito Auth     │
                                                     └──────────┬───────────┘
                                                                │
                                                     ┌──────────▼───────────┐
                                                     │   Lambda Functions   │
                                                     └──────────┬───────────┘
                                                                │
                                                     ┌──────────▼───────────┐
                                                     │    RDS Proxy        │
                                                     └──────────┬───────────┘
                                                                │
                                                     ┌──────────▼───────────┐
                                                     │  Aurora Serverless   │
                                                     └──────────────────────┘
```

The app uses a **dual-path architecture**:

- **Reads (Server Components)** — invoke Lambda directly via the AWS SDK (`lambda.invoke()`), bypassing API Gateway entirely. This eliminates the HTTP roundtrip, API Gateway invocation costs, and CORS overhead for server-to-server calls.
- **Mutations (Server Actions)** — go through API Gateway, which provides rate limiting, request validation, access logging, and an audit trail for write operations.

---

## Technology Stack

### Frontend (`apps/web`)
| Technology | Purpose |
|---|---|
| Next.js (App Router) | React framework with server components and server actions |
| NextAuth v5 (beta) | OAuth/OIDC integration with Cognito |
| @aws-sdk/client-lambda | Direct Lambda invocation from Server Components |
| Tailwind CSS | Utility-first styling |
| Zod | Runtime schema validation for form data |
| TypeScript | Type safety |

### Backend (`apps/infra` + `packages/lambdas`)
| Technology | Purpose |
|---|---|
| AWS CDK v2 | Infrastructure as Code — defines all AWS resources in TypeScript |
| AWS Amplify Hosting | Managed Next.js SSR hosting with CI/CD from GitHub |
| API Gateway (REST) | HTTP endpoint with Cognito authorizer, rate limiting, CORS |
| AWS Lambda (Node.js 20.x) | Business logic handlers for each domain entity |
| Aurora Serverless v2 (PostgreSQL 16.6) | Relational database with auto-scaling (0.5–4 ACU) |
| RDS Proxy | Connection pooling between Lambda and Aurora — prevents connection exhaustion |
| Amazon Cognito | User Pool + Identity Pool for authentication and OAuth |
| AWS Secrets Manager | Stores database credentials, consumed by Lambdas at runtime |
| SSM Parameter Store | Shares resource ARNs/IDs across stacks |
| CloudWatch | Logging, VPC flow logs, API Gateway access logs |

### Tooling
| Tool | Purpose |
|---|---|
| Turborepo | Monorepo orchestration — parallel builds, caching, task dependencies |
| pnpm | Fast, disk-efficient package manager with workspace support |
| ESLint + Prettier | Linting and formatting |
| esbuild | Lambda bundling (via `aws-cdk-lib/aws-lambda-nodejs`) |

---

## Monorepo Structure

```
nextjs-dashboard-aws-cdk/
├── apps/
│   ├── infra/                  # AWS CDK app — all infrastructure
│   │   ├── src/
│   │   │   ├── app.ts          # CDK entry point — instantiates all stacks
│   │   │   ├── stacks/         # One stack per concern
│   │   │   │   ├── SharedResourcesStack.ts
│   │   │   │   ├── NetworkStack.ts
│   │   │   │   ├── CognitoStack.ts
│   │   │   │   ├── DatabaseStack.ts      # Aurora + RDS Proxy
│   │   │   │   ├── ApiStack.ts
│   │   │   │   └── AmplifyHostingStack.ts # Amplify Hosting (conditional)
│   │   │   ├── constructs/     # Reusable L3 constructs
│   │   │   │   ├── RestApiService.ts     # API Gateway + Cognito authorizer
│   │   │   │   ├── UserService.ts        # CRUD Lambda routes
│   │   │   │   ├── CustomerService.ts
│   │   │   │   ├── InvoiceService.ts
│   │   │   │   ├── RevenueService.ts
│   │   │   │   ├── DashboardService.ts   # Aggregation queries
│   │   │   │   └── SeedService.ts        # Database seeding Lambda
│   │   │   ├── helpers/        # Lambda factory, config loader, path utils
│   │   │   └── utils/          # Constants (SSM prefix, etc.)
│   │   └── cdk.json
│   └── web/                    # Next.js frontend
│       ├── app/
│       │   ├── api/auth/       # NextAuth route handler
│       │   ├── dashboard/      # Protected pages (invoices, customers)
│       │   ├── lib/
│       │   │   ├── lambda-client.ts  # Direct Lambda invocation (reads)
│       │   │   ├── api-client.ts     # API Gateway HTTP calls (mutations)
│       │   │   ├── data.ts           # Data-fetching functions (Server Components)
│       │   │   ├── actions/          # Server Actions (auth, invoices)
│       │   │   └── utils.ts          # Formatting helpers
│       │   ├── login/          # Public login page
│       │   └── ui/             # Presentational components
│       ├── auth.ts             # NextAuth config (Cognito provider + token refresh)
│       └── middleware.ts       # Protects /dashboard/* routes
├── packages/
│   ├── core/                   # Shared backend library
│   │   └── src/
│   │       ├── database.ts     # pg Pool — routes via RDS Proxy (DB_HOST), creds from Secrets Manager
│   │       ├── repository/     # Repository classes per entity
│   │       ├── gatewayResponse.ts  # Standardised API Gateway responses
│   │       ├── appException.ts # Custom error hierarchy
│   │       └── logger.ts       # Structured logger
│   ├── lambdas/                # Lambda handler source code
│   │   ├── customers/
│   │   ├── dashboard/
│   │   ├── invoices/
│   │   ├── revenue/
│   │   ├── seed/
│   │   ├── users/
│   │   └── layers/common/      # Shared Lambda Layer dependencies
│   ├── types/                  # Shared TypeScript types (used by web + lambdas)
│   ├── config-eslint/          # Shared ESLint configs
│   └── config-ts/              # Shared tsconfig bases
├── turbo.json                  # Turborepo pipeline config
├── pnpm-workspace.yaml         # Workspace package locations
└── package.json                # Root scripts (dev, build, cdk:deploy, etc.)
```

---

## AWS CDK Infrastructure

The CDK app (`apps/infra/src/app.ts`) deploys **6 stacks** with explicit dependency ordering:

### Stack Dependency Graph

```
SharedResourcesStack ──┐
                       ├──► DatabaseStack ──┐
NetworkStack ──────────┤                    ├──► ApiStack ──┐
                       └────────────────────┘               │
                                                            ├──► AmplifyHostingStack
CognitoStack ──────────────────────────────────────────────┘
```

All arrows are one-directional. No stack depends on a stack that depends on it. This is enforced by passing only primitive values (strings, ARNs) between stacks rather than CDK construct objects — see [Cross-Stack Dependency Design](#cross-stack-dependency-design) for details.

### 1. SharedResourcesStack
- **Lambda Layer** — bundles common Node.js dependencies shared across all Lambdas
- **IAM Managed Policies** — reusable policies for Secrets Manager and SSM access
- Publishes ARNs to SSM Parameter Store

### 2. NetworkStack
- **VPC** with 3 subnet tiers: Public, Private (with NAT), and Isolated
- **Security Groups**: separate groups for API, Lambda, and Database
  - The database SG is retained in this stack for backward compatibility but is no longer consumed by `DatabaseStack` — `DatabaseStack` creates its own SG internally to avoid cross-stack cyclic dependencies
  - The lambda SG is passed to both `DatabaseStack` (for DB ingress rules) and `ApiStack` (for Lambda functions)
- **VPC Flow Logs** to CloudWatch
- **CloudWatch Log Group** shared by API Gateway

### 3. CognitoStack
- **User Pool** — email sign-up, password policy, email verification
- **User Pool Client** (SRP auth) — for direct API access
- **OAuth Client** (authorization code grant) — used by NextAuth on the frontend
- **Cognito Domain** — hosted UI domain for OAuth flows
- **Identity Pool** — federated identity with authenticated/unauthenticated IAM roles

### 4. DatabaseStack
- **Aurora Serverless v2** (PostgreSQL 16.6) — writer + reader instances in isolated subnets
- Auto-scaling: 0.5–4 ACU
- Encrypted storage, 7-day backup retention, deletion protection
- Credentials auto-generated and stored in **Secrets Manager**
- **Database Security Group** — created locally in this stack (not imported from `NetworkStack`) to avoid cross-stack cyclic dependencies. Allows ingress from the Lambda SG on port 5432, and from the VPC CIDR (for RDS Proxy connections)
- **RDS Proxy** — co-located with the cluster to avoid cross-stack cyclic dependencies. Pools connections across all concurrent Lambda instances. At 0.5 ACU Aurora supports ~90 connections; without the proxy, a burst of 50 Lambda invocations each opening a `pg` pool would exhaust them. Configured with TLS required, 90% max connections, and 5-minute idle timeout
  - **Proxy Security Group** — allows ingress from VPC CIDR on port 5432
  - Exports `proxyEndpoint` as a string to `ApiStack` (not as a CDK construct reference)
- Exports `secret` (ISecret) and `proxyEndpoint` (string) — both are resolved to primitive values by consuming stacks, preventing CDK from creating implicit cross-stack `Fn::GetAtt` references

### 5. ApiStack
- Receives `dbSecret` (ISecret) and `proxyEndpoint` (string) from `DatabaseStack` — no CDK construct objects (like `DatabaseCluster`) cross the stack boundary
- **REST API Gateway** with:
  - Cognito User Pool Authorizer on all protected endpoints
  - Request validation
  - CORS configured for `localhost:3000` (dev)
  - Access logging, X-Ray tracing, CloudWatch metrics
  - Usage plan with rate limiting (100 req/s, 10K/day)
- **Service Constructs** — each domain entity (Users, Customers, Invoices, Revenue, Dashboard) is a CDK construct that:
  1. Creates Lambda functions via `setupServiceRoutes` helper
  2. Passes `dbSecretArn` (string) and `proxyEndpoint` (string) as environment variables
  3. Grants each Lambda IAM access to the Secrets Manager secret via `dbSecretArn`
  4. Wires the Lambda to an API Gateway resource + method
  - **Note**: Lambda → Aurora connectivity is handled by security group rules in `DatabaseStack` (DB SG allows Lambda SG ingress), not by `cluster.connections.allowFrom()` calls in this stack. This avoids cross-stack cyclic dependencies.
- Exports **Lambda function names** via SSM and CfnOutputs for direct invocation
- Exposes **readLambdaArns** for the Amplify service role IAM grant

### 6. AmplifyHostingStack (conditional — requires `GITHUB_REPOSITORY` env var)
- **Amplify Hosting** app with `WEB_COMPUTE` platform (SSR support for Next.js)
- **IAM Service Role** with `lambda:InvokeFunction` scoped to read Lambda ARNs
- Monorepo-aware build spec using pnpm and `AMPLIFY_MONOREPO_APP_ROOT`
- **All environment variables wired via CDK** — no manual Amplify Console configuration:
  - Plain values: `API_ENDPOINT`, `AWS_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, and all `LAMBDA_*` function names are passed directly from other stacks
  - Secrets: `AUTH_SECRET` (auto-generated in Secrets Manager) and `COGNITO_CLIENT_SECRET` (from the Cognito OAuth client) are injected via CloudFormation dynamic references (`{{resolve:secretsmanager:...}}`), so they're resolved at deploy time and never stored in plaintext in the template
- Outputs the default Amplify domain and post-deploy Cognito callback URL configuration

### Lambda Architecture
Each Lambda:
- Runs on Node.js 20.x, bundled with esbuild (minified + source maps)
- Deployed inside the VPC (private subnets) with the Lambda security group
- Receives `DB_SECRET_ARN` and `DB_HOST` (RDS Proxy endpoint) as environment variables — both are plain strings, not CDK construct references
- Uses `@dashboard-app/core` to initialise a `pg` pool with `max: 1` connection (the proxy handles pooling across instances)
- Extracts the authenticated username from `event.requestContext.authorizer.claims`
- Connectivity to Aurora is established through the security group chain: Lambda SG → RDS Proxy SG → Database SG (all ingress rules are defined in `DatabaseStack`)

---

## How Next.js Connects to AWS CDK

The integration between the Next.js frontend and the CDK-provisioned backend happens at **three connection points**:

### 1. Authentication — Cognito ↔ NextAuth

The CDK `CognitoStack` creates an OAuth client with authorization code grant flow. The Next.js app consumes it via NextAuth v5:

```
CDK creates:                          Next.js consumes via .env.local:
─────────────                         ──────────────────────────────────
User Pool ID          ──────────►     COGNITO_USER_POOL_ID
OAuth Client ID       ──────────►     COGNITO_CLIENT_ID
OAuth Client Secret   ──────────►     COGNITO_CLIENT_SECRET
Cognito Domain        ──────────►     (derived issuer URL)
```

`auth.ts` configures the Cognito provider, extracts the `id_token` from the OAuth response, and stores it in the NextAuth JWT. The `middleware.ts` protects all `/dashboard/*` routes by requiring a valid session.

### 2. Data Access — Dual-Path Architecture

The CDK `ApiStack` outputs both the API Gateway URL and Lambda function names:

```
CDK creates:                          Next.js consumes via .env.local:
─────────────                         ──────────────────────────────────
API Gateway URL       ──────────►     API_ENDPOINT (mutations only)
Lambda function names ──────────►     LAMBDA_GET_REVENUE, LAMBDA_GET_CARD_DATA, etc.
```

Two client modules handle the split:

- `lambda-client.ts` — **Direct Lambda invocation** for Server Component reads. Uses `@aws-sdk/client-lambda` InvokeCommand, constructs a synthetic APIGatewayProxyEvent so existing handlers work without modification, and passes decoded JWT claims for authentication.
- `api-client.ts` — **API Gateway HTTP calls** for Server Action mutations (POST/PUT/DELETE). Attaches the Cognito ID token as the `Authorization` header. API Gateway provides rate limiting, request validation, and access logging for writes.

The browser never calls either path directly — Next.js server components and server actions act as a **BFF (Backend for Frontend)**.

### 3. Shared Types — Cross-Package Type Safety

The `@dashboard-app/types` package defines all domain types (User, Customer, Invoice, Revenue, etc.) and is consumed by both:
- `apps/web` — for typing API responses and form data
- `packages/lambdas` — for typing request/response payloads

This ensures the frontend and backend always agree on data shapes without runtime overhead.

### Connection Summary

```
┌──────────────┐    .env.local     ┌──────────────┐    CDK Outputs/SSM    ┌──────────────┐
│              │  ◄──────────────  │              │  ◄──────────────────  │              │
│   Next.js    │   API_ENDPOINT    │   Developer  │   Stack CfnOutputs   │   AWS CDK    │
│   (web)      │   COGNITO_*       │   (manual)   │   SSM Parameters     │   (infra)    │
│              │   LAMBDA_*        │              │                       │              │
└──────┬───────┘                   └──────────────┘                       └──────────────┘
       │
       ├── Reads:  AWS SDK lambda.invoke() ──────────────────────────────┐
       │                                                                 ▼
       │                                                     ┌──────────────────┐
       │                                                     │  Lambda (Node20) │
       │                                                     └────────┬─────────┘
       │                                                              │
       │                                                     ┌────────▼─────────┐
       │                                                     │   RDS Proxy      │
       │                                                     └────────┬─────────┘
       │                                                              │
       │                                                     ┌────────▼─────────┐
       │                                                     │  Aurora Srvless  │
       │                                                     └──────────────────┘
       │
       └── Mutations: HTTPS + ID Token ──► API Gateway ──► Lambda ──► RDS Proxy ──► Aurora
```

After `cdk deploy`, the developer copies the CDK stack outputs (API endpoint, Cognito IDs, Lambda function names) into the Next.js `.env.local` file. SSM Parameter Store also persists these values for programmatic retrieval.

---

## Authentication — Migration from Course to Cognito

The original Next.js Learn Course uses a credentials-based flow: an email/password form, bcrypt hash comparison against a `users` table in the database, and NextAuth's `CredentialsProvider`. This project replaces that entirely with **Amazon Cognito via NextAuth's OAuth provider**. No bcrypt, no password stored in the database, no custom credential validation.

### What Changed from the Course

| Aspect | Course (original) | This project (Cognito) |
|---|---|---|
| Login form | Email + password fields, validated server-side | Single "Sign in with Cognito" button |
| Password storage | bcrypt hash in `users` table | Managed by Cognito (SRP protocol) |
| Auth provider | `CredentialsProvider` (NextAuth) | `CognitoProvider` (NextAuth OAuth) |
| User creation | Seed script inserts hashed passwords | Users sign up via Cognito Hosted UI |
| Token type | NextAuth session token only | Cognito ID token + refresh token in NextAuth JWT |
| Token refresh | N/A (no expiry concern) | Automatic via Cognito `/oauth2/token` endpoint |
| Session storage | Encrypted cookie (NextAuth) | Encrypted cookie (NextAuth) — unchanged |
| Route protection | NextAuth middleware | NextAuth middleware — unchanged |

### How the Login Page Works

The login page (`app/login/page.tsx`) renders a `LoginForm` client component. There are no email/password input fields — just a single button:

```
User clicks "Sign in with Cognito"
  └─► <form action={handleSignIn}> submits
        └─► handleSignIn() server action [actions/auth.ts]
              └─► signIn('cognito', { redirectTo: '/dashboard' })
                    └─► NextAuth initiates OAuth authorization code flow
                          └─► 302 redirect to Cognito Hosted UI
```

The user authenticates on Cognito's hosted page (email/password, or any configured identity provider). Cognito handles password policy enforcement, account lockout, MFA, and email verification — none of this is in the Next.js app.

### Session Lifecycle (End to End)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           SIGN IN                                          │
│                                                                             │
│  1. User clicks "Sign in with Cognito" on /login                           │
│  2. Server action calls signIn('cognito') → NextAuth redirects to Cognito  │
│  3. User authenticates on Cognito Hosted UI                                 │
│  4. Cognito redirects to /api/auth/callback/cognito with auth code         │
│  5. NextAuth route handler (route.ts) exchanges code for tokens:           │
│     - id_token (JWT, 1hr expiry, contains user claims)                     │
│     - access_token (1hr expiry)                                             │
│     - refresh_token (30 day expiry)                                         │
│  6. JWT callback stores id_token, refresh_token, expiresAt in NextAuth JWT │
│  7. NextAuth encrypts JWT → sets __Secure-authjs.session-token cookie      │
│  8. User redirected to /dashboard                                           │
├─────────────────────────────────────────────────────────────────────────────┤
│                        AUTHENTICATED REQUESTS                               │
│                                                                             │
│  On every server-side request (Server Component, Server Action, middleware):│
│  1. NextAuth reads encrypted cookie → decrypts JWT                         │
│  2. JWT callback runs:                                                      │
│     a. If expiresAt > now + 60s → return token as-is (fast path)           │
│     b. If expired → call Cognito /oauth2/token with refresh_token          │
│        - Success: update idToken + expiresAt in JWT, clear error           │
│        - Failure: set error = 'RefreshTokenError'                          │
│  3. Session callback copies idToken + error to session object              │
│  4. api-client.ts / lambda-client.ts reads session:                        │
│     - Has idToken + no error → proceed with API/Lambda call                │
│     - Has error → redirect('/login')                                       │
├─────────────────────────────────────────────────────────────────────────────┤
│                         ROUTE PROTECTION                                    │
│                                                                             │
│  middleware.ts exports auth as middleware, matching /dashboard/*            │
│  - If no valid session → NextAuth redirects to /login                      │
│  - This runs on every navigation, before any Server Component renders      │
├─────────────────────────────────────────────────────────────────────────────┤
│                           SIGN OUT                                          │
│                                                                             │
│  1. User clicks "Sign Out" in sidenav                                      │
│  2. Server action calls signOut({ redirectTo: '/' })                       │
│  3. NextAuth clears the session cookie                                     │
│  4. User redirected to /                                                    │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Key Files

| File | Role |
|---|---|
| `auth.ts` | NextAuth config: Cognito provider, JWT callback (token refresh), session callback |
| `app/api/auth/[...nextauth]/route.ts` | NextAuth route handler — handles `/api/auth/callback/cognito` and all NextAuth API routes |
| `middleware.ts` | Exports `auth` as Next.js middleware — protects `/dashboard/*` |
| `app/lib/actions/auth.ts` | Server actions: `handleSignIn` (triggers OAuth flow), `handleSignOut` (clears session) |
| `app/login/page.tsx` | Login page — renders the `LoginForm` component |
| `app/ui/login-form.tsx` | Client component — single "Sign in with Cognito" button, no input fields |
| `app/ui/dashboard/sidenav.tsx` | Contains the sign-out button (form action → `handleSignOut`) |

### Token Refresh Detail

Cognito ID tokens expire after 1 hour. The app refreshes them transparently in the NextAuth JWT callback:

1. On every `auth()` call, the JWT callback checks `expiresAt` with a 60-second buffer
2. If expired, it POSTs to `https://cognito-idp.<region>.amazonaws.com/<pool-id>/oauth2/token` with:
   - `grant_type=refresh_token`
   - `client_id` + `client_secret` (from env vars)
   - `refresh_token` (from the JWT)
3. Cognito returns a fresh `id_token` + `expires_in` (Cognito does not rotate refresh tokens by default)
4. The new token and expiry are written back into the JWT — the encrypted cookie is updated
5. If the refresh fails (token revoked, user disabled), the error flag triggers a redirect to `/login`

Refresh tokens are valid for 30 days by default (configurable in Cognito). Users stay signed in across browser sessions without re-entering credentials.

### Why Not Amplify UI / initiateAuth / Custom Credential Form?

Three alternatives were considered and rejected:

- **Amplify UI Authenticator component** — Provides a drop-in React login form, but couples the frontend to the Amplify client library and doesn't integrate cleanly with NextAuth's session management. Would require managing two session systems.
- **Cognito `initiateAuth` API (SRP/USER_PASSWORD_AUTH)** — Would allow a custom email/password form, but requires implementing SRP challenge-response or sending passwords over the wire, plus manual token management. The OAuth flow delegates all of this to Cognito.
- **NextAuth `CredentialsProvider` with Cognito** — Would preserve the course's form UI, but NextAuth explicitly discourages `CredentialsProvider` for production because it doesn't support refresh tokens or session rotation.

The OAuth authorization code flow via NextAuth's built-in Cognito provider is the recommended approach: Cognito handles the credential UI, password policy, MFA, and token issuance; NextAuth handles session cookies, JWT encryption, and the refresh cycle.

---

## Data Flow

### Reads — Direct Lambda Invocation (Server Components)

```
Browser GET /dashboard
  └─► Next.js Server Component (page.tsx)
        └─► fetchFilteredInvoices() [data.ts]
              └─► lambdaInvoke(LAMBDA_GET_FILTERED_INVOICES, { query, page }) [lambda-client.ts]
                    └─► auth() — gets session + ID token
                    └─► Decodes JWT claims (no verification — trusted server-side)
                    └─► Builds synthetic APIGatewayProxyEvent with claims
                    └─► AWS SDK InvokeCommand → Lambda handler (dashboard/index.ts)
                          └─► initializePool({ secretArn }) — gets DB creds from Secrets Manager
                          └─► Connects via RDS Proxy (DB_HOST) → Aurora
                          └─► DashboardRepository.getFilteredInvoices() — SQL query via pg
                          └─► Returns JSON response
                    └─► Parses Lambda response payload
              └─► Returns typed data to Server Component
        └─► Renders HTML with data
  └─► Browser receives fully rendered page
```

This path skips API Gateway entirely — no HTTP roundtrip, no API Gateway invocation cost, no CORS handling.

### Mutations — API Gateway (Server Actions)

```
User submits invoice form
  └─► Next.js Server Action (actions/invoices.ts)
        └─► apiFetch('/invoices', { method: 'POST', body }) [api-client.ts]
              └─► auth() — gets session + ID token
              └─► fetch(API_ENDPOINT + path, { Authorization: idToken })
                    └─► API Gateway validates token, rate limits, logs access
                          └─► Lambda handler (invoices/index.ts)
                                └─► InvoiceRepository.create() — SQL INSERT via pg
                                └─► Returns 201 JSON response
        └─► revalidatePath('/dashboard/invoices')
        └─► redirect('/dashboard/invoices')
```

Mutations go through API Gateway to benefit from rate limiting, request validation, and access logging.

---

## Shared Packages

| Package | Consumed By | Purpose |
|---|---|---|
| `@dashboard-app/types` | web, lambdas | Domain types shared across frontend and backend |
| `@dashboard-app/core` | lambdas | Database pool, repositories, gateway response helpers, logger, exceptions |
| `@dashboard-app/config-ts` | all packages | Shared TypeScript configs (base, nextjs, react) |
| `@dashboard-app/config-eslint` | all packages | Shared ESLint configs |

---

## Development & Deployment

### Prerequisites
- Node.js ≥ 22
- pnpm ≥ 9
- AWS CLI configured with appropriate credentials
- AWS CDK CLI (`npm i -g aws-cdk`)

### Local Development
```bash
pnpm install              # Install all workspace dependencies
pnpm web:dev              # Start Next.js dev server on localhost:3000
```

For local development, the Next.js app requires a `.env.local` in `apps/web/` with:
```
# Secrets (in production these are auto-managed by CDK via Secrets Manager)
AUTH_SECRET=<random-secret-for-local-dev>
COGNITO_CLIENT_SECRET=<from Cognito Console → App client → Show client secret>

# Cognito
COGNITO_USER_POOL_ID=<from CDK output>
COGNITO_CLIENT_ID=<OAuth client ID from CDK output>

# API
API_ENDPOINT=<API Gateway URL from CDK output>
AWS_REGION=<your-region>

# Lambda function names for direct invocation (from CDK outputs)
LAMBDA_GET_REVENUE=<from CDK output>
LAMBDA_GET_LATEST_INVOICES=<from CDK output>
LAMBDA_GET_CARD_DATA=<from CDK output>
LAMBDA_GET_FILTERED_INVOICES=<from CDK output>
LAMBDA_GET_INVOICES_PAGES=<from CDK output>
LAMBDA_GET_INVOICE_BY_ID=<from CDK output>
LAMBDA_GET_CUSTOMERS=<from CDK output>
LAMBDA_GET_FILTERED_CUSTOMERS=<from CDK output>
```

When deployed via **Amplify Hosting**, all of these are wired automatically by CDK — `AUTH_SECRET` and `COGNITO_CLIENT_SECRET` are injected from Secrets Manager via CloudFormation dynamic references, and all `LAMBDA_*` names are passed directly from the ApiStack. No manual Amplify Console configuration is needed.

The Next.js server process needs AWS credentials with `lambda:InvokeFunction` permission on the read Lambdas. Amplify's CDK-provisioned service role handles this automatically. Locally, the AWS CLI profile is sufficient.

### Deploy Infrastructure
```bash
pnpm cdk:synth            # Synthesize CloudFormation templates
pnpm cdk:diff             # Preview changes
pnpm cdk:deploy           # Deploy all stacks (respects dependency order)
```

### Deploy with Amplify Hosting
```bash
# 1. Store your GitHub personal access token in Secrets Manager
aws secretsmanager create-secret --name github-token --secret-string "<your-github-pat>"

# 2. Deploy with the Amplify stack enabled
GITHUB_REPOSITORY=https://github.com/<owner>/<repo> pnpm cdk:deploy

# 3. After first deploy, update Cognito OAuth client:
#    - Callback URL: https://<branch>.<app-id>.amplifyapp.com/api/auth/callback/cognito
#    - Logout URL: https://<branch>.<app-id>.amplifyapp.com
```

All environment variables — including secrets (`AUTH_SECRET`, `COGNITO_CLIENT_SECRET`) and Lambda function names — are wired automatically by CDK. No manual Amplify Console configuration is needed. Secrets are injected via CloudFormation dynamic references from Secrets Manager, so they never appear in plaintext in the CloudFormation template.

### Quality Checks
```bash
pnpm quality:check        # Lint + format check + type check (all packages)
pnpm test                 # Run tests across all packages
```

---

## Cross-Stack Dependency Design

This project enforces a strict rule to prevent CDK cyclic dependency errors: **only primitive values (strings, ARNs) cross stack boundaries — never CDK construct objects like `DatabaseCluster` or `SecurityGroup`.**

See [CYCLIC_DEPENDENCY_POSTMORTEM.md](./CYCLIC_DEPENDENCY_POSTMORTEM.md) for the full history of how this design was reached.

### The Rule

| ✅ Safe to pass cross-stack | ❌ Causes cycles |
|---|---|
| `databaseStack.secret` (ISecret → resolves to ARN string) | `databaseStack.cluster` (DatabaseCluster construct) |
| `databaseStack.proxyEndpoint` (string) | `databaseStack.proxy` (DatabaseProxy construct) |
| `networkStack.securityGroups.lambda` (for `addIngressRule` only) | Any `.connections.allowFrom()` on cross-stack resources |

### Why CDK Constructs Cause Cycles

CDK's convenience methods like `cluster.connections.allowFrom(fn, port)` silently generate CloudFormation cross-stack references (`Fn::ImportValue` / `Fn::GetAtt`). When both stacks already depend on each other through other paths, these implicit references close the loop:

```
// This one-liner creates a REVERSE dependency from DatabaseStack → ApiStack:
props.cluster.connections.allowFrom(lambdaFunction, ec2.Port.tcp(5432));
// CDK modifies the cluster's SG (in DatabaseStack) to reference the Lambda (in ApiStack)
```

### How This Project Avoids Cycles

1. **Co-locate related resources**: The database SG, RDS Proxy, proxy SG, and Aurora cluster all live in `DatabaseStack`. No cross-stack SG references between them.
2. **Pass strings, not constructs**: `ApiStack` receives `dbSecret.secretArn` and `proxyEndpoint` as strings, not the `cluster` or `proxy` objects.
3. **Use `addIngressRule()` instead of `connections.allowFrom()`**: Explicit port numbers avoid CDK resolving the "default port" of a cross-stack resource.
4. **Use VPC CIDR for cross-stack SG ingress**: Where a SG in one stack needs to allow traffic from a SG in another stack, use `ec2.Peer.ipv4(vpc.vpcCidrBlock)` instead of referencing the remote SG directly.

### Stack Interface Summary

```
NetworkStack exports:
  → vpc (IVpc)                          consumed by DatabaseStack, ApiStack
  → securityGroups.lambda (SecurityGroup) consumed by DatabaseStack (ingress rules), ApiStack (Lambda SGs)
  → logGroup (LogGroup)                  consumed by ApiStack

DatabaseStack exports:
  → secret (ISecret)                     consumed by ApiStack (resolved to ARN string)
  → proxyEndpoint (string)               consumed by ApiStack

CognitoStack exports:
  → userPool (UserPool)                  consumed by ApiStack, AmplifyHostingStack
  → oauthClient (UserPoolClient)         consumed by AmplifyHostingStack

SharedResourcesStack exports:
  → commonLayer (ILayerVersion)          consumed by ApiStack

ApiStack exports:
  → restApiService.restApi.url (string)  consumed by AmplifyHostingStack
  → readLambdaArns (string[])            consumed by AmplifyHostingStack
  → lambdaFunctionNames (Record)         consumed by AmplifyHostingStack
```

---

## Troubleshooting

### CDK `«DependencyCycle»` Error

**Symptom**: `cdk synth` fails with `«DependencyCycle» 'StackA' depends on 'StackB' ... Adding this dependency would create a cyclic reference.`

**Root Cause**: A CDK construct object (like `DatabaseCluster`, `SecurityGroup`, or `DatabaseProxy`) was passed from one stack to another, and a method call on that object (like `.connections.allowFrom()`, `.grantRead()`, or property access that resolves to `Fn::GetAtt`) created an implicit reverse cross-stack reference.

**Fix**: Follow the [Cross-Stack Dependency Design](#cross-stack-dependency-design) rules:
1. Never pass CDK construct objects across stack boundaries if both stacks already have a dependency relationship
2. Pass resolved primitive values (ARN strings, endpoint strings) instead
3. Use `addIngressRule()` with explicit ports instead of `connections.allowFrom()`
4. Co-locate resources that need to reference each other (e.g., RDS Proxy + Aurora cluster + their SGs all in `DatabaseStack`)

### CloudFormation "Cannot delete export" During Deploy

**Symptom**: `cdk deploy` fails with `Cannot delete export StackName:ExportsOutput... as it is in use by OtherStack.`

**Root Cause**: You changed the code so that Stack B no longer imports a value from Stack A, but CDK tries to deploy Stack A first (removing the export) before Stack B has been updated to stop importing it.

**Fix**: Deploy in phases:
1. First deploy Stack A with the old export **retained** (add a temporary `CfnOutput` with the same export name)
2. Deploy Stack B with `--exclusively` flag (skips dependency stacks) so it stops importing the old export
3. Deploy Stack A again to remove the temporary export

See [CYCLIC_DEPENDENCY_POSTMORTEM.md](./CYCLIC_DEPENDENCY_POSTMORTEM.md) for a detailed walkthrough of this exact scenario.
