import { describe, it, expect } from 'vitest';
import { buildCsp } from './csp';
import { MEDIA_ORIGIN } from '@/app/motion-media';

const base = { nonce: 'test-nonce', isProduction: true, enforce: false } as const;

describe('buildCsp', () => {
  it('reports without enforcing by default, so a wrong policy cannot break the site', () => {
    expect(buildCsp({ ...base }).headerName).toBe('Content-Security-Policy-Report-Only');
  });

  it('enforces only when explicitly asked', () => {
    expect(buildCsp({ ...base, enforce: true }).headerName).toBe('Content-Security-Policy');
  });

  it("carries the request's nonce into script-src", () => {
    expect(buildCsp({ ...base }).policy).toContain("'nonce-test-nonce'");
  });

  it('allows blob: images — the reference preview is an object URL', () => {
    expect(buildCsp({ ...base }).policy).toContain('img-src');
    expect(buildCsp({ ...base }).policy).toMatch(/img-src[^;]*blob:/);
  });

  it('keeps inline styles allowed — style attributes cannot take a nonce', () => {
    expect(buildCsp({ ...base }).policy).toMatch(/style-src[^;]*'unsafe-inline'/);
  });

  it('names no Sentry host when no DSN is configured', () => {
    const policy = buildCsp({ ...base }).policy;
    expect(policy).toMatch(/connect-src 'self' https:\/\/\*\.r2\.cloudflarestorage\.com(;|$)/);
    expect(policy).not.toContain('sentry.io');
  });

  it('allows the Sentry ingest hosts once a DSN is set', () => {
    const policy = buildCsp({ ...base, sentryDsn: 'https://x@y.ingest.sentry.io/1' }).policy;
    expect(policy).toContain('https://*.ingest.sentry.io');
  });

  it('relaxes script-src in development, where Next injects eval-based tooling', () => {
    const policy = buildCsp({ ...base, isProduction: false }).policy;
    expect(policy).toContain("'unsafe-eval'");
    expect(policy).not.toContain('upgrade-insecure-requests');
  });

  it('allows the motion films and their posters from the media origin only', () => {
    const policy = buildCsp({ ...base }).policy;
    expect(MEDIA_ORIGIN).toMatch(/^https:\/\/[a-z0-9.-]+$/);
    expect(policy).toContain(
      `media-src 'self' ${MEDIA_ORIGIN} https://*.r2.cloudflarestorage.com;`,
    );
    expect(policy).toMatch(new RegExp(`img-src [^;]*${MEDIA_ORIGIN.replace(/\./g, '\\.')}`));
    // The only wildcard: the private R2 storage host, read through presigned URLs.
    expect(
      policy.match(/media-src[^;]*/)?.[0].replace('https://*.r2.cloudflarestorage.com', ''),
    ).not.toContain('*');
  });

  it('points violations at the collector route', () => {
    expect(buildCsp({ ...base }).policy).toContain('report-uri /api/csp-report');
  });
});
