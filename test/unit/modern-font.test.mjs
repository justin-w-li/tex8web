// Unit test for the tables in js/tex8web.js that give mathjax-modern the
// PDF's \mathbb, \mathcal, \widehat, \widetilde, delimiters, large
// operators, bars, braces, accents over the letters of its dynamic files,
// the italic corrections of math italic and bold italic letters, the kerns
// of cmmi, cmr, and lmr, and the data of the script fonts, run by npm test:
//   node --test test/unit/modern-font.test.mjs
// Each table is made again from MathJax's fonts in node_modules: New
// Computer Modern's double-struck capitals, the TeX font's calligraphic
// and bold calligraphic capitals, the glyphs of its sizes of wide accents,
// delimiters, and large operators, and its pieces of bars and braces, the
// delimiters of both fonts, and the skews of the letters New Computer
// Modern has only in its dynamic files, cmmi10's and cmmib10's italic
// corrections, cmmi10's kerns, and the kerns and italic corrections of
// cmr10 and lmr10, from their TFM files. When MathJax's fonts change, the
// test fails and prints the table to paste into tex8web.js. The script
// fonts' widths, italic corrections, skews, and kerns are checked against
// the TFM files of 5 to 8pt, and fonts/make-math-fonts.py writes them
// again.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const read = path => readFileSync(require.resolve(path), 'utf8');
const source = readFileSync(new URL('../../js/tex8web.js', import.meta.url), 'utf8');

// the object literal that follows a mark in a font's data file, which holds
// only numbers
function literal(text, mark) {
  const from = text.indexOf('{', text.indexOf(mark));
  let depth = 0, to = from;
  do depth += { '{': 1, '}': -1 }[text[to++]] ?? 0; while (depth);
  return Function(`return (${text.slice(from, to)})`)();
}

const number = n => String(n).replace(/^(-?)0\./, '$1.');
// (a string, as the characters a glyph is drawn with, in \u escapes)
const value = n => typeof n === 'string'
  ? `'${[...n].map(c => `\\u${c.codePointAt(0).toString(16).toUpperCase()}`).join('')}'` : number(n);
const entry = (code, [h, d, w, options]) => `0x${code.toString(16).toUpperCase()}: [${[h, d, w].map(number).join(', ')}`
  + (options ? `, {${Object.entries(options).map(([key, n]) => `${key}: ${value(n)}`).join(', ')}}` : '') + ']';
// a table as tex8web.js declares it, two characters a line, or on one line
// with the name when it has two
function table(name, codes, chars) {
  const entries = codes.map(code => entry(code, chars[code]));
  if (entries.length === 2) return `    const ${name} = {${entries.join(', ')}};\n`;
  const lines = [];
  for (let i = 0; i < entries.length; i += 2) lines.push(`      ${entries.slice(i, i + 2).join(', ')},`);
  return `    const ${name} = {\n${lines.join('\n')}\n    };\n`;
}
const capitals = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const check = text => assert.ok(source.includes(text), `js/tex8web.js does not hold this table:\n${text}`);

test("\\mathbb's capitals are New Computer Modern's", () => {
  const data = literal(read('@mathjax/mathjax-newcm-font/cjs/chtml/dynamic/double-struck.js'), "'normal':");
  // (the capitals that Unicode has in Letterlike Symbols)
  const letterlike = { C: 0x2102, H: 0x210D, N: 0x2115, P: 0x2119, Q: 0x211A, R: 0x211D, Z: 0x2124 };
  check(table('doubleStruck', capitals.map((letter, i) => letterlike[letter] ?? 0x1D538 + i), data));
});

test("\\mathcal's capitals are the TeX font's", () => {
  const codes = capitals.map(letter => letter.charCodeAt(0));
  check(table('calligraphic', codes, literal(read('@mathjax/mathjax-tex-font/cjs/chtml/tex-calligraphic.js'), 'exports.texCalligraphic =')));
  check(table('boldCalligraphic', codes, literal(read('@mathjax/mathjax-tex-font/cjs/chtml/tex-calligraphic-bold.js'), 'exports.texCalligraphicBold =')));
});

