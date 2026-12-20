// The cut of fonts down to some characters, for prerender.mjs, which cuts
// a page's fonts to its characters, and site.mjs, which cuts them again to
// the characters of several pages.
import { createRequire } from 'node:module';
import subsetFont from 'subset-font';

// a font cut down to the characters, a string, as WOFF2. MathJax's fonts
// state their license, the SIL Open Font License, in their names 13 and 14,
// which HarfBuzz drops unless asked.
export const cut = (font, chars) => subsetFont(font, chars, { targetFormat: 'woff2', preserveNameIds: [7, 13, 14] });

// the characters that a font has, read with subset-font's own converter and
// HarfBuzz
const require = createRequire(createRequire(import.meta.url).resolve('subset-font'));
export async function characters(font) {
  const { Blob, Face } = await import(require.resolve('harfbuzzjs'));
  const face = new Face(new Blob(await require('fontverter').convert(font, 'truetype')), 0);
  return [...face.collectUnicodes()].map(code => String.fromCodePoint(code));
}
