import { auth } from '@/auth';
import { redirect } from 'next/navigation';

const API_ENDPOINT = process.env.API_ENDPOINT!;

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const session = await auth();

  if (!session?.idToken) {
    redirect('/login');
  }

  if (session.error === 'RefreshTokenError' || session.error === 'RefreshTokenMissing') {
    redirect('/login');
  }

  const res = await fetch(`${API_ENDPOINT}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: session.idToken,
      ...init?.headers,
    },
    cache: init?.cache ?? 'no-store',
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API error ${res.status}: ${body}`);
  }

  return res.json();
}
