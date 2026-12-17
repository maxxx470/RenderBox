// Who did it from where, for the audit log (logAdminAction's `ip` and
// `userAgent`, which no caller filled in until 2026-12-16).
import 'server-only';

export function auditRequestInfo(headers: Headers): { ip?: string; userAgent?: string } {
  const ip = headers.get('x-forwarded-for')?.split(',')[0]?.trim() || headers.get('x-real-ip');
  const userAgent = headers.get('user-agent')?.slice(0, 300);
  return { ...(ip ? { ip } : {}), ...(userAgent ? { userAgent } : {}) };
}
