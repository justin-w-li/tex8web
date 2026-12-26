// tex8web: MathJax's TeX input, adjusted to draw math at the sizes TeX does
// (CONTRIBUTING.md, "MathJax sizes"). tex8web(config, tex) returns MathJax's
// configuration with the adjustments hooked in. tex holds lengths from the
// document, in ems of its body font (tex8web-page.tex):
//   exscale: the math extension font's size, at which TeX draws large
//     operators and big delimiters (10pt, also in an 11pt document whose
//     cmex or lmex is fixed)
//   script, scriptscript: the sizes of scripts and of scripts in scripts
//   scriptfont, scriptscriptfont: the design size in pt of their fonts
//     when these are Latin Modern's or Computer Modern's, else 0
//   boldscriptfont, boldscriptscriptfont: the design size in pt of their
//     bold math italic fonts when these are cmmib's or lmmib's, else 0,
//     for the kerns of \bm and \boldsymbol
//   rulethickness, xheight: the rules of radicals and fractions, and
//     their clearances
//   scriptrulethickness, scriptscriptrulethickness: the rules in scripts
//     and in scripts in scripts
//   heads: for each heading, its script sizes, fonts, rules, x-height,
//     exscale, and scriptquad, in ems of the heading's size, as
//     data-tex8web-math holds them for a formula in text of another size
//     (tex8web-math.tex)
//   baselineskip, jot: rows of arrays and alignments
//   arraycolsep: the columns of arrays and matrices
//   arrayrulespace, arrayruleatspace, doublerulesep: the vertical rules
//     of arrays: the width a rule adds (\arrayrulewidth when the rule
//     has width, which arydshln's \ADLnullwide or \ADLsomewide decides
//     when that package is loaded, and otherwise whether the array
//     package is loaded; else 0), the space an @ right after a rule adds
//     (half \arrayrulewidth without the array package), and the space
//     between the rules of ||
//   pt: 1pt (MathJax reads pt as a tenth of an em)
//   mathrm, textrm: lmr when the document's upright letters in math, or
//     in its text, kern as Latin Modern's, else cmr
//   amsint: which of \iint, \iiint, \iiiint, and \idotsint are
//     amsmath's, as the digits 2, 3, 4, and 0
//   boldsymbol: box when \boldsymbol is amsbsy's, which sets its argument
//     in a box, and not bm's \bm, which bm lets it be when loaded after
//     amsmath
//   arraypackage: true when \array sets its cells with array.sty's
//     template
//   amscases: false when the cases environment is not amsmath's
//   scriptquad: the quad of the symbol font of scripts, \fontdimen6
//     of \scriptfont2, which sets TeX's mu in script style
//   textwidth: the text width, the line of the page, for a \makebox or
//     \framebox in text in math whose width is a share of the line
//   columnwidth: the column width, the text width but in a document set
//     in two columns, \linewidth, \columnwidth, and \hsize for those boxes
//   descindent: a description's indent, the first level's \leftmargin,
//     which the stylesheet's --tex8web-leftmargin is
// In a page, this file configures MathJax from the page's tex8web-config
// (at the end); prerender.mjs calls tex8web() itself, with sizes: the
// page's --tex8web-<name>-size values by name, which a page reads from its
// styles.
//
// Code marked "internal" uses MathJax's internals, so MathJax's version is
// pinned in package.json.
function tex8web(config, tex, sizes) {
  const startup = config.startup = config.startup || {};
  const loader = config.loader = config.loader || {};

  // \big and co.: delimiters of TeX's sizes. MathJax asks for 1.2em and up,
  // a little above its glyph for \big, which then comes out a size larger.
  const bigSizes = {big: 1.19, Big: 1.79, bigg: 2.39, Bigg: 2.99};
  function sizeBigDelimiters() {
    // (internal: the macro map, and a macro's arguments)
    const macros = MathJax._.input.tex.MapHandler.MapHandler.getMap('macros');
    // (MathJax's size per em)
    const factor = macros.lookup('big')._args[1] / 1.2;
    for (const [name, size] of Object.entries(bigSizes)) {
      for (const suffix of ['', 'l', 'r', 'm']) {
        const token = macros.lookup(name + suffix);
        if (token) token._args[1] = size * factor;
      }
    }
  }

  // A wrapper's script level, 0 to 2
  const scriptLevel = wrapper => Math.min(wrapper.node.attributes.get('scriptlevel'), 2);

  // The sizes of a formula's math, from its text's size, as TeX takes them
  // from the math fonts of that size: in a heading, the heading's
  // (tex.heads, by the class tex4ht gives it, as sectionHead), in text of
  // another size, data-tex8web-math on the formula's element, else the
  // body's. levels: the sizes of the script levels; fonts and boldfonts:
  // the design sizes of their fonts and bold math italic fonts, or 0 (a
  // .aux written before boldfonts has none); rules: the extension font's default rule
  // thickness at each level, in ems of the level's size; xheight: the
  // symbol font's x-height; exscale: the extension font's size;
  // scriptquad: the quad of the symbol font of scripts. All in ems of the
  // formula's size.
  const makeSizes = ([script, scriptscript, scriptfont, scriptscriptfont, rule, scriptrule, scriptscriptrule,
    xheight, exscale, scriptquad, boldscriptfont = scriptfont, boldscriptscriptfont = scriptscriptfont]) => {
    const levels = [1, script, scriptscript];
    return {levels, fonts: [0, scriptfont, scriptscriptfont], boldfonts: [0, boldscriptfont, boldscriptscriptfont],
      xheight, exscale, scriptquad,
      rules: [rule, scriptrule, scriptscriptrule].map((r, level) => r / levels[level])};
  };
  const bodySizes = makeSizes([tex.script, tex.scriptscript, tex.scriptfont, tex.scriptscriptfont,
    tex.rulethickness, tex.scriptrulethickness, tex.scriptscriptrulethickness, tex.xheight, tex.exscale,
    tex.scriptquad, tex.boldscriptfont, tex.boldscriptscriptfont]);
  const formulaSizes = new WeakMap();
  const mathSizes = math => {
    const adaptor = MathJax.startup.adaptor;
    // (a formula of tex2mml or another conversion has the body as its start
    // node, internal: MathDocument's convert)
    if (!math?.start?.node || adaptor.kind(math.start.node) === 'body') return bodySizes;
    if (formulaSizes.has(math)) return formulaSizes.get(math);
    let data = null;
    for (let node = adaptor.parent(math.start.node); node && !data && adaptor.kind(node) !== 'body';
      node = adaptor.parent(node)) {
      // (an appendix's chapter is an appendixHead, as tex4ht writes it)
      const head = (adaptor.getAttribute(node, 'class') || '').match(/\b(?:like)?(\w+)Head\b/)?.[1];
      data = adaptor.getAttribute(node, 'data-tex8web-math')
        || tex.heads[head === 'appendix' ? 'chapter' : head];
    }
    const sizes = data ? makeSizes(data.trim().split(/\s+/).map(Number)) : bodySizes;
    formulaSizes.set(math, sizes);
    return sizes;
  };
  // (the formula a wrapper is typeset in, internal: the output jax's math)
  const sizesOf = wrapper => mathSizes(wrapper.jax.math);
  // (the formula being parsed, set by adjust)
  let parsedSizes = bodySizes;

  // Scripts at the document's sizes, script and scriptscript, where MathJax
  // scales them by powers of scriptsizemultiplier, 1/sqrt(2). Internal: a
  // wrapper's getScale, and the CHTML output's FONTSIZE and [size] styles,
  // which name the scales of scripts. A scale without a name is set as an
  // inline font size, which prerender.mjs does not flatten.
  function sizeScripts() {
    const {ChtmlWrapper, FONTSIZE} = MathJax._.output.chtml.Wrapper;
    const Wrapper = ChtmlWrapper.prototype;
    const getScale = Wrapper.getScale;
    Wrapper.getScale = function () {
      getScale.call(this);
      const level = scriptLevel(this);
      if (level === 0) return;
      this.bbox.scale *= sizesOf(this).levels[level] / Math.SQRT1_2 ** level;
      this.bbox.rscale = this.bbox.scale / (this.parent ? this.parent.bbox.scale : 1);
    };
    const names = {'ss-s': tex.scriptscript / tex.script, s: tex.script, ss: tex.scriptscript};
    for (const [percent, name] of Object.entries(FONTSIZE)) if (name === 's' || name === 'ss') delete FONTSIZE[percent];
    for (const [name, scale] of Object.entries(names)) {
      const percent = Wrapper.percent(scale);
      FONTSIZE[percent] = name;
      ChtmlWrapper.styles[`mjx-container [size="${name}"]`] = {'font-size': percent};
    }
  }

  // The styles of a rule of TeX's thickness, a CSS length, as the bar of a
  // radical or a fraction: a background over a transparent border, which
  // keeps the rule's place in the layout. A border is drawn rounded down to
  // whole device pixels, where glyphs are drawn at their true sizes. The
  // background is at least a device pixel thick (tex8web.css). In forced
  // colors the background is dropped and the border is drawn in the
  // system's text color.
  const ruleStyles = thickness => ({'border-top': `${thickness} solid transparent`,
    background: `linear-gradient(currentColor, currentColor) top / 100% max(${thickness}, var(--tex8web-device-pixel, 1px)) no-repeat border-box`});

  // Radicals with TeX's rule and clearances (TeXbook, appendix G, rule 11):
  // the rule, the kern above it, and the clearance in text style from the
  // extension font's default rule thickness, and the clearance in display
  // style from the symbol font's x-height, in place of the MathJax font's
  // (0.06em in Latin Modern Math, with a rule 1.25 times as thick).
  // Internal: the font params that msqrt's getStretchedSurd, getPQ,
  // computeBBox, and toCHTML read, and msqrt's styles. With these params,
  // toCHTML sets the rule's width on each radical, and the style sets it
  // only for a rule of 0.06em. The styles are those of the text's rule,
  // and a radical in a script is styled on its elements.
  function fitRadicals() {
    const {ChtmlMsqrt} = MathJax._.output.chtml.Wrappers.msqrt;
    const Msqrt = ChtmlMsqrt.prototype;
    const {getStretchedSurd, toCHTML} = Msqrt;
    const fonts = {};
    // (called by the constructor, before the other three)
    Msqrt.getStretchedSurd = function () {
      const sizes = sizesOf(this), rule = sizes.rules[scriptLevel(this)];
      fonts[`${rule} ${sizes.xheight}`] ??= Object.assign(Object.create(this.font), {params: {...this.font.params,
        rule_thickness: rule, surd_height: rule, x_height: sizes.xheight, rule_factor: 1}});
      this.font = fonts[`${rule} ${sizes.xheight}`];
      getStretchedSurd.call(this);
    };
    Msqrt.toCHTML = function (parents) {
      toCHTML.call(this, parents);
      const rule = sizesOf(this).rules[scriptLevel(this)];
      if (rule === bodySizes.rules[0]) return;
      const adaptor = this.adaptor;
      // (mjx-msqrt > mjx-sqrt > mjx-box, after an mroot's mjx-root)
      const sqrt = adaptor.lastChild(this.dom[0]), box = adaptor.lastChild(sqrt);
      adaptor.setStyle(sqrt, 'padding-top', this.em(rule));
      for (const [name, value] of Object.entries(ruleStyles(this.em(rule)))) adaptor.setStyle(box, name, value);
    };
    ChtmlMsqrt.styles['mjx-sqrt'] = {...ChtmlMsqrt.styles['mjx-sqrt'], 'padding-top': Msqrt.em(bodySizes.rules[0])};
    ChtmlMsqrt.styles['mjx-sqrt > mjx-box'] = {...ChtmlMsqrt.styles['mjx-sqrt > mjx-box'],
      ...ruleStyles(Msqrt.em(bodySizes.rules[0]))};
  }

  // The glyphs TeX takes from the math extension font, drawn and chosen at
  // its size, exscale (CONTRIBUTING.md, "MathJax sizes"). Such an mo is
  // drawn at exscale, its size is chosen again at exscale, and it stays
  // centered on the axis of the text (internal: an mo's rscale, its
  // getScale, getStretchedVariant, and getCenterOffset, a script base's
  // isCharBase, and msqrt's computeBBox and toCHTML, which read the surd's
  // box without its rscale). exscale is the formula's own (mathSizes): in
  // a footnote or a heading, the 10pt font in ems of that size. An mo of a
  // formula whose exscale is 1 is left as MathJax makes it.
  function scaleExtensionGlyphs() {
    const {mo, msqrt, scriptbase} = MathJax._.output.chtml.Wrappers;
    const Mo = mo.ChtmlMo.prototype;
    const {getScale, getStretchedVariant, getCenterOffset} = Mo;
    const exscaleOf = wrapper => sizesOf(wrapper).exscale;
    Mo.exscaled = false;
    // (the scale without exscale is kept, since MathJax compares it with 1)
    const scale = (wrapper, on) => {
      if (wrapper.exscaled === on) return;
      if (on) wrapper.unexscaled = wrapper.bbox.rscale;
      wrapper.bbox.rscale = on ? wrapper.unexscaled * exscaleOf(wrapper) : wrapper.unexscaled;
      wrapper.exscaled = on;
    };
    Mo.getScale = function () {
      getScale.call(this);
      if (this.node.attributes.get('largeop') && exscaleOf(this) !== 1) scale(this, true);
    };
    const horizontal = [...wideAccents, '⏞', '⏟'];
    // the height and depth asked of an mo at exscale, in its ems: of a
    // symmetric one, with the same distances from the axis
    const asked = (mo, WH, exscale) => {
      const axis = mo.font.params.axis_height;
      return WH.length === 2 && mo.node.attributes.get('symmetric')
        ? [(WH[0] - axis) / exscale + axis, (WH[1] + axis) / exscale - axis] : WH.map(size => size / exscale);
    };
    Mo.getStretchedVariant = function (WH, exact) {
      const exscale = exscaleOf(this);
      if (exscale === 1) return getStretchedVariant.call(this, WH, exact);
      // (a parent divides WH by the mo's scale)
      if (this.exscaled) WH = WH.map(size => size * exscale);
      scale(this, false);
      getStretchedVariant.call(this, WH, exact);
      if (this.size === null || this.size === 0) return;
      if (this.stretch.dir !== 'v' && !horizontal.includes(this.getText())) return;
      scale(this, true);
      getStretchedVariant.call(this, asked(this, WH, exscale), exact);
    };
    // (the space around an operator, as between amsmath's ∫ signs, is in
    // ems of the text, where MathJax sets it in the operator's ems)
    const {getSpace} = Mo;
    Mo.getSpace = function () {
      getSpace.call(this);
      if (!this.exscaled) return;
      const exscale = exscaleOf(this);
      this.bbox.L /= exscale;
      this.bbox.R /= exscale;
    };
    Mo.getCenterOffset = function (bbox) {
      const offset = getCenterOffset.call(this, bbox);
      return this.exscaled ? offset + this.font.params.axis_height * (1 / exscaleOf(this) - 1) : offset;
    };
    // MathJax starts a subscript at the base's width only after a
    // character, and a base is one only at a scale of 1. Otherwise the
    // subscript of \int starts after its italic correction.
    const Scriptbase = scriptbase.ChtmlScriptbase.prototype;
    const {isCharBase} = Scriptbase;
    Scriptbase.isCharBase = function () {
      const core = this.baseCore;
      if (!core.exscaled) return isCharBase.call(this);
      scale(core, false);
      const result = isCharBase.call(this);
      scale(core, true);
      return result;
    };
    const Msqrt = msqrt.ChtmlMsqrt.prototype;
    for (const name of ['computeBBox', 'toCHTML']) {
      const method = Msqrt[name];
      Msqrt[name] = function (...args) {
        const surd = this.surd;
        if (!surd.exscaled) return method.apply(this, args);
        const bbox = surd.getBBox(), {h, d, w} = bbox, exscale = exscaleOf(surd);
        surd.getBBox = () => Object.assign(bbox.copy(), {h: h * exscale, d: d * exscale, w: w * exscale, rscale: 1});
        const result = method.apply(this, args);
        delete surd.getBBox;
        return result;
      };
    }
  }

  // A fraction's bar as wide as the wider of its numerator and denominator,
  // and the null delimiter space on each side, as TeX makes them (tex.web
  // 747 and 748). MathJax pads a fraction by 0.1em more on each side, 0.1em
  // with delimiters, where TeX has none, and gives the bar a margin of
  // -0.1em that reaches into the padding. The bar is the extension font's
  // default rule thickness, unless the fraction gives one, as \genfrac and
  // \above do, and its thickness places the numerator and denominator. The
  // default rule thickness also places the parts of a \binom (TeXbook,
  // appendix G, rule 15). MathJax's default is 0.06em, drawn 1.25 times as
  // thick. Each bar is styled on its element, as MathJax styles a bar of a
  // thickness other than 0.06em (internal: the fraction wrapper's styles,
  // getFractionBBox, getTUV, getUVQ, which reads the font's
  // rule_thickness, and makeFraction).
  function fitFractionBars() {
    const {ChtmlMfrac} = MathJax._.output.chtml.Wrappers.mfrac;
    const Mfrac = ChtmlMfrac.prototype;
    const styles = ChtmlMfrac.styles;
    styles['mjx-frac'].padding = '0 .12em';
    styles['mjx-frac[delims]'].padding = '0';
    // (MathJax's thickness, from the linethickness attribute: 0.06em for
    // the default, medium. TeX's input writes a thickness given in TeX as
    // it is given. MathJax reads one in pt, pc, em, or ex in ems of the
    // fraction's size, where TeX's is the same at every level, and one in
    // px, in, cm, or mm at the same size on the page at every level)
    const relative = /^\s*[-+]?(?:\.\d+|\d+(?:\.\d*)?)?(?:pt|pc|em|ex)/;
    const thickness = (frac, t) => {
      const given = frac.node.attributes.hasExplicit('linethickness') && frac.node.attributes.get('linethickness');
      const sizes = sizesOf(frac);
      if (given === false) return sizes.rules[scriptLevel(frac)];
      return relative.test(given) ? t / sizes.levels[scriptLevel(frac)] : t;
    };
    const {getFractionBBox, getTUV, getUVQ, makeFraction} = Mfrac;
    const fonts = {};
    Mfrac.getFractionBBox = function (bbox, display, t) {
      getFractionBBox.call(this, bbox, display, t);
      bbox.w -= .2;
    };
    Mfrac.getTUV = function (display, t) {
      return getTUV.call(this, display, thickness(this, t));
    };
    Mfrac.getUVQ = function (display) {
      const rule = sizesOf(this).rules[scriptLevel(this)];
      fonts[rule] ??= Object.assign(Object.create(this.font), {params: {...this.font.params, rule_thickness: rule}});
      this.font = fonts[rule];
      return getUVQ.call(this, display);
    };
    Mfrac.makeFraction = function (display, t) {
      t = thickness(this, t);
      makeFraction.call(this, display, t);
      const adaptor = this.adaptor;
      // (mjx-frac > mjx-dbox > mjx-dtable > mjx-line)
      const line = adaptor.firstChild(adaptor.firstChild(adaptor.lastChild(adaptor.lastChild(this.dom[0]))));
      // The space below the bar is in the bar's box, where MathJax has a
      // margin: a box's background is clipped to the box rounded to whole
      // pixels, which would cut a bar 1.6px thick to 1px or 2px. The
      // box's height includes its border (MathJax's box-sizing), so the
      // border's width, rounded to whole pixels, does not move the
      // denominator.
      const space = display ? 3 * t : t;
      const style = {...ruleStyles(this.em(t)), height: this.em(t + space), margin: `${this.em(space)} 0 0`};
      for (const [name, value] of Object.entries(style)) adaptor.setStyle(line, name, value);
    };
  }

  // A fraction is an ordinary atom, as in LaTeX, whose \frac, \genfrac,
  // and \binom put the fraction in a group, so the atom after it has TeX's
  // space: a thin one before an operator name or a \left group. MathJax
  // leaves an mfrac without a class, and the next node then takes no
  // space from it, unless it is an mo (internal: the mfrac node's
  // setTeXclass, and getPrevClass and texSpacing of MmlNode). A bare
  // \over fills its group in MathJax, so the class gives it the same space.
  function classifyFractions() {
    const Mfrac = MathJax._.core.MmlTree.MmlNodes.mfrac.MmlMfrac.prototype;
    const setTeXclass = Mfrac.setTeXclass;
    Mfrac.setTeXclass = function (prev) {
      this.texClass = TEXCLASS.ORD;
      return setTeXclass.call(this, prev);
    };
  }

  // each table row as high as MathJax means it to be. MathJax adds the rule
  // below a row to the row's height, and the last row has none (internal:
  // the table wrapper's rLines, one short). The last row's height is then
  // NaN, which Node writes as NaNem and a browser ignores, keeping any height
  // the row had from an earlier rendering.
  function fixRowHeights() {
    const Mtable = MathJax._.output.chtml.Wrappers.mtable.ChtmlMtable.prototype;
    const updateRowHeights = Mtable.updateRowHeights;
    Mtable.updateRowHeights = function () {
      const lines = this.rLines;
      this.rLines = [...lines, 0];
      updateRowHeights.call(this);
      this.rLines = lines;
    };
  }

  // how far right the content of the boxes of no width in a table's rows
  // reaches, from the table's left edge
  function lapEnd(table, numbered) {
    const widths = table.getComputedWidths(), spacing = table.getColumnHalfSpacing();
    let end = 0;
    for (const row of table.tableRows) {
      if (numbered && !row.node.isKind('mlabeledtr')) continue;
      let x = 0;
      row.tableCells.forEach((cell, i) => {
        x += spacing[i];
        const content = cell.childNodes[0];
        const align = cell.node.attributes.get('columnalign');
        const at = x + (widths[i] - content.getOuterBBox().w) * (align === 'right' ? 1 : align === 'center' ? 0.5 : 0);
        end = Math.max(end, lapReach(content, at, 1));
        x += widths[i] + spacing[i + 1];
      });
    }
    return end;
  }
  // the same in math that starts at `at`, whose ems are `scale` of the
  // table's: in groups, as the TeXAtom around \rlap's box, and in a table,
  // as a split in an equation. A child starts after the space before it
  // (L, as an operator's lspace) and is followed by the space after it
  // (R). \llap's box, which has an lspace, ends where it stands, and so
  // does the box of \vphantom or \mathstrut, whose mphantom draws nothing.
  function lapReach(wrapper, at, scale) {
    const node = wrapper.node;
    if (node.isKind('mtable')) return at + lapEnd(wrapper, false) * scale;
    if (node.isKind('mpadded')) {
      const content = wrapper.childNodes[0];
      const lapped = String(node.attributes.get('width')) === '0' && !node.attributes.getExplicit('lspace')
        && !content.node.childNodes[0]?.isKind('mphantom');
      return lapped ? at + content.getOuterBBox().w * scale : at;
    }
    if (!['mrow', 'mstyle', 'TeXAtom'].some(kind => node.isKind(kind))) return at;
    let end = at;
    for (const child of wrapper.childNodes) {
      const box = child.getOuterBBox(), childScale = scale * box.rscale;
      end = Math.max(end, lapReach(child, at + box.L * childScale, childScale));
      at += (box.L + box.w + box.R) * childScale;
    }
    return end;
  }
  // a \lefteqn (macros.lua: an mpadded of no width) on a numbered row of
  // an alignment, kept clear of the numbers on a narrow screen. MathJax
  // sizes the table by its columns, so the content of the box may run past
  // the table's right edge, under the number. The table gets that much
  // more room on its right. It stays centered while there is room, as in
  // the PDF, and is moved left when there is not (internal: the wrappers'
  // boxes, the table's spacing, and handleDisplay, which gives a numbered
  // table its width). A row without a number may run into the margin, as
  // in the PDF. A table as wide as the line, as in flalign and multline,
  // is left as MathJax sets it, with its columns spread over the line as
  // in the PDF.
  function clearNumbers() {
    const Wrapper = MathJax._.output.chtml.Wrappers.math.ChtmlMath.prototype;
    const handleDisplay = Wrapper.handleDisplay;
    Wrapper.handleDisplay = function (parent) {
      handleDisplay.call(this, parent);
      const table = this.jax.table;
      if (!table?.hasLabels || table.node.attributes.get('data-width-includes-label')) return;
      const over = lapEnd(table, true) - table.getBBox().w;
      if (over <= 0) return;
      const {L, w, R} = table.getOuterBBox();
      const adaptor = this.adaptor, mtable = table.dom[0], inner = adaptor.firstChild(mtable);
      adaptor.setStyle(mtable, 'min-width', table.em(L + w + over + R));
      // The left margin places the table: centered, or far enough left for
      // the content and the numbers. The right margin keeps that room in
      // an equation's preview, which sets the left margin to 0.
      adaptor.setStyle(mtable, 'text-align', 'left');
      adaptor.setStyle(inner, 'margin-left', `clamp(${table.em(L)}, (100% - ${table.em(w)}) / 2, 100% - ${table.em(w + over + R)})`);
      adaptor.setStyle(inner, 'margin-right', table.em(over + R));
    };
  }

  // \color[model]{values}: MathJax's color extension knows the models rgb,
  // RGB, and gray. Once it has loaded, xcolor's HTML, Gray, cmy, and cmyk
  // are added, converted to RGB as xcolor does (internal: the extension's
  // ColorModel, whose models are private to it, and its TexError).
  const decimal = max => v => /^(\d+(\.\d*)?|\.\d+)$/.test(v) && v <= max;
  const colorModels = {
    HTML: {count: 1, valid: v => /^[0-9A-Fa-f]{6}$/.test(v),
      rgb: ([hex]) => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)},
    Gray: {count: 1, valid: decimal(15), rgb: ([g]) => [g / 15, g / 15, g / 15]},
    cmy: {count: 3, valid: decimal(1), rgb: ([c, m, y]) => [1 - c, 1 - m, 1 - y]},
    cmyk: {count: 4, valid: decimal(1), rgb: ([c, m, y, k]) => [c, m, y].map(x => 1 - Math.min(1, +x + +k))},
  };
  loader['[tex]/color'] = {...loader['[tex]/color'], ready: () => {
    addColorModels();
    markTextColor();
  }};
  loader['[tex]/boldsymbol'] = {...loader['[tex]/boldsymbol'], ready: markBoldsymbol};
  loader['[tex]/empheq'] = {...loader['[tex]/empheq'], ready: markEmpheq};
  // the tables that MathJax's empheq extension gives a delimiter column
  // (EmpheqUtil.adjustTable, which adds a left column with
  // EmpheqUtil.left and a right one with EmpheqUtil.right), marked as
  // they are made, for spreadPairs
  function markEmpheq() {
    const {EmpheqUtil} = MathJax._.input.tex.empheq.EmpheqUtil;
    const adjustTable = EmpheqUtil.adjustTable;
    EmpheqUtil.adjustTable = function (item, parser) {
      const table = item.Last;
      adjustTable.call(this, item, parser);
      for (const side of ['left', 'right']) {
        if (table && item.getProperty(side)) table.setProperty('tex8web-empheq-' + side, true);
      }
    };
  }
  function addColorModels() {
    const {ColorModel} = MathJax._.input.tex.color.ColorUtil;
    const TexError = MathJax._.input.tex.TexError.default;
    const normalizeColor = ColorModel.prototype.normalizeColor;
    ColorModel.prototype.normalizeColor = function (model, value) {
      const spec = colorModels[model];
      if (!spec) return normalizeColor.call(this, model, value);
      const values = value.trim().split(/\s*,\s*/);
      if (values.length !== spec.count || !values.every(spec.valid)) {
        throw new TexError('BadColorValue', 'Invalid color values for the %1 model', model);
      }
      const bytes = spec.rgb(values).map(x => Math.round(255 * x).toString(16).padStart(2, '0'));
      return '#' + bytes.join('');
    };
  }

  // MathJax's default space between rows (in its ems, in which 1pt is
  // 0.1em), and TeX's struts and space, for each environment.
  // tex8web-math.tex lists the environments it numbers.
  const alignment = {rowspacing: 0.3, stretch: 1, space: tex.jot};
  // In arrays and matrices, \arraycolsep is on each side of a column
  // (colsep), and also at an array's edges (edges).
  const matrix = {rowspacing: 0.4, stretch: 1, space: 0, colsep: true};
  const array = {...matrix, edges: true};
  // mathtools' cases environments set rows on struts with \jot between
  // them, as an alignment does. Their \quad starts the second column, so
  // it is there only when a row has a second cell, as in MathJax
  // (mathtools.sty, \MT_start_cases:nnnn).
  const mathtoolsCases = {...alignment, rowspacing: 0.2};
  const environments = {
    align: alignment, 'align*': alignment, alignat: alignment, 'alignat*': alignment,
    flalign: alignment, 'flalign*': alignment, gather: alignment, 'gather*': alignment,
    aligned: alignment, alignedat: alignment, gathered: alignment, split: alignment,
    // LaTeX's eqnarray sets its rows a \baselineskip and \jot apart
    // (\@xeqncr, latex.ltx)
    eqnarray: alignment, 'eqnarray*': alignment,
    multline: {...alignment, rowspacing: 0.5}, 'multline*': {...alignment, rowspacing: 0.5},
    array: array, matrix: matrix, pmatrix: matrix, bmatrix: matrix, Bmatrix: matrix,
    vmatrix: matrix, Vmatrix: matrix,
    'matrix*': matrix, 'pmatrix*': matrix, 'bmatrix*': matrix, 'Bmatrix*': matrix,
    'vmatrix*': matrix, 'Vmatrix*': matrix,
    // amsmath's cases sets \arraystretch to 1.2, and has two columns a
    // \quad apart, also when the second is empty
    cases: {rowspacing: 0.2, stretch: 1.2, space: 0, columns: 2},
    'cases*': mathtoolsCases, dcases: mathtoolsCases, 'dcases*': mathtoolsCases,
    rcases: mathtoolsCases, 'rcases*': mathtoolsCases,
    drcases: mathtoolsCases, 'drcases*': mathtoolsCases,
  };

  // the environment of each table, which MathJax does not record (an
  // mtable's data-latex holds its source with macros expanded): the
  // environments' functions are wrapped to mark the tables they make
  function markEnvironments(parseOptions) {
    // internal: the environment handlers, and their functions
    for (const {item} of parseOptions.handlers.get('environment')._configuration.items) {
      for (const [name, token] of item.map || []) {
        const make = token._func;
        token._func = function (parser, begin, ...args) {
          const result = make.call(this, parser, begin, ...args);
          if (result && result.arraydef) result.arraydef['data-tex8web-env'] = name;
          return result;
        };
      }
    }
  }

  function environment(mtable) {
    return environments[mtable.attributes.get('data-tex8web-env')];
  }

  function ems(length) {
    const [, value, unit] = String(length).match(/^([-\d.]+)(em|pt)?$/) || [, 0];
    return unit === 'pt' ? value / 10 : +value;
  }

  // rows on struts, 0.7 and 0.3 of the baselineskip (times \arraystretch)
  // above and below the baseline, with TeX's space between rows, plus any
  // \\[..]
  function spaceRows(mtable, env, factory) {
    const em = n => n.toFixed(3) + 'em';
    for (const row of mtable.childNodes) {
      const cell = row.childNodes[row.isKind('mlabeledtr') ? 1 : 0];
      if (!cell) continue;
      const strut = factory.create('node', 'mspace', [], {
        width: '0em',
        height: em(0.7 * tex.baselineskip * env.stretch),
        depth: em(0.3 * tex.baselineskip * env.stretch),
      });
      cell.childNodes[0].childNodes.unshift(strut);
      strut.parent = cell.childNodes[0];
    }
    const row = mtable.childNodes[0];
    if (row && env.columns > Math.max(...mtable.childNodes.map(row => row.childNodes.length))) {
      row.appendChild(factory.create('node', 'mtd'));
    }
    const spacing = String(mtable.attributes.get('rowspacing')).split(/\s+/).map(space =>
      em(Math.max(0, (ems(space) - env.rowspacing) * 10 * tex.pt + env.space)));
    mtable.attributes.set('rowspacing', spacing.join(' '));
  }

  // TeX's \arraycolsep where MathJax has its 0.5em on each side of a
  // column: 1em between columns, 0.5em at a !{} column, and 0.5em at an
  // array's edges, written as data-array-padding only where an edge has
  // @{}. An @{} column is a column of its own, with 0 around it, so the
  // space that the source sets is kept.
  function spaceColumns(mtable, env) {
    const sep = {'1em': 2 * tex.arraycolsep, '.5em': tex.arraycolsep};
    const space = list => String(list).split(/\s+/)
      .map(s => s in sep ? sep[s].toFixed(3) + 'em' : s).join(' ');
    // a rule between columns takes its border from their space
    // (spaceRules). The last value of each list stands for the columns
    // after it.
    const lines = String(mtable.attributes.get('columnlines')).split(/\s+/);
    const spacing = String(mtable.attributes.get('columnspacing')).split(/\s+/);
    const columns = Array.from({length: Math.max(lines.length, spacing.length)}, (_, i) => {
      const s = spacing[i] ?? spacing.at(-1);
      return s === '1em' && (lines[i] ?? lines.at(-1)) !== 'none' ? emLength(sep[s] + 2 * ruleSide) : s;
    });
    mtable.attributes.set('columnspacing', space(columns.join(' ')));
    if (env.edges) {
      const padding = mtable.attributes.getExplicit('data-array-padding') ?? '.5em .5em';
      mtable.attributes.set('data-array-padding', space(padding));
    }
  }

  // The vertical rules of arrays (| and :), as wide as in the PDF. LaTeX
  // sets a rule between two negative half widths, so that it adds no
  // width, and with the array package it adds \arrayrulewidth
  // (tex.arrayrulespace).
  // MathJax draws it as a .07em border outside the cells' padding
  // (output/chtml.js, handleColumnLines and the table's frame), so the
  // space on each side of a rule loses half of that border: from the
  // column spacing (spaceColumns), from the padding at an array's edge,
  // and from the space that MathJax puts in cells beside @ columns, which
  // is \arraycolsep where MathJax has \hspace{.5em} (internal: the
  // ColumnParser's addRule, addAt, and setPadding). || has
  // \doublerulesep between its rules, and an @ right after a rule adds
  // half its width in LaTeX without the array package (latex.ltx,
  // \@classi and \@classii; tex.arrayruleatspace). Outside a rule at an
  // array's edge, the space is a margin of the table, or of the menclose
  // that draws its frame (data-tex8web-margin, addRuleMargins), as no cell
  // takes a negative width.
  const ruleSide = (tex.arrayrulespace - 0.07) / 2;
  const emLength = width => width.toFixed(4) + 'em', hspace = width => `\\hspace{${emLength(width)}}`;
  // an @ column that sets nothing, as @{} or @{ }: it has no width, so a
  // negative space in it is lost
  const emptyAt = (state, j) => state.cextra[j] && !state.cstart[j]?.trim();
  function spaceRules() {
    const {ColumnParser} = MathJax._.input.tex.ColumnParser;
    const parser = ColumnParser.prototype, setPadding = parser.setPadding;
    parser.addRule = function (state, style) {
      if (state.clines[state.j]) this.addAt(state, hspace(tex.doublerulesep), true);
      if (state.cspace[state.j] === '0') {
        // a column of no width cannot take a negative space: after an
        // empty @, the column before it takes it, so that its glyph
        // reaches into the rule, as in the PDF, and at the array's left
        // edge its margin does (setPadding)
        const j = state.j - 1;
        if (!emptyAt(state, j)) state.cstart[j] += hspace(ruleSide);
        else if (j) state.cend[j - 1] = (state.cend[j - 1] || '') + hspace(ruleSide);
        state.cstart[state.j] = hspace(tex.arraycolsep + ruleSide);
      }
      state.clines[state.j] = style;
    };
    parser.addAt = function (state, content, double) {
      const {cstart, cspace, j} = state, rule = state.clines[j];
      state.cextra[j] = true;
      state.calign[j] = 'center';
      if (rule && cspace[j] === '.5em') cstart[j - 1] += '\\hspace{.25em}';
      else if (rule && !cspace[j] && j) state.cend[j - 1] = (state.cend[j - 1] || '') + hspace(tex.arraycolsep + ruleSide);
      const space = rule ? hspace(ruleSide + (double ? 0 : tex.arrayruleatspace)) : '';
      // an empty @ column has no width and loses a negative space: the
      // column after it takes the space
      if (space && !content.trim()) cstart[j + 1] = space + (cstart[j + 1] ?? '');
      cstart[j] = (content.trim() ? space : '') + content;
      cspace[j] = '0';
      cspace[++state.j] = '0';
    };
    parser.setPadding = function (state, array) {
      setPadding.call(this, state, array);
      const last = state.calign.length - 1;
      const padding = String(array.arraydef['data-array-padding'] ?? '.5em .5em').split(' ');
      const edge = emLength(tex.arraycolsep + ruleSide);
      if (state.clines[0] && !state.cextra[0]) padding[0] = edge;
      if (state.clines[last + 1] && !state.cextra[last]) padding[1] = edge;
      if (padding.includes(edge)) array.arraydef['data-array-padding'] = padding.join(' ');
      // a rule at an edge, or after or before an empty @ there: in the
      // PDF its middle is tex.arrayrulespace / 2 inside the array, and an
      // empty @ after it adds tex.arrayruleatspace
      const margins = [
        state.clines[0] || (emptyAt(state, 0) && state.clines[1]) ? ruleSide : 0,
        state.clines[last + 1] ? ruleSide
          : emptyAt(state, last) && state.clines[last] ? ruleSide + tex.arrayruleatspace : 0];
      if (margins.some(Boolean)) array.arraydef['data-tex8web-margin'] = margins.map(emLength).join(' ');
      // addRule and addAt give the column after a rule or an @ its space
      // before that column is read: past the last column, no cell takes it
      state.cstart.length = Math.min(state.cstart.length, last + 1);
    };
  }

  // The margins of an array with a rule at an edge (data-tex8web-margin,
  // spaceRules), added to the space beside the table or the menclose that
  // draws its frame, so that they are in its width as MathJax lays out
  // the formula. Internal: computeBBox of the CHTML mtable and menclose,
  // whose L and R are the margins that handleSpace sets.
  function addRuleMargins() {
    const {ChtmlMtable} = MathJax._.output.chtml.Wrappers.mtable;
    const {ChtmlMenclose} = MathJax._.output.chtml.Wrappers.menclose;
    for (const Wrapper of [ChtmlMtable, ChtmlMenclose]) {
      const computeBBox = Wrapper.prototype.computeBBox;
      Wrapper.prototype.computeBBox = function (bbox, recompute) {
        computeBBox.call(this, bbox, recompute);
        const margin = this.node.attributes.getExplicit('data-tex8web-margin');
        if (!margin) return;
        // (the space before a margin was added, as the table's L is kept
        // from one computation to the next)
        this.tex8webSpace ??= [bbox.L, bbox.R];
        const [left, right] = margin.split(' ').map(parseFloat);
        bbox.L = this.tex8webSpace[0] + left;
        bbox.R = this.tex8webSpace[1] + right;
      };
    }
  }
  // the margins of a table whose frame a menclose draws (MathJax's
  // ArrayItem, handleFrame, which gives it no padding) go on the menclose
  function moveRuleMargins(mtable) {
    const margin = mtable.attributes.getExplicit('data-tex8web-margin');
    const parent = mtable.parent?.isInferred ? mtable.parent.parent : mtable.parent;
    if (!margin || !parent?.isKind('menclose') || parent.attributes.getExplicit('data-padding') !== 0) return;
    mtable.attributes.unset('data-tex8web-margin');
    parent.attributes.set('data-tex8web-margin', margin);
  }

  // colors (\color, \colorbox, \fcolorbox: mathcolor, mathbackground, and a
  // border in style) at another lightness in dark mode (css/tex8web.css's
  // --tex8web-dark-*). Black text takes the text's color, or
  // --tex8web-black (css/tex8web.css), and a black rule the text's color.
  const lightDark = (color, property) => `light-dark(${color}, oklab(from ${color} var(--tex8web-dark-${property}) ${
    property === 'color' ? 'var(--tex8web-dark-color-a) var(--tex8web-dark-color-b)' : 'a b'}))`;
  const text = (color, black = 'var(--tex8web-black, var(--tex8web-text))') =>
    /^(black|#000000)$/i.test(color) ? black : lightDark(color, 'color');
  function darken(node) {
    const color = node.attributes.getExplicit('mathcolor');
    if (color) node.attributes.set('mathcolor', text(color));
    // \rule is an mspace with a background, drawn in the text's color
    const background = node.attributes.getExplicit('mathbackground');
    if (background) {
      node.attributes.set('mathbackground',
        node.isKind('mspace') ? text(background, 'var(--tex8web-text)') : lightDark(background, 'background'));
    }
    const style = node.attributes.getExplicit('style');
    if (style?.startsWith('border: ')) {
      node.attributes.set('style', style.replace(/^(border: \S+ solid )([^;]+)/,
        (_, border, color) => border + lightDark(color, 'border')));
    }
  }

  const bars = ['|', '‖', '∥'];
  const wideAccents = ['^', '~'];
  let TEXCLASS;
  // cmmi's kerns, set with mathjax-modern (matchModernFont): for a math
  // italic letter or the slash, as the MathML writes it, the characters
  // after it that are kerned, and the kerns in em; and cmmib's, for the
  // bold italic letters of \bm and \boldsymbol
  let kerns = {}, boldKerns = {};
  // the kerns of the fonts of scripts, by their design size, each by the
  // kern at 10pt, in thousandths of an em (scriptFonts): cmmi's, cmr's,
  // lmr's, and cmmib's
  const scriptKerns = [];
  // a kern of the 10pt fonts, in em, in the font of a design size, or 0
  // for the 10pt fonts scaled
  const kernAt = (k, size) => (scriptKerns[size]?.[Math.round(k * 1000)] ?? k * 1000) / 1000;

  // \mathclap or \clap around a whole display, or around the one cell of a
  // numbered row (mathtools.js: an mpadded of no width, moved left by half
  // its content), given its content's width. The content is centered in
  // the display as in the PDF, and one wider than the column starts at the
  // display's left edge, where it can be scrolled to. A clap inside a
  // larger formula keeps its zero width.
  function unclap(node) {
    for (;;) {
      if (node.isKind('mlabeledtr') && node.childNodes.length === 2) node = node.childNodes[1];
      else if (node.childNodes.length === 1
          && ['math', 'mrow', 'TeXAtom', 'mstyle', 'mtable', 'mtr', 'mtd'].some(kind => node.isKind(kind))) node = node.childNodes[0];
      else break;
    }
    if (node.isKind('mpadded') && String(node.attributes.getExplicit('width')) === '0'
        && node.attributes.getExplicit('lspace') === '-.5width') {
      node.attributes.unset('width');
      node.attributes.unset('lspace');
    }
  }

  // the character of a token TeX kerns, and its font's kerns: a letter in
  // the math italic font, as a single-letter mi without a variant, or a
  // comma, a period, or a slash. In \boldsymbol, and \bm, they are in the
  // bold math italic font, and TeX kerns only two characters of one font.
  // The extension's token factory marks them with fixBold, and its
  // post-filter, which runs after adjust(), sets their variant.
  function kernChar(node) {
    if (!node.isKind('mi') && !node.isKind('mo') || node.attributes.getExplicit('mathvariant')) return [];
    const text = node.getText();
    if ([...text].length !== 1) return [];
    return [node.getProperty('fixBold') ? boldKerns : kerns, text];
  }

  // TeX kerns a character with the next one in the same font, even when
  // the next one has scripts, but not when the first one has, as a kern
  // after it (texbook, rule 14 of appendix G); the italic correction is
  // added as well
  function kern(mrow, factory) {
    const children = mrow.childNodes;
    for (let i = children.length - 2; i >= 0; i--) {
      let next = children[i + 1];
      if (next.isKind('msub') || next.isKind('msup') || next.isKind('msubsup')) next = next.childNodes[0];
      const [font, char] = kernChar(children[i]), [nextFont, nextChar] = kernChar(next);
      const k = font && font === nextFont && font[char]?.[nextChar];
      if (!k) continue;
      const level = children[i].attributes.get('scriptlevel');
      const size = parsedSizes[font === boldKerns ? 'boldfonts' : 'fonts'][Math.min(level, 2)];
      const space = factory.create('node', 'mspace', [], {width: kernAt(k, size) + 'em', linebreak: 'nobreak'});
      // (in ems of the script's size: the space is made after the script
      // levels are inherited)
      space.attributes.setInherited('scriptlevel', level);
      children.splice(i + 1, 0, space);
      space.parent = mrow;
    }
  }

  // mhchem wraps a \ce in braces, so MathJax keeps it whole. In LaTeX, \ce
  // sets text with spaces around + signs and arrows, where a line may
  // break. Each \ce's atom is marked (internal: mhchem's ce macro splices
  // its TeX, in braces, into the parser's string). In inline math, the
  // marked atoms of the top row lose their braces, so a \ce breaks after
  // its + signs, arrows, and dots, alone or in other math. An arrow with a
  // label holds no operator of its own to break after, so a space without
  // a width, as \allowbreak gives, follows it. A bond, as the = of CH=CH2,
  // is an operator in braces, where TeX does not break, but MathJax breaks
  // around an operator that braces hold alone.
  function markCe() {
    const map = MathJax._.input.tex.MapHandler.MapHandler.getMap('mhchem');
    const ce = map && map.lookup('ce');
    if (!ce) return;
    const machine = ce._func;
    ce._func = function (parser, name, ...args) {
      machine.call(this, parser, name, ...args);
      const atom = parser.create('node', 'TeXAtom', [parser.ParseArg(name)]);
      atom.setProperty('tex8web-ce', true);
      parser.Push(atom);
    };
  }
  // \textcolor, once the color extension has loaded: its mstyle marked,
  // as placeFills sets fill glue in it otherwise than after \color
  function markTextColor() {
    const textcolor = MathJax._.input.tex.MapHandler.MapHandler.getMap('color').lookup('textcolor');
    const method = textcolor._func;
    textcolor._func = function (parser, ...args) {
      const create = parser.create;
      parser.create = function (kind, type, ...rest) {
        const node = create.call(this, kind, type, ...rest);
        if (type === 'mstyle') node.setProperty('tex8webTextColor', true);
        return node;
      };
      try {
        return method.call(this, parser, ...args);
      } finally {
        delete parser.create;
      }
    };
  }
  // \boldsymbol, once its extension has loaded: the marks of fill glue in
  // its argument made inert, except in a fraction or limits inside it,
  // which TeX's rebox sets as outside (placeFills). amsbsy sets the
  // argument in an \hbox inside a group, a box in the box that rebox
  // opens: \math@atom gives an Ord argument as {\mathchoice...}, and a Bin
  // or Rel one in \mathbin or \mathrel (amsbsy.sty, \boldsymbol and
  // \math@atom; amsmath, \binrel@)
  function markBoldsymbol() {
    const boldsymbol = MathJax._.input.tex.MapHandler.MapHandler.getMap('boldsymbol').lookup('boldsymbol');
    const boxed = node => {
      if (node.getProperty('tex8webFill')) node.setProperty('tex8webBoxed', true);
      if (node.isToken || ['mfrac', 'munder', 'mover', 'munderover'].some(kind => node.isKind(kind))) return;
      for (const kid of node.childNodes) if (kid) boxed(kid);
    };
    const method = boldsymbol._func;
    boldsymbol._func = function (parser, ...args) {
      const alone = parser.stack.env.webbm;
      delete parser.stack.env.webbm;
      const parseArg = parser.ParseArg;
      parser.ParseArg = function (...rest) {
        const node = parseArg.apply(this, rest);
        boxed(node);
        // (amsbsy's box holds a letter's italic correction, so a subscript
        // starts after it, where bm's \bm sets the letter alone;
        // tex.boldsymbol is box when \boldsymbol is amsbsy's, and \webbm
        // marks the \boldsymbol of macros.lua's \bm)
        if (tex.boldsymbol === 'box' && !alone && node.isKind('mi')) {
          const box = parser.create('node', 'TeXAtom', [node], {texClass: TEXCLASS.ORD});
          box.setProperty('tex8web-box', true);
          return box;
        }
        return node;
      };
      try {
        return method.call(this, parser, ...args);
      } finally {
        delete parser.ParseArg;
      }
    };
  }
  function unwrapCe(math, root, factory) {
    if (!math.display) unwrapRow(root.childNodes[0], factory);
  }
  // an mstyle with no style and no background, which MathJax breaks
  // inside as in its row (internal: markInlineBreaks of output/common)
  const breaksInside = node => node.isKind('mstyle') && !node.attributes.get('style')
    && !node.attributes.hasExplicit('mathbackground');
  function unwrapRow(row, factory) {
    const marked = node => node.isKind('TeXAtom') && node.getProperty('tex8web-ce');
    for (const node of row.childNodes) if (breaksInside(node)) unwrapRow(node.childNodes[0], factory);
    if (!row.childNodes.some(marked)) return;
    row.childNodes = row.childNodes.flatMap(atom => !marked(atom) ? [atom] : atom.childNodes[0].childNodes.flatMap(node => {
      node.parent = row;
      if (!node.isKind('TeXAtom')) return [node];
      if (node.texClass === TEXCLASS.REL && !node.isEmbellished) {
        const space = factory.create('node', 'mspace');
        space.parent = row;
        return [node, space];
      }
      const op = node.texClass === TEXCLASS.ORD && node.isEmbellished && node.coreMO();
      if (op && /^[-=\u2212\u2261]$/.test(op.getText())) op.attributes.set('linebreak', 'nobreak');
      return [node];
    }));
  }
  // Inline math wider than the room it has in the narrowest column
  // scrolls sideways (tex8web.css). A 320px screen's column is
  // 280px, 17.5em at the page's 16px font, and wideMath keeps 2.5em of it
  // free. Lists, quotes, and verse take their indent from that room. A
  // margin note is 14rem wide beside the text, less its 0.75em padding,
  // and wideMarginal keeps the same 2.5em of it free. The table of
  // contents is at most 14rem wide, and wideToc also leaves 2.5rem for an
  // entry's number and chevron. The room is then divided by the size of
  // the math's font: a heading's, a level of the table of contents', and
  // that of the text around it (--tex8web-math-size).
  // A formula with no place to break is marked tex8web-wide. In one that
  // breaks, as a \ce after its + signs and arrows, each part between two
  // breaks of its row that is that wide goes in an mjx-wide-part. A part
  // that is an mstyle that MathJax breaks inside, as for \displaystyle, is
  // divided at its row's breaks in the same way. Any other part that holds
  // a break is left to break. Narrower math is left alone, as a box that scrolls
  // clips what MathJax draws past it (\smash, \mathrlap). The parts are
  // made in the output, as the speech is made from the MathML. Their
  // widths are the wrappers' (made as measure makes them), one for each
  // node in the math's row. Only the page's math is measured, not the
  // math typeset again for its speech (prerender.mjs).
  const wideMath = 15, wideMarginal = 10.75, wideToc = 9;
  const hasClass = (adaptor, node, name) => adaptor.kind(node) !== '#text'
    && ` ${adaptor.getAttribute(node, 'class') || ''} `.includes(` ${name} `);
  // a --tex8web-<name>-size of the page's :root, as a number of ems, or
  // tex8web.css's default for it. prerender.mjs passes those of the
  // page's CSS file as sizes.
  function pageSize(name, fallback) {
    const value = parseFloat(sizes ? sizes[name]
      : getComputedStyle(document.documentElement).getPropertyValue(`--tex8web-${name}-size`));
    return Number.isNaN(value) ? fallback : value;
  }
  // the size of a formula's font in body ems: a heading's, a level of the
  // table of contents', and that of the text around it
  // (--tex8web-math-size)
  function mathScale(math, adaptor) {
    let scale = 1, contents = false;
    if (!math?.start?.node || adaptor.kind(math.start.node) === 'body') return scale;
    for (let up = adaptor.parent(math.start.node); up && adaptor.kind(up) !== 'body'; up = adaptor.parent(up)) {
      const style = adaptor.getAttribute(up, 'style') || '';
      const size = style.match(/--tex8web-math-size:\s*([\d.]+)/);
      if (size) scale *= parseFloat(size[1]);
      const level = adaptor.kind(up) === '#text' ? null : (adaptor.getAttribute(up, 'class') || '')
        .match(/\b(?:like)?(title|part|chapter|appendix|section|subsection|subsubsection|paragraph|subparagraph)(Head|Toc)\b/);
      if (level) {
        const name = level[1] === 'appendix' ? 'chapter' : level[1];
        scale *= level[2] === 'Head' ? pageSize(name, name === 'part' ? 2 : 1)
          : pageSize(`toc-${name}`, name === 'part' ? 1.1 : 1);
      }
      if (hasClass(adaptor, up, 'tableofcontents')) contents = true;
      if (hasClass(adaptor, up, 'tex8web-toc-doctitle')) scale *= 1.25;
      if (hasClass(adaptor, up, 'tex8web-toc') && contents) scale *= 0.875;
    }
    return scale;
  }
  // the place of a formula: indent, the indent of its lists and quotes in
  // body ems; width, the width of a margin note or the table of contents
  // it is in, less the indents inside it, or Infinity; line, below; and
  // box, the innermost box that sets the line, or null: its width in body
  // ems, the indent inside it, and the lengths of the line it sets (a
  // minipage all four, a \parbox in a table cell, a p cell, or a
  // \multirow \linewidth and \hsize, and a column of multicols also
  // \columnwidth). tex8web-text.tex marks no \parbox outside a cell, so
  // in one the line is the line around it. The size of its text is
  // mathScale's
  function placeOf(math, adaptor) {
    // (the indents are taken from the room of each box they are in: a
    // margin note's or the table of contents' only those inside it)
    // (line is what the indents and right margins take from \linewidth
    // in body ems: a description's indent, on its dl, is descindent, and
    // a quote's and a quotation's blockquote have 2.5rem on each side, as
    // LaTeX's quote has \rightmargin as wide as \leftmargin, and a verse's
    // div is indented by 2em at the left (html4.4ht). A generic list's dl,
    // class list<depth>, and a trivlist's have a <dd> indented by 2.5rem
    // (tex8web.css sets these rem lengths, where the browser's 40px would
    // be another length at another default font size), so that a box of
    // the line ends at the right margin, as in the PDF, where a trivlist
    // has no indent. indent, for the room of
    // wide math, counts 2.5em for each element of a description, quote,
    // quotation, or verse). A rem is tex.rem body ems, more than 1 with
    // \WebLikePDF in a document whose text is smaller than 12pt)
    const descIndent = tex.descindent ?? 2.5, rem = tex.rem ?? 1;
    let indent = 0, line = 0, width = Infinity, box = null;
    if (!math?.start?.node || adaptor.kind(math.start.node) === 'body') return {indent, line, width, box};
    for (let up = adaptor.parent(math.start.node); up && adaptor.kind(up) !== 'body'; up = adaptor.parent(up)) {
      const style = adaptor.getAttribute(up, 'style') || '';
      if (!box && tex.textwidth) {
        // (a box's --tex8web-share is of the document's text width,
        // tex8web-text.tex; a column of multicols is the block's share
        // less the room it lacks and its gaps, divided by the count)
        const share = style.match(/--tex8web-share:\s*([\d.]+)/);
        const count = style.match(/--tex8web-multicols-count:\s*(\d+)/);
        if (share) {
          const minipage = /\btex8web-(?:minipage-|varwidth\b)/.test(adaptor.getAttribute(up, 'class') || '');
          box = {width: parseFloat(share[1]) * tex.textwidth, line,
            sets: minipage ? ['linewidth', 'textwidth', 'columnwidth', 'hsize'] : ['linewidth', 'hsize']};
        } else if (count) {
          // (each description indent it lacks, --tex8web-multicols-descs,
          // is descIndent)
          const n = +count[1], gap = parseFloat(style.match(/--tex8web-multicols-gap:\s*([\d.]+)/)?.[1] ?? 0);
          const less = parseFloat(style.match(/--tex8web-multicols-less:\s*([\d.]+)/)?.[1] ?? 0)
            + descIndent * parseFloat(style.match(/--tex8web-multicols-descs:\s*([\d.]+)/)?.[1] ?? 0);
          const all = parseFloat(style.match(/--tex8web-multicols-share:\s*([\d.]+)/)?.[1] ?? 1) * tex.textwidth - less;
          box = {width: (all - (n - 1) * gap) / n, line, sets: ['linewidth', 'columnwidth', 'hsize']};
        }
      }
      const list = style.match(/--tex8web-list-indent:\s*([\d.]+)em/);
      if (list) {
        indent += parseFloat(list[1]);
        line += parseFloat(list[1]);
      } else if (hasClass(adaptor, up, 'description') || hasClass(adaptor, up, 'quote')
        || hasClass(adaptor, up, 'quotation') || hasClass(adaptor, up, 'verse')) {
        indent += 2.5;
        if (adaptor.kind(up) === 'dl') line += descIndent;
        else if (adaptor.kind(up) === 'blockquote') line += 5 * rem;
        else if (hasClass(adaptor, up, 'verse')) line += 2;
      } else if (adaptor.kind(up) === 'dl' && /(?:^|\s)(?:list\d+|trivlist)(?:\s|$)/.test(adaptor.getAttribute(up, 'class') || '')) {
        line += 2.5 * rem;
      }
      if (hasClass(adaptor, up, 'tex8web-sidenote')) width = Math.min(width, wideMarginal - indent);
      if (hasClass(adaptor, up, 'tex8web-toc')) width = Math.min(width, wideToc - indent);
    }
    return {indent, line, width, box};
  }
  // (less is room in body ems that the line keeps for an \hspace after
  // the math, spaced below)
  function room(math, adaptor, less = 0) {
    const {indent, width} = placeOf(math, adaptor);
    return (Math.min(width, wideMath - indent) - less) / mathScale(math, adaptor);
  }
  // the width of each box of tex8web-sized, in ems of its script level's
  // size (made after the script levels are inherited). Its ems and exes
  // are the text font's around the formula: data-tex8web-font gives its
  // quad and x-height, as ratios of the body font's, where they differ,
  // as in a heading or in italic, and in \textbf or another font command
  // of \text, --tex8web-font-<variant>-units, which prerender.mjs passes
  // with the sizes (tex8web-math.tex). A size command of \text, such as
  // \small, sets the size whatever the size around it, as in TeX: the
  // box's ems and exes are those of the body font at the command's size,
  // --tex8web-font-size-<command>-units, and its other units body ems.
  // Each is divided by the formula's size and the mathsize the box
  // inherits, which MathJax sets as a factor of the formula's size
  // (textmacros' PushMath gives a box in \text, or math there, an mstyle
  // of the text's size). textSizes maps each factor, in thousandths, to
  // its command (textmacros' SetSize).
  const textSizes = new Map();
  // (a mathsize as a factor: a number, or ems or a percentage; 1 for a
  // keyword or none)
  const sizeFactor = size => {
    const value = parseFloat(size);
    return !(value > 0) ? 1 : /%\s*$/.test(size) ? value / 100 : /^[\d.\s]*(?:em)?\s*$/.test(size) ? value : 1;
  };
  function setWidths(math, root) {
    const adaptor = MathJax.startup.adaptor;
    const body = !math?.start?.node || adaptor.kind(math.start.node) === 'body';
    let scale, font;
    root.walkTree(node => {
      const width = node.getProperty('tex8web-width');
      if (!width) return;
      if (!scale) {
        scale = body ? 1 : mathScale(math, adaptor);
        font = [1, 1];
        for (let up = body ? null : adaptor.parent(math.start.node); up && adaptor.kind(up) !== 'body'; up = adaptor.parent(up)) {
          const data = adaptor.kind(up) === '#text' ? null : adaptor.getAttribute(up, 'data-tex8web-font');
          if (data) { font = data.trim().split(/\s+/).map(Number); break; }
        }
      }
      const variant = body ? null : node.getProperty('tex8web-variant');
      const name = variant && ({'-tex-mathit': 'italic'}[variant] || variant);
      const units = name => {
        const text = (sizes ? sizes[`font-${name}-units`] || ''
          : getComputedStyle(document.documentElement).getPropertyValue(`--tex8web-font-${name}-units`)).trim();
        return text ? text.split(/\s+/).map(Number) : null;
      };
      let [m, x] = name && units(name) || font;
      // (in \text in a script, and in math there, TeX's em and ex are
      // those of the text font that amstext sets at the script's size:
      // --tex8web-font-script-units and -scriptscript-units. An mspace
      // takes its mathsize itself.)
      let text = node.getProperty('tex8web-text') ? node : node.parent;
      while (text && text !== node && !text.getProperty('tex8web-text-math')) text = text.parent;
      const level = text ? Math.min(text.attributes.get('scriptlevel'), 2) : 0;
      const script = level && units(level === 1 ? 'script' : 'scriptscript');
      const mathsize = node.attributes.get('mathsize'), factor = sizeFactor(mathsize);
      const command = text && parseFloat(mathsize) > 0 && textSizes.get(Math.round(factor * 1000));
      const fixed = command && units(`size-${command}`);
      if (fixed) [m, x] = [m * fixed[0] / factor / scale, x * fixed[1] / factor / scale];
      else if (script) [m, x] = [m * script[0], x * script[1]];
      const size = parsedSizes.levels[Math.min(node.attributes.get('scriptlevel'), 2)];
      const other = width[2] / scale / factor;
      node.attributes.set('width', ((width[0] * m + width[1] * x + other) / size).toFixed(4) + 'em');
    });
  }
  // the tex8web-nowrap span of text.no_break_spaces around the math, or null
  // (not one of text.last_words, which lastWords keeps only where it fits)
  function nowrapOf(math, adaptor) {
    const holder = adaptor.parent(math.start.node);
    const nowrap = holder && hasClass(adaptor, holder, 'mathjax-inline') && adaptor.parent(holder);
    return nowrap && hasClass(adaptor, nowrap, 'tex8web-nowrap') && !hasClass(adaptor, nowrap, 'tex8web-last') ? nowrap : null;
  }
  // the number of characters that text.no_break_spaces keeps on the line
  // before and after the math, each given 1em of the line's room
  function kept(math, adaptor) {
    const holder = adaptor.parent(math.start.node), nowrap = nowrapOf(math, adaptor);
    if (!nowrap) return [0, 0];
    const siblings = adaptor.childNodes(nowrap), at = siblings.indexOf(holder);
    const count = nodes => [...nodes.map(node => adaptor.kind(node) === '#text' ? adaptor.value(node)
      : adaptor.textContent(node)).join('').trim()].length;
    return [count(siblings.slice(0, at)), count(siblings.slice(at + 1))];
  }
  // the width in body ems of the boxes of \hspace (tex8web-text.tex) that
  // text.no_break_spaces keeps on the line after the math, or before it
  // when ahead is false (an \hspace*'s), each at most the column less 6em,
  // or 12em in a box or for an \hspace*, as the stylesheet caps it on a
  // phone
  function spaced(math, adaptor, ahead = true) {
    const holder = adaptor.parent(math.start.node), nowrap = nowrapOf(math, adaptor);
    if (!nowrap) return 0;
    const siblings = adaptor.childNodes(nowrap), at = siblings.indexOf(holder);
    return (ahead ? siblings.slice(at + 1) : siblings.slice(0, at)).reduce((sum, node) => {
      if (adaptor.kind(node) === '#text' || !hasClass(adaptor, node, 'tex8web-hspace')) return sum;
      const width = parseFloat(((adaptor.getAttribute(node, 'style') || '').match(/--tex8web-hspace:\s*(-?[\d.]+)/) || [])[1]);
      const room = hasClass(adaptor, node, 'tex8web-hspace-box') || hasClass(adaptor, node, 'tex8web-hspace-star') ? 12 : 6;
      return sum + (width > 0 ? Math.min(width, wideMath + 2.5 - room) : 0);
    }, 0);
  }
  // A run's last two words kept on one line (text.last_words), where one
  // is this formula: a piece of a formula between two of its row's breaks
  // is a word. In a run that ends in the formula, a formula that breaks
  // keeps its last two pieces together, and the word before it is let go;
  // a formula that does not is kept with the word before. A formula before
  // the last word keeps its last piece with it. Where the two are wider
  // than the room of wide math, nothing is kept. Text is counted at 0.5em
  // a character, about Latin Modern's 0.49em for a lower-case letter. A
  // formula before another in the span leaves its last piece's width for
  // the last formula to count. A formula whose breaks are all inside an
  // mstyle, as in \displaystyle, keeps its last break if it fits whole.
  // MathJax's stylesheet lets a line break at an mjx-break even in a
  // nowrap span, so the stylesheet keeps one marked tex8web-keep.
  const lastWidths = new WeakMap();
  function lastWords(math, adaptor, core, top, width, limit) {
    // (math that ui/lazy typesets later may have a start node out of the
    // page: its text is not known, as in nowrapOf)
    const holder = adaptor.parent(math.start.node);
    let span = holder;
    while (span && adaptor.kind(span) !== 'body' && !hasClass(adaptor, span, 'tex8web-last')) span = adaptor.parent(span);
    if (!span || adaptor.kind(span) === 'body') return;
    // the text in the span, outside formulas, before and after this one,
    // and whether another formula follows it
    const text = [[], []];
    let after = 0, following = false;
    const walk = node => {
      if (node === holder) after = 1;
      else if (adaptor.kind(node) === '#text') text[after].push(adaptor.value(node));
      else if (hasClass(adaptor, node, 'mathjax-inline')) following ||= after === 1;
      else adaptor.childNodes(node).forEach(walk);
    };
    adaptor.childNodes(span).forEach(walk);
    const [before, behind] = text.map(parts => parts.join(''));
    const ems = chars => 0.5 * [...chars.trim().replace(/\s+/g, ' ')].length;
    // the width of each part of the top row between its breaks
    const nodes = adaptor.childNodes(core);
    const pieces = nodes.filter(node => adaptor.kind(node) !== 'mjx-break');
    const row = top.childNodes[0], wrappers = row && row.node.isInferred ? row.childNodes : [];
    const parts = [0];
    if (pieces.length < nodes.length) {
      if (wrappers.length !== pieces.length) {
        throw new Error(`tex8web: ${wrappers.length} widths for ${pieces.length} parts of ${math.math}`);
      }
      let i = 0;
      for (const node of nodes) {
        if (adaptor.kind(node) === 'mjx-break') parts.push(0);
        else parts[parts.length - 1] += width(wrappers[i++]);
      }
    }
    const own = parts.length > 1 ? parts.at(-1) : width(top);
    if (following) {
      // (by the formula's place, as a formula typeset again replaces its width)
      if (!lastWidths.has(span)) lastWidths.set(span, new Map());
      lastWidths.get(span).set(holder, own);
      return;
    }
    // (text.last_words splits a span of tex4ht's font at the word it
    // keeps. Let go, the halves are joined, text too, as make4ht's
    // joincharacters joins them in a prerendered page: Chrome 158 draws
    // text split over two nodes up to a pixel apart from the same text in
    // one.)
    // (a span of tex4ht's fonts: each class ends in - or has -<digit>, as
    // dom.is_font_class)
    const font = node => node && adaptor.kind(node) === 'span' && adaptor.allAttributes(node).length === 1
      && (adaptor.getAttribute(node, 'class') || '').split(/\s+/).every(name => /-$|-\d/.test(name));
    // (the node left in b's place)
    const join = (a, b) => {
      if (!font(a) || !font(b) || adaptor.getAttribute(a, 'class') !== adaptor.getAttribute(b, 'class')) return b;
      const [last, first] = [adaptor.lastChild(a), adaptor.firstChild(b)];
      for (const node of [...adaptor.childNodes(b)]) adaptor.append(a, node);
      adaptor.remove(b);
      if (last && first && adaptor.kind(last) === '#text' && adaptor.kind(first) === '#text') {
        adaptor.replace(adaptor.text(adaptor.value(last) + adaptor.value(first)), last);
        adaptor.remove(first);
      }
      return a;
    };
    const letGo = () => {
      const nodes = [...adaptor.childNodes(span)], [before, after] = [adaptor.previous(span), adaptor.next(span)];
      for (const node of nodes) adaptor.insert(node, span);
      adaptor.remove(span);
      const head = join(before, nodes[0]);
      join(nodes.length > 1 ? nodes.at(-1) : head, after);
    };
    const breaks = adaptor.tags(core, 'mjx-break');
    if (!/\s/.test(behind.trimEnd()) && breaks.length) {
      letGo();
      const [kept, fit] = parts.length > 1 ? [nodes.filter(node => adaptor.kind(node) === 'mjx-break').at(-1), parts.at(-2) + parts.at(-1)]
        : [breaks.at(-1), width(top)];
      if (fit + ems(behind) <= limit) adaptor.setAttribute(kept, 'tex8web-keep', 'true');
    } else if (own + [...(lastWidths.get(span)?.values() ?? [])].reduce((a, b) => a + b, 0) + ems(before + behind) > limit) {
      letGo();
    }
  }
  function widen(math, doc) {
    // (math that ui/lazy typesets later, when in view, comes here then)
    if (math.display || !math.typesetRoot || math.lazyTypeset || doc !== MathJax.startup.document) return;
    // (not SVG, which a reader may choose in MathJax's menu in a page
    // typeset in the browser: its output has no mjx-math to divide)
    if (doc.outputJax.name !== 'CHTML') return;
    // once for each output: ui/lazy renders the page again for each batch
    // of math that comes into view
    if (math.tex8webWide === math.typesetRoot) return;
    math.tex8webWide = math.typesetRoot;
    const adaptor = doc.adaptor;
    const core = adaptor.childNodes(math.typesetRoot).find(node => adaptor.kind(node) === 'mjx-math');
    const jax = doc.outputJax;
    jax.setDocument(doc);
    jax.math = math;
    jax.container = jax.createNode();
    math.root.setTeXclass(null);
    jax.nodeMap = new Map();
    try {
      const top = jax.factory.wrap(math.root);
      const width = wrapper => {
        const {L, w, R, rscale} = wrapper.getOuterBBox();
        return (L + w + R) * rscale;
      };
      const limit = room(math, adaptor), space = spaced(math, adaptor), lead = spaced(math, adaptor, false);
      const breaks = node => adaptor.tags(node, 'mjx-break').length > 0;
      // An array at the start of a box that scrolls (the math marked
      // tex8web-wide, or an mjx-wide-part), with a rule at its left
      // edge, has a negative margin (addRuleMargins), which would put the
      // outer part of the rule left of the box, where the box clips it:
      // there the margin is dropped, as MathJax drops it after a break.
      // The array is the given node or its first descendant.
      const unclip = start => {
        for (let node = start; node && adaptor.kind(node) !== '#text'; node = adaptor.firstChild(node)) {
          if (adaptor.getAttribute(node, 'data-tex8web-margin') && parseFloat(adaptor.getStyle(node, 'margin-left')) < 0) {
            adaptor.setStyle(node, 'margin-left', '0');
          }
        }
      };
      lastWords(math, adaptor, core, top, width, limit);
      if (!breaks(core) && !adaptor.getAttribute(core, 'breakable')) {
        // (less the room of an \hspace kept before or after it)
        if (width(top) <= room(math, adaptor, lead + space)) return;
        adaptor.setAttribute(math.typesetRoot, 'tex8web-wide', 'true');
        unclip(adaptor.firstChild(core));
        // The text kept on the math's line goes in plain spans, as the
        // tex8web-nowrap span is then a flex box (tex8web.css), where a
        // <sup> that is a flex item is not raised.
        const holder = adaptor.parent(math.start.node), nowrap = nowrapOf(math, adaptor);
        let run = null;
        for (const node of nowrap ? [...adaptor.childNodes(nowrap)] : []) {
          if (node === holder) run = null;
          else {
            if (!run) adaptor.insert(run = adaptor.node('span'), node);
            adaptor.append(run, node);
          }
        }
        return;
      }
      // (an \hspace kept before or after the math takes its width from the
      // first or the last part)
      const [characters, following] = kept(math, adaptor), before = characters + lead, after = following + space;
      // the parts of an output element (the math, or an mstyle that
      // MathJax breaks inside) between the breaks of its row, whose
      // wrapper is given, with the row's size in the math's (as 0.7 for
      // \scriptstyle); first and last tell whether its first and last
      // parts are the math's
      const divide = (element, row, scale, first, last) => {
        const nodes = adaptor.childNodes(element);
        const pieces = nodes.filter(node => adaptor.kind(node) !== 'mjx-break');
        const wrappers = row && row.node.isInferred ? row.childNodes : [];
        if (wrappers.length !== pieces.length) {
          throw new Error(`tex8web: ${wrappers.length} widths for ${pieces.length} parts of ${math.math}`);
        }
        const parts = [[]];
        let i = 0;
        for (const node of nodes) {
          if (adaptor.kind(node) === 'mjx-break') parts.push([]);
          else parts[parts.length - 1].push([node, wrappers[i++]]);
        }
        parts.forEach((part, n) => {
          const w = scale * part.reduce((sum, [, wrapper]) => sum + width(wrapper), 0);
          const start = first && n === 0, end = last && n === parts.length - 1;
          // (the math's first and last parts keep the line's room for an
          // \hspace before and after it, as a formula with no break does)
          const exact = (start ? lead : 0) + (end ? space : 0);
          if (w <= (exact ? room(math, adaptor, exact) : limit) || !part.length) return;
          if (part.some(([node]) => breaks(node))) {
            const [[node, wrapper]] = part;
            if (part.length === 1 && breaksInside(wrapper.node)) {
              const inner = wrapper.childNodes[0];
              divide(node, inner, scale * wrapper.getOuterBBox().rscale * inner.getOuterBBox().rscale, start, end);
            }
            return;
          }
          // The part is in the container's hidden output, which the
          // keyboard does not reach: tex8web-page.js makes the container a
          // stop when a part scrolls, and scrolls the parts with the arrow
          // keys.
          const box = adaptor.node('mjx-wide-part', {tabindex: '-1'});
          // less the room of the text kept on its line, but at least half
          // the line, so that a long word kept there (as in
          // $\ce{...}$-functionalization) leaves the part room to show;
          // an \hspace kept before the first part or after the last is
          // taken from that half too, as its width is exact, where a
          // character's 1em is not
          const spare = (start ? before : 0) + (end ? after : 0);
          if (spare) adaptor.setStyle(box, 'max-width', `max(${exact ? `calc(50% - ${exact}em)` : '50%'}, calc(100% - ${spare}em))`);
          adaptor.insert(box, part[0][0]);
          for (const [node] of part) adaptor.append(box, node);
          unclip(part[0][0]);
        });
      };
      divide(core, top.childNodes[0], 1, true, true);
    } finally {
      jax.nodeMap = null;
    }
  }

  // The marks of \hfil, \hfill, and \hfilll outside a cell (addHidewidth),
  // read as TeX's rebox reads them (CONTRIBUTING.md, "Macros in math"):
  // fill glue at a part's start or end, and not at its other end, sets the
  // part flush right or left, and other glue leaves it centered. Then
  // each mark is taken out of its row, where its atoms are spaced as in
  // TeX; one that is a whole argument, as in x_{\hfil}, stays as an empty
  // mspace.
  function placeFills(root) {
    const marks = [];
    const order = node => !node.getProperty('tex8webBoxed') && node.getProperty('tex8webFill') || 0;
    // The items of the list that rebox opens, or [] for glue in a box
    // inside it, at its natural width. clean_box keeps a box alone in the
    // part: an atom, as {...} or \mathop{...}, also after a style change.
    // TeX merges a group that holds one Ord atom, as {{...}}, and keeps
    // any other atom in a group a box of its own (tex.web, section 1186).
    // An operator with limits, after \displaystyle or with \limits, is a
    // vbox, unless it is the nucleus whose limits are the other parts. A
    // color change adds a special beside the group's box, and so does
    // \textcolor, which xcolor sets as a group with \color inside.
    const atoms = (part, nucleus) => {
      let grouped = false, colored = false, display = false, prev = null;
      for (let node = part; node;) {
        if (node.isKind('TeXAtom')) {
          if (colored || grouped && (prev !== 'TeXAtom' || node.texClass !== TEXCLASS.ORD)) return [];
          if (node.texClass === TEXCLASS.OP && !(nucleus && node === part) && node.getProperty('movesupsub')
            && (display || !node.getProperty('movablelimits'))) return [];
          grouped = true;
          prev = 'TeXAtom';
        } else if (node.isKind('mstyle')) {
          if (node.getProperty('tex8webTextColor')) return [];
          if (node.attributes.getExplicit('mathcolor')) {
            if (grouped) return [];
            colored = true;
          }
          const style = node.attributes.getExplicit('displaystyle');
          if (style !== undefined) display = style === true || style === 'true';
          prev = 'mstyle';
        } else if (!node.isKind('mrow')) return [];
        const kids = node.childNodes;
        if (node.isKind('mrow') && (kids.length !== 1 || order(kids[0]))) return kids;
        node = kids[0];
      }
      return [];
    };
    // A style or color change in the list's middle is an item of the list
    // in TeX, not a box, and MathJax sets the rest of the group in an
    // mstyle: its items are the list's own. \textcolor is a group.
    const items = node => node.isKind('mstyle') && !node.getProperty('tex8webTextColor')
      || node.isInferred ? node.childNodes.flatMap(items) : [node];
    const align = (part, nucleus) => {
      const kids = atoms(part, nucleus).flatMap(items);
      const top = Math.max(0, ...kids.map(order));
      const content = kids.findIndex(kid => !order(kid));
      if (top < 2 || content < 0) return;
      const end = kids.length - 1 - [...kids].reverse().findIndex(kid => !order(kid));
      const start = kids.slice(0, content).some(kid => order(kid) === top);
      const after = kids.slice(end + 1).some(kid => order(kid) === top);
      if (start !== after) return start ? 'right' : 'left';
    };
    root.walkTree(node => {
      if (node.getProperty('tex8webFill')) marks.push(node);
      if (node.isKind('mfrac')) {
        node.childNodes.forEach((part, i) => {
          const side = part && align(part);
          if (side) node.attributes.set(i ? 'denomalign' : 'numalign', side);
        });
      } else if (['munder', 'mover', 'munderover'].some(kind => node.isKind(kind))
        && !node.attributes.get('accent') && !node.attributes.get('accentunder')) {
        const sides = node.childNodes.map((part, i) => part && align(part, i === 0) || 'center');
        if (sides.some(side => side !== 'center')) node.attributes.set('data-tex8web-fill', sides.join(' '));
      }
    });
    for (const mark of marks) {
      if (mark.parent?.isKind('mrow')) mark.parent.removeChild(mark);
    }
  }

  function adjust({math, data}) {
    parsedSizes = mathSizes(math);
    setWidths(math, data.root);
    placeFills(data.root);
    if (math.display) unclap(data.root);
    const factory = data.nodeFactory;
    unwrapCe(math, data.root, factory);
    const words = [];
    data.root.walkTree(node => {
      darken(node);
      if (node.isKind('mi') && calligraphicVariants.includes(node.attributes.get('mathvariant'))
          && [...node.getText()].length > 1) {
        words.push(node);
      } else if (node.isKind('mtable')) {
        const env = environment(node);
        if (env) spaceRows(node, env, factory);
        if (env?.colsep) spaceColumns(node, env);
        moveRuleMargins(node);
      } else if (node.isKind('mspace') && !math.display && node.attributes.getExplicit('width')
          && !node.attributes.getExplicit('linebreak')) {
        // inline math never breaks at a space, such as the \, between a
        // number and its unit, as TeX never breaks a formula at glue
        // (\allowbreak is a space without a width)
        node.attributes.set('linebreak', 'nobreak');
      } else if (node.isKind('mrow')) {
        kern(node, factory);
      } else if (node.isKind('mo')) {
        // inline math breaks after a relation or binary operator, as in TeX
        if (node.texClass === TEXCLASS.REL || node.texClass === TEXCLASS.BIN) {
          node.attributes.set('linebreakstyle', 'after');
        }
        const minsize = node.attributes.getExplicit('minsize');
        if (node.getProperty('mathaccent') && wideAccents.includes(node.getText())
            && node.attributes.getExplicit('stretchy') !== false) {
          // \widehat and \widetilde: the widest of TeX's sizes (0.556, 1,
          // and 1.444em) not wider than the base, or else the narrowest.
          // Internal, getStretchedVariant: an accent takes the size before
          // the first one at least as wide as its base, that width clamped
          // to minsize and maxsize, hence bounds a little above the font's
          // narrowest wide size and 1.444em. The narrowest is 0.556em in
          // Latin Modern Math, which has the TeX font's sizes
          // (matchModernFont), and about 0.6em in the TeX Gyre fonts. A
          // bound below it gives a narrow base \hat's glyph (internal: the
          // font's getDelimiter). Without bounds, MathJax aims wider than
          // the base, among sizes from \hat's 0.5em to 1.889em.
          const narrowest = MathJax.startup.output.font.getDelimiter(node.getText().codePointAt(0)).sizes[1];
          node.attributes.set('minsize', (narrowest + 0.001).toFixed(3) + 'em');
          node.attributes.set('maxsize', '1.445em');
        } else if (minsize && bars.includes(node.getText())) {
          // TeX builds a big bar from pieces, a little (0.04em) taller
          // than the glyphs of the other delimiters
          const size = (ems(minsize) + 0.04 / parsedSizes.exscale).toFixed(3) + 'em';
          node.attributes.set('minsize', size);
          node.attributes.set('maxsize', size);
        }
      }
    });
    for (const word of words) splitWord(word, data);
  }

  // \mathcal{NP} is one mi in MathJax, which adds no italic correction
  // between its letters. TeX sets each letter as its own atom, with its
  // italic correction after it, since cmsy10's interword space is 0
  // (tex.web, make_ord and 'Create a character node'). The letters
  // before the last become mi of their own, before the word, or before
  // its scripts' element when the word is their base, and the last
  // letter keeps the scripts. \boldsymbol's post-filter, when it runs
  // after this one, makes bold only the nodes of its list, so the new mi
  // join that list.
  const calligraphicVariants = ['-tex-calligraphic', '-tex-bold-calligraphic'];
  function splitWord(word, data) {
    const factory = data.nodeFactory;
    const letters = [...word.getText()];
    const scripted = word.parent.isKind('msub') || word.parent.isKind('msup') || word.parent.isKind('msubsup');
    const holder = scripted && word.parent.childNodes[0] === word ? word.parent : word;
    const singles = letters.slice(0, -1).map(letter => {
      const mi = word.copy();
      mi.childNodes[0].setText(letter);
      for (const [name, value] of Object.entries(word.attributes.getAllInherited())) mi.attributes.setInherited(name, value);
      if (word.getProperty('fixBold')) data.addNode('fixBold', mi);
      return mi;
    });
    word.childNodes[0].setText(letters.at(-1));
    const parent = holder.parent;
    if (parent.arity === Infinity) {
      parent.childNodes.splice(parent.childNodes.indexOf(holder), 0, ...singles);
      for (const mi of singles) mi.parent = parent;
    } else {
      parent.replaceChild(factory.create('node', 'mrow', [...singles, holder]), holder);
    }
  }

  // the parts of an alignment split at \intertext (tex8web-math.tex), each a
  // formula with \webalignment{n} at its start: the same columns in each,
  // each column as wide as in its widest part, so the parts line up as
  // TeX's one alignment does
  function markAlignment(math) {
    math.math = math.math.replace(/\\webalignment\s*\{(\d+)\}/, (_, n) => {
      math.tex8webAlignment = n;
      // internal: ui/lazy's flags, which would leave the formula uncompiled
      // until it is in view
      math.lazyCompile = math.lazyTypeset = false;
      return '';
    });
  }
  function markAlignments(doc) {
    for (const math of doc.math) markAlignment(math);
  }
  // the top table of a part (none if MathJax could not parse it), and its
  // columns' widths (internal: its wrapper, made as getBBox makes it, with
  // the TeX classes that space operators, and a container for measuring
  // text)
  function measure(math, doc) {
    const jax = doc.outputJax;
    jax.setDocument(doc);
    jax.math = math;
    jax.container = jax.createNode();
    math.root.setTeXclass(null);
    jax.nodeMap = new Map();
    const wrappers = [jax.factory.wrap(math.root)];
    let table;
    while (!table && wrappers.length) {
      const wrapper = wrappers.shift();
      if (wrapper.node.isKind('mtable')) table = wrapper;
      else wrappers.push(...wrapper.childNodes);
    }
    jax.nodeMap = null;
    return table && {node: table.node, widths: table.getComputedWidths(), table};
  }
  function alignColumns(doc) {
    const alignments = {};
    for (const math of doc.math) {
      if (math.tex8webAlignment) (alignments[math.tex8webAlignment] ||= []).push(math);
    }
    for (const parts of Object.values(alignments)) {
      // once per compiled formula: ui/lazy and the menu render the page
      // again, and the widths would then be the ones set here
      if (parts.every(math => math.root.getProperty('tex8web-columns'))) continue;
      parts.forEach(math => math.root.setProperty('tex8web-columns', true));
      const tables = parts.map(math => measure(math, doc)).filter(Boolean);
      if (!tables.length) continue;
      const widths = [];
      for (const table of tables) {
        table.widths.forEach((width, i) => { widths[i] = Math.max(widths[i] || 0, width); });
      }
      // A part with fewer columns gets the columns of the part with the
      // most, with their spacing and alignment, which MathJax sets per
      // table. flalign's spacers stay as wide as the room left.
      const most = tables.find(table => table.widths.length === widths.length).node.attributes;
      const given = String(most.get('columnwidth')).split(' ');
      for (const {node, widths: own} of tables) {
        const row = node.childNodes[0];
        if (own.length < widths.length) {
          const cells = row.childNodes.length - (row.isKind('mlabeledtr') ? 1 : 0);
          for (let i = cells; i < widths.length; i++) row.appendChild(doc.mmlFactory.create('mtd'));
          for (const name of ['columnalign', 'columnspacing', 'data-break-align']) {
            node.attributes.set(name, most.getExplicit(name));
          }
        }
        // rounded up, so that a cell's content fits
        node.attributes.set('columnwidth', widths.map((w, i) =>
          given[i] === 'fit' ? 'fit' : Math.ceil(w * 1000) / 1000 + 'em').join(' '));
      }
    }
  }

  // amsmath's align with two or more column pairs (amsmath.sty,
  // \calc@shift@align) splits the free width of the line equally between
  // the left margin, each gap between pairs, and the right margin, with
  // \minalignsep as the smallest gap (--tex8web-minalignsep, written by
  // tex8web-math.tex). A numbered row that ends nearer its number than
  // twice the number's width makes the margin and the gaps the line less
  // the row and its number, over the row's pairs plus one, unless the row
  // with the smallest gaps leaves no room for its number. Each numbered
  // row is tested against the spread without numbers, where
  // amsmath tests it against the spread the rows above it left. The parts
  // of an alignment split by an \intertext get one spread, from all their
  // rows. A number is at the line's right edge, or 0.5em after a row that
  // leaves no room for it, which amsmath puts on a line of its own. The
  // line's width is known only to the browser, so each rule is a CSS
  // expression of the display's width, 100cqi (tex8web.css), and
  // MathJax's padding of 2px on each side (output/chtml.js,
  // mjx-container[display]), and each test is a step: a length clamped to
  // 0 or 1e6px. The left margin is measured from the line's left edge,
  // outside that padding, and a table wider than its line starts at that
  // edge, as amsmath clamps the shift at 0 (\ifdim\eqnshift@<\z@). The
  // rules go in custom properties, set on the output table by
  // spreadOutput, which the stylesheet registers as lengths, so that each
  // is computed once; a number's shift goes on its cell. An empheq
  // delimiter (MathJax's empheq extension, EmpheqUtil.left and right) is
  // set in a column of its own, before the first column or after the
  // last, which holds a phantom copy of the table in its first row.
  // empheq.sty sets a delimiter beside the pair it belongs to, so its
  // column is counted in that pair. A right delimiter spans every row, and
  // empheq.sty sets the numbers after it, so each numbered row then
  // reaches to the delimiter's end.
  const spreads = ['align', 'align*'], line = '(100cqi + 4px)', sep = 'var(--tex8web-minalignsep)';
  function topTable(node) {
    const nodes = [node];
    while (nodes.length) {
      const node = nodes.shift();
      if (node.isKind('mtable')) return node;
      nodes.push(...(node.childNodes || []));
    }
  }
  // the most cells in a row of a table, its number left out
  const columnCount = node => Math.max(0, ...node.childNodes.map(row =>
    row.childNodes.length - (row.isKind('mlabeledtr') ? 1 : 0)));
  // the empheq delimiters of a table: whether its first and last columns
  // are delimiters, as markEmpheq marks them
  const delimiters = node => ({left: !!node.getProperty('tex8web-empheq-left'),
    right: !!node.getProperty('tex8web-empheq-right')});
  function spreadPairs(doc) {
    const alignments = new Map();
    for (const math of doc.math) {
      if (!math.display || math.root.getProperty('tex8web-spread')) continue;
      const node = topTable(math.root);
      if (!node || !spreads.includes(node.attributes.get('data-tex8web-env'))) continue;
      const key = math.tex8webAlignment || math;
      alignments.set(key, [...alignments.get(key) || [], {math, node}]);
    }
    const em = n => +n.toFixed(3) + 'em';
    for (const found of alignments.values()) {
      const parts = found.map(({math}) => math);
      parts.forEach(math => {
        math.root.setProperty('tex8web-spread', true);
        math.tex8webSpread = null;
      });
      const {left, right} = delimiters(found[0].node), lead = +left, trail = +right;
      // (only a table of more than one pair is measured)
      if (Math.max(...found.map(({node}) => columnCount(node))) - lead - trail <= 2) continue;
      const tables = parts.map(math => ({math, ...measure(math, doc)})).filter(({table}) => table);
      const widths = [];
      for (const {widths: own} of tables) own.forEach((w, i) => { widths[i] = Math.max(widths[i] || 0, w); });
      const columns = widths.length - lead - trail, pairs = Math.ceil(columns / 2);
      if (pairs < 2) continue;
      // a cell's column without the delimiters, and whether its column is
      // left-aligned: the second of a pair
      const column = i => Math.max(0, Math.min(columns - 1, i - lead));
      const leftAligned = i => i >= lead && (i - lead) % 2 === 1;
      const sum = n => widths.slice(0, n).reduce((a, b) => a + b, 0);
      const g0 = 'var(--tex8web-pair-g0)', l0 = 'var(--tex8web-pair-l0)';
      const gaps = new Set([g0]), lefts = new Set([l0]), shifts = new Map();
      for (const {math, table} of tables) {
        shifts.set(math, []);
        for (const row of table.tableRows.filter(row => row.labeled)) {
          const number = row.childNodes[0].getBBox().w, cells = row.tableCells;
          const last = trail ? widths.length - 1 : cells.findLastIndex(cell => cell.getBBox().w > 0);
          if (last < 0 || !number) {
            shifts.get(math).push('');
            continue;
          }
          const extent = trail ? sum(widths.length)
            : sum(last) + (leftAligned(last) ? cells[last].getBBox().w : widths[last]);
          const n = Math.ceil((column(last) + 1) / 2);
          const fits = `${line} - ${em(1 + extent + number)} - ${n - 1} * ${sep}`;
          const near = `${l0} + ${n - 1} * ${g0} + ${em(extent + 2 * number)} - ${line}`;
          const step = `clamp(0px, min(${fits}, ${near}) * 1e7, 1e6px)`;
          const d = `(${line} - ${em(extent + number)}) / ${n + 1}`;
          const centered = `(${line} - ${em(extent + number)} - ${n - 1} * ${sep}) / 2`;
          gaps.add(`max(${sep}, min(${g0}, ${d}), ${g0} - ${step})`);
          lefts.add(`min(max(0px, min(${l0}, ${d}, ${centered}), ${l0} - ${step}), ${l0} + ${step})`);
          shifts.get(math).push(`max(0px, var(--tex8web-pair-left) + ${em(extent + number + 0.5)}`
            + ` + ${n - 1} * var(--tex8web-pair-gap) - 100cqi)`);
        }
      }
      const spread = `--tex8web-pair-g0: max(${sep}, (${line} - ${em(sum(widths.length))}) / ${pairs + 1});`
        + ` --tex8web-pair-l0: calc((${line} - ${em(sum(widths.length))} - ${pairs - 1} * ${g0}) / 2);`
        + ` --tex8web-pair-gap: min(${[...gaps].join(', ')}); --tex8web-pair-left: calc(max(0px, min(${[...lefts].join(', ')})) - 2px);`;
      const marks = [left && 'left', right && 'right'].filter(Boolean).join(' ');
      for (const math of parts) math.tex8webSpread = {spread, marks, shifts: shifts.get(math) || [], pairs};
    }
  }
  function spreadOutput(math, doc) {
    if (!math.tex8webSpread || !math.typesetRoot || doc.outputJax.name !== 'CHTML') return;
    const adaptor = doc.adaptor, [table] = adaptor.tags(math.typesetRoot, 'mjx-mtable');
    if (!table || adaptor.hasAttribute(table, 'data-tex8web-spread')) return;
    adaptor.setAttribute(table, 'data-tex8web-spread', math.tex8webSpread.marks);
    const style = node => adaptor.getAttribute(node, 'style') || '';
    adaptor.setAttribute(table, 'style', `${style(table)} ${math.tex8webSpread.spread}`);
    // the smallest width MathJax gives the mjx-table of a numbered table
    // (output/chtml.js, handleDisplay sets min-width on it), its columns
    // with align's gaps of 2em between pairs (input/tex.js, align's
    // EqnArray with cols(0,2)), less what a narrower gap takes off, so
    // that the columns stay as wide as measured here
    const [inner] = adaptor.tags(table, 'mjx-table');
    const narrower = `${math.tex8webSpread.pairs - 1} * max(0px, 2em - var(--tex8web-pair-gap))`;
    if (inner) adaptor.setAttribute(inner, 'style', style(inner).replace(/min-width: ([\d.]+em)/, `min-width: calc($1 - ${narrower})`));
    // the numbers' cells, one for each numbered row, in order: the cells
    // of mjx-labels > mjx-itable > mjx-mtr, and none inside a number
    const children = (node, kind) => adaptor.childNodes(node).filter(child => adaptor.kind(child) === kind);
    const cells = children(table, 'mjx-labels').flatMap(labels => children(labels, 'mjx-itable'))
      .flatMap(itable => children(itable, 'mjx-mtr')).flatMap(row => children(row, 'mjx-mtd'));
    math.tex8webSpread.shifts.forEach((shift, i) => {
      if (shift && cells[i]) adaptor.setAttribute(cells[i], 'style', `${style(cells[i])} left: ${shift};`);
    });
  }

  // graphicx's boxes in SVG output, a reader's choice in MathJax's menu:
  // graphicxBox's style on a <g>, whose first child is the <rect> of the
  // TeX box that the transparent background adds. The transform goes in
  // the <g>'s transform attribute, about the center of that <rect>. (In
  // SVG, a CSS transform-origin is about the ink with fill-box, and the
  // ink of a glyph such as an italic f in text reaches past its box)
  function graphicxSvg(math, doc) {
    if (!math.typesetRoot || doc.outputJax.name !== 'SVG') return;
    const adaptor = doc.adaptor, n = v => +v.toFixed(3);
    for (const g of adaptor.tags(math.typesetRoot, 'g')) {
      const style = adaptor.getAttribute(g, 'style') || '';
      const scale = style.match(/translateX\([^)]*\) scale\(([^,]+), ([^)]+)\)/);
      const [rect] = adaptor.childNodes(g);
      if (!scale || !rect || adaptor.kind(rect) !== 'rect' || !adaptor.hasAttribute(rect, 'data-bgcolor')) continue;
      const [x, y] = [Number(scale[1]), Number(scale[2])];
      const [left, bottom, w, h] = ['x', 'y', 'width', 'height'].map(name => Number(adaptor.getAttribute(rect, name)));
      const cx = left + w / 2, cy = bottom + h / 2, e = cx - x * cx + (Math.abs(x) - 1) * w / 2, f = cy - y * cy;
      const before = adaptor.getAttribute(g, 'transform');
      adaptor.setAttribute(g, 'transform', `${before ? before + ' ' : ''}matrix(${x} 0 0 ${y} ${n(e)} ${n(f)})`);
      adaptor.removeAttribute(g, 'style');
    }
  }

  // in the options, as the menu may make the document anew: before compile
  // (20), and after the metrics (110), which the widths need
  const options = config.options = config.options || {};
  options.renderActions = {
    ...options.renderActions,
    tex8webAlignment: [15, markAlignments, markAlignment],
    tex8webColumns: [115, alignColumns, () => {}],
    tex8webSpread: [116, spreadPairs, () => {}],
    tex8webSpreadOutput: [156, doc => { for (const math of doc.math) spreadOutput(math, doc); }, spreadOutput],
    tex8webWide: [155, doc => { for (const math of doc.math) widen(math, doc); }, widen],
    tex8webGraphicx: [157, doc => { for (const math of doc.math) graphicxSvg(math, doc); }, graphicxSvg],
  };

  // macros.lua's definitions (the page's #tex8web-macros, as text), given
  // to MathJax before any math, which ui/lazy may typeset in any order
  // (internal: ui/lazy compiles math without a node, such as tex2mml's, at
  // once). Given as a promise, because a \definecolor loads the color
  // extension. A TeX error in one definition leaves the ones after it
  // undefined.
  const pageReady = startup.pageReady;
  startup.pageReady = async function () {
    const doc = MathJax.startup.document;
    const [macros] = doc.adaptor.getElements(['#tex8web-macros'], doc.document);
    const mml = macros ? await MathJax.tex2mmlPromise(doc.adaptor.textContent(macros)) : '';
    if (mml.includes('<merror')) console.warn('tex8web: a TeX error in a macro definition:', mml);
    MathJax.config.startup.elements = tex8web.mathElements(doc.adaptor, doc.document);
    return pageReady ? pageReady() : MathJax.startup.defaultPageReady();
  };

  // \text, \mbox, and \hbox in text, as in \text{\text{E}},
  // \textbf{\text{E}}, \text{a \mbox{b}}, or a macro whose body is one of
  // them used in \text: LaTeX sets the argument in the font around it.
  // MathJax's textmacros reads the argument of \text as text, where these
  // are "only supported in math mode". tex8web-text gives them there as
  // groups (internal: textmacros' Macro method, and the Configuration and
  // CommandMap of a package).
  //
  // -- and --- in text: an en dash and an em dash, as the ligatures of
  // TeX's text fonts set them, with \textendash and \textemdash.
  // textmacros makes curly quotes of `` and '' but keeps the hyphens
  // (TextMacrosMethods' OpenQuote and CloseQuote).
  //
  // \ensuremath in text: its argument as math, as $ sets it
  // (TextMacrosMethods' Math), where textmacros has no \ensuremath.
  //
  // \fbox, \framebox[<w>][<pos>], and \makebox[<w>][<pos>] in text, as in
  // \text{a \fbox{b}} or \fbox{a \fbox{b}}: the text in the font around
  // it, in the box that MathJax's FBox, FrameBox, and MakeBox give in math
  // (BaseMethods), where textmacros has none of them. [s] sets the text
  // flush left, as an underfull box does.
  //
  // \raisebox{<len>}[<h>][<d>]{<text>}, in math (tex8web-raisebox) and in
  // text: the text, as \mbox sets it, moved up by the length as \raise
  // moves math (BaseMethods' RaiseLower). The optional arguments give the
  // height and depth of the result. TeX measures the length in the text
  // font, at the size in force before the box (latex.ltx's \@irsbox reads
  // it after the box has closed). In math, the mpadded goes inside the
  // mstyle of script level 0 that sets the text at the normal size, also
  // in a script. In text, it goes inside an mstyle with the size of a size
  // command before the \raisebox, such as \tiny, which textmacros gives
  // only to token nodes (TextParser's addAttributes).
  const texOptions = config.tex = config.tex || {};
  const textmacros = texOptions.textmacros = texOptions.textmacros || {};
  textmacros.packages = {'[+]': ['tex8web-text']};
  function addTextInText() {
    const {Configuration} = MathJax._.input.tex.Configuration;
    const {CommandMap, CharacterMap} = MathJax._.input.tex.TokenMap;
    const {TextMacrosMethods} = MathJax._.input.tex.textmacros.TextMacrosMethods;
    const {ParseUtil} = MathJax._.input.tex.ParseUtil;
    const TexParser = MathJax._.input.tex.TexParser.default;
    const {UnitUtil} = MathJax._.input.tex.UnitUtil;
    const textMap = MathJax._.input.tex.MapHandler.MapHandler.getMap('text-macros');
    for (const command of ['tiny', 'scriptsize', 'footnotesize', 'small', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge']) {
      textSizes.set(Math.round(textMap.lookup(command).args[0] * 1000), command);
    }
    const group = [TextMacrosMethods.Macro, '{#1}', 1];
    // graphicx's \reflectbox, \scalebox{h}[v] with numbers other than 0,
    // and \rotatebox by 180 degrees with the keys origin and units, which
    // preamble.lua passes in macros: the factors and the origin's vertical
    // place, B for the baseline, t, b, or c, as graphicx reads the keys.
    // For another use, null, with the parser back after the name
    const graphicxArgs = (parser, name) => {
      if (name === '\\reflectbox') return {x: -1, y: 1, origin: 'B'};
      const start = parser.i;
      const other = () => { parser.i = start; return null; };
      if (name === '\\scalebox') {
        const x = Number(parser.GetArgument(name).trim()), v = parser.GetBrackets(name, null);
        const y = v === null ? x : Number(v.trim());
        return x && y ? {x, y, origin: 'B'} : other();
      }
      // (with keys, graphicx turns about the box's center, unless a key
      // origin says otherwise: \Grot@box@kv in graphicx.sty. Without
      // them, it turns about the left end of the baseline)
      const keys = parser.GetBrackets(name, null);
      let origin = keys === null ? 'B' : 'c', units = 360;
      for (const key of (keys || '').split(',')) {
        const [k, v = ''] = key.split('=').map(part => part.trim());
        if (k === 'origin') {
          if (!/^[lrctbB]*$/.test(v)) return other();
          origin = v.replace(/[^tbB]/g, '').slice(-1) || 'c';
        } else if (k === 'units') units = Number(v);
        else if (k) return other();
      }
      const angle = Number(parser.GetArgument(name).trim()) * 360 / units;
      return ((angle % 360) + 360) % 360 === 180 ? {x: -1, y: -1, origin} : other();
    };
    // (another use shows the command's name in red, as MathJax's
    // noundefined extension shows a command MathJax does not have, which
    // prerender.mjs names in its warning)
    const undefinedName = (parser, name) => {
      const options = parser.options.noundefined || {}, def = {};
      for (const id of ['color', 'background', 'size']) if (options[id]) def[`math${id}`] = options[id];
      parser.Push(parser.create('node', 'mtext', [], def, parser.create('text', name)));
    };
    // the box of the content, as graphicx makes it. A CSS transform about
    // the center of the content's box scales it by the factors, which also
    // mirror it or turn it over, and moves it right by the box's growth, as
    // graphicx scales about the box's left end. A transform leaves the box
    // as it was, and multiplies with the transforms and font sizes around
    // it. Two nested mpadded then move the content up or down, and give
    // the box its width, height, and depth, as each reads one of the
    // content's height and depth (CommonMpadded's dimen). A negative
    // height or depth is 0
    const graphicxBox = (parser, {x, y, origin}, nodes) => {
      const ax = Math.abs(x), ay = Math.abs(y), n = v => +v.toFixed(6);
      const pad = (node, attributes) => parser.create('node', 'mpadded', [node], attributes);
      let box = parser.create('node', 'mrow', nodes);
      if (x === 1 && y === 1) return box;
      // (the transparent background gives SVG output a <rect> of the TeX
      // box, which graphicxSvg reads. The outer mrow takes the place
      // MathJax gives the box, so that the inner one has no transform of
      // MathJax's own)
      const style = 'display: inline-block; transform-origin: center; background-color: transparent; '
        + `transform: translateX(${n((ax - 1) * 50)}%) scale(${x}, ${y})`;
      box = parser.create('node', 'mrow', [parser.create('node', 'mrow', [box], {style})]);
      // (scaled about the baseline, the content's center at (h - d) / 2
      // moves to y (h - d) / 2, so by k h - k d. Turned about the center,
      // it stays)
      const k = n(y > 0 ? (ay - 1) / 2 : -(1 + ay) / 2), width = ax === 1 ? {} : {width: `${ax}width`};
      const moves = {
        B: [k ? {voffset: `${k}height`} : null, {...(k ? {voffset: `${-k}depth`} : {}), ...width,
          ...(y > 0 ? ay === 1 ? {} : {height: `${ay}height`, depth: `${ay}depth`}
            : {height: `${ay}depth`, depth: `${ay}height`})}],
        b: [{voffset: '-1depth', depth: '+1depth'}, {voffset: '-1height', height: '0', depth: '+1height'}],
        t: [{voffset: '1height', height: '+1height'}, {voffset: '1depth', height: '+1depth', depth: '0'}],
      }[origin] || [null, width];
      if (moves[0]) box = pad(box, moves[0]);
      return Object.keys(moves[1]).length ? pad(box, moves[1]) : box;
    };
    // (in math, an Ord, set as tex8web-raisebox sets its text)
    const graphicxMath = (parser, name) => {
      const args = graphicxArgs(parser, name);
      if (!args) return undefinedName(parser, name);
      const [style] = ParseUtil.internalMath(parser, parser.GetArgument(name), 0);
      const row = style.childNodes[0];
      row.setChildren([graphicxBox(parser, args, [...row.childNodes])]);
      parser.Push(parser.create('node', 'TeXAtom', [style], {texClass: TEXCLASS.ORD}));
    };
    const graphicxText = (parser, name) => {
      const args = graphicxArgs(parser, name);
      if (!args) return undefinedName(parser, name);
      const box = graphicxBox(parser, args, [parser.ParseTextArg(name, {})]), size = parser.stack.env.mathsize;
      parser.Push(size ? parser.create('node', 'mstyle', [box], {mathsize: size}) : box);
    };
    // (an mpadded reads a value with a sign as a change to its child's
    // height or depth: MathJax's CommonMpadded dimen. A negative height or
    // depth given is 0, where mpadded stops in any case)
    const raisebox = (parser, name, box) => {
      const raise = parser.GetDimen(name), up = raise.charAt(0) !== '-';
      const length = raise.replace(/^[-+]/, '');
      const [raised, lowered] = up ? ['+' + length, '-' + length] : ['-' + length, '+' + length];
      const attributes = {height: raised, depth: lowered, voffset: raised};
      for (const side of ['height', 'depth']) {
        const [value, unit] = UnitUtil.matchDimen(parser.GetBrackets(name, ''));
        if (value) attributes[side] = value.charAt(0) === '-' ? '0' : value.replace(/^\+/, '') + unit;
      }
      parser.Push(box(nodes => parser.create('node', 'mpadded', nodes, attributes)));
    };
    // (the frame in the color of a \color before it, as LaTeX draws it,
    // which textmacros gives only to token nodes)
    // (padding 0 gives a frame with no padding)
    const frame = (parser, node, padding) => {
      const color = parser.stack.env.mathcolor;
      return parser.create('node', 'menclose', [node],
        {notation: 'box', ...color && {mathcolor: color}, ...padding === 0 && {'data-padding': '0'}});
    };
    // (a width of a share of the line, as .5\linewidth, also with TeX's
    // decimal comma, is marked tex8web-line with the share, for the
    // mpadded's wrapper below, and written in the MathML as that share of
    // the line outside a list or a box (top) in body ems. A width of a share of the text's
    // own box, as 1.5\width, stays as written, with a point for a comma:
    // the mpadded reads a value that names width, height, or depth
    // as that share of its child's dimension (MathJax's CommonMpadded
    // dimen). With any other name, as \totalheight, which the mpadded
    // would read as its child's width, the text keeps its own width
    // (macros.lua writes a register's value). A length in em or ex stays
    // in the font of the text, also of a size command before the box, as
    // \small, which textmacros gives only to token nodes: the mpadded goes
    // in an mstyle of that size. A length in TeX's other units, also with
    // spaces and a decimal comma, is written in body ems, by the document's
    // size (tex.pt), and marked tex8web-fixed with them, for the wrapper
    // below: MathJax reads pt as a
    // tenth of the local em and in, cm, mm, and px as CSS units, and would
    // read bp, dd, cc, and sp as a share of the child's width. TeX's px is
    // pdfTeX's \pdfpxdimen, 1bp. A width with a + is that width, where the
    // mpadded reads a sign as a change to its child's width, and a negative
    // width is 0, the least the mpadded draws)
    const share = '\\s*(\\d+[.,]?\\d*|[.,]\\d+)?\\s*\\\\';
    const points = {pt: 1, pc: 12, in: 72.27, cm: 72.27 / 2.54, mm: 72.27 / 25.4, bp: 72.27 / 72, px: 72.27 / 72,
      dd: 1238 / 1157, cc: 12 * 1238 / 1157, sp: 1 / 65536};
    const unitLength = /^\s*([-+]?(?:[.,]\d+|\d+(?:[.,]\d*)?))\s*(em|ex|pt|pc|in|cm|mm|bp|px|dd|cc|sp)\s*$/i;
    const length = width => {
      const match = width.match(unitLength);
      if (!match) return {width: ''};
      const value = parseFloat(match[1].replace(',', '.')), unit = match[2].toLowerCase();
      if (!(value > 0)) return {width: '0em'};
      if (!points[unit]) return {width: value + unit};
      const ems = value * points[unit] * (tex.pt ?? 0.1);
      return {width: +ems.toFixed(4) + 'em', fixed: ems};
    };
    // (the length of the line outside a list or a box: \textwidth, and in
    // a document set in two columns the column for the other three, as
    // for an image of a share of \linewidth, which tex8web-text.tex sets
    // as a share of the text width)
    const top = length => length === 'textwidth' ? tex.textwidth : tex.columnwidth ?? tex.textwidth;
    const lineShare = new RegExp(`^${share}(linewidth|textwidth|columnwidth|hsize)\\s*$`);
    const boxShare = new RegExp(`^${share}(?:width|height|depth)\\s*$`);
    const boxWidth = width => {
      const line = width.match(lineShare);
      if (line) {
        if (!tex.textwidth) return {width: ''};
        const part = +(line[1]?.replace(',', '.') ?? 1), ems = part * top(line[2]);
        return {width: +ems.toFixed(3) + 'em', line: {share: part, length: line[2]}};
      }
      return boxShare.test(width) ? {width: width.replace(',', '.')} : length(width);
    };
    // (\framebox[<w>] is <w> wide with its rules, as latex.ltx's
    // \@iframebox puts \fboxsep inside <w> and \@frameb@x{\kern-\fboxrule}
    // sets each rule over the box's edge, so that the text is \fboxsep in
    // from the frame's outer edge: the frame has no padding (frame's
    // padding 0), around an mpadded narrower than <w> by the rule of
    // MathJax's frame (CommonMenclose's THICKNESS) on both sides, taller
    // and deeper by the padding of MathJax's \fbox (CommonMenclose's
    // PADDING), as \@frameb@x has \fboxsep above and below the text, and
    // moved so that the text is the padding in from the frame's outer edge
    // at its side, as \@iframebox has \kern\fboxsep at both ends of the box
    // of width <w>. A <w> less than the two rules, as 0pt or 0\width, gives
    // the rules side by side around an mpadded of width 0, which the text
    // sticks out of, as in LaTeX's frame of such a width. textBox gives the
    // node, and for a frame of a width its padding, 0)
    const framePadding = 0.2, frameRule = 0.067;
    const textBox = (parser, name, framed = false) => {
      const {width, line, fixed} = boxWidth(parser.GetBrackets(name, ''));
      const align = {l: 'left', s: 'left', r: 'right'}[parser.GetBrackets(name, 'c')] ?? 'center';
      const text = parser.ParseTextArg(name, {});
      if (!width) return {node: text};
      const padded = parser.create('node', 'mpadded', [text], {width, 'data-align': align});
      if (line) padded.setProperty('tex8web-line', line);
      if (fixed) padded.setProperty('tex8web-fixed', fixed);
      const size = parser.stack.env.mathsize;
      const box = size ? parser.create('node', 'mstyle', [padded], {mathsize: size}) : padded;
      if (!framed) return {node: box};
      const padding = framePadding, rule = frameRule;
      const inset = {left: padding - rule, center: -rule, right: -padding - rule}[align];
      return {node: parser.create('node', 'mpadded', [box],
        {width: -2 * rule + 'em', height: `+${padding}em`, depth: `+${padding}em`, lspace: inset + 'em'}), padding: 0};
    };
    new CommandMap('tex8web-text', {
      text: group, mbox: group, hbox: group,
      fbox: (parser, name) => parser.Push(frame(parser, parser.ParseTextArg(name, {}))),
      framebox(parser, name) {
        const {node, padding} = textBox(parser, name, true);
        parser.Push(frame(parser, node, padding));
      },
      makebox: (parser, name) => parser.Push(textBox(parser, name).node),
      textendash: [TextMacrosMethods.Insert, '–'], textemdash: [TextMacrosMethods.Insert, '—'],
      ensuremath(parser, name) {
        parser.saveText();
        const math = parser.GetArgument(name);
        parser.PushMath(new TexParser(math, parser.stack.env, parser.texParser.configuration).mml());
      },
      webhbox: (parser, name) => sizedText(parser, name, false),
      webmbox: (parser, name) => sizedText(parser, name, true),
      raisebox(parser, name) {
        raisebox(parser, name, pad => {
          const padded = pad([parser.ParseTextArg(name, {})]), size = parser.stack.env.mathsize;
          return size ? parser.create('node', 'mstyle', [padded], {mathsize: size}) : padded;
        });
      },
      reflectbox: graphicxText, scalebox: graphicxText, rotatebox: graphicxText,
    });
    // (a box of a share of the line is that share of the page's text
    // width wherever it is (of the column for all but \textwidth in a
    // document set in two columns, top), and a box of a length in TeX's units other
    // than em and ex is that length: its width in body ems is divided by
    // the size of the mpadded, the scale of its script level and of the
    // formula's text, as in a footnote or a heading. A share of \linewidth leaves out the
    // indent of the lists and quotes around the formula, as LaTeX's
    // \linewidth leaves out \leftmargin. In a box that sets the length, as
    // \linewidth in a minipage, it is a share of the box's width, less the
    // indents inside the box (placeOf). Internal: the mpadded wrapper's
    // dimen, which getDimens calls for its width)
    const {ChtmlMpadded} = MathJax._.output.chtml.Wrappers.mpadded;
    const dimen = ChtmlMpadded.prototype.dimen;
    ChtmlMpadded.prototype.dimen = function (length, bbox, d = '', m = null) {
      const line = d === 'w' && this.node.getProperty('tex8web-line');
      const fixed = d === 'w' && this.node.getProperty('tex8web-fixed');
      if (!line && !fixed) return dimen.call(this, length, bbox, d, m);
      const place = placeOf(this.jax.math, this.jax.adaptor), {box} = place, scale = mathScale(this.jax.math, this.jax.adaptor);
      const own = line && box?.sets.includes(line.length);
      const width = (fixed || line.share * ((own ? box.width : top(line.length))
        - (line.length === 'linewidth' ? (own ? box : place).line : 0))) / (scale * this.bbox.scale);
      return m === null ? width : Math.max(m, width);
    };
    new CharacterMap('tex8web-text-dash', parser => { parser.text += dashes(parser); }, {'-': '-'});
    Configuration.create('tex8web-text', {
      parser: 'text', handler: {macro: ['tex8web-text'], character: ['tex8web-text-dash']},
    });
    // \raisebox in math, beside the one in text, as both share raisebox
    new CommandMap('tex8web-raisebox', {
      reflectbox: graphicxMath, scalebox: graphicxMath, rotatebox: graphicxMath,
      raisebox(parser, name) {
        raisebox(parser, name, pad => {
          // (internalMath gives one mstyle, whose children are in an
          // inferred mrow)
          const [style] = ParseUtil.internalMath(parser, parser.GetArgument(name), 0);
          const row = style.childNodes[0];
          row.setChildren([pad([...row.childNodes])]);
          return style;
        });
      },
    });
    // \webhbox{<width>}{<l, c, or r>}{<text>} and \webmbox, the same with
    // math: macros.lua's box of a set width, for \hbox to, \makebox, and
    // \mathmakebox, and an empty one for \hspace, \hskip, and \kern of a
    // length, which is an mspace when negative, as MathJax sets an
    // mpadded at least 0 wide. The width is in ems and exes of the
    // formula's text font and in ems of the body, which adjust adds as TeX
    // does: at the text's size, also in a script. The text is set at the
    // text's size, as \mbox sets it. In \text, the text parser saves its
    // text first (sizedText).
    const sizedNode = (parser, name, content) => {
      const [em, ex, body] = parser.GetArgument(name).trim().split(/\s+/).map(Number);
      const align = {c: 'center', r: 'right'}[parser.GetArgument(name).trim()];
      const nodes = content(parser.GetArgument(name));
      const pad = !nodes.length && em + ex + body < 0 ? parser.create('node', 'mspace', [], {})
        : parser.create('node', 'mpadded', nodes, align ? {'data-align': align} : {});
      pad.setProperty('tex8web-width', [em, ex, body]);
      const variant = parser.stack.env.mathvariant;
      if (variant && variant !== 'normal') pad.setProperty('tex8web-variant', variant);
      return pad;
    };
    const sized = (parser, name, math) => parser.Push(sizedNode(parser, name, text => !text.trim() ? []
      : math ? [new TexParser(text, parser.stack.env, parser.configuration).mml()]
      : ParseUtil.internalMath(parser, text, 0)));
    new CommandMap('tex8web-sized', {
      webhbox: (parser, name) => sized(parser, name, false),
      webmbox: (parser, name) => sized(parser, name, true),
    });
    // (in the text parser of \text, the box's text is text there.
    // PushMath puts the box in an mstyle of the text's size, from \small
    // or another size command: setWidths keeps its body ems at their
    // size, as it does in math in such text.)
    const sizedText = (parser, name, math) => {
      parser.saveText();
      const pad = sizedNode(parser, name, text => !text.trim() ? []
        : math ? [new TexParser(text, parser.stack.env, parser.texParser.configuration).mml()]
        : [new parser.constructor(text, {...parser.stack.env}, parser.configuration).mml()]);
      pad.setProperty('tex8web-text', true);
      parser.PushMath(pad);
    };
    Configuration.create('tex8web-raisebox', {handler: {macro: ['tex8web-raisebox', 'tex8web-sized']}});
    // (math in \text is marked tex8web-text-math, as amstext sets it in
    // text style at the size of the text around it, so that a script
    // level counts from there: tex8web-dots. Internal: textmacros'
    // PushMath, which adds the math as a TeXAtom)
    const {TextParser} = MathJax._.input.tex.textmacros.TextParser;
    const pushMath = TextParser.prototype.PushMath;
    TextParser.prototype.PushMath = function (mml) {
      pushMath.call(this, mml);
      this.nodes[this.nodes.length - 1].setProperty('tex8web-text-math', true);
    };
  }
  // the dash that a - and the hyphens right after it make, moving past them
  const dashes = parser => {
    let n = 1;
    while (n < 3 && parser.string.charAt(parser.i) === '-') { parser.i++; n++; }
    return ['-', '–', '—'][n - 1];
  };

  // \hidewidth: a cell narrower than its column goes to the side away from
  // it, as in the PDF, where its fill glue is stronger than the column's
  // \hfil. MathJax's \hfill does this at a cell's start or end (internal:
  // an ArrayItem's hfill, read when the cell ends), but is an error outside
  // a table. A style command, such as \scriptstyle or the \displaystyle of
  // a column's template, opens a StyleItem over the cell that closes only
  // when the cell ends, into one mstyle. Under such items, \hidewidth is
  // at the cell's start when they and the cell are empty, and at its end
  // when nothing follows it in them: each item notes, when it closes,
  // whether \hidewidth ends it, for the item below.
  //
  // \hfil, \hfill, and \hfilll: in a cell, as \hidewidth; elsewhere, where
  // MathJax's \hfill is an error, an empty mspace marked with the glue's
  // order (1 for fil), for placeFills.
  const packages = texOptions.packages = texOptions.packages || {};
  (packages['[+]'] = packages['[+]'] || []).push('tex8web-hidewidth', 'tex8web-amsopn', 'tex8web-bm', 'tex8web-raisebox');
  function addHidewidth() {
    const {Configuration} = MathJax._.input.tex.Configuration;
    const {CommandMap} = MathJax._.input.tex.TokenMap;
    const {ArrayItem, StyleItem} = MathJax._.input.tex.base.BaseItems;
    // (false outside a cell)
    const cellFill = parser => {
      const styles = [];
      let item = parser.stack.Top();
      while (item instanceof StyleItem) {
        styles.push(item);
        item = parser.stack.Top(styles.length + 1);
      }
      if (!(item instanceof ArrayItem)) return false;
      if (!styles.length) {
        item.hfill.push(item.Size());
        return true;
      }
      if (!item.Size() && styles.every(style => !style.Size())) item.hfill.push(0);
      styles.forEach((style, i) => style.hidewidthBelow = styles[i + 1] || item);
      styles[0].hidewidthEnd = styles[0].Size();
      return true;
    };
    const fill = (parser, name, order) => {
      if (cellFill(parser)) return;
      const node = parser.create('node', 'mspace');
      node.setProperty('tex8webFill', order);
      parser.Push(node);
    };
    new CommandMap('tex8web-hidewidth', {
      hidewidth(parser) { cellFill(parser); }, hfil: [fill, 1], hfill: [fill, 2], hfilll: [fill, 3],
    });
    const checkItem = StyleItem.prototype.checkItem;
    StyleItem.prototype.checkItem = function (item) {
      const below = this.hidewidthBelow;
      if (item.isClose && below && this.hidewidthEnd === this.Size()) {
        if (below instanceof ArrayItem) below.hfill.push(below.Size() + 1);
        else below.hidewidthEnd = below.Size() + 1;
      }
      return checkItem.call(this, item);
    };
    Configuration.create('tex8web-hidewidth', {handler: {macro: ['tex8web-hidewidth']}});
  }
  // \webbm, which macros.lua's \bm puts before \boldsymbol: bm's \bm sets
  // a letter alone, also where \boldsymbol is amsbsy's, which boxes it, as
  // when bm is loaded before amsmath (markBoldsymbol)
  function addBm() {
    const {Configuration} = MathJax._.input.tex.Configuration;
    const {CommandMap} = MathJax._.input.tex.TokenMap;
    new CommandMap('tex8web-bm', {webbm(parser) { parser.stack.env.webbm = true; }});
    Configuration.create('tex8web-bm', {handler: {macro: ['tex8web-bm']}});
  }

  // tex8web-math.tex lists two of these packages for a document that
  // loads amsmath or that calls \mleftright. The other is always listed.
  //
  // tex8web-amsmath: amsmath's thin space after \cdots, \dotsb, \dotsm,
  // \dotso, and \dotsc, and after \dots where it is \dotso. It is added
  // before a right delimiter of amsmath's list, or the end of an inline
  // formula, and also before a comma, a semicolon, or a period, but
  // only a semicolon or period for \dotsc (amsmath.sty, \extrap@, \extra@,
  // \mdots@@, \dotsc). \dots before a comma is \dotsc, and before a binary
  // operator or a relation is \dotsb, so it is spaced only before the
  // delimiters, as \ldots (internal: a parser's string and position, its
  // stack's global isInner, false only in a whole formula, and the base
  // maps). In the PDF, only a $ ends the formula for this, not \), which
  // the page cannot tell apart. The space is also added before the & of
  // a cell whose template puts $ after it: in the innermost alignment, an
  // environment of smallmatrix's family or one of mathtools' dcases,
  // rcases, drcases, dcases*, rcases*, drcases*, and cases* (amsmath.sty,
  // smallmatrix; mathtools.sty, \newcases), or one that \array sets (an
  // array, a matrix, and cases while it is amsmath's, tex.amscases),
  // unless \array's cells are array.sty's (tex.arraypackage,
  // \insert@column). Those of align and its relatives,
  // and of eqnarray, put } after the cell (internal: the begin item that
  // MathJax's Array and EqnArray push below the array item).
  //
  // tex8web-amsopn: in an operator name, amsopn makes . and : punctuation
  // (amsopn.sty, \newmcodes@), where MathJax sets . as an ordinary
  // character and : as a relation. \webmcodes, which preamble.lua puts in
  // the operators of \DeclareMathOperator, sets them as in \operatorname,
  // with - and * as letters (internal: the env of \operatorname's parser,
  // and MathJax's operatorLetter). \operatorname and \DeclareMathOperator
  // need amsopn in LaTeX. The letter - is in the operator font there, so --
  // and --- are dashes, as in text: a letter of their own, or in the mi of
  // the name that \operatorname makes from letters, digits, -, and * (ams's
  // operatornamePattern).
  //
  // tex8web-mleftright: mleftright's \left and \right make an empty open
  // atom and a close atom of the delimited formula (mleftright.sty,
  // \mleft), where MathJax's \left and \right and matrices make an inner
  // atom (internal: ParseUtil.fenced's mrow). The empty atom goes before
  // the scripts of the close atom, as in TeX, and is left out where
  // nothing can precede it: in an argument of a fraction, a root, or an
  // accent, whose node has a fixed number of children.
  function addAmsPackages() {
    const {Configuration} = MathJax._.input.tex.Configuration;
    const {CommandMap, CharacterMap} = MathJax._.input.tex.TokenMap;
    const {MapHandler} = MathJax._.input.tex.MapHandler;
    const {ParseUtil} = MathJax._.input.tex.ParseUtil;
    const rightDelimiter = /^(?:[)\]]|\\(?:\}|(?:rbrack|rbrace|rangle|rceil|rfloor|rgroup|rmoustache|right|bigr|Bigr|biggr|Biggr)(?![a-zA-Z])))/;
    // (the punctuation each takes the space before)
    const dots = {cdots: ',;.', dotsb: ',;.', dotsm: ',;.', dotso: ',;.', dotsc: ';.', dots: ''};
    const {ArrayItem} = MathJax._.input.tex.base.BaseItems;
    const dollarCells = /^(?:[pbBvV]?smallmatrix\*?|(?:d|r|dr)cases\*?|cases\*)$/;
    const arrayCells = /^(?:array|[pbBvV]?matrix\*?)$/;
    const scriptCells = /^[pbBvV]?smallmatrix\*?$/;
    // (the innermost alignment's name when its cells end with $, else '')
    const dollarCell = parser => {
      for (let n = 1, item; (item = parser.stack.Top(n)); n++) {
        if (!(item instanceof ArrayItem)) continue;
        const begin = parser.stack.Top(n + 1), name = begin?.isKind('begin') ? begin.getName() : '';
        const array = arrayCells.test(name) || (name === 'cases' && tex.amscases);
        return dollarCells.test(name) || (array && !tex.arraypackage) ? name : '';
      }
      return '';
    };
    // (the thin space: in smallmatrix's script style, 3mu of the script's
    // symbol font at the formula's size, a sixth of its quad, as TeX's mu,
    // where MathJax sets \, as wide as in the text; a \kern there is in
    // ems of the script. Internal: the parse options' math item, the
    // formula being parsed)
    const thin = (parser, cell) => {
      if (!scriptCells.test(cell)) return '\\,';
      const {scriptquad, levels} = mathSizes(parser.configuration.mathItem);
      return `\\kern${(scriptquad / 6 / levels[1]).toFixed(4)}em `;
    };
    const methods = {};
    for (const [name, punct] of Object.entries(dots)) {
      methods[name] = parser => {
        MapHandler.getMap(name === 'dots' ? 'macros' : 'mathchar0mo').parse([parser, name]);
        const next = parser.GetNext(), rest = parser.string.slice(parser.i);
        const end = !next && !parser.stack.global.isInner && !parser.stack.env.display;
        const cell = next === '&' ? dollarCell(parser) : '';
        if (rightDelimiter.test(rest) || end || (next && punct.includes(next)) || cell) {
          parser.string = thin(parser, cell) + rest;
          parser.i = 0;
        }
      };
    }
    // amsmath's \iint, \iiint, \iiiint, and \idotsint: single ∫ signs,
    // 6mu closer than an op-op thin space sets them, or 9mu in display
    // style, and dots between two for \idotsint. With \limits, they are one
    // operator, which has no italic correction, set 7mu left, or 9mu in
    // display style, after as large a space (amsmath.sty, \MultiIntegral).
    // MathJax draws \iint, \iiint, and \iiiint as single glyphs, narrower
    // than amsmath's, and \idotsint with \cdots. Those of esint, txfonts,
    // and pxfonts are single glyphs, and keep MathJax's (amsint). The signs
    // are \intop, the last with \nolimits, as in amsmath, so a document's
    // \int, which the page also defines, does not change them.
    const intkern = '\\mkern-6mu\\mathchoice{\\mkern-3mu}{}{}{}';
    const intdots = '\\mathchoice{\\mathinner{\\cdotp\\cdotp\\cdotp}}{{\\cdotp}\\mkern1.5mu{\\cdotp}\\mkern1.5mu{\\cdotp}}'
      + '{{\\cdotp}\\mkern1mu{\\cdotp}\\mkern1mu{\\cdotp}}{{\\cdotp}\\mkern1mu{\\cdotp}\\mkern1mu{\\cdotp}}';
    const integrals = {iint: 2, iiint: 3, iiiint: 4, idotsint: 0};
    for (const [name, n] of Object.entries(integrals)) {
      methods[name] = parser => {
        if (!(tex.amsint ?? '').includes(n)) {
          const map = n === 0 ? 'AMSmath-macros' : n === 4 ? 'AMSmath-mathchar0mo' : 'mathchar0mo';
          return MapHandler.getMap(map).parse([parser, name]);
        }
        const rest = parser.string.slice(parser.i);
        let ints = (n ? Array(n).fill('\\intop').join(intkern) : `\\intop${intdots}\\intop`) + '\\nolimits';
        if (/^\s*\\(?:limits|displaylimits)(?![a-zA-Z])/.test(rest)) {
          ints = `\\mkern-7mu\\mathchoice{\\mkern-2mu}{}{}{}\\mathop{\\mkern7mu\\mathchoice{\\mkern2mu}{}{}{}${ints}}`;
        }
        parser.string = ints + ' ' + rest;
        parser.i = 0;
      };
    }
    // \operatorname's name, marked for the script base's getDelta and the
    // italic correction of its last letter: an mi of one letter is a list
    // in TeX here (amsopn.sty, \qopname's \kern\z@), where MathJax's
    // \mathop{\rm f} makes the same mi of class OP, one character in TeX
    // (internal: the fn item that HandleOperatorName pushes)
    methods.operatorname = parser => {
      const factory = parser.itemFactory, create = factory.create;
      factory.create = function (kind, ...args) {
        if (kind === 'fn' && args[0]) {
          args[0].setProperty('tex8web-opname', true);
          args[0].walkTree(node => {
            if (!node.isKind('mi')) return;
            const text = node.childNodes[0];
            text.setText(text.getText().replace(/---?/g, run => run.length === 3 ? '—' : '–'));
          });
        }
        return create.call(this, kind, ...args);
      };
      try {
        MapHandler.getMap('AMSmath-macros').parse([parser, 'operatorname']);
      } finally {
        factory.create = create;
      }
    };
    new CommandMap('tex8web-amsmath', methods);
    Configuration.create('tex8web-amsmath', {handler: {macro: ['tex8web-amsmath']}});

    new CharacterMap('tex8web-amsopn', (parser, char) => {
      if (!parser.stack.env.operatorLetters) return false;
      if (char.char === '-') {
        const dash = dashes(parser);
        if (dash === '-') return false;
        parser.Push(parser.create('token', 'mi', ParseUtil.getFontDef(parser), dash));
        return;
      }
      parser.Push(parser.create('token', 'mo', {texClass: TEXCLASS.PUNCT}, char.char));
    }, {'.': '.', ':': ':', '-': '-'});
    new CommandMap('tex8web-amsopn-macros', {webmcodes(parser) { parser.stack.env.operatorLetters = true; }});
    Configuration.create('tex8web-amsopn', {handler: {character: ['tex8web-amsopn'], macro: ['tex8web-amsopn-macros']}});

    const scripts = ['msub', 'msup', 'msubsup'];
    function mleftright({data}) {
      const fenced = [];
      data.root.walkTree(node => {
        if (node.isKind('mrow') && node.texClass === TEXCLASS.INNER
            && (node.getProperty('open') != null || node.getProperty('close') != null)) fenced.push(node);
      });
      const factory = data.nodeFactory;
      for (const mrow of fenced) {
        const close = factory.create('node', 'TeXAtom', [], {texClass: TEXCLASS.CLOSE});
        mrow.parent.replaceChild(close, mrow);
        close.childNodes[0].appendChild(mrow);
        let atom = close;
        while (scripts.some(kind => atom.parent.isKind(kind)) && atom.parent.childNodes[0] === atom) atom = atom.parent;
        const parent = atom.parent;
        if (parent.arity !== Infinity) continue;
        const open = factory.create('node', 'TeXAtom', [], {texClass: TEXCLASS.OPEN});
        parent.childNodes.splice(parent.childNodes.indexOf(atom), 0, open);
        open.parent = parent;
      }
    }
    Configuration.create('tex8web-mleftright', {postprocessors: [mleftright]});
  }

  // Latin Modern Math, MathJax's mathjax-modern, is the math font of a
  // document in Computer Modern (tex8web-math.tex), as it matches the
  // text's Latin Modern. Where version 4.1.3 differs from the PDF, it is
  // changed here, on the font's class before MathJax makes the font
  // (internal: the class, its addExtension, defaultChars, dynamicFiles, and
  // defaultStyles, and AddFontIds). The page checks are in test-mathfont.tex.
  function matchModernFont() {
    if (MathJax.config.output.font !== 'mathjax-modern') return;
    const Font = MathJax._.output.fonts['mathjax-modern'].chtml_ts.MathJaxModernFont;
    const {AddFontIds} = MathJax._.output.chtml.DynamicFonts;
    // another MathJax font's files, from beside mathjax-modern's: on a CDN,
    // the path holds MathJax's version
    const path = MathJax.config.loader.paths['mathjax-modern'];
    const fontURL = name => MathJax._.components.package.Package.resolvePath(
      path.replace('mathjax-modern-font', `mathjax-${name}-font`) + '/chtml/woff2', false);

    // Accents: mathjax-modern's skews and combining offsets (dx) are wrong
    // and set an accent off center, as a skew of 0.303em on the italic a,
    // where TeX has 0.022em. New Computer Modern, MathJax's default font,
    // whose data comes with tex-chtml.js, has TeX's. They are taken for
    // each character that is as wide in both fonts: from that data, or,
    // for the letters it lacks, which are in New Computer Modern's dynamic
    // files, from the table below, a number for a skew with no offset.
    // They are set on mathjax-modern's characters as the font is made, and
    // on those of its dynamic files, loaded when one is first used, as each
    // file loads (internal: the class's dynamicSetup, which each dynamic
    // file calls with its characters).
    const dynamicSkews = {
      normal: {
        0x309: [0, .264], 0x30B: [0, .24], 0x30F: [0, .287], 0x311: [0, .264], 0x323: [0, .265], 0x326: [0, .264],
        0x32C: [0, .264], 0x32D: [0, .264], 0x32E: [0, .264], 0x32F: [0, .264], 0x330: [0, .264], 0x331: [0, .264],
        0x332: [0, .264], 0x333: [0, .264], 0x33F: [0, .264], 0x2017: 0, 0x20D3: -.264, 0x20D4: [0, .264],
        0x20D5: [0, .264], 0x20D8: -.264, 0x20E5: -.263, 0x20E6: -.264, 0x20E8: [0, .264], 0x20E9: [0, .264],
        0x20EA: -.264, 0x20EB: -.264, 0x20F0: [0, .26], 0x210C: .02, 0x2111: .138, 0x2113: .102, 0x2115: .022,
        0x211C: .08, 0x2128: .015, 0x212D: .064, 0x213C: 0, 0x213D: 0, 0x213E: .061, 0x213F: .028, 0x2140: .021,
        0x2145: .074, 0x2146: .051, 0x2147: .056, 0x2148: .071, 0xF6BE: .024, 0x1D4F6: .12, 0x1D504: .085,
        0x1D505: .032, 0x1D507: 0, 0x1D508: .027, 0x1D509: .062, 0x1D50A: -.038, 0x1D50D: .084, 0x1D50E: .074,
        0x1D50F: .073, 0x1D510: .138, 0x1D511: .121, 0x1D512: .048, 0x1D513: .102, 0x1D514: .042, 0x1D516: .017,
        0x1D517: .032, 0x1D518: .013, 0x1D519: .061, 0x1D51A: .117, 0x1D51B: .049, 0x1D51C: .057, 0x1D51E: 0,
        0x1D51F: -.096, 0x1D520: .025, 0x1D521: 0, 0x1D522: 0, 0x1D523: .029, 0x1D524: .013, 0x1D525: -.117,
        0x1D526: 0, 0x1D527: -.01, 0x1D528: -.042, 0x1D529: .025, 0x1D52A: .022, 0x1D52B: 0, 0x1D52C: .014,
        0x1D52D: .024, 0x1D52E: 0, 0x1D52F: 0, 0x1D530: 0, 0x1D531: -.015, 0x1D532: 0, 0x1D533: .029, 0x1D534: .026,
        0x1D535: .01, 0x1D536: .015, 0x1D537: -.01, 0x1D53D: .03, 0x1D54C: .053, 0x1D552: 0, 0x1D553: -.169,
        0x1D554: 0, 0x1D555: .17, 0x1D556: 0, 0x1D557: .028, 0x1D558: -.013, 0x1D559: -.147, 0x1D55A: 0, 0x1D55B: .057,
        0x1D55C: -.054, 0x1D55D: 0, 0x1D55E: .061, 0x1D55F: .06, 0x1D560: 0, 0x1D561: .076, 0x1D562: -.012, 0x1D563: 0,
        0x1D564: 0, 0x1D565: -.059, 0x1D566: .051, 0x1D567: .051, 0x1D568: .033, 0x1D569: .015, 0x1D56A: .062,
        0x1D56C: .082, 0x1D56D: 0, 0x1D56E: .218, 0x1D56F: -.033, 0x1D570: .207, 0x1D571: -.078, 0x1D572: .17,
        0x1D573: .071, 0x1D574: .073, 0x1D575: -.059, 0x1D576: .126, 0x1D577: .126, 0x1D578: .038, 0x1D579: .024,
        0x1D57A: -.087, 0x1D57B: .013, 0x1D57C: -.087, 0x1D57D: .011, 0x1D57E: 0, 0x1D57F: .153, 0x1D580: .104,
        0x1D581: 0, 0x1D582: .022, 0x1D583: .064, 0x1D584: 0, 0x1D585: -.169, 0x1D586: .087, 0x1D587: 0, 0x1D588: .081,
        0x1D589: -.105, 0x1D58A: .048, 0x1D58B: .072, 0x1D58C: .111, 0x1D58D: -.097, 0x1D58E: 0, 0x1D58F: 0,
        0x1D590: -.017, 0x1D591: .125, 0x1D592: -.056, 0x1D593: -.071, 0x1D594: .029, 0x1D595: -.124, 0x1D596: .112,
        0x1D597: .013, 0x1D598: 0, 0x1D599: .085, 0x1D59A: .011, 0x1D59B: -.142, 0x1D59C: -.296, 0x1D59D: .026,
        0x1D59E: -.127, 0x1D59F: 0, 0x1D5A0: 0, 0x1D5A1: -.077, 0x1D5A2: .091, 0x1D5A3: -.109, 0x1D5A4: .018,
        0x1D5A5: .025, 0x1D5A6: .073, 0x1D5A7: 0, 0x1D5A8: 0, 0x1D5A9: .109, 0x1D5AA: .02, 0x1D5AB: -.132, 0x1D5AC: 0,
        0x1D5AD: 0, 0x1D5AE: 0, 0x1D5AF: -.06, 0x1D5B0: 0, 0x1D5B1: -.066, 0x1D5B2: .015, 0x1D5B3: 0, 0x1D5B4: 0,
        0x1D5B5: 0, 0x1D5B6: 0, 0x1D5B7: -.015, 0x1D5B8: 0, 0x1D5B9: 0, 0x1D5BA: -.013, 0x1D5BB: -.139, 0x1D5BC: .042,
        0x1D5BD: .139, 0x1D5BE: .016, 0x1D5BF: .096, 0x1D5C0: .074, 0x1D5C1: -.14, 0x1D5C2: 0, 0x1D5C3: 0,
        0x1D5C4: -.124, 0x1D5C5: 0, 0x1D5C6: -.038, 0x1D5C7: -.038, 0x1D5C8: 0, 0x1D5C9: -.03, 0x1D5CA: .041,
        0x1D5CB: .034, 0x1D5CC: .022, 0x1D5CD: -.04, 0x1D5CE: 0, 0x1D5CF: 0, 0x1D5D0: 0, 0x1D5D1: 0, 0x1D5D2: 0,
        0x1D5D3: 0, 0x1D5D4: 0, 0x1D5D5: -.07, 0x1D5D6: .082, 0x1D5D7: -.096, 0x1D5D8: .015, 0x1D5D9: .022, 0x1D5DB: 0,
        0x1D5DC: 0, 0x1D5DD: .097, 0x1D5DE: .016, 0x1D5DF: -.126, 0x1D5E0: 0, 0x1D5E1: 0, 0x1D5E2: 0, 0x1D5E3: -.064,
        0x1D5E4: 0, 0x1D5E5: -.056, 0x1D5E6: 0, 0x1D5E7: 0, 0x1D5E8: 0, 0x1D5E9: 0, 0x1D5EB: -.015, 0x1D5EC: 0,
        0x1D5ED: 0, 0x1D5EE: 0, 0x1D5EF: -.152, 0x1D5F0: .041, 0x1D5F1: .152, 0x1D5F2: .011, 0x1D5F3: .088,
        0x1D5F5: -.153, 0x1D5F6: 0, 0x1D5F7: 0, 0x1D5F8: -.138, 0x1D5F9: 0, 0x1D5FA: -.028, 0x1D5FB: -.028, 0x1D5FC: 0,
        0x1D5FD: -.043, 0x1D5FE: .061, 0x1D5FF: .03, 0x1D600: .015, 0x1D601: -.047, 0x1D602: 0, 0x1D603: 0, 0x1D604: 0,
        0x1D605: 0, 0x1D606: 0, 0x1D607: 0, 0x1D608: .147, 0x1D609: .047, 0x1D60A: .179, 0x1D60B: .02, 0x1D60C: .097,
        0x1D60D: .094, 0x1D60E: .173, 0x1D60F: .107, 0x1D610: .107, 0x1D611: .208, 0x1D612: .095, 0x1D613: .016,
        0x1D614: .112, 0x1D615: .109, 0x1D616: .132, 0x1D617: .048, 0x1D618: .131, 0x1D619: .041, 0x1D61A: .125,
        0x1D61B: .061, 0x1D61C: .105, 0x1D61D: .045, 0x1D61E: .047, 0x1D61F: .061, 0x1D620: .036, 0x1D621: .084,
        0x1D622: .084, 0x1D623: 0, 0x1D624: .095, 0x1D625: .236, 0x1D626: .091, 0x1D627: .133, 0x1D628: .116,
        0x1D629: 0, 0x1D62A: .09, 0x1D62B: .102, 0x1D62C: -.022, 0x1D62D: .098, 0x1D62E: .057, 0x1D62F: .057,
        0x1D630: .079, 0x1D631: .05, 0x1D632: .125, 0x1D633: .068, 0x1D634: .08, 0x1D635: .042, 0x1D636: .083,
        0x1D637: .032, 0x1D638: .032, 0x1D639: .027, 0x1D63A: .032, 0x1D63B: .051, 0x1D63C: .144, 0x1D63D: .061,
        0x1D63E: .174, 0x1D63F: .033, 0x1D640: .097, 0x1D641: .093, 0x1D642: .167, 0x1D643: .105, 0x1D644: .105,
        0x1D645: .2, 0x1D646: .097, 0x1D647: .021, 0x1D648: .105, 0x1D649: .105, 0x1D64A: .13, 0x1D64B: .049,
        0x1D64C: .13, 0x1D64D: .054, 0x1D64E: .121, 0x1D64F: .066, 0x1D650: .105, 0x1D651: .046, 0x1D652: .045,
        0x1D653: .067, 0x1D654: .037, 0x1D655: .089, 0x1D656: .091, 0x1D657: -.025, 0x1D658: .098, 0x1D659: .233,
        0x1D65A: .086, 0x1D65B: .126, 0x1D65D: -.019, 0x1D65E: .078, 0x1D65F: .085, 0x1D660: -.033, 0x1D661: .083,
        0x1D662: .058, 0x1D663: .058, 0x1D664: .078, 0x1D665: .036, 0x1D666: .129, 0x1D667: .063, 0x1D668: .073,
        0x1D669: .038, 0x1D66A: .066, 0x1D66B: .031, 0x1D66C: .032, 0x1D66D: .029, 0x1D66E: .033, 0x1D66F: .051,
        0x1D670: 0, 0x1D671: -.073, 0x1D672: .1, 0x1D673: -.098, 0x1D674: 0, 0x1D675: 0, 0x1D676: .072, 0x1D677: 0,
        0x1D678: 0, 0x1D679: .085, 0x1D67A: 0, 0x1D67B: -.11, 0x1D67C: 0, 0x1D67D: 0, 0x1D67E: 0, 0x1D67F: -.07,
        0x1D680: 0, 0x1D681: -.097, 0x1D682: .046, 0x1D683: 0, 0x1D684: 0, 0x1D685: 0, 0x1D686: 0, 0x1D687: 0,
        0x1D688: 0, 0x1D689: 0, 0x1D68A: -.048, 0x1D68B: -.172, 0x1D68C: .043, 0x1D68D: .088, 0x1D68E: 0,
        0x1D68F: .077, 0x1D690: .07, 0x1D691: -.172, 0x1D692: 0, 0x1D693: .057, 0x1D694: -.169, 0x1D695: -.085,
        0x1D696: -.052, 0x1D697: -.071, 0x1D698: 0, 0x1D699: -.074, 0x1D69A: .044, 0x1D69B: -.018, 0x1D69C: .04,
        0x1D69D: -.074, 0x1D69E: -.043, 0x1D69F: 0, 0x1D6A0: 0, 0x1D6A1: 0, 0x1D6A2: 0, 0x1D6A3: 0, 0x1D756: 0,
        0x1D757: -.04, 0x1D75A: .015, 0x1D75B: 0, 0x1D75C: 0, 0x1D75E: 0, 0x1D75F: .012, 0x1D760: 0, 0x1D761: 0,
        0x1D762: 0, 0x1D763: 0, 0x1D764: 0, 0x1D765: 0, 0x1D766: -.034, 0x1D767: 0, 0x1D768: 0, 0x1D769: 0, 0x1D76B: 0,
        0x1D76C: -.015, 0x1D789: 0, 0x1D78B: .07, 0x1D78E: 0, 0x1D78F: .049, 0x1D790: .146, 0x1D791: .063,
        0x1D794: .09, 0x1D795: .082, 0x1D796: .097, 0x1D798: .097, 0x1D799: .088, 0x1D79A: .138, 0x1D79B: .098,
        0x1D79C: .097, 0x1D79D: .067, 0x1D79E: .111, 0x1D79F: .098, 0x1D7A0: .067, 0x1D7A1: .099, 0x1D7A2: .074,
        0x1D7A3: .056, 0x1D7A5: .103, 0x1D7A8: .098, 0x1D7C3: .1, 0x1D7C5: .19, 0x1D7C8: .084, 0x1D7C9: .109,
        0x1D7D8: 0, 0x1D7D9: 0, 0x1D7DA: 0, 0x1D7DB: 0, 0x1D7DC: .117, 0x1D7DD: 0, 0x1D7DE: 0, 0x1D7DF: .031,
        0x1D7E0: 0, 0x1D7E1: 0, 0x1D7E2: 0, 0x1D7E3: .01, 0x1D7E4: 0, 0x1D7E5: 0, 0x1D7E6: .073, 0x1D7E8: .084,
        0x1D7E9: 0, 0x1D7EA: 0, 0x1D7EB: 0, 0x1D7EC: 0, 0x1D7ED: 0, 0x1D7EE: -.016, 0x1D7EF: 0, 0x1D7F0: .068,
        0x1D7F1: 0, 0x1D7F2: .056, 0x1D7F3: 0, 0x1D7F4: 0, 0x1D7F5: -.016, 0x1D7F6: 0, 0x1D7F7: .015, 0x1D7F8: -.011,
        0x1D7F9: -.015, 0x1D7FA: .06, 0x1D7FB: 0, 0x1D7FC: .054, 0x1D7FD: -.184, 0x1D7FE: 0, 0x1D7FF: 0,
      },
      bold: {
        0xF6BE: .041,
      },
      italic: {
        0x30F: [0, .131],
      },
      'double-struck': {
        0x131: .201, 0x237: .181,
      },
      fraktur: {
        0x131: .272, 0x237: .177,
      },
      'bold-fraktur': {
        0x131: .301, 0x237: .476,
      },
      'sans-serif': {
        0x131: .277, 0x237: .157,
      },
      'bold-sans-serif': {
        0x131: .212, 0x237: .194, 0x300: [0, .203], 0x301: [0, .199], 0x302: [0, .261], 0x307: [0, .252],
        0x309: [0, .263], 0x30B: [0, .229], 0x30C: [0, .251], 0x30F: [0, .291], 0x323: [0, .262], 0x326: [0, .265],
      },
      'sans-serif-italic': {
        0x131: .205, 0x237: .117, 0x302: [0, .129], 0x306: [0, .092], 0x309: [0, .1], 0x30C: [0, .091],
        0x311: [0, .127], 0x326: [0, .278], 0x32E: [0, .255], 0x32F: [0, .29],
      },
      'sans-serif-bold-italic': {
        0x131: .313, 0x237: .195, 0x300: [0, .073], 0x301: [0, .069], 0x302: [0, .144], 0x307: [0, .12],
        0x309: [0, .117], 0x30B: [0, .101], 0x30C: [0, .103], 0x30F: [0, .164], 0x326: [0, .303], 0x32E: [0, .281],
        0x32F: [0, .296], 0x330: [0, .292],
      },
      monospace: {
        0x131: .208, 0x237: .345, 0x30F: [0, .261],
      },
      '-tex-variant': {
        0x2A: 0, 0x207F: .013,
      },
    };
    const skewed = (char, skew) => {
      const [sk, dx] = typeof skew === 'number' ? [skew, 0] : skew;
      return [...char.slice(0, 3), {...char[3], sk, dx}];
    };
    const newcm = MathJax._.output.chtml.DefaultFont.DefaultFont.defaultChars;
    const skews = {};
    for (const [variant, chars] of Object.entries(Font.defaultChars)) {
      for (const [n, char] of Object.entries(chars)) {
        const other = newcm[variant]?.[n];
        const skew = Array.isArray(other) && char[2] === other[2] ? [other[3]?.sk || 0, other[3]?.dx || 0]
          : dynamicSkews[variant]?.[n];
        if (!Array.isArray(char) || skew === undefined) continue;
        const [sk, dx] = typeof skew === 'number' ? [skew, 0] : skew;
        if ((char[3]?.sk || 0) === sk && (char[3]?.dx || 0) === dx) continue;
        (skews[variant] ||= {})[n] = skewed(char, skew);
      }
    }
    // Italic corrections: mathjax-modern's are shorter than cmmi's, which
    // lmmi shares, as 0.062em for the italic f, where TeX has 0.108em.
    // TeX adds a math italic letter's italic correction after it, and
    // starts a subscript before it; MathJax does the same with the font's.
    // cmmi's are set on the letters whose italic correction differs.
    const italicCorrections = {0x1D435: .05, 0x1D436: .072, 0x1D437: .028, 0x1D438: .058, 0x1D439: .139,
      0x1D43B: .081, 0x1D43C: .078, 0x1D43D: .096, 0x1D43E: .072, 0x1D440: .109, 0x1D441: .109, 0x1D442: .028,
      0x1D443: .139, 0x1D445: .008, 0x1D446: .058, 0x1D447: .139, 0x1D448: .109, 0x1D449: .222, 0x1D44A: .139,
      0x1D44B: .078, 0x1D44C: .222, 0x1D44D: .072, 0x1D453: .108, 0x1D454: .036, 0x1D457: .057, 0x1D458: .031,
      0x1D459: .02, 0x1D45E: .036, 0x1D45F: .028, 0x1D463: .036, 0x1D464: .027, 0x1D466: .036, 0x1D467: .044,
      0x1D6E4: .139, 0x1D6E9: .028, 0x1D6EF: .076, 0x1D6F1: .081, 0x1D6F4: .058, 0x1D6F6: .139, 0x1D6F9: .11,
      0x1D6FA: .05, 0x1D6FC: .004, 0x1D6FD: .053, 0x1D6FE: .056, 0x1D6FF: .038, 0x1D701: .074, 0x1D702: .036,
      0x1D703: .028, 0x1D708: .064, 0x1D709: .046, 0x1D70B: .036, 0x1D70D: .08, 0x1D70E: .036, 0x1D70F: .113,
      0x1D710: .036, 0x1D713: .036, 0x1D714: .036, 0x1D715: .056, 0x1D71B: .028,
    };
    // The bold italic letters, of \bm and \boldsymbol, take cmmib10's,
    // which lmmib10 shares, as 0.078em for X, where mathjax-modern has
    // 0.006em, and the italic capital Greek of \bm\varGamma and the like.
    // \bm's upright capital Greek, as \bm\Gamma, is from cmbx10, and keeps
    // its own.
    const boldItalicCorrections = {0x1D469: .048, 0x1D46A: .07, 0x1D46B: .032, 0x1D46C: .055, 0x1D46D: .16,
      0x1D46F: .082, 0x1D470: .078, 0x1D471: .101, 0x1D472: .07, 0x1D474: .114, 0x1D475: .114, 0x1D476: .032,
      0x1D477: .16, 0x1D479: .004, 0x1D47A: .054, 0x1D47B: .16, 0x1D47C: .114, 0x1D47D: .256, 0x1D47E: .16,
      0x1D47F: .078, 0x1D480: .256, 0x1D481: .07, 0x1D487: .11, 0x1D488: .037, 0x1D48B: .062, 0x1D48C: .019,
      0x1D48D: .009, 0x1D492: .037, 0x1D493: .032, 0x1D497: .037, 0x1D498: .028, 0x1D49A: .037, 0x1D49B: .042,
      0x1D71E: .16, 0x1D723: .032, 0x1D729: .075, 0x1D72B: .082, 0x1D72E: .055, 0x1D730: .16, 0x1D733: .117,
      0x1D734: .048, 0x1D737: .034, 0x1D738: .064, 0x1D739: .038, 0x1D73B: .062, 0x1D73C: .037, 0x1D73D: .032,
      0x1D742: .069, 0x1D743: .03, 0x1D745: .037, 0x1D747: .079, 0x1D748: .037, 0x1D749: .135, 0x1D74A: .037,
      0x1D74D: .037, 0x1D74E: .037, 0x1D74F: .064, 0x1D755: .032,
    };
    for (const [n, ic] of Object.entries({...italicCorrections, ...boldItalicCorrections})) {
      const char = skews.normal[n] ?? Font.defaultChars.normal[n];
      skews.normal[n] = [...char.slice(0, 3), {...char[3], ic}];
    }
    Font.addExtension({name: 'tex8web-skews', chars: skews});
    // Scripts: TeX starts a subscript at the base's width and a superscript
    // at its italic correction. MathJax sets both 0.033em further, by the
    // scripts' left padding and the font's extra_ic, and a superscript
    // after a letter 0.05em and 5 percent of the italic correction further,
    // which make up for the short italic corrections of its fonts
    // (internal: the scripts' styles, and the script base's getBaseWidth
    // and getAdjustedIc).
    const {ChtmlMsubsup} = MathJax._.output.chtml.Wrappers.msubsup;
    ChtmlMsubsup.styles['mjx-script']['padding-left'] = '0em';
    Font.defaultParams = {...Font.defaultParams, extra_ic: 0};
    const Scriptbase = MathJax._.output.chtml.Wrappers.scriptbase.ChtmlScriptbase.prototype;
    Scriptbase.getAdjustedIc = function () {
      return this.baseIc;
    };
    // (a box, as amsbsy's \boldsymbol of a letter, holds the letter's
    // italic correction, and TeX starts its scripts after the box;
    // markBoldsymbol)
    const {isCharBase: isCharCore} = Scriptbase;
    Scriptbase.isCharBase = function () {
      return !this.baseChild?.node.getProperty('tex8web-box') && isCharCore.call(this);
    };
    // Limits: TeX centers them half an operator's italic correction right
    // and left of the operator's center, where MathJax shifts them by 0.75
    // of it (internal: the font's skewIcFactor, in the script base's
    // getDelta). TeX shifts them only for an operator of one character. An
    // operator name, as \inf or \operatorname*{argmin}, also of one letter,
    // and an operator of a list, as amsmath's \iint\limits, have their
    // limits centered with no shift (tex.web, make_op; amsopn.sty,
    // \qopname). \mathop{\rm f} is one character in TeX, where MathJax
    // makes an mi of class OP: its lower limit is centered on the letter,
    // and its upper limit TeX's italic correction further right (nameIcs,
    // below), from the center of the mi's box, which holds MathJax's
    // italic correction under an upper limit alone (internal: the script
    // base's getDeltaW and baseRemoveIc). Accents and other bases keep
    // MathJax's.
    const getDelta = Scriptbase.getDelta;
    Scriptbase.getDelta = function (script, noskew) {
      const core = this.baseCore.node;
      if (this.node.attributes.get('accent')) return getDelta.call(this, script, noskew);
      // (a name of one letter, as \operatorname*{f}, is marked by addAmsPackages)
      if (core.isKind('TeXAtom') || core.isToken && [...core.getText()].length > 1
        || core.getProperty('tex8web-opname')) return 0;
      if (core.isKind('mi') && core.texClass === TEXCLASS.OP) {
        // (how far the center of the base's box, as getDeltaW measures it,
        // is right of the letter's)
        const base = this.baseCore, text = core.getText(), box = this.baseChild.getOuterBBox();
        const width = box.w * box.rscale - (this.baseRemoveIc && !core.attributes.get('largeop') ? this.baseIc : 0);
        const off = (width - base.getVariantChar(base.variant, text.codePointAt(0))[2] * this.baseScale) / 2;
        if (noskew) return off;
        const texIc = base.variant === 'normal' ? nameIcs[text] : undefined;
        return (texIc ?? base.getOuterBBox().ic) * this.baseScale - off;
      }
      if (!core.isKind('mo')) return getDelta.call(this, script, noskew);
      return this.baseCore.getOuterBBox().ic / 2 * this.baseScale;
    };
    // Words, as in \text or an operator name: TeX adds no italic
    // correction inside a word. MathJax marks each letter but the last with
    // a noic attribute, but styles it only for letters with an optical
    // correction, which mathjax-modern's have not, so the f of "for" was
    // 0.051em wider than in the PDF (internal: the font's addCharStyles).
    const addCharStyles = Font.prototype.addCharStyles;
    Font.prototype.addCharStyles = function (styles, letter, n, data) {
      addCharStyles.call(this, styles, letter, n, data);
      const {ic, oc, f = letter, ff = f ? `${this.cssFontPrefix}-${f}` : ''} = data[3];
      if (ic && !oc) styles[`mjx-c${this.charSelector(n)}${ff ? '.' + ff : ''}[noic]`] = {'padding-right': this.em(data[2])};
    };
    // Kerns, which MathJax's CHTML output does not apply: cmmi's, from its
    // TFM file, set as a space after a character by adjust(). P before a
    // comma is 0.111em closer in TeX, as is d before f by 0.167em.
    kerns = {'δ': {',': -.056, '.': -.056}, 'ν': {',': -.056, '.': -.056}, 'σ': {',': -.056, '.': -.056},
      'τ': {',': -.056, '.': -.056}, '/': {'A': -.056, 'M': -.056, 'N': -.056, 'Y': .056, 'Z': -.056},
      'C': {'/': -.028, ',': -.056, '.': -.056}, 'F': {'/': -.056, ',': -.111, '.': -.111},
      'H': {'/': -.056, ',': -.056, '.': -.056}, 'J': {'/': -.056, ',': -.111, '.': -.111},
      'K': {'/': -.056, ',': -.056, '.': -.056}, 'M': {'/': -.056, ',': -.056, '.': -.056},
      'N': {'/': -.083, ',': -.056, '.': -.056}, 'P': {'/': -.056, ',': -.111, '.': -.111},
      'S': {'/': -.056, ',': -.056, '.': -.056}, 'T': {'/': -.028, ',': -.056, '.': -.056},
      'U': {',': -.111, '.': -.111, '/': -.056}, 'V': {',': -.167, '.': -.167, '/': -.111},
      'W': {',': -.167, '.': -.167, '/': -.111}, 'X': {'/': -.083, ',': -.056, '.': -.056},
      'Y': {',': -.167, '.': -.167, '/': -.111}, 'Z': {'/': -.056, ',': -.056, '.': -.056},
      'd': {'Y': .056, 'Z': -.056, 'j': -.111, 'f': -.167}, 'f': {',': -.056, '.': -.056},
      'j': {',': -.056, '.': -.056}, 'r': {',': -.056, '.': -.056}};
    // (cmmib10's, which kerns V before a comma by 0.192em)
    boldKerns = {'δ': {',': -.064, '.': -.064}, 'ν': {',': -.064, '.': -.064}, 'σ': {',': -.064, '.': -.064},
      'τ': {',': -.064, '.': -.064}, '/': {'A': -.064, 'M': -.064, 'N': -.064, 'Y': .064, 'Z': -.064},
      'C': {'/': -.032, ',': -.064, '.': -.064}, 'F': {'/': -.064, ',': -.128, '.': -.128},
      'H': {'/': -.064, ',': -.064, '.': -.064}, 'J': {'/': -.064, ',': -.128, '.': -.128},
      'K': {'/': -.064, ',': -.064, '.': -.064}, 'M': {'/': -.064, ',': -.064, '.': -.064},
      'N': {'/': -.096, ',': -.064, '.': -.064}, 'P': {'/': -.064, ',': -.128, '.': -.128},
      'S': {'/': -.064, ',': -.064, '.': -.064}, 'T': {'/': -.032, ',': -.064, '.': -.064},
      'U': {',': -.128, '.': -.128, '/': -.064}, 'V': {',': -.192, '.': -.192, '/': -.128},
      'W': {',': -.192, '.': -.192, '/': -.128}, 'X': {'/': -.096, ',': -.064, '.': -.064},
      'Y': {',': -.192, '.': -.192, '/': -.128}, 'Z': {'/': -.064, ',': -.064, '.': -.064},
      'd': {'Y': .064, 'Z': -.064, 'j': -.128, 'f': -.192}, 'f': {',': -.064, '.': -.064},
      'j': {',': -.064, '.': -.064}, 'r': {',': -.064, '.': -.064}};
    // Words, as an operator name, \mathrm, or \text: TeX kerns their
    // letters, with lmr's kerns or cmr's, from their TFM files, by the font
    // of math's upright letters or of the text. They are set as a margin
    // after a letter and taken from its word's width (internal: the text
    // node's computeBBox and toCHTML). V and a in Var are 0.083em closer in
    // TeX.
    const cmrKerns = {
      A: {t: -.028, C: -.028, O: -.028, G: -.028, U: -.028, Q: -.028, T: -.083, Y: -.083, V: -.111, W: -.111},
      D: {X: -.028, W: -.028, A: -.028, V: -.028, Y: -.028},
      F: {o: -.083, e: -.083, u: -.083, r: -.083, a: -.083, A: -.111, O: -.028, C: -.028, G: -.028, Q: -.028},
      I: {I: .028}, K: {O: -.028, C: -.028, G: -.028, Q: -.028}, L: {T: -.083, Y: -.083, V: -.111, W: -.111},
      O: {X: -.028, W: -.028, A: -.028, V: -.028, Y: -.028}, P: {A: -.083, o: -.028, e: -.028, a: -.028},
      R: {t: -.028, C: -.028, O: -.028, G: -.028, U: -.028, Q: -.028, T: -.083, Y: -.083, V: -.111, W: -.111},
      T: {y: -.028, e: -.083, o: -.083, r: -.083, a: -.083, A: -.083, u: -.083},
      V: {o: -.083, e: -.083, u: -.083, r: -.083, a: -.083, A: -.111, O: -.028, C: -.028, G: -.028, Q: -.028},
      W: {o: -.083, e: -.083, u: -.083, r: -.083, a: -.083, A: -.111, O: -.028, C: -.028, G: -.028, Q: -.028},
      X: {O: -.028, C: -.028, G: -.028, Q: -.028},
      Y: {e: -.083, o: -.083, r: -.083, a: -.083, A: -.083, u: -.083},
      a: {v: -.028, j: .056, y: -.028, w: -.028},
      b: {e: .028, o: .028, x: -.028, d: .028, c: .028, q: .028, v: -.028, j: .056, y: -.028, w: -.028},
      c: {h: -.028, k: -.028}, g: {j: .028}, h: {t: -.028, u: -.028, b: -.028, y: -.028, v: -.028, w: -.028},
      k: {a: -.056, e: -.028, o: -.028, c: -.028},
      m: {t: -.028, u: -.028, b: -.028, y: -.028, v: -.028, w: -.028},
      n: {t: -.028, u: -.028, b: -.028, y: -.028, v: -.028, w: -.028},
      o: {e: .028, o: .028, x: -.028, d: .028, c: .028, q: .028, v: -.028, j: .056, y: -.028, w: -.028},
      p: {e: .028, o: .028, x: -.028, d: .028, c: .028, q: .028, v: -.028, j: .056, y: -.028, w: -.028},
      t: {y: -.028, w: -.028}, u: {w: -.028}, v: {a: -.056, e: -.028, o: -.028, c: -.028},
      w: {e: -.028, a: -.028, o: -.028, c: -.028}, y: {o: -.028, e: -.028, a: -.028},
    };
    const lmrKerns = {
      A: {C: -.028, G: -.028, O: -.028, Q: -.028, T: -.083, U: -.028, V: -.111, W: -.111, Y: -.083, c: -.028, d: -.028, e: -.028, o: -.028, q: -.028, t: -.028, u: -.028, v: -.111, w: -.083, y: -.083},
      D: {A: -.028, V: -.028, W: -.028, X: -.028, Y: -.028},
      F: {A: -.111, C: -.028, G: -.028, O: -.028, Q: -.028, a: -.083, c: -.083, d: -.083, e: -.083, g: -.083, m: -.083, n: -.083, o: -.083, p: -.083, r: -.083, s: -.083, u: -.083, v: -.083, w: -.083, y: -.083, z: -.083},
      I: {I: .028}, K: {C: -.028, G: -.028, Q: -.028, o: -.028, v: -.083, w: -.028},
      L: {T: -.083, V: -.111, W: -.111, Y: -.083}, O: {A: -.028, V: -.028, W: -.028, X: -.028, Y: -.028},
      P: {A: -.083, a: -.028, e: -.028, o: -.028},
      R: {C: -.028, G: -.028, O: -.028, Q: -.028, T: -.083, U: -.028, V: -.111, W: -.111, Y: -.083, t: -.028, u: -.028, v: -.028, w: -.028, y: -.028},
      T: {A: -.083, a: -.083, c: -.083, d: -.083, e: -.083, g: -.083, n: -.083, o: -.083, p: -.083, r: -.083, s: -.083, u: -.083, v: -.083, w: -.083, x: -.083, y: -.028, z: -.083},
      V: {A: -.111, C: -.028, G: -.028, O: -.028, Q: -.028, a: -.083, c: -.083, d: -.083, e: -.083, g: -.083, m: -.083, n: -.083, o: -.083, p: -.083, r: -.083, s: -.083, u: -.083, v: -.083, w: -.083, y: -.083, z: -.083},
      W: {A: -.111, C: -.028, G: -.028, O: -.028, Q: -.028, a: -.083, c: -.083, d: -.083, e: -.083, g: -.083, m: -.083, n: -.083, o: -.083, p: -.083, r: -.083, s: -.083, u: -.083, v: -.083, w: -.083, y: -.083, z: -.083},
      X: {C: -.028, G: -.028, O: -.028, Q: -.028},
      Y: {A: -.083, a: -.083, c: -.083, d: -.083, e: -.083, g: -.083, n: -.083, o: -.083, p: -.083, r: -.083, s: -.083, u: -.083, v: -.083, w: -.083, x: -.083, z: -.083},
      a: {j: .028, v: -.028, w: -.028, y: -.028},
      b: {c: .028, d: .028, e: .028, j: .028, o: .028, q: .028, v: -.028, w: -.028, x: -.028, y: -.028},
      c: {h: -.028, k: -.028}, e: {V: -.083}, g: {j: .028},
      h: {V: -.083, W: -.083, b: -.028, t: -.028, u: -.028, v: -.028, w: -.028, y: -.028},
      k: {V: -.083, W: -.083, c: -.028, e: -.028, o: -.028},
      m: {V: -.083, W: -.083, b: -.028, t: -.028, u: -.028, v: -.028, w: -.028, y: -.028},
      n: {V: -.083, W: -.083, b: -.028, t: -.028, u: -.028, v: -.028, w: -.028, y: -.028},
      o: {c: .028, d: .028, e: .028, j: .028, o: .028, q: .028, v: -.028, w: -.028, x: -.028, y: -.028},
      p: {c: .028, d: .028, e: .028, j: .028, o: .028, q: .028, v: -.028, w: -.028, x: -.028, y: -.028},
      t: {w: -.028, y: -.028}, u: {w: -.028}, v: {a: -.056, c: -.028, e: -.028, o: -.028},
      w: {a: -.028, c: -.028, e: -.028, o: -.028}, y: {a: -.028, e: -.028, o: -.028},
    };
    const wordKerns = {mi: tex.mathrm === 'lmr' ? lmrKerns : cmrKerns,
      mtext: tex.textrm === 'lmr' ? lmrKerns : cmrKerns};
    const {ChtmlTextNode} = MathJax._.output.chtml.Wrappers.TextNode;
    // the kern after each character of a text node but the last, none in a
    // text with a character the font lacks, which shares an mjx-utext with
    // the characters next to it
    const kernsOf = wrapper => {
      const token = wrapper.parent;
      const kerns = wordKerns[token.node.kind];
      if (!/^normal(-s[5-8])?$/.test(token.variant) || !kerns) return [];
      const chars = [...wrapper.node.getText()];
      if (chars.some(c => wrapper.getVariantChar('normal', c.codePointAt(0))[3].unknown)) return [];
      const size = token.variant.match(/-s(\d)$/)?.[1];
      return chars.slice(1).map((c, i) => kernAt(kerns[chars[i]]?.[c] ?? 0, size));
    };
    // Operator names: TeX keeps the italic correction of a name's last
    // letter in the name's width, which places a subscript and centers
    // limits (tex.web, make_op of a list). MathJax gives the name the
    // italic correction of mathjax-modern's letter, as 0.051em for f
    // where lmr's is 0.079em, and leaves it out of the width under limits.
    // The difference is set as a margin after the letter, and the name's
    // width takes TeX's italic correction. Letters of lmr and cmr with one:
    const nameIcs = tex.mathrm === 'lmr'
      ? {R: .024, V: .008, W: .009, X: .004, Y: .016, a: .011, f: .079, g: .013, h: .007, k: .011, l: .005,
        m: .007, n: .007, q: .027, u: .007, v: .008, w: .009, x: .016, y: .008}
      : {V: .014, W: .014, Y: .025, f: .078, g: .014, v: .014, w: .014, y: .014};
    // (the margin after the last letter of an operator name or of an
    // upright word of math, or null for another text node)
    const nameIcOf = wrapper => {
      const token = wrapper.parent, node = token.node, chars = [...wrapper.node.getText()];
      // (\operatorname's letters are an mi of class OP, or several mi
      // with autoOP false when it holds a space. A word of \mathrm, as
      // \mathrm{eff}, is an mi with autoOP false too, and MathJax makes OP
      // another upright mi of several letters, as {\rm eff}. The last
      // letter of such a word keeps its italic correction in TeX too)
      const name = node.isKind('mo')
        || node.isKind('mi') && (node.texClass === TEXCLASS.OP || node.getProperty('autoOP') === false);
      // (a name of one letter, as \operatorname{f}, is marked by
      // addAmsPackages; \mathop{\rm f} is one character in TeX)
      const letter = node.isKind('mi') && node.getProperty('tex8web-opname');
      if (!name || !/^normal(-s[5-8])?$/.test(token.variant) || chars.length < 2 && !letter) return null;
      // (the variants of scripts hold lmr's or cmr's letters at 5 to 8pt,
      // with the italic corrections TeX takes there)
      if (token.variant !== 'normal') return 0;
      const last = chars.at(-1);
      return (nameIcs[last] ?? 0) - (wrapper.getVariantChar(token.variant, last.codePointAt(0))[3].ic ?? 0);
    };
    // (a word of \mathrm with a script inside the group, as \mathrm{Mg_2}:
    // the script's base is the last letter in TeX, a character, which has
    // no italic correction before a subscript, and whose scripts are
    // placed as a character's (tex.web, make_ord and make_scripts). Its
    // italic correction is kept for the scripts, as a letter's)
    const scriptedWord = node => {
      const parent = node.parent;
      return node.isKind('mi') && node.getProperty('autoOP') === false
        && ['msub', 'msup', 'msubsup'].some(kind => parent.isKind(kind)) && parent.childNodes[parent.base] === node;
    };
    const {isCharBase} = Scriptbase;
    Scriptbase.isCharBase = function () {
      return isCharBase.call(this) || scriptedWord(this.baseCore.node) && this.baseCore.bbox.rscale === 1;
    };
    const computeBBox = ChtmlTextNode.prototype.computeBBox;
    ChtmlTextNode.prototype.computeBBox = function (bbox, recompute) {
      computeBBox.call(this, bbox, recompute);
      for (const k of kernsOf(this)) bbox.w += k;
      const ic = nameIcOf(this);
      if (ic === null) return;
      if (scriptedWord(this.parent.node)) {
        bbox.ic += ic;
      } else {
        bbox.w += bbox.ic + ic;
        bbox.ic = 0;
      }
    };
    const toCHTML = ChtmlTextNode.prototype.toCHTML;
    ChtmlTextNode.prototype.toCHTML = function (parents) {
      const before = this.adaptor.childNodes(parents[0]).length;
      toCHTML.call(this, parents);
      const chars = this.adaptor.childNodes(parents[0]).slice(before);
      kernsOf(this).forEach((k, i) => {
        if (k) this.adaptor.setStyle(chars[i], 'margin-right', this.em(k));
      });
      const ic = nameIcOf(this);
      if (ic) this.adaptor.setStyle(chars.at(-1), 'margin-right', this.em(ic));
    };
    const dynamicSetup = Font.dynamicSetup;
    Font.dynamicSetup = function (extension, file, variants, ...rest) {
      for (const [variant, chars] of Object.entries(extension ? {} : variants)) {
        for (const [n, skew] of Object.entries(dynamicSkews[variant] ?? {})) {
          if (chars[n]) chars[n] = skewed(chars[n], skew);
        }
      }
      return dynamicSetup.call(this, extension, file, variants, ...rest);
    };

    // \mathbb: New Computer Modern's double-struck capitals, which are AMS's
    // msbm, where mathjax-modern's are of another design. The tables below
    // are from MathJax's fonts 4.1.3, and test/unit/modern-font.test.mjs
    // makes them again from node_modules.
    const doubleStruck = {
      0x1D538: [.704, 0, .722, {sk: -.014}], 0x1D539: [.685, 0, .666],
      0x2102: [.704, .019, .722, {sk: .036}], 0x1D53B: [.685, 0, .722, {sk: -.02}],
      0x1D53C: [.685, 0, .666], 0x1D53D: [.685, 0, .611, {sk: .03}],
      0x1D53E: [.704, .019, .777], 0x210D: [.685, 0, .777, {sk: .011}],
      0x1D540: [.685, 0, .388], 0x1D541: [.685, .075, .5, {sk: .055}],
      0x1D542: [.685, 0, .777, {sk: .015}], 0x1D543: [.685, 0, .666, {sk: -.148}],
      0x1D544: [.685, 0, .944, {sk: .073}], 0x2115: [.685, .019, .722, {sk: .022}],
      0x1D546: [.704, .019, .777], 0x2119: [.685, 0, .611, {sk: .028}],
      0x211A: [.704, .179, .777], 0x211D: [.685, 0, .722],
      0x1D54A: [.704, .012, .555, {sk: -.013}], 0x1D54B: [.685, 0, .666],
      0x1D54C: [.685, .019, .722, {sk: .053}], 0x1D54D: [.685, .019, .722, {sk: .072}],
      0x1D54E: [.685, .019, 1, {sk: .048}], 0x1D54F: [.685, 0, .722, {sk: .026}],
      0x1D550: [.685, 0, .722, {sk: .038}], 0x2124: [.685, 0, .666, {sk: .057}],
    };
    Font.addExtension({name: 'tex8web-newcm', fonts: ['MJX-NCM-DS'], fontURL: fontURL('newcm'),
      chars: AddFontIds({DS: {'double-struck': doubleStruck}}, 'NCM')});

    // \mathcal: cmsy's calligraphic capitals, where mathjax-modern's are of
    // another design, with the TeX font's data. mathjax-modern's
    // dynamic file of calligraphic letters, loaded when one is first used,
    // would set its letters over these. The italic corrections are
    // cmsy10's and cmbsy10's, which lmsy10 and lmbsy10 share, where the
    // TeX font's are up to 0.06em shorter, as E's, or longer, as T's and
    // A's. TeX adds one after the letter and starts a superscript after
    // it. MathJax places an accent by the skew plus 0.75 of the italic
    // correction, so each skew is the TeX font's less 0.75 of the change,
    // which leaves the accents where they were.
    const calligraphic = {
      0x41: [.728, .05, .798, {sk: .29}], 0x42: [.705, .022, .657, {ic: .03, sk: .073}],
      0x43: [.705, .025, .527, {ic: .058, sk: .096}], 0x44: [.683, 0, .771, {ic: .028, sk: .039}],
      0x45: [.705, .022, .528, {ic: .089, sk: .103}], 0x46: [.683, .032, .719, {ic: .099, sk: .274}],
      0x47: [.704, .119, .595, {ic: .059, sk: .123}], 0x48: [.683, .048, .845, {ic: .01, sk: .156}],
      0x49: [.683, 0, .545, {ic: .074, sk: .176}], 0x4A: [.683, .119, .678, {ic: .185, sk: .201}],
      0x4B: [.705, .022, .762, {ic: .014, sk: .162}], 0x4C: [.705, .022, .69, {sk: .249}],
      0x4D: [.705, .05, 1.201, {sk: .128}], 0x4E: [.789, .05, .82, {ic: .147, sk: .13}],
      0x4F: [.705, .022, .796, {ic: .028, sk: .145}], 0x50: [.683, .057, .696, {ic: .082, sk: .065}],
      0x51: [.705, .131, .817, {sk: .124}], 0x52: [.682, .022, .848, {sk: .123}],
      0x53: [.705, .022, .606, {ic: .075, sk: .11}], 0x54: [.717, .068, .545, {ic: .254, sk: .137}],
      0x55: [.683, .028, .626, {ic: .099, sk: .031}], 0x56: [.683, .052, .613, {ic: .082, sk: .014}],
      0x57: [.683, .055, .988, {ic: .082, sk: .008}], 0x58: [.683, 0, .713, {ic: .146, sk: .082}],
      0x59: [.683, .143, .668, {ic: .082, sk: .056}], 0x5A: [.683, 0, .725, {ic: .079, sk: .005}],
    };
    const boldCalligraphic = {
      0x41: [.751, .049, .921, {sk: .334}], 0x42: [.705, .017, .748, {ic: .023, sk: .084}],
      0x43: [.703, .02, .613, {ic: .047, sk: .115}], 0x44: [.686, 0, .892, {ic: .032, sk: .021}],
      0x45: [.703, .016, .607, {ic: .083, sk: .104}], 0x46: [.686, .03, .814, {ic: .102, sk: .162}],
      0x47: [.703, .113, .682, {ic: .056, sk: .135}], 0x48: [.686, .048, .987, {sk: .178}],
      0x49: [.686, 0, .642, {ic: .081, sk: .216}], 0x4A: [.686, .114, .779, {ic: .188, sk: .238}],
      0x4B: [.703, .017, .871, {sk: .196}], 0x4C: [.703, .017, .788, {sk: .259}],
      0x4D: [.703, .049, 1.378, {sk: .115}], 0x4E: [.84, .049, .937, {ic: .152, sk: .151}],
      0x4F: [.703, .017, .906, {ic: .032, sk: .159}], 0x50: [.686, .067, .81, {ic: .085, sk: .089}],
      0x51: [.703, .146, .939, {sk: .138}], 0x52: [.686, .017, .99, {sk: .133}],
      0x53: [.703, .016, .696, {ic: .071, sk: .106}], 0x54: [.72, .069, .644, {ic: .267, sk: .171}],
      0x55: [.686, .024, .715, {ic: .102, sk: .036}], 0x56: [.686, .077, .737, {ic: .085, sk: -.001}],
      0x57: [.686, .077, 1.169, {ic: .085, sk: .021}], 0x58: [.686, -.001, .817, {ic: .147, sk: .082}],
      0x59: [.686, .164, .759, {ic: .085, sk: .044}], 0x5A: [.686, 0, .818, {ic: .081, sk: .099}],
    };
    // The sizes of \widehat, \widetilde, the delimiters, and the large
    // operators: mathjax-modern's are another design, wider or taller than
    // cmex's, as its \Bigg[ and its display integral. cmex's glyphs are
    // used, with the TeX font's data, from its size variants of the same
    // names as mathjax-modern's. \widehat and \widetilde have seven
    // sizes, where cmex has three, which make a wide accent wider than in
    // the PDF, as 0.919em over ab, where TeX has 0.556em. cmex's three are
    // used, the widest also over anything wider, as in TeX, and the unsized
    // accent is mathjax-modern's ˆ or ˜, as wide as the TeX font's
    // (internal: a delimiter's c and sizes, its glyphs in the size
    // variants). The integrals' italic corrections are cmex10's, 0.194em
    // and 0.444em, where the TeX font's are 0.056em smaller and set a
    // superscript closer to the sign than in the PDF.
    const cmexSO = {
      0x28: [.85, .349, .458], 0x29: [.85, .349, .458],
      0x2F: [.85, .349, .578], 0x5B: [.85, .349, .417],
      0x5C: [.85, .349, .578], 0x5D: [.85, .349, .417],
      0x7B: [.85, .349, .583], 0x7D: [.85, .349, .583],
      0x2C6: [.744, -.551, .556, {ic: .008}], 0x2DC: [.722, -.597, .556],
      0x220F: [.75, .25, .944], 0x2210: [.75, .25, .944],
      0x2211: [.75, .25, 1.056], 0x222B: [.805, .306, .472, {ic: .194}],
      0x222C: [.805, .306, .819, {ic: .194}], 0x222D: [.805, .306, 1.166, {ic: .194}],
      0x222E: [.805, .306, .472, {ic: .194}], 0x22C0: [.75, .249, .833],
      0x22C1: [.75, .267, .833], 0x22C2: [.75, .249, .833],
      0x22C3: [.75, .249, .833], 0x2308: [.85, .349, .472],
      0x2309: [.85, .349, .472], 0x230A: [.85, .349, .472],
      0x230B: [.85, .349, .472], 0x27E8: [.85, .35, .472],
      0x27E9: [.85, .35, .472], 0x2A00: [.75, .25, 1.111],
      0x2A01: [.75, .25, 1.111], 0x2A02: [.75, .25, 1.111],
      0x2A04: [.75, .249, .833], 0x2A06: [.75, .249, .833],
      0x2A0C: [.805, .306, 1.513, {ic: .194}],
    };
    const cmexLO = {
      0x28: [1.15, .649, .597], 0x29: [1.15, .649, .597],
      0x2F: [1.15, .649, .811], 0x5B: [1.15, .649, .472],
      0x5C: [1.15, .649, .811], 0x5D: [1.15, .649, .472],
      0x7B: [1.15, .649, .667], 0x7D: [1.15, .649, .667],
      0x2C6: [.772, -.565, 1, {ic: .004}], 0x2DC: [.75, -.611, 1],
      0x220F: [.95, .45, 1.278], 0x2210: [.95, .45, 1.278],
      0x2211: [.95, .45, 1.444], 0x222B: [1.36, .862, .556, {ic: .444}],
      0x222C: [1.36, .862, 1.084, {ic: .444}], 0x222D: [1.36, .862, 1.592, {ic: .444}],
      0x222E: [1.36, .862, .556, {ic: .444}], 0x22C0: [.95, .45, 1.111],
      0x22C1: [.95, .45, 1.111], 0x22C2: [.949, .45, 1.111],
      0x22C3: [.95, .449, 1.111], 0x2308: [1.15, .649, .528],
      0x2309: [1.15, .649, .528], 0x230A: [1.15, .649, .528],
      0x230B: [1.15, .649, .528], 0x27E8: [1.15, .649, .611],
      0x27E9: [1.15, .649, .611], 0x2A00: [.949, .449, 1.511],
      0x2A01: [.949, .449, 1.511], 0x2A02: [.949, .449, 1.511],
      0x2A04: [.95, .449, 1.111], 0x2A06: [.95, .45, 1.111],
      0x2A0C: [1.36, .862, 2.168, {c: '\u222C\u222C', ic: .444}],
    };
    // cmex boxes its display operators other than the integrals 0.1em
    // above and below their ink, where the TeX font's boxes are the ink's
    // (the TFM's height 0.1 and depth 1.5, centered on the axis). TeX
    // places the limits from the box.
    for (const c of [0x220F, 0x2210, 0x2211, 0x22C0, 0x22C1, 0x22C2, 0x22C3, 0x2A00, 0x2A01, 0x2A02, 0x2A04, 0x2A06]) {
      cmexLO[c] = [1.05, .55, cmexLO[c][2]];
    }
    const cmexS3 = {
      0x28: [1.45, .949, .736], 0x29: [1.45, .949, .736],
      0x2F: [1.45, .949, 1.044], 0x5B: [1.45, .949, .528],
      0x5C: [1.45, .949, 1.044], 0x5D: [1.45, .949, .528],
      0x7B: [1.45, .949, .75], 0x7D: [1.45, .949, .75],
      0x2C6: [.772, -.564, 1.444, {ic: .003}], 0x2DC: [.749, -.61, 1.444],
      0x2308: [1.45, .949, .583], 0x2309: [1.45, .949, .583],
      0x230A: [1.45, .949, .583], 0x230B: [1.45, .949, .583],
      0x27E8: [1.45, .95, .75], 0x27E9: [1.45, .949, .75],
    };
    const cmexS4 = {
      0x28: [1.75, 1.249, .792], 0x29: [1.75, 1.249, .792],
      0x2F: [1.75, 1.249, 1.278], 0x5B: [1.75, 1.249, .583],
      0x5C: [1.75, 1.249, 1.278], 0x5D: [1.75, 1.249, .583],
      0x7B: [1.75, 1.249, .806], 0x7D: [1.75, 1.249, .806],
      0x2308: [1.75, 1.249, .639], 0x2309: [1.75, 1.249, .639],
      0x230A: [1.75, 1.249, .639], 0x230B: [1.75, 1.249, .639],
      0x27E8: [1.75, 1.248, .806], 0x27E9: [1.75, 1.248, .806],
    };
    const sizes = [.5, .556, 1, 1.444];
    const wide = (c, codes) => Object.fromEntries(codes.map(n => [n, {...Font.defaultDelimiters[n], c, sizes}]));
    // (the pieces of the bars and braces below, cmex's)
    const barPieces = {0x2223: [.627, .015, .333], 0x2225: [.627, .015, .556]};
    const bracePieces = {
      0xE150: [.12, .213, .45, {ic: .01}], 0xE151: [.12, .213, .45, {ic: .024}],
      0xE152: [.333, 0, .45, {ic: .01}], 0xE153: [.333, 0, .45, {ic: .024}],
      0xE154: [.12, 0, .4, {ic: .01}], 0xE155: [.333, 0, .9, {c: '\uE153\uE152'}],
      0xE156: [.12, .213, .9, {c: '\uE151\uE150'}],
    };
    // (the top, extension, and bottom of a built radical: cmex's boxes,
    // 0.6, 0.6, and 1.8em tall, where the glyphs are drawn. MathJax starts
    // the copies of an extension 0.1em above the top's bottom. It places
    // each copy its height and depth less 0.07em below the last. So the
    // extension's box is given 0.1em higher and 0.03em less deep, and the
    // copies fall on TeX's joins, 0.6em apart. Internal: the line height
    // and the spacer's margin of addDelimiterVPart)
    const radicalPieces = {0xE001: [.605, -.005, 1.056, {ic: .02}], 0xE000: [.705, -.035, 1.056],
      0x23B7: [.915, .885, 1.056]};
    delete Font.dynamicFiles.calligraphic;
    // The glyphs of these tables are drawn from Latin Modern's Type 1 fonts
    // (lmsy10, lmbsy10, and lmex10), moved to the TeX font's code points
    // and positions, in fonts/mjx-lm-*.woff2 (CONTRIBUTING.md, "Math
    // fonts"), as the TeX font's own glyphs are heavier than the PDF's.
    Font.addExtension({name: 'tex8web-lm', fontURL: MathJax.config.loader.paths['tex8web-fonts'],
      fonts: ['MJX-LM-C', 'MJX-LM-CB', 'MJX-LM-SO', 'MJX-LM-LO', 'MJX-LM-S3', 'MJX-LM-S4'],
      chars: AddFontIds({C: {'-tex-calligraphic': calligraphic}, CB: {'-tex-bold-calligraphic': boldCalligraphic},
        SO: {'-smallop': cmexSO, '-size3': barPieces}, LO: {'-largeop': cmexLO}, S3: {'-size3': cmexS3}, S4: {'-size4': cmexS4, '-size3': {...bracePieces, ...radicalPieces}}}, 'LM'),
      delimiters: {...wide(0x2C6, [0x5E, 0x2C6, 0x302]), ...wide(0x2DC, [0x7E, 0x2DC, 0x303])}});

    // Scripts: TeX sets them in fonts of their sizes, as lmmi8, lmr8, and lmsy8
    // in an 11pt document, which are wider than the 10pt fonts scaled down, as
    // a script a by 0.026em. Their glyphs are drawn from Latin Modern's Type 1
    // fonts of 5 to 8pt, for every text size, when the body's scripts are in
    // these fonts, in fonts/mjx-lm-<family><size>.woff2, with the data of their
    // TFM files below, which fonts/make-math-fonts.py writes. A token of the
    // normal or italic variant in a script takes the variant of its font's
    // design size, as normal-s7 or italic-s7 for lmmi7, which holds these
    // characters and inherits the others from the variant it stands for: bold,
    // calligraphic, and other letters, large operators, and delimiters are
    // scaled, as in MathJax (internal: a wrapper's getVariant, and the
    // variants' chars, which inherit from another variant's). A prime, of the
    // variant -tex-variant, takes -tex-variant-s7 and the like in the same way.
    // The data, in thousandths of an em, is the width, height, depth,
    // italic correction, and skew of each code point, without the zeros
    // at the end, and the size's kern for each kern of the 10pt fonts,
    // which is the same in lmr, cmr, and lmmi.
    const scriptFonts = {
      codes: {
        mi: `2C 2E 2F 3C 3E 131 237 210E 2113 2118 21BC 21BD 21C0 21C1 22C6 2322 2323 25B9 25C3 266D 266E 266F 1D434
          1D435 1D436 1D437 1D438 1D439 1D43A 1D43B 1D43C 1D43D 1D43E 1D43F 1D440 1D441 1D442 1D443 1D444 1D445
          1D446 1D447 1D448 1D449 1D44A 1D44B 1D44C 1D44D 1D44E 1D44F 1D450 1D451 1D452 1D453 1D454 1D456 1D457
          1D458 1D459 1D45A 1D45B 1D45C 1D45D 1D45E 1D45F 1D460 1D461 1D462 1D463 1D464 1D465 1D466 1D467 1D6A4
          1D6A5 1D6E4 1D6E5 1D6E9 1D6EC 1D6EF 1D6F1 1D6F4 1D6F6 1D6F7 1D6F9 1D6FA 1D6FC 1D6FD 1D6FE 1D6FF 1D700
          1D701 1D702 1D703 1D704 1D705 1D706 1D707 1D708 1D709 1D70B 1D70C 1D70D 1D70E 1D70F 1D710 1D711 1D712
          1D713 1D714 1D715 1D716 1D717 1D719 1D71A 1D71B`,
        r: `21 28 29 2B 30 31 32 33 34 35 36 37 38 39 3A 3B 3D 3F 41 42 43 44 45 46 47 48 49 4A 4B 4C 4D 4E 4F 50 51
          52 53 54 55 56 57 58 59 5A 5B 5D 60 61 62 63 64 65 66 67 68 69 6A 6B 6C 6D 6E 6F 70 71 72 73 74 75 76 77
          78 79 7A A8 AF B4 2C6 2C7 2D8 2D9 2DA 2DC 393 394 398 39B 39E 3A0 3A3 3A5 3A6 3A8 3A9`,
        sy: `5C 7B 7C 7D A7 AC B1 B6 D7 F7 2020 2021 2032 2033 2034 2057 2111 211C 2135 2190 2191 2192 2193 2194
          2195 2196 2197 2198 2199 21D0 21D1 21D2 21D3 21D4 21D5 2200 2203 2205 2207 2208 220B 2212 2213 2216 2217
          2218 2219 221D 221E 2223 2227 2228 2229 222A 223C 2240 2243 2248 224D 2261 2264 2265 226A 226B 227A 227B
          2282 2283 2286 2287 228E 2291 2292 2293 2294 2295 2296 2297 2298 2299 22A2 22A3 22A4 22A5 22C4 22C5 2308
          2309 230A 230B 25B3 25BD 25EF 2660 2661 2662 2663 27E8 27E9 2A3F 2AAF 2AB0`,
      },
      5: {
        mi: `458,122,194 458,122 736,750,250 1083,601,101 1083,601,101 534,442,11,0,35 553,442,205,0,104
          828,693,11,0,-35 597,705,14,0,139 889,453,216,0,139 1361,517,-222 1361,278,17 1361,517,-222 1361,278,17
          736,494,-9 1361,388,-121 1361,379,-128 736,568,68 736,568,68 597,750,22 597,735,219 597,718,218
          1036,716,0,0,174 1037,683,0,47,69 996,705,22,68,53 1110,683,0,35,43 1007,679,0,51,66 867,679,0,174,-26
          1064,705,22,0,104 1110,683,0,74,14 627,683,0,77,81 773,683,22,95,137 1139,683,0,68,18 956,683,0,0,35
          1284,683,0,109,22 1076,683,0,109,22 1048,705,22,35,78 875,683,0,174,-26 1082,705,194,0,104
          1030,683,22,2,103 856,705,22,51,66 832,675,0,174,-26 944,683,22,109,-47 828,683,22,278,-208
          1279,683,22,174,-130 1113,683,0,77,47 824,683,0,278,-208 943,683,0,68,53 774,442,11 633,693,11
          649,442,11,0,69 740,693,11,0,208 677,442,11,0,69 684,705,205,118,120 701,442,205,36,8 534,667,11
          588,667,205,59,-44 758,693,11,16,-12 480,693,11,0,104 1228,442,11 881,442,11 703,442,11,0,69
          740,442,194,0,104 659,442,194,36,77 671,442,11,35,43 670,442,11,0,69 564,626,11,0,104 846,442,11,0,35
          722,443,11,36,8 1009,443,11,27,84 792,442,11,0,35 731,442,205,36,43 689,442,11,37,42 534,442,11,0,35
          553,442,205,0,104 833,679,0,174,-26 1153,716,0,0,208 1048,705,22,35,78 967,716,0,0,208 1018,675,0,73,49
          1110,679,0,74,14 1065,683,0,51,66 840,705,0,174,-61 944,683,0,0,104 893,683,0,120,-21 1061,705,0,47,69
          913,442,11,0,35 791,706,194,51,66 747,442,216,69,-52 654,716,11,32,45 675,453,22,0,104 667,701,205,53,64
          744,442,216,36,43 677,705,11,35,78 550,442,11,0,69 828,442,11 840,694,13 850,442,216,0,35 712,442,0,71,-18
          667,701,205,18,125 831,431,11,36,-27 726,442,216,0,104 578,442,108,73,49 815,431,11,36,-27
          682,431,13,116,-52 792,443,11,36,8 918,442,218,0,104 865,442,205,0,69 931,694,205,36,112 886,442,11,36,-27
          749,716,22,69,52 614,431,11,0,69 855,705,11,0,104 842,694,205,0,104 726,442,194,0,104 1145,431,11,35,-26`,
        r: `403,716 542,750,250 542,750,250 1028,667,167 681,666,22 681,666 681,666 681,666,22 681,677 681,666,22
          681,666,22 681,676,22 681,666,22 681,666,22 403,431 403,431,194 1028,397,-103 646,705 981,716 935,683
          958,705,22 1004,683 900,679 865,679 1033,705,22 981,683 494,683 692,683,22 1015,683 831,683 1189,683
          981,683 1028,705,22 900,683 1028,705,194 969,683,22 750,705,22 958,675 981,683,22 981,683,22 1328,683,22
          981,683 981,683 819,683 403,750,250 403,750,250 681,698,-502 681,448,11 750,694,11 611,448,11 750,694,11
          611,448,11 438,705,0,58,-44 681,453,206 750,694 403,661 438,661,205 715,694 403,694 1097,442 750,442
          681,448,11 750,442,194 715,442,194 542,442 549,448,11 542,615,11 750,442,11 715,431,11 958,431,11 715,431
          715,431,205 611,431 681,655,-545 681,622,-578 681,698,-502 681,688,-512 681,688,-512 681,690,-511
          403,661,-539 981,705,-529 681,653,-548 831,679 1097,716 1028,705,22 911,716 889,675 981,679 958,683
          1028,705 958,683 1028,683 958,705`,
        sy: `736,750,250 736,750,250 458,750,250 736,750,250 667,705,205 944,364,-81 1083,771,63 875,694,194
          1083,553,53 1083,584,84 667,705,216 667,705,205 441,559,-38 882,559,-38 1323,559,-38 1764,559,-38
          1014,705,11 1014,716,22 875,694 1361,517,17 736,694,194 1361,517,17 736,694,194 1361,517,17 736,772,272
          1361,725,195 1361,725,195 1361,695,225 1361,695,225 1361,552,52 875,694,194 1361,552,52 875,694,194
          1361,552,52 875,772,272 806,694,22 806,694 736,772,78 1153,683,33 944,601,101 944,601,101 1083,278,-222
          1083,563,271 736,750,250 736,465,-34 736,493,-7 736,493,-7 1083,442,11 1361,442,11 458,750,250 944,606,22
          944,606,22 944,606,22 944,606,22 1083,396,-104 458,583,83 1083,515,15 1083,538,-16 1083,543,43 1083,515,15
          1083,719,220 1083,719,220 1361,633,133 1361,633,133 1083,601,101 1083,601,101 1083,601,101 1083,601,101
          1083,719,220 1083,719,220 944,606,22 1083,719,220 1083,719,220 944,606 944,606 1083,667,167 1083,667,167
          1083,667,167 1083,667,167 1083,667,167 875,694 875,694 1083,694 1083,694 736,548,48 458,311,-189
          667,750,250 667,750,250 667,750,250 667,750,250 1222,716 1222,500,216 1361,716,216 1083,727,130
          1083,716,33 1083,727,163 1083,727,130 597,750,250 597,750,250 1036,683 1083,719,220 1083,719,220`,
        kerns: `-319:-449 -278:-403 -192:-242 -167:-208 -139:-174 -128:-161 -111:-139 -96:-121 -83:-104 -64:-81
          -56:-69 -42:-52 -32:-40 -28:-35 -21:-26 -7:-9 28:35 32:40 56:69 64:81 83:104 96:121 111:139 128:161
          139:174 160:201 167:208 192:242`,
      },
      6: {
        mi: `380,121,194 380,121 639,750,250 963,589,89 963,589,89 446,441,10,0,32 479,441,204,0,97 726,693,10,0,-32
          519,704,12,0,130 787,452,215,0,130 1222,515,-223 1222,277,15 1222,515,-223 1222,277,15 639,492,-10
          1222,386,-124 1222,377,-128 639,545,45 639,545,45 509,750,21 509,732,217 509,717,217 924,714,0,0,162
          927,683,0,48,61 884,704,21,69,45 998,683,0,32,41 900,679,0,53,57 775,679,0,162,-24 953,704,21,0,97
          1000,683,0,75,8 548,683,0,77,72 682,683,21,95,124 1026,683,0,69,13 846,683,0,0,32 1162,683,0,108,16
          967,683,0,108,16 934,704,21,32,73 780,683,0,162,-24 966,704,194,0,97 922,683,21,4,94 757,704,21,53,57
          731,676,0,162,-24 838,683,21,108,-48 730,683,21,259,-194 1151,683,21,162,-122 1001,683,0,77,39
          726,683,0,259,-194 838,683,0,69,45 675,441,10 548,693,10 559,441,10,0,65 642,693,10,0,194 589,441,10,0,65
          601,704,204,115,109 608,441,204,36,5 446,664,10 512,664,204,58,-43 661,693,10,21,-16 402,693,10,0,97
          1094,441,10 770,441,10 613,441,10,0,65 642,441,194,0,97 571,441,194,36,70 580,441,10,32,41 584,441,10,0,65
          477,625,10,0,97 737,441,10,0,32 625,442,10,36,5 893,442,10,27,77 698,441,10,0,32 633,441,204,36,38
          596,441,10,39,35 446,441,10,0,32 479,441,204,0,97 743,679,0,162,-24 1028,714,0,0,194 934,704,21,32,73
          859,714,0,0,194 907,676,0,74,42 1000,679,0,75,8 952,683,0,53,57 736,704,0,162,-57 833,683,0,0,97
          781,683,0,117,-23 946,704,0,48,61 805,441,10,0,32 698,705,194,51,59 652,441,215,65,-49 566,716,10,35,39
          587,452,21,0,97 572,698,204,60,52 644,441,215,36,38 590,704,10,32,73 466,441,10,0,65 726,441,10 736,694,12
          750,441,215,0,32 622,441,0,68,-19 572,698,204,27,109 727,431,10,36,-27 639,441,215,0,97 488,441,107,75,41
          717,431,10,36,-27 582,431,12,116,-54 690,442,10,36,5 812,441,217,0,97 767,441,204,0,65 819,694,204,36,103
          780,441,10,36,-27 659,715,21,65,49 523,431,10,0,65 751,704,10,0,97 742,694,204,0,97 639,441,194,0,97
          1022,431,10,32,-24`,
        r: `352,715 482,750,250 482,750,250 935,639,139 611,665,21 611,665 611,665 611,665,21 611,675 611,665,21
          611,665,21 611,676,21 611,665,21 611,665,21 352,431 352,431,194 935,391,-109 579,704 896,714 851,683
          870,704,21 916,683 818,679 786,679 942,704,21 896,683 443,683 624,683,21 929,683 754,683 1091,683 896,683
          935,704,21 818,683 935,704,194 883,683,21,9,-7 676,704,21 870,676 896,683,21 896,683,21 1220,683,21
          896,683 896,683 741,683 352,750,250 352,750,250 611,698,-504 611,446,10 676,694,10 546,446,10 676,694,10
          546,446,10 384,704,0,66,-49 611,452,205 676,694 352,661 384,661,204 643,694 352,694 1000,441 676,441
          611,446,10 676,441,194 643,441,194,1,-1 482,441 488,446,10 482,615,10 676,441,10 643,431,10 870,431,10
          643,431 643,431,204 546,431 611,655,-547 611,622,-580 611,698,-504 611,689,-513 611,689,-513 611,691,-512
          352,661,-541 896,703,-527 611,653,-549 754,679 1000,714 935,704,21 832,714 806,676 896,679 870,683 935,704
          870,683 935,683 870,704`,
        sy: `639,750,250 639,750,250 380,750,250 639,750,250 574,704,204 833,362,-83 963,736,42 769,694,194
          963,533,33 963,572,72 574,704,215 574,704,204 366,559,-39 731,559,-39 1097,559,-39 1463,559,-39 898,704,10
          898,715,21 769,694 1222,515,15 639,694,194 1222,515,15 639,694,194 1222,515,15 639,771,271 1222,724,195
          1222,724,195 1222,695,224 1222,695,224 1222,546,46 769,694,194 1222,546,46 769,694,194 1222,546,46
          769,771,271 704,694,21 704,694 639,771,77 1028,683,31 833,589,89 833,589,89 963,276,-224 963,542,236
          639,750,250 639,465,-34 639,477,-23 639,477,-23 963,441,10 1222,441,10 380,750,250 833,603,21 833,603,21
          833,603,21 833,603,21 963,390,-110 380,583,83 963,504,5 963,527,-24 963,530,30 963,505,5 963,702,204
          963,702,204 1222,620,120 1222,620,120 963,588,89 963,588,89 963,589,89 963,589,89 963,702,204 963,702,204
          833,603,21 963,702,204 963,702,204 833,603 833,603 963,639,139 963,639,139 963,639,139 963,639,139
          963,639,139 769,694 769,694 963,694 963,694 639,528,28 380,310,-190 574,750,250 574,750,250 574,750,250
          574,750,250 1093,715 1093,500,215 1222,715,215 963,725,130 963,715,31 963,725,161 963,725,130 509,750,250
          509,750,250 924,683 963,702,204 963,702,204`,
        kerns: `-319:-397 -278:-352 -192:-225 -167:-194 -139:-162 -128:-150 -111:-130 -96:-112 -83:-97 -64:-75
          -56:-65 -42:-49 -32:-38 -28:-32 -21:-24 -7:-8 28:32 32:38 56:65 64:75 78:81 83:97 96:113 111:130 128:150
          139:162 160:188 167:194 192:225`,
      },
      7: {
        mi: `339,115,193 339,115 585,750,250 893,577,76 893,577,76 399,441,10,0,31 442,441,204,0,92 669,694,10,0,-31
          478,704,12,0,123 730,451,214,0,123 1139,514,-226 1139,274,14 1139,514,-226 1139,274,14 585,491,-12
          1139,385,-125 1139,375,-130 585,532,31 585,532,31 462,750,20 462,730,216 462,716,216 859,713,0,0,154
          863,683,0,49,56 819,703,20,70,40 934,683,0,31,38 839,679,0,55,51 725,679,0,154,-23 889,703,20,0,92
          936,683,0,76,4 506,683,0,78,65 632,683,20,94,114 960,683,0,70,9 784,683,0,0,31 1089,683,0,107,12
          905,683,0,107,12 869,703,20,31,69 727,683,0,154,-23 900,703,194,0,92 861,683,20,5,88 701,703,20,55,51
          675,676,0,154,-23 778,683,20,107,-50 675,683,20,246,-185 1074,683,20,154,-115 937,683,0,78,34
          672,683,0,246,-185 778,683,0,70,40 620,441,10 502,694,10 511,441,10,0,62 595,694,10,0,185 542,441,10,0,62
          557,704,204,112,100 557,441,204,36,4 404,663,10 473,663,204,58,-43 607,694,10,24,-18 361,694,10,6,88
          1014,441,10 706,441,10 564,441,10,0,62 589,441,194,0,92 524,441,194,36,65 530,441,10,31,38 539,441,10,0,62
          432,625,10,0,92 675,441,10,0,31 571,442,10,36,4 826,442,10,27,72 648,441,10,0,31 579,441,204,36,35
          546,441,10,41,31 399,441,10,0,31 442,441,204,0,92 694,679,0,154,-23 954,713,0,0,185 869,703,20,31,69
          798,713,0,0,185 844,676,0,75,36 936,679,0,76,4 886,683,0,55,51 678,703,0,154,-54 770,683,0,0,92
          717,683,0,114,-24 880,703,0,49,56 743,441,10,0,31 648,704,194,51,54 600,441,214,62,-46 519,714,10,36,34
          540,451,20,0,92 520,699,204,65,44 589,441,214,36,35 544,704,10,31,69 423,441,10,0,62 669,441,10 678,694,12
          695,441,214,0,31 573,441,0,67,-19 520,699,204,34,97 668,431,10,36,-27 593,441,214,0,92 439,441,107,77,35
          662,431,10,36,-27 527,431,12,116,-56 633,442,10,36,4 751,441,216,0,92 714,441,204,0,62 756,694,204,36,96
          720,440,10,36,-27 610,714,20,62,46 476,431,10,0,62 690,704,10,0,92 687,694,204,0,92 593,441,194,0,92
          950,431,10,31,-23`,
        r: `323,714 446,750,249 446,750,249 877,619,118 569,664,20 569,664 569,664 569,664,20 569,674 569,664,20
          569,664,20 569,676,20 569,664,20 569,664,20 323,431 323,431,194 877,385,-116 539,704 843,713 799,683
          815,703,20 860,683 768,679 737,679 884,703,20 843,683 413,683 583,683,20 874,683 706,683 1028,683 843,683
          877,703,20 768,683 877,703,194 829,683,20,15,-12 631,703,20 815,676 843,683,20 843,683,20 1151,683,20
          843,683 843,683,0,3,-2 692,683 323,750,250 323,750,250 569,698,-506 569,446,10,2,-2 631,694,10 508,446,10
          631,694,10 508,446,10 354,704,0,72,-54 569,451,205,3,-2 631,694 323,660 354,660,204 600,694 323,694
          939,441 631,441 569,446,10 631,441,194 600,441,194,9,-6 446,441 453,446,10 446,615,10 631,441,10
          600,431,10 815,431,10 600,431,0,2,-1 600,431,204 508,431 569,654,-550 569,621,-583 569,698,-506
          569,690,-514 569,690,-514 569,691,-513 323,660,-545 843,702,-526 569,652,-552 706,679 939,713 877,703,20
          782,713 754,676 843,679 815,683 877,703 815,683 877,683 815,703`,
        sy: `585,750,250 585,750,250 339,750,250 585,750,250 524,704,204 770,361,-85 893,711,26 708,694,194
          893,518,17 893,561,60 524,704,214 524,704,204 329,559,-41 659,559,-41 988,559,-41 1317,559,-41 831,704,10
          831,714,20 708,694 1139,514,14 585,694,194 1139,514,14 585,694,194 1139,514,14 585,770,270 1139,723,195
          1139,723,195 1139,695,223 1139,695,223 1139,541,40 708,694,194 1139,541,40 708,694,194 1139,541,40
          708,770,270 647,694,20 647,694 585,770,76 954,683,30 770,577,76 770,577,76 893,275,-226 893,527,210
          585,750,250 585,465,-34 585,465,-36 585,465,-36 893,441,10 1139,441,10 339,750,250 770,601,20 770,601,20
          770,601,20 770,601,20 893,384,-116 339,583,82 893,494,-6 893,516,-32 893,519,18 893,495,-6 893,685,187
          893,685,187 1139,607,106 1139,607,106 893,576,76 893,576,76 893,577,76 893,577,76 893,685,187 893,685,187
          770,601,20 893,685,187 893,685,187 770,601 770,601 893,619,118 893,619,118 893,619,118 893,619,118
          893,619,118 708,694 708,694 893,694 893,694 585,514,13 339,308,-193 524,750,249 524,750,249 524,750,249
          524,750,249 1016,714 1016,500,214 1139,714,214 893,724,130 893,714,30 893,724,160 893,724,130 462,750,249
          462,750,249 859,683 893,685,187 893,685,187`,
        kerns: `-319:-368 -278:-323 -192:-213 -167:-185 -139:-154 -128:-142 -111:-123 -96:-107 -83:-92 -64:-71
          -56:-62 -42:-46 -32:-36 -28:-31 -21:-23 -7:-8 28:31 32:36 56:62 64:71 78:80 83:92 96:107 111:123 128:142
          139:154 160:178 167:185 192:213`,
      },
      8: {
        mi: `295,111,193 295,111 531,750,250 826,564,64 826,564,64 350,441,10,0,30 400,441,204,0,89 612,694,10,0,-30
          434,704,12,0,118 673,452,215,0,118 1063,514,-227 1063,273,14 1063,514,-227 1063,273,14 531,489,-13
          1063,384,-127 1063,374,-130 531,519,19 531,519,19 413,750,21 413,730,216 413,716,216 796,714,0,0,148
          801,683,0,49,52 757,704,21,71,36 872,683,0,30,37 779,680,0,56,46 672,680,0,148,-22 828,704,21,0,89
          873,683,0,77,1 461,683,0,78,60 580,683,21,94,107 896,683,0,71,6 723,683,0,0,30 1020,683,0,107,9
          843,683,0,107,9 806,704,21,30,66 674,683,0,148,-22 836,704,194,0,89 800,683,21,6,84 646,704,21,56,47
          619,676,0,148,-22 719,683,21,107,-50 619,683,21,236,-177 1002,683,21,148,-111 874,683,0,78,30
          616,683,0,236,-177 720,683,0,71,36 564,441,10 455,694,10 460,441,10,0,59 547,694,10,0,177 493,441,10,0,59
          510,704,204,110,94 506,441,204,36,3 362,662,10 430,662,204,58,-43 553,694,10,27,-20 317,694,10,12,80
          940,441,10 645,441,10 514,441,10,0,59 535,441,194,0,89 474,441,194,36,62 479,441,10,30,37 491,441,10,0,59
          384,625,10,0,89 615,441,10,0,30 517,442,10,36,3 762,442,10,27,68 598,441,10,0,30 525,441,204,36,32
          494,441,10,42,27 350,441,10,0,30 400,441,204,0,89 643,680,0,148,-22 885,714,0,0,177 806,704,21,30,66
          737,714,0,0,177 783,676,0,75,32 873,680,0,77,1 823,683,0,56,46 620,704,0,148,-52 708,683,0,0,89
          655,683,0,113,-25 817,704,0,49,52 682,441,10,0,30 596,705,194,51,50 547,441,215,59,-44 470,714,10,37,31
          491,452,21,0,89 467,697,204,69,37 533,441,215,36,32 496,704,10,30,66 376,441,10,0,59 612,441,10 620,694,12
          639,441,215,0,30 522,441,0,65,-20 467,697,204,39,89 610,431,10,36,-27 544,441,215,0,89 389,441,107,78,30
          607,431,10,36,-27 472,431,12,115,-57 576,442,10,36,3 692,441,217,0,89 660,441,204,0,59 694,694,204,36,91
          661,441,10,36,-27 560,715,21,59,44 430,431,10,0,59 632,704,10,0,89 632,694,204,0,89 544,441,194,0,89
          882,431,10,30,-22`,
        r: `295,715 413,750,250 413,750,250 826,604,104 531,665,21 531,665 531,665 531,665,21 531,675 531,665,21
          531,665,21 531,676,21 531,665,21 531,665,21 295,431 295,431,194 826,379,-121 502,704 796,714 752,683
          767,704,21 811,683 723,680 693,680 833,704,21 796,683 383,683 545,683,21 825,683 664,683 973,683 796,683
          826,704,21 723,683 826,704,194 782,683,21,24,-18 590,704,21 767,676 796,683,21 796,683,21,5,-4
          1091,683,21,7,-5 796,683 796,683,0,12,-9 649,683 295,750,250,4,-3 295,750,250 531,698,-507
          531,446,10,11,-8 590,694,10 472,446,10 590,694,10 472,446,10 325,704,0,80,-60 531,452,205,12,-9 590,694
          295,658 325,658,204 561,694,0,9,-7 295,694 885,441 590,441 531,446,10 590,441,194 561,441,194,22,-16
          414,441 419,446,10 413,615,10 590,441,10 561,431,10,5,-4 767,431,10,5,-4 561,431,0,11,-8 561,431,204,5,-4
          472,431 531,653,-553 531,622,-584 531,698,-507 531,691,-515 531,691,-515 531,691,-515 295,658,-547
          796,703,-527 531,652,-553 664,680 885,714 826,704,21 737,714 708,676 796,680 767,683 826,704 767,683
          826,683 767,704`,
        sy: `531,750,250 531,750,250 295,750,250 531,750,250 472,704,204 708,359,-86 826,693,15 649,694,194
          826,507,7 826,549,49 472,704,215 472,704,204 288,559,-41 576,559,-41 865,559,-41 1153,559,-41 767,704,10
          767,715,21 649,694 1063,514,14 531,694,194 1063,514,14 531,694,194 1063,514,14 531,771,271 1063,711,248
          1063,711,248 1063,748,211 1063,748,211 1063,536,36 649,694,194 1063,536,36 649,694,194 1063,536,36
          649,771,271 590,694,21 590,694 531,771,77 885,683,31 708,564,64 708,564,64 826,273,-227 826,515,193
          531,750,250 531,465,-34 531,457,-43 531,457,-43 826,441,10 1063,441,10 295,750,250 708,600,21 708,600,21
          708,600,21 708,600,21 826,378,-122 295,583,83 826,483,-16 826,505,-40 826,506,6 826,484,-16 826,669,170
          826,669,170 1063,593,93 1063,593,93 826,563,65 826,563,65 826,564,64 826,564,64 826,669,170 826,669,170
          708,600,21 826,669,170 826,669,170 708,600 708,600 826,604,104 826,604,104 826,604,104 826,604,104
          826,604,104 649,694 649,694 826,694 826,694 531,503,3 295,306,-195 472,750,250 472,750,250 472,750,250
          472,750,250 944,715 944,500,215 1063,715,215 826,725,130 826,715,31 826,725,161 826,725,130 413,750,250
          413,750,250 796,683 826,669,170 826,669,170`,
        kerns: `-319:-339 -278:-295 -192:-204 -167:-177 -139:-148 -128:-136 -111:-118 -96:-102 -83:-89 -64:-68
          -56:-59 -42:-44 -32:-34 -28:-30 -21:-22 -7:-7 28:30 32:34 56:59 64:68 78:79 83:89 96:102 111:118 128:136
          139:148 160:170 167:177 192:204`,
      },
    };
    const scriptChars = (size, family) => {
      const codes = scriptFonts.codes[family].split(/\s+/), data = scriptFonts[size][family].split(/\s+/);
      return Object.fromEntries(codes.map((code, i) => {
        const [w, h = 0, d = 0, ic = 0, sk = 0] = data[i].split(',').map(x => x / 1000);
        return [parseInt(code, 16), [h, d, w, {ic, sk}]];
      }));
    };
    // (the characters taken from a family's for one variant)
    const pick = (chars, codes) => Object.fromEntries(codes.map(n => {
      const char = chars[n];
      delete chars[n];
      return [n, char];
    }));
    const scripts = {fonts: [], variants: [], cssFonts: {}, chars: {}};
    for (const size of tex.scriptfont || tex.scriptscriptfont ? [5, 6, 7, 8] : []) {
      const [normal, italic, variant] = ['normal', 'italic', '-tex-variant'].map(name => `${name}-s${size}`);
      const [mi, r, sy] = ['mi', 'r', 'sy'].map(family => scriptChars(size, family));
      // (ı and ȷ are \imath and \jmath in the italic variant only, and
      // ′, ″, ‴, and ⁗ TeX's primes in -tex-variant only)
      const dotless = pick(mi, [0x131, 0x237]), primes = pick(sy, [0x2032, 0x2033, 0x2034, 0x2057]);
      // (… and ⋯ as three of the font's dots with no space between them,
      // as TeX sets \ldots and \cdots in scripts, in a variant of their
      // own, which only an mo takes: tex8web-dots, below. Text keeps its
      // dots apart, as \textellipsis kerns them)
      const tight = `-tex8web-tight-s${size}`;
      const threeDots = (chars, n, dot, c) => {
        const [h, d, w] = chars[dot];
        return {[n]: [h, d, 3 * w, {c}]};
      };
      const miTight = threeDots(mi, 0x2026, 0x2E, '...'), syTight = threeDots(sy, 0x22EF, 0x22C5, '\u22C5\u22C5\u22C5');
      scriptKerns[size] = Object.fromEntries(scriptFonts[size].kerns.split(/\s+/).map(pair => pair.split(':').map(Number)));
      scripts.fonts.push(...['MI', 'R', 'SY'].map(id => `MJX-LM-${id}${size}`));
      scripts.variants.push([normal, 'normal'], [italic, 'italic'], [variant, '-tex-variant'], [tight, 'normal']);
      scripts.cssFonts[normal] = Font.defaultCssFonts.normal;
      scripts.cssFonts[tight] = Font.defaultCssFonts.normal;
      scripts.cssFonts[italic] = Font.defaultCssFonts.italic;
      scripts.cssFonts[variant] = Font.defaultCssFonts['-tex-variant'];
      // (lmr's characters are left out of italic-s7 and the like, as the
      // italic variant maps the ASCII letters among them to the math
      // italic letters; lmr's other characters in it are drawn as in the
      // italic variant)
      Object.assign(scripts.chars, AddFontIds({[`MI${size}`]: {[normal]: mi, [italic]: {...mi, ...dotless}, [tight]: miTight},
        [`R${size}`]: {[normal]: r}, [`SY${size}`]: {[normal]: sy, [italic]: sy, [variant]: primes, [tight]: syTight}},
      'LM'));
    }
    if (scripts.variants.length) {
      Font.addExtension({name: 'tex8web-scripts', fontURL: MathJax.config.loader.paths['tex8web-fonts'],
        fonts: [...new Set(scripts.fonts)], variants: {'[+]': scripts.variants}, cssFonts: scripts.cssFonts,
        chars: scripts.chars});
      // (an mo's getVariant, which gives a prime -tex-variant without
      // calling the wrapper's)
      const {ChtmlWrapper} = MathJax._.output.chtml.Wrapper, {ChtmlMo} = MathJax._.output.chtml.Wrappers.mo;
      for (const Wrapper of [ChtmlWrapper, ChtmlMo]) {
        const getVariant = Wrapper.prototype.getVariant;
        Wrapper.prototype.getVariant = function () {
          getVariant.call(this);
          const size = sizesOf(this).fonts[scriptLevel(this)];
          if (size && this.font.variant[`${this.variant}-s${size}`]) this.variant = `${this.variant}-s${size}`;
        };
      }
    }

    // Delimiters: cmex has five sizes of ( [ { ⟨ ⌊ ⌈ and /, about 1, 1.2,
    // 1.8, 2.4, and 3em, and one of the bars, arrows, and \lgroup, which
    // TeX builds from pieces when they are taller or wider. mathjax-modern
    // has more sizes, eight of ( or two of an arrow, which make a
    // delimiter shorter or longer than in the PDF, as 1.095em around an
    // inline fraction, where TeX has 1.2em, or 1.349em for \big\uparrow,
    // where TeX has 1.2em. A delimiter with five sizes in cmex has the TeX
    // font's above its first, from the tables above, each as tall as its
    // glyph, as TeX chooses them. Another has its first size only. Each is
    // built from mathjax-modern's pieces past its sizes (internal: a
    // delimiter's sizes, the size variants of its sizes, and schar, the
    // characters of its sizes, whose last is that of the larger sizes).
    const delimiters = {};
    const cmex = [cmexSO, cmexLO, cmexS3, cmexS4];
    const take = codes => {
      for (const n of codes) {
        const delimiter = Font.defaultDelimiters[n], c = delimiter.schar?.at(-1) ?? delimiter.c ?? n;
        delimiters[n] = {...delimiter, sizes: [delimiter.sizes[0], ...cmex.map(chars => chars[c][0] + chars[c][1])],
          variants: [0, 1, 2, 3, 4]};
      }
    };
    const keep = codes => {
      for (const n of codes) {
        const delimiter = Font.defaultDelimiters[n];
        delimiters[n] = {...delimiter, sizes: [delimiter.sizes[0]], variants: [0]};
      }
    };
    take([0x28, 0x29, 0x2F, 0x5B, 0x5C, 0x5D, 0x7B, 0x7D, 0x2215, 0x2308, 0x2309, 0x230A, 0x230B, 0x2329,
      0x232A, 0x27E8, 0x27E9, 0x3008, 0x3009]);
    keep([0x7C, 0xAF, 0x2C9, 0x2016, 0x203E, 0x20D7, 0x2190, 0x2191, 0x2192, 0x2193, 0x2194, 0x2195, 0x219E,
      0x21A0, 0x21A4, 0x21A6, 0x21BC, 0x21BD, 0x21BE, 0x21BF, 0x21C0, 0x21C1, 0x21C2, 0x21C3, 0x21D0, 0x21D1,
      0x21D2, 0x21D3, 0x21D4, 0x21D5, 0x21DA, 0x21DB, 0x2223, 0x2225, 0x2312, 0x2322, 0x2323, 0x23DC, 0x23DD,
      0x2758, 0x27EE, 0x27EF, 0x27F5, 0x27F6, 0x27F7, 0x27F8, 0x27F9, 0x27FA, 0x27FB, 0x27FC]);
    // The bars are built from cmex's pieces, from the fonts above.
    // mathjax-modern's pieces of ‖ are 0.057em from its sides, where
    // cmex's are 0.145em, and its pieces of | 0.113em. The piece is the
    // size variant's glyph (internal: a delimiter's stretch variants, and
    // HDW its width).
    for (const n of [0x7C, 0x2016, 0x2223, 0x2225, 0x2758]) {
      const [h, d] = delimiters[n].HDW;
      delimiters[n].HDW = [h, d, barPieces[delimiters[n].stretch[1]][2]];
    }
    // \overbrace and \underbrace: mathjax-modern's braces are thinner
    // than cmex's. They are built from cmex's pieces, from the fonts
    // above, with the TeX font's data for the delimiter, and with
    // mathjax-modern's stretch variant that holds the pieces.
    delimiters[0x23DE] = {dir: Font.defaultDelimiters[0x23DE].dir, stretch: [0xE150, 0xE154, 0xE151, 0xE155],
      stretchv: [2, 2, 2, 2], HDW: [.333, .213, 1.844], hd: [.12, 0]};
    delimiters[0x23DF] = {dir: Font.defaultDelimiters[0x23DF].dir, stretch: [0xE152, 0xE154, 0xE153, 0xE156],
      stretchv: [2, 2, 2, 2], HDW: [.333, .213, 1.844], hd: [.12, 0]};
    delimiters[0xFE37] = delimiters[0x23DE];
    delimiters[0xFE38] = delimiters[0x23DF];
    // A radical taller than its sizes is built from cmex's pieces, from the
    // fonts above, in mathjax-modern's stretch variant that holds them.
    // mathjax-modern's pieces are 0.64em, where cmex's are 0.6em: they make
    // a radical over a display sum 3.72em, where TeX's is 3.6em (internal:
    // fullExt, the extension's step and the smallest built size).
    delimiters[0x221A] = {...Font.defaultDelimiters[0x221A], stretch: [0xE001, 0xE000, 0x23B7], stretchv: [2, 2, 2],
      fullExt: [.6, 2.4]};
    // mathjax-modern's ‖ is 0.398em wide with its bars 0.176em apart; it
    // is drawn as its ∥, which is cmsy's ‖, 0.5em wide with them 0.235em
    // apart, as in the PDF (internal: a character's c). Text copied from a
    // page without MathML has ∥.
    Font.addExtension({name: 'tex8web-delimiters', delimiters, chars: {normal: {0x2016: [.75, .25, .5, {c: '\u2225'}]}}});

    // \prime: mathjax-modern's ′ of -tex-variant is 0.407em wide, where
    // cmsy10's is 0.275em, and its ″, ‴, and ⁗, which TeX draws as two,
    // three, and four primes, are 0.647, 0.887, and 1.127em. They get
    // TeX's widths. Each glyph keeps its place, and its ink passes the
    // box's right edge, as in TeX. A prime in a script is the script
    // font's, above, or, when there are no script fonts, this one scaled.
    Font.addExtension({name: 'tex8web-prime', chars: {'-tex-variant': {0x2032: [.549, -.096, .275],
      0x2033: [.549, -.096, .55], 0x2034: [.549, -.096, .825], 0x2057: [.549, -.096, 1.1]}}});

    // Dots: mathjax-modern's ellipses are as tight as in text. TeX's \ldots
    // and \cdots are three dots a thin space apart, and \vdots and \ddots
    // three dots 4pt and 3pt apart (latex.ltx). The MathML keeps the one
    // character, for speech, drawn from mathjax-modern's dot as other text
    // (internal: a character's c), which is what a reader copies from a
    // page without MathML: ". . ." or one dot. For … and ⋯, the dots are
    // set apart by six-per-em spaces, as wide as TeX's. In script and
    // scriptscript style, where TeX drops the thin space, an mo's … or ⋯
    // takes the script font's dots with no space (-tex8web-tight-s7 and
    // the like, above), or, when there are no script fonts, these dots
    // with no space, scaled. Text in a script keeps the dots apart, as
    // does math in \text in a script, outside the math's own scripts.
    // For ⋮ and ⋱, which go up, one dot is drawn with two text shadows,
    // kept in forced colors.
    Font.addExtension({name: 'tex8web-dots', variants: {'[+]': [['-tex8web-tight', 'normal']]},
      cssFonts: {'-tex8web-tight': Font.defaultCssFonts.normal}, chars: {normal: {
        0x2026: [.106, 0, 1.168, {c: '.\u2006.\u2006.'}],
        0x22EF: [.303, -.197, 1.168, {c: '\u22C5\u2006\u22C5\u2006\u22C5'}],
        0x22EE: [1.506, 0, .278, {c: '.'}],
        0x22F1: [1.506, 0, 1.167, {c: '.'}],
      }, '-tex8web-tight': {
        0x2026: [.106, 0, .834, {c: '...', ff: 'tex8web-tight'}],
        0x22EF: [.303, -.197, .834, {c: '\u22C5\u22C5\u22C5', ff: 'tex8web-tight'}],
      }}});
    // (internal: an mo's getVariant, after that of the script fonts. The
    // tight dots have a class of their own, ff, as a character's padding
    // is set by its class. In math in \text, which amstext sets in text
    // style, the dots are tight only in a script of that math. inScript
    // compares the mo's script level with that of the math,
    // tex8web-text-math, around it, both uncapped, so that a script of
    // that math in a scriptscript is tight too)
    const inScript = wrapper => {
      let node = wrapper.node;
      while (node && !node.getProperty('tex8web-text-math')) node = node.parent;
      return wrapper.node.attributes.get('scriptlevel') > (node ? node.attributes.get('scriptlevel') : 0);
    };
    {
      const {ChtmlMo} = MathJax._.output.chtml.Wrappers.mo, getVariant = ChtmlMo.prototype.getVariant;
      ChtmlMo.prototype.getVariant = function () {
        getVariant.call(this);
        if (/^[\u2026\u22EF]$/.test(this.node.getText()) && /^normal(-s[5-8])?$/.test(this.variant)
          && inScript(this)) {
          const tight = `-tex8web-tight-s${sizesOf(this).fonts[scriptLevel(this)]}`;
          this.variant = this.font.variant[tight] ? tight : '-tex8web-tight';
        }
      };
    }
    // (selectors other than those of the characters' own rules, which
    // would replace these)
    Object.assign(Font.defaultStyles, {
      'mjx-container mjx-c.mjx-c22EE': {'text-shadow': '0 -.4em, 0 -.8em', 'forced-color-adjust': 'none'},
      // (the top dot, 1mu in and 7pt up, then each 2mu and a dot's width
      // further, and 3pt lower)
      'mjx-container mjx-c.mjx-c22F1': {position: 'relative', left: '.056em', top: '-.7em',
        'text-shadow': '.389em .3em, .778em .6em', 'forced-color-adjust': 'none'},
    });

    // √ in text, as \textsurd in \text: mathjax-modern's √ is the radical
    // of \sqrt, which hangs below the baseline, as cmsy's \surd does. In
    // text it stands on the baseline, as the text's √ does in the PDF: its
    // box, from which MathJax places scripts and sizes rows, is raised by
    // MathJax's text node, and the glyph and its box on the page by the
    // style, as the font's data and style are shared with \sqrt and \surd
    // (internal: a text node's getVariantChar, which gives a character's
    // data).
    const raise = .76;
    const TextNode = MathJax._.output.chtml.Wrappers.TextNode.ChtmlTextNode.prototype;
    const getVariantChar = TextNode.getVariantChar;
    TextNode.getVariantChar = function (variant, n) {
      const char = getVariantChar.call(this, variant, n);
      if (n !== 0x221A || !/^normal(-s[5-8])?$/.test(variant) || !this.parent.node.isKind('mtext')) return char;
      return [char[0] + raise, char[1] - raise, ...char.slice(2)];
    };
    Font.defaultStyles['mjx-mtext mjx-c[class=mjx-c221A]'] = {'vertical-align': `${raise}em`};
  }

  // The font extensions of bbm and bboldx 4.1.3 both name a font MJX-MB-BB,
  // for bbm's bold \mathbbm and bboldx's \mathbb. With both packages, the
  // face of MJX-MB-BB, which would be that of the extension whose script
  // arrived last in the browser, is set to bboldx's. Only bbm's
  // \mathversion{bold} in math reaches MathJax's bold \mathbbm, and LaTeX
  // refuses \mathversion in math. The font's class name is built as the
  // extensions build it, which a MathJax update may change (internal: the
  // class's defaultStyles, from addDynamicFontCss).
  function chooseBboldxFace() {
    const name = MathJax.config.output.font;
    const Font = MathJax._.output.fonts[name].chtml_ts[
      name.replace(/^mathjax-/, 'MathJax-').replace(/-(.)/g, (_, c) => c.toUpperCase()) + 'Font'];
    if (!Font.dynamicExtensions.has('mathjax-bbm') || !Font.dynamicExtensions.has('mathjax-bboldx')) return;
    const url = MathJax._.components.package.Package.resolvePath('[mathjax-bboldx-extension]/chtml/woff2', false);
    // (\x2a is the asterisk: the check of the published script, run.mjs
    // commentProblems, reads a slash and an asterisk as a comment)
    Font.defaultStyles['@font-face /\x2a MB-BB */'].src = `url("${url}/mjx-mb-bb.woff2") format("woff2")`;
  }

  // Limits with fill glue at a start or end (placeFills): each child of
  // an munder, mover, or munderover set at its own side of the widest
  // one's width, where MathJax's align attribute sets every child at one
  // side, the operator too (internal: the script base's getDeltaW, here
  // with the same steps).
  function alignLimits() {
    const Scriptbase = MathJax._.output.chtml.Wrappers.scriptbase.ChtmlScriptbase.prototype;
    const getDeltaW = Scriptbase.getDeltaW;
    Scriptbase.getDeltaW = function (boxes, delta = [0, 0, 0]) {
      const sides = this.node.attributes.get('data-tex8web-fill')?.split(' ');
      if (!sides) return getDeltaW.call(this, boxes, delta);
      const widths = boxes.map(box => box.w * box.rscale);
      if (this.baseRemoveIc && !this.baseCore.node.attributes.get('largeop')) widths[0] -= this.baseIc;
      const w = Math.max(...widths);
      const dw = widths.map((width, i) =>
        (sides[i] === 'right' ? w - width : sides[i] === 'left' ? 0 : (w - width) / 2) + delta[i]);
      let shift = 0;
      for (const d of dw) if (d < shift) shift = -d;
      const result = dw.map(d => d + shift);
      for (const i of [1, 2]) result[i] += boxes[i] ? boxes[i].dx * boxes[0].rscale : 0;
      return result;
    };
  }

  const ready = startup.ready;
  startup.ready = function () {
    addTextInText();
    addHidewidth();
    addBm();
    markCe();
    addAmsPackages();
    sizeBigDelimiters();
    sizeScripts();
    fitRadicals();
    scaleExtensionGlyphs();
    alignLimits();
    fixRowHeights();
    spaceRules();
    addRuleMargins();
    fitFractionBars();
    classifyFractions();
    clearNumbers();
    matchModernFont();
    chooseBboldxFace();
    TEXCLASS = MathJax._.core.MmlTree.MmlNode.TEXCLASS;
    if (ready) ready(); else MathJax.startup.defaultReady();
    const input = MathJax.startup.document.inputJax.find(jax => jax.name === 'TeX');
    markEnvironments(input.parseOptions);
    input.postFilters.add(adjust);
  };
  return config;
}