// a font's delimiters, whose data names a direction
function delimiters(font) {
  const text = read(`@mathjax/mathjax-${font}-font/cjs/chtml/delimiters.js`);
  return Function('Direction_js_1', `return (${text.slice(text.indexOf('{', text.indexOf('exports.delimiters =')),
    text.lastIndexOf('}') + 1)})`)({ V: 'V', H: 'H' });
}
// a call as tex8web.js writes it, wrapped at 112 characters
function call(start, items, end) {
  const lines = [];
  let line = start;
  items.forEach((item, i) => {
    const text = item + (i < items.length - 1 ? ',' : end);
    if (line.trim().length > start.trim().length && line.length + text.length + 1 > 112) {
      lines.push(line.trimEnd());
      line = '      ';
    }
    line += (/[([{]$/.test(line) || line === '      ' ? '' : ' ') + text;
  });
  return [...lines, line].join('\n') + '\n';
}

test("the sizes of the wide accents, delimiters, and large operators are the TeX font's", () => {
  const tex = delimiters('tex'), modern = delimiters('modern');
  // (the braces, which tex8web.js builds from the TeX font's pieces, and
  // √, whose bar is drawn from the font of its sign)
  const skipped = [0x23DE, 0x23DF, 0xFE37, 0xFE38, 0x221A];
  const wide = [0x5E, 0x7E, 0x2C6, 0x2DC, 0x302, 0x303];
  const sized = [], first = [];
  for (const [code, delimiter] of Object.entries(modern)) {
    const other = tex[code];
    if (!delimiter.sizes || !other?.sizes || skipped.includes(Number(code)) || wide.includes(Number(code))) continue;
    if (other.sizes.length > 1) {
      // the five sizes of cmex, in the size variants both fonts name alike
      assert.equal(other.sizes.length, 5);
      assert.equal(other.variants, undefined);
      // (and a glyph for the sizes, the last of schar's)
      assert.ok(!delimiter.schar || delimiter.schar.length === 2);
      sized.push(Number(code));
    } else if (delimiter.sizes.length > 1) first.push(Number(code));
  }
  const hex = code => `0x${code.toString(16).toUpperCase()}`;
  check(call('    take([', sized.map(hex), ']);'));
  check(call('    keep([', first.map(hex), ']);'));
  // the large operators: the TeX font's large characters that are not its
  // delimiters, but ⁄, which TeX does not make larger
  const glyphs = sized.map(code => modern[code].schar?.at(-1) ?? modern[code].c ?? code);
  const texChars = file => literal(read(`@mathjax/mathjax-tex-font/cjs/chtml/${file}.js`), `exports.${file} =`);
  const delimiterCodes = new Set(Object.entries(tex).flatMap(([code, delimiter]) => [Number(code), delimiter.c]));
  const operators = Object.keys(texChars('largeop')).map(Number).filter(code => !delimiterCodes.has(code) && code !== 0x2044);
  const modernLarge = literal(read('@mathjax/mathjax-modern-font/cjs/chtml/largeop.js'), 'exports.largeop =');
  for (const code of operators) assert.ok(modernLarge[code], `mathjax-modern has no large ${hex(code)}`);
  // (but the integrals' italic corrections, which are cmex10's: of its
  // text or display ∫ for ∫, ∬, ∭, and ⨌, and of its ∮ for ∮)
  const cmex = tfm('cmex10'), integrals = { smallop: [0o122, 0o110], largeop: [0o132, 0o111] };
  for (const [name, file, codes] of [['cmexSO', 'smallop', [0x2C6, 0x2DC, ...glyphs, ...operators]],
    ['cmexLO', 'largeop', [0x2C6, 0x2DC, ...glyphs, ...operators]], ['cmexS3', 'size3', [0x2C6, 0x2DC, ...glyphs]],
    ['cmexS4', 'size4', glyphs]]) {
    const chars = texChars(file);
    if (integrals[file]) {
      const [int, oint] = integrals[file].map(position => Math.round(1000 * cmex[position].ic) / 1000);
      for (const code of [0x222B, 0x222C, 0x222D, 0x2A0C]) chars[code][3] = { ...chars[code][3], ic: int };
      chars[0x222E][3] = { ...chars[0x222E][3], ic: oint };
    }
    check(table(name, [...new Set(codes)].sort((x, y) => x - y), chars));
  }
  // the wide accents' sizes; the narrowest, mathjax-modern's own ˆ and ˜,
  // and none of the widest, 1.889em, which cmex has not
  const sizes = code => tex[code].sizes.map(number).join(', ');
  assert.equal(sizes(0x7E), sizes(0x5E));
  assert.equal(tex[0x5E].sizes.at(-1), 1.889);
  check(`    const sizes = [${tex[0x5E].sizes.slice(0, -1).map(number).join(', ')}];\n`);
  const normal = literal(read('@mathjax/mathjax-modern-font/cjs/chtml/normal.js'), 'exports.normal =');
  assert.deepEqual([normal[0x2C6][2], normal[0x2DC][2]], [0.5, 0.5]);
  assert.equal(tex[0x5E].sizes[0], 0.5);
  check('delimiters: {...wide(0x2C6, [0x5E, 0x2C6, 0x302]), ...wide(0x2DC, [0x7E, 0x2DC, 0x303])}');
  check('delimiters[0xFE37] = delimiters[0x23DE];\n    delimiters[0xFE38] = delimiters[0x23DF];');
});

test("the bars are built from the TeX font's pieces, and ‖ is drawn as ∥", () => {
  check(table('barPieces', [0x2223, 0x2225], literal(read('@mathjax/mathjax-tex-font/cjs/chtml/smallop.js'), 'exports.smallop =')));
  const [h, d, w] = literal(read('@mathjax/mathjax-modern-font/cjs/chtml/normal.js'), 'exports.normal =')[0x2225];
  check(`0x2016: [${[h, d, w].map(number).join(', ')}, {c: '\\u2225'}]`);
});

test("the braces are the TeX font's", () => {
  check(table('bracePieces', [0xE150, 0xE151, 0xE152, 0xE153, 0xE154, 0xE155, 0xE156],
    literal(read('@mathjax/mathjax-tex-font/cjs/chtml/size4.js'), 'exports.size4 =')));
  const delimiters = read('@mathjax/mathjax-tex-font/cjs/chtml/delimiters.js');
  for (const code of ['0x23DE', '0x23DF']) {
    const data = delimiters.slice(delimiters.indexOf(`${code}: {`)).match(/^[^}]*\}/)[0];
    const list = key => data.match(new RegExp(`${key}: \\[([^\\]]*)\\]`))[1].split(', ').map(number).join(', ');
    check(`delimiters[${code}] = {dir: Font.defaultDelimiters[${code}].dir, stretch: [${list('stretch')}],\n`
      + `      stretchv: [2, 2, 2, 2], HDW: [${list('HDW')}], hd: [${list('hd')}]};`);
  }
});

// the characters of a font's dynamic files, by variant, but those of the
// files skipped: each file calls the font's dynamicSetup with them
function dynamicChars(font, skip = []) {
  const dir = dirname(require.resolve(`@mathjax/mathjax-${font}-font/cjs/chtml/dynamic/double-struck.js`));
  const chars = {}, add = variants => {
    for (const [variant, some] of Object.entries(variants)) Object.assign(chars[variant] ??= {}, some);
  };
  const DynamicFonts = { AddFontIds: fonts => Object.values(fonts).reduce((all, variants) => add(variants) ?? all, chars) };
  const module = new Proxy({}, { get: () => ({ dynamicSetup: () => {} }) });
  for (const file of readdirSync(dir).filter(file => file.endsWith('.js') && !skip.includes(file)).sort()) {
    Function('require', 'exports', readFileSync(join(dir, file), 'utf8'))(path => path.includes('DynamicFonts') ? DynamicFonts : module, {});
  }
  return chars;
}

// the characters of a font's data that comes with the font, by variant
function staticChars(font) {
  const text = read(`@mathjax/mathjax-${font}-font/cjs/chtml.js`);
  const files = Object.fromEntries([...text.matchAll(/var (\w+) = require\("\.\/chtml\/([\w-]+)\.js"\)/g)].map(m => m.slice(1)));
  const list = text.slice(text.indexOf('defaultChars = {'), text.indexOf('};', text.indexOf('defaultChars = {')));
  return Object.fromEntries([...list.matchAll(/'([\w-]+)': (\w+)\.(\w+)/g)].map(([, variant, module, name]) =>
    [variant, literal(read(`@mathjax/mathjax-${font}-font/cjs/chtml/${files[module]}.js`), `exports.${name} =`)]));
}

test("the letters New Computer Modern has only in its dynamic files have its skews", () => {
  // mathjax-modern's letters, but the calligraphic ones, which tex8web.js
  // replaces; those New Computer Modern's data that comes with tex-chtml.js
  // has are set from it in the browser
  const modern = staticChars('modern');
  delete modern['-tex-calligraphic'];
  delete modern['-tex-bold-calligraphic'];
  for (const [variant, chars] of Object.entries(dynamicChars('modern', ['calligraphic.js']))) {
    Object.assign(modern[variant] ??= {}, chars);
  }
  const loaded = staticChars('newcm'), newcm = dynamicChars('newcm');
  const lines = [];
  for (const [variant, chars] of Object.entries(modern)) {
    const entries = [];
    for (const [n, char] of Object.entries(chars)) {
      const other = !loaded[variant]?.[n] && newcm[variant]?.[n];
      if (!Array.isArray(char) || !Array.isArray(other) || char[2] !== other[2]) continue;
      const { sk = 0, dx = 0 } = other[3] ?? {};
      if ((char[3]?.sk ?? 0) === sk && (char[3]?.dx ?? 0) === dx) continue;
      entries.push(`0x${Number(n).toString(16).toUpperCase()}: ${dx ? `[${number(sk)}, ${number(dx)}]` : number(sk)}`);
    }
    if (!entries.length) continue;
    lines.push(`      ${/^[a-z]+$/.test(variant) ? variant : `'${variant}'`}: {`);
    let line = '';
    for (const text of entries) {
      if (line && line.length + text.length > 108) {
        lines.push(`        ${line},`);
        line = '';
      }
      line += (line ? ', ' : '') + text;
    }
    lines.push(`        ${line},`, '      },');
  }
  check(`    const dynamicSkews = {\n${lines.join('\n')}\n    };\n`);
});

// cmmi's letters and ∂, by position, as Unicode's math italic letters
function cmmiLetters() {
  const letters = {};
  capitals.forEach((letter, i) => { letters[letter.charCodeAt(0)] = 0x1D434 + i; });
  [...'abcdefghijklmnopqrstuvwxyz'].forEach((letter, i) => { letters[letter.charCodeAt(0)] = letter === 'h' ? 0x210E : 0x1D44E + i; });
  [...'ΓΔΘΛΞΠΣΥΦΨΩ'].forEach((letter, i) => { letters[i] = 0x1D6E2 + letter.codePointAt(0) - 0x391; });
  const variants = { 'ϵ': 0x1D716, 'ϑ': 0x1D717, 'ϕ': 0x1D719, 'ϱ': 0x1D71A, 'ϖ': 0x1D71B };
  [...'αβγδϵζηθικλμνξπρστυϕχψωεϑϖϱςφ'].forEach((letter, i) => {
    letters[0o13 + i] = variants[letter] ?? 0x1D6FC + letter.codePointAt(0) - 0x3B1;
  });
  letters[0o100] = 0x1D715;  // ∂
  return letters;
}

test("the math italic letters have cmmi's italic corrections", () => {
  const tfm = execFileSync('kpsewhich', ['cmmi10.tfm'], { encoding: 'utf8' }).trim();
  const ics = {};
  for (const [, char, octal, body] of execFileSync('tftopl', [tfm], { encoding: 'utf8' })
    .matchAll(/\(CHARACTER (?:C (\S)|O (\d+))\n((?:   .*\n)*?)   \)/g)) {
    ics[char ? char.codePointAt(0) : parseInt(octal, 8)] = Math.round(1000 * (/CHARIC R (\S+)\)/.exec(body)?.[1] ?? 0)) / 1000;
  }
  const letters = cmmiLetters();
  const normal = literal(read('@mathjax/mathjax-modern-font/cjs/chtml/normal.js'), 'exports.normal =');
  const entries = Object.entries(letters).sort(([, a], [, b]) => a - b)
    .filter(([position, code]) => (normal[code][3]?.ic ?? 0) !== ics[position])
    .map(([position, code]) => `0x${code.toString(16).toUpperCase()}: ${number(ics[position])}`);
  check(call('    const italicCorrections = {', entries, ',').replace(/,\n$/, ',\n    };\n'));
});

