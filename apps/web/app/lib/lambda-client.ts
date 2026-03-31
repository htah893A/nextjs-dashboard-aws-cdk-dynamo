import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
import { auth } from '@/auth';
import { redirect } from 'next/navigation';

// Use APP_AWS_REGION for Amplify (AWS doesn't allow env vars starting with AWS_)
// Fall back to AWS_REGION for local development
const client = new LambdaClient({ region: process.env.APP_AWS_REGION || process.env.AWS_REGION });

/**
 * Invokes a Lambda function directly from Server Components,
 * bypassing API Gateway. Constructs a synthetic APIGatewayProxyEvent
 * so existing handlers work without modification.
 */
export async function lambdaInvoke<T>(
  functionName: string,
  options?: {
    queryStringParameters?: Record<string, string>;
    pathParameters?: Record<string, string>;
    body?: unknown;
    httpMethod?: string;
  },
): Promise<T> {
  const session = await auth();

  if (!session?.idToken) {
    redirect('/login');
  }

  if (session.error === 'RefreshTokenError' || session.error === 'RefreshTokenMissing') {
    redirect('/login');
  }

  // Build a minimal APIGatewayProxyEvent that existing handlers can parse
  const event = {
    httpMethod: options?.httpMethod ?? 'GET',
    path: '/',
    queryStringParameters: options?.queryStringParameters ?? null,
    pathParameters: options?.pathParameters ?? null,
    body: options?.body ? JSON.stringify(options.body) : null,
    headers: { origin: 'direct-invoke' },
    requestContext: {
      authorizer: {
        claims: decodeIdTokenClaims(session.idToken),
      },
    },
  };

  const command = new InvokeCommand({
    FunctionName: functionName,
    InvocationType: 'RequestResponse',
    Payload: Buffer.from(JSON.stringify(event)),
  });

  const response = await client.send(command);

  if (response.FunctionError) {
    const errorPayload = response.Payload
      ? JSON.parse(Buffer.from(response.Payload).toString())
      : {};
    throw new Error(`Lambda error: ${errorPayload.errorMessage ?? response.FunctionError}`);
  }

  if (!response.Payload) {
    throw new Error('Lambda returned empty payload');
  }

  const gatewayResponse = JSON.parse(Buffer.from(response.Payload).toString());

  if (gatewayResponse.statusCode >= 400) {
    throw new Error(`Lambda returned ${gatewayResponse.statusCode}: ${gatewayResponse.body}`);
  }

  return JSON.parse(gatewayResponse.body) as T;
}

/**
 * Decodes the JWT payload (no verification — Lambda already trusts
 * server-to-server calls, and the token was validated by NextAuth).
 */
function decodeIdTokenClaims(idToken: string): Record<string, string> {
  const payload = idToken.split('.')[1];
  return JSON.parse(Buffer.from(payload, 'base64url').toString());
}
