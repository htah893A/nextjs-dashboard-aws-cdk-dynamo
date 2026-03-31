# Amplify Deployment Issues & Fixes

This document tracks all issues encountered while deploying the Next.js monorepo dashboard app to AWS Amplify via CDK.

---

## Issue 1: Monorepo spec without "applications" key

**Error:**
```
CustomerError: Monorepo spec provided without "applications" key
```

**Cause:**
The CDK-defined build spec used the non-monorepo `frontend:` format, but the `AMPLIFY_MONOREPO_APP_ROOT` environment variable was set. When Amplify detects that env var, it expects the build spec to use the monorepo `applications:` format.

**Fix:**
Changed the build spec from:
```yaml
version: 1
frontend:
  phases:
    ...
```
To:
```yaml
version: 1
applications:
  - appRoot: apps/web
    frontend:
      phases:
        ...
```

---

## Issue 2: Cannot read 'next' version in package.json

**Error:**
```
CustomerError: Cannot read 'next' version in package.json.
If you are using monorepo, please ensure that AMPLIFY_MONOREPO_APP_ROOT is set correctly.
```

**Cause:**
After fixing Issue 1, the `AMPLIFY_MONOREPO_APP_ROOT` env var was removed. However, Amplify needs this env var for its **framework detection phase** (before the build spec runs) to locate the correct `package.json` containing the `next` dependency.

**Fix:**
Added `AMPLIFY_MONOREPO_APP_ROOT=apps/web` back as an environment variable. Both the `applications.appRoot` in the build spec AND the env var are required — they serve different purposes:
- `AMPLIFY_MONOREPO_APP_ROOT` → framework detection (pre-build)
- `applications.appRoot` → build working directory

---

## Issue 3: Cannot find module '@dashboard-app/types'

**Error:**
```
Type error: Cannot find module '@dashboard-app/types' or its corresponding type declarations.
```

**Cause:**
The `@dashboard-app/types` package exports from `./dist/index.d.ts`, which requires running `tsc` to generate the `dist/` folder. The build command (`pnpm --filter @dashboard-app/web build`) only builds the web app, not its workspace dependencies.

**Fix:**
Added an explicit build step for the types package in the preBuild phase:
```yaml
preBuild:
  commands:
    - npm install -g pnpm@9
    - cd ../.. && pnpm install --frozen-lockfile
    - cd ../.. && pnpm --filter @dashboard-app/types build  # <-- added
```

**Alternative considered:** Using `turbo run build --filter=@dashboard-app/web` which respects `dependsOn: ["^build"]` in `turbo.json`. This failed because `npx turbo` and `pnpm turbo` couldn't resolve `package.json` from the appRoot working directory.

---

## Issue 4: amplify.yml in repo overrides CDK build spec

**Error:**
The types build step added in CDK was not executing — Amplify was still failing with the `@dashboard-app/types` error.

**Cause:**
Amplify prioritizes the `amplify.yml` file in the repository root over the build spec configured via CDK (`CfnApp.buildSpec`). The repo's `amplify.yml` was outdated and missing the types build step.

**Fix:**
Updated the `amplify.yml` file in the repository to match the CDK build spec. Both must be kept in sync, or the `amplify.yml` should be removed from the repo to let CDK control the build spec entirely.

**Lesson:** Always update `amplify.yml` in the repo when changing the CDK build spec, since the repo file takes precedence.

---

## Issue 5: Prerender error on dynamic pages

**Error:**
```
Error occurred prerendering page "/dashboard/invoices/create"
Error: Failed to fetch all customers.
```

**Cause:**
Next.js 16 attempted to statically prerender pages that fetch data from the API at build time. The API is not available during the Amplify build, causing fetch failures. Although `export const dynamic = 'force-dynamic'` was set on the dashboard layout, Next.js 16 with Turbopack does not always propagate this to child pages.

**Fix:**
Added `export const dynamic = 'force-dynamic'` directly to each page that fetches data:
- `apps/web/app/dashboard/invoices/create/page.tsx`
- `apps/web/app/dashboard/invoices/[id]/edit/page.tsx`

---

## Issue 6: Amplify bundling fails on pnpm symlinks

**Error:**
```
Error: EEXIST: file already exists, symlink
'../../../node_modules/.pnpm/next@16.2.1_.../node_modules/next'
-> '.../amplify-compute-bundle-output/compute/default/node_modules/next'
```

**Cause:**
The Next.js build succeeded, but Amplify's post-build bundling step failed. pnpm uses symlinks for `node_modules`, and Amplify's SSR compute bundler cannot handle symlinked dependencies — it encounters duplicate entries when trying to create symlinks in the output bundle.

**Attempted fix 1 (failed):** Setting `node-linker=hoisted` in `.npmrc`. This eliminated symlinks but broke pnpm's binary resolution — `next` command was not found because `.bin` entries weren't created in `apps/web/node_modules/.bin`.

**Attempted fix 2 (failed):** Running `pnpm next build` directly from appRoot. Failed because the working directory in Amplify build commands is not the appRoot but a parent directory.

