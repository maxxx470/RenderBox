import { describe, expect, it } from 'vitest';
import { safeNextPath } from './safe-next';

describe('safeNextPath', () => {
  it('keeps a path of the site, its query and its anchor', () => {
    expect(safeNextPath('/app/images?type=a#b', '/app')).toBe('/app/images?type=a#b');
  });
  it.each([
    'https://evil.com',
    '//evil.com',
    '/\\evil.com',
    '/\t/evil.com',
    '/\n/evil.com',
    '/\r\\evil.com',
    '/.//evil.com',
    'javascript:alert(1)',
    '',
    undefined,
  ])('falls back on %j', (raw) => {
    expect(safeNextPath(raw, '/app')).toBe('/app');
  });
});
