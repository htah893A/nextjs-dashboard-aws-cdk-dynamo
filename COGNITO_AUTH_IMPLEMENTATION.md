# Cognito Authentication Implementation

## Overview

Migrated the dashboard application from a development-only authentication approach (hardcoded credentials with `USER_PASSWORD_AUTH` flow) to a production-ready OAuth 2.0 Authorization Code flow using **NextAuth.js v5** (Auth.js) with **AWS Cognito** as the identity provider.

---

## What Changed (Before → After)

| Aspect | Before | After |
|---|---|---|
| Auth flow | `USER_PASSWORD_AUTH` via direct Cognito API call | OAuth 2.0 Authorization Code Grant via Cognito Hosted UI |
| Credentials | Hardcoded username/password in `.env.local` | OAuth client ID + secret (no user credentials stored) |
| User model | Single shared admin account | Per-user authentication |
| Token management | Manual in-memory caching with custom refresh logic | Managed by NextAuth session/JWT callbacks |
| Route protection | None | Middleware-based, redirects to `/login` |
| Sign out | Not implemented | Server action clears session |
| CSRF protection | None | Built-in via NextAuth |

---

## Infrastructure Changes

### CognitoStack (`apps/infra/src/stacks/CognitoStack.ts`)

Added two new resources to the existing Cognito stack:

**1. Cognito Domain**
```typescript
const cognitoDomain = this.userPool.addDomain('CognitoDomain', {
  cognitoDomain: {
    domainPrefix: `dashboard-app-${cdk.Stack.of(this).account}`,
  },
});
```
Required for the OAuth flow — provides the hosted UI endpoint where users sign in.

**2. OAuth App Client**
```typescript
this.oauthClient = new cognito.UserPoolClient(this, 'OAuthClient', {
  userPool: this.userPool,
  userPoolClientName: 'DashboardApp-OAuthClient',
  generateSecret: true,
  oAuth: {
    flows: { authorizationCodeGrant: true },
    scopes: [OAuthScope.OPENID, OAuthScope.EMAIL, OAuthScope.PROFILE],
    callbackUrls: ['http://localhost:3000/api/auth/callback/cognito'],
    logoutUrls: ['http://localhost:3000'],
  },
  supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO],
  preventUserExistenceErrors: true,
});
```
A separate app client with a client secret, configured for the Authorization Code Grant flow. The original `UserPoolClient` (without secret) was preserved for backward compatibility.

**New CDK Outputs:**
- `OAuthClientId` — The OAuth client ID for NextAuth
- `CognitoDomain` — The Cognito domain prefix

The stack was deployed via:
```bash
AWS_ACCOUNT_ID=<account-id> AWS_REGION=us-east-1 npx cdk deploy DashboardCognitoStack
```

---

## Application Changes

### New Files

#### 1. `apps/web/auth.ts` — NextAuth v5 Configuration

The central auth configuration file. Exports `handlers`, `signIn`, `signOut`, and `auth` from NextAuth.

- **Provider**: Cognito, configured with client ID, client secret, and issuer URL
- **Custom sign-in page**: Redirects to `/login` instead of the default NextAuth page
- **JWT callback**: Captures `id_token`, `refresh_token`, and `expires_at` from the Cognito token response on initial sign-in. Flags expired tokens with `error: 'TokenExpired'`
- **Session callback**: Exposes `idToken` and `error` on the session object so server components and API calls can access the token
- **Type augmentation**: Extends the NextAuth `Session` and `JWT` interfaces to include `idToken`, `refreshToken`, `expiresAt`, and `error`

#### 2. `apps/web/app/api/auth/[...nextauth]/route.ts` — API Route Handler

The NextAuth catch-all API route. Handles:
- `GET /api/auth/signin` — Initiates the OAuth flow
- `GET /api/auth/callback/cognito` — Receives the authorization code from Cognito and exchanges it for tokens
- `POST /api/auth/signout` — Clears the session
- `GET /api/auth/session` — Returns the current session

#### 3. `apps/web/middleware.ts` — Route Protection

Uses NextAuth's `auth` export as middleware to protect all `/dashboard/*` routes. Unauthenticated users are automatically redirected to `/login`.

```typescript
export { auth as middleware } from '@/auth';

export const config = {
  matcher: ['/dashboard/:path*'],
};
```

#### 4. `apps/web/app/lib/actions/auth.ts` — Auth Server Actions

Server actions for sign-in and sign-out:
- `handleSignIn()` — Triggers the Cognito OAuth flow, redirects to `/dashboard` on success
- `handleSignOut()` — Clears the NextAuth session, redirects to `/`

#### 5. `apps/web/app/lib/actions/invoices.ts` — Invoice Server Actions

Extracted from the original monolithic `actions.ts`. Contains `createInvoice`, `updateInvoice`, and `deleteInvoice` — unchanged in logic.

#### 6. `apps/web/app/lib/actions/index.ts` — Barrel Export

Re-exports all server actions from domain-specific files so existing imports (`from '@/app/lib/actions'`) continue to work without changes.

### Modified Files

#### 7. `apps/web/app/lib/api-client.ts` — API Client (Rewritten)

**Before**: Authenticated with Cognito directly using hardcoded username/password via `USER_PASSWORD_AUTH`, cached tokens in memory, and handled refresh manually.

**After**: Retrieves the `idToken` from the NextAuth session via `auth()`. Throws if not authenticated or if the token is expired. No credentials stored, no manual token management.

```typescript
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const session = await auth();
  if (!session?.idToken) throw new Error('Not authenticated');
  if (session.error === 'TokenExpired') throw new Error('Session expired.');
  // ... fetch with session.idToken as Authorization header
}
```

