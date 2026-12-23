// The cut of fonts down to some characters, for prerender.mjs, which cuts
// a page's fonts to its characters, and site.mjs, which cuts them again to
// the characters of several pages. Also a glyph's outline, for the tab
// icon that prerender.mjs draws.
import { createRequire } from 'node:module';
import subsetFont from 'subset-font';

// a font cut down to the characters, a string, as WOFF2. MathJax's fonts
// state their license, the SIL Open Font License, in their names 13 and 14,
// which HarfBuzz drops unless asked.
export const cut = (font, chars) => subsetFont(font, chars, { targetFormat: 'woff2', preserveNameIds: [7, 13, 14] });

// a font read with subset-font's own converter and HarfBuzz
const require = createRequire(createRequire(import.meta.url).resolve('subset-font'));
const harfbuzz = () => import(require.resolve('harfbuzzjs'));
async function open(font) {
  const { Blob, Face } = await harfbuzz();
  return new Face(new Blob(await require('fontverter').convert(font, 'truetype')), 0);
}

// the characters that a font has
export async function characters(font) {
  return [...(await open(font)).collectUnicodes()].map(code => String.fromCodePoint(code));
}

// the glyph of a character's first code point in a font, in font units
// with y up: its SVG path, its ink box, and the font's cap height, from
// OS/2 or else the height of H. Nothing if the font has no glyph for it.
export async function outline(font, character) {
  const { Font, MetricsTag } = await harfbuzz();
  const hb = new Font(await open(font));
  const glyph = hb.nominalGlyph(character.codePointAt(0));
  if (!glyph) return;
  const cap = hb.getMetricPosition(MetricsTag.CAP_HEIGHT) || hb.glyphExtents(hb.nominalGlyph(0x48)).yBearing;
  return { path: hb.glyphToPath(glyph), ink: hb.glyphExtents(glyph), cap };
}