// cmmib's letters and ∂, by position, as Unicode's bold italic letters
// (\bm and \boldsymbol set the capital Greek upright, from cmbx)
function cmmibLetters() {
  const letters = {};
  capitals.forEach((letter, i) => { letters[letter.charCodeAt(0)] = 0x1D468 + i; });
  [...'abcdefghijklmnopqrstuvwxyz'].forEach((letter, i) => { letters[letter.charCodeAt(0)] = 0x1D482 + i; });
  const variants = { 'ϵ': 0x1D750, 'ϑ': 0x1D751, 'ϕ': 0x1D753, 'ϱ': 0x1D754, 'ϖ': 0x1D755 };
  [...'αβγδϵζηθικλμνξπρστυϕχψωεϑϖϱςφ'].forEach((letter, i) => {
    letters[0o13 + i] = variants[letter] ?? 0x1D736 + letter.codePointAt(0) - 0x3B1;
  });
  letters[0o100] = 0x1D74F;  // ∂
  return letters;
}

test("the bold italic letters have cmmib's italic corrections", () => {
  const tfm = execFileSync('kpsewhich', ['cmmib10.tfm'], { encoding: 'utf8' }).trim();
  const ics = {};
  for (const [, char, octal, body] of execFileSync('tftopl', [tfm], { encoding: 'utf8' })
    .matchAll(/\(CHARACTER (?:C (\S)|O (\d+))\n((?:   .*\n)*?)   \)/g)) {
    ics[char ? char.codePointAt(0) : parseInt(octal, 8)] = Math.round(1000 * (/CHARIC R (\S+)\)/.exec(body)?.[1] ?? 0)) / 1000;
  }
  const letters = cmmibLetters();
  const normal = literal(read('@mathjax/mathjax-modern-font/cjs/chtml/normal.js'), 'exports.normal =');
  const entries = Object.entries(letters).sort(([, a], [, b]) => a - b)
    .filter(([position, code]) => (normal[code][3]?.ic ?? 0) !== ics[position])
    .map(([position, code]) => `0x${code.toString(16).toUpperCase()}: ${number(ics[position])}`);
  check(call('    const boldItalicCorrections = {', entries, ',').replace(/,\n$/, ',\n    };\n'));
});

