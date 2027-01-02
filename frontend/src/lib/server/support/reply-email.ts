// The team's answer in /admin/messages also goes out by e-mail (owner,
// 2026-12-12: « les messages que je peux envoyer dans les espaces … puissent
// être reçus par mail », through Resend). The answer stays in the user's
// message panel as before; the e-mail carries the same text, the user's own
// message(s) it answers below it, and a button back to the panel — answering
// happens on the site, so the conversation stays in one place. Language from
// the account's country, like the relances. The subject is the admin's when
// given, otherwise a default one.
import 'server-only';
import type { PrismaClient } from '@prisma/client';
import type { Mailer } from '@/lib/server/email';
import { localeForCountryText } from '@/lib/i18n/geo-locale';
import { SITE_URL } from '@/lib/seo';
import { splitImages } from './images';

export const SUPPORT_SUBJECT_MAX = 150;

type Locale = 'fr' | 'en';

const COPY = {
  fr: {
    subject: 'RenderPro a répondu à votre message',
    hello: 'Bonjour',
    button: 'Répondre sur RenderPro',
    images: (n: number) =>
      n > 1
        ? `📷 ${n} images accompagnent ce message : ouvrez-le sur RenderPro pour les voir.`
        : '📷 Une image accompagne ce message : ouvrez-le sur RenderPro pour la voir.',
    yours: (d: string) => `Votre message du ${d} :`,
    footer:
      'Pour nous répondre, utilisez le bouton ci-dessus : votre réponse arrive directement dans notre messagerie.',
  },
  en: {
    subject: 'RenderPro replied to your message',
    hello: 'Hello',
    button: 'Reply on RenderPro',
    images: (n: number) =>
      n > 1
        ? `📷 ${n} pictures come with this message: open it on RenderPro to see them.`
        : '📷 A picture comes with this message: open it on RenderPro to see it.',
    yours: (d: string) => `Your message of ${d}:`,
    footer: 'To answer us, use the button above: your reply goes straight to our inbox.',
  },
} as const;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function paragraphs(text: string, style: string): string {
  return text
    .split(/\n\s*\n/)
    .map(
      (p) =>
        `<p style="${style}">${escapeHtml(p.trim())
          .replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:#2948FC">$1</a>')
          .replace(/\n/g, '<br>')}</p>`,
    )
    .join('');
}

function day(d: Date, locale: Locale): string {
  return d.toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export interface SupportReplyEmailInput {
  locale: Locale;
  name: string | null;
  subject?: string | null | undefined;
  body: string;
  quoted: { body: string; createdAt: Date }[];
}

export function buildSupportReplyEmail(input: SupportReplyEmailInput) {
  const c = COPY[input.locale];
  const subject = input.subject?.trim() || c.subject;
  const link = `${SITE_URL}/app?messages=1&lang=${input.locale}`;
  const first = input.name?.trim().split(/\s+/)[0];
  const hello = first ? `${c.hello} ${first},` : `${c.hello},`;

  const quotedHtml = input.quoted
    .map(
      (q) =>
        `<div style="margin:0 0 12px;padding:10px 14px;border-left:3px solid #DEDEE8;color:#6B6878">` +
        `<p style="margin:0 0 6px;font-size:12px">${escapeHtml(c.yours(day(q.createdAt, input.locale)))}</p>` +
        paragraphs(q.body, 'margin:0 0 6px;font-size:14px') +
        `</div>`,
    )
    .join('');

  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#17161F;max-width:560px">` +
    `<p style="margin:0 0 14px">${escapeHtml(hello)}</p>` +
    paragraphs(input.body, 'margin:0 0 14px') +
    `<p style="margin:22px 0"><a href="${link}" style="display:inline-block;background:#2948FC;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px">${c.button}</a></p>` +
    quotedHtml +
    `<p style="margin:18px 0 0;font-size:12px;color:#8A8896">${c.footer}</p>` +
    `</div>`;

  const text = [
    hello,
    '',
    input.body,
    '',
    `${c.button} : ${link}`,
    ...input.quoted.flatMap((q) => ['', c.yours(day(q.createdAt, input.locale)), q.body]),
    '',
    c.footer,
  ].join('\n');

  return { subject, html, text };
}

/**
 * Sends one team answer by e-mail: the account's own address, the user's
 * messages since the team's previous answer quoted below. Returns false when
 * the account is gone or has no address; throws when the send itself fails.
 */
export async function emailSupportReply(
  prisma: PrismaClient,
  mailer: Mailer,
  input: { userId: string; messageId: string; subject?: string | null | undefined },
): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { email: true, name: true, country: true, deletedAt: true },
  });
  if (!user || user.deletedAt || !user.email) return false;
  const reply = await prisma.supportMessage.findUnique({
    where: { id: input.messageId },
    select: { body: true, createdAt: true },
  });
  if (!reply) return false;
  const previous = await prisma.supportMessage.findFirst({
    where: { userId: input.userId, fromAdmin: true, createdAt: { lt: reply.createdAt } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  const quoted = await prisma.supportMessage.findMany({
    where: {
      userId: input.userId,
      fromAdmin: false,
      createdAt: { lt: reply.createdAt, ...(previous ? { gt: previous.createdAt } : {}) },
    },
    orderBy: { createdAt: 'asc' },
    take: 5,
    select: { body: true, createdAt: true },
  });
  const locale = localeForCountryText(user.country) as Locale;
  const lang: Locale = locale === 'fr' ? 'fr' : 'en';
  const { body: text, stored } = splitImages({ body: reply.body, fromAdmin: true });
  const mail = buildSupportReplyEmail({
    locale: lang,
    name: user.name,
    subject: input.subject,
    body: [text, stored.length > 0 ? COPY[lang].images(stored.length) : '']
      .filter(Boolean)
      .join('\n\n'),
    quoted: quoted ?? [],
  });
  await mailer.send({ to: user.email, ...mail });
  return true;
}
