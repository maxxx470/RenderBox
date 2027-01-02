// The countries offered for the phone on the checkout details form, mobile-
// money West/Central Africa first, with their dial codes. Shared by the form
// (PlanCheckout.tsx) and the checkout route, which sends Maketou the phone in
// international form (+228…).

export const PHONE_COUNTRIES: readonly { code: string; dial: string }[] = [
  { code: 'TG', dial: '228' },
  { code: 'BJ', dial: '229' },
  { code: 'CI', dial: '225' },
  { code: 'SN', dial: '221' },
  { code: 'BF', dial: '226' },
  { code: 'ML', dial: '223' },
  { code: 'NE', dial: '227' },
  { code: 'CM', dial: '237' },
  { code: 'GA', dial: '241' },
  { code: 'CG', dial: '242' },
  { code: 'CD', dial: '243' },
  { code: 'GN', dial: '224' },
  { code: 'TD', dial: '235' },
  { code: 'MG', dial: '261' },
  { code: 'CF', dial: '236' },
  { code: 'MA', dial: '212' },
  { code: 'GW', dial: '245' },
  { code: 'GM', dial: '220' },
  { code: 'ET', dial: '251' },
  { code: 'LS', dial: '266' },
  { code: 'ZA', dial: '27' },
  { code: 'FR', dial: '33' },
  { code: 'BE', dial: '32' },
  { code: 'CH', dial: '41' },
  { code: 'CA', dial: '1' },
  { code: 'US', dial: '1' },
];

export function dialCodeFor(country: string): string | null {
  return PHONE_COUNTRIES.find((c) => c.code === country.toUpperCase())?.dial ?? null;
}

/** Digits only, with the country's dial code removed when it was typed
 *  in international form (+228… or 00228…). */
export function localPhone(raw: string, country: string): string {
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D+/g, '');
  const international = trimmed.startsWith('+') || trimmed.startsWith('00');
  if (trimmed.startsWith('00')) digits = digits.slice(2);
  const dial = dialCodeFor(country);
  if (international && dial && digits.startsWith(dial)) digits = digits.slice(dial.length);
  return digits;
}

/** « +22890123456 » from local digits and a country, or null when the
 *  phone is too short or the country's dial code is unknown. */
export function internationalPhone(localDigits: string, country: string): string | null {
  const digits = localDigits.replace(/\D+/g, '');
  const dial = dialCodeFor(country);
  if (!dial || digits.length < 6) return null;
  return `+${dial}${digits}`;
}
