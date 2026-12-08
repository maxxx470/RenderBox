'use client';

// « Envoyer un e-mail » on a user's file (2026-12-08, owner: « quand je clique
// sur un utilisateur dans l'espace admin, il y ait une partie où je peux lui
// lancer un mail »). Sent by the site through Resend, from EMAIL_FROM — so the
// customer receives it from RenderPro — to the account's own address only
// (POST /api/admin/users/[id]/email, audited `user.email_send`).
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';

export function EmailUserCard({
  userId,
  email,
  locale,
}: {
  userId: string;
  email: string;
  locale: string;
}) {
  const en = locale === 'en';
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; msg: string } | null>(null);

  const ready = subject.trim().length >= 3 && text.trim().length >= 10 && !busy;

  async function send() {
    if (!ready) return;
    const ok = window.confirm(
      en ? `Send this e-mail to ${email}?` : `Envoyer cet e-mail à ${email} ?`,
    );
    if (!ok) return;
    setBusy(true);
    setNote(null);
    try {
      await api(`/api/admin/users/${userId}/email`, {
        method: 'POST',
        body: { subject: subject.trim(), text: text.trim() },
      });
      setNote({ ok: true, msg: en ? `Sent to ${email}.` : `Envoyé à ${email}.` });
      setSubject('');
      setText('');
    } catch (err) {
      const code = err instanceof ApiError ? err.code : null;
      setNote({
        ok: false,
        msg:
          code === 'MAILER_NOT_CONFIGURED'
            ? en
              ? 'Resend is not configured on the server.'
              : "Resend n'est pas configuré sur le serveur."
            : (en ? 'The e-mail could not be sent' : "L'e-mail n'a pas pu partir") +
              (code
                ? ` (${code}${err instanceof ApiError && err.body.message ? ` : ${String(err.body.message)}` : ''})`
                : '') +
              '.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mb-3.5 rounded-[14px] bg-white p-4.5">
      <h2 className="mb-1 text-[13px] font-semibold text-[#17161F]">
        {en ? 'Send an e-mail' : 'Envoyer un e-mail'}
      </h2>
      <p className="mb-3 text-[12px] text-[#6B6878]">
        {en ? `From RenderPro, to ${email}.` : `De la part de RenderPro, à ${email}.`}
      </p>
      <input
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
        maxLength={150}
        placeholder={en ? 'Subject' : 'Objet'}
        className="mb-2 w-full rounded-lg border border-[#DEDEE8] px-3 py-2 text-[13px] text-[#17161F] outline-none focus:border-[#2948FC]"
      />
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={5000}
        rows={7}
        placeholder={en ? 'Message' : 'Message'}
        className="mb-2.5 w-full resize-y rounded-lg border border-[#DEDEE8] px-3 py-2 text-[13px] leading-relaxed text-[#17161F] outline-none focus:border-[#2948FC]"
      />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void send()}
          disabled={!ready}
          className="rounded-xl bg-gradient-to-br from-[#435CFE] via-[#2948FC] to-[#1E36D6] px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50"
        >
          {busy ? (en ? 'Sending…' : 'Envoi…') : en ? 'Send' : 'Envoyer'}
        </button>
        {note ? (
          <span className={`text-[12.5px] ${note.ok ? 'text-[#1E7A3D]' : 'text-[#E5484D]'}`}>
            {note.msg}
          </span>
        ) : null}
      </div>
    </section>
  );
}
