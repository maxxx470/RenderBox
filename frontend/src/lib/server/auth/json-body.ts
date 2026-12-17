// The body of a sign-in request (2026-12-16). These routes run before any
// session exists, so they carry no CSRF token: without this check another
// site could post a plain form here and sign a visitor into the attacker's
// own account. A form cannot send `application/json`, and a browser always
// names the site a cross-site request comes from.
import 'server-only';
import type { NextRequest } from 'next/server';

function hostOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).host;
  } catch {
    return null;
  }
}

export async function readSignInBody(req: NextRequest): Promise<unknown> {
  const type = req.headers.get('content-type') ?? '';
  if (!type.toLowerCase().includes('application/json')) return null;
  const origin = req.headers.get('origin');
  if (origin) {
    const ours = [req.headers.get('host'), req.nextUrl.host, hostOf(process.env.APP_URL)];
    const from = hostOf(origin);
    if (!from || !ours.includes(from)) return null;
  }
  return req.json().catch(() => null);
}
