# Amplify Deployment Guide

## Prerequisites

- AWS CDK stacks deployed (`DashboardApiStack`, `DashboardCognitoStack`, etc.)
- Git repository connected to Amplify Hosting

## Fixes Applied Before Deployment

### 1. Lambda Function Names (`.env.local`)

All placeholder values (`<from-cdk-output-*>`) were replaced with actual function names from CDK CloudFormation outputs:

```
LAMBDA_GET_REVENUE=DashboardApiStack-RevenueServiceGetRevenueLambda23-DcdavsHzrr1P
LAMBDA_GET_LATEST_INVOICES=DashboardApiStack-DashboardServiceGetLatestInvoice-gHlbDt7AU5yS
LAMBDA_GET_CARD_DATA=DashboardApiStack-DashboardServiceGetCardDataLambd-A0oJzxbfL8hi
LAMBDA_GET_FILTERED_INVOICES=DashboardApiStack-DashboardServiceGetFilteredInvoi-nZkWe58KFKvY
LAMBDA_GET_INVOICES_PAGES=DashboardApiStack-DashboardServiceGetInvoicesPages-wDdrtCGZ49ob
LAMBDA_GET_INVOICE_BY_ID=DashboardApiStack-InvoiceServiceGetInvoiceByIdLamb-krQOW9WsBErT
LAMBDA_GET_CUSTOMERS=DashboardApiStack-CustomerServiceGetCustomersLambd-akwLZBkcxsT6
LAMBDA_GET_FILTERED_CUSTOMERS=DashboardApiStack-DashboardServiceGetFilteredCusto-oIyiMCNrVMOq
```

To retrieve these values at any time:

```bash
aws cloudformation describe-stacks --stack-name DashboardApiStack --query 'Stacks[0].Outputs' --output table
```

### 2. Dynamic Rendering (`app/dashboard/layout.tsx`)

Added `export const dynamic = 'force-dynamic'` to the dashboard layout. All dashboard routes call `auth()` which reads headers/cookies and cannot be statically generated at build time. Without this, the build fails with `DYNAMIC_SERVER_USAGE` errors.

### 3. Standalone Output (`next.config.ts`)

Set `output: 'standalone'` in the Next.js config. This is required for Amplify Hosting to properly deploy Next.js SSR applications.

### 4. Amplify Build Spec (`amplify.yml`)

Created `amplify.yml` at the repo root to handle the pnpm monorepo structure. It sets `appRoot: apps/web` and runs the correct install/build commands from the workspace root.

### 5. AUTH_SECRET

Replaced the `<auth-secret>` placeholder with a generated secret via `openssl rand -base64 32`.

## Amplify Console Environment Variables

Since `.env.local` is gitignored, all environment variables must be configured in **Amplify Console → App settings → Environment variables**:

| Variable | Value |
|---|---|
| `API_ENDPOINT` | `https://j5smgps6e7.execute-api.us-east-1.amazonaws.com/api` |
| `AWS_REGION` | `us-east-1` |
| `COGNITO_USER_POOL_ID` | `us-east-1_bosZc1tWU` |
| `COGNITO_CLIENT_ID` | `1vm8hlum8me00mvbgkef5pn1l7` |
| `COGNITO_CLIENT_SECRET` | *(stored in `.env.local`)* |
| `AUTH_SECRET` | *(stored in `.env.local`)* |
| `AUTH_URL` | Your Amplify app URL (e.g. `https://main.xxxxx.amplifyapp.com`) |
| `LAMBDA_GET_REVENUE` | `DashboardApiStack-RevenueServiceGetRevenueLambda23-DcdavsHzrr1P` |
| `LAMBDA_GET_LATEST_INVOICES` | `DashboardApiStack-DashboardServiceGetLatestInvoice-gHlbDt7AU5yS` |
| `LAMBDA_GET_CARD_DATA` | `DashboardApiStack-DashboardServiceGetCardDataLambd-A0oJzxbfL8hi` |
| `LAMBDA_GET_FILTERED_INVOICES` | `DashboardApiStack-DashboardServiceGetFilteredInvoi-nZkWe58KFKvY` |
| `LAMBDA_GET_INVOICES_PAGES` | `DashboardApiStack-DashboardServiceGetInvoicesPages-wDdrtCGZ49ob` |
| `LAMBDA_GET_INVOICE_BY_ID` | `DashboardApiStack-InvoiceServiceGetInvoiceByIdLamb-krQOW9WsBErT` |
| `LAMBDA_GET_CUSTOMERS` | `DashboardApiStack-CustomerServiceGetCustomersLambd-akwLZBkcxsT6` |
| `LAMBDA_GET_FILTERED_CUSTOMERS` | `DashboardApiStack-DashboardServiceGetFilteredCusto-oIyiMCNrVMOq` |

## IAM Permissions

The Amplify execution role must have `lambda:InvokeFunction` permission for all Lambda functions. Example IAM policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "lambda:InvokeFunction",
      "Resource": "arn:aws:lambda:us-east-1:<ACCOUNT_ID>:function:DashboardApiStack-*"
    }
  ]
}
```

## Cognito Callback URL

After Amplify assigns your app a URL, add it to the Cognito User Pool App Client's allowed callback URLs:

```
https://main.xxxxx.amplifyapp.com/api/auth/callback/cognito
```

This can be updated in **Cognito Console → User Pool → App integration → App client settings** or via CDK.

## Hydration Mismatch Warning

The hydration warnings seen in dev logs (`__processed_*`, `bis_register`) are caused by browser extensions injecting attributes into the HTML before React hydrates. This is not a code issue and does not appear in production or for users without those extensions.