**Current fix:** Using `pnpm --filter @dashboard-app/web exec next build` instead of `pnpm --filter @dashboard-app/web build`. This runs `next build` directly via `pnpm exec` rather than through the npm `build` script, which changes how Amplify traces and bundles the output dependencies.

---

## Issue 7: Working directory confusion in Amplify monorepo builds

**Error:**
```
ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND  No package.json was found in "/codebuild/output/src.../src"
```

**Cause:**
In Amplify monorepo builds with `appRoot: apps/web`, the working directory for build commands is NOT `apps/web`. The actual structure is:
```
/codebuild/output/src{random}/src/{repo-name}/apps/web
```
- `cd ../..` from appRoot goes to the repo root (correct for pnpm install)
- Bare commands (without `cd`) run from a directory above the repo root
- `appRoot` primarily affects artifact path resolution, not command working directory

**Fix:**
Always prefix commands with `cd ../..` to navigate to the workspace root, then use `pnpm --filter` to target specific packages.

---

## Final Working amplify.yml

```yaml
version: 1
applications:
  - appRoot: apps/web
    frontend:
      phases:
        preBuild:
          commands:
            - npm install -g pnpm@9
            - cd ../.. && pnpm install --frozen-lockfile
            - cd ../.. && pnpm --filter @dashboard-app/types build
        build:
          commands:
            - cd ../.. && pnpm --filter @dashboard-app/web exec next build
      artifacts:
        baseDirectory: .next
        files:
          - '**/*'
      cache:
        paths:
          - ../../node_modules/**/*
          - .next/cache/**/*
```

## Required Environment Variables (set via CDK)

| Variable | Purpose |
|----------|---------|
| `AMPLIFY_MONOREPO_APP_ROOT` | `apps/web` — framework detection |
| `_CUSTOM_IMAGE` | `amplify:al2023` — build image |
| `API_ENDPOINT` | API Gateway URL |
| `APP_AWS_REGION` | AWS region (cannot use `AWS_` prefix) |
| `COGNITO_USER_POOL_ID` | Cognito pool ID |
| `COGNITO_CLIENT_ID` | Cognito client ID |
| `COGNITO_CLIENT_SECRET` | Cognito client secret |
| `AUTH_SECRET` | NextAuth session encryption key |
| `LAMBDA_*` | Lambda function names for direct invocation |

## Key Takeaways

1. **Amplify monorepo builds require both** `AMPLIFY_MONOREPO_APP_ROOT` env var AND `applications` format in the build spec
2. **`amplify.yml` in the repo overrides CDK build spec** — keep them in sync or remove the file
3. **pnpm symlinks are incompatible** with Amplify's SSR compute bundler — use `pnpm exec` to run build commands directly
4. **Next.js 16 `force-dynamic`** must be set on individual pages, not just layouts, to prevent prerendering
5. **Working directory in Amplify monorepo builds** is not the appRoot — always use `cd ../..` to navigate to workspace root
6. **Workspace dependencies must be built explicitly** before the main app build when using `pnpm --filter`

---

## Issue 8: Environment Variable - AWS_REGION Restrictions

**Error:**
Lambda client initialization fails because `AWS_REGION` environment variable is not available.

**Cause:**
AWS Amplify does not allow setting environment variables that start with the reserved prefix "AWS_". When attempting to set `AWS_REGION` via CDK or the Amplify Console, the service returns:
```
BadRequestException: Environment variables cannot start with the reserved prefix "AWS".
```

**Fix:**
Use `APP_AWS_REGION` instead and maintain fallback logic in the Lambda client:

1. `AmplifyHostingStack.ts` sets:
```typescript
{ name: 'APP_AWS_REGION', value: this.region },
```

2. `lambda-client.ts` uses fallback:
```typescript
const client = new LambdaClient({ 
  region: process.env.APP_AWS_REGION || process.env.AWS_REGION 
});
```

**Rationale:** 
- Amplify build/runtime: Uses `APP_AWS_REGION` (explicitly set)
- Local development: Uses `AWS_REGION` (from AWS CLI profile or .env.local)
- The fallback ensures the code works in both environments

**Alternative considered:** Relying on AWS SDK's default region resolution. Rejected because it's implicit and harder to debug when misconfigured.

---

## Known Limitations

### COGNITO_CLIENT_SECRET Security

The Cognito OAuth client secret is currently set using `.unsafeUnwrap()` in `AmplifyHostingStack.ts` line 74:

```typescript
{
  name: 'COGNITO_CLIENT_SECRET',
  value: props.oauthClient.userPoolClientSecret.unsafeUnwrap(),
},
```

**Why this is acceptable:**
- Cognito-generated secrets are not stored in Secrets Manager by default
- Amplify environment variables are encrypted at rest
- The secret is not exposed in CloudFormation outputs, only in the internal CloudFormation template
- Alternative solutions (custom resources to store in Secrets Manager) add complexity without significant security benefit for this use case

**Improvement for production:**
If storing the secret in Secrets Manager is required for compliance, create a custom resource to:
1. Retrieve the client secret via `DescribeUserPoolClient` API
2. Store it in Secrets Manager
3. Reference it in Amplify via `{{resolve:secretsmanager:...}}` syntax
