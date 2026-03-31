import AcmeLogo from '@/app/ui/acme-logo';
import LoginForm from '@/app/ui/login-form';
import { Suspense } from 'react';

function authErrorMessage(code: string | undefined): string | null {
  if (!code) return null;
  const map: Record<string, string> = {
    Configuration:
      'Auth configuration error — check AUTH_SECRET, AUTH_URL, and Cognito env vars in Vercel.',
    AccessDenied: 'Access was denied.',
    Verification: 'The verification token has expired or was invalid.',
    OAuthSignin: 'Could not start sign-in with Cognito.',
    OAuthCallback:
      'Cognito sign-in failed after redirect — check callback URL in Cognito matches this site, and COGNITO_CLIENT_ID / secret.',
    OAuthCreateAccount: 'Could not create account from Cognito profile.',
    EmailCreateAccount: 'Could not create account from email.',
    Callback: 'Callback error — try again or contact support.',
    OAuthAccountNotLinked:
      'This email is already linked to another sign-in method.',
    SessionRequired: 'You must be signed in to view this page.',
    Default: 'Sign-in failed. Try again.',
  };
  return map[code] ?? `${map.Default} (${code})`;
}

export default async function LoginPage(props: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error: errorCode } = await props.searchParams;
  const errorMessage = authErrorMessage(errorCode);

  return (
    <main className="flex items-center justify-center md:h-screen">
      <div className="relative mx-auto flex w-full max-w-[400px] flex-col space-y-2.5 p-4 md:-mt-32">
        <div className="flex h-20 w-full items-end rounded-lg bg-blue-500 p-3 md:h-36">
          <div className="w-32 text-white md:w-36">
            <AcmeLogo />
          </div>
        </div>
        {errorMessage ? (
          <div
            role="alert"
            className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {errorMessage}
          </div>
        ) : null}
        <Suspense>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}
