# Project Documentation — DynamoDB Stack

This document describes the **DynamoDB-backed** data layer for the Dashboard application: CDK resources, single-table design, Lambda integration, deployment order, operational behavior, and troubleshooting. It complements `PROJECT_DOCUMENTATION.md` (which may still describe older RDS concepts in places); **this file is the source of truth for the database layer** after the DynamoDB migration.

---

## Table of Contents

1. [Executive Summary](#executive-summary)
2. [Architecture Overview](#architecture-overview)
3. [CDK Stacks and Dependencies](#cdk-stacks-and-dependencies)
4. [DynamoDB Table Design](#dynamodb-table-design)
5. [Access Patterns and Repository Mapping](#access-patterns-and-repository-mapping)
6. [Application Code Layout](#application-code-layout)
7. [Lambda Configuration](#lambda-configuration)
8. [SSM Parameters and Outputs](#ssm-parameters-and-outputs)
9. [Deployment Guide](#deployment-guide)
10. [Database Seeding](#database-seeding)
11. [Operational Notes](#operational-notes)
12. [Troubleshooting](#troubleshooting)
13. [Monitoring and Cost](#monitoring-and-cost)
14. [Security Summary](#security-summary)

---

## Executive Summary

- **Database**: Single **DynamoDB** table (`dashboard` by default) using a **single-table design** with composite keys `PK` / `SK` and three **GSIs** (GSI1–GSI3).
- **Compute**: **AWS Lambda** (Node.js 20) uses the **AWS SDK v3** DynamoDB Document Client. Lambdas run **outside the VPC**; no RDS Proxy, Secrets Manager DB credentials, or `pg` driver.
- **Consistency**: Multi-item writes (invoice create/delete/update, customer create/delete) use **`TransactWrite`** where appropriate; dashboard **stats** (`STATS` / `GLOBAL`) are maintained with **atomic ADD** operations.
- **Frontend**: Unchanged dual-path model — Server Components invoke read Lambdas directly; mutations go through **API Gateway** with Cognito. See `PROJECT_DOCUMENTATION.md` for UI and auth flow.

---

## Architecture Overview

```mermaid
flowchart TB
  subgraph clients [Clients]
    Browser[Browser]
    AppRunner[App Runner Next.js]
  end

  subgraph aws [AWS]
    APIGW[API Gateway]
    Lambda[Lambda Functions]
    DDB[(DynamoDB Table dashboard)]
    CW[CloudWatch Logs]
  end

  Browser --> AppRunner
  AppRunner -->|reads: InvokeFunction| Lambda
  AppRunner -->|mutations: HTTPS + JWT| APIGW
  APIGW --> Lambda
  Lambda --> DDB
  Lambda --> CW
```

**Data path (reads):** Next.js → `lambda-client.ts` → `lambda:InvokeFunction` → Lambda → DynamoDB.

**Data path (writes):** Next.js Server Actions → `api-client.ts` → API Gateway (Cognito authorizer) → Lambda → DynamoDB.

---

## CDK Stacks and Dependencies

| Order | Stack ID | Purpose |
|-------|-----------|---------|
| 1 | `DashboardSharedResourcesStack` | Shared Lambda layer and common assets |
| 2 | `DashboardNetworkStack` | VPC (public + private subnets), NAT, security groups, flow logs, CloudWatch log group |
| 3 | `DashboardCognitoStack` | User pool, app client, hosted UI |
| 4 | `DashboardDatabaseStack` | **DynamoDB table** + SSM table name |
| 5 | `DashboardApiStack` | API Gateway, all API Lambdas, **table grants**, seed Lambda |
| 6 | `DashboardAppRunnerStack` | App Runner, ECR (Next.js) |

**Explicit dependencies (`app.ts`):**

- `DashboardApiStack` depends on: Network, Cognito, **Database**, SharedResources.
- `DashboardAppRunnerStack` depends on: API, Cognito.
- **Database stack has no dependency on Network** (DynamoDB is regional; Lambdas do not use VPC for DynamoDB).

**Deploy order for a greenfield environment:**

1. Bootstrap CDK in the target account/region (once).
2. Deploy stacks in dependency order, or deploy all with `cdk deploy --all` and let CloudFormation order them.

---

## DynamoDB Table Design

### Physical table

| Setting | Value |
|---------|--------|
| **Table name** | `dashboard` (fixed in CDK; see [Operational Notes](#operational-notes)) |
| **Partition key** | `PK` (String) |
| **Sort key** | `SK` (String) |
| **Billing** | On-demand (`PAY_PER_REQUEST`) |
| **PITR** | Enabled (`pointInTimeRecoverySpecification`) |
| **Removal policy** | `DESTROY` (stack delete drops the table — **not** ideal for production; see notes) |

### Global Secondary Indexes

All GSIs use **ALL** projection (full item on the index).

| Index | Partition key | Sort key | Purpose |
|-------|-----------------|----------|---------|
| **GSI1** | `GSI1PK` | `GSI1SK` | Query invoices by **status** (`STATUS#paid` / `STATUS#pending`), sorted by `date#invoiceId` |
| **GSI2** | `GSI2PK` | `GSI2SK` | **Latest invoices** — `GSI2PK = INVOICE`, `GSI2SK = date#invoiceId`, descending query |
| **GSI3** | `GSI3PK` | `GSI3SK` | **Email lookup** — `EMAIL#<normalized-email>`, `USER#id` or `CUSTOMER#id` |

### Single-table key patterns (canonical definitions)

Source: `packages/types/src/dynamo.ts` (also exported from `@dashboard-app/types`).

| Access pattern | PK / SK (main table) |
|----------------|------------------------|
| Customer profile | `CUSTOMER#<id>`, `PROFILE` |
| User profile | `USER#<id>`, `PROFILE` |
| Invoice metadata (full record + GSIs) | `INVOICE#<id>`, `METADATA` |
| Customer’s invoice line (denormalized ref) | `CUSTOMER#<customerId>`, `INVOICE#<date>#<invoiceId>` |
| Revenue row | `REVENUE`, `MONTH#<month>` (e.g. `MONTH#Jan`) |
| Dashboard aggregates | `STATS`, `GLOBAL` |

**GSI key helpers** (`gsiKeys`):

- **GSI2 (latest):** `GSI2PK = INVOICE`, `GSI2SK = <YYYY-MM-DD>#<invoiceId>`
- **GSI1 (by status):** `GSI1PK = STATUS#<status>`, `GSI1SK = <date>#<invoiceId>`
- **GSI3 (email):** `GSI3PK = EMAIL#<lowercase-email>`, `GSI3SK = USER#<id>` or `CUSTOMER#<id>`

### Entity type discriminator

Items include `entityType` where needed: `INVOICE`, `INVOICE_REF`, `CUSTOMER`, `USER`, `REVENUE`, `STATS`. Scans and filters use this to isolate logical entities.

### Stats item (`STATS` / `GLOBAL`)

Maintained fields (names used in code):

| Attribute | Meaning |
|-----------|---------|
| `totalInvoices` | Count of invoices |
| `totalCustomers` | Count of customers |
| `paidAmount` | Sum of amounts for invoices with `status = paid` |
| `pendingAmount` | Sum of amounts for invoices with `status = pending` |

Updates use **`ADD`** on create/delete and **delta `ADD`** on invoice status/amount changes. **Customer** create/delete adjusts `totalCustomers` via transactions.

### Denormalization

Invoice metadata stores **`customerName`**, **`customerEmail`**, **`image_url`** so dashboard queries (e.g. latest invoices, filtered invoice table) avoid extra joins. Updates to customer profile **do not** automatically rewrite historical invoice rows; new/updated invoices pick up customer data from `CustomerRepository` at write time.

---

## Access Patterns and Repository Mapping

| Feature | Implementation |
|---------|----------------|
| Invoice by id | `GetItem` on `INVOICE#id` / `METADATA` |
| Invoices by customer | `Query` PK = `CUSTOMER#id`, SK begins `INVOICE#` |
| Invoices by status | `Query` GSI1, `GSI1PK = STATUS#...` |
| All invoices (sorted by date desc) | `Query` GSI2, `GSI2PK = INVOICE`, `ScanIndexForward: false` |
| Latest N invoices | Same as GSI2 with `Limit` |
| User/customer by email | `Query` GSI3, key condition on `EMAIL#...` + `begins_with` on `USER#` or `CUSTOMER#` |
| Revenue list | `Query` PK = `REVENUE` |
| Card stats | `GetItem` `STATS` / `GLOBAL` |
| Invoice search + pagination | **Scan** with `FilterExpression` on `entityType = INVOICE`, then **in-memory** filter and slice (tutorial scale; not for huge tables) |
| Filtered customers with aggregates | Load customers, for each load invoices by customer id, aggregate in Lambda |

---

## Application Code Layout

| Area | Path | Role |
|------|------|------|
| Key helpers | `packages/types/src/dynamo.ts` | `keys`, `gsiKeys`, `ENTITY`, `normalizeEmail` |
| Document client | `packages/core/src/database.ts` | `getDocumentClient()`, `TABLE_NAME` |
| Repositories | `packages/core/src/repository/*.ts` | DynamoDB commands |
| Lambda handlers | `packages/lambdas/*/` | API logic; require `TABLE_NAME` |
| Seed | `packages/lambdas/seed/index.ts` | Batch write demo data + `STATS` |
| CDK database | `apps/infra/src/stacks/DatabaseStack.ts` | Table + GSIs + SSM |
| CDK API | `apps/infra/src/stacks/ApiStack.ts` | Passes `table`, grants |

---

## Lambda Configuration

### Required environment variable

| Variable | Set by | Description |
|----------|--------|-------------|
| `TABLE_NAME` | CDK (`table.tableName`) | Physical DynamoDB table name |
| `AWS_REGION` | Lambda runtime | Used by AWS SDK (implicit) |
| `ALLOWED_ORIGINS` | CDK helper | CORS-related env (optional override via process env at synth time) |
| `NODE_ENV` | CDK helper | Typically `production` |

**Removed (vs RDS):** `DB_SECRET_ARN`, `DB_HOST`, VPC attachment for database access, Secrets Manager policy for DB credentials.

### IAM

Each handler function receives **`dynamodb:*`** scoped by **`table.grantReadWriteData(fn)`** (CDK grants least-privilege style access to the specific table ARN).

### Bundling

`lambdaNodeJsWrapper` no longer bundles `pg`. AWS SDK v3 modules are marked external for the Node.js Lambda runtime (bundler still packages application code).

---

## SSM Parameters and Outputs

**Prefix:** `/DashboardApp` (`SSM_PARAM_PREFIX` in `apps/infra/src/utils/constants.ts`).

| Parameter | Description |
|-----------|-------------|
| `/DashboardApp/TableName` | DynamoDB table name |

**CloudFormation outputs (Database stack):** `TableName` (and stack export `${stackName}-TableName`).

Other SSM entries (API URL, Lambda names, VPC, etc.) are unchanged in purpose; see `PROJECT_DOCUMENTATION.md` for the full list where still accurate.

---

## Deployment Guide

### Prerequisites

- **Node.js** ≥ 22, **pnpm** ≥ 9 (see root `package.json`).
- **AWS CLI** configured with credentials that can deploy CDK and create resources.
- **CDK bootstrap** in the target account/region.

### Required environment variables for CDK (`getConfig`)

| Variable | Required | Notes |
|----------|----------|--------|
| `AWS_ACCOUNT_ID` | Yes | Must match the account you deploy to (avoids lookup/assume-role errors during synth/deploy). |
| `AWS_REGION` | Yes | Region for all stacks. |

Optional: `VPC_CIDR`, `VPC_MAX_AZS`, `COGNITO_OAUTH_CALLBACK_URLS`, `COGNITO_OAUTH_LOGOUT_URLS`, `WEB_DOMAIN`, `HOSTED_ZONE_ID`, `ZONE_NAME`, `ENVIRONMENT`, etc.

> **Note:** `DB_NAME` / `DB_USERNAME` in `getConfig` are legacy Aurora-related defaults and are **not** used by the DynamoDB table.

### Typical commands

From repository root:

```bash
export AWS_ACCOUNT_ID=<your-account-id>
export AWS_REGION=<your-region>

pnpm install
pnpm exec turbo run build --filter=@dashboard-app/infra
cd apps/infra
pnpm cdk synth
pnpm cdk deploy --all
```

Deploy a single stack (example):

```bash
pnpm cdk deploy DashboardDatabaseStack
pnpm cdk deploy DashboardApiStack
```

**First-time region/account:** run `cdk bootstrap aws://ACCOUNT/REGION` before deploy.

---

## Database Seeding

- **Construct:** `SeedService` in `DashboardApiStack` creates a **Seed Lambda** (no VPC).
- **Invocation:** Invoke the function manually (Console, CLI, or script) **after** the table exists.
- **Behavior:** Writes `STATS`, users (bcrypt-hashed passwords), customers, revenue rows, and all invoice **metadata** + **customer invoice ref** items via `BatchWriteCommand` in chunks of 25.
- **Idempotency:** Re-running overwrites items with the same keys (same user/customer/invoice IDs). For a clean slate, delete the table or clear items before re-seeding.

**Operational recommendation:** Run seed once per new environment before relying on dashboard numbers; otherwise `STATS` may be missing or inconsistent with manual partial writes.

---

## Operational Notes

### Fixed table name `dashboard`

The CDK sets `tableName: 'dashboard'`. DynamoDB table names are **unique per account per region**. If creation fails with “ResourceInUseException”, another stack or manual table already owns that name — either delete it or remove `tableName` from the construct to let CloudFormation generate a unique name (and update consumers to read the name from SSM).

### Removal policy `DESTROY`

Stack deletion **removes the DynamoDB table** (no retention). For production, change to `RemovalPolicy.RETAIN` and handle deletion out of band.

### Point-in-time recovery (PITR)

Enabled on the table. Use for restore after accidental writes; PITR has a cost implication (see AWS pricing).

### No VPC for DynamoDB Lambdas

Lambdas call the **public DynamoDB endpoint** in-region. Security is **IAM** + **TLS**. Do not attach VPC unless you have a specific requirement (e.g. private API); adding VPC without endpoints would break DynamoDB access unless you add a **VPC endpoint for DynamoDB**.

### Stats consistency

Stats are updated in **transactions** with invoice/customer operations under normal API use. **Manual edits in the console**, partial failed transactions, or **old seed + new writes** can cause drift. Mitigation: recompute from a scan (maintenance script) or restore from backup.

### Search and pagination

Invoice search uses **scan + filter + in-memory paging**. This does **not** scale to large datasets. Symptoms: latency grows, **ProvisionedThroughputExceededException** is unlikely on on-demand but **Lambda timeout** can occur — increase timeout/memory or redesign (OpenSearch, Elasticsearch, etc.).

### Email uniqueness

Uniqueness is enforced in application logic (query GSI3 before create/update), not by a DynamoDB condition on a primary key alone. Race conditions under concurrent creates for the same email are possible in theory; for strict guarantees use `TransactWrite` with a dedicated lock item or a single-email partition pattern.

---

## Troubleshooting

### Synth fails: `AWS_ACCOUNT_ID is not specified`

Export `AWS_ACCOUNT_ID` and `AWS_REGION` before `cdk synth` / `cdk deploy`.

### Synth/deploy: `Could not assume role` / wrong account

`AWS_ACCOUNT_ID` must match the account your credentials use. Use the real account ID, not a placeholder.

### Lambda: `MissingEnvironmentVariable: TABLE_NAME`

The function was not deployed from this CDK version, or a custom function was created without `TABLE_NAME`. Redeploy `DashboardApiStack` and confirm environment in the Lambda console.

### Lambda: `AccessDeniedException` on DynamoDB

- Confirm the stack deployed **`grantReadWriteData`** to that function.
- Confirm `TABLE_NAME` matches the table in the same region/account.

### `TransactionCanceledException` / `CancellationReasons`

Common causes:

- **ConditionalCheckFailed** — e.g. duplicate primary key on create.
- **Item size** / transaction limit — max **25 items** per transaction (this codebase stays well below).
- Conflicting concurrent updates to the same items — rare for stats if traffic is low.

Inspect CloudWatch Logs for the Lambda; DynamoDB returns reasons in the exception detail.

### Dashboard cards show zeros

- `STATS` item missing — run **seed** or create data through the API so transactions populate stats.
- **Seed** wrote stats but API path expects same attribute names — verify `getCardData` in `dashboardRepository.ts` vs items in DynamoDB console.

### Latest invoices empty

- No invoice items with `GSI2PK = INVOICE`.
- Wrong region/table.

### GSI3 email lookup returns no user

- Email must match **normalized** form (`normalizeEmail` — trim + lowercase).
- User item must include correct `GSI3PK` / `GSI3SK`.

### Performance / timeouts

- Increase Lambda **timeout** / **memory** in `lambdaNodeJsWrapper` or per-function overrides.
- Reduce scan scope (future: narrow partition design or external search).

---

## Monitoring and Cost

| Area | What to watch |
|------|----------------|
| **CloudWatch Logs** | Lambda log groups (`/aws/lambda/...`) for errors and latency |
| **DynamoDB metrics** | `ConsumedReadCapacityUnits`, `ConsumedWriteCapacityUnits`, `UserErrors`, `SystemErrors` (on-demand still emits useful metrics) |
| **Alarms** | Optional: alarms on `UserErrors`, Lambda errors, duration |

**Cost drivers:** On-demand read/write units, **PITR** storage, **Lambda** invocations, **API Gateway** requests, **CloudWatch Logs** ingestion.

---

## Security Summary

- **In transit:** TLS between Lambda and DynamoDB; TLS for API Gateway.
- **At rest:** DynamoDB encryption at rest (AWS owned keys by default; CMK optional enhancement).
- **Auth:** API Gateway Cognito authorizer; direct Lambda invokes rely on **IAM** (App Runner instance role) and **synthetic events** built from validated Cognito ID tokens in the app — see `lambda-client.ts`.
- **Secrets:** No database passwords in Lambda environment for DynamoDB.

---

## Document maintenance

When you change the table name, GSIs, or stats schema, update:

1. `packages/types/src/dynamo.ts`
2. Repositories in `packages/core`
3. `DatabaseStack.ts`
4. This document

For frontend, API contracts, and Cognito flow, continue to use **`PROJECT_DOCUMENTATION.md`** where applicable, and treat **this file** as authoritative for **DynamoDB and data-layer operations**.
