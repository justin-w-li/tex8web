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
  // is t, or T in a line that keeps the case of its letters (lineExact).
  const joinLine = (s, t = 't') => s
    .replace(/(\P{M}\p{M}*)((?:[_^](?:\{[^{}]*\}|[^{]))*)\^\{([\u0302\u0303])\}/gu, '$1$3$2')
    .replace(/\^\{([\u0302\u0303])\}/g, '$1')
    .replace(/\^(?:\{[^{}]*\}|[^{])/g, m => m.replace(/[⊤⊺]/g, t));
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
  // monospace, and s script, which MathJax draws as plain letters in a
  // font of their own, and mathText reads as script letters for the
  // fonts only. Upright and italic letters stay plain.
  const STYLES = {};
  for (const [style, list] of Object.entries({ b: 'boldsymbol bm', B: 'mathbf bf', k: 'mathbb', f: 'mathfrak',
    n: 'mathsf sf', m: 'mathtt tt', s: 'mathcal mathscr cal' })) for (const name of list.split(' ')) STYLES[name] = style;
  // (the letters that Unicode has outside the block of math letters)
  const HOLES = {
    k: { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' },
    f: { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' },
    s: { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' } };
  const LATIN = { b: 0x1D400, k: 0x1D538, f: 0x1D504, n: 0x1D5A0, m: 0x1D670, s: 0x1D49C };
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


  // The query as typed: composed, without invisible characters, with <=,
  // >=, !=, and -> as their signs, and a raised or lowered character as a
  // script, so that x² finds x^2 and not x_2
  const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ', RAISED_AS = '0123456789+-=()ni';
  const LOWERED = '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₕₖₗₘₙₚₛₜᵢⱼ', LOWERED_AS = '0123456789+-=()aeoxhklmnpstij';
  const shifted = (text, from, to, sign) => text.replace(new RegExp(`[${from}]+`, 'gu'), run => {
    const inner = [...run].map(c => to[from.indexOf(c)]).join('');
    return inner.length > 1 ? `${sign}{${inner}}` : sign + inner;
  });
  const typedQuery = value => {
    const text = value.normalize('NFC').replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
      .replace(/<=/g, '≤').replace(/>=/g, '≥').replace(/!=/g, '≠').replace(/->/g, '→');
    return shifted(shifted(text, RAISED, RAISED_AS, '^'), LOWERED, LOWERED_AS, '_');
  };
  // a query without its font commands, as \mathbb{E}[X] is E[X]
  const FONT_COMMANDS = 'boldsymbol|bm|mathbf|textbf|bf|mathcal|mathscr|cal|mathbb|mathfrak|mathsf|textsf|sf|mathtt|texttt|tt';
  const withoutFonts = value => value
    .replace(new RegExp(`\\\\(?:${FONT_COMMANDS})(?![a-zA-Z])\\s*\\{([^{}]*)\\}`, 'g'), '$1')
    .replace(new RegExp(`\\\\(?:${FONT_COMMANDS})(?![a-zA-Z])\\s*(\\\\[a-zA-Z]+|[^\\s\\\\])`, 'g'), '$1')
    .replace(new RegExp(`\\\\(?:${FONT_COMMANDS})(?![a-zA-Z])\\s*`, 'g'), '')
    .replace(/[^\x00-\u20ff]/gu, c => styledLetter(c) ? c.normalize('NFKC') : c);

  // A formula typed between $ and $, $$ and $$, \( and \), or \[ and \]:
  // the closing one may be still untyped. Dollar signs pair as in Pandoc:
  // the opening one has no space after it, the closing one no space
  // before it and no digit after it, and \$ is a dollar sign. An opening
  // one without its closing one runs to the end, or to the next space
  // when another dollar sign follows ("$x and $y" is x, and, and y).
  const PIECE = /(?<!\\)\$\$[^$]+(?:\$\$|$)|(?<![\\$])\$(?![\s$])(?:[^$]*?[^\s\\$]\$(?!\d)|[^$]+$|[^\s$]+)|\\\((?:(?!\\\)).)+(?:\\\)|$)|\\\[(?:(?!\\\]).)+(?:\\\]|$)/gs;
  const pieces = value => value.match(PIECE) ?? [];
  // What a query is looked for in. Formulas only: one formula piece, or a
  // command, ^, or _ (backslashes alone are looked for as written). Words
  // and formulas: another symbol than a sentence's marks. A symbol query
  // whose pieces are single letters or digits, as y-x or f(x), is a
  // formula only, as its words would match single letters anywhere; a
  // number in parentheses is an equation's.
  const mathy = value => {
    if (/^[\s\\]*$/.test(value)) return false;
    const found = pieces(value);
    if (found.length) return found.length === 1 && !value.replace(PIECE, ' ').trim();
    return /\\[^\s\\]|[\^_]/.test(value) || [...value].some(styledLetter);
  };
  const symbolic = value => !pieces(value).length && /[^\p{L}\p{N}\s".,:;?!]/u.test(value);
  const loose = value => symbolic(value) && !/^\(\d[\d.]*\)?$/.test(value) && value.split(/[^\p{L}\p{N}]+/u).every(piece => [...piece].length < 2);

  // English endings, s, es, and 's, which a word is matched without:
  // spaces finds space. A match is at a word's start, so space then also
  // finds spaces.
  const ending = word => {
    if (word.length < 4 || !/^\p{L}+('s)?$/u.test(word)) return word;
    if (word.endsWith("'s")) return word.slice(0, -2);
    if (word.endsWith('ies') && word.length > 6) return word.slice(0, -3);
    if (/(ss|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
    if (word.endsWith('s') && !/(ss|is|us|os|as)$/.test(word)) return word.slice(0, -1);
    return word;
  };

  // The kinds of results: section, equation, term, and the first word of
  // each theorem's or box's head, as the page names it, with proofs,
  // which are not results but whose text a kind finds
  const kindOfItem = item => item.group === 1 ? 'section' : item.group === 3 ? 'equation'
    : item.box ? /\p{L}+/u.exec(item.key)?.[0] ?? '' : 'term';
  const kinds = (items, proofs = 0) => {
    const counts = new Map();
    for (const item of items) counts.set(kindOfItem(item), (counts.get(kindOfItem(item)) ?? 0) + 1);
    if (proofs) counts.set('proof', proofs);
    return counts;
  };
  const subsequence = (a, b) => {
    let j = 0;
    for (const c of b) if (c === a[j]) j++;
    return j === a.length;
  };
  // the kind a typed word names: its name, the start of its name, or its
  // letters in order from the first (thm, defn), the most frequent first
  const kindNamed = (typed, counts) => {
    const all = [...counts].sort((a, b) => b[1] - a[1]).map(([kind]) => kind);
    return all.find(kind => kind === typed) ?? all.find(kind => kind.startsWith(typed))
      ?? all.find(kind => typed.length > 1 && kind[0] === typed[0] && subsequence(typed, kind));
  };

  // A query's terms: phrases in quotes, words, and formulas. A term's text
  // is folded and without its ending, typed is folded, raw is as typed. A
  // word after a hyphen between letters is joined: it follows the word
  // before with only a dash or a space between. The last word is open,
  // still being typed, unless a space or a quote follows it. A kind typed
  // first ("def:"), or a kind's name before a number ("thm 4.2"), is the
  // kind the results are of.
  const parse = (value, counts) => {
    let rest = value.trim(), kind = null, guessed = false;
    // (two letters or more: T: V -> W is a map)
    const prefix = /^(\p{L}{2,14}):\s*/u.exec(rest);
    if (prefix && (kind = kindNamed(prefix[1].toLowerCase(), counts) ?? null)) rest = rest.slice(prefix[0].length);
    const named = /^(\p{L}{2,14})\.?\s+(\(?\d[\d.]*\)?)$/u.exec(rest);
    if (!kind && named) {
      const k = kindNamed(named[1].toLowerCase(), counts);
      if (k && k !== 'term') {
        kind = k;
        rest = named[2];
        guessed = true;
      }
    }
    // (a query that is a formula is one formula term, as typed, so that a
    // formula without dollar signs keeps the words' case rule; an opening
    // \( or \[ alone is a formula not yet typed)
    let bare = null;
    if (!pieces(rest).length && mathy(rest) && !/^\s*\\[(\[]\s*$/.test(rest)) {
      bare = rest.trim();
      rest = '';
    }
    const typedRest = bare ? `$${bare}$` : rest;
    const formulas = bare ? [bare] : [];
    rest = rest.replace(PIECE, piece => {
      formulas.push(piece);
      return ' ';
    });
    const phrases = [];
    rest = rest.replace(/"([^"]*)"?/g, (_, phrase) => {
      if (phrase.trim()) phrases.push(phrase.trim());
      return ' ';
    });
    const tokens = rest.split(/\s+/).filter(Boolean)
      .flatMap(token => token.replace(/(\p{L})[-\u2010\u2011\u2013\u2014](?=\p{L})/gu, '$1 ').split(' ').map((w, k) => ({ w, joined: k > 0 })))
      // (beside a formula, a sentence's marks are not words: "what is $x$?")
      .filter(({ w }) => !formulas.length || /[^?!.,;:]/.test(w));
    const terms = [...phrases.map(p => ({ text: folded(p), typed: folded(p), phrase: true, raw: p })),
      ...tokens.map(({ w, joined }, k) => ({ text: ending(folded(w)), typed: folded(w), phrase: false, raw: w, joined: joined && k > 0 }))];
    for (const term of terms) {
      const end = term.typed.slice(term.text.length);
      if (end) term.ends = end === 'ies' ? ['y', end] : [end];
    }
    for (const term of terms) {
      term.words = term.text.split(' ').length;
      // (a Greek letter's name, for the labels: sigma finds σ-algebra)
      const letter = !term.phrase && symbolOf(term.raw);
      if (letter) term.letter = folded(letter);
    }
    // (not after a quote, or in quotes not closed yet)
    if (tokens.length && !/["\s]$/.test(value) && !((value.match(/"/g)?.length ?? 0) % 2)
      && !(formulas.length && value.trimEnd().endsWith(formulas.at(-1)))) {
      terms.at(-1).open = true;
    }
    for (const f of formulas) terms.push({ text: f, typed: f, phrase: true, formula: f, raw: '', words: 1 });
    return { kind, terms, guessed, typedRest };
  };

  // The index the page makes (tex8web-page.js, build): T, the page's
  // text, folded, with a line break between blocks; starts, where a word
  // starts in T; flags, for each of T's characters; lineOf, the line of
  // a display or the formula each formula's character is on, or -1, with
  // lines[id].inline for a formula in the text; region, the listed
  // heading, head, or term it is in, or 0, with regions[id] its items;
  // boxOf, the theorem, box, or proof it is in, or 0, with boxes[id] its
  // kind; and formulas, each with from and to in T. read(f) is f's line
  // as mathText writes it, readFonts(f) the same with script letters,
  // owner(f, line) the range of T each place in the line is drawn by,
  // and inside(f, line) the places inside a token's word.
  const MATH = 1, UPPER = 2, LOWER = 4, ITALIC = 8, SIGN = 16, DISPLAY = 32;
  // the case of T's character at i is the case of c
  const sameCase = (index, i, c) => c !== c.toLowerCase() ? (index.flags[i] & UPPER) > 0 : c !== c.toUpperCase() ? (index.flags[i] & UPPER) === 0 : true;
  const listed = (index, s, e) => !index.region[s] || index.region[s] !== index.region[e - 1];
  // the words of T: their starts, the blocks' ends, and the words with
  // their counts, for typos
  const prepare = index => {
    if (index.words) return index.words;
    const { T, n, starts } = index, at = [], breaks = [];
    for (let i = 0; i < n; i++) {
      const c = T.charCodeAt(i);
      if (c === 10) breaks.push(i);
      else if (starts[i] && letter(c)) at.push(i);
    }
    return index.words = { wordAt: Int32Array.from(at), breaks: Int32Array.from(breaks), vocab: null };
  };
  const vocabulary = index => {
    const words = prepare(index);
    if (words.vocab) return words.vocab;
    const { T, starts } = index, vocab = new Map();
    for (const i of words.wordAt) {
      let j = i + 1;
      while (j < T.length && letter(T.charCodeAt(j)) && !starts[j]) j++;
      const word = T.slice(i, j);
      if (/^\p{L}{3,}$/u.test(word)) vocab.set(word, (vocab.get(word) ?? 0) + 1);
    }
    return words.vocab = vocab;
  };
  // the last place of a sorted array at or before x
  const below = (array, x) => {
    let lo = 0, hi = array.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (array[mid] <= x) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found;
  };

  // A word without its ending is found where the word ends, or goes on
  // with the ending (ends): lens finds lens and len, not length
  const stemEnds = (s, e, ends) => !letter(s.charCodeAt(e)) || ends.some(end => s.startsWith(end, e));
  // a term in T at word starts, and a number only where the text's number
  // ends (3.2 is not in 3.21), or, still being typed, only before a dot
  const occurrences = (index, text, start = true, open = false, ends = null) => {
    const { T, starts } = index, found = [];
    const last = text.charCodeAt(text.length - 1);
    for (let i = T.indexOf(text); i >= 0; i = T.indexOf(text, i + 1)) {
      const e = i + text.length;
      if (start && !starts[i]) continue;
      if (digit(last) && (digit(T.charCodeAt(e)) || (((T[e] === '.' && !open) || T[e] === ',') && digit(T.charCodeAt(e + 1))))) continue;
      if (ends && !stemEnds(T, e, ends)) continue;
      found.push([i, e]);
    }
    return found;
  };
  // whether a label's key i to e is at a word's start, and a number in it
  // whole (open: a number typed with a last ".", as in "2.")
  const wordIn = (key, i, e, open) => {
    if (i && letter(key.charCodeAt(i - 1)) && !(digit(key.charCodeAt(i)) && !digit(key.charCodeAt(i - 1)))) return false;
    if (i && digit(key.charCodeAt(i)) && (digit(key.charCodeAt(i - 1)) || key[i - 1] === '.')) return false;
    return !(digit(key.charCodeAt(e - 1)) && (digit(key.charCodeAt(e)) || (key[e] === '.' && !open && digit(key.charCodeAt(e + 1)))));
  };
  // a term in a label, at a word's start, and a number as a whole
  const inLabel = (key, text, open = false, ends = null) => {
    for (let i = key.indexOf(text); i >= 0; i = key.indexOf(text, i + 1)) {
      const e = i + text.length;
      if ((!ends || stemEnds(key, e, ends)) && wordIn(key, i, e, open)) return true;
    }
    return false;
  };
  // a word in a label, where a word starts, and a number where a number
  // ends, for the words of a formula query
  const has = (s, word, starts) => {
    for (let i = s.indexOf(word); i >= 0; i = s.indexOf(word, i + 1)) {
      if (!starts || (begins(s.charCodeAt(i), s.charCodeAt(i - 1), s.charCodeAt(i - 2), true)
        && !(digit(word.charCodeAt(word.length - 1)) && digit(s.charCodeAt(i + word.length))))) return true;
    }
    return false;
  };
  // One typed letter does not match the kind word of a statement or an
  // equation: p finds "Proposition 8.1 (Poisson)" by Poisson only
  const kindEnd = item => (item.box || item.group === 3) && /^\p{L}/u.test(item.key) ? item.key.indexOf(' ') + 1 : 0;
  const nameKey = (item, text) => text.length === 1 ? item.key.slice(kindEnd(item)) : item.key;

  // whether a match keeps the case of each letter typed where it lies in
  // a formula, until a letter that matched folded
  const keepsCase = (index, raw, s, e) => {
    const { T, flags } = index, typed = [...raw.replace(/\s+/g, '')];
    for (let i = s, k = 0; i < e && k < typed.length; i++) {
      if (T[i] === ' ') continue;
      if (T[i] !== folded(typed[k])) return true;
      if ((flags[i] & MATH) && (flags[i] & (UPPER | LOWER)) && (typed[k] !== typed[k].toLowerCase()) !== ((flags[i] & UPPER) > 0)) return false;
      k++;
    }
    return true;
  };
  // a corrected word as the page spells it, with its accents, in lower
  // case
  const spelled = (index, word) => {
    const [at] = occurrences(index, word);
    return at ? index.spell(at[0], at[1]).toLowerCase() : word;
  };

  // One letter wrong, missing, added, or two swapped: Damerau distance 1
  const near = (a, b) => {
    if (a === b) return true;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    let i = 0;
    while (i < la && i < lb && a[i] === b[i]) i++;
    if (la === lb) {
      if (a.slice(i + 1) === b.slice(i + 1)) return true;
      return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
    }
    return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  };
  // the page's word or word start nearest a typed word of four letters or
  // more: the same first letter, one edit away, the most often used
  const corrected = (index, typed) => {
    if (!/^\p{L}{4,}$/u.test(typed)) return null;
    const scores = new Map();
    for (const [word, n] of vocabulary(index)) {
      if (word[0] !== typed[0]) continue;
      for (const length of [typed.length - 1, typed.length, typed.length + 1]) {
        if (word.length < length) continue;
        const start = word.slice(0, length);
        if (near(typed, start)) scores.set(start, (scores.get(start) ?? 0) + n + (length === word.length ? 0.5 : 0));
      }
    }
    let best = null;
    for (const [start, n] of scores) if (!best || n > best[1]) best = [start, n];
    return best?.[0] ?? null;
  };

  // A formula's line with the case of Latin letters kept, a character for
  // each of lineFolded's (Greek keeps its case in both)
  const lineExact = s => {
    let out = '';
    for (const c of s) {
      const f = c < '\x80' ? c.toLowerCase() : typed[c] ?? fold(c);
      if (!f.trim()) continue;
      if (f >= '\x80') {
        out += symbol(c);
        continue;
      }
      const d = c.normalize('NFKD');
      out += d !== d.toLowerCase() ? f.toUpperCase() : f;
    }
    return joinLine(out, 'T');
  };
  // The font of each letter and digit of lineFolded's line: b bold, s
  // script, k double-struck, f fraktur, n sans serif, m monospace, and .
  // for the rest. Other characters are kept, so joinLine changes the two
  // lines alike.
  const LETTERLIKE = { 'ℂ': 'k', 'ℍ': 'k', 'ℕ': 'k', 'ℙ': 'k', 'ℚ': 'k', 'ℝ': 'k', 'ℤ': 'k', 'ℬ': 's', 'ℰ': 's', 'ℱ': 's', 'ℋ': 's',
    'ℐ': 's', 'ℒ': 's', 'ℳ': 's', 'ℛ': 's', 'ℯ': 's', 'ℊ': 's', 'ℴ': 's', 'ℭ': 'f', 'ℌ': 'f', 'ℑ': 'f', 'ℜ': 'f', 'ℨ': 'f' };
  const FONT_RANGES = [[0x1D400, 0x1D433, 'b'], [0x1D468, 0x1D49B, 'b'], [0x1D49C, 0x1D503, 's'], [0x1D504, 0x1D537, 'f'],
    [0x1D538, 0x1D56B, 'k'], [0x1D56C, 0x1D59F, 'f'], [0x1D5A0, 0x1D66F, 'n'], [0x1D670, 0x1D6A3, 'm'], [0x1D6A8, 0x1D6E1, 'b'],
    [0x1D71C, 0x1D755, 'b'], [0x1D756, 0x1D7CB, 'n'], [0x1D7CE, 0x1D7D7, 'b'], [0x1D7D8, 0x1D7E1, 'k'], [0x1D7E2, 0x1D7F5, 'n'],
    [0x1D7F6, 0x1D7FF, 'm']];
  const fontClass = c => {
    const k = c.codePointAt(0);
    return k < 0x2100 ? '.' : LETTERLIKE[c] ?? FONT_RANGES.find(r => k >= r[0] && k <= r[1])?.[2] ?? '.';
  };
  // (a letter typed in a font of its own, as ℝ or 𝐗, which a formula has)
  const styledLetter = c => c >= '\u2100' && fontClass(c) !== '.';
  const lineFonts = s => {
    let out = '';
    for (const c of s) {
      const f = c < '\x80' ? c.toLowerCase() : typed[c] ?? fold(c);
      if (!f.trim()) continue;
      const g = f < '\x80' ? f : symbol(c);
      out += /[\p{L}\p{N}]/u.test(g) ? fontClass(c).repeat(g.length) : g;
    }
    return joinLine(out);
  };
  // which { and } of a line are the braces of a script, ^{ or _{ and its
  // closing brace
  const scriptBraces = line => {
    const mask = new Uint8Array(line.length), open = [];
    for (let k = 0; k < line.length; k++) {
      if (line[k] === '{') open.push(mask[k] = +(line[k - 1] === '^' || line[k - 1] === '_'));
      else if (line[k] === '}') mask[k] = open.pop() ?? 0;
    }
    return mask;
  };
  // a formula's lines, made on first use
  const lineOf = (index, f) => f.line ??= lineFolded(index.read(f));
  const exactOf = (index, f) => f.exact ??= lineExact(index.read(f));
  const fontsOf = (index, f) => f.fonts ??= lineFonts(index.readFonts(f));
  const bracesOf = (index, f) => f.braces ??= scriptBraces(lineOf(index, f));
  // the line without its scripts' ^, _, and braces, each character with
  // its place in the line, so that X* finds X^*
  const plainOf = (index, f) => {
    if (f.plain) return f.plain;
    const line = lineOf(index, f), braces = bracesOf(index, f), map = [];
    let text = '';
    for (let k = 0; k < line.length; k++) {
      if (!(line[k] === '^' || line[k] === '_' || braces[k])) {
        text += line[k];
        map.push(k);
      }
    }
    return f.plain = { text, map };
  };
  // each of a formula's lines, made ahead of a search (tex8web-page.js
  // makes them while the page is idle)
  const prepareFormula = (index, f) => {
    exactOf(index, f);
    fontsOf(index, f);
    plainOf(index, f);
  };

  // A formula of a page typeset in the browser, read from its TeX, as
  // ui/lazy typesets a formula only once it is in view. Its equation
  // numbers and labels are left out, as they are found as the equation.
  const bareTex = tex => tex.replace(/\\(?:tag\*?|label)\s*\{[^{}]*\}|\\no(?:number|tag)(?![a-zA-Z])/g, '');
  // the rows of an aligned display, each read in its environment: split
  // at each \\ outside braces and inner environments, without the \\'s
  // star or its space, as \\[4pt]
  const texRows = tex => {
    const env = /^\s*\\begin\{([a-z]+\*?)\}([^]*)\\end\{\1\}\s*$/.exec(tex);
    if (!env) return [tex];
    const body = env[2], rows = [];
    let depth = 0, from = 0;
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '\\') {
        if (body[i + 1] === '\\' && !depth) {
          rows.push(body.slice(from, i));
          from = i + 2 + (/^\*?(?:\[[^\]]*\])?/.exec(body.slice(i + 2))[0].length);
        } else if (body.startsWith('begin{', i + 1)) depth++;
        else if (body.startsWith('end{', i + 1)) depth--;
        i++;
      }
    }
    rows.push(body.slice(from));
    return rows.map(row => `\\begin{${env[1]}}${row}\\end{${env[1]}}`);
  };
  // (commands whose name is not drawn: the reader's structure and fonts)
  const UNDRAWN = /^(?:begin|end|left|right|middle|frac|dfrac|tfrac|sqrt|big+[lr]?|Big+[lr]?|operatorname|mathop)$/;
  // The formula's line, and data, its rows' lines joined by "; ", which a
  // row shows. chars are the characters of data but the signs of scripts,
  // ^, _, and their braces, and the spaces, which end a word; each with its
  // token, its row, and its place in data. A letter is a token of its own,
  // as an mi of MathJax's, but in a name of two letters or more that a
  // command writes (\max, \operatorname{Var}, \text{for all}), which is
  // one token and upright.
  const texChars = (tex, display) => {
    tex = bareTex(tex);
    const names = new Set();
    for (const [, command, arg] of tex.matchAll(/\\([a-zA-Z]+)\*?\s*(?:\{([^{}]*)\})?/g)) {
      if (TEXT.has(command) || FONTS.has(command) || command === 'operatorname') {
        for (const word of arg?.match(/[A-Za-z]{2,}/g) ?? []) names.add(word);
      } else if (command.length > 1 && !UNDRAWN.test(command) && !symbolOf(`\\${command}`)) names.add(command);
    }
    const chars = [];
    let data = '';
    (display ? texRows(tex) : [tex]).forEach((row, r) => {
      const line = texLine(row) ?? '', braces = [];
      let token = null, offset = 0, gap = false, nameEnd = 0;
      if (r) data += '; ';
      const base = data.length;
      data += line;
      for (const c of line) {
        const k = offset;
        offset += c.length;
        if (c === '{') braces.push(line[k - 1] === '^' || line[k - 1] === '_');
        const brace = c === '{' ? braces.at(-1) : c === '}' ? braces.pop() : false;
        if (c === '^' || c === '_' || brace || !c.trim()) {
          token = null;
          gap ||= !c.trim();
          continue;
        }
        const letter = /[A-Za-z]/.test(c);
        if (!(letter && k < nameEnd)) {
          let name = '';
          if (letter) for (const n of names) if (n.length > name.length && line.startsWith(n, k)) name = n;
          nameEnd = k + name.length;
          token = { name: !!name };
        }
        // (the T of a transpose, which texLine writes for ⊤, is a sign)
        const sign = c === 'T' && (line[k - 1] === '^' || line.slice(k - 2, k) === '^{');
        chars.push({ char: c, token, row: r, at: base + k, italic: !token.name && /\p{L}/u.test(c), gap, sign });
        gap = false;
      }
    });
    return { chars, data, line: texLine(tex) ?? '' };
  };

  // A query searched in the formulas, as a formula: by its words' folded
  // text in T and the labels, and as its line, matched in each formula's
  // line (texLine reads a typed formula). Without a mode the query is
  // typed bare; formula is the inside of $…$, matched with its case,
  // and literal the whole $…$ with its dollar signs, drawn in a formula
  // as \$x\$. A typed font must match; when nothing does, the fonts are
  // ignored (shownFor). A capital typed, or a mode, matches case; when
  // nothing does, case is ignored (anyCase). Each search runs at words'
  // starts, else, if nothing matches, inside words.
  const formulaSearch = (ctx, value, mode = null) => {
    const key = `${mode}\n${value}`;
    if (ctx.cache.has(key)) return ctx.cache.get(key);
    const result = searchFormula(ctx, value, mode);
    ctx.cache.set(key, result);
    return result;
  };
  const searchFormula = (ctx, value, mode) => {
    const { index, items } = ctx, none = { found: [], hits: [], inside: false, shownFor: null, anyCase: false };
    if (!mode && /^\s*\\[(\[]\s*$/.test(value)) return none;
    if (!mode && /\\\$/.test(value)) return formulaSearch(ctx, value.trim(), 'literal');
    const w = !mode && /^\s*(?:(\$\$?)([^$]+)(\$\$?)?|(\\\()((?:(?!\\\)).)+)(\\\))?|(\\\[)((?:(?!\\\]).)+)(\\\])?)\s*$/s.exec(value);
    const inner = w ? w[2] ?? w[5] ?? w[8] : null;
    if (inner?.trim()) {
      const a = formulaSearch(ctx, inner, 'formula');
      const b = w[1] && w[3] ? formulaSearch(ctx, value.trim(), 'literal') : null;
      // (drawn dollar signs match their letters' case, never ignored)
      if (!b || b.anyCase) return a;
      const wide = b.hits;
      const hits = [...a.hits.filter(([s, e]) => !wide.some(([ws, we]) => ws <= s && e <= we)), ...wide].sort((x, y) => x[0] - y[0]);
      return { found: [...new Set([...a.found, ...b.found])], hits, inside: a.inside && b.inside, shownFor: a.shownFor, anyCase: a.anyCase && !wide.length };
    }
    const words = (mode === 'literal' ? [value] : value.trim().split(/\s+/)).filter(word => word.replaceAll('\\', ''));
    const keys = words.map(word => folded(word.replaceAll('\\', ''))), q = keys.join(' ');
    const symbols = words.map(symbolOf), command = words.some(word => word.includes('\\'));
    // (a letter typed in its font, as ℝ, is a formula's letter, as \mathbb{R})
    const lettered = [...value].some(styledLetter);
    let math = mode === 'literal' ? value.replace(/\\\$/g, '$')
      : words.map(word => word.replace(/\\?[a-z]+/gi, name => symbolOf(name) ?? name.replace('\\', ''))).join('').replaceAll('\\', '');
    // (TeX is read over the whole query, with a Greek letter's name as the
    // letter: sigma^2 is \sigma^2. A brace between dollar signs groups)
    if (mode !== 'literal' && (value.includes('\\') || /[\^_/'*]/.test(lineFolded(math)) || (mode === 'formula' && /[{}]/.test(value)))) {
      math = texLine(value.replace(/(?<![\\\p{L}])\p{L}+/gu, name => symbolOf(name) ? `\\${name}` : name)) ?? math;
    }
    const flat = lineFolded(math);
    if (!flat && (mode || command)) return none;
    const fonts = lineFonts(math);
    let useFonts = /[bskfnm]/.test(fonts);
    // (the T of a transpose is no capital)
    let exact = mode || /\p{Lu}/u.test(math.normalize('NFKC').replace(/\^\{?[T⊤⊺]\}?/g, '')) ? lineExact(math) : null;
    const { T, region, regions } = index;
    const run = start => {
      const found = items.filter(item => keys.every((key, i) => (!mode && !words[i].includes('\\') && has(item.key, key, start))
        || item.symbols.has(symbols[i])));
      // (one letter or digit is looked for in the text, as a variable;
      // one symbol, or a command of one, is searched here)
      if (!mode && !lettered && q.length < 2 && q < '\x80' && !(flat && (q || command) && !/^[\p{L}\p{N}]$/u.test(flat))) return [found, []];
      const hits = [];
      for (let i = command || mode || lettered ? -1 : T.indexOf(q); i >= 0; i = T.indexOf(q, i + 1)) {
        const e = i + q.length;
        if (start && (!index.starts[i] || (digit(q.charCodeAt(q.length - 1)) && digit(T.charCodeAt(e))))) continue;
        if (listed(index, i, e)) hits.push([i, e]);
      }
      if (words.length === 1 && symbols[0] && mode !== 'literal') {
        const c = symbols[0], f = c.toLowerCase();
        for (let i = T.indexOf(f); i >= 0; i = T.indexOf(f, i + 1)) {
          if (sameCase(index, i, c) && listed(index, i, i + f.length)) hits.push([i, i + f.length]);
        }
      }
      if (command || mode || lettered || /[\^_/'*]/.test(flat)) {
        const end = flat.charCodeAt(flat.length - 1);
        // (each character a hit covers, so that a formula's match is
        // tested in its own length, not against every hit)
        const covered = new Uint8Array(index.n + 1);
        for (const [a, b] of hits) covered.fill(1, a, b);
        for (const f of index.formulas) {
          const line = lineOf(index, f), matches = [];
          for (let i = line.indexOf(flat); i >= 0; i = line.indexOf(flat, i + 1)) matches.push(Array.from({ length: flat.length }, (_, k) => i + k));
          // (a query with no ^ or _ finds its characters at any height)
          if (!/[\^_]/.test(flat) && /[\^_]/.test(line)) {
            const { text, map } = plainOf(index, f);
            for (let i = text.indexOf(flat); i >= 0; i = text.indexOf(flat, i + 1)) {
              const at = map.slice(i, i + flat.length);
              if (at.at(-1) - at[0] + 1 !== flat.length) matches.push(Object.assign(at, { next: text.charCodeAt(i + flat.length) }));
            }
          }
          for (const at of matches) {
            const i = at[0], next = at.next ?? line.charCodeAt(at.at(-1) + 1);
            // (a brace typed alone is a drawn brace, not a script's)
            if ((flat === '{' || flat === '}') && bracesOf(index, f)[i]) continue;
            if (useFonts && !at.every((p, k) => !'bskfnm'.includes(fonts[k]) || fontsOf(index, f)[p] === fonts[k])) continue;
            if (exact) {
              const drawn = exactOf(index, f);
              if (drawn.length === line.length && at.map(p => drawn[p]).join('') !== exact) continue;
            }
            if (start && (!begins(line.charCodeAt(i), line.charCodeAt(i - 1), line.charCodeAt(i - 2), (f.inside ??= index.inside(f, line))[i] === 1)
              || (digit(end) && digit(next)))) continue;
            const owner = f.owner ??= index.owner(f, line);
            // (the signs ^ _ { } of a match mark nothing of their own)
            let own = at.filter(p => !'^_{}'.includes(line[p]));
            if (!own.length) own = [i, at.at(-1)];
            const s = Math.min(...own.map(p => owner[p][0])), e = Math.max(...own.map(p => owner[p][1]));
            if (!listed(index, s, e)) {
              for (const item of regions[region[s]] ?? []) if (!found.includes(item)) found.push(item);
            } else if (!covered.subarray(s, e).includes(1)) {
              hits.push([s, e]);
              covered.fill(1, s, e);
            }
          }
        }
      }
      hits.sort((a, b) => a[0] - b[0]);
      return [found, hits];
    };
    const both = () => {
      let [found, hits] = run(true), inside = false;
      if (!found.length && !hits.length) {
        [found, hits] = run(false);
        inside = found.length + hits.length > 0;
      }
      return { found, hits, inside };
    };
    let result = both(), shownFor = null, anyCase = false;
    if (useFonts && !result.found.length && !result.hits.length) {
      useFonts = false;
      result = both();
      if (result.found.length || result.hits.length) shownFor = withoutFonts(value);
    }
    if (exact && !result.found.length && !result.hits.length) {
      exact = null;
      result = both();
      anyCase = result.found.length + result.hits.length > 0;
    }
    result.found.sort((a, b) => a.group - b.group || b.whole.has(q) - a.whole.has(q) || a.order - b.order);
    return { ...result, shownFor, anyCase };
  };

  // The matches of every term in one block. One term: each of its
  // matches. Several: in each block that has them all, the smallest
  // window of words with one of each, ranked by its tier (0 the exact
  // phrase, 1 any other) and then its cost: the words between, and 3
  // more out of order. A window is at most MAX_SPAN words.
  const MAX_SPAN = 50;
  // One letter alone is a variable: not before another letter (a digit
  // may follow, as σ² is σ2), unless it is an italic math letter, as the X
  // of XA; not a sign read as a letter, as the T of a transpose
  const aloneAt = (index, i) => {
    const { T, flags } = index, next = T.charCodeAt(i + 1);
    return !(flags[i] & SIGN) && (!letter(next) || digit(next) || (flags[i] & ITALIC) > 0);
  };
  // the places of one letter alone, at a word's start or as an italic math
  // letter after another, as p in d_p, made once for each letter
  const loneOf = (index, c) => {
    const cache = index.lone ??= new Map();
    if (cache.has(c)) return cache.get(c);
    const { T, starts, flags } = index, found = [];
    for (let i = T.indexOf(c); i >= 0; i = T.indexOf(c, i + 1)) {
      if ((starts[i] || (flags[i] & ITALIC)) && aloneAt(index, i)) found.push([i, i + 1]);
    }
    cache.set(c, found);
    return found;
  };
  const textHits = (ctx, terms, start, anyCase = false) => {
    const { index } = ctx, { T, flags } = index;
    // (the last search of the words' matches inside labels)
    ctx.termed = [];
    // (a digit typed alone, as a letter is)
    const alone = (term, e) => term.text.length > 1 || !/[\p{L}\p{N}]/u.test(term.text) || aloneAt(index, e - 1);
    // A last term of one letter after another term is being typed, and
    // also starts the word right after the term before ("kl p" finds "KL
    // projection")
    const last = terms.length - 1;
    const typing = last > 0 && terms[last].open && terms[last].text.length === 1 && /[\p{L}\p{N}]/u.test(terms[last].text);
    // A query with a capital matches the case of each letter it finds in a
    // formula; prose ignores case
    const cased = !anyCase && terms.some(term => /\p{Lu}/u.test(term.raw ?? ''));
    const caseOk = (term, s, e) => {
      const raw = [...term.raw ?? ''];
      for (let k = 0; k < raw.length && s + k < e; k++) {
        const i = s + k;
        // (a folded or dotted match: the rest is not compared)
        if (T[i] !== folded(raw[k])) break;
        if ((flags[i] & MATH) && (flags[i] & (UPPER | LOWER)) && (raw[k] !== raw[k].toLowerCase()) !== ((flags[i] & UPPER) > 0)) return false;
      }
      return true;
    };
    const find = term => {
      if (term.formula) {
        const result = formulaSearch(ctx, term.formula);
        if (result.shownFor) ctx.said.shownFor = result.shownFor;
        if (result.anyCase && result.hits.length) ctx.said.anyCase = true;
        return result.hits.slice();
      }
      if (/^\p{L}$/u.test(term.text)) {
        const lone = loneOf(index, term.text);
        return cased ? lone.filter(([s, e]) => caseOk(term, s, e)) : lone;
      }
      const found = occurrences(index, term.text, start, term.open, term.ends);
      // (a short word of letters, with dots between: iid finds i.i.d.)
      if (!term.phrase && /^\p{L}{2,4}$/u.test(term.text)) found.push(...occurrences(index, [...term.text].join('.'), start));
      // (a Greek letter's name, in its case, and with digits after it, as
      // sigma2 finds σ²)
      const named = !term.phrase && /^(\p{L}+?)(\p{N}*)$/u.exec(term.raw ?? '');
      const symbolic = named && symbolOf(term.raw) ? [symbolOf(term.raw), ''] : named?.[2] && symbolOf(named[1]) ? [symbolOf(named[1]), named[2]] : null;
      if (symbolic) {
        const [c, digits] = symbolic;
        for (const [s, e] of occurrences(index, folded(c) + digits, false)) if (sameCase(index, s, c)) found.push([s, e]);
      }
      found.sort((a, b) => a[0] - b[0]);
      return cased ? found.filter(([s, e]) => caseOk(term, s, e)) : found;
    };
    // (a match inside a listed label is kept apart, for the rows that show
    // its words: termed)
    const lists = terms.map((term, k) => find(term).filter(([s, e]) => {
      if (listed(index, s, e)) return (typing && k === last) || alone(term, e);
      if (alone(term, e)) ctx.termed.push([s, e]);
      return false;
    }));
    if (typing) {
      const term = terms[last], length = term.text.length, after = [];
      for (const [, e] of lists[last - 1]) {
        let j = e;
        while (T[j] === ' ') j++;
        if (j > e && index.starts[j] && T.startsWith(term.text, j) && listed(index, j, j + length) && (!cased || caseOk(term, j, j + length))) after.push([j, j + length]);
      }
      const at = new Set(after.map(([s]) => s));
      lists[last] = [...lists[last].filter(([s, e]) => !at.has(s) && alone(term, e)), ...after].sort((a, b) => a[0] - b[0]);
    }
    if (lists.some(list => !list.length)) return [];
    if (terms.length === 1) return lists[0].map(([s, e]) => ({ s, e, parts: [[s, e]], tier: 0, span: 0 }));
    const { wordAt, breaks } = prepare(index);
    const joint = /^[\s\-\u2010-\u2015\u2212]+$/;
    const byBlock = lists.map(list => {
      const map = new Map();
      for (const [s, e] of list) {
        const b = below(breaks, s);
        if (!map.has(b)) map.set(b, []);
        map.get(b).push({ s, e, o: below(wordAt, s) });
      }
      return map;
    });
    const rarest = byBlock.reduce((a, b) => b.size < a.size ? b : a);
    const hits = [];
    for (const block of rarest.keys()) {
      if (!byBlock.every(map => map.has(block))) continue;
      const events = [];
      byBlock.forEach((map, k) => map.get(block).forEach(o => events.push({ ...o, k })));
      events.sort((a, b) => a.o - b.o || a.k - b.k);
      const need = terms.length, have = new Array(need).fill(0);
      let covered = 0, best = null;
      for (let lo = 0, hi = 0; hi < events.length; hi++) {
        if (!have[events[hi].k]++) covered++;
        while (covered === need) {
          // (each term's last match in the window)
          const pick = new Array(need);
          for (let j = lo; j <= hi; j++) pick[events[j].k] = events[j];
          const span = events[hi].o - events[lo].o - (need - 1);
          const ordered = pick.every((ev, k) => !k || ev.o > pick[k - 1].o);
          const exact = ordered && pick.every((ev, k) => !k || ev.o === pick[k - 1].o + terms[k - 1].words);
          const joinedOk = pick.every((ev, k) => !terms[k].joined || (ev.o === pick[k - 1].o + 1 && joint.test(T.slice(pick[k - 1].e, ev.s))));
          if (joinedOk && span <= MAX_SPAN) {
            const tier = exact ? 0 : 1, cost = span + (ordered ? 0 : 3);
            if (!best || tier < best.tier || (tier === best.tier && cost < best.cost)) best = { pick, tier, cost };
          }
          if (!--have[events[lo].k]) covered--;
          lo++;
        }
      }
      if (!best) continue;
      const parts = best.pick.map(ev => [ev.s, ev.e]).sort((a, b) => a[0] - b[0]);
      hits.push({ s: parts[0][0], e: parts.at(-1)[1], parts, tier: best.tier, span: best.cost });
    }
    return hits;
  };

  // Hits on one line of a display, or in one formula, share a row. Then a
  // hit joins an earlier row of its paragraph when both fit one row
  // (fits); a display's rows stay apart, as does a formula's row that is
  // not in the text. Each row of the text then has also: the other rows'
  // matches in its paragraph, and the matches inside a listed label there
  // (termed), which it marks where its words reach them. (Both change the
  // hits, which each search makes anew.)
  const byLine = (index, hits) => {
    const out = [], at = new Map();
    for (const hit of hits) {
      const id = index.lineOf[hit.s], same = id >= 0 && at.get(id);
      if (!same) {
        hit.count = 1;
        if (id >= 0) at.set(id, hit);
        out.push(hit);
        continue;
      }
      same.parts.push(...hit.parts);
      same.s = Math.min(same.s, hit.s);
      same.e = Math.max(same.e, hit.e);
      same.line = true;
      same.inline = index.lines[id].inline;
      same.count++;
    }
    for (const hit of out) if (hit.line) hit.parts.sort((x, y) => x[0] - y[0]);
    return out;
  };
  const together = (index, list, fits, termed) => {
    const out = [], open = new Map(), { breaks } = prepare(index);
    for (const hit of list) {
      const para = below(breaks, hit.s);
      const free = !(index.flags[hit.s] & DISPLAY) && (!hit.line || hit.inline);
      const group = free && open.get(para)?.find(g => fits(Math.min(g.s, hit.s), Math.max(g.e, hit.e)));
      if (group) {
        group.parts.push(...hit.parts);
        group.parts.sort((a, b) => a[0] - b[0]);
        group.s = Math.min(group.s, hit.s);
        group.e = Math.max(group.e, hit.e);
        group.count += hit.count;
        continue;
      }
      out.push(hit);
      if (free) open.has(para) ? open.get(para).push(hit) : open.set(para, [hit]);
    }
    for (const [para, rows] of open) {
      const inTerms = termed.filter(([s]) => below(breaks, s) === para);
      for (const row of rows) row.also = [...rows.filter(other => other !== row).flatMap(other => other.parts), ...inTerms];
    }
    return out;
  };

  // The search: search({ index, items, proofs, fits }, value) returns the
  // results that are not text (found: the items, as the page lists
  // them, each with key, group, order, name, whole, symbols, and box, and
  // a term with within, the kind of the theorem it is in), the rows of
  // text (rows: hits grouped, as { s, e, parts, count, also } in T, where
  // fits(s, e) says whether T's s to e fits one row), the query's kind and
  // terms, inside when only matches inside words were found, and notes
  // for the reader:
  // corrected, the query with a typo corrected; anyCase, when a capital
  // found nothing and case was ignored; shownFor, the query without the
  // font it types, which found nothing; and missing, { kind, number },
  // when "thm 4.2" finds no theorem 4.2.
  const search = (ctx, raw) => {
    const value = typedQuery(raw);
    if (!value.replaceAll('\\', '').trim()) return null;
    const { items } = ctx, parsed = parse(value, kinds(items, ctx.proofs));
    const { kind, terms } = parsed;
    if (!parsed.guessed || items.some(item => kindOfItem(item) === kind && terms.every(term => inLabel(item.key, term.text, term.open)))) {
      return searchParsed(ctx, value, parsed);
    }
    // A kind guessed before a number that no result of the kind has: the
    // query as typed, as words ("exp 2"), or else the number alone, which
    // the notes say ("thm 4.2" with no theorem 4.2 finds 4.2)
    const typed = searchParsed(ctx, value, parse(value, new Map()), { typos: false });
    if (typed.found.length || typed.rows.length) return typed;
    return searchParsed(ctx, value, { ...parsed, kind: null }, { missing: { kind, number: terms.map(term => term.text).join(' ') } });
  };
  const searchParsed = (ctx, value, { kind, terms, guessed, typedRest }, { missing = null, typos = true } = {}) => {
    const { index, items } = ctx;
    ctx.cache = new Map();
    ctx.said = { shownFor: null, anyCase: false };
    ctx.termed = [];
    const notes = { corrected: null, anyCase: false, shownFor: null, missing };
    // (a term counts as the kind of the theorem it is in)
    const ofKind = item => kindOfItem(item) === kind || (kindOfItem(item) === 'term' && item.within === kind);
    const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matchItems = list => {
      // (a joined word follows the word before with a dash or a space)
      const joins = list.map((term, k) => term.joined && k > 0 && new RegExp(`(?:${[list[k - 1].typed, list[k - 1].letter].filter(Boolean).map(escaped).join('|')})[\\s\\-\u2010-\u2015\u2212]+(?:${[term.text, term.letter].filter(Boolean).map(escaped).join('|')})`, 'u'));
      return items.filter(item => (!kind || ofKind(item))
        && list.every(term => (term.formula && formulaSearch(ctx, term.formula).found.includes(item))
          || inLabel(nameKey(item, term.text), term.text, term.open, term.ends)
          || (term.typed !== term.text && inLabel(nameKey(item, term.typed), term.typed, term.open))
          || (term.letter && inLabel(nameKey(item, term.letter), term.letter)))
        && joins.every(join => !join || join.test(item.key)));
    };
    const q = terms.map(term => term.text).join(' ');
    // (the whole label or name first, then the item with a number typed,
    // then a label that starts with the query)
    const rank = item => {
      if (item.whole.has(q) || item.whole.has(folded(value.trim()))) return 0;
      if (/^\(?\d[\d.]*\)?$/.test(q) && (item.name === q.replace(/[()]/g, '') || inLabel(item.key, q))) return item.group ? 0 : 1;
      return nameKey(item, q).startsWith(q) ? 1 : 2;
    };
    const formulaText = typedRest.trim();
    const onlyFormula = !!formulaText && loose(formulaText);
    let found = onlyFormula ? [] : terms.length ? matchItems(terms) : items.filter(item => ofKind(item));
    let hits = [], inside = false;
    const textKinds = kind && !['section', 'equation', 'term'].includes(kind);
    // ("thm 2" looks up theorems by number, without the 2s of the text)
    const byNumber = guessed && kind && terms.length === 1 && /^\(?\d[\d.]*\)?$/.test(terms[0].text);
    const wantText = (!kind || textKinds) && terms.length > 0 && !byNumber;
    const capital = terms.some(term => /\p{Lu}/u.test(term.raw ?? ''));
    if (wantText && !onlyFormula) {
      hits = textHits(ctx, terms, true);
      if (!hits.length && capital) {
        hits = textHits(ctx, terms, true, true);
        notes.anyCase = hits.length > 0;
      }
    }
    // A query with a symbol is also searched as a formula, as written and
    // as TeX, the first held to the typed capitals. A formula's match
    // replaces the words' match of its block, so its one mark covers the
    // symbols between the words ("y-x0" marks the minus).
    if (wantText && formulaText && symbolic(formulaText)) {
      const upper = /\p{Lu}/u.test(formulaText);
      const plain = formulaSearch(ctx, formulaText).hits, tex = formulaSearch(ctx, `$${formulaText}$`);
      let spans = [...plain.filter(([s, e]) => !upper || keepsCase(index, formulaText, s, e)), ...tex.anyCase && upper ? [] : tex.hits];
      const strict = spans.length > 0;
      if (!strict && !hits.length && upper) {
        spans = [...plain, ...tex.hits];
        if (spans.length) notes.anyCase = true;
      }
      const { breaks } = prepare(index), blocks = new Set(), merged = [];
      let end = -1;
      // (sorted by start, a span overlaps one kept only if it starts
      // before the last end kept)
      for (const [s, e] of spans.sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
        if (s < end) continue;
        end = e;
        blocks.add(below(breaks, s));
        merged.push({ s, e, parts: [[s, e]], tier: 0, span: 0 });
      }
      if (merged.length) hits = [...hits.filter(hit => !blocks.has(below(breaks, hit.s))), ...merged];
      if (strict) notes.anyCase = false;
    }
    // nothing found: inside words, then a typo corrected
    if (terms.length && !found.length && !hits.length && !onlyFormula) {
      if (wantText) {
        hits = textHits(ctx, terms, false);
        inside = hits.length > 0;
      }
      if (!hits.length && typos) {
        const corrections = [];
        const fixed = terms.map(term => {
          if (term.phrase || term.formula || occurrences(index, term.text, true, false, term.ends).length) return term;
          const better = corrected(index, term.typed);
          if (!better || better === term.typed) return term;
          corrections.push([term.typed, better]);
          return { ...term, text: better, typed: better, ends: null };
        });
        if (corrections.length) {
          found = matchItems(fixed);
          if (wantText) hits = textHits(ctx, fixed, true);
          // (the query as typed, each corrected word as the page spells
          // it, and not when only case or accents change)
          const query = value.trim().replace(/[\p{L}\p{N}'’]+/gu, word => {
            const better = corrections.find(([typed]) => typed === folded(word))?.[1];
            return better ? spelled(index, better) : word;
          });
          if ((found.length || hits.length) && folded(query) !== folded(value.trim())) notes.corrected = query;
        }
      }
    }
    if (textKinds) hits = hits.filter(hit => index.boxes[index.boxOf[hit.s]] === kind);
    found.sort((a, b) => a.group - b.group || rank(a) - rank(b) || a.order - b.order);
    // statements before proofs, then nearer words, then the page's order
    // (as one number, as the rank of a long list is sorted on each key)
    const rankOf = hit => ((hit.tier * 2 + (kind !== 'proof' && index.boxes[index.boxOf[hit.s]] === 'proof')) * 13 + Math.min(hit.span, 12)) * index.n + hit.s;
    for (const hit of hits) hit.rank = rankOf(hit);
    hits.sort((a, b) => a.rank - b.rank);
    if (!notes.corrected) {
      if (ctx.said.shownFor && hits.length) notes.shownFor = ctx.said.shownFor;
      else if (ctx.said.anyCase && hits.length) notes.anyCase = true;
    }
    return { found, rows: together(index, byLine(index, hits), ctx.fits, ctx.termed), kind, terms, inside, notes };
  };

  // the end of a mark in s that ends at e, with a folded plural or
  // possessive after it ("squares" for square)
  const markEnd = (s, e) => e + (/^(?:['’]s|es|s)(?![\p{L}\p{N}])/u.exec(s.slice(e, e + 3))?.[0].length ?? 0);
  // The marks in a label's folded text key: each term where inLabel finds
  // it, with its markEnd. One letter is not
  // marked in the kind word the label starts with, when it is the item's
  // ("p" in "Proposition 8.1 (Poisson)").
  const labelMarks = (key, terms, item = null) => {
    const marked = new Set(), kindWord = item ? item.key.slice(0, kindEnd(item)) : '', at = key.search(/\S/);
    const afterKind = kindWord && key.startsWith(kindWord, at) ? at + kindWord.length : 0;
    for (const term of terms) {
      if (term.formula) continue;
      for (const text of new Set([term.text, term.typed, term.letter].filter(Boolean))) {
        for (let i = key.indexOf(text); i >= 0; i = key.indexOf(text, i + 1)) {
          const e = i + text.length;
          if ((text.length === 1 && i < afterKind) || !wordIn(key, i, e, term.open)) continue;
          for (let k = i, end = markEnd(key, e); k < end; k++) if (key[k] !== ' ') marked.add(k);
        }
      }
    }
    return marked;
  };

  // How often a defined term is used: its places outside the listed
  // labels, as a search for it finds them, and those of an abbreviation
  // given right after it (as a word, or with a plural s), but the one in
  // T's part given
  const uses = (index, label, abbreviation = null, given = -1) => {
    const typed = folded(label), text = ending(typed), end = typed.slice(text.length);
    const own = occurrences(index, text, true, false, end ? (end === 'ies' ? ['y', end] : [end]) : null);
    const short = abbreviation ? occurrences(index, folded(abbreviation), true, false, ['s']).filter(([s]) => index.partOf[s] !== given) : [];
    return [...own, ...short].filter(([s, e]) => listed(index, s, e)).length;
  };

  // A row of the text: the pieces of its paragraph, T's from to to, that it
  // shows, each [a, b), joined by "…", with "…" before the first when a >
  // from and after the last when b < to or more is set (the statement goes
  // on past its paragraph, into a display). width(x, y) is the drawn width
  // of T's x to y, dots that of "…", joint that of " … ", room the row's,
  // and marks the stretches marked, in order. A row starts and ends only at
  // a space outside a formula. Tried in turn, until one fits: the words up
  // to `ahead` characters before the first mark (fewer as the marks
  // spread), then 10, 3, and none, with the words after the last mark
  // filling the row; then a piece for each mark, or for the marks of one
  // formula, with fewer words around it; then the first marks alone. A
  // row whose paragraph ends with room left starts at a sentence's start,
  // when one of the four earliest words that fit starts one, or else at
  // the earliest.
  const excerptOf = (index, marks, { from, to, room, width, dots, joint, more = false }) => {
    const { T, flags, partOf } = index;
    const cut = i => T.charCodeAt(i) === 32 && !(flags[i] & MATH);
    const words = [];
    for (let i = from; i < to;) {
      while (i < to && cut(i)) i++;
      let j = i;
      while (j < to && !cut(j)) j++;
      if (j > i) words.push([i, j]);
      i = j;
    }
    const s0 = marks[0][0], e0 = marks.at(-1)[1];
    const wordOf = i => {
      const k = words.findIndex(([, e]) => e > i);
      return k < 0 ? words.length - 1 : k;
    };
    const first = wordOf(s0), last = wordOf(e0 - 1);
    const span = (x, y) => [words[x][0], words[y][1]];
    const fits = pieces => pieces.reduce((w, [a, b]) => w + width(a, b), 0) + joint * (pieces.length - 1)
      + (pieces[0][0] > from ? dots : 0) + (pieces.at(-1)[1] < to || more ? dots : 0) <= room;
    const ahead = Math.max(8, Math.min(30, 50 - (e0 - s0)));
    for (const most of [ahead, Math.min(ahead, 10), 3, 0]) {
      let a = first;
      while (a > 0 && s0 - words[a - 1][0] <= most) a--;
      if (!fits([span(a, last)])) continue;
      let b = last;
      while (b + 1 < words.length && fits([span(a, b + 1)])) b++;
      if (b === words.length - 1 && !more && a > 0) {
        const starts = [];
        for (let c = 0; c <= a; c++) if (fits([span(c, b)])) starts.push(c);
        const sentence = c => !c || /[.!?]$/.test(T.slice(words[c - 1][0], words[c - 1][1]));
        a = starts.slice(0, 4).find(sentence) ?? starts[0];
      }
      return [span(a, b)];
    }
    const groups = [];
    for (const [s, e] of marks) {
      const g = groups.at(-1);
      if (g && flags[s] & MATH && partOf[s] === partOf[g[1] - 1]) g[1] = Math.max(g[1], e);
      else groups.push([s, e]);
    }
    if (groups.length > 1) {
      for (const [before, after] of [[1, 2], [0, 1], [0, 0]]) {
        const pieces = [];
        for (const [s, e] of groups) {
          const x = Math.max(0, wordOf(s) - before), y = Math.min(words.length - 1, wordOf(e - 1) + after), prior = pieces.at(-1);
          if (prior && x <= prior[1] + 1) prior[1] = y;
          else pieces.push([x, y]);
        }
        const spans = pieces.map(([x, y]) => span(x, y));
        if (fits(spans)) return spans;
        if (before + after) continue;
        while (spans.length > 1 && !fits(spans)) spans.pop();
        return spans;
      }
    }
    return [span(first, last)];
  };

  // The width of a piece of a formula's atoms, [x, y), in a row, as the
  // sum of each line's part: a long formula is broken into lines. atoms:
  // each with l and r, its edges on the page scaled to the row; line, the
  // line it is on; and the flags blank (draws nothing), script (raised or
  // lowered), and glyph (its character, if it is one).
  const atomWidth = (atoms, x, y) => {
    let w = 0, run = x;
    for (let k = x + 1; k <= y; k++) {
      if (k < y && atoms[k].line === atoms[k - 1].line) continue;
      w += atoms[k - 1].r - atoms[run].l;
      run = k;
    }
    return w;
  };
  // The piece of a long formula in the text with matches hits (sorted) in
  // room: the four atoms around them, fewer at the end and then the start
  // while it is too wide. Without a match, the four atoms at the side
  // toward the row's match (end: the formula's end).
  const formulaPiece = (atoms, hits, room, end = false) => {
    const i = hits[0] ?? (end ? atoms.length - 1 : 0), last = hits.at(-1) ?? i;
    let from = Math.max(0, i - 4), to = Math.min(atoms.length, last + 5);
    while (to - 1 > last && atomWidth(atoms, from, to) > room) to--;
    while (from < i && atomWidth(atoms, from, to) > room) from++;
    return trimPiece(atoms, [from, to], i);
  };
  // The pieces of a display's line alone in a row: from the first match to
  // the last, grown while it fits room, on both sides in turn, or to the
  // left first in a line of a table (leftFirst), so that the row starts
  // where its line does. Matches too far apart for one piece get a piece
  // each, joined by gap (" … "), and two less than three gaps apart share
  // one.
  const displayPieces = (atoms, hits, room, gap, leftFirst) => {
    const width = (x, y) => atomWidth(atoms, x, y);
    const i = hits[0], last = hits.at(-1);
    if (width(i, last + 1) <= room) {
      let from = i, to = last + 1;
      const left = () => from > 0 && width(from - 1, to) <= room && !!from--;
      const right = () => to < atoms.length && width(from, to + 1) <= room && !!++to;
      if (leftFirst) while (left() || right());
      else for (let grew = true; grew;) grew = right() | left();
      return [trimPiece(atoms, [from, to], i)];
    }
    let segments = [...new Set(hits)].map(n => [n, n + 1]);
    const join = slack => {
      for (let n = segments.length - 1; n > 0; n--) {
        if (width(segments[n - 1][0], segments[n][1]) <= width(...segments[n - 1]) + width(...segments[n]) + slack) {
          segments.splice(n - 1, 2, [segments[n - 1][0], segments[n][1]]);
        }
      }
    };
    join(3 * gap);
    const total = () => segments.reduce((w, [x, y]) => w + width(x, y), 0) + gap * (segments.length - 1);
    while (segments.length > 1 && total() > room) segments.pop();
    while (segments[0][1] - 1 > segments[0][0] && total() > room) segments[0][1]--;
    // (each piece grows to the right, then to the left, in turn, while the
    // row has room; two pieces that meet are one)
    for (let grew = true; grew;) {
      grew = false;
      for (let n = 0; n < segments.length; n++) {
        const seg = segments[n];
        for (const [side, step] of [[1, 1], [0, -1]]) {
          const limit = side ? segments[n + 1]?.[0] ?? atoms.length : segments[n - 1]?.[1] ?? 0;
          if (seg[side] === limit) continue;
          seg[side] += step;
          if (total() > room) seg[side] -= step;
          else grew = true;
        }
        if (segments[n + 1] && seg[1] === segments[n + 1][0]) {
          seg[1] = segments[n + 1][1];
          segments.splice(n + 1, 1);
        }
      }
      const count = segments.length;
      join(gap);
      if (segments.length < count) grew = true;
    }
    return segments.map(seg => trimPiece(atoms, seg, hits.find(n => n >= seg[0] && n < seg[1]) ?? seg[0]));
  };
  // A piece starts where an expression can: not on blank atoms, a script
  // whose base is left out, or after a closing bracket whose opening one
  // is left out; and it ends on no blank atom. first: its first match.
  const trimPiece = (atoms, [x, y], first) => {
    while (x < first && atoms[x].blank) x++;
    while (y - 1 > first && atoms[y - 1].blank) y--;
    for (let j = x, depth = 0; j < first; j++) {
      if (OPEN.has(atoms[j].glyph)) depth++;
      else if (CLOSE.has(atoms[j].glyph) && --depth < 0) {
        x = j + 1;
        depth = 0;
      }
    }
    while (x < first && (atoms[x].script || atoms[x].blank)) x++;
    return [x, y];
  };

  // Math in a row taller than its 20 px line allows: more than 28 px in
  // all, or reaching more than the line's 4 px of room above or below,
  // from its height above and below the baseline, scaled to the row (base:
  // the baseline's place in the line). Math over 64 px is drawn smaller,
  // by zoom.
  const LINE = 20, ROOM = 4, CAP = 64;
  const tallness = (above, below, base) => {
    const h = above + below;
    if (h <= LINE + 2 * ROOM && above <= base + ROOM && Math.max(above, base) + below <= LINE + ROOM) return null;
    return { zoom: h > CAP ? CAP / h : 1 };
  };

  return { fold, folded, symbol, symbolOf, digit, begins, lineFolded, joinLine,
    kindOf, atom, part, scripts, withScripts, accented, root, write, line, styled, texLine,
    typedQuery, parse, kinds, kindOfItem, ending, lineExact, lineFonts, search, prepareFormula, texRows, texChars,
    labelMarks, markEnd, uses, excerptOf, atomWidth, formulaPiece, displayPieces, tallness, MATH, UPPER, LOWER, ITALIC, SIGN, DISPLAY };
})();
