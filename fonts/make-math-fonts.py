# Makes fonts/mjx-lm-*.woff2: the glyphs of Latin Modern's Type 1 math
# fonts at the code points and positions of MathJax's TeX font, whose
# data js/tex8web.js gives them, and the fonts of scripts (below), whose
# data it writes into js/tex8web.js (CONTRIBUTING.md, "Math fonts"). Run it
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
from fontTools.tfmLib import TFM

TEX = 'node_modules/@mathjax/mathjax-tex-font/chtml/woff2/mjx-tex-{}.woff2'


def type1(name):
    path = subprocess.check_output(['kpsewhich', name + '.pfb'], text=True).strip()
    font = T1Font(path)
    font.parse()
    return font.getGlyphSet(), font.font['FontInfo']['version']


def tfm(name):
    return TFM(subprocess.check_output(['kpsewhich', name + '.tfm'], text=True).strip())


def bounds(glyphs, name):
    pen = BoundsPen(glyphs)
    glyphs[name].draw(pen)
    return pen.bounds


def save(name, vertical, description, order, cmap, strings, metrics):
    family = f'tex8web LM Math {name.upper()}'
    builder = FontBuilder(1000, isTTF=False)
    builder.setupGlyphOrder(order)
    builder.setupCharacterMap(cmap)
    builder.setupCFF(family.replace(' ', ''), {'FullName': family}, strings, {})
    builder.setupHorizontalMetrics(metrics)
    # (the vertical metrics of the MathJax font that the characters stand
    # in for, from which a browser places a glyph in its box, as mjx-math
    # has a line height of 0)
    hhea, os2 = vertical['hhea'], vertical['OS/2']
    builder.setupHorizontalHeader(ascent=hhea.ascent, descent=hhea.descent, lineGap=hhea.lineGap)
    builder.setupNameTable({
        'familyName': family, 'styleName': 'Regular',
        'copyright': 'Copyright 2003-2009 B. Jackowski and J. M. Nowacki (on behalf of TeX users groups)',
        'description': description,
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


(lmsy, _), (lmbsy, _), (lmex, _) = type1('lmsy10'), type1('lmbsy10'), type1('lmex10')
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
    save(name, tex, "The glyphs of Latin Modern's lmsy10, lmbsy10, and lmex10, version 1.200, at the code "
                    "points and positions of MathJax's TeX font, version 4.1.3, made by tex8web",
         order, cmap, strings, metrics)

# The script fonts: the glyphs of lmmi, lmr, and lmsy at 5 to 8pt, the
# fonts of TeX's scripts, at the code points where mathjax-modern draws
# the characters of cmmi, cmr, and cmsy, in fonts/mjx-lm-<family><size>.woff2.
# Their data, from the TFM files, is written into js/tex8web.js. lmmi's
# and lmsy's TFM files are cmmi's and cmsy's, and lmr's widths are cmr's
# for these characters, whose italic corrections differ from cmr's by at
# most 0.031em, in lmr5's Y. Each glyph keeps its position, as both fonts set
# a character on the baseline as TeX does.

MODERN = 'node_modules/@mathjax/mathjax-modern-font/chtml/woff2/mjx-mm-n.woff2'


def chars(first, names, codes):
    # each code point's slot in the TFM file and glyph name, from the
    # characters of consecutive slots from first (None for one left out)
    return {code: (first + i, name) for i, (name, code) in enumerate(zip(names, codes, strict=True)) if code}


greek = 'Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega'.split()
upper, lower = [chr(c) for c in range(0x41, 0x5B)], [chr(c) for c in range(0x61, 0x7B)]
italic = {
    **chars(0, greek, [0x1D6E4, 0x1D6E5, 0x1D6E9, 0x1D6EC, 0x1D6EF, 0x1D6F1, 0x1D6F4, 0x1D6F6, 0x1D6F7, 0x1D6F9,
                       0x1D6FA]),
    **chars(11, 'alpha beta gamma delta epsilon1 zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau '
                'upsilon phi chi psi omega epsilon theta1 pi1 rho1 sigma1 phi1'.split(),
            [0x1D6FC, 0x1D6FD, 0x1D6FE, 0x1D6FF, 0x1D716, 0x1D701, 0x1D702, 0x1D703, 0x1D704, 0x1D705, 0x1D706,
             0x1D707, 0x1D708, 0x1D709, 0x1D70B, 0x1D70C, 0x1D70E, 0x1D70F, 0x1D710, 0x1D719, 0x1D712, 0x1D713,
             0x1D714, 0x1D700, 0x1D717, 0x1D71B, 0x1D71A, 0x1D70D, 0x1D711]),
    **chars(40, 'arrowlefttophalf arrowleftbothalf arrowrighttophalf arrowrightbothalf arrowhookleft '
                'arrowhookright triangleright triangleleft'.split(),
            [0x21BC, 0x21BD, 0x21C0, 0x21C1, None, None, 0x25B9, 0x25C3]),
    **chars(58, 'period comma less slash greater star partialdiff'.split(),
            [0x2E, 0x2C, 0x3C, 0x2F, 0x3E, 0x22C6, 0x1D715]),
    **chars(65, upper, range(0x1D434, 0x1D44E)),
    **chars(91, 'flat natural sharp slurbelow slurabove lscript'.split(), [0x266D, 0x266E, 0x266F, 0x2323, 0x2322, 0x2113]),
    **chars(97, lower, [0x210E if c == 0x1D455 else c for c in range(0x1D44E, 0x1D468)]),
    **chars(123, 'dotlessi dotlessj weierstrass'.split(), [0x1D6A4, 0x1D6A5, 0x2118]),
}
# (\imath and \jmath, which MathJax draws as ı and ȷ)
italic[0x131], italic[0x237] = italic[0x1D6A4], italic[0x1D6A5]
roman = {
    **chars(0, greek, [0x393, 0x394, 0x398, 0x39B, 0x39E, 0x3A0, 0x3A3, 0x3A5, 0x3A6, 0x3A8, 0x3A9]),
    **{ord(c): (ord(c), name) for c, name in zip('!()+:;=?[]', 'exclam parenleft parenright plus colon semicolon '
                                                 'equal question bracketleft bracketright'.split())},
    **chars(0x30, 'zero one two three four five six seven eight nine'.split(), range(0x30, 0x3A)),
    **chars(0x41, upper, range(0x41, 0x5B)),
    **chars(0x61, lower, range(0x61, 0x7B)),
    # (the accents, at the code points of MathJax's accents)
    **chars(0x12, 'grave acute caron breve macron ring'.split(), [0x60, 0xB4, 0x2C7, 0x2D8, 0xAF, 0x2DA]),
    0x2C6: (0x5E, 'circumflex'), 0x2D9: (0x5F, 'dotaccent'), 0x2DC: (0x7E, 'tilde'), 0xA8: (0x7F, 'dieresis'),
}
# (the negation slash, the pieces of \mapsto, the calligraphic
# capitals, ‖, and the radical are left out: tex8web.js draws them from
# other fonts)
symbols = {
    **chars(0, 'minus periodcentered multiply asteriskmath divide diamondmath plusminus minusplus circleplus '
               'circleminus circlemultiply circledivide circledot circlecopyrt openbullet bullet equivasymptotic '
               'equivalence reflexsubset reflexsuperset lessequal greaterequal precedesequal followsequal similar '
               'approxequal propersubset propersuperset lessmuch greatermuch precedes follows arrowleft arrowright '
               'arrowup arrowdown arrowboth arrownortheast arrowsoutheast similarequal arrowdblleft arrowdblright '
               'arrowdblup arrowdbldown arrowdblboth arrownorthwest arrowsouthwest proportional prime infinity '
               'element owner triangle triangleinv negationslash mapsto universal existential logicalnot emptyset '
               'Rfractur Ifractur latticetop perpendicular aleph'.split(),
            [0x2212, 0x22C5, 0xD7, 0x2217, 0xF7, 0x22C4, 0xB1, 0x2213, 0x2295, 0x2296, 0x2297, 0x2298, 0x2299, 0x25EF,
             0x2218, 0x2219, 0x224D, 0x2261, 0x2286, 0x2287, 0x2264, 0x2265, 0x2AAF, 0x2AB0, 0x223C, 0x2248, 0x2282,
             0x2283, 0x226A, 0x226B, 0x227A, 0x227B, 0x2190, 0x2192, 0x2191, 0x2193, 0x2194, 0x2197, 0x2198, 0x2243,
             0x21D0, 0x21D2, 0x21D1, 0x21D3, 0x21D4, 0x2196, 0x2199, 0x221D, None, 0x221E, 0x2208, 0x220B, 0x25B3,
             0x25BD, None, None, 0x2200, 0x2203, 0xAC, 0x2205, 0x211C, 0x2111, 0x22A4, 0x22A5, 0x2135]),
    **chars(91, 'union intersection unionmulti logicaland logicalor turnstileleft turnstileright floorleft '
                'floorright ceilingleft ceilingright braceleft braceright angbracketleft angbracketright bar '
                'bardbl arrowbothv arrowdblbothv backslash wreathproduct radical coproduct nabla integral unionsq '
                'intersectionsq subsetsqequal supersetsqequal section dagger daggerdbl paragraph club diamond '
                'heart spade'.split(),
            [0x222A, 0x2229, 0x228E, 0x2227, 0x2228, 0x22A2, 0x22A3, 0x230A, 0x230B, 0x2308, 0x2309, 0x7B, 0x7D,
             0x27E8, 0x27E9, 0x7C, None, 0x2195, 0x21D5, 0x5C, 0x2240, None, 0x2A3F, 0x2207, None, 0x2294, 0x2293,
             0x2291, 0x2292, 0xA7, 0x2020, 0x2021, 0xB6, 0x2663, 0x2662, 0x2661, 0x2660]),
}
# (\mid and \setminus, drawn as | and \ in TeX)
symbols[0x2223], symbols[0x2216] = symbols[0x7C], symbols[0x5C]
# (MathJax's ′, ″, ‴, and ⁗, which TeX draws as one, two, three, and four
# primes, each its width after the last)
symbols[0x2032], symbols[0x2033], symbols[0x2034] = (0o60, 'prime'), (0o60, 'prime', 2), (0o60, 'prime', 3)
symbols[0x2057] = (0o60, 'prime', 4)
# each family: its TFM and Type 1 fonts, characters, and skew character,
# with which a character's kern is the skew of an accent over it
families = {'mi': ('lmmi', 'lmmi', italic, 0o177), 'r': ('rm-lmr', 'lmr', roman, None),
            'sy': ('lmsy', 'lmsy', symbols, 0o60)}
modern = TTFont(MODERN)
data = {}
for family, (tfm_name, pfb, table, skewchar) in families.items():
    data[family] = {}
    for size in range(5, 9):
        metric = tfm(f'{tfm_name}{size}')
        glyphs, version = type1(f'{pfb}{size}')
        order, cmap, strings, metrics = ['.notdef'], {}, {}, {'.notdef': (0, 0)}
        strings['.notdef'] = T2CharStringPen(0, None).getCharString()
        entries, names = [], {}
        for code, (slot, name, *repeat) in sorted(table.items()):
            char, n = metric.chars[slot], repeat[0] if repeat else 1
            # (thousandths of an em, as MathJax's data: the width, height,
            # depth, italic correction, and skew, without the zeros at the
            # end. The height and depth are the outline's, as in MathJax's
            # data, where TeX's are the TFM's. MathJax adds 0.75 of the
            # italic correction to the skew, which TeX does not)
            box = bounds(glyphs, name)
            ic = char.get('italic', 0)
            skew = metric.kerning.get(slot, {}).get(skewchar, 0)
            width = round(n * char['width'] * 1000)
            values = [width, round(box[3]), -round(box[1]), round(ic * 1000),
                      round((skew - 0.75 * ic) * 1000)]
            while values[-1] == 0:
                values.pop()
            entries.append(','.join(map(str, values)))
            # (named by code point: in a font with no BlueValues, Chrome on
            # macOS draws every glyph at some sizes from the outlines of the
            # glyphs named o and X, which a subset of a page can leave out)
            glyph = names.setdefault((name, n), f'u{code:04X}')
            cmap[code] = glyph
            if glyph in strings:
                continue
            order.append(glyph)
            pen = T2CharStringPen(width, None)
            for i in range(n):
                glyphs[name].draw(TransformPen(pen, (1, 0, 0, 1, round(i * char['width'] * 1000), 0)))
            strings[glyph] = pen.getCharString()
            metrics[glyph] = (width, round(box[0]))
        data[family][size] = entries
        save(f'{family}{size}', modern, f"The glyphs of Latin Modern's {pfb}{size}, version "
             f"{version}, at the code points of MathJax's mathjax-modern font, version 4.1.3, "
             "made by tex8web", order, cmap, strings, metrics)


def wrap(prefix, words, indent):
    # (lines of at most 116 characters, to which the caller adds a
    # backtick and a comma)
    lines = [prefix + words[0]]
    for word in words[1:]:
        if len(lines[-1]) + len(word) + 1 > 116:
            lines.append(indent + word)
        else:
            lines[-1] += ' ' + word
    return '\n'.join(lines)


def kerning(name):
    # A TFM file's kerns, {left: {right: kern}}, as TeX reads them: the
    # first step for a pair in a character's lig/kern program, which
    # tftopl lists from the character's LABEL to the next STOP. (fontTools
    # keeps the last, as -0.032em of cmmib10's N before a slash, where TeX
    # kerns it by -0.096em.) A ligature first leaves the pair unkerned.
    path = subprocess.check_output(['kpsewhich', name + '.tfm'], text=True).strip()
    pl = subprocess.check_output(['tftopl', path], text=True)
    table = pl.split('(LIGTABLE\n')[1].split('\n   )\n')[0]
    assert '(SKIP' not in table and 'BOUNDARYCHAR' not in table, name
    steps, labels = {}, []
    for line in table.splitlines():
        words = line.strip().strip('()').split()
        if words[0] == 'STOP':
            labels = []
            continue
        code = ord(words[2]) if words[1] == 'C' else int(words[2], 8)
        if words[0] == 'LABEL':
            labels.append(code)
        for left in labels if words[0] != 'LABEL' else []:
            steps.setdefault(left, {}).setdefault(code, float(words[4]) if words[0] == 'KRN' else None)
    return {left: {right: k for right, k in row.items() if k is not None} for left, row in steps.items()}


# Each size's kern for each kern of the 10pt fonts, in thousandths of an
# em, which is the same in lmr, cmr, lmmi, and cmmib, whose bold italic
# letters \bm and \boldsymbol set (a pair at 10pt that cmr5 does not kern
# is of punctuation, which tex8web.js does not kern)
kerns = {}
for size in range(5, 9):
    kerns[size] = {}
    for name in ('rm-lmr', 'cmr', 'lmmi', 'cmmib'):
        base, scaled = kerning(f'{name}10'), kerning(f'{name}{size}')
        for left, row in base.items():
            for right, k in row.items():
                if right in scaled.get(left, {}):
                    k, ks = round(k * 1000), round(scaled[left][right] * 1000)
                    assert kerns[size].setdefault(k, ks) == ks, (name, size, k)

indent = ' ' * 8
block = ['    const scriptFonts = {', '      codes: {']
for family, (_, _, table, _) in families.items():
    block.append(wrap(f'        {family}: `', [f'{code:X}' for code in sorted(table)], indent + '  ') + '`,')
block.append('      },')
for size in range(5, 9):
    block.append(f'      {size}: {{')
    for family in families:
        block.append(wrap(f'        {family}: `', data[family][size], indent + '  ') + '`,')
    block.append(wrap('        kerns: `', [f'{k}:{ks}' for k, ks in sorted(kerns[size].items())], indent + '  ') + '`,')
    block.append('      },')
block.append('    };')
with open('js/tex8web.js') as file:
    js = file.read()
start = js.index('    const scriptFonts = {\n')
end = js.index('\n    };\n', start) + len('\n    };')
with open('js/tex8web.js', 'w') as file:
    file.write(js[:start] + '\n'.join(block) + js[end:])