test("the math italic letters and the slash have cmmi's kerns", () => {
  const tfm = execFileSync('kpsewhich', ['cmmi10.tfm'], { encoding: 'utf8' }).trim();
  // cmmi's characters, by position, as the MathML writes them: the letters,
  // the lowercase Greek, and the punctuation (TeX's Greek capitals are
  // cmr's, and the other positions are kerned only with the skew
  // character, which places accents)
  const greek = 'αβγδϵζηθικλμνξπρστυϕχψωεϑϖϱςφ';
  const text = p => /[A-Za-z]/.test(String.fromCharCode(p)) ? String.fromCharCode(p)
    : p >= 0o13 && p < 0o13 + greek.length ? greek[p - 0o13] : { 0o72: '.', 0o73: ',', 0o75: '/' }[p];
  const position = (c, octal) => c ? c.codePointAt(0) : parseInt(octal, 8);
  const entries = [];
  for (const [, char, octal, body] of execFileSync('tftopl', [tfm], { encoding: 'utf8' })
    .matchAll(/\(CHARACTER (?:C (\S)|O (\d+))\n((?:   .*\n)*?)   \)/g)) {
    const first = text(position(char, octal)), kerned = {};
    for (const [, c, o, k] of body.matchAll(/\(KRN (?:C (\S)|O (\d+)) R (\S+)\)/g)) {
      const next = text(position(c, o));
      // (TeX takes the first of two kerns for a pair)
      if (first && next && !(next in kerned)) kerned[next] = Math.round(1000 * k) / 1000;
    }
    const list = Object.entries(kerned).map(([next, k]) => `'${next}': ${number(k)}`);
    if (list.length) entries.push(`'${first}': {${list.join(', ')}}`);
  }
  check(call('    kerns = {', entries, '};'));
});

