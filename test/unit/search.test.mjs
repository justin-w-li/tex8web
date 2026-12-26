// Unit tests for js/tex8web-search.js, the search's part that needs no
// page, run by npm test:
//   node --test test/unit/search.test.mjs
// The folding of drawn forms that are one, the joins of a formula's line,
// and the reader of typed TeX, against tables. The reader is also checked
// against MathJax: each spelling of the tables, and each inline formula
// of the documents in test/fixtures/, is typeset by MathJax in Node and
// read by mathText() of js/tex8web-page.js, whose line must be the
// reader's line once both are folded (lineFolded). A formula that uses a
// macro its document defines, or that MathJax cannot typeset, is left out.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const context = vm.createContext({ Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 } });
const S = vm.runInContext(`${read('../../js/tex8web-search.js')}\ntex8webSearch;`, context);
// mathText, the page's reader of a typeset formula, alone
const page = read('../../js/tex8web-page.js');
const from = page.indexOf('  const mathText = (() => {'), to = page.indexOf('\n  })();\n', from) + 7;
const mathText = vm.runInContext(`${page.slice(from, to)}\nmathText;`, context);
const folded = tex => S.lineFolded(S.texLine(tex) ?? '');

test('folding', () => {
  for (const [typed, expected] of [
    ['∣', '|'], ['⋯', '…'], ['\u0304', '\u0305'], ['∥', '‖'], ['⟶', '→'], ['⟺', '⇔'], ['ß', 'ss'], ['ẞ', 'ss'],
    ['−', '-'], ['’', "'"], ['“', '"'], ['𝑥', 'x'], ['𝚺', 'σ'], ['ϵ', 'ε'], ['ℓ', 'ℓ'], ['≠', '≠'], ['é', 'e'],
  ]) assert.equal(S.fold(typed), expected, typed);
  assert.equal(S.folded(' Straße  Ünder\n'), 'strasse under');
  assert.equal(S.symbol('Σ'), 'Σ');
  assert.equal(S.symbol('𝛴'), 'Σ');
  assert.equal(S.symbol('σ'), 'σ');
});

test('the TeX names a typed word stands for', () => {
  assert.equal(S.symbolOf('sigma'), 'σ');
  assert.equal(S.symbolOf('Sigma'), 'Σ');
  assert.equal(S.symbolOf('\\in'), '∈');
  // (a word that names a symbol and no letter finds words only)
  assert.equal(S.symbolOf('in'), undefined);
  assert.equal(S.symbolOf('\\AA'), undefined);
  // (a symbol drawn as one that folds to ASCII is still named)
  assert.equal(S.symbolOf('\\mid'), '|');
  assert.equal(folded('P(A\\mid B)'), 'p(a|b)');
});

test("a formula's line joins", () => {
  for (const [line, expected] of [
    ['x^{\u0302}', 'x\u0302'],
    ['β_1^{\u0302}', 'β\u0302_1'],
    ['(ab)^{\u0303}', '(ab)\u0303'],
    ['x^⊤y', 'x^ty'],
    ['x^{a⊺}', 'x^{at}'],
    ['⊤', '⊤'],
    ['x_⊤', 'x_⊤'],
  ]) assert.equal(S.joinLine(line), expected, line);
});

