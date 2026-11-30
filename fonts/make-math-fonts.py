# Makes fonts/mjx-lm-*.woff2: the glyphs of Latin Modern's Type 1 math
# fonts at the code points and positions of MathJax's TeX font, whose
# data js/tex8web.js gives them (CONTRIBUTING.md, "Math fonts"). Run it
# from the tex8web directory after npm ci, with TeX Live's lm fonts and
# fontTools installed (pip install fonttools brotli):
#   python3 fonts/make-math-fonts.py
# A glyph keeps its origin and is moved up by as much as the TeX font
# raised its glyph, the difference of their tops: the TeX font sets
# cmex's glyphs on the math axis, where TeX hangs them from the baseline.
# Its advance is the TeX font's, cmex's width. A glyph whose box differs
# from the TeX font's by more than 12 units is printed. Most do by a few
# units, as the TeX font's strokes are thicker.
import subprocess
from fontTools.ttLib import TTFont
from fontTools.t1Lib import T1Font
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.misc.timeTools import timestampFromString

TEX = 'node_modules/@mathjax/mathjax-tex-font/chtml/woff2/mjx-tex-{}.woff2'


def type1(name):
    path = subprocess.check_output(['kpsewhich', name + '.pfb'], text=True).strip()
    font = T1Font(path)
    font.parse()
    return font.getGlyphSet()


def bounds(glyphs, name):
    pen = BoundsPen(glyphs)
    glyphs[name].draw(pen)
    return pen.bounds


def sized(size):
    names = ['parenleft', 'parenright', 'slash', 'bracketleft', 'backslash', 'bracketright', 'braceleft',
             'braceright', 'floorleft', 'floorright', 'ceilingleft', 'ceilingright', 'angbracketleft',
             'angbracketright']
    codes = [0x28, 0x29, 0x2F, 0x5B, 0x5C, 0x5D, 0x7B, 0x7D, 0x230A, 0x230B, 0x2308, 0x2309, 0x27E8, 0x27E9]
    return {code: name + size for code, name in zip(codes, names)}


def operators(size):
    names = {0x220F: 'product', 0x2210: 'coproduct', 0x2211: 'summation', 0x222B: 'integral',
             0x222E: 'contintegral', 0x22C0: 'logicaland', 0x22C1: 'logicalor', 0x22C2: 'intersection',
             0x22C3: 'union', 0x2A00: 'circledot', 0x2A01: 'circleplus', 0x2A02: 'circlemultiply',
             0x2A04: 'unionmulti', 0x2A06: 'unionsq'}
    return {code: name + size for code, name in names.items()}


def integrals(name, step, n):
    # (the TeX font's ∬, ∭, and ⨌, which cmex has not: its integral
    # repeated, step units apart)
    return [(name, step * i) for i in range(n)]


lmsy, lmbsy, lmex = type1('lmsy10'), type1('lmbsy10'), type1('lmex10')
capitals = {code: chr(code) for code in range(0x41, 0x5B)}
# each font of the TeX font that tex8web.js uses: the Type 1 font, and each
# code point's glyph, a list of glyphs and their offsets, or a rule
fonts = {
    'c': (lmsy, capitals),
    'cb': (lmbsy, capitals),
    'so': (lmex, {**sized('big'), **operators('text'), 0x2C6: 'hatwide', 0x2DC: 'tildewide',
                  0x222C: integrals('integraltext', 347, 2), 0x222D: integrals('integraltext', 347, 3),
                  0x2A0C: integrals('integraltext', 347, 4), 0x2223: 'vextendsingle', 0x2225: 'vextenddouble'}),
    'lo': (lmex, {**sized('Big'), **operators('display'), 0x2C6: 'hatwider', 0x2DC: 'tildewider',
                  0x222C: integrals('integraldisplay', 528, 2), 0x222D: integrals('integraldisplay', 518, 3)}),
    's3': (lmex, {**sized('bigg'), 0x2C6: 'hatwidest', 0x2DC: 'tildewidest'}),
    # (the tips of a horizontal brace, and its rule, \downbracefill's, and
    # the pieces of a built radical)
    's4': (lmex, {**sized('Bigg'), 0xE150: 'bracehtipdownleft', 0xE151: 'bracehtipdownright',
                  0xE152: 'bracehtipupleft', 0xE153: 'bracehtipupright', 0xE154: 'rule',
                  0x23B7: 'radicalbt', 0xE000: 'radicalvertex', 0xE001: 'radicaltp'}),
}