test("the letters of words have cmr's or lmr's kerns", () => {
  for (const [font, name] of [['cmr10', 'cmrKerns'], ['rm-lmr10', 'lmrKerns']]) {
    const tfm = execFileSync('kpsewhich', [`${font}.tfm`], { encoding: 'utf8' }).trim();
    const letter = (c, octal) => {
      const s = c ?? String.fromCharCode(parseInt(octal, 8));
      return /^[A-Za-z]$/.test(s) ? s : '';
    };
    const entries = [];
    for (const [, char, octal, body] of execFileSync('tftopl', [tfm], { encoding: 'utf8' })
      .matchAll(/\(CHARACTER (?:C (\S)|O (\d+))\n((?:   .*\n)*?)   \)/g)) {
      const first = letter(char, octal), kerned = {};
      for (const [, c, o, k] of body.matchAll(/\(KRN (?:C (\S)|O (\d+)) R (\S+)\)/g)) {
        const next = letter(c, o);
        if (first && next && !(next in kerned)) kerned[next] = Math.round(1000 * k) / 1000;
      }
      const list = Object.entries(kerned).map(([next, k]) => `${next}: ${number(k)}`);
      if (list.length) entries.push(`${first}: {${list.join(', ')}}`);
    }
    check(call(`    const ${name} = {\n     `, entries, ',').replace(/,\n$/, ',\n    };\n'));
  }
});

