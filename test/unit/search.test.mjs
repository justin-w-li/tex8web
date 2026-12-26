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
  ['\\mathcal{NP}', '𝒩𝒫'],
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

// The query as typed, its words' endings, and its terms
test('the query as typed', () => {
  for (const [typed, expected] of [
    ['x<=y', 'x≤y'], ['a>=b', 'a≥b'], ['a!=b', 'a≠b'], ['f: X->Y', 'f: X→Y'], ['x²', 'x^2'], ['X₂', 'X_2'],
    ['xᵢⱼ', 'x_{ij}'], ['a\u200Bb\u00ADc', 'abc'], ['e\u0301', 'é'],
  ]) assert.equal(S.typedQuery(typed), expected, typed);
  for (const [word, expected] of [
    ['spaces', 'space'], ['boxes', 'box'], ["theorem's", 'theorem'], ['analysis', 'analysis'], ['classes', 'class'],
    ['matrices', 'matrice'], ['probabilities', 'probabilit'], ['bus', 'bus'], ['is', 'is'],
  ]) assert.equal(S.ending(word), expected, word);
});

const counts = new Map([['theorem', 5], ['definition', 3], ['lemma', 2], ['term', 4], ['section', 6]]);
test('the parse of a query', () => {
  const words = value => Array.from(S.parse(value, counts).terms, t => (t.formula ? `$${t.formula}$` : t.text) + (t.joined ? '+' : '') + (t.open ? '…' : ''));
  for (const [value, expected] of [
    ['dominated convergence', ['dominated', 'convergence…']],
    ['dominated convergence ', ['dominated', 'convergence']],
    ['"monotone class" spaces', ['monotone class', 'space…']],
    ['i-th', ['i', 'th+…']],
    ['what is $x$?', ['what', 'is…', '$$x$$']],
    ['$x$ $y$', ['$$x$$', '$$y$$']],
    ['X^T X', ['$X^T X$']],
    ['y-x', ['y', 'x+…']],
    ['\\$x\\$', ['$\\$x\\$$']],
    ['$x and $y', ['and', '$$x$', '$$y$']],
  ]) assert.deepEqual(words(value), expected, value);
  assert.equal(S.parse('def: independ', counts).kind, 'definition');
  assert.equal(S.parse('defn: x', counts).kind, 'definition');
  assert.equal(S.parse('thm: x', counts).kind, 'theorem');
  assert.equal(S.parse('lem: x', counts).kind, 'lemma');
  assert.equal(S.parse('zz: x', counts).kind, null);
  assert.deepEqual([S.parse('thm 4.2', counts).kind, S.parse('thm 4.2', counts).guessed], ['theorem', true]);
  // (a Greek letter's name, for the labels)
  assert.equal(S.parse('sigma algebra', counts).terms[0].letter, 'σ');
});

