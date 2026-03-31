import NextAuth from 'next-auth';
import Cognito from 'next-auth/providers/cognito';
import type { JWT } from 'next-auth/jwt';

declare module 'next-auth' {
  interface Session {
    idToken?: string;
    error?: string;
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    idToken?: string;
    refreshToken?: string;
    expiresAt?: number;
    error?: string;
  }
}

/** OIDC issuer (discovery). Not the same host as the OAuth2 token endpoint for Cognito. */
function getCognitoIssuer(): string {
  const poolId = process.env.COGNITO_USER_POOL_ID;
  if (!poolId?.includes('_')) {
    return 'https://cognito-idp.us-east-1.amazonaws.com/placeholder-pool-id';
  }
  const region = poolId.split('_')[0]!;
  return `https://cognito-idp.${region}.amazonaws.com/${poolId}`;
}

const issuer = getCognitoIssuer();

/**
 * Cognito serves `/oauth2/token` on the **hosted UI domain**, not on `cognito-idp.*`.
 * @see https://docs.aws.amazon.com/cognito/latest/developerguide/token-endpoint.html
 */
function getCognitoOAuthTokenEndpoint(): string {
  const explicit = process.env.COGNITO_OAUTH_DOMAIN?.replace(/\/$/, '');
  if (explicit) {
    return `${explicit}/oauth2/token`;
  }
  const prefix = process.env.COGNITO_DOMAIN_PREFIX;
  const region = process.env.AWS_REGION ?? process.env.COGNITO_REGION ?? 'us-east-1';
  if (prefix) {
    return `https://${prefix}.auth.${region}.amazoncognito.com/oauth2/token`;
  }
  return `${issuer}/oauth2/token`;
}

async function refreshAccessToken(
  refreshToken: string,
): Promise<{ idToken: string; expiresAt: number; refreshToken: string }> {
  const tokenEndpoint = getCognitoOAuthTokenEndpoint();

  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: process.env.COGNITO_CLIENT_ID!,
    client_secret: process.env.COGNITO_CLIENT_SECRET!,
    refresh_token: refreshToken,
  });

  const res = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  if (!res.ok) {
    throw new Error(`Refresh failed: ${res.status}`);
  }

  const tokens = await res.json();

  return {
    idToken: tokens.id_token,
    expiresAt: Math.floor(Date.now() / 1000) + tokens.expires_in,
    // Cognito doesn't rotate refresh tokens by default
    refreshToken: tokens.refresh_token ?? refreshToken,
  };
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  // Required on Vercel so NextAuth trusts the Host / forwarded URL for OAuth redirects.
  trustHost: true,
  secret: process.env.AUTH_SECRET,
  providers: [
    Cognito({
      clientId: process.env.COGNITO_CLIENT_ID!,
      clientSecret: process.env.COGNITO_CLIENT_SECRET!,
      issuer,
      // Hosted UI is picky; use CSRF state only (no PKCE/nonce quirks with Cognito discovery).
      checks: ['state'],
      // Cognito’s token endpoint accepts both; POST avoids some proxy/Basic-auth edge cases.
      client: {
        token_endpoint_auth_method: 'client_secret_post',
      },
    }),
  ],
  pages: {
    signIn: '/login',
    error: '/login',
  },
  callbacks: {
    async jwt({ token, account }) {
      // Initial sign-in — persist tokens from the OAuth response
      if (account) {
        return {
          ...token,
          idToken: account.id_token,
          refreshToken: account.refresh_token,
          expiresAt: account.expires_at,
          error: undefined,
        };
      }

      // Token still valid — return as-is (60s buffer)
      if (token.expiresAt && Date.now() < (token.expiresAt - 60) * 1000) {
        return token;
      }

      // Token expired — attempt refresh
      if (!token.refreshToken) {
        return { ...token, error: 'RefreshTokenMissing' };
      }

      try {
        const refreshed = await refreshAccessToken(token.refreshToken);
        return {
          ...token,
          idToken: refreshed.idToken,
          expiresAt: refreshed.expiresAt,
          refreshToken: refreshed.refreshToken,
          error: undefined,
        };
      } catch {
        return { ...token, error: 'RefreshTokenError' };
      }
    },
    session({ session, token }) {
      session.idToken = token.idToken;
      session.error = token.error;
      return session;
    },
  },
});