test("the last letters of operator names have cmr's or lmr's italic corrections", () => {
  // (nameIcs: lmr's table, then cmr's, each of the letters with one)
  const at = source.indexOf('const nameIcs =');
  const [lmr, cmr] = source.slice(at, source.indexOf(';', at)).match(/\{[^}]*\}/g).map(text => Function(`return (${text})`)());
  for (const [font, got] of [['rm-lmr10', lmr], ['cmr10', cmr]]) {
    const ics = {};
    for (const [position, { ic }] of Object.entries(tfm(font))) {
      const letter = String.fromCharCode(position);
      // (r's, 0.0001em in lmr10, rounds to none)
      if (/^[A-Za-z]$/.test(letter) && Math.round(1000 * ic)) ics[letter] = Math.round(1000 * ic) / 1000;
    }
    assert.deepEqual(got, ics, `${font}: nameIcs in js/tex8web.js should be {${Object.entries(ics).map(([c, ic]) => `${c}: ${number(ic)}`).join(', ')}}`);
  }
});

// each position's width, italic correction, and kerns in a TFM file, in em
// (TeX takes the first of two kerns for a pair)
function tfm(font) {
  const pl = execFileSync('tftopl', [execFileSync('kpsewhich', [`${font}.tfm`], { encoding: 'utf8' }).trim()], { encoding: 'utf8' });
  const position = (c, octal) => c ? c.codePointAt(0) : parseInt(octal, 8);
  const chars = {};
  for (const [, char, octal, body] of pl.matchAll(/\(CHARACTER (?:C (\S)|O (\d+))\n((?:   .*\n)*?)   \)/g)) {
    const kerns = {};
    for (const [, c, o, k] of body.matchAll(/\(KRN (?:C (\S)|O (\d+)) R (\S+)\)/g)) kerns[position(c, o)] ??= Number(k);
    chars[position(char, octal)] = { w: Number(/CHARWD R (\S+)\)/.exec(body)[1]), ic: Number(/CHARIC R (\S+)\)/.exec(body)?.[1] ?? 0), kerns };
  }
  return chars;
}

