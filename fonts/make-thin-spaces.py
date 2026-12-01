# Writes the fonts of thin spaces into css/tex8web.css and
# lua/tex8web/assets.lua, as data URIs (CONTRIBUTING.md, "1. tex4ht").
# Run it from the tex8web directory, with TeX Live's lm fonts and fontTools
# installed (pip install fonttools brotli):
#   python3 fonts/make-thin-spaces.py
# Each font has two blank glyphs, for U+2009 and U+202F, as wide as TeX's
# thin space, \kern.16667em: a sixth of a face's quad (\fontdimen6), from
# its TFM file. Latin Modern has no glyph for either character, so each
# browser draws them at the width of a fallback. The fonts hold no
# glyphs of another font. The page draws text of every size in the 10pt
# faces, so the widths are those of the 10pt TFM files; at other sizes
# TeX's differ, as lmr8's 0.177em. TeX Gyre and XCharter get a sixth of an
# em, their quad in every shape, except in TeX Gyre Cursor's own TFM
# files (tgcursor), where it is 1.2em.
import base64
import io
import subprocess
from fontTools.fontBuilder import FontBuilder
from fontTools.misc.timeTools import timestampFromString
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.tfmLib import TFM


def quad(name):
    return TFM(subprocess.check_output(['kpsewhich', name + '.tfm'], text=True).strip()).fontdimens['QUAD']


def font(size):
    # (6000 units to the em, so that the advance, the quad in thousandths,
    # is a sixth of it)
    advance = round(size * 1000)
    builder = FontBuilder(6000, isTTF=True)
    builder.setupGlyphOrder(['.notdef', 'uni2009', 'uni202F'])
    builder.setupCharacterMap({0x2009: 'uni2009', 0x202F: 'uni202F'})
    # (.notdef a square: a WOFF2 font whose glyphs are all blank is not
    # loaded in Chrome)
    pen = TTGlyphPen(None)
    pen.moveTo((0, 0))
    pen.lineTo((0, 1))
    pen.lineTo((1, 1))
    pen.lineTo((1, 0))
    pen.closePath()
    blank = TTGlyphPen(None).glyph()
    builder.setupGlyf({'.notdef': pen.glyph(), 'uni2009': blank, 'uni202F': blank})
    builder.setupHorizontalMetrics({'.notdef': (0, 0), 'uni2009': (advance, 0), 'uni202F': (advance, 0)})
    # (no height, so that the font adds none to a line)
    builder.setupHorizontalHeader(ascent=0, descent=0)
    builder.setupNameTable({'familyName': f'tex8web thin space {advance}', 'styleName': 'Regular'})
    builder.setupOS2(sTypoAscender=0, sTypoDescender=0, usWinAscent=0, usWinDescent=0)
    builder.setupPost(keepGlyphNames=False)
    # (a fixed date, so that the same widths make the same files)
    builder.font['head'].created = builder.font['head'].modified = timestampFromString('Tue Dec 01 00:00:00 2026')
    builder.font.recalcTimestamp = False
    builder.font.flavor = 'woff2'
    data = io.BytesIO()
    builder.font.save(data)
    return 'data:font/woff2;base64,' + base64.b64encode(data.getvalue()).decode()


# each face of Latin Modern in css/tex8web.css: its family, descriptors,
# and TFM file
faces = [
    ('Latin Modern Roman', '', 'ec-lmr10'),
    ('Latin Modern Roman', ' font-weight: bold;', 'ec-lmbx10'),
    ('Latin Modern Roman', ' font-style: italic;', 'ec-lmri10'),
    ('Latin Modern Roman', ' font-weight: bold; font-style: italic;', 'ec-lmbxi10'),
    ('Latin Modern Mono', '', 'ec-lmtt10'),
    ('Latin Modern Sans', '', 'ec-lmss10'),
    ('Latin Modern Sans', ' font-weight: bold;', 'ec-lmssbx10'),
    ('Latin Modern Sans', ' font-style: italic;', 'ec-lmsso10'),
    ('Latin Modern Sans', ' font-weight: bold; font-style: italic;', 'ec-lmssbo10'),
]
fonts = {}
rules = []
for family, descriptors, tfm in faces:
    q = quad(tfm)
    if round(q * 1000) not in fonts:
        fonts[round(q * 1000)] = font(q)
    uri = fonts[round(q * 1000)]
    rules.append(f'@font-face {{ font-family: "{family}";{descriptors} unicode-range: U+2009, U+202F;\n'
                 f'    src: url("{uri}") format("woff2"); }}\n')
with open('css/tex8web.css') as file:
    css = file.read()
marker = '(fonts/make-thin-spaces.py) */\n'
start = css.index(marker) + len(marker)
end = css.index('/* (assets.lua sets these again', start)
with open('css/tex8web.css', 'w') as file:
    file.write(css[:start] + ''.join(rules) + css[end:])

with open('lua/tex8web/assets.lua') as file:
    lua = file.read()
marker = 'local thin_space = "'
start = lua.index(marker) + len(marker)
end = lua.index('"', start)
with open('lua/tex8web/assets.lua', 'w') as file:
    file.write(lua[:start] + font(1) + lua[end:])
