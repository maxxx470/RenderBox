// The onboarding's country is free text, so one country comes in several
// spellings (« Myanmar », « myanmar », « Myanmar (Burma) »). For the admin
// figures each spelling is brought back to its ISO code; the page names it
// in the reader's language.
import 'server-only';

/** Lower case, no accent, no parenthesis, letters only. */
function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/&/g, 'and')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

const ALIASES: Record<string, string> = {
  birmanie: 'MM',
  burma: 'MM',
  ivorycoast: 'CI',
  cotedivoir: 'CI',
  rdc: 'CD',
  drc: 'CD',
  republiquedemocratiqueducongo: 'CD',
  democraticrepublicofthecongo: 'CD',
  congobrazzaville: 'CG',
  republiqueducongo: 'CG',
  congo: 'CG',
  capvert: 'CV',
  caboverde: 'CV',
  usa: 'US',
  us: 'US',
  etatsunisdamerique: 'US',
  unitedstatesofamerica: 'US',
  uk: 'GB',
  england: 'GB',
  angleterre: 'GB',
  uae: 'AE',
  turkey: 'TR',
  tchequie: 'CZ',
  czechrepublic: 'CZ',
};

let index: Map<string, string> | null = null;

function names(): Map<string, string> {
  if (index) return index;
  const map = new Map<string, string>();
  const langs = ['fr', 'en', 'es', 'pt'].map(
    (l) => new Intl.DisplayNames([l], { type: 'region', fallback: 'none' }),
  );
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      // Withdrawn codes (BU → MM) are named by their successor.
      if (new Intl.Locale(`und-${code}`).region !== code) continue;
      for (const l of langs) {
        const name = l.of(code);
        if (name && !map.has(fold(name))) map.set(fold(name), code);
      }
    }
  }
  for (const [k, v] of Object.entries(ALIASES)) map.set(k, v);
  return (index = map);
}

/** ISO code when the country is recognised, else the text as typed. */
export function countryKey(raw: string): string {
  return names().get(fold(raw)) ?? raw.trim();
}
