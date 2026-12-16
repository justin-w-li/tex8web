# Writes the fonts of thin spaces into lua/tex8web/assets.lua, as data
# URIs (CONTRIBUTING.md, "1. tex4ht").
# Run it from the tex8web directory, with TeX Live's lm, tex-gyre, and
# xcharter fonts and fontTools installed (pip install fonttools brotli):
#   python3 fonts/make-thin-spaces.py
# Each font has two blank glyphs, for U+2009 and U+202F, as wide as TeX's
# thin space, \kern.16667em: a sixth of a face's quad (\fontdimen6), from
# its TFM file. Latin Modern has no glyph for either character, so each
# browser draws them at the width of a fallback. The fonts hold no
# glyphs of another font. The page draws text of every size in the 10pt
# faces, so the widths are those of the 10pt TFM files; at other sizes
# TeX's differ, as lmr8's 0.177em. TeX Gyre and XCharter get a sixth of an
# em, their quad in every shape, except in TeX Gyre Cursor's own TFM
# files (tgcursor), where it is 1.2em. Each font has the heights of its
# face, from fonts/ or TeX Live's OpenType files.
import base64
import io
import subprocess
from fontTools.fontBuilder import FontBuilder
from fontTools.misc.timeTools import timestampFromString
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.tfmLib import TFM
from fontTools.ttLib import TTFont


def quad(name):
    return TFM(subprocess.check_output(['kpsewhich', name + '.tfm'], text=True).strip()).fontdimens['QUAD']


def font(size, path):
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
    # (the heights of the face at path, the face this font stands in for
    # at U+2009 and U+202F, so that a line is as tall with either. While
    # that face is loading, Chrome takes a loaded face of its family for a
    # line's heights and x-height, such as this one when it is added by
    # script, and keeps it while no glyph of the face is drawn:
    # font_fallback_list.cc)
    face = TTFont(path)
    scale = 6000 / face['head'].unitsPerEm
    hhea, os2 = face['hhea'], face['OS/2']
    builder.setupHorizontalHeader(ascent=round(hhea.ascent * scale), descent=round(hhea.descent * scale),
                                  lineGap=round(hhea.lineGap * scale))
    builder.setupNameTable({'familyName': f'tex8web thin space {advance}', 'styleName': 'Regular'})
    builder.setupOS2(sTypoAscender=round(os2.sTypoAscender * scale), sTypoDescender=round(os2.sTypoDescender * scale),
                     sTypoLineGap=round(os2.sTypoLineGap * scale), usWinAscent=round(os2.usWinAscent * scale),
                     usWinDescent=round(os2.usWinDescent * scale), sxHeight=round(os2.sxHeight * scale),
                     sCapHeight=round(os2.sCapHeight * scale), fsSelection=os2.fsSelection & 0x80, version=4)
    builder.setupPost(keepGlyphNames=False)
    # (a fixed date, so that the same widths make the same files)
    builder.font['head'].created = builder.font['head'].modified = timestampFromString('Tue Dec 01 00:00:00 2026')
    builder.font.recalcTimestamp = False
    builder.font.flavor = 'woff2'
    data = io.BytesIO()
    builder.font.save(data)
    return 'data:font/woff2;base64,' + base64.b64encode(data.getvalue()).decode()


# each face of Latin Modern in css/tex8web.css: its family, descriptors,
# TFM file, and font file
faces = [
    ('Latin Modern Roman', '', 'ec-lmr10', 'lmroman10-regular'),
    ('Latin Modern Roman', ' font-weight: bold;', 'ec-lmbx10', 'lmroman10-bold'),
    ('Latin Modern Roman', ' font-style: italic;', 'ec-lmri10', 'lmroman10-italic'),
    ('Latin Modern Roman', ' font-weight: bold; font-style: italic;', 'ec-lmbxi10', 'lmroman10-bolditalic'),
    ('Latin Modern Mono', '', 'ec-lmtt10', 'lmmono10-regular'),
    ('Latin Modern Sans', '', 'ec-lmss10', 'lmsans10-regular'),
    ('Latin Modern Sans', ' font-weight: bold;', 'ec-lmssbx10', 'lmsans10-bold'),
    ('Latin Modern Sans', ' font-style: italic;', 'ec-lmsso10', 'lmsans10-oblique'),
    ('Latin Modern Sans', ' font-weight: bold; font-style: italic;', 'ec-lmssbo10', 'lmsans10-boldoblique'),
]
rules = ''.join(f'@font-face {{ font-family: "{family}";{descriptors} unicode-range: U+2009, U+202F;'
                f' src: url("{font(quad(tfm), f"fonts/{file}.woff2")}") format("woff2"); }}\n'
                for family, descriptors, tfm, file in faces)
# the files of the other fonts in assets.lua's known, from TeX Live
others = [f'texgyre{name}-{shape}' for name in ('termes', 'pagella', 'heros', 'cursor', 'bonum', 'schola', 'adventor')
          for shape in ('regular', 'bold', 'italic', 'bolditalic')]
others += ['XCharter-Roman', 'XCharter-Bold', 'XCharter-Italic', 'XCharter-BoldItalic']
table = ''.join(f'  ["{file}"] = "{font(1, subprocess.check_output(["kpsewhich", file + ".otf"], text=True).strip())}",\n'
                for file in others)

with open('lua/tex8web/assets.lua') as file:
    lua = file.read()
for marker, end, text in (('local thin_spaces = {\n', '}', table), ('local latin_modern_thin_spaces = [[\n', ']]', rules)):
    start = lua.index(marker) + len(marker)
    lua = lua[:start] + text + lua[lua.index(end, start):]
with open('lua/tex8web/assets.lua', 'w') as file:
    file.write(lua)