// The elements MathJax searches for math: the body, and each formula in
// a pre or code, where MathJax searches nothing (skipHtmlTags), so that
// the rest of the code stays as it is: math escaped in a listing
// (tex8web-text.tex)
tex8web.mathElements = (adaptor, document) => {
  const body = adaptor.body(document);
  const inCode = ['pre', 'code'].flatMap(tag => adaptor.tags(body, tag))
    .flatMap(node => adaptor.tags(node, 'span')).filter(span => adaptor.hasClass(span, 'mathjax-inline'));
  return [body, ...new Set(inCode)];
};

if (typeof document !== 'undefined') {
  const data = JSON.parse(document.getElementById('tex8web-config').textContent);
  // MathJax's TeX extensions with separate fonts (bbm and co.) load the
  // fonts from jsDelivr without a version, unlike MathJax's font, so a later
  // release of them would change the page. They are pinned to MathJax's
  // version, which page.lua gives this script. The extensions set the paths
  // only if they are not set.
  const version = document.currentScript.dataset.mathjax;
  const paths = data.mathjax.loader.paths = data.mathjax.loader.paths || {};
  // tex8web's math fonts, which assets.lua copies next to the page
  paths['tex8web-fonts'] = 'fonts';
  for (const name of ['bbm', 'bboldx', 'dsfont', 'mhchem']) {
    paths[`mathjax-${name}-extension`] = `https://cdn.jsdelivr.net/npm/@mathjax/mathjax-${name}-font-extension@${version}`;
  }
  window.MathJax = tex8web(data.mathjax, data.tex);
  // an option of ui/lazy, which prerender.mjs leaves out: the math in the
  // table of contents is typeset at once, because the bar on a phone copies
  // the entry being read. Set only on a page with a table of contents,
  // which page.lua marks: ui/lazy 4.1.3 fails on a selector that matches
  // nothing.
  if ('contents' in document.currentScript.dataset) window.MathJax.options.lazyAlwaysTypeset = '.tex8web-toc';
}
