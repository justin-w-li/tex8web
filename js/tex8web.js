// tex8web: MathJax's TeX input, adjusted to draw math at the sizes TeX does
// (CONTRIBUTING.md, "MathJax sizes"). tex8web(config, tex) returns MathJax's
// configuration with the adjustments hooked in. tex holds lengths from the
// document, in ems of its body font (tex8web-page.tex):
//   exscale: the math extension font's size, at which TeX draws large
//     operators and big delimiters (10pt, also in an 11pt document whose
//     cmex or lmex is fixed)
//   script, scriptscript: the sizes of scripts and of scripts in scripts
//   rulethickness, xheight: the rules of radicals and fractions, and
//     their clearances
//   baselineskip, jot: rows of arrays and alignments
//   arraycolsep: the columns of arrays and matrices
//   pt: 1pt (MathJax reads pt as a tenth of an em)
//   mathrm, textrm: lmr when the document's upright letters in math, or
//     in its text, kern as Latin Modern's, else cmr
// In a page, this file configures MathJax from the page's tex8web-config
// (at the end); prerender.mjs calls tex8web() itself.
//
// Code marked "internal" uses MathJax's internals, so MathJax's version is
// pinned in package.json.
function tex8web(config, tex) {
  const startup = config.startup = config.startup || {};
  const loader = config.loader = config.loader || {};

  // \big and co.: delimiters of TeX's sizes. MathJax asks for 1.2em and up,
  // a little above its glyph for \big, which then comes out a size larger.
  const bigSizes = {big: 1.19, Big: 1.79, bigg: 2.39, Bigg: 2.99};
  function sizeBigDelimiters() {
    // (internal: the macro map, and a macro's arguments)
    const macros = MathJax._.input.tex.MapHandler.MapHandler.getMap('macros');
    const factor = macros.lookup('big')._args[1] / 1.2;  // MathJax's size per em
    for (const [name, size] of Object.entries(bigSizes)) {
      for (const suffix of ['', 'l', 'r', 'm']) {
        const token = macros.lookup(name + suffix);
        if (token) token._args[1] = size * factor;
      }
    }
  }

  // Scripts at the document's sizes, script and scriptscript, where MathJax
  // scales them by powers of scriptsizemultiplier, 1/sqrt(2). Internal: a
  // wrapper's getScale, and the CHTML output's FONTSIZE and [size] styles,
  // which name the scales of scripts. A scale without a name is set as an
  // inline font size, which prerender.mjs does not flatten.
  function sizeScripts() {
    const {ChtmlWrapper, FONTSIZE} = MathJax._.output.chtml.Wrapper;
    const Wrapper = ChtmlWrapper.prototype;
    const getScale = Wrapper.getScale;
    const sizes = [1, tex.script, tex.scriptscript];
    Wrapper.getScale = function () {
      getScale.call(this);
      const level = Math.min(this.node.attributes.get('scriptlevel'), 2);
      if (level === 0) return;
      this.bbox.scale *= sizes[level] / Math.SQRT1_2 ** level;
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
  // only for a rule of 0.06em.
  function fitRadicals() {
    const {ChtmlMsqrt} = MathJax._.output.chtml.Wrappers.msqrt;
    const Msqrt = ChtmlMsqrt.prototype;
    const {getStretchedSurd} = Msqrt;
    const rule = tex.rulethickness;
    let font = null;
    // (called by the constructor, before the other three)
    Msqrt.getStretchedSurd = function () {
      font ??= Object.assign(Object.create(this.font), {params: {...this.font.params,
        rule_thickness: rule, surd_height: rule, x_height: tex.xheight, rule_factor: 1}});
      this.font = font;
      getStretchedSurd.call(this);
    };
    ChtmlMsqrt.styles['mjx-sqrt'] = {...ChtmlMsqrt.styles['mjx-sqrt'], 'padding-top': Msqrt.em(rule)};
    ChtmlMsqrt.styles['mjx-sqrt > mjx-box'] = {...ChtmlMsqrt.styles['mjx-sqrt > mjx-box'], ...ruleStyles(Msqrt.em(rule))};
  }

  // The glyphs TeX takes from the math extension font, drawn and chosen at
  // its size, exscale (CONTRIBUTING.md, "MathJax sizes"). Such an mo is
  // drawn at exscale, its size is chosen again at exscale, and it stays
  // centered on the axis of the text (internal: an mo's rscale, its
  // getScale, getStretchedVariant, and getCenterOffset, a script base's
  // isCharBase, and msqrt's computeBBox and toCHTML, which read the surd's
  // box without its rscale).
  function scaleExtensionGlyphs() {
    const exscale = tex.exscale;
    if (exscale === 1) return;
    const {mo, msqrt, scriptbase} = MathJax._.output.chtml.Wrappers;
    const Mo = mo.ChtmlMo.prototype;
    const {getScale, getStretchedVariant, getCenterOffset} = Mo;
    Mo.exscaled = false;
    // (the scale without exscale is kept, since MathJax compares it with 1)
    const scale = (wrapper, on) => {
      if (wrapper.exscaled === on) return;
      if (on) wrapper.unexscaled = wrapper.bbox.rscale;
      wrapper.bbox.rscale = on ? wrapper.unexscaled * exscale : wrapper.unexscaled;
      wrapper.exscaled = on;
    };
    Mo.getScale = function () {
      getScale.call(this);
      if (this.node.attributes.get('largeop')) scale(this, true);
    };
    const horizontal = [...wideAccents, '⏞', '⏟'];
    // the height and depth asked of an mo at exscale, in its ems: of a
    // symmetric one, with the same distances from the axis
    const asked = (mo, WH) => {
      const axis = mo.font.params.axis_height;
      return WH.length === 2 && mo.node.attributes.get('symmetric')
        ? [(WH[0] - axis) / exscale + axis, (WH[1] + axis) / exscale - axis] : WH.map(size => size / exscale);
    };
    Mo.getStretchedVariant = function (WH, exact) {
      // (a parent divides WH by the mo's scale)
      if (this.exscaled) WH = WH.map(size => size * exscale);
      scale(this, false);
      getStretchedVariant.call(this, WH, exact);
      if (this.size === null || this.size === 0) return;
      if (this.stretch.dir !== 'v' && !horizontal.includes(this.getText())) return;
      scale(this, true);
      getStretchedVariant.call(this, asked(this, WH), exact);
    };
    Mo.getCenterOffset = function (bbox) {
      const offset = getCenterOffset.call(this, bbox);
      return this.exscaled ? offset + this.font.params.axis_height * (1 / exscale - 1) : offset;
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
        const bbox = surd.getBBox(), {h, d, w} = bbox;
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
    const rule = tex.rulethickness;
    // (MathJax's thickness, from the linethickness attribute: 0.06em for
    // the default, medium)
    const thickness = (frac, t) => frac.node.attributes.hasExplicit('linethickness') ? t : rule;
    const {getFractionBBox, getTUV, getUVQ, makeFraction} = Mfrac;
    let font = null;
    Mfrac.getFractionBBox = function (bbox, display, t) {
      getFractionBBox.call(this, bbox, display, t);
      bbox.w -= .2;
    };
    Mfrac.getTUV = function (display, t) {
      return getTUV.call(this, display, thickness(this, t));
    };
    Mfrac.getUVQ = function (display) {
      font ??= Object.assign(Object.create(this.font), {params: {...this.font.params, rule_thickness: rule}});
      this.font = font;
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
  loader['[tex]/color'] = {...loader['[tex]/color'], ready: addColorModels};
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
    mtable.attributes.set('columnspacing', space(mtable.attributes.get('columnspacing')));
    if (env.edges) {
      const padding = mtable.attributes.getExplicit('data-array-padding') ?? '.5em .5em';
      mtable.attributes.set('data-array-padding', space(padding));
    }
  }

  // colors (\color, \colorbox, \fcolorbox: mathcolor, mathbackground, and a
  // border in style) at another lightness in dark mode (css/tex8web.css's
  // --tex8web-dark-*). Black text takes the text's color.
  const lightDark = (color, property) =>
    `light-dark(${color}, oklch(from ${color} var(--tex8web-dark-${property}) c h))`;
  const text = color => /^(black|#000000)$/i.test(color) ? 'var(--tex8web-text)' : lightDark(color, 'color');
  function darken(node) {
    const color = node.attributes.getExplicit('mathcolor');
    if (color) node.attributes.set('mathcolor', text(color));
    // \rule is an mspace with a background, drawn in the text's color
    const background = node.attributes.getExplicit('mathbackground');
    if (background) {
      node.attributes.set('mathbackground',
        node.isKind('mspace') ? text(background) : lightDark(background, 'background'));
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
  // after it that are kerned, and the kerns in em
  let kerns = {};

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

  // the character of a token TeX kerns: a letter in the math italic font, as
  // a single-letter mi without a variant, or a comma, a period, or a slash
  function kernChar(node) {
    if (!node.isKind('mi') && !node.isKind('mo') || node.attributes.getExplicit('mathvariant')) return '';
    const text = node.getText();
    return [...text].length === 1 ? text : '';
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
      const k = kerns[kernChar(children[i])]?.[kernChar(next)];
      if (!k) continue;
      const space = factory.create('node', 'mspace', [], {width: k + 'em', linebreak: 'nobreak'});
      children.splice(i + 1, 0, space);
      space.parent = mrow;
    }
  }

  function adjust({math, data}) {
    if (math.display) unclap(data.root);
    const factory = data.nodeFactory;
    data.root.walkTree(node => {
      darken(node);
      if (node.isKind('mtable')) {
        const env = environment(node);
        if (env) spaceRows(node, env, factory);
        if (env?.colsep) spaceColumns(node, env);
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
          const size = (ems(minsize) + 0.04 / tex.exscale).toFixed(3) + 'em';
          node.attributes.set('minsize', size);
          node.attributes.set('maxsize', size);
        }
      }
    });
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
    return table && {node: table.node, widths: table.getComputedWidths()};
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

  // in the options, as the menu may make the document anew: before compile
  // (20), and after the metrics (110), which the widths need
  const options = config.options = config.options || {};
  options.renderActions = {
    ...options.renderActions,
    tex8webAlignment: [15, markAlignments, markAlignment],
    tex8webColumns: [115, alignColumns, () => {}],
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
    return pageReady ? pageReady() : MathJax.startup.defaultPageReady();
  };

  // \text, \mbox, and \hbox in text, as in \text{\text{E}},
  // \textbf{\text{E}}, \text{a \mbox{b}}, or a macro whose body is one of
  // them used in \text: LaTeX sets the argument in the font around it.
  // MathJax's textmacros reads the argument of \text as text, where these
  // are "only supported in math mode". tex8web-text gives them there as
  // groups (internal: textmacros' Macro method, and the Configuration and
  // CommandMap of a package).
  const texOptions = config.tex = config.tex || {};
  const textmacros = texOptions.textmacros = texOptions.textmacros || {};
  textmacros.packages = {'[+]': ['tex8web-text']};
  function addTextInText() {
    const {Configuration} = MathJax._.input.tex.Configuration;
    const {CommandMap} = MathJax._.input.tex.TokenMap;
    const {TextMacrosMethods} = MathJax._.input.tex.textmacros.TextMacrosMethods;
    const group = [TextMacrosMethods.Macro, '{#1}', 1];
    new CommandMap('tex8web-text', {text: group, mbox: group, hbox: group});
    Configuration.create('tex8web-text', {parser: 'text', handler: {macro: ['tex8web-text']}});
  }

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
  const packages = texOptions.packages = texOptions.packages || {};
  (packages['[+]'] = packages['[+]'] || []).push('tex8web-hidewidth', 'tex8web-amsopn');
  function addHidewidth() {
    const {Configuration} = MathJax._.input.tex.Configuration;
    const {CommandMap} = MathJax._.input.tex.TokenMap;
    const {ArrayItem, StyleItem} = MathJax._.input.tex.base.BaseItems;
    new CommandMap('tex8web-hidewidth', {hidewidth(parser) {
      const styles = [];
      let item = parser.stack.Top();
      while (item instanceof StyleItem) {
        styles.push(item);
        item = parser.stack.Top(styles.length + 1);
      }
      if (!(item instanceof ArrayItem)) return;
      if (!styles.length) {
        item.hfill.push(item.Size());
        return;
      }
      if (!item.Size() && styles.every(style => !style.Size())) item.hfill.push(0);
      styles.forEach((style, i) => style.hidewidthBelow = styles[i + 1] || item);
      styles[0].hidewidthEnd = styles[0].Size();
    }});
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
  // the page cannot tell apart.
  //
  // tex8web-amsopn: in an operator name, amsopn makes . and : punctuation
  // (amsopn.sty, \newmcodes@), where MathJax sets . as an ordinary
  // character and : as a relation. \webmcodes, which preamble.lua puts in
  // the operators of \DeclareMathOperator, sets them as in \operatorname,
  // with - and * as letters (internal: the env of \operatorname's parser,
  // and MathJax's operatorLetter). \operatorname and \DeclareMathOperator
  // need amsopn in LaTeX.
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
    const rightDelimiter = /^(?:[)\]]|\\(?:\}|(?:rbrack|rbrace|rangle|rceil|rfloor|rgroup|rmoustache|right|bigr|Bigr|biggr|Biggr)(?![a-zA-Z])))/;
    // (the punctuation each takes the space before)
    const dots = {cdots: ',;.', dotsb: ',;.', dotsm: ',;.', dotso: ',;.', dotsc: ';.', dots: ''};
    const methods = {};
    for (const [name, punct] of Object.entries(dots)) {
      methods[name] = parser => {
        MapHandler.getMap(name === 'dots' ? 'macros' : 'mathchar0mo').parse([parser, name]);
        const next = parser.GetNext(), rest = parser.string.slice(parser.i);
        const end = !next && !parser.stack.global.isInner && !parser.stack.env.display;
        if (rightDelimiter.test(rest) || end || (next && punct.includes(next))) {
          parser.string = '\\,' + rest;
          parser.i = 0;
        }
      };
    }
    new CommandMap('tex8web-amsmath', methods);
    Configuration.create('tex8web-amsmath', {handler: {macro: ['tex8web-amsmath']}});

    new CharacterMap('tex8web-amsopn', (parser, char) => {
      if (!parser.stack.env.operatorLetters) return false;
      parser.Push(parser.create('token', 'mo', {texClass: TEXCLASS.PUNCT}, char.char));
    }, {'.': '.', ':': ':'});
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
    for (const [n, ic] of Object.entries(italicCorrections)) {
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
    MathJax._.output.chtml.Wrappers.scriptbase.ChtmlScriptbase.prototype.getAdjustedIc = function () {
      return this.baseIc;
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
      if (token.variant !== 'normal' || !kerns) return [];
      const chars = [...wrapper.node.getText()];
      if (chars.some(c => wrapper.getVariantChar('normal', c.codePointAt(0))[3].unknown)) return [];
      return chars.slice(1).map((c, i) => kerns[chars[i]]?.[c] ?? 0);
    };
    const computeBBox = ChtmlTextNode.prototype.computeBBox;
    ChtmlTextNode.prototype.computeBBox = function (bbox, recompute) {
      computeBBox.call(this, bbox, recompute);
      for (const k of kernsOf(this)) bbox.w += k;
    };
    const toCHTML = ChtmlTextNode.prototype.toCHTML;
    ChtmlTextNode.prototype.toCHTML = function (parents) {
      const before = this.adaptor.childNodes(parents[0]).length;
      toCHTML.call(this, parents);
      const chars = this.adaptor.childNodes(parents[0]).slice(before);
      kernsOf(this).forEach((k, i) => {
        if (k) this.adaptor.setStyle(chars[i], 'margin-right', this.em(k));
      });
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
    // would set its letters over these.
    const calligraphic = {
      0x41: [.728, .05, .798, {ic: .021, sk: .274}], 0x42: [.705, .022, .657, {ic: .007, sk: .09}],
      0x43: [.705, .025, .527, {ic: .006, sk: .135}], 0x44: [.683, 0, .771, {sk: .06}],
      0x45: [.705, .022, .528, {ic: .036, sk: .143}], 0x46: [.683, .032, .719, {ic: .11, sk: .266}],
      0x47: [.704, .119, .595, {ic: .004, sk: .164}], 0x48: [.683, .048, .845, {sk: .163}],
      0x49: [.683, 0, .545, {ic: .097, sk: .159}], 0x4A: [.683, .119, .678, {ic: .161, sk: .219}],
      0x4B: [.705, .022, .762, {sk: .173}], 0x4C: [.705, .022, .69, {sk: .249}],
      0x4D: [.705, .05, 1.201, {sk: .128}], 0x4E: [.789, .05, .82, {ic: .159, sk: .121}],
      0x4F: [.705, .022, .796, {sk: .166}], 0x50: [.683, .057, .696, {ic: .037, sk: .099}],
      0x51: [.705, .131, .817, {sk: .124}], 0x52: [.682, .022, .848, {sk: .123}],
      0x53: [.705, .022, .606, {ic: .036, sk: .139}], 0x54: [.717, .068, .545, {ic: .288, sk: .112}],
      0x55: [.683, .028, .626, {ic: .061, sk: .06}], 0x56: [.683, .052, .613, {ic: .045, sk: .042}],
      0x57: [.683, .055, .988, {ic: .046, sk: .035}], 0x58: [.683, 0, .713, {ic: .094, sk: .121}],
      0x59: [.683, .143, .668, {ic: .046, sk: .083}], 0x5A: [.683, 0, .725, {ic: .042, sk: .033}],
    };
    const boldCalligraphic = {
      0x41: [.751, .049, .921, {ic: .068, sk: .283}], 0x42: [.705, .017, .748, {sk: .101}],
      0x43: [.703, .02, .613, {sk: .15}], 0x44: [.686, 0, .892, {sk: .045}],
      0x45: [.703, .016, .607, {ic: .02, sk: .151}], 0x46: [.686, .03, .814, {ic: .116, sk: .151}],
      0x47: [.703, .113, .682, {sk: .177}], 0x48: [.686, .048, .987, {sk: .178}],
      0x49: [.686, 0, .642, {ic: .104, sk: .199}], 0x4A: [.686, .114, .779, {ic: .158, sk: .26}],
      0x4B: [.703, .017, .871, {sk: .196}], 0x4C: [.703, .017, .788, {sk: .259}],
      0x4D: [.703, .049, 1.378, {sk: .115}], 0x4E: [.84, .049, .937, {ic: .168, sk: .139}],
      0x4F: [.703, .017, .906, {sk: .183}], 0x50: [.686, .067, .81, {ic: .036, sk: .126}],
      0x51: [.703, .146, .939, {sk: .138}], 0x52: [.686, .017, .99, {sk: .133}],
      0x53: [.703, .016, .696, {ic: .025, sk: .141}], 0x54: [.72, .069, .644, {ic: .303, sk: .144}],
      0x55: [.686, .024, .715, {ic: .056, sk: .07}], 0x56: [.686, .077, .737, {ic: .037, sk: .035}],
      0x57: [.686, .077, 1.169, {ic: .037, sk: .057}], 0x58: [.686, -.001, .817, {ic: .089, sk: .125}],
      0x59: [.686, .164, .759, {ic: .038, sk: .079}], 0x5A: [.686, 0, .818, {ic: .035, sk: .133}],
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
    // variants).
    const cmexSO = {
      0x28: [.85, .349, .458], 0x29: [.85, .349, .458],
      0x2F: [.85, .349, .578], 0x5B: [.85, .349, .417],
      0x5C: [.85, .349, .578], 0x5D: [.85, .349, .417],
      0x7B: [.85, .349, .583], 0x7D: [.85, .349, .583],
      0x2C6: [.744, -.551, .556, {ic: .008}], 0x2DC: [.722, -.597, .556],
      0x220F: [.75, .25, .944], 0x2210: [.75, .25, .944],
      0x2211: [.75, .25, 1.056], 0x222B: [.805, .306, .472, {ic: .138}],
      0x222C: [.805, .306, .819, {ic: .138}], 0x222D: [.805, .306, 1.166, {ic: .138}],
      0x222E: [.805, .306, .472, {ic: .138}], 0x22C0: [.75, .249, .833],
      0x22C1: [.75, .267, .833], 0x22C2: [.75, .249, .833],
      0x22C3: [.75, .249, .833], 0x2308: [.85, .349, .472],
      0x2309: [.85, .349, .472], 0x230A: [.85, .349, .472],
      0x230B: [.85, .349, .472], 0x27E8: [.85, .35, .472],
      0x27E9: [.85, .35, .472], 0x2A00: [.75, .25, 1.111],
      0x2A01: [.75, .25, 1.111], 0x2A02: [.75, .25, 1.111],
      0x2A04: [.75, .249, .833], 0x2A06: [.75, .249, .833],
      0x2A0C: [.805, .306, 1.513, {ic: .138}],
    };
    const cmexLO = {
      0x28: [1.15, .649, .597], 0x29: [1.15, .649, .597],
      0x2F: [1.15, .649, .811], 0x5B: [1.15, .649, .472],
      0x5C: [1.15, .649, .811], 0x5D: [1.15, .649, .472],
      0x7B: [1.15, .649, .667], 0x7D: [1.15, .649, .667],
      0x2C6: [.772, -.565, 1, {ic: .004}], 0x2DC: [.75, -.611, 1],
      0x220F: [.95, .45, 1.278], 0x2210: [.95, .45, 1.278],
      0x2211: [.95, .45, 1.444], 0x222B: [1.36, .862, .556, {ic: .388}],
      0x222C: [1.36, .862, 1.084, {ic: .388}], 0x222D: [1.36, .862, 1.592, {ic: .388}],
      0x222E: [1.36, .862, .556, {ic: .388}], 0x22C0: [.95, .45, 1.111],
      0x22C1: [.95, .45, 1.111], 0x22C2: [.949, .45, 1.111],
      0x22C3: [.95, .449, 1.111], 0x2308: [1.15, .649, .528],
      0x2309: [1.15, .649, .528], 0x230A: [1.15, .649, .528],
      0x230B: [1.15, .649, .528], 0x27E8: [1.15, .649, .611],
      0x27E9: [1.15, .649, .611], 0x2A00: [.949, .449, 1.511],
      0x2A01: [.949, .449, 1.511], 0x2A02: [.949, .449, 1.511],
      0x2A04: [.95, .449, 1.111], 0x2A06: [.95, .45, 1.111],
      0x2A0C: [1.36, .862, 2.168, {c: '\u222C\u222C', ic: .388}],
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

    // Dots: mathjax-modern's ellipses are as tight as in text. TeX's \ldots
    // and \cdots are three dots a thin space apart, and \vdots and \ddots
    // three dots 4pt and 3pt apart (latex.ltx). The MathML keeps the one
    // character, for speech, drawn from mathjax-modern's dot as other text
    // (internal: a character's c), which is what a reader copies from a
    // page without MathML: ". . ." or one dot. For … and ⋯, the dots are
    // set apart by six-per-em spaces: as wide as TeX's outside scripts,
    // where TeX drops the thin space. For ⋮ and ⋱, which go up, one dot is
    // drawn with two text shadows, kept in forced colors.
    Font.addExtension({name: 'tex8web-dots', chars: {normal: {
      0x2026: [.106, 0, 1.168, {c: '.\u2006.\u2006.'}],
      0x22EF: [.303, -.197, 1.168, {c: '\u22C5\u2006\u22C5\u2006\u22C5'}],
      0x22EE: [1.506, 0, .278, {c: '.'}],
      0x22F1: [1.506, 0, 1.167, {c: '.'}],
    }}});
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
      if (n !== 0x221A || variant !== 'normal' || !this.parent.node.isKind('mtext')) return char;
      return [char[0] + raise, char[1] - raise, ...char.slice(2)];
    };
    Font.defaultStyles['mjx-mtext mjx-c[class=mjx-c221A]'] = {'vertical-align': `${raise}em`};
  }

  const ready = startup.ready;
  startup.ready = function () {
    addTextInText();
    addHidewidth();
    addAmsPackages();
    sizeBigDelimiters();
    sizeScripts();
    fitRadicals();
    scaleExtensionGlyphs();
    fixRowHeights();
    fitFractionBars();
    clearNumbers();
    matchModernFont();
    if (ready) ready(); else MathJax.startup.defaultReady();
    TEXCLASS = MathJax._.core.MmlTree.MmlNode.TEXCLASS;
    const input = MathJax.startup.document.inputJax.find(jax => jax.name === 'TeX');
    markEnvironments(input.parseOptions);
    input.postFilters.add(adjust);
  };
  return config;
}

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