// A page for the search: blocks, each a list of text and formulas, a
// formula as { tex, display } or a display's lines as { lines }, with the
// kind of the box each block is in. A formula's characters are its line
// without ^, _, braces, and spaces, its letters italic, and each place of
// its line is drawn by the character at or after it.
const pageOf = (blocks, labels = []) => {
  const codes = [], flags = [], lineOf = [], boxOf = [], source = [], starts = [];
  const formulas = [], lines = [], boxes = [null];
  let run = null;
  const push = (c, flag, line, box, token) => {
    const f = c === ' ' ? ' ' : c < '\x80' ? c.toLowerCase() : S.fold(c);
    for (const g of f) {
      const n = codes.length, code = g.charCodeAt(0);
      starts.push(S.begins(code, n ? codes[n - 1] : 10, n > 1 ? codes[n - 2] : 10, token === run) ? 1 : 0);
      run = token;
      codes.push(code);
      const d = c.normalize('NFKD');
      flags.push(flag | (d !== d.toLowerCase() ? S.UPPER : d !== d.toUpperCase() ? S.LOWER : 0));
      lineOf.push(line);
      boxOf.push(box);
      source.push(c);
    }
  };
  for (const block of blocks) {
    const box = block.box ? boxes.push(block.box) - 1 : 0;
    if (codes.length) push('\n', 0, -1, 0, null);
    for (const piece of block.text ?? block) {
      if (typeof piece === 'string') {
        for (const c of piece.replace(/\s+/g, ' ')) push(c, 0, -1, box, null);
        continue;
      }
      const rows = piece.lines ?? [piece.tex], from = codes.length, f = { from, rows: rows.map(S.texLine) };
      rows.forEach((tex, r) => {
        const line = lines.push({ inline: !(piece.display || piece.lines) }) - 1;
        for (const c of [...f.rows[r].replace(/[\^_{} ]/g, '')]) {
          push(c, S.MATH | (piece.display || piece.lines ? S.DISPLAY : 0) | (/\p{L}/u.test(c) ? S.ITALIC : 0), line, box, {});
        }
      });
      f.to = codes.length;
      formulas.push(f);
    }
  }
  const T = String.fromCharCode(...codes);
  const read = f => f.rows.join('; ');
  const index = {
    T, n: T.length, starts: Uint8Array.from(starts), flags: Uint8Array.from(flags), lineOf: Int32Array.from(lineOf),
    lines, region: new Int32Array(T.length), regions: [[]], boxOf: Int32Array.from(boxOf), boxes, formulas, partOf: new Int32Array(T.length),
    read, readFonts: read, spell: (s, e) => source.slice(s, e).join(''),
    // (each place of the line is drawn by the next character that is not
    // a sign of a script, ^ _ { }, or a space)
    owner: (f, line) => {
      const owner = [];
      let k = f.from;
      for (let p = 0; p < line.length; p++) {
        owner.push([Math.min(k, f.to - 1), Math.min(k, f.to - 1) + 1]);
        if (!'^_{}; '.includes(line[p])) k++;
      }
      return owner;
    },
    inside: (f, line) => new Uint8Array(line.length),
  };
  const items = labels.map(({ label, group = 2, box = group === 0 || group === 2, name, within }, order) => ({
    label, group, box, name, within, order, key: S.folded(label),
    whole: new Set([S.folded(label), S.folded(name ?? label)]), symbols: new Set([...label].filter(c => c >= '\x80').map(S.symbol)),
  }));
  const proofs = boxes.filter(kind => kind === 'proof').length;
  return Object.assign(value => {
    // (a row of 70 characters)
    const result = S.search({ index, items, proofs, fits: (s, e) => e - s <= 70 }, value);
    if (!result) return null;
    // (in this file's arrays and objects, not the vm context's)
    const text = (s, e) => source.slice(s, e).join('');
    return JSON.parse(JSON.stringify({ ...result, found: result.found.map(item => item.label),
      rows: result.rows.map(row => row.parts.map(([s, e]) => text(s, e)).join(' | ')), at: result.rows.map(row => row.s) }));
  }, { index });
};

test('words at word starts, in one block, ranked by their window', () => {
  const search = pageOf([
    ['The convergence theorem is dominated by its proof.'],
    ['Dominated convergence holds here.'],
    ['Convergence, which is dominated, and so on.'],
    { box: 'proof', text: ['A dominated convergence in a proof.'] },
    ['A space and two spaces.'],
    ['The i-th entry. Then i. Thus th.'],
  ]);
  // (the exact phrase, a statement's first; then fewer words between)
  assert.deepEqual(search('dominated convergence').rows, ['Dominated | convergence', 'dominated | convergence', 'convergence | dominated', 'Convergence | dominated']);
  // (two words between in order cost less than a swap, 3)
  assert.deepEqual(search('convergence dominated').rows.slice(0, 2), ['convergence | dominated', 'Convergence | dominated']);
  assert.deepEqual(search('spaces').rows, ['space | space']);
  // (as written, with its hyphen, which replaces the words' match)
  assert.deepEqual(search('i-th').rows, ['i-th']);
  assert.deepEqual(search('i th').rows, ['i | th']);
  assert.equal(search('ominated').rows.length, 4);
  assert.equal(search('ominated').inside, true);
});

test('a word without its ending ends there or goes on with it', () => {
  const search = pageOf([['The lens and two lenses. Its length.'], ['Sums of sums, in summary.'], ['Properties and a property; proper.']]);
  assert.deepEqual(search('lens').rows, ['len | len']);
  assert.deepEqual(search('sums').rows, ['Sum | sum']);
  assert.deepEqual(search('properties').rows, ['Propert | propert']);
  // (one letter is looked for alone also when nothing starts with it)
  assert.deepEqual(search('e').rows, []);
});

test('a window is held to one block and to 50 words', () => {
  const filler = Array.from({ length: 60 }, (_, k) => `w${k}`).join(' ');
  const search = pageOf([[`alpha ${filler} omega`], ['alpha'], ['omega']]);
  assert.deepEqual(search('alpha omega').rows, []);
});

