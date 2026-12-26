// The search's part that needs no page: the folding of text and math,
// TeX's names of symbols, the text of a formula's atoms (the back half of
// mathText in tex8web-page.js, which reads the atoms from the page), and
// the reader of a formula typed in TeX, which writes the same text from
// the TeX. assets.add_script writes this file into tex8web-page.js before
// the page script. test/unit/search.test.mjs loads it alone.
const tex8webSearch = (() => {
  // Drawn forms that are one for the search: U+2223 (\mid) is |, U+22EF
  // (\cdots) is U+2026 (\ldots), U+0304 (\bar) is U+0305 (\overline), ∥
  // (\parallel) is ‖ (\|), and a long arrow is its short one, as \to finds
  // \longrightarrow. The typed query and the page's text both pass here.
  const sameAs = { '∣': '|', '⋯': '…', '\u0304': '\u0305', '∥': '‖', '⟶': '→', '⟵': '←', '⟷': '↔', '⟹': '⇒',
    '⟸': '⇐', '⟺': '⇔', '⟼': '↦' };
  // Letters and digits in NFKD, without marks, in lower case, which also
  // undoes MathJax's letter styles (𝑥 is x, 𝜎 is σ, ϵ is ε); other
  // symbols only in lower case, so that ≠ stays ≠. ℓ stays, curly
  // quotes are straight, math's minus sign is a hyphen, and ß is ss, which
  // NFKD leaves as it is.
  const folds = new Map();
  const fold = typed => {
    let f = folds.get(typed);
    if (f === undefined) {
      const c = sameAs[typed] ?? typed;
      f = c === '‘' || c === '’' ? "'" : c === '“' || c === '”' ? '"' : c === '−' ? '-' : c === 'ß' || c === 'ẞ' ? 'ss'
        : c !== 'ℓ' && /[\p{L}\p{N}\u{1D400}-\u{1D7FF}]/u.test(c) ? c.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
        : c.toLowerCase();
      folds.set(typed, f);
    }
    return f;
  };
  const folded = s => {
    let out = '';
    for (const c of s) out += c < '\x80' ? c.toLowerCase() : fold(c);
    return out.replace(/\s+/g, ' ').trim();
  };
  // a symbol, folded, in its case, which TeX names keep: σ is sigma, and
  // Σ, 𝚺, and 𝛴 are Sigma
  const cases = new Map();
  const symbol = c => {
    let s = cases.get(c);
    if (s === undefined) {
      const d = c.normalize('NFKD');
      cases.set(c, s = d === d.toLowerCase() ? fold(c) : fold(c).toUpperCase());
    }
    return s;
  };
  // TeX's names of symbols, as pairs of a name and its character, from
  // MathJax's tables (test/unit/texnames.test.mjs)
  const texNames = [
    'AA Å And & Arrowvert ‖ Bbbk k Box ◻ Bumpeq ≎ Cap ⋒ Cup ⋓ Delta Δ Diamond ◊ Doteq ≑ Downarrow ⇓',
    'Finv Ⅎ Game ⅁ Gamma Γ Im ℑ Join ⋈ Lambda Λ Leftarrow ⇐ Leftrightarrow ⇔ Lleftarrow ⇚ Longleftarrow ⟸',
    'Longleftrightarrow ⟺ Longrightarrow ⟹ Lsh ↰ Omega Ω Phi Φ Pi Π Psi Ψ Re ℜ Rightarrow ⇒ Rrightarrow ⇛',
    'Rsh ↱ Sigma Σ Subset ⋐ Supset ⋑ Theta Θ Uparrow ⇑ Updownarrow ⇕ Upsilon Υ Vdash ⊩ Vert ‖ Vvdash ⊪',
    'Xi Ξ aleph ℵ alpha α amalg ⨿ angle ∠ approx ≈ approxeq ≊ arrowvert ⏐ ast ∗ asymp ≍ backepsilon ∍',
    'backprime ‵ backsim ∽ backsimeq ⋍ backslash \\ barwedge ⊼ because ∵ beta β beth ℶ between ≬ bigcap ⋂',
    'bigcirc ◯ bigcup ⋃ bigodot ⨀ bigoplus ⨁ bigotimes ⨂ bigsqcup ⨆ bigstar ★ bigtriangledown ▽',
    'bigtriangleup △ biguplus ⨄ bigvee ⋁ bigwedge ⋀ blacklozenge ⧫ blacksquare ◼ blacktriangle ▴',
    'blacktriangledown ▾ blacktriangleleft ◂ blacktriangleright ▸ bot ⊥ bowtie ⋈ boxdot ⊡ boxminus ⊟',
    'boxplus ⊞ boxtimes ⊠ bracevert ⎪ bullet ∙ bumpeq ≏ cap ∩ cdot ⋅ cdotp ⋅ cdots ⋯ celsius ℃',
    'centerdot ⋅ checkmark ✓ chi χ circ ∘ circeq ≗ circlearrowleft ↺ circlearrowright ↻ circledR ®',
    'circledS Ⓢ circledast ⊛ circledcirc ⊚ circleddash ⊝ clubsuit ♣ colon : complement ∁ cong ≅ coprod ∐',
    'cup ∪ curlyeqprec ⋞ curlyeqsucc ⋟ curlyvee ⋎ curlywedge ⋏ curvearrowleft ↶ curvearrowright ↷',
    'dagger † daleth ℸ dashleftarrow ⇠ dashrightarrow ⇢ dashv ⊣ ddagger ‡ ddots ⋱ degree ° delta δ',
    'diagdown ╲ diagup ╱ diamond ⋄ diamondsuit ♢ digamma ϝ div ÷ divideontimes ⋇ doteq ≐ doteqdot ≑',
    'dotplus ∔ dotsb ⋯ dotsc … dotsi ⋯ dotsm ⋯ dotso … doublebarwedge ⩞ doublecap ⋒ doublecup ⋓',
    'downarrow ↓ downdownarrows ⇊ downharpoonleft ⇃ downharpoonright ⇂ ell ℓ emptyset ∅ epsilon ϵ',
    'eqcirc ≖ eqsim ≂ eqslantgtr ⪖ eqslantless ⪕ equiv ≡ eta η eth ð exists ∃ fallingdotseq ≒ flat ♭',
    'forall ∀ frown ⌢ gamma γ ge ≥ geq ≥ geqq ≧ geqslant ⩾ gets ← gg ≫ ggg ⋙ gggtr ⋙ gimel ℷ gnapprox ⪊',
    'gneq ⪈ gneqq ≩ gnsim ⋧ gt ⟩ gtrapprox ⪆ gtrdot ⋗ gtreqless ⋛ gtreqqless ⪌ gtrless ≷ gtrsim ≳',
    'gvertneqq ≩ hbar ℏ heartsuit ♡ hookleftarrow ↩ hookrightarrow ↪ hslash ℏ iddots ⋰ iiiint ⨌ iiint ∭',
    'iint ∬ imath ı in ∈ infty ∞ int ∫ intercal ⊺ intop ∫ iota ι jmath ȷ kappa κ lVert ‖ lambda λ land ∧',
    'langle ⟨ lbrace { lbrack [ lceil ⌈ ldotp . ldots … le ≤ leadsto ⇝ leftarrow ← leftarrowtail ↢',
    'leftharpoondown ↽ leftharpoonup ↼ leftleftarrows ⇇ leftrightarrow ↔ leftrightarrows ⇆',
    'leftrightharpoons ⇋ leftrightsquigarrow ↭ leftthreetimes ⋋ leq ≤ leqq ≦ leqslant ⩽ lessapprox ⪅',
    'lessdot ⋖ lesseqgtr ⋚ lesseqqgtr ⪋ lessgtr ≶ lesssim ≲ lfloor ⌊ lgroup ⟮ lhd ⊲ ll ≪ llcorner ⌞ lll ⋘',
    'llless ⋘ lmoustache ⎰ lnapprox ⪉ lneq ⪇ lneqq ≨ lnot ¬ lnsim ⋦ longleftarrow ⟵ longleftrightarrow ⟷',
    'longmapsto ⟼ longrightarrow ⟶ looparrowleft ↫ looparrowright ↬ lor ∨ lozenge ◊ lparen ( lrcorner ⌟',
    'lt ⟨ ltimes ⋉ lvert | lvertneqq ≨ maltese ✠ mapsto ↦ measuredangle ∡ mho ℧ micro µ mid ∣ models ⊧',
    'mp ∓ mu μ multimap ⊸ nLeftarrow ⇍ nLeftrightarrow ⇎ nRightarrow ⇏ nVDash ⊯ nVdash ⊮ nabla ∇',
    'natural ♮ ncong ≇ ne ≠ nearrow ↗ neg ¬ neq ≠ nexists ∄ ngeq ≱ ngeqq ≱ ngeqslant ⪈ ngtr ≯ ni ∋',
    'nleftarrow ↚ nleftrightarrow ↮ nleq ≰ nleqq ≰ nleqslant ⪇ nless ≮ nmid ∤ notChar ⧸ notin ∉',
    'nparallel ∦ nprec ⊀ npreceq ⋠ nrightarrow ↛ nshortmid ∤ nshortparallel ∦ nsim ≁ nsubseteq ⊈',
    'nsubseteqq ⊈ nsucc ⊁ nsucceq ⋡ nsupseteq ⊉ nsupseteqq ⊉ ntriangleleft ⋪ ntrianglelefteq ⋬',
    'ntriangleright ⋫ ntrianglerighteq ⋭ nu ν nvDash ⊭ nvdash ⊬ nwarrow ↖ odot ⊙ ohm Ω oiiint ∰ oiint ∯',
    'oint ∮ ointop ∮ omega ω omicron ο ominus ⊖ oplus ⊕ oslash ⊘ otimes ⊗ owns ∋ parallel ∥ partial ∂',
    'perp ⟂ perthousand ‰ phi ϕ pi π pitchfork ⋔ pm ± prec ≺ precapprox ⪷ preccurlyeq ≼ preceq ⪯',
    'precnapprox ⪹ precneqq ⪵ precnsim ⋨ precsim ≾ prime ′ prod ∏ propto ∝ psi ψ rVert ‖ rangle ⟩',
    'rbrace } rbrack ] rceil ⌉ restriction ↾ rfloor ⌋ rgroup ⟯ rhd ⊳ rho ρ rightarrow → rightarrowtail ↣',
    'rightharpoondown ⇁ rightharpoonup ⇀ rightleftarrows ⇄ rightleftharpoons ⇌ rightrightarrows ⇉',
    'rightsquigarrow ⇝ rightthreetimes ⋌ risingdotseq ≓ rmoustache ⎱ rparen ) rtimes ⋊ rvert | searrow ↘',
    'setminus ∖ sharp ♯ shortmid ∣ shortparallel ∥ sigma σ sim ∼ simeq ≃ smallfrown ⌢ smallint ∫',
    'smallsetminus ∖ smallsmile ⌣ smile ⌣ spadesuit ♠ sphericalangle ∢ sqcap ⊓ sqcup ⊔ sqsubset ⊏',
    'sqsubseteq ⊑ sqsupset ⊐ sqsupseteq ⊒ square ◻ star ⋆ subset ⊂ subseteq ⊆ subseteqq ⫅ subsetneq ⊊',
    'subsetneqq ⫋ succ ≻ succapprox ⪸ succcurlyeq ≽ succeq ⪰ succnapprox ⪺ succneqq ⪶ succnsim ⋩',
    'succsim ≿ sum ∑ supset ⊃ supseteq ⊇ supseteqq ⫆ supsetneq ⊋ supsetneqq ⫌ surd √ swarrow ↙ tau τ',
    'therefore ∴ theta θ thickapprox ≈ thicksim ∼ times × to → top ⊤ triangle △ triangledown ▽',
    'triangleleft ◃ trianglelefteq ⊴ triangleq ≜ triangleright ▹ trianglerighteq ⊵ twoheadleftarrow ↞',
    'twoheadrightarrow ↠ ulcorner ⌜ unlhd ⊴ unrhd ⊵ uparrow ↑ updownarrow ↕ upharpoonleft ↿',
    'upharpoonright ↾ uplus ⊎ upsilon υ upuparrows ⇈ urcorner ⌝ vDash ⊨ varDelta Δ varGamma Γ varLambda Λ',
    'varOmega Ω varPhi Φ varPi Π varPsi Ψ varSigma Σ varTheta Θ varUpsilon Υ varXi Ξ varepsilon ε',
    'varkappa ϰ varnothing ∅ varphi φ varpi ϖ varpropto ∝ varrho ϱ varsigma ς varsubsetneq ⊊',
    'varsubsetneqq ⫋ varsupsetneq ⊋ varsupsetneqq ⫌ vartheta ϑ vartriangle △ vartriangleleft ⊲',
    'vartriangleright ⊳ vdash ⊢ vdots ⋮ vee ∨ veebar ⊻ vert | wedge ∧ wp ℘ wr ≀ xi ξ yen ¥ zeta ζ',
  ].join(' ').split(' ');
  // each name's character, for the reader
  const texSymbols = new Map();
  // the names a typed word may stand for: not those of a character that
  // folds to ASCII, as \AA (Å), which would find every a
  const names = [];
  for (let i = 0; i < texNames.length; i += 2) {
    texSymbols.set(texNames[i], texNames[i + 1]);
    const c = texNames[i + 1];
    if (/[^\x00-\x7f]/.test(c.normalize('NFKD').replace(/\p{M}/gu, ''))) names.push([texNames[i], symbol(c), /\p{L}/u.test(c)]);
  }
  // the symbol a typed word names: after a backslash, the symbol of that
  // name; without one, the letter of that name, so that in, the, and
  // times find words only
  const symbolOf = word => {
    const command = word.startsWith('\\'), name = word.replace(/^\\/, '');
    return names.find(([tex, , letter]) => tex === name && (command || letter))?.[1];
  };
  // Where a word starts: at a letter or digit not right after one in the
  // same run (a text, or a formula's token, as Var), where a digit after
  // a digit, or after a point or comma after a digit, never starts one
  // (3.2 is not in 13.2), and at any other character
  const letters = new Map();
  const letter = code => code < 128 ? (code >= 48 && code <= 57) || (code >= 97 && code <= 122) || (code >= 65 && code <= 90)
    : letters.get(code) ?? letters.set(code, /[\p{L}\p{N}]/u.test(String.fromCharCode(code))).get(code);
  const digit = code => code >= 48 && code <= 57;
  const begins = (code, prev, before, same) => !letter(code)
    || !((digit(code) && (digit(prev) || ((prev === 46 || prev === 44) && digit(before)))) || (same && letter(prev)));

  // Two more pairs of drawn forms that are one, in a formula's line:
  // \widehat and \hat, as a stretchy accent is written as a superscript
  // ^{mark}, and the accent is the mark on its base, before the base's own
  // scripts (\hat{\beta_1}); and X^\top and X^T, as ⊤ or ⊺ in a superscript
  // is t, the letter's case in the line.
  const joinLine = s => s
    .replace(/(\P{M}\p{M}*)((?:[_^](?:\{[^{}]*\}|[^{]))*)\^\{([\u0302\u0303])\}/gu, '$1$3$2')
    .replace(/\^\{([\u0302\u0303])\}/g, '$1')
    .replace(/\^(?:\{[^{}]*\}|[^{])/g, m => m.replace(/[⊤⊺]/g, 't'));
  // a formula's line folded as the text is, without spaces, but with the
  // case of a character outside ASCII, as symbol() keeps it, so that σ
  // and Σ differ; ∗ and primes as typed, * and '
  const typed = { '∗': '*', '′': "'", '″': "''", '‴': "'''", '⁗': "''''" };
  const lineFolded = s => {
    let out = '';
    for (const c of s) {
      const f = c < '\x80' ? c.toLowerCase() : typed[c] ?? fold(c);
      if (f.trim()) out += f < '\x80' ? f : symbol(c);
    }
    return joinLine(out);
  };

  // The text of a formula is made of atoms, { t: text, k: kind, post: the
  // scripts after it }. Kinds: n number, i letter or name, o operator, b
  // large operator, L and R open and close, F a fence that may be either,
  // p postfix, f fraction, g a group read as one part, s space or text, a
  // function application, nl a new line, and ^ scripts for the atom
  // before.
  const BIG = new Set('∑∏∐∫∬∭∮⋃⋂⋁⋀⨁⨂⨀⨄⨆');
  const OPEN = new Set('([{⟨⌊⌈⟦'), CLOSE = new Set(')]}⟩⌋⌉⟧'), FENCE = new Set('|‖∥');
  const POSTFIX = new Set('!′″‴⁗%'), PRIMES = /^[′″‴⁗]+$/;
  // symbols that are not operators
  const ORDINARY = new Set('∂∇∞∅ℓℏ…⋯⋮⋱°');
  const kindOf = text => {
    if (/^\p{Nd}+(?:[.,]\p{Nd}+)?$/u.test(text)) return 'n';
    if (!text.trim()) return 's';
    if ([...text].length > 1) return /\p{L}/u.test(text) ? 'i' : 'o';
    if (BIG.has(text)) return 'b';
    if (OPEN.has(text)) return 'L';
    if (CLOSE.has(text)) return 'R';
    if (FENCE.has(text)) return 'F';
    if (POSTFIX.has(text)) return 'p';
    return ORDINARY.has(text.normalize('NFKC')) || /[\p{L}\p{N}]/u.test(text) ? 'i' : 'o';
  };
  const atom = (t, k = kindOf(t), post = '') => ({ t, k, post });

  // the parts atoms are read as: a number, a name with its scripts, a
  // group in brackets, a function applied to a group, as f(x), or a part
  // with a postfix, as n!. Each letter of a bold or other math letter
  // token counts, as 𝐀𝐁 is two parts, while log is one, and so is arg max
  const ALPHANUMERIC = /[\u{1D400}-\u{1D7FF}]/u;
  const named = x => x?.k === 'i' && [...x.t].length > 1 && !ALPHANUMERIC.test(x.t);
  const units = atoms => {
    const a = atoms.filter(x => x.k !== 'nl' && x.k !== 'a' && (x.t || x.post));
    const u = [];
    for (let i = 0; i < a.length; i++) {
      const x = a[i];
      let end = -1;
      if (x.k === 'L') {
        for (let j = i, depth = 0; j < a.length; j++) {
          if (a[j].k === 'L') depth++;
          else if (a[j].k === 'R' && --depth === 0) {
            end = j;
            break;
          }
        }
      } else if (x.k === 'F') end = a.findIndex((y, j) => j > i && y.k === 'F' && y.t === x.t);
      if (end > i) {
        // (a name with a script other than a prime, as σ^2, is not applied.
        // A letter before a group of several parts, as n(n+1), may be a
        // product)
        const f = u.at(-1);
        if (x.k === 'L' && f?.k === 'i' && !f.applied && (!f.post || PRIMES.test(f.post))) f.applied = units(a.slice(i + 1, end)).length > 1 ? 'several' : true;
        else u.push({ k: 'g' });
        i = end;
      } else if ((x.k === 'n' && u.at(-1)?.k === 'n') || (x.k === 'p' && u.length) || (named(u.at(-1)) && !u.at(-1).post && named(x))) continue;
      else if (x.k === 'i' && ALPHANUMERIC.test(x.t)) u.push(...x.t.match(/\P{M}\p{M}*/gu).map(t => ({ ...x, t })));
      else u.push({ ...x });
    }
    return u;
  };
  // a part of a fraction or a root without parentheses: one part, or d
  // or ∂ and what it applies to, as dx, and not a fraction alone. Text
  // of several words is several parts. A letter before a group in
  // brackets may be a product. It is one part in a numerator, where both readings are
  // equal, and in a denominator when the group is one part, as 1/f(x).
  // It is not under a root, as √n(x−μ) is read as a product
  const single = (atoms, place) => {
    const u = units(atoms), [x] = u;
    const whole = !(x?.k === 's' && /\s/.test(x.t.trim()))
      && (!x?.applied || named(x) || place === 'numerator' || (place === 'denominator' && x.applied !== 'several'));
    return ((u.length === 1 && whole) || (u.length === 2 && /^[d𝑑∂𝜕]$/u.test(x.t))) && !(atoms.length === 1 && atoms[0].k === 'f');
  };
  const part = (atoms, place) => single(atoms, place) ? write(atoms) : `(${write(atoms)})`;

  const script = (atoms, role) => {
    const s = atoms ? write(atoms) : '';
    if (!s || (role === 'sup' && PRIMES.test(s))) return s;
    return (role === 'sup' ? '^' : '_') + ([...s.replace(/\p{M}/gu, '')].length === 1 ? s : `{${s}}`);
  };
  const scripts = ({ sub, sup }) => script(sub, 'sub') + script(sup, 'sup');
  // the atoms of a base with its scripts: after its last atom, or after
  // the base in parentheses when it reads as several parts, as (ab)^2. A
  // bar without its pair, as the closing bar of |x|^2 or the bar of an
  // evaluation, takes the scripts after the rest, as (x^3/3+x)|_0^1
  const withScripts = (base, parts) => {
    const post = scripts(parts), last = base.at(-1);
    if (last?.k === 'F' && base.filter(x => x.t === last.t).length % 2) {
      const rest = base.slice(0, -1);
      return [...units(rest).length > 1 ? [atom(`(${write(rest)})`, 'g')] : rest, { ...last, post: last.post + post }];
    }
    const n = units(base).length;
    if (n > 1) return [atom(`(${write(base)})`, 'g', post)];
    if (n) base.at(-1).post += post;
    else base.push(atom('', 'i', post));
    return base;
  };
  // A base with accents, as their combining marks: on a letter, after it
  // (on a letter with scripts, as \hat{x_i}, the mark is on the letter).
  // Over a group of characters, a line is put on each, where the lines
  // join; another accent follows the group in parentheses.
  const LINES = { '\u0304': '\u0305', '\u0305': '\u0305', '\u0331': '\u0332', '\u0332': '\u0332' };
  const accented = (atoms, marks) => {
    const [x] = atoms, t = write(atoms);
    return atoms.length === 1 && [...x.t.replace(/\p{M}/gu, '')].length === 1 ? { ...x, t: x.t + marks }
      : [...marks].every(m => LINES[m]) ? atom(t.replace(/\P{M}\p{M}*/gu, c => c + [...marks].map(m => LINES[m]).join('')), 'g')
      : atom(`(${t})${marks}`, 'g');
  };

  // the text of atoms: a fraction in parentheses where it is a factor,
  // as (1/2)x and (1/2)|x|, is beside / or ÷, or has a script. So is a
  // root with a script, or before a factor, as (√2)x, unless its part is
  // in parentheses, as √(x+1)y. A space around a name, as y log x and det
  // A, after a function's name before what it applies to, as exp x, and
  // after scripts before a letter or a number, as σ^2 I and ∑_{i=1}^n x_i
  function write(atoms) {
    let s = '';
    // (a bar opens when an even number of its kind come before it)
    const opens = j => atoms[j]?.k === 'F' && atoms.slice(0, j).filter(x => x.t === atoms[j].t).length % 2 === 0;
    atoms.forEach((a, i) => {
      const before = atoms[i - 1]?.k, after = atoms[i + 1]?.k;
      let t = a.t;
      const factor = /^[ingLfb]$/.test(after) || opens(i + 1);
      if (a.k === 'f' && (a.post || factor || /^[ingRfpa]$/.test(before) || (before === 'F' && !opens(i - 1))
        || /^[/÷]$/.test(atoms[i - 1]?.t) || /^[/÷]$/.test(atoms[i + 1]?.t))) t = `(${t})`;
      if (a.root && (a.post || (factor && a.bare))) t = `(${t})`;
      if (a.k === 'a') t = /^[ingbf]$/.test(after) ? ' ' : '';
      if (named(a) && /^[ingRfp]$/.test(before)) s += ' ';
      s += t + a.post;
      if ((/[_^]/.test(a.post) || (named(a) && !a.post)) && /^[ingbf]$/.test(after)) s += ' ';
    });
    return s;
  }
  // the line of atoms, with math italic letters as plain ones (U+1D434 to
  // U+1D467, ℎ, the dotless ı and ȷ, and U+1D6E2 to U+1D71B), a space at
  // most between parts, and none at a line's ends. Text in math has
  // no-break spaces.
  const line = atoms => write(atoms)
    .replace(/[\u{1D434}-\u{1D467}ℎ\u{1D6A4}\u{1D6A5}\u{1D6E2}-\u{1D71B}]/gu, c => c.normalize('NFKC'))
    .replace(/[ \u00A0]+/g, ' ').replace(/^ | $/gm, '');
  // a root's atom, for its sign (√, ∛, ∜, or a script index before √)
  // and what is under it
  const rootSign = index => ({ 3: '∛', 4: '∜' })[write(index)] ?? `${script(index, 'sup')}√`;
  const root = (index, inside) => {
    const bare = single(inside);
    return { ...atom(rootSign(index) + (bare ? write(inside) : `(${write(inside)})`), 'g'), root: true, bare };
  };

  // The reader of a formula typed in TeX: texLine(tex) is the line that
  // mathText writes for the formula that MathJax draws from tex, or null
  // when it has nothing to show or cannot be read. It never throws. Only
  // what a formula draws is read: \left, \right, \big, spacing, and braces
  // around one token drop out, \frac12 is 1/2, and \mathrm, \operatorname,
  // and \text give their text. A font stays as the math letters of that
  // font (\mathbb{R} is ℝ), which lineFolded folds away. A macro that the
  // reader does not know is its name, as MathJax draws an undefined one.
  const FUNCTIONS = new Set(('arccos arcsin arctan arg cos cosh cot coth csc deg det dim exp gcd hom inf ker lg lim liminf '
    + 'limsup ln log max min Pr sec sin sinh sup tan tanh').split(' '));
  // nothing is drawn for these
  const DROPPED = new Set(('\\, \\; \\: \\! \\> \\hline \\thinspace \\medspace \\thickspace \\negthinspace \\negmedspace \\negthickspace '
    + '\\displaystyle \\textstyle \\scriptstyle \\scriptscriptstyle \\limits \\nolimits \\displaylimits \\mathstrut \\strut '
    + '\\nonumber \\notag \\allowbreak \\relax \\big \\Big \\bigg \\Bigg \\bigl \\bigr \\bigm \\Bigl \\Bigr \\Bigm \\biggl \\biggr '
    + '\\biggm \\Biggl \\Biggr \\Biggm \\middle \\hfil \\hfill \\hfilll \\hss \\hidewidth \\- \\/ & $ # \\\\').split(' '));
  const SPACED = new Set('\\quad \\qquad \\enspace \\  ~ \\space \\nobreakspace'.split(' '));
  // the marks of accents over or under their base, and the arrows over
  // a base that mathText reads as a superscript
  const MARKS = { hat: '\u0302', widehat: '\u0302', check: '\u030C', breve: '\u0306', tilde: '\u0303', widetilde: '\u0303',
    bar: '\u0304', dot: '\u0307', ddot: '\u0308', acute: '\u0301', grave: '\u0300', vec: '\u20D7', overrightarrow: '\u20D7',
    mathring: '\u030A', overline: '\u0305', underline: '\u0332' };
  const STRETCHY = { overleftarrow: '←', overleftrightarrow: '↔', dddot: '\u20DB' };
  // commands of one argument, read as its atoms, or in a font
  const FONTS = new Set(('mathbf mathbb mathcal mathfrak mathscr mathsf mathtt mathit mathrm mathnormal boldsymbol bm '
    + 'mathbin mathrel mathord mathop mathpunct mathopen mathclose boxed cancel bcancel xcancel rm bf it sf tt cal').split(' '));
  const JOINED = new Set('mathbf mathbb mathfrak mathsf mathtt mathit mathrm rm bf it sf tt'.split(' '));
  // commands of one argument in math, drawn as it is
  const ARGUMENT = new Set('mathclap mathllap mathrlap clap llap rlap'.split(' '));
  // the sizes of text, which the line leaves out
  const SIZES = new Set('tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge'.split(' '));
  // The fonts, as the math letters of each, as MathJax draws them: b bold
  // (\boldsymbol, which makes every letter bold), B bold (\mathbf, which
  // leaves lower case Greek), k double-struck, f fraktur, n sans serif, m
  // monospace. Upright, italic, and script letters stay plain: MathJax
  // draws script letters as plain ones in a font of their own.
  const STYLES = {};
  for (const [style, list] of Object.entries({ b: 'boldsymbol bm', B: 'mathbf bf', k: 'mathbb', f: 'mathfrak',
    n: 'mathsf sf', m: 'mathtt tt' })) for (const name of list.split(' ')) STYLES[name] = style;
  // (the letters that Unicode has outside the block of math letters)
  const HOLES = {
    k: { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' },
    f: { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' } };
  const LATIN = { b: 0x1D400, k: 0x1D538, f: 0x1D504, n: 0x1D5A0, m: 0x1D670 };
  const DIGITS = { b: 0x1D7CE, k: 0x1D7D8, n: 0x1D7E2, m: 0x1D7F6 };
  const GREEK = { '\u03F5': 0x1D6DC, '\u03D1': 0x1D6DD, '\u03F0': 0x1D6DE, '\u03D5': 0x1D6DF, '\u03F1': 0x1D6E0, '\u03D6': 0x1D6E1 };
  const styled = (text, font) => text.replace(/[A-Za-z0-9\u0391-\u03A9\u03B1-\u03C9\u03D1\u03D5\u03D6\u03F0\u03F1\u03F5]/g, c => {
    const k = c.charCodeAt(0), style = font === 'B' ? 'b' : font;
    if (k >= 0x391) {
      return font !== 'b' && !(font === 'B' && k <= 0x3A9) ? c
        : String.fromCodePoint(GREEK[c] ?? (k <= 0x3A9 ? 0x1D6A8 + k - 0x391 : 0x1D6C2 + k - 0x3B1));
    }
    if (k <= 0x39) return DIGITS[style] ? String.fromCodePoint(DIGITS[style] + k - 0x30) : c;
    return HOLES[style]?.[c] ?? String.fromCodePoint(LATIN[style] + (k >= 0x61 ? k - 0x61 + 26 : k - 0x41));
  });
  // commands whose argument is text
  const TEXT = new Set(('text mbox hbox textnormal textup textmd emph textit textbf textrm textsf texttt fbox '
    + 'reflectbox').split(' '));
  // boxes of math that hold text in text
  const BOXES = new Set('boxed llap rlap'.split(' '));
  // text accents, as combining marks
  const TEXT_ACCENTS = { "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', '=': '\u0304', '.': '\u0307' };
  const DISCARDED = new Set('phantom vphantom hphantom hspace vspace mspace label tag'.split(' '));
  const FRACTIONS = new Set('frac tfrac dfrac cfrac'.split(' '));
  const BINOMIALS = new Set('binom tbinom dbinom'.split(' '));
  const ENVIRONMENTS = { pmatrix: '()', bmatrix: '[]', Bmatrix: '{}', vmatrix: '∣∣', Vmatrix: '‖‖', cases: '{' };
  // (plain TeX's matrices, as \pmatrix{a & b \cr c & d})
  const MATRICES = { pmatrix: '()', matrix: '' };
  // the symbols of names that texNames leaves out or that MathJax draws
  // otherwise, as \lt, a delimiter there
  const OWN = { lt: '<', gt: '>', dots: '…', implies: '⟹', impliedby: '⟸', iff: '⟺', '|': '‖', '{': '{', '}': '}', '%': '%',
    '&': '&', $: '$', '#': '#', _: '_', S: '§', coloneqq: ':=', eqqcolon: '=:' };
  const symbolNamed = name => OWN[name] ?? texSymbols.get(name);
  const unreadable = new Error('unreadable');

  function read(tex) {
    // a control sequence, a number, or one character
    const toks = tex.match(/\\(?:[A-Za-z]+|[^])|\d+(?:\.\d*)?|\.\d+|[^]/g) ?? [];
    let i = 0;
    const peek = () => {
      while (toks[i] !== undefined && /^\s$/.test(toks[i])) i++;
      return toks[i];
    };
    const next = () => (peek(), toks[i++]);
    // (the first digit of a number is an argument of its own, as in \frac12)
    const takeOne = () => {
      const t = peek();
      if (t && /^[\d.]./.test(t)) {
        toks[i] = t.slice(1);
        return t[0];
      }
      return next();
    };
    const isScript = t => t === '^' || t === '_' || t === "'";
    // an argument: a group, or one token
    const arg = () => {
      const t = peek();
      if (t === '{') {
        next();
        return group();
      }
      return t === undefined || t === '}' || isScript(t) ? [] : one(takeOne());
    };
    const group = () => {
      const atoms = seq();
      if (peek() === '}') next();
      return atoms;
    };
    // The text of an argument as typed: its characters, the text of its
    // text commands and boxes, its math, and the symbols it names. Another
    // command cannot be read. -- and --- are an en dash and an em dash, as
    // the ligatures of a text font, which a group between breaks.
    const raw = () => {
      if (peek() !== '{') return arg().map(x => x.t).join('');
      next();
      let s = '', mark = '';
      const skip = () => {
        if (peek() === '[') while (next() !== ']' && peek() !== undefined);
      };
      for (let t = toks[i++]; t !== undefined && t !== '}'; t = toks[i++]) {
        const name = t.slice(1);
        if (t === '{') {
          i--;
          s += `\0${raw()}\0`;
        } else if (t === '$') {
          s += write(seq(['$']));
          if (peek() === '$') next();
        } else if (t[0] !== '\\' || /^\\[^A-Za-z,;:!>'`^"~=.]$/.test(t)) {
          s += t.replace(/^\\/, '') + mark;
          mark = '';
        } else if (TEXT_ACCENTS[name]) mark = TEXT_ACCENTS[name];
        else if (/^\\[,;:!>]$/.test(t) || SIZES.has(name)) continue;
        else if (TEXT.has(name) || BOXES.has(name)) s += raw();
        else if (name === 'ensuremath') s += write(arg());
        else if (name === 'textendash' || name === 'textemdash') s += name === 'textendash' ? '–' : '—';
        else if (name === 'color' || name === 'textcolor' || name === 'colorbox' || name === 'href') {
          skip();
          raw();
          if (name !== 'color') s += raw();
        } else if (name === 'fcolorbox') {
          raw();
          raw();
          s += raw();
        } else if (name === 'makebox' || name === 'framebox') {
          skip();
          skip();
          s += raw();
        } else if (name === 'raisebox' || name === 'rotatebox' || name === 'scalebox') {
          skip();
          raw();
          skip();
          skip();
          s += raw();
        } else if (symbolNamed(name)) s += symbolNamed(name);
        else throw unreadable;
      }
      return s.replace(/---/g, '—').replace(/--/g, '–').replaceAll('\0', '');
    };
    // (an optional argument)
    const bracketed = () => {
      if (peek() !== '[') return [];
      next();
      const atoms = [];
      while (peek() !== undefined && peek() !== ']' && peek() !== '}') atoms.push(...item());
      if (peek() === ']') next();
      return atoms;
    };
    const delimiter = () => {
      const t = next();
      return t === undefined || t === '.' ? [] : one(t);
    };
    // (text with a space is not one part, as mathText reads it)
    const text = s => s ? [atom(s, /\s/.test(s) ? 's' : 'i')] : [];
    // (a denominator not typed yet leaves the slash)
    const fraction = (n, d) => !n.length ? d : [atom(`${part(n, 'numerator')}/${d.length ? part(d, 'denominator') : ''}`, 'f')];
    const binomial = (n, d) => [atom('(', 'L'), ...n, atom(' ', 's'), ...d, atom(')', 'R')];

    // items up to a closing brace, \end, one of stops, or the end
    function seq(stops = []) {
      let atoms = [], infix = null;
      for (let t = peek(); t !== undefined && t !== '}' && t !== '\\end' && !stops.includes(t); t = peek()) {
        if (DROPPED.has(t)) next();
        else if (t === '\\over' || t === '\\choose' || t === '\\atop' || t === '\\above') {
          next();
          // (\above's thickness)
          if (t === '\\above' && /^[\d.]/.test(peek())) for (let k = 0; k < 3; k++) next();
          infix = { t, before: atoms };
          atoms = [];
        } else {
          // (MathJax makes one operator of relations side by side, as :=)
          const more = item(), last = atoms.at(-1);
          if (last && !last.post && /^[=<>:]+$/.test(last.t) && /^[=<>:]$/.test(more[0]?.t)) {
            const [{ t, post }] = more.splice(0, 1);
            Object.assign(last, { t: last.t + t, post });
          }
          atoms.push(...more);
        }
      }
      return !infix ? atoms : /over|above/.test(infix.t) ? fraction(infix.before, atoms) : binomial(infix.before, atoms);
    }

    // one thing with the scripts after it
    function item() {
      const t = peek();
      if (t === undefined || t === '}') return [];
      let atoms = isScript(t) ? [] : one(next());
      const fn = atoms.fn, parts = {};
      for (let s = peek(); isScript(s); s = peek()) {
        next();
        if (s === "'") {
          if (parts.sup) throw unreadable;
          let primes = 1;
          while (peek() === "'") primes += next().length;
          parts.sup = [atom(['′', '″', '‴', '⁗'][primes - 1] ?? '′'.repeat(primes), 'p')];
          if (peek() === '^') {
            next();
            parts.sup.push(...arg());
          }
        } else {
          const role = s === '^' ? 'sup' : 'sub';
          if (parts[role]) throw unreadable;
          parts[role] = arg();
        }
      }
      if (parts.sub || parts.sup) atoms = withScripts(atoms, parts);
      if (fn) atoms.push(...applied());
      return atoms;
    }
    // a function's name is followed by its invisible application, unless
    // an operator, a relation, or a closing bracket follows
    const applied = () => {
      const t = peek();
      if (t === undefined || t === '}' || t === '{' || t === '\\right' || t === '\\left' || /^[-+=<>,;:)\]!|]$/.test(t)) return [];
      const c = t.startsWith('\\') && symbolNamed(t.slice(1));
      return c && (kindOf(c) === 'o' || kindOf(c) === 'R') ? [] : [atom('', 'a')];
    };
    // an environment's or a \substack's cells: rows apart by "; ", and a
    // space between cells
    const table = () => {
      const rows = [[]];
      for (;;) {
        rows.at(-1).push(seq(['&', '\\\\', '\\cr']));
        const s = peek();
        if (s === '&') next();
        else if (s === '\\\\' || s === '\\cr') {
          next();
          // (a row's added space)
          if (s === '\\\\' && peek() === '[') while (next() !== ']' && peek() !== undefined);
          rows.push([]);
        } else break;
      }
      if (rows.length > 1 && rows.at(-1).length === 1 && !rows.at(-1)[0].length) rows.pop();
      return rows.flatMap((cells, r) => [...r ? [atom('; ', 's')] : [], ...cells.flatMap((c, j) => [...j ? [atom(' ', 's')] : [], ...c])]);
    };

    function one(t) {
      if (t === '{') return group();
      if (t === '\\left') {
        const open = delimiter(), inner = seq(['\\right']);
        return [...open, ...inner, ...peek() === '\\right' ? (next(), delimiter()) : []];
      }
      if (t === '\\right') return delimiter();
      if (SPACED.has(t)) return [atom(' ', 's')];
      if (DROPPED.has(t)) return [];
      if (!t.startsWith('\\')) return [t === "'" ? atom('′', 'p') : atom(t)];
      const name = t.slice(1);
      if (FRACTIONS.has(name)) return fraction(arg(), arg());
      if (BINOMIALS.has(name)) return binomial(arg(), arg());
      if (name === 'sqrt') {
        const index = bracketed(), inside = arg();
        return [inside.length ? root(index, inside) : atom(rootSign(index), 'o')];
      }
      if (MARKS[name]) {
        const base = arg();
        return base.length ? [accented(base, MARKS[name])] : [];
      }
      if (STRETCHY[name]) {
        const base = arg();
        return base.length ? withScripts(base, { sup: [atom(STRETCHY[name], 'i')] }) : [];
      }
      if (name === 'overbrace' || name === 'underbrace') return [atom(write(arg()) + (name === 'overbrace' ? '⏞' : '⏟'), 'g')];
      if (name === 'stackrel' || name === 'overset') {
        const over = arg();
        return withScripts(arg(), { sup: over });
      }
      if (name === 'underset') {
        const under = arg();
        return withScripts(arg(), { sub: under });
      }
      if (name === 'xrightarrow' || name === 'xleftarrow') {
        const under = bracketed();
        return withScripts([atom(name === 'xrightarrow' ? '→' : '←')], { sub: under.length ? under : null, sup: arg() });
      }
      // (\dots is centered before an operator or a relation, as amsmath
      // sets it)
      if (name === 'dots') {
        const after = peek(), c = after?.startsWith('\\') ? symbolNamed(after.slice(1)) : after;
        return [atom(c && kindOf(c) === 'o' && !/^[,;:.…⋯]$/.test(c) ? '⋯' : '…')];
      }
      if (name === 'bmod' || name === 'mod') return [atom('mod', 'i')];
      if (name === 'pmod') return [atom('(', 'L'), atom('mod', 'i'), ...arg(), atom(')', 'R')];
      // (\not puts a slash through the relation after it, as ⊄)
      if (name === 'not') {
        const [x, ...rest] = peek() === undefined ? [] : one(next());
        return x ? [atom((x.t + '\u0338').normalize('NFC')), ...rest] : [];
      }
      if (TEXT.has(name)) return text(raw());
      if (name === 'operatorname') {
        if (peek() === '*') next();
        // (the name may hold commands, as \operatorname{\mathbb{E}})
        const start = i;
        let s;
        try {
          s = raw();
        } catch {
          i = start;
          s = arg().map(x => x.t).join('');
        }
        return s ? Object.assign([atom(s, 'i')], { fn: true }) : [];
      }
      if (FONTS.has(name)) {
        let atoms = arg();
        // (MathJax draws a font's letters as one token, with the last one's
        // scripts, as \mathrm{Hf_2})
        if (JOINED.has(name) && atoms.length > 1 && atoms.every((x, j) => x.k === 'i' && [...x.t].length === 1
          && /\p{L}/u.test(x.t) && (!x.post || j === atoms.length - 1))) atoms = [atom(atoms.map(x => x.t).join(''), 'i', atoms.at(-1).post)];
        const style = STYLES[name];
        return style ? atoms.map(x => ({ ...x, t: styled(x.t, style), post: styled(x.post, style) })) : atoms;
      }
      if (DISCARDED.has(name)) {
        arg();
        return [];
      }
      if (name === 'color' || name === 'textcolor' || name === 'colorbox') {
        bracketed();
        raw();
        return arg();
      }
      if (name === 'makebox' || name === 'framebox' || name === 'raisebox') {
        if (name === 'raisebox') raw();
        bracketed();
        bracketed();
        return text(raw());
      }
      if (ARGUMENT.has(name)) return arg();
      if (name === 'mathmakebox') {
        bracketed();
        bracketed();
        return arg();
      }
      if (name === 'prescript') {
        const sup = arg(), sub = arg();
        return [atom(scripts({ sub, sup }), 's'), ...arg()];
      }
      if (name === 'smash') {
        bracketed();
        return arg();
      }
      if (name === 'rule') {
        bracketed();
        raw();
        raw();
        return [];
      }
      if (name === 'genfrac') {
        const [open, close] = [raw(), raw()], thickness = raw();
        raw();
        const n = arg(), d = arg();
        return /^0(\.0*)?[a-z]*$/.test(thickness) ? [...open ? [atom(open)] : [], ...binomial(n, d).slice(1, -1), ...close ? [atom(close)] : []]
          : fraction(n, d);
      }
      if (name === 'bra' || name === 'ket' || name === 'braket') {
        const inside = arg();
        return [atom(name === 'ket' ? '|' : '⟨'), ...inside, atom(name === 'bra' ? '|' : '⟩')];
      }
      if (MATRICES[name] !== undefined && peek() === '{') {
        next();
        const [open = '', close = ''] = MATRICES[name], body = table();
        if (peek() === '}') next();
        return [...open ? [atom(open)] : [], ...body, ...close ? [atom(close)] : []];
      }
      if (name === 'begin') {
        const env = raw(), [open = '', close = ''] = ENVIRONMENTS[env] ?? '';
        if (env === 'array' && peek() === '{') raw();
        const body = table();
        if (peek() === '\\end') {
          next();
          raw();
        }
        return [...open ? [atom(open)] : [], ...body, ...close && body.length ? [atom(close)] : []];
      }
      if (name === 'substack') {
        if (peek() !== '{') return [];
        next();
        const body = table();
        if (peek() === '}') next();
        return body;
      }
      if (FUNCTIONS.has(name)) return Object.assign([atom(name, 'i')], { fn: true });
      const c = symbolNamed(name);
      if (c) return [atom(c)];
      return name === '\\' ? [] : [atom(name)];
    }

    const atoms = [];
    // (a closing brace or \end without its opening is left out)
    while (peek() !== undefined) {
      atoms.push(...seq());
      if (peek() !== undefined) next();
    }
    return atoms;
  }
  const texLine = tex => {
    try {
      const s = line(read(tex));
      return s.trim() ? s : null;
    } catch {
      return null;
    }
  };

  return { fold, folded, symbol, symbolOf, digit, begins, lineFolded, joinLine,
    kindOf, atom, part, scripts, withScripts, accented, root, write, line, texLine };
})();
