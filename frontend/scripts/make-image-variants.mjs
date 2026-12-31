// Smaller copies of the public pages' pictures, so a phone does not download
// the desktop file (2026-12-31, SEO checklist: Core Web Vitals).
//
// Writes `<name>-<width>.webp` beside each picture and the list of what exists
// in src/lib/image-variants.json, which lib/responsive-image.ts turns into a
// `srcset`. Run it again after adding or replacing a picture:
//   node scripts/make-image-variants.mjs
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const PUBLIC = join(import.meta.dirname, '..', 'public');
const DIRS = ['vitrine', 'vitrine/possibles-v2', 'galerie', 'avant-apres', 'hero', 'presets'];
const WIDTHS = [480, 640, 800];

const manifest = {};
await Promise.all(
  DIRS.map(async (dir) => {
    const files = readdirSync(join(PUBLIC, dir)).filter(
      // The .jpg twins of the .webp files are not served; presets has only .jpg.
      (f) => (dir === 'presets' ? /\.jpg$/ : /\.webp$/).test(f) && !/-(480|640|800)\.webp$/.test(f),
    );
    for (const file of files) {
      const from = join(PUBLIC, dir, file);
      const { width, height } = await sharp(from).metadata();
      // Close to the original, a copy saves nothing.
      const widths = WIDTHS.filter((w) => w <= width * 0.85);
      for (const w of widths) {
        const to = join(PUBLIC, dir, file.replace(/\.\w+$/, `-${w}.webp`));
        await sharp(from).resize(w).webp({ quality: 76, effort: 6 }).toFile(to);
      }
      manifest[`/${dir}/${file}`] = { w: width, h: height, widths };
    }
  }),
);
writeFileSync(
  join(import.meta.dirname, '..', 'src', 'lib', 'image-variants.json'),
  `${JSON.stringify(Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`,
);
