// Every picture a visitor can see on the public pages says what it shows, in
// both languages, and comes in smaller sizes for a phone (2026-12-31).
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GALLERY_IMAGES } from '@/app/exemple/gallery';
import { imageAlt } from './image-alts';
import variants from './image-variants.json';

const PUBLIC = resolve(__dirname, '../../public');
const inFolder = (dir: string) =>
  readdirSync(resolve(PUBLIC, dir))
    .filter((f) => f.endsWith('.webp') && !/-(480|640|800)\.webp$/.test(f))
    .map((f) => `/${dir}/${f}`);

const PICTURES = [
  ...new Set([...GALLERY_IMAGES, ...inFolder('vitrine/possibles-v2'), ...inFolder('hero')]),
];

describe('the public pictures', () => {
  it('each have their own words, in both languages', () => {
    for (const locale of ['fr', 'en'] as const) {
      for (const src of PICTURES) expect(imageAlt(src, locale, ''), src).not.toBe('');
    }
  });

  it('only name smaller sizes that are in /public', () => {
    for (const [src, info] of Object.entries(variants)) {
      expect(existsSync(`${PUBLIC}${src}`), src).toBe(true);
      for (const w of info.widths) {
        const small = src.replace(/\.webp$/, `-${w}.webp`);
        expect(existsSync(`${PUBLIC}${small}`), small).toBe(true);
      }
    }
  });
});