#### 8. `apps/web/app/ui/login-form.tsx` — Login Form (Simplified)

**Before**: Rendered email and password input fields (not wired to any auth logic).

**After**: A single "Sign in with Cognito" button that triggers the `handleSignIn` server action. The email/password fields were removed because authentication is now handled by the Cognito Hosted UI.

#### 9. `apps/web/app/ui/dashboard/sidenav.tsx` — Side Navigation

**Before**: Sign Out button with an empty `<form>` (no action).

**After**: The form's `action` is bound to the `handleSignOut` server action, which clears the session and redirects to `/`.

#### 10. `apps/web/app/ui/customers/table.tsx` — Import Fix

Changed `import { ... } from '@/app/lib/definitions'` → `import { ... } from '@dashboard-app/types'`.

#### 11. `apps/web/app/ui/dashboard/revenue-chart.tsx` — Import Fix

Changed `import { Revenue } from '@/app/lib/definitions'` → `import { Revenue } from '@dashboard-app/types'`.

#### 12. `apps/web/app/lib/utils.ts` — Import Fix

Changed `import { Revenue } from './definitions'` → `import { Revenue } from '@dashboard-app/types'`.

#### 13. `apps/web/package.json` — New Dependency

Added `@dashboard-app/types: "workspace:*"` to dependencies to resolve the shared types package from the monorepo.

#### 14. `apps/web/.env.local` — Environment Variables

**Before**:
```env
API_ENDPOINT=https://...
COGNITO_USER_POOL_ID=...
COGNITO_CLIENT_ID=...
COGNITO_USERNAME=dashboardadmin
COGNITO_PASSWORD=Dashb0ard!2024
```

**After**:
```env
API_ENDPOINT=https://...
COGNITO_USER_POOL_ID=...
COGNITO_CLIENT_ID=<oauth-client-id>
COGNITO_CLIENT_SECRET=<oauth-client-secret>
AUTH_SECRET=<generated-secret>
AUTH_URL=http://localhost:3000
```

Hardcoded username and password removed entirely.

### Deleted Files

- `apps/web/app/lib/actions.ts` — Replaced by the `actions/` directory structure
- `apps/web/app/lib/auth-actions.ts` — Merged into `actions/auth.ts`

---

## Authentication Flow

```
┌─────────┐     ┌────────────┐     ┌─────────────────┐     ┌─────────┐
│  User    │────▶│ /dashboard │────▶│   middleware.ts  │────▶│ /login  │
│ (browser)│     │  (any page)│     │ (not authed →   │     │  page   │
└─────────┘     └────────────┘     │  redirect)      │     └────┬────┘
                                   └─────────────────┘          │
                                                                │ clicks "Sign in"
                                                                ▼
┌─────────┐     ┌────────────┐     ┌─────────────────┐     ┌────────────┐
│ /dashboard│◀───│  NextAuth  │◀───│  Cognito Hosted │◀────│ handleSignIn│
│  (authed) │    │  callback  │    │  UI (user signs │     │ server action│
└─────────┘     │  exchanges │    │  in with email/ │     └────────────┘
                │  code →    │    │  password)      │
                │  tokens    │    └─────────────────┘
                └────────────┘
```

1. User visits `/dashboard/*`
2. Middleware checks session → not authenticated → redirects to `/login`
3. User clicks "Sign in with Cognito"
4. `handleSignIn` server action calls `signIn('cognito')` → redirects to Cognito Hosted UI
5. User enters credentials on Cognito's hosted page
6. Cognito redirects back to `/api/auth/callback/cognito` with an authorization code
7. NextAuth exchanges the code for tokens (id_token, access_token, refresh_token)
8. JWT callback stores tokens in the session
9. User is redirected to `/dashboard`
10. API calls use `auth()` to retrieve the idToken from the session

---

## Server Actions Architecture

Restructured from a single monolithic file to domain-based modules:

```
app/lib/actions/
├── index.ts       # Barrel re-export (preserves existing import paths)
├── auth.ts        # handleSignIn, handleSignOut
└── invoices.ts    # createInvoice, updateInvoice, deleteInvoice
```

All existing imports (`from '@/app/lib/actions'`) continue to work via the barrel `index.ts`.

---

## Type System Fix

Three files were importing from a non-existent `@/app/lib/definitions` module. These were updated to import from the shared monorepo types package `@dashboard-app/types` (defined in `packages/types/`), and the package was added as a workspace dependency in `apps/web/package.json`.

---

## Security Improvements

1. **No hardcoded credentials** — Removed username/password from `.env.local`
2. **Authorization Code Grant** — The most secure OAuth flow; tokens are exchanged server-side, never exposed to the browser
3. **Client secret** — The OAuth app client uses a server-side secret, preventing unauthorized token requests
4. **Per-user authentication** — Each user signs in individually; no shared admin account
5. **CSRF protection** — Built into NextAuth via state parameter and secure cookies
6. **Route protection** — Middleware blocks unauthenticated access to all dashboard routes
7. **Token expiry detection** — Session callback flags expired tokens; API client rejects them
8. **preventUserExistenceErrors** — Cognito won't reveal whether a username exists during auth attempts

---

## Future Considerations

- **Token refresh**: The current implementation detects expired tokens but does not auto-refresh them. Implementing refresh token rotation in the JWT callback would provide seamless session extension
- **Production callback URLs**: Update the OAuth client's `callbackUrls` and `logoutUrls` in the CDK stack when deploying to a production domain
- **Social providers**: The Cognito + NextAuth setup supports adding Google, Facebook, or other identity providers with minimal configuration changes
- **MFA**: Can be enabled on the Cognito User Pool without any application code changes