// [TeX, the line mathText writes for MathJax's formula]
const spellings = [
  ['f(\\hat x)', 'f(x̂)'],
  ['f(\\hat{x})', 'f(x̂)'],
  ['\\frac12', '1/2'],
  ['\\left( x \\right)', '(x)'],
  ['\\operatorname{Var}', 'Var'],
  ['\\le', '≤'],
  ['\\leq', '≤'],
  ['\\frac{1}{2}', '1/2'],
  ['\\frac12 x', '(1/2)x'],
  ['\\frac12+x', '1/2+x'],
  ['\\frac{a+b}{c+d}', '(a+b)/(c+d)'],
  ['\\frac1n\\sum_{i=1}^n X_i', '(1/n)∑_{i=1}^n X_i'],
  ['\\dfrac{x}{y}', 'x/y'],
  ['\\tfrac{\\partial f}{\\partial x}', '∂f/∂x'],
  ['\\sqrt2', '√2'],
  ['\\sqrt{x+1}', '√(x+1)'],
  ['\\sqrt[3]{x}', '∛x'],
  ['\\sqrt[n]{x}', '^n√x'],
  ['\\sqrt{n}(\\bar X-\\mu)', '(√n)(X̄-μ)'],
  ['x^2', 'x^2'],
  ['x^{2}', 'x^2'],
  ['x_{ij}', 'x_{ij}'],
  ['x_i^2', 'x_i^2'],
  ['x^2_i', 'x_i^2'],
  ["f'(x)", 'f′(x)'],
  ["f''", 'f″'],
  ['\\frac{x^3}{3}\\Big|_0^1', '(x^3/3)|_0^1'],
  ['\\left| x^2 \\right|', '|x^2|'],
  ['\\mathcal{NP}', 'NP'],
  ['\\mathrm{Hf_2}', 'Hf_2'],
  ['\\text{caf\\\'e}', 'cafe\u0301'],
  ['\\genfrac{}{}{1pt}{}{a}{b}', 'a/b'],
  ['e^{-x^2}', 'e^{-x^2}'],
  ['(ab)^2', '(ab)^2'],
  ['\\sigma^2', 'σ^2'],
  ['\\hat\\beta', 'β̂'],
  ['\\hat{\\beta}_1', 'β̂_1'],
  ['\\hat{\\beta_1}', 'β̂_1'],
  ['\\bar{x}', 'x̄'],
  ['\\overline{AB}', 'A̅B̅'],
  ['\\vec v', 'v⃗'],
  ['\\tilde{y}', 'y\u0303'],
  ['\\dot x', 'x\u0307'],
  ['\\mathbb{E}[X]', '𝔼[X]'],
  ['\\mathbb E[X]', '𝔼[X]'],
  ['\\mathrm{d}x', 'dx'],
  ['\\mathrm{Var}(X)', 'Var(X)'],
  ['\\operatorname{Cov}(X,Y)', 'Cov(X,Y)'],
  ['\\text{for all } x', 'for all x'],
  ['\\log x', 'log x'],
  ['\\sin(x)', 'sin(x)'],
  ['\\exp(-t)', 'exp(-t)'],
  ['\\max_i x_i', 'max_i x_i'],
  ['\\lim_{n\\to\\infty} a_n', 'lim_{n→∞} a_n'],
  ['\\sum_{i=1}^n x_i', '∑_{i=1}^n x_i'],
  ['\\int_0^1 f(x)\\,dx', '∫_0^1 f(x)dx'],
  ['\\left\\| x \\right\\|', '‖x‖'],
  ['\\|x\\|', '‖x‖'],
  ['\\big( x \\big)', '(x)'],
  ['\\Bigl[ a \\Bigr]', '[a]'],
  ['\\{ x : x > 0 \\}', '{x:x>0}'],
  ['\\lvert x \\rvert', '|x|'],
  ['|x|^2', '|x|^2'],
  ['P(A \\mid B)', 'P(A∣B)'],
  ['a \\cdot b', 'a⋅b'],
  ['a \\times b', 'a×b'],
  ['x \\in A', 'x∈A'],
  ['A \\subseteq B', 'A⊆B'],
  ['x \\neq y', 'x≠y'],
  ['x \\not= y', 'x≠y'],
  ['f \\colon X \\to Y', 'f:X→Y'],
  ['\\ldots', '…'],
  ['a_1, \\dots, a_n', 'a_1,…,a_n'],
  ['a_1 + \\dots + a_n', 'a_1+⋯+a_n'],
  ['X^\\top', 'X^⊤'],
  ['\\binom{n}{k}', '(n k)'],
  ['{n \\choose k}', '(n k)'],
  ['\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', '(a b; c d)'],
  ['\\alpha + \\beta', 'α+β'],
  ['\\Gamma(n)', 'Γ(n)'],
  ['n!', 'n!'],
  ['x \\quad y', 'x y'],
  ['x\\;y', 'xy'],
  ['\\displaystyle\\sum_i x_i', '∑_i x_i'],
  ['{x}', 'x'],
  ['a \\bmod b', 'a mod b'],
  ['x := y', 'x:=y'],
  ['\\overleftarrow{AB}', '(AB)^←'],
  ['\\overrightarrow{AB}', '(AB)⃗'],
  ['\\prescript{14}{6}{C}', '_6^{14}C'],
  ['\\text{a---b and c--d}', 'a—b and c–d'],
  ['\\text{see \\ensuremath{x^2}}', 'see x^2'],
  ['\\textcolor[HTML]{3366CC}{h}', 'h'],
  ['\\mathclap{x} + \\hfill y', 'x+y'],
  ['\\begin{array}{c} a \\\\[2pt] \\hline b \\end{array}', 'a; b'],
  ['\\boxed{\\frac{a}{b}}', 'a/b'],
  ['\\boxed{x=\\sqrt2}', 'x=√2'],
  ['\\rlap{\\sqrt2}', '√2'],
  ['A \\not\\subset B', 'A⊄B'],
  ['x \\not\\le y', 'x≰y'],
  ['a \\not\\equiv b', 'a≢b'],
  ['a \\not\\mid b', 'a∤b'],
  ['x \\not\\approx y', 'x≉y'],
  ['a \\not< b', 'a≮b'],
  ['x \\not\\in A', 'x∉A'],
  ['\\text{$x$ is}', 'x is'],
  ['\\fbox{$x^2$}', 'x^2'],
  ['\\dddot x', 'x^{\u20DB}'],
];

