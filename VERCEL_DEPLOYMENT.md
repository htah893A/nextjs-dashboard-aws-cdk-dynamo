# Deploying to Vercel

This guide covers deploying the Next.js frontend to Vercel while keeping the AWS backend infrastructure.

## Prerequisites

- [Vercel Account](https://vercel.com/signup) (free tier works great)
- Vercel CLI installed: `npm i -g vercel`
- AWS backend deployed (CDK stacks)

## Architecture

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

## Step 1: Deploy AWS Backend

First, ensure all AWS infrastructure is deployed:

```bash
cd apps/infra

# Set environment variables
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export AWS_REGION=us-east-1

# Deploy stacks
npx cdk deploy --all
```

## Step 2: Get AWS Resources Info

After deployment, collect these values:

```bash
# Get API Gateway URL
aws cloudformation describe-stacks \
  --stack-name DashboardApiStack \
  --query 'Stacks[0].Outputs[?OutputKey==`ApiUrl`].OutputValue' \
  --output text

# Get Cognito User Pool ID
aws cloudformation describe-stacks \
  --stack-name DashboardCognitoStack \
  --query 'Stacks[0].Outputs[?OutputKey==`UserPoolId`].OutputValue' \
  --output text

# Get Cognito Client ID
aws cloudformation describe-stacks \
  --stack-name DashboardCognitoStack \
  --query 'Stacks[0].Outputs[?OutputKey==`OAuthClientId`].OutputValue' \
  --output text

# Get Lambda function names
aws lambda list-functions \
  --query 'Functions[?starts_with(FunctionName, `DashboardApiStack`)].FunctionName' \
  --output table
```

## Step 3: Install Vercel CLI

```bash
npm i -g vercel
```

### Deploy from this repository (CLI)

Use this when you want to deploy from your machine or CI (same flow as we use in development):

1. **Log in once:** `vercel login`
2. **First time only:** from the repo root, run `vercel` and link the project (or rely on committed `.vercel/project.json` if your team shares it).
3. **Preview deploy:**  
   `pnpm deploy:vercel`  
   or `./scripts/deploy-vercel.sh`
4. **Production:**  
   `pnpm deploy:vercel:prod`  
   or `./scripts/deploy-vercel.sh prod`

The repo includes **`.vercelignore`** so local `node_modules`, **`.next`**, and CDK outputs are not uploaded (Vercel’s CLI limit is ~100 MB; without this, uploads can exceed the limit).

**Environment variables** must still be set in the Vercel project (Settings → Environment Variables), or imports like `.env.vercel` — the CLI does not send your local `.env` files to Vercel unless you configure them in the dashboard.

## Step 4: Deploy to Vercel

### Option A: Deploy via CLI (Recommended for First Time)

```bash
# From repo root
vercel

# Follow the prompts:
# - Link to existing project? No
# - Project name? nextjs-dashboard-aws-cdk (or your choice)
# - Directory? ./ (repo root)
# - Override settings? Yes
#   - Build Command: cd ../.. && pnpm install && pnpm --filter @dashboard-app/types build && pnpm --filter @dashboard-app/web build
#   - Output Directory: apps/web/.next
#   - Install Command: pnpm install
```

### Option B: Deploy via Vercel Dashboard

1. Go to [vercel.com/new](https://vercel.com/new)
2. Import your GitHub repository
3. Configure project:
   - **Framework Preset**: Next.js
   - **Root Directory**: `./` (leave as repo root)
   - **Build Command**: `cd ../.. && pnpm install && pnpm --filter @dashboard-app/types build && pnpm --filter @dashboard-app/web build`
   - **Output Directory**: `apps/web/.next`
   - **Install Command**: `pnpm install`

## Step 5: Configure Environment Variables

In Vercel Dashboard → Your Project → Settings → Environment Variables, add:

### Required Variables

```bash
# AWS Configuration
AWS_REGION=us-east-1

# Cognito (from Step 2)
COGNITO_USER_POOL_ID=us-east-1_xxxxxxxxx
COGNITO_CLIENT_ID=xxxxxxxxxxxxxxxxxxxxxxxxxx
COGNITO_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxx

# NextAuth
AUTH_SECRET=<generate-random-32-char-string>
AUTH_URL=https://your-app.vercel.app

# API Endpoint (from Step 2)
API_ENDPOINT=https://xxxxxxxxxx.execute-api.us-east-1.amazonaws.com/api/

# Lambda Function Names (from Step 2)
LAMBDA_GET_REVENUE=DashboardApiStack-RevenueService...
LAMBDA_GET_LATEST_INVOICES=DashboardApiStack-Dashboard...
LAMBDA_GET_CARD_DATA=DashboardApiStack-Dashboard...
LAMBDA_GET_FILTERED_INVOICES=DashboardApiStack-Dashboard...
LAMBDA_GET_INVOICES_PAGES=DashboardApiStack-Dashboard...
LAMBDA_GET_FILTERED_CUSTOMERS=DashboardApiStack-Dashboard...
LAMBDA_GET_CUSTOMERS=DashboardApiStack-CustomerService...
LAMBDA_GET_INVOICE_BY_ID=DashboardApiStack-InvoiceService...
```

### Generate AUTH_SECRET

```bash
openssl rand -base64 32
```

## Step 6: Update Cognito callback URLs (required for login)

The CDK stack registers the **OAuth app client** with `localhost` only. Until you add your **exact** Vercel URL here, Cognito rejects the redirect after sign-in (`redirect_mismatch` / login loop).

**Also set `AUTH_URL` in Vercel** to the same origin as the site users open (e.g. `https://your-app.vercel.app`), or NextAuth can build the wrong OAuth URLs.

### Option A — Quick fix (AWS CLI, no CDK redeploy)

Replace `YOUR_VERCEL_URL` with your real deployment URL (no trailing slash):

```bash
VERCEL_URL="https://your-app.vercel.app"

aws cognito-idp update-user-pool-client \
  --user-pool-id "$COGNITO_USER_POOL_ID" \
  --client-id "$COGNITO_CLIENT_ID" \
  --callback-urls "http://localhost:3000/api/auth/callback/cognito" "${VERCEL_URL}/api/auth/callback/cognito" \
  --logout-urls "http://localhost:3000" "${VERCEL_URL}" \
  --allowed-o-auth-flows "code" \
  --allowed-o-auth-scopes "openid" "email" "profile" \
  --allowed-o-auth-flows-user-pool-client
```

Use the **same** `COGNITO_CLIENT_ID` / secret as in Vercel (the OAuth client with a secret — `DashboardApp-OAuthClient`).

### Option B — CDK (repeatable)

Before `cdk deploy DashboardCognitoStack`, set:

```bash
export COGNITO_OAUTH_CALLBACK_URLS="https://your-app.vercel.app/api/auth/callback/cognito"
export COGNITO_OAUTH_LOGOUT_URLS="https://your-app.vercel.app"
```

Preview deployments use a **different** hostname each time; Cognito does **not** allow wildcards. Either add each preview URL manually, or rely on **Production** only for OAuth tests.

## Step 7: Update API Gateway CORS

Update the CDK to allow your Vercel domain:

```typescript
// apps/infra/src/app.ts
const apiStack = new ApiStack(app, 'DashboardApiStack', {
  // ...
  corsOrigins: [
    'http://localhost:3000',
    'https://your-app.vercel.app',
    'https://*.vercel.app' // Allows all preview deployments
  ],
});
```

Then redeploy:

```bash
cd apps/infra
npx cdk deploy DashboardApiStack
```

## Troubleshooting: Cognito Hosted UI — “An error was encountered with the requested page.”

That text is returned by **Amazon Cognito’s Hosted UI**, not Next.js. It usually means the **authorize** request was rejected (wrong `client_id`, `redirect_uri`, or scope), or the app client / domain is misconfigured.

What we changed in code:

- **`checks: ['state']`** on the Cognito provider so Auth.js does not rely on OIDC PKCE/nonce behaviour that Cognito’s discovery document does not advertise the same way as other providers.
- **`COGNITO_DOMAIN_PREFIX`** (or `COGNITO_OAUTH_DOMAIN`) so **refresh-token** calls hit `https://{prefix}.auth.{region}.amazoncognito.com/oauth2/token` instead of `cognito-idp.../oauth2/token` (see [Token endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/token-endpoint.html)).

Verify in Vercel (Production):

1. **`COGNITO_CLIENT_ID` / `COGNITO_CLIENT_SECRET`** — the **OAuth** app client that has a **secret** (not the public web client).
2. **`AUTH_URL`** — exact origin you use (e.g. `https://nextjs-dashboard-aws-cdk.vercel.app`), no trailing slash.
3. **Cognito callback URL** — must include  
   `{AUTH_URL}/api/auth/callback/cognito`  
   (preview URLs need their own entries; Cognito has no wildcard.)
4. **`COGNITO_DOMAIN_PREFIX`** — Cognito console → **App integration** → **Domain** → prefix only (e.g. `dashboard-app-541527326636`).

## Troubleshooting: “Error” on login page

After a failed OAuth attempt, Auth.js sends you back to `/login?error=<code>`. The login page shows a short explanation for common codes.

| Code | Typical cause |
|------|----------------|
| `OAuthCallback` | Cognito callback URL doesn’t match the site you’re on, wrong client id/secret, or token exchange failed. Try `client_secret_post` (already set in `auth.ts`). |
| `Configuration` | Missing or invalid `AUTH_SECRET` / `AUTH_URL` in Vercel. |
| `AccessDenied` | User cancelled or Cognito blocked the sign-in. |

Checklist:

1. **`AUTH_URL`** in Vercel = exact origin you use in the browser (e.g. `https://nextjs-dashboard-aws-cdk.vercel.app`), no trailing slash.
2. **`AUTH_SECRET`** set in Vercel (Production) — same as local or a new `openssl rand -base64 32`.
3. **Cognito app client** (the one *with* a secret) lists **this** callback:  
   `https://<same-host>/api/auth/callback/cognito`  
   Preview URLs (`*.vercel.app` random subdomains) must each be added in Cognito; production URL alone is not enough for previews.
4. **`COGNITO_*` env vars** in Vercel match the OAuth client you configured in AWS.

## Step 8: Verify Deployment

1. Visit your Vercel URL
2. Test login with Cognito
3. Verify dashboard data loads
4. Test create/edit invoice functionality

## Turborepo + Vercel Benefits

✅ **Native Support**: Vercel owns Turborepo - zero configuration issues
✅ **Automatic Caching**: Turborepo's remote caching works out of the box
✅ **Preview Deployments**: Every PR gets a unique preview URL
✅ **Edge Network**: Global CDN for fast loading
✅ **Zero Config**: Just works with monorepos

## Continuous Deployment

Vercel automatically deploys:
- **Production**: When you push to `main` branch
- **Preview**: When you create/update a PR

## Troubleshooting

### Build Fails: "Cannot find module @dashboard-app/types"

Ensure the build command includes the types package:
```bash
cd ../.. && pnpm install && pnpm --filter @dashboard-app/types build && pnpm --filter @dashboard-app/web build
```

### "Invalid redirect_uri"

Update Cognito callback URLs to include your Vercel domain (Step 6)

### CORS Errors

Add your Vercel domain to API Gateway CORS settings (Step 7)

### Environment Variables Not Working

- Variables must be added in Vercel Dashboard
- Redeploy after adding variables
- Variables are environment-specific (Production/Preview/Development)

## Cost Comparison

| Service | Amplify | Vercel |
|---------|---------|--------|
| Pricing | $0.01/min build + $0.15/GB served | Free tier: 100GB bandwidth |
| SSR | Complex setup | Native support |
| Monorepo | Manual config | Automatic detection |
| Turborepo | Known issues | Native support |
| Cold starts | Yes | Minimal |

## Next Steps

- Set up Vercel Analytics (free)
- Enable Vercel Speed Insights
- Configure custom domain
- Set up preview deployments for PRs

## Resources

- [Vercel Documentation](https://vercel.com/docs)
- [Next.js on Vercel](https://vercel.com/docs/frameworks/nextjs)
- [Turborepo with Vercel](https://vercel.com/docs/monorepos/turborepo)
