# Authentication Strategy Guide

## Current Approach (Development Only)

The app currently authenticates with the API Gateway by calling the Cognito `InitiateAuth` API directly from `api-client.ts` using `USER_PASSWORD_AUTH` flow. Credentials are stored in `.env.local` and the token is cached in memory with automatic refresh before expiry.

### How It Works

1. On the first API request, `api-client.ts` authenticates with Cognito using username/password from env vars
2. The returned ID token is cached in memory
3. Subsequent requests reuse the cached token
4. The token is automatically refreshed 5 minutes before expiry

### Why This Is NOT Production Ready

| Issue | Risk |
|---|---|
| Username/password stored in env vars | Credential exposure if env is leaked |
| Single shared admin account for all requests | No per-user access control or audit trail |
| `USER_PASSWORD_AUTH` flow | Intended for server-side/admin use, not end-user auth |
| No refresh token rotation | Doesn't follow Cognito security best practices |
| Server-side only auth | Users can't sign in/out from the browser |

---

## Production-Ready Approaches

### Option 1: NextAuth.js (Auth.js) with Cognito Provider

**Best for:** Apps that need a simple, well-tested auth solution with minimal custom code.

NextAuth.js handles the full OAuth 2.0 / OpenID Connect flow with Cognito, including session management, token refresh, and CSRF protection.

#### Setup

```bash
npm install next-auth
```

#### Configuration (`app/api/auth/[...nextauth]/route.ts`)

```typescript
import NextAuth from 'next-auth';
import CognitoProvider from 'next-auth/providers/cognito';

const handler = NextAuth({
  providers: [
    CognitoProvider({
      clientId: process.env.COGNITO_CLIENT_ID!,
      clientSecret: process.env.COGNITO_CLIENT_SECRET!,
      issuer: `https://cognito-idp.${process.env.AWS_REGION}.amazonaws.com/${process.env.COGNITO_USER_POOL_ID}`,
    }),
  ],
  callbacks: {
    async jwt({ token, account }) {
      if (account) {
        token.idToken = account.id_token;
        token.refreshToken = account.refresh_token;
        token.expiresAt = account.expires_at;
      }
      // Auto-refresh expired tokens
      if (Date.now() < (token.expiresAt as number) * 1000) {
        return token;
      }
      // Refresh token logic here
      return token;
    },
    async session({ session, token }) {
      session.idToken = token.idToken as string;
      return session;
    },
  },
});

export { handler as GET, handler as POST };
```

#### Usage in Server Components

```typescript
import { getServerSession } from 'next-auth';

export async function apiFetch<T>(path: string): Promise<T> {
  const session = await getServerSession();
  const res = await fetch(`${API_ENDPOINT}${path}`, {
    headers: { Authorization: session.idToken },
  });
  return res.json();
}
```

#### Pros
- Minimal custom code
- Built-in CSRF protection, session management
- Supports multiple providers (Google, GitHub, etc.) alongside Cognito
- Active community and well-documented

#### Cons
- Requires a Cognito App Client **with a client secret** (different from the current setup)
- Requires configuring a Cognito Domain and callback URLs
- Less control over the auth flow compared to Amplify

---

### Option 2: AWS Amplify Auth (Client-Side)

**Best for:** Apps deeply integrated with AWS services that want the official AWS SDK experience.

#### Setup

```bash
npm install aws-amplify
```

#### Configuration (`app/lib/amplify-config.ts`)

```typescript
import { Amplify } from 'aws-amplify';

Amplify.configure({
  Auth: {
    Cognito: {
      userPoolId: process.env.NEXT_PUBLIC_COGNITO_USER_POOL_ID!,
      userPoolClientId: process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID!,
    },
  },
});
```

#### Sign-In Flow (Client Component)

```typescript
'use client';
import { signIn, fetchAuthSession } from 'aws-amplify/auth';

async function handleSignIn(username: string, password: string) {
  await signIn({ username, password });
}

async function getToken() {
  const session = await fetchAuthSession();
  return session.tokens?.idToken?.toString();
}
```

#### Passing Token to Server Components

Use a middleware or API route to store the token in a secure HTTP-only cookie:

```typescript
// middleware.ts
import { NextResponse } from 'next/server';

export function middleware(request: Request) {
  // Read token from cookie, validate, and attach to API requests
}
```

#### Pros
- Official AWS library with first-class Cognito support
- Handles token refresh automatically via refresh tokens
- No client secret needed (works with the current User Pool Client)
- Supports MFA, social sign-in, and other Cognito features

#### Cons
- Larger bundle size
- Client-side auth requires careful handling of tokens in Next.js server components
- More boilerplate than NextAuth.js

---

### Option 3: Cognito Hosted UI with OAuth 2.0

**Best for:** Apps that want zero custom login UI and maximum security.

Cognito provides a hosted sign-in page that handles the entire auth flow. Users are redirected to Cognito, sign in, and are redirected back with an authorization code.

#### Setup

1. Configure a **Cognito Domain** in the AWS Console
2. Add callback URLs (e.g., `http://localhost:3000/api/auth/callback`)
3. Use the Authorization Code Grant flow

#### Flow

```
User → Cognito Hosted UI → Sign In → Redirect back with auth code → Exchange code for tokens
```

#### Pros
- No custom login UI to build or maintain
- Cognito handles password policies, MFA, account recovery
- Authorization Code + PKCE flow is the most secure option
- Supports social identity providers (Google, Facebook, etc.)

#### Cons
- Users leave your app to sign in (can be jarring UX)
- Limited UI customization
- Still need server-side code to exchange the auth code for tokens

---

## Recommended Approach

For this project, **Option 1 (NextAuth.js)** is the best balance of simplicity and security:

1. It requires minimal code changes
2. It handles token refresh, session management, and CSRF out of the box
3. It integrates cleanly with Next.js App Router
4. It can be extended to support additional providers later

### Migration Steps

1. Create a Cognito App Client **with a client secret** and configure a callback URL
2. Set up a Cognito Domain (required for the OAuth flow)
3. Install and configure NextAuth.js with the Cognito provider
4. Replace the current `api-client.ts` auth logic with session-based token retrieval
5. Add sign-in/sign-out UI components
6. Remove the hardcoded credentials from `.env.local`

---

## Environment Variables Reference

### Current (Development)

```env
API_ENDPOINT=https://your-api.execute-api.region.amazonaws.com/api
COGNITO_USER_POOL_ID=region_poolId
COGNITO_CLIENT_ID=clientId
COGNITO_USERNAME=admin
COGNITO_PASSWORD=password
```

### Production (NextAuth.js)

```env
API_ENDPOINT=https://your-api.execute-api.region.amazonaws.com/api
COGNITO_CLIENT_ID=clientId
COGNITO_CLIENT_SECRET=clientSecret
COGNITO_USER_POOL_ID=region_poolId
COGNITO_DOMAIN=https://your-domain.auth.region.amazoncognito.com
NEXTAUTH_URL=https://your-app.com
NEXTAUTH_SECRET=random-secret-string
```