test('typos corrected when nothing matches', () => {
  const search = pageOf([
    ['A quaternion is a number. Quaternions multiply. The quaternion group.'],
    ['Eigenvalues and an eigenvalue. A résumé of it.'],
    ['Quarter and quartile.'],
  ]);
  assert.equal(search('quaternoin').notes.corrected, 'quaternion');
  assert.deepEqual(search('quaternoin').rows[0], 'quaternion | Quaternion | quaternion');
  assert.equal(search('eigenvlaue').notes.corrected, 'eigenvalue');
  assert.equal(search('reusme').notes.corrected, 'résumé');
  // (not in the first letter, not under four letters, not when found)
  assert.equal(search('wuaternion').notes.corrected, null);
  assert.equal(search('qrt').notes.corrected, null);
  assert.equal(search('quaternion').notes.corrected, null);
});

const labels = [
  { label: 'Theorem 2.1 (Dominated convergence)', name: 'Dominated convergence' },
  { label: 'Theorem 2.3' },
  { label: 'Theorem 25' },
  { label: 'Lemma 4.2' },
  { label: 'Proposition 8.1 (Poisson properties)', name: 'Poisson properties' },
  { label: 'Proposition 8.2' },
  { label: 'Definition 1.1 (Independence)', group: 0, name: 'Independence' },
  { label: 'Definition 1.2', group: 0 },
  { label: 'independent', group: 0, box: false, within: 'definition' },
  { label: '1 Probability spaces', group: 1, box: false },
  { label: 'KL projection', group: 0, box: false },
  { label: 'σ-algebra', group: 0, box: false },
];
test('labels, kinds, and numbers', () => {
  const search = pageOf([['Some text about kl divergence and the KL projection.'], ['An i.i.d. sample.']], labels);
  assert.deepEqual(search('dominated convergence').found, ['Theorem 2.1 (Dominated convergence)']);
  assert.deepEqual(search('thm 2').found, ['Theorem 2.1 (Dominated convergence)', 'Theorem 2.3']);
  assert.deepEqual(search('thm 2').rows, []);
  assert.deepEqual(search('thm 4.2').notes.missing, { kind: 'theorem', number: '4.2' });
  assert.deepEqual(search('thm 4.2').found, ['Lemma 4.2']);
  assert.deepEqual(search('def:').found, ['Definition 1.1 (Independence)', 'Definition 1.2', 'independent']);
  assert.deepEqual(search('def: independ').found, ['independent', 'Definition 1.1 (Independence)']);
  assert.equal(search('convergence dominated').found[0], 'Theorem 2.1 (Dominated convergence)');
  // (one letter is not the kind word; two letters are)
  assert.deepEqual(search('p').found, ['KL projection', '1 Probability spaces', 'Proposition 8.1 (Poisson properties)']);
  assert.ok(search('pr').found.includes('Proposition 8.2'));
  assert.deepEqual(search('sigma algebra').found, ['σ-algebra']);
  assert.deepEqual(search('kl p').rows, ['KL | p']);
  assert.deepEqual(search('kl p').found, ['KL projection']);
  assert.deepEqual(search('iid').rows, ['i.i.d']);
  // (a kind typed first has two letters or more: T: V → W is a map)
  const counts = S.kinds(labels.map(({ label, group = 2, box = group === 0 || group === 2 }) => ({ key: S.folded(label), group, box })));
  assert.equal(S.parse('T: V -> W', counts).kind, null);
  assert.equal(S.parse('d: X', counts).kind, null);
  assert.equal(S.parse('def: X', counts).kind, 'definition');
});

test('a kind guessed before a number no result has', () => {
  const search = pageOf([['We have exp 2 here.'], ['And 2 there.']], [{ label: 'Example 1.1' }, { label: 'Lemma 4.2' }]);
  // (the query as typed first, then the number alone, which a note names)
  assert.deepEqual(search('exp 2').rows, ['exp | 2']);
  assert.equal(search('exp 2').notes.missing, null);
  assert.deepEqual(search('ex 4.2').notes.missing, { kind: 'example', number: '4.2' });
  assert.deepEqual(search('ex 4.2').found, ['Lemma 4.2']);
});

