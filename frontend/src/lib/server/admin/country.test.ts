import { describe, it, expect } from 'vitest';
import { countryKey } from './country';

describe('countryKey', () => {
  it('brings every spelling of a country to one code', () => {
    for (const s of ['Myanmar', ' myanmar ', 'Myanmar (Burma)', 'Birmanie', 'Burma'])
      expect(countryKey(s)).toBe('MM');
    for (const s of ['Côte d’Ivoire', "cote d'ivoire", 'Ivory Coast'])
      expect(countryKey(s)).toBe('CI');
    expect(countryKey('Uganda')).toBe(countryKey('Ouganda'));
    expect(countryKey('Cameroon')).toBe('CM');
    expect(countryKey('Niger')).not.toBe(countryKey('Nigeria'));
    expect(countryKey('RDC')).not.toBe(countryKey('Congo'));
  });

  it('keeps what it does not know', () => {
    expect(countryKey(' Atlantide ')).toBe('Atlantide');
  });
});