test('the reader of typed TeX', () => {
  for (const [tex, expected] of spellings) assert.equal(S.texLine(tex), expected, tex);
  // (nothing to show, or a script typed twice)
  for (const tex of ['', '   ', '{}', '\\,', 'x^2^3', 'x__1']) assert.equal(S.texLine(tex), null, tex);
  // (typed half way)
  assert.equal(S.texLine('\\frac{1}{'), '1/');
  assert.equal(S.texLine('\\left( x'), '(x');
  assert.equal(S.texLine('\\sqrt'), '√');
});

// Drawn forms that are one: either spelling's line, typed or drawn by
// MathJax, is the other's once folded. These stay apart.
const pairs = [
  ['\\hat x', '\\widehat x'],
  ['\\hat{\\beta}_1', '\\widehat{\\beta}_1'],
  ['\\tilde x', '\\widetilde x'],
  ['a|b', 'a \\mid b'],
  ['X^T', 'X^\\top'],
  ['X^T', 'X^\\intercal'],
  ['a_1,\\ldots,a_n', 'a_1,\\cdots,a_n'],
  ['\\bar x', '\\overline x'],
  ['\\|x\\|', '\\Vert x\\Vert'],
  ['a \\parallel b', 'a \\| b'],
  ['x \\to y', 'x \\longrightarrow y'],
  ['A \\iff B', 'A \\Leftrightarrow B'],
];
const apart = [['x \\cdot y', 'xy'], ['a+b', 'b+a']];

test('spellings that find each other', () => {
  for (const [a, b] of pairs) assert.equal(folded(a), folded(b), `${a} and ${b}`);
  for (const [a, b] of apart) assert.notEqual(folded(a), folded(b), `${a} and ${b}`);
});

