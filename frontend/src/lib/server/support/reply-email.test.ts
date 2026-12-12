import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { buildSupportReplyEmail } from './reply-email';

const quoted = [
  { body: 'Bonjour <b>je</b> veux un plan', createdAt: new Date('2026-12-09T13:50:42Z') },
];

describe('buildSupportReplyEmail', () => {
  it('uses the admin subject when given, the default one otherwise', () => {
    expect(
      buildSupportReplyEmail({
        locale: 'fr',
        name: 'Assia',
        subject: 'Votre plan',
        body: 'x',
        quoted,
      }).subject,
    ).toBe('Votre plan');
    expect(
      buildSupportReplyEmail({ locale: 'fr', name: null, body: 'x', quoted: [] }).subject,
    ).toBe('RenderPro a répondu à votre message');
    expect(
      buildSupportReplyEmail({ locale: 'en', name: null, subject: '  ', body: 'x', quoted: [] })
        .subject,
    ).toBe('RenderPro replied to your message');
  });

  it('carries the answer, the quoted message escaped, and the button to the panel', () => {
    const m = buildSupportReplyEmail({
      locale: 'fr',
      name: 'Assia bet allal',
      body: 'Voici la réponse',
      quoted,
    });
    expect(m.html).toContain('Bonjour Assia,');
    expect(m.html).toContain('Voici la réponse');
    expect(m.html).toContain('&lt;b&gt;je&lt;/b&gt;');
    expect(m.html).not.toContain('<b>je</b>');
    expect(m.html).toContain('https://www.renderpro.app/app?messages=1&lang=fr');
    expect(m.html).toContain('Votre message du 9 décembre 2026');
    expect(m.text).toContain('Répondre sur RenderPro');
  });
});