test('letter case, one letter, and formulas', () => {
  // (each formula in a block of its own, so that each match has a row)
  const search = pageOf([
    'AX', 'Ax', 'ax', 'x_1', 'X_1', 'y-x_0', 'x \\le y', 'x^2', 'x_2', '\\sigma^2', '\\frac12', 'X^*', '\\mathbb{R}^n', 'R',
    '\\mathcal{L}', 'L', 'E[X]',
  ].map(tex => ['Let ', { tex }, '.']).concat([['Then x alone, but not xylophone.']]));
  assert.deepEqual(search('AX').rows, ['AX']);
  assert.deepEqual(search('Ax').rows, ['Ax']);
  assert.deepEqual(search('ax').rows, ['AX', 'Ax', 'ax']);
  assert.deepEqual(search('X_1').rows, ['X1']);
  assert.deepEqual(search('x_1').rows, ['x1', 'X1']);
  assert.deepEqual(search('$x_1$').rows, ['x1']);
  assert.ok(search('x').rows.includes('x'));
  assert.ok(!search('x').rows.some(row => row.startsWith('xy')));
  assert.deepEqual(search('y-x0').rows, ['y-x0']);
  assert.deepEqual(search('x<=y').rows, ['x≤y']);
  assert.deepEqual(search('x²').rows, ['x2']);
  assert.deepEqual(search('sigma2').rows, ['σ2']);
  assert.deepEqual(search('\\frac12').rows, ['1/2']);
  assert.deepEqual(search('X*').rows, ['X*']);
  assert.deepEqual(search('\\mathbb{R}').rows, ['ℝ']);
  assert.ok(search('R^n').rows.includes('ℝn'));
  assert.deepEqual(search('\\mathcal{L}').rows, ['ℒ']);
  assert.deepEqual(search('L').rows, ['ℒ', 'L']);
  // (a capital that finds nothing, and a font that finds nothing)
  assert.equal(search('Y').notes.anyCase, true);
  assert.deepEqual(search('Y').rows, ['y', 'y']);
  const means = search('\\mathbb{E}[X]');
  assert.equal(means.notes.shownFor, 'E[X]');
  assert.deepEqual(means.rows, ['E[X]']);
  // (a letter typed in its font, as a formula with that font)
  assert.deepEqual(search('ℝ').rows, ['ℝ']);
  assert.deepEqual(search('ℒ').rows, ['ℒ']);
  const styled = search('𝔼[X]');
  assert.equal(styled.notes.shownFor, 'E[X]');
  assert.deepEqual(styled.rows, ['E[X]']);
});

test('a formula read from its TeX', () => {
  // (rows without the space or star of their \\)
  assert.deepEqual(Array.from(S.texRows('\\begin{aligned} a &= b \\\\[4pt] c &= d \\\\* e &= f \\end{aligned}'), S.texLine),
    ['a =b', 'c =d', 'e =f']);
  const { chars, data } = S.texChars('\\begin{align} xy &= \\max_i y_i \\label{e} \\\\[2pt] \\operatorname{Var} x &= 1 \\tag{3} \\end{align}', true);
  assert.equal(data, 'xy =max_i y_i; Var x =1');
  // (a letter its own token, a name one token, and each row its own)
  const tokens = [];
  chars.forEach((c, k) => { if (!k || c.token !== chars[k - 1].token) tokens.push(''); tokens[tokens.length - 1] += c.char; });
  assert.deepEqual(tokens, ['x', 'y', '=', 'max', 'i', 'y', 'i', 'Var', 'x', '=', '1']);
  assert.deepEqual([...new Set(chars.map(c => c.row))], [0, 1]);
  assert.deepEqual(chars.filter(c => c.italic).map(c => c.char).join(''), 'xyiyix');
});

test('rows: a line of a display, and a paragraph', () => {
  const search = pageOf([
    [{ lines: ['a = b + c', 'c = b + d'] }],
    ['The word here, and the word there.'],
    [`The word, then ${'far '.repeat(30)}and the word.`],
  ]);
  assert.deepEqual(search('b').rows, ['b', 'b']);
  assert.deepEqual(search('word').rows, ['word | word', 'word', 'word']);
});

// A row's layout from widths, as tex8web-page.js measures them: here each
// character is 1 wide, "…" too, and " … " 3
const rowOf = (text, marked, { room, more = false } = {}) => {
  const T = text.toLowerCase(), index = { T, flags: new Uint8Array(T.length), partOf: new Int32Array(T.length) };
  const marks = marked.map(word => {
    const s = T.indexOf(word);
    return [s, s + word.length];
  });
  const pieces = S.excerptOf(index, marks, { from: 0, to: T.length, room, width: (x, y) => y - x, dots: 1, joint: 3, more });
  return pieces.map(([a, b]) => text.slice(a, b)).join(' … ');
};