test("scripts have the widths, italic corrections, skews, and kerns of TeX's fonts of their sizes", () => {
  const scriptFonts = literal(source, 'const scriptFonts =');
  // each family's code points, by their position in its TFM files, from
  // runs of hexadecimal code points ('-' for a position left out)
  const runs = (map, first, codes) => codes.split(' ').forEach((code, i) => { if (code !== '-') map[parseInt(code, 16)] = first + i; });
  const mi = Object.fromEntries(Object.entries(cmmiLetters()).map(([position, code]) => [code, Number(position)]));
  runs(mi, 40, '21BC 21BD 21C0 21C1 - - 25B9 25C3');
  runs(mi, 58, '2E 2C 3C 2F 3E 22C6');
  runs(mi, 91, '266D 266E 266F 2323 2322 2113');
  runs(mi, 123, '1D6A4 1D6A5 2118');
  mi[0x131] = mi[0x1D6A4];
  mi[0x237] = mi[0x1D6A5];
  const r = {};
  runs(r, 0, '393 394 398 39B 39E 3A0 3A3 3A5 3A6 3A8 3A9');
  for (const c of '!()+:;=?[]0123456789' + capitals.join('') + 'abcdefghijklmnopqrstuvwxyz') r[c.charCodeAt(0)] = c.charCodeAt(0);
  // (the accents, at the code points of MathJax's accents)
  runs(r, 0x12, '60 B4 2C7 2D8 AF 2DA');
  Object.assign(r, { 0x2C6: 0x5E, 0x2D9: 0x5F, 0x2DC: 0x7E, 0xA8: 0x7F });
  const sy = {};
  runs(sy, 0, '2212 22C5 D7 2217 F7 22C4 B1 2213 2295 2296 2297 2298 2299 25EF 2218 2219 224D 2261 2286 2287 2264 2265 '
    + '2AAF 2AB0 223C 2248 2282 2283 226A 226B 227A 227B 2190 2192 2191 2193 2194 2197 2198 2243 21D0 21D2 21D1 21D3 21D4 '
    + '2196 2199 221D - 221E 2208 220B 25B3 25BD - - 2200 2203 AC 2205 211C 2111 22A4 22A5 2135');
  runs(sy, 91, '222A 2229 228E 2227 2228 22A2 22A3 230A 230B 2308 2309 7B 7D 27E8 27E9 7C - 2195 21D5 5C 2240 - 2A3F '
    + '2207 - 2294 2293 2291 2292 A7 2020 2021 B6 2663 2662 2661 2660');
  sy[0x2223] = sy[0x7C];
  sy[0x2216] = sy[0x5C];
  // (′, ″, ‴, and ⁗: one, two, three, and four primes)
  sy[0x2032] = sy[0x2033] = sy[0x2034] = sy[0x2057] = 0o60;
  const repeats = { 0x2033: 2, 0x2034: 3, 0x2057: 4 };
  const families = { mi: ['lmmi', mi, 0o177], r: ['rm-lmr', r, null], sy: ['lmsy', sy, 0o60] };
  // (tftopl prints the shortest decimal of a value, as 0.8185 for
  // 0.81849956, so a table's thousandth is within half of one of it)
  const round = x => Math.round(x * 1000), near = (got, x) => Math.abs(got - x * 1000) <= 0.501;
  const kerned = ['rm-lmr', 'cmr', 'lmmi'], tens = Object.fromEntries(kerned.map(font => [font, tfm(`${font}10`)]));
  for (let size = 5; size <= 8; size++) {
    for (const [family, [font, positions, skewchar]] of Object.entries(families)) {
      const chars = tfm(`${font}${size}`), codes = scriptFonts.codes[family].split(/\s+/);
      const data = scriptFonts[size][family].split(/\s+/);
      assert.deepEqual(codes.map(code => positions[parseInt(code, 16)] === undefined ? `no position for ${code}` : code), codes);
      const wrong = codes.filter((code, i) => {
        const [w, , , ic = 0, sk = 0] = data[i].split(',').map(Number);
        const tex = chars[positions[parseInt(code, 16)]];
        return !near(w, (repeats[parseInt(code, 16)] ?? 1) * tex.w) || !near(ic, tex.ic) || !near(sk, (tex.kerns[skewchar] ?? 0) - 0.75 * tex.ic);
      });
      assert.deepEqual(wrong, [], `${font}${size}: code points whose width, italic correction, or skew is not TeX's`);
    }
    // (each kern of the 10pt fonts at this size, the same in lmr, cmr, and
    // lmmi)
    const kerns = {};
    for (const font of kerned) {
      const [base, scaled] = [tens[font], tfm(`${font}${size}`)];
      for (const [left, { kerns: row }] of Object.entries(base)) {
        for (const [right, k] of Object.entries(row)) {
          const ks = scaled[left]?.kerns[right];
          if (ks === undefined) continue;
          assert.equal(kerns[round(k)] ??= round(ks), round(ks), `${font}${size}'s kern for ${round(k)}`);
        }
      }
    }
    const want = Object.entries(kerns).sort(([a], [b]) => a - b).map(([k, ks]) => `${k}:${ks}`).join(' ');
    assert.equal(scriptFonts[size].kerns.split(/\s+/).join(' '), want, `the kerns at ${size}pt`);
  }
});
