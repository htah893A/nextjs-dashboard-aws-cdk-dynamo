const API_ENDPOINT = process.env.API_ENDPOINT!;
const COGNITO_USER_POOL_ID = process.env.COGNITO_USER_POOL_ID!;
const COGNITO_CLIENT_ID = process.env.COGNITO_CLIENT_ID!;
const COGNITO_USERNAME = process.env.COGNITO_USERNAME!;
const COGNITO_PASSWORD = process.env.COGNITO_PASSWORD!;
const COGNITO_REGION = COGNITO_USER_POOL_ID.split('_')[0];

let cachedToken: string | null = null;
let tokenExpiry = 0;

async function getIdToken(): Promise<string> {
  if (cachedToken && Date.now() < tokenExpiry) {
    return cachedToken;
  }

  const res = await fetch(
    `https://cognito-idp.${COGNITO_REGION}.amazonaws.com/`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
      },
      body: JSON.stringify({
        AuthFlow: 'USER_PASSWORD_AUTH',
        ClientId: COGNITO_CLIENT_ID,
        AuthParameters: {
          USERNAME: COGNITO_USERNAME,
          PASSWORD: COGNITO_PASSWORD,
        },
      }),
      cache: 'no-store',
    },
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Cognito auth failed ${res.status}: ${body}`);
  }

  const data = await res.json();
  cachedToken = data.AuthenticationResult.IdToken;
  // Refresh 5 minutes before actual expiry
  tokenExpiry = Date.now() + (data.AuthenticationResult.ExpiresIn - 300) * 1000;
  return cachedToken!;
}

function clearCachedToken() {
  cachedToken = null;
  tokenExpiry = 0;
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let token = await getIdToken();

  const makeRequest = async (authToken: string) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: authToken,
    };

    return fetch(`${API_ENDPOINT}${path}`, {
      ...init,
      headers: { ...headers, ...init?.headers },
      cache: init?.cache ?? 'no-store',
    });
  };

  let res = await makeRequest(token);

  if (res.status === 401) {
    clearCachedToken();
    token = await getIdToken();
    res = await makeRequest(token);
  }

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API error ${res.status}: ${body}`);
  }

  return res.json();
}