test('a row: words around its marks, to fill its width', () => {
  const text = 'One two three four five six seven eight nine ten. Eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen.';
  // (the words up to 30 characters before the mark, and after it to the
  // row's end, cut at a word)
  assert.equal(rowOf(text, ['thirteen'], { room: 50 }), 'eight nine ten. Eleven twelve thirteen fourteen');
  // (fewer words before it when its row is narrow)
  assert.equal(rowOf(text, ['thirteen'], { room: 30 }), 'twelve thirteen fourteen');
  // (a row whose paragraph ends with room left starts at a sentence's
  // start, when that costs three words at most)
  assert.equal(rowOf(text, ['sixteen'], { room: 70 }), 'Eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen.');
  // (a whole paragraph that fits)
  assert.equal(rowOf('A short one.', ['short'], { room: 70 }), 'A short one.');
});

test('a row: marks far apart, each with a few words', () => {
  const text = `Here the first word, ${'filler '.repeat(20)}and then the second word.`;
  assert.equal(rowOf(text, ['first', 'second'], { room: 40 }), 'first word, … second word.');
  // (the marks alone, and then the first only, when the row is narrower)
  assert.equal(rowOf(text, ['first', 'second'], { room: 18 }), 'first … second');
  assert.equal(rowOf(text, ['first', 'second'], { room: 10 }), 'first');
});

// atoms of a formula, each 10 wide: blank (b), a script (s), a glyph, or
// another atom (x), on line 0 unless a number follows
const atomsOf = spec => spec.split(' ').map((a, i) => ({
  l: i * 10, r: i * 10 + 10, line: Number(a.slice(1)) || 0, blank: a[0] === 'b', script: a[0] === 's', glyph: /^[()]/.test(a) ? a[0] : '',
}));

test("a piece of a formula's atoms", () => {
  // (the width of a formula the page broke into two lines: each line's)
  const two = atomsOf('x x x1 x1').map((atom, i) => i > 1 ? { ...atom, l: atom.l - 20, r: atom.r - 20 } : atom);
  assert.equal(S.atomWidth(two, 0, 4), 40);
  const atoms = atomsOf('x x x x x x x x x x x x');
  // (four atoms each side of the match, fewer at the end when too wide)
  assert.deepEqual([...S.formulaPiece(atoms, [6], 1000)], [2, 11]);
  assert.deepEqual([...S.formulaPiece(atoms, [6], 60)], [2, 8]);
  // (without a match, the atoms at the side toward the row's match)
  assert.deepEqual([...S.formulaPiece(atoms, [], 50, true)], [7, 12]);
  // (a piece starts on no blank atom, script, or closing bracket whose
  // opening one is left out)
  assert.deepEqual([...S.formulaPiece(atomsOf('x x x ) s b x x x'), [6], 1000)], [6, 9]);
});

test("a display's line alone in a row", () => {
  const atoms = atomsOf('x x x x x x x x x x x x x x x x x x x x');
  // (grown from the match to the right, then the left, while it fits)
  const pieces = (...args) => JSON.parse(JSON.stringify(S.displayPieces(atoms, ...args)));
  assert.deepEqual(pieces([10], 50, 30, false), [[8, 13]]);
  // (in a table's row, to the left first, so that it starts with its line)
  assert.deepEqual(pieces([3], 50, 30, true), [[0, 5]]);
  // (matches too far apart for one piece each get one)
  assert.deepEqual(pieces([1, 18], 80, 30, false), [[0, 3], [18, 20]]);
});

test('math too tall for a row', () => {
  // (a 20px line, its baseline 15px down, with 4px of room above and below)
  assert.equal(S.tallness(14, 5, 15), null);
  assert.equal(S.tallness(19, 5, 15), null);
  assert.deepEqual({ ...S.tallness(20, 5, 15) }, { zoom: 1 });
  assert.deepEqual({ ...S.tallness(15, 10, 15) }, { zoom: 1 });
  // (over 64px, drawn smaller)
  assert.deepEqual({ ...S.tallness(64, 64, 15) }, { zoom: 0.5 });
});

test("a label's marks, and a term's uses", () => {
  const marks = (key, typed, item) => [...S.labelMarks(key, typed.map(text => ({ text })), item)].sort((a, b) => a - b);
  assert.deepEqual(marks('least squares', ['square']), [6, 7, 8, 9, 10, 11, 12]);
  // (one letter is not marked in a statement's kind word)
  const item = { key: 'proposition 8.1 (poisson)', box: true };
  assert.deepEqual(marks(item.key, ['p'], item), [17]);
  const search = pageOf([['A matrix is positive semi-definite (PSD) when it is so.'], ['Every PSD matrix, and two PSDs, but not psdx.'],
    ['A positive semi-definite one.']]);
  assert.equal(S.uses(search.index, 'positive semi-definite'), 2);
  assert.equal(S.uses(search.index, 'positive semi-definite', 'PSD'), 5);
});