// MathJax in Node, configured by tex8web.js as js/prerender.mjs has it
// configure a page of Latin Modern with amsmath, at sizes of a 10pt
// document
let mathjax;
const typeset = async tex => {
  if (!mathjax) {
    vm.runInThisContext(read('../../js/tex8web.js'));
    const config = globalThis.tex8web({
      loader: { load: ['[tex]/mathtools'] }, options: {},
      tex: { tags: 'none', packages: { '[+]': ['mathtools', 'tex8web-amsmath'] } },
      output: { font: 'mathjax-modern', matchFontHeight: false },
    }, { exscale: 1, script: 0.7, scriptscript: 0.5, scriptfont: 7, scriptscriptfont: 5, rulethickness: 0.04,
      scriptrulethickness: 0.04, scriptscriptrulethickness: 0.04, xheight: 0.431, scriptquad: 1.4, baselineskip: 1.2,
      jot: 0.3, arraycolsep: 0.5, pt: 0.1, heads: {}, textwidth: 34.5, columnwidth: 34.5, rem: 1, mathrm: 'lmr', textrm: 'lmr' }, {});
    config.loader.load = config.loader.load.concat('adaptors/liteDOM');
    config.loader.paths = { mathjax: 'mathjax', 'tex8web-fonts': new URL('../../fonts', import.meta.url).pathname };
    config.loader.require = require;
    config.loader.ready = () => {
      delete MathJax.config.options.menuOptions;
      MathJax.loader.defaultReady();
    };
    Object.assign(config.options, { enableEnrichment: false, enableSpeech: false, enableBraille: false });
    // (the parts of wide math, which need the page's sizes)
    delete config.options.renderActions.tex8webWide;
    config.startup.typeset = false;
    config.startup.document = '<html><body></body></html>';
    globalThis.MathJax = config;
    require('mathjax/tex-chtml.js');
    await MathJax.startup.promise;
    mathjax = MathJax.startup.adaptor;
  }
  // (an error, or a macro that MathJax does not know, drawn as its name in
  // a color, as js/prerender.mjs finds them)
  const mml = await MathJax.tex2mmlPromise(tex);
  if (/<merror|<mtext [^>]*mathcolor="[^"]*"[^>]*>\\/.test(mml)) return null;
  return element(await MathJax.tex2chtmlPromise(tex, { display: false }));
};
// MathJax's liteDOM node as the DOM's parts that mathText reads
const elements = new Map();
const element = node => {
  if (elements.has(node)) return elements.get(node);
  const tag = name => el => el.localName === name;
  const el = {
    nodeType: node.kind === '#text' ? 3 : node.kind.startsWith('#') ? 8 : 1,
    localName: node.kind.toLowerCase(),
    data: node.value,
    get childNodes() { return (node.children ?? []).map(element); },
    get children() { return this.childNodes.filter(k => k.nodeType === 1); },
    get parentElement() { return node.parent ? element(node.parent) : null; },
    get className() { return mathjax.getAttribute(node, 'class') ?? ''; },
    get textContent() { return mathjax.textContent(node); },
    getAttribute: name => mathjax.getAttribute(node, name) ?? null,
    hasAttribute: name => mathjax.hasAttribute(node, name),
    get style() {
      const css = mathjax.getAttribute(node, 'style') ?? '';
      return new Proxy({}, { get: (_, key) => css.match(new RegExp(`(?:^|;)\\s*${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}:\\s*([^;]+)`))?.[1].trim() ?? '' });
    },
    // (':scope > a > b', as mathText asks)
    querySelector(selector) {
      let found = [el];
      for (const name of selector.replace(/^:scope\s*>\s*/, '').split(/\s*>\s*/)) found = found.flatMap(k => k.children.filter(tag(name)));
      return found[0] ?? null;
    },
    querySelectorAll(name) {
      const all = [];
      const walk = k => k.children.forEach(child => { if (child.localName === name) all.push(child); walk(child); });
      walk(el);
      return all;
    },
    closest(name) {
      let k = el;
      while (k && k.localName !== name) k = k.parentElement;
      return k;
    },
  };
  elements.set(node, el);
  return el;
};
const drawn = async tex => {
  const math = await typeset(tex);
  return math && S.lineFolded(mathText(math));
};

test("the reader's lines are mathText's of MathJax's formulas", async () => {
  for (const [tex] of spellings) assert.equal(await drawn(tex), folded(tex), tex);
  for (const [a, b] of pairs) assert.equal(await drawn(a), await drawn(b), `${a} and ${b} drawn`);
});

// the inline formulas of the fixtures, $…$ and \(…\), without comments,
// and without those that use a macro the document defines or a command
// the reader does not read: mhchem's \ce, \verb, \sideset, and \idotsint
const unread = /\\(ce|verb|sideset|idotsint)(?![A-Za-z])/;
test("the reader's lines of the fixtures' formulas", async () => {
  const dir = new URL('../fixtures/', import.meta.url);
  const formulas = new Set();
  for (const name of readdirSync(dir).filter(name => name.endsWith('.tex'))) {
    const source = readFileSync(new URL(name, dir), 'utf8').replace(/(?<!\\)%.*/g, '');
    const defined = [...source.matchAll(/\\(?:(?:re)?newcommand\*?|providecommand\*?|DeclareMathOperator\*?|def|let)\s*\{?\\([A-Za-z@]+)/g)].map(m => m[1]);
    for (const [, a, b] of source.matchAll(/(?<![\\$])\$(?!\$)((?:\\.|[^$\\])+?)\$|\\\(([^]+?)\\\)/g)) {
      const tex = (a ?? b).trim();
      if (tex && !defined.some(name => new RegExp(`\\\\${name}(?![A-Za-z])`).test(tex)) && !unread.test(tex)) formulas.add(tex);
    }
  }
  const wrong = [];
  let checked = 0;
  for (const tex of formulas) {
    const line = await drawn(tex);
    if (line === null) continue;
    checked++;
    if (line !== folded(tex)) wrong.push(`${tex}\n  MathJax: ${line}\n  reader:  ${folded(tex)}`);
  }
  assert.ok(checked > 900, `only ${checked} formulas checked`);
  assert.deepEqual(wrong, [], `${wrong.length} of ${checked} formulas differ:\n${wrong.join('\n')}`);
});
