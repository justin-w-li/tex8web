// Unit tests for js/prerender-rules.mjs and prerender.mjs, run by npm test:
// node --test test/unit/prerender.test.mjs
// The rules prerender.mjs reads from MathJax's CSS, the problems it reports
// when MathJax changes one, its speech cache, and the tab icon it draws.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readRules, tokens, wrappers } from '../../js/prerender-rules.mjs';

const used = [...tokens, ...wrappers, 'mjx-math', 'mjx-script'];
const tag = name => `${name} {\n  display: inline-block;\n  text-align: left;\n}\n`;
const sizes = { s: 70.7, ss: 50, 'ss-s': 75, Tn: 60, sm: 85, lg: 120, Lg: 144, LG: 173, hg: 207, HG: 249 };
const css = [...tokens, ...wrappers].map(tag).join('\n')
  + 'mjx-math {\n  display: inline-block;\n  text-align: left;\n  line-height: 0;\n}\n'
  + 'mjx-script {\n  display: inline-block;\n  padding-right: .05em;\n  padding-left: .033em;\n}\n'
  + Object.entries(sizes).map(([name, percent]) => `mjx-container [size="${name}"] {\n  font-size: ${percent}%;\n}\n`).join('');
const problems = css => readRules(css, used).problems;

test('the values are read from the rules', () => {
  const { sizes: read, padding, problems } = readRules(css.replace('70.7%', '71%').replace('.033em', '.04em'), used);
  assert.deepEqual(problems, []);
  assert.equal(read.s, 0.71);
  assert.equal(read.HG, 2.49);
  assert.equal(readRules(css, used).sizes.s, 0.707);
  assert.deepEqual(padding, { left: 0.04, right: 0.05 });
});
test('a tag with another declaration', () => {
  assert.match(problems(css.replace('mjx-mi {\n', 'mjx-mi {\n  padding: 0;\n'))[0], /^mjx-mi isn't/);
});
test('a tag whose alignment changed', () => {
  assert.match(problems(css.replace('mjx-mo {\n  display: inline-block;\n  text-align: left;', 'mjx-mo {\n  display: inline-block;\n  text-align: center;'))[0], /^mjx-mo isn't/);
});
test('a tag without a rule of its own', () => {
  assert.match(problems(css.replace('mjx-mrow {', 'mjx-mrow, mjx-mfrac {'))[0], /^mjx-mrow isn't/);
});
test('a tag the formulas leave unused may differ', () => {
  assert.deepEqual(readRules(css.replace('mjx-msup {', 'mjx-msup, mjx-mfrac {'), used.filter(name => name !== 'mjx-msup')).problems, []);
});
test('a page without scripts or math needs no rules', () => {
  assert.deepEqual(readRules('', []).problems, []);
});
test('a script with another property', () => {
  assert.match(problems(css.replace('mjx-script {\n', 'mjx-script {\n  margin-left: 1px;\n'))[0], /^mjx-script has margin-left/);
});
test('a script whose padding is not in ems', () => {
  assert.match(problems(css.replace('.05em', '1px'))[0], /padding-right/);
});
test('a missing size', () => {
  assert.match(problems(css.replace('mjx-container [size="Tn"]', 'mjx-container [data-size="Tn"]'))[0], /\[size="Tn"\]/);
});
test('a math that does not line up on the left', () => {
  assert.match(problems(css.replace('line-height: 0', 'line-height: 1'))[0], /^mjx-math isn't/);
});

// the speech cache of prerender.mjs: a page built with the cache is the
// page built without it, and a formula whose MathML changed, by a \def or a
// label elsewhere, is given new speech
const page = body => `<!DOCTYPE html>
<html><head><title>speech</title>
<script data-tex8web-browser='' id='tex8web-config' type='application/json'>{"mathjax": {"loader": {"load": []}, "options": {}, "tex": {"tags": "ams"}, "output": {"font": "mathjax-tex"}}, "tex": {"exscale": 1, "rulethickness": 0.04, "xheight": 0.431, "baselineskip": 1.2, "jot": 0.3, "pt": 0.1, "heads": {}}}</script>
<script id='tex8web-fonts'></script><link href='page.css' rel='stylesheet' />
</head><body>${body}</body></html>`;
const before = page(String.raw`<p>\(\def\f{x}\f + 1\) \(\f\) \(\,\) \(y\)</p>\begin{equation}\label{a}z\end{equation}<p>\(\eqref{a}\)</p>`);
// (\f and \eqref{a}: the same TeX as before, with different math)
const after = page(String.raw`<p>\(\def\f{w}\f + 1\) \(\f\) \(\,\) \(y\)</p>\begin{equation}v\end{equation}\begin{equation}\label{a}z\end{equation}<p>\(\eqref{a}\)</p>`);

test('the speech kept from a build gives the same page, and only what changed is spoken anew', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tex8webspeech'));
  const prerender = (html, cache, mathml = false) => {
    const file = join(dir, 'page.html');
    writeFileSync(file, html);
    writeFileSync(join(dir, 'page.css'), '');
    const env = { ...process.env, TEX8WEB_SPEECH_CACHE: join(dir, cache) };
    delete env.TEX8WEB_MATHML;
    if (mathml) env.TEX8WEB_MATHML = '1';
    const result = spawnSync(process.execPath, [new URL('../../js/prerender.mjs', import.meta.url).pathname, file], { env, encoding: 'utf8', timeout: 60000 });
    assert.equal(result.status, 0, result.stderr);
    return readFileSync(file, 'utf8');
  };
  // (each formula's speech, or hidden for none)
  const speech = html => [...html.matchAll(/<mjx-container [^>]*>/g)]
    .map(([tag]) => tag.match(/aria-label="([^"]*)"/)?.[1] ?? (tag.includes('aria-hidden="true"') ? 'hidden' : 'none'));
  const keys = cache => Object.keys(JSON.parse(readFileSync(join(dir, cache), 'utf8'))).sort();
  try {
    const cold = prerender(before, 'speech.json');
    assert.deepEqual(speech(cold).slice(0, 4), ['x plus 1', 'x', 'hidden', 'y']);
    assert.match(cold, /<script [^>]*data-fonts="fonts\/mathjax\/mjx-tex-zero\.woff2 [^"]*"/);
    // (with assistive MathML: the same speech, cached under the same keys)
    const kept = readFileSync(join(dir, 'speech.json'), 'utf8');
    const mathml = prerender(before, 'speech.json', true);
    assert.match(mathml, /<mjx-assistive-mml/);
    assert.deepEqual(speech(mathml), speech(cold));
    assert.deepEqual(keys('speech.json'), Object.keys(JSON.parse(kept)).sort());
    // (a partly written cache counts as none)
    writeFileSync(join(dir, 'fresh.json'), '{"');
    const changed = prerender(after, 'fresh.json');
    writeFileSync(join(dir, 'partial.json'), kept);
    assert.equal(prerender(after, 'partial.json'), changed);
    // (the cached speech replaced by 'kept', to tell it from the speech rule
    // engine's)
    writeFileSync(join(dir, 'speech.json'), JSON.stringify(Object.fromEntries(Object.keys(JSON.parse(kept)).map(key => [key, 'kept']))));
    const warm = speech(prerender(after, 'speech.json'));
    const fresh = speech(changed);
    assert.deepEqual(warm, ['w plus 1', 'w', 'kept', 'kept', fresh[4], fresh[5], fresh[6]]);
    assert.deepEqual(fresh.slice(0, 4), ['w plus 1', 'w', 'hidden', 'y']);
    assert.notDeepEqual(speech(cold).at(-1), fresh.at(-1));
    // (the cache holds only the formulas of this build)
    assert.deepEqual(keys('speech.json'), keys('fresh.json'));
  } finally {
    rmSync(dir, { recursive: true });
  }
});

// a page of the given body, with its formulas set by prerender.mjs
const typeset = body => {
  const dir = mkdtempSync(join(tmpdir(), 'tex8webmath'));
  try {
    const file = join(dir, 'page.html');
    writeFileSync(file, page(body));
    writeFileSync(join(dir, 'page.css'), '');
    const env = { ...process.env, TEX8WEB_SPEECH_CACHE: join(dir, 'speech.json') };
    const result = spawnSync(process.execPath, [new URL('../../js/prerender.mjs', import.meta.url).pathname, file], { env, encoding: 'utf8', timeout: 60000 });
    assert.equal(result.status, 0, result.stderr);
    return [...readFileSync(file, 'utf8').matchAll(/<mjx-container [^]*?<\/mjx-container>/g)].map(([math]) => math);
  } finally {
    rmSync(dir, { recursive: true });
  }
};

// graphicx's \rotatebox and \scalebox in math, which tex8web.js draws
// only in the forms that preamble.lua passes in a macro: a turn with a key
// other than origin and units, with an origin of other letters, by 90
// degrees, and a scale by 0 show the command's name in red, as MathJax
// shows a command it does not have. A turn by 180 degrees about the
// center is drawn
test('a graphicx box in a form tex8web does not draw shows its name in red', () => {
  const red = typeset(String.raw`<p>\(a \rotatebox[y=0pt]{180}{x} b\) \(a \rotatebox[origin=c,x=1pt]{180}{x}\)
    \(\rotatebox[origin=cz]{180}{x}\) \(\rotatebox{90}{x}\) \(\scalebox{0}{x}\) \(\rotatebox[origin=c]{180}{x}\)</p>`)
    .map(math => /<mjx-mtext style=['"]color: (?:red|light-dark\(red,)/.test(math));
  assert.deepEqual(red, [true, true, true, true, true, false]);
});

// a color value that the Gray or cmyk model of tex8web.js does not take
// gives MathJax's error with the model's name
test('a bad value of a color model is a TeX error', () => {
  const errors = typeset(String.raw`<p>\(\color[Gray]{16} x\) \(\color[cmyk]{0,0,0} x\)</p>`)
    .map(math => math.match(/data-mjx-error="([^"]*)"/)?.[1]);
  assert.deepEqual(errors, ['Invalid color values for the Gray model', 'Invalid color values for the cmyk model']);
});

// the tab icon of a page in Latin Modern Roman with tex8web.css's rules:
// the title's first letter or digit, upper-cased, also after an entity,
// and none for a title whose first letter the font has no glyph for, as a
// title in Chinese
test('the tab icon is the title\'s first letter, upper-cased, and none without its glyph', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tex8webicon'));
  const icon = title => {
    rmSync(join(dir, 'favicon.svg'), { force: true });
    mkdirSync(join(dir, 'fonts'), { recursive: true });
    copyFileSync(new URL('../../fonts/lmroman10-regular.woff2', import.meta.url), join(dir, 'fonts/lmroman10-regular.woff2'));
    writeFileSync(join(dir, 'page.css'), readFileSync(new URL('../../css/tex8web.css', import.meta.url)));
    writeFileSync(join(dir, 'page.html'), page('<p>Text.</p>').replace('<title>speech</title>', `<title>${title}</title>`));
    const env = { ...process.env, TEX8WEB_SPEECH_CACHE: join(dir, 'speech.json') };
    const result = spawnSync(process.execPath, [new URL('../../js/prerender.mjs', import.meta.url).pathname, join(dir, 'page.html')], { env, encoding: 'utf8', timeout: 60000 });
    assert.equal(result.status, 0, result.stderr);
    const linked = readFileSync(join(dir, 'page.html'), 'utf8').includes('<link rel="icon" href="favicon.svg" type="image/svg+xml">');
    const svg = existsSync(join(dir, 'favicon.svg')) ? readFileSync(join(dir, 'favicon.svg'), 'utf8') : null;
    assert.equal(linked, svg !== null, title);
    return svg;
  };
  // (the lowest and highest x and y of the path's points)
  const bounds = svg => {
    const points = [...svg.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(([, x, y]) => [+x, +y]);
    return [0, 1].map(i => [Math.min(...points.map(p => p[i])), Math.max(...points.map(p => p[i]))]);
  };
  try {
    // (H, a capital without overshoot: from 4 to 26, whole pixels at 16
    // and 32 px)
    const [, [hTop, hBottom]] = bounds(icon('H'));
    assert.ok(Math.abs(hTop - 4) < 0.02 && Math.abs(hBottom - 26) < 0.02, `H from y ${hTop} to ${hBottom}`);
    // (Ü and Q, which reach above and below a capital, inside the icon)
    const capital = icon('Ü');
    for (const svg of [capital, icon('Q')]) {
      const [[left, right], [top, bottom]] = bounds(svg);
      assert.ok(left >= 0 && right <= 32 && top >= 0 && bottom <= 32, `${left} ${right} ${top} ${bottom}`);
    }
    assert.equal(icon('zeta'), icon('Zeta'));
    assert.equal(icon('&amp; “&#xFC;ber” notes'), capital);
    assert.equal(icon('北京'), null);
    // (W, wider than 30 units at a capital's size: 30 wide and centered,
    // its ink of 705 font units centered at 15)
    const [[left, right], [top]] = bounds(icon('W'));
    assert.ok(Math.abs(left - 1) < 0.02 && Math.abs(right - 31) < 0.02, `W from x ${left} to ${right}`);
    assert.ok(Math.abs(top - (15 - 705 * 30 / 991 / 2)) < 0.05, `W's top at y ${top}`);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
