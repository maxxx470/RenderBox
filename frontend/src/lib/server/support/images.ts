// Pictures in the team's answers (2027-01-02, owner: « activer l'envoi
// d'images dans l'espace admin »). No column of their own: a picture's stored
// address (an `r2:` marker or a Blob URL, never shown to a client) sits at the
// end of the answer's text between two private marks, and every read takes it
// out again. Only the team's messages are read this way — the same characters
// typed by a user stay plain text.

/** Pictures one answer may carry. */
export const SUPPORT_MAX_IMAGES = 3;

const MARK = /\n?\[\[rp-image:([^\]\s]+)\]\]/g;

export function withImages(body: string, stored: readonly string[]): string {
  return stored.reduce((text, s) => `${text}\n[[rp-image:${s}]]`, body);
}

export function splitImages(m: { body: string; fromAdmin: boolean }): {
  body: string;
  stored: string[];
} {
  if (!m.fromAdmin) return { body: m.body, stored: [] };
  return {
    body: m.body.replace(MARK, '').trim(),
    stored: [...m.body.matchAll(MARK)].map((x) => x[1]!),
  };
}