for name, (glyphs, chars) in fonts.items():
    tex = TTFont(TEX.format(name))
    texGlyphs, texCmap = tex.getGlyphSet(), tex.getBestCmap()
    order, cmap, strings, metrics = ['.notdef'], {}, {}, {'.notdef': (0, 0)}
    strings['.notdef'] = T2CharStringPen(0, None).getCharString()
    for code, source in sorted(chars.items()):
        glyph = f'u{code:04X}'
        order.append(glyph)
        cmap[code] = glyph
        target = bounds(texGlyphs, texCmap[code])
        advance = texGlyphs[texCmap[code]].width
        pen = T2CharStringPen(advance, None)
        if source == 'rule':
            x0, y0, x1, y1 = box = target
            pen.moveTo((x0, y0))
            pen.lineTo((x1, y0))
            pen.lineTo((x1, y1))
            pen.lineTo((x0, y1))
            pen.closePath()
        else:
            parts = source if isinstance(source, list) else [(source, 0)]
            first, last = bounds(glyphs, parts[0][0]), bounds(glyphs, parts[-1][0])
            # (the letters are on the baseline in both fonts)
            dy = 0 if name in ('c', 'cb') else round(target[3] - first[3])
            for part, dx in parts:
                glyphs[part].draw(TransformPen(pen, (1, 0, 0, 1, dx, dy)))
            box = (first[0], first[1] + dy, last[2] + parts[-1][1], first[3] + dy)
        strings[glyph] = pen.getCharString()
        metrics[glyph] = (round(advance), round(box[0]))
        differences = [round(a - b) for a, b in zip(box, target)]
        if max(map(abs, differences)) > 12:
            print(f'{name} {code:04X} {source}: box differs by {differences}')
    family = f'tex8web LM Math {name.upper()}'
    builder = FontBuilder(1000, isTTF=False)
    builder.setupGlyphOrder(order)
    builder.setupCharacterMap(cmap)
    builder.setupCFF(family.replace(' ', ''), {'FullName': family}, strings, {})
    builder.setupHorizontalMetrics(metrics)
    # (the TeX font's vertical metrics, from which a browser places a glyph
    # in its box, as mjx-math has a line height of 0)
    hhea, os2 = tex['hhea'], tex['OS/2']
    builder.setupHorizontalHeader(ascent=hhea.ascent, descent=hhea.descent, lineGap=hhea.lineGap)
    builder.setupNameTable({
        'familyName': family, 'styleName': 'Regular',
        'copyright': 'Copyright 2003-2009 B. Jackowski and J. M. Nowacki (on behalf of TeX users groups)',
        'description': "The glyphs of Latin Modern's lmsy10, lmbsy10, and lmex10, version 1.200, at the code "
                       "points and positions of MathJax's TeX font, version 4.1.3, made by tex8web",
        'licenseDescription': 'GUST Font License',
        'licenseInfoURL': 'https://www.gust.org.pl/projects/e-foundry/licenses'})
    builder.setupOS2(**{key: getattr(os2, key) for key in ('sTypoAscender', 'sTypoDescender', 'sTypoLineGap',
                                                         'usWinAscent', 'usWinDescent', 'fsSelection')})
    builder.setupPost()
    # (a fixed date, so that the same fonts make the same files)
    builder.font['head'].created = builder.font['head'].modified = timestampFromString('Sat Nov 28 00:00:00 2026')
    builder.font.recalcTimestamp = False
    builder.font.flavor = 'woff2'
    builder.save(f'fonts/mjx-lm-{name}.woff2')
