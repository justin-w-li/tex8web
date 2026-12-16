-- The files a page needs next to it: fonts, the document's pictures and
-- PDF, and tex8web.js; and the stylesheet, with css/tex8web.css, the font
-- rules, and tex4ht's colors adjusted for dark mode. Each file is listed
-- with tex4ht's output files, so make4ht -d copies it too.
local dom = require "tex8web.dom"
local files = require "tex8web.files"
local mime = require "mime"
local prerender = require "tex8web.prerender"

local log = logging.new("tex8web")

local M = {}

local fonts = {
  "lmroman10-regular.woff2",
  "lmroman10-bold.woff2",
  "lmroman10-italic.woff2",
  "lmroman10-bolditalic.woff2",
  "lmmono10-regular.woff2",
}

-- Latin Modern Sans, copied only for a page with sans-serif text
local sans_fonts = {
  "lmsans10-regular.woff2",
  "lmsans10-bold.woff2",
  "lmsans10-oblique.woff2",
  "lmsans10-boldoblique.woff2",
}

-- Latin Modern's math glyphs at the code points of MathJax's TeX font, and
-- those of its fonts of scripts at the code points of mathjax-modern
local math_fonts = {
  "mjx-lm-c.woff2", "mjx-lm-cb.woff2", "mjx-lm-so.woff2", "mjx-lm-lo.woff2", "mjx-lm-s3.woff2", "mjx-lm-s4.woff2",
}
for _, family in ipairs({"mi", "r", "sy"}) do
  for size = 5, 8 do table.insert(math_fonts, "mjx-lm-" .. family .. size .. ".woff2") end
end

local shapes = {"regular", "bold", "italic", "bolditalic"}

local function gyre(name, families, classes)
  local files = {}
  for _, shape in ipairs(shapes) do files[shape] = "texgyre" .. name .. "-" .. shape end
  return {name = "TeX Gyre " .. name:gsub("^%l", string.upper), families = families,
    classes = classes or families, files = files}
end

-- the TeX Live fonts a page shows for the fonts a document may set its
-- text in: TeX Gyre's equivalents of Times (times, mathptmx, txfonts,
-- newtx), Palatino (palatino, mathpazo, pxfonts, newpx), Helvetica
-- (helvet), Courier, and the other standard PostScript fonts (also
-- fouriernc's fnc), with TeX Gyre's packages; and XCharter for Charter
-- (charter, XCharter). Each has its name, the font families it is shown
-- for, how tex4ht's classes for it start or continue (ptmri7t-, ec-qtmr-10,
-- ntx-Italic-tlf-t1-), from the fonts' file names, and its files.
local known = {
  gyre("termes", {"ptm", "qtm", "txr", "ntxtlf", "ntxlf", "ntxosf", "ntxtosf"},
    {"ptm", "qtm", "txr", "txb", "txi", "ntx-"}),
  gyre("pagella", {"ppl", "pplx", "pplj", "qpl", "pxr", "zpltlf", "zpllf", "zplosf", "zpltosf"},
    {"ppl", "qpl", "pxr", "pxb", "pxi", "zpl-"}),
  gyre("heros", {"phv", "qhv"}),
  gyre("cursor", {"pcr", "qcr"}),
  gyre("bonum", {"pbk", "qbk"}),
  gyre("schola", {"pnc", "qcs", "fnc"}, {"pnc", "qcs"}),
  gyre("adventor", {"pag", "qag"}),
  {name = "XCharter", families = {"bch", "XCharter-TLF", "XCharter-LF", "XCharter-OsF", "XCharter-TOsF"},
    classes = {"bch", "XCharter"}, files = {regular = "XCharter-Roman", bold = "XCharter-Bold",
    italic = "XCharter-Italic", bolditalic = "XCharter-BoldItalic"}},
}
local by_family = {}
for _, font in ipairs(known) do
  for _, family in ipairs(font.families) do by_family[family] = font end
end
-- (the classes of Latin Modern's and Computer Modern's roman, for \textrm
-- and \textbf in a document whose text is in another role)
local roman_classes = {"-lmr", "-lmb", "-lmcsc", "cmr", "cmbx", "cmti", "cmsl", "cmcsc", "ecrm", "ecbx",
  "ecti", "ecsl", "eccc"}

local function installed(font)
  local file = font.files.regular .. ".otf"
  if kpse.find_file(file, "opentype fonts") then return true end
  log:warning(file .. " not found in TeX Live: the page shows Latin Modern for " .. font.name)
end

-- whether class starts with one of starts or has it after a hyphen, as in
-- selector
local function matches(class, starts)
  for _, start in ipairs(starts) do
    start = start:gsub("^%-", ""):gsub("%-", "%%-")
    if class:find("^" .. start) or class:find("%-" .. start) then return true end
  end
end

-- the page's fonts (from known) for roman, sans-serif, and typewriter text,
-- where the document's family (from tex8web-page.tex's build element) has
-- one; the role the text itself is in (\familydefault); and the other known
-- fonts whose classes the page has, from a family chosen in the text
-- (\fontfamily)
local function roles_of(context, document)
  local families = context.families or {}
  local roles = {body = "roman", others = {}}
  local chosen = {}
  for _, role in ipairs({"mono", "sans", "roman"}) do
    if families[role] and families[role] == families.body then roles.body = role end
    local font = by_family[families[role] or ""]
    if font and installed(font) then roles[role] = font end
    if font then chosen[font] = true end
  end
  local classes = {}
  document:traverse_elements(function(el)
    for class in (el:get_attribute("class") or ""):gmatch("%S+") do
      if dom.is_font_class(class) then classes[#classes + 1] = class end
    end
  end)
  for _, font in ipairs(known) do
    if not chosen[font] then
      for _, class in ipairs(classes) do
        if matches(class, font.classes) then
          if installed(font) then roles.others[#roles.others + 1] = font end
          break
        end
      end
    end
  end
  return roles
end

-- the fonts in roles: roman, sans, and mono, then the others
local function fonts_of(roles)
  local list = {}
  for _, role in ipairs({"roman", "sans", "mono"}) do list[#list + 1] = roles[role] end
  for _, font in ipairs(roles.others) do list[#list + 1] = font end
  return list
end

-- a CSS selector of the classes that start with one of starts or have it
-- after a hyphen
local function selector(starts)
  local each = {}
  for _, start in ipairs(starts) do
    each[#each + 1] = ('[class^="%s"], [class*="-%s"]'):format(start:gsub("^%-", ""), start:gsub("^%-", ""))
  end
  return table.concat(each, ", ")
end

-- a font of U+2009 and U+202F, blank and a sixth of an em wide: TeX's thin
-- space in a font whose quad is an em, as in TeX Gyre and XCharter (TeX
-- Gyre Cursor's own TFM files have a quad of 1.2em)
-- (fonts/make-thin-spaces.py)
local thin_space = "data:font/woff2;base64,d09GMgABAAAAAAE4AAoAAAAAAqAAAADvAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgbsRvkykiuzcxGMV5aDwbckGs/zXb/7ZqbvXxejMA0kw44vU5pg2Iq1OlcyeqmQ+9nI58IAcPMsQs7KF7j6/Mef1snxAfDiAdUiC8giK+Isk0AgtzGHwyt2mtGpKWodkpFG3IOHFOhmSk0HUFBxxIIjcQXGmihN4o943vdvAoAKxggaRoAGAi1ZkAQIwifZbMNTvgTAz3v3eEIEVQEBqAN/IgCAAnUAQdUEFAAANHcI4gIEFBMXLG0mbkyZF2vPV/PHX1PqCYrtcjoW/Z9UI9wav9inUVK33mClLrtCpaEc1tanGp3HrHBiBAAA"

-- each face of Latin Modern (css/tex8web.css) for U+2009 and U+202F, from
-- a font like thin_space, a sixth of the face's quad wide
-- (fonts/make-thin-spaces.py)
local latin_modern_thin_spaces = [[
@font-face { font-family: "Latin Modern Roman"; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAE4AAoAAAAAAqAAAADvAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgbsRvkykiuzcxGMV5aDwbckGs/zXb/7ZqbvXxejMA0kw44vU5pg2Iq1OlcyeqmQ+9nI58IAcPMsQs7KF7j6/Mef1snxAfDiAdUiC8giK+Isk0AgtzGHwyt2mtGpKWodkpFG3IOHFOhmSk0HUFBxxIIjcQXGmihN4o943vdvAoAKxggaRoAGAi1ZkAQIwifZbMNTvgTAz3v3eEIEVQEBqAN/IgCAAnUAQdUEFAAANHcI4gIEFBMXLG0mbkyZF2vPV/PHX1PqCYrtcjoW/Z9UI9wav9inUVK33mClLrtCpaEc1tanGp3HrHBiBAAA") format("woff2"); }
@font-face { font-family: "Latin Modern Roman"; font-weight: bold; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAE4AAoAAAAAAqAAAADwAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIALgps5xUJDcM45j4cG52CabiK5///3tznvTulUrNkMFSqBiQU0mp/jVNEByP4lZ0rj8/xLsfr8X1CCyVJlOKBzBe4+n71ncbnBscBYOKBRfpANNnkmy2DwJ4ymyJTZOWfoteQJor4DN5UnBak5wQaOna6YKfcYKpEa4lxxJ93+ZIAoIMpgsIEUCBQyYokQBD+PNfJ2fZjAP/BM54QQddAAGqAcRQBADSoARB0JaABAKC8CogjApqZoy61ELeuct1svX/px18V3qB4zOXDw8v9Q6nt45Iv+iUFfemGhT5tWSX04MGLex+keabsMAgA") format("woff2"); }
@font-face { font-family: "Latin Modern Roman"; font-style: italic; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAE8AAoAAAAAAqAAAAD1AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIALgfsJvwjiElRzK4Oq7roXU0fsWcTz////e/nOnv3+dJPwyhMA8mw4QGGHkH4xO7zea8teWB7H3BxJXwgEZ080/j5AlffADAy/2rWt1YA3eA4AEw8sEgfiCabfLNlENhTZlNkiqz8U1RN+ZCa+I3goYJcVkDPBcFA4YALDoQrYq7FaInHn/f7lwCgwBxBYwZoEOhkQxIgCF+QKS/rHCH8+fGECMoAAaiJ/0UAAANqAkFpAQMAAO2OgjgjAoaFMy69Ejc618Pe89X8ydeUuEHxmEtrPZTaPrk1folPowS33mAFl12h0gDLcJxUo/OYFU4cAQ==") format("woff2"); }
@font-face { font-family: "Latin Modern Roman"; font-weight: bold; font-style: italic; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAE8AAoAAAAAAqAAAADyAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIArgZsYyL2MDYHMzksi/34yh8Pw6tGlE02+38tNCRgmrytRCGxCIOTxFepKo9TGIlv3vt6qXAvYB0U4Q82xgKWz0keSN/+mpzGVzPeCeD67QbHAWDigUX6QDTZ5Jstg8CeMpsiU2Tln6LXkUyKeAcvFbAt7NGzARo6ViRYWXcwK9FaQhV/3p8AoIMZQWECFAhUciEJEITv5OY/09gAft7xhAi6BgJQB38VAQA0qAMEXQloAAAoTwbEAAHNyUBSi3hwuW6u3p/6k7cu+AbFYy5jlPRQavu41D7iVSuwS6e3YKdNrlRjUSSSTK11m+QOhAAAAA==") format("woff2"); }
@font-face { font-family: "Latin Modern Mono"; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAE0AAoAAAAAAqAAAADtAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIAngVO2S2iLkNvndvQ+DEEpxFFy1a9O4QUJCpEizAolArJvlZIlM0Wfeq2w1NZiW9NfhkqiIgovESb53UaXwLIfrvBcQCYeGCRPhBNNvlmyyCwp8ymyBRZ+afotZ1vTBGPwI2Kwymc6DkEDR2rumBVOcK4Eq0lhgF/3p8AoINxBIUxQIFAJTMkAYLw8Zdlgf/JvnEvwufF+whPiKBrIAC1zTCIAAAa1DYIuhLQAABQrgXEBgKaCRu61JQ4tp/rZt7tM9PeGLhB8ZjLs9Or04dS25eLknlDAZ51wwJPNlcRnDl15dQdap7JHYo=") format("woff2"); }
@font-face { font-family: "Latin Modern Sans"; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAE4AAoAAAAAAqAAAADvAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgbsRvkykiuzcxGMV5aDwbckGs/zXb/7ZqbvXxejMA0kw44vU5pg2Iq1OlcyeqmQ+9nI58IAcPMsQs7KF7j6/Mef1snxAfDiAdUiC8giK+Isk0AgtzGHwyt2mtGpKWodkpFG3IOHFOhmSk0HUFBxxIIjcQXGmihN4o943vdvAoAKxggaRoAGAi1ZkAQIwifZbMNTvgTAz3v3eEIEVQEBqAN/IgCAAnUAQdUEFAAANHcI4gIEFBMXLG0mbkyZF2vPV/PHX1PqCYrtcjoW/Z9UI9wav9inUVK33mClLrtCpaEc1tanGp3HrHBiBAAA") format("woff2"); }
@font-face { font-family: "Latin Modern Sans"; font-weight: bold; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAE4AAoAAAAAAqAAAADwAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIALgbsJnkYm4OZtEhjzPHLjZcJq/H8/9//fq5zdt+/hlGYBnINGx5TmGj4BJ/vd/pvCPcFrImdcEHG2MBSTvFA9us0/r6aMXSD4wAw8cAifSCabPLNlkFgT5lNkSmy8k/Ra0iMFPEb8FQB1xnF6LkCGjqOnODIu4GxEq0lVPHn/fqJAKCDMYLCCFAgUMmCJEAQvjnd+KfusgH8+bzxhAi6BgJQA/yrCACgQQ2AoCsBDQAA5cGAuICAZuLCSc3EXZTrZm141V9464JuUDzmUoT5odT2cal9gletQC6d3oKcNrlSjQjBWKLWuk1yB4cA") format("woff2"); }
@font-face { font-family: "Latin Modern Sans"; font-style: italic; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAE4AAoAAAAAAqAAAADvAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgbsRvkykiuzcxGMV5aDwbckGs/zXb/7ZqbvXxejMA0kw44vU5pg2Iq1OlcyeqmQ+9nI58IAcPMsQs7KF7j6/Mef1snxAfDiAdUiC8giK+Isk0AgtzGHwyt2mtGpKWodkpFG3IOHFOhmSk0HUFBxxIIjcQXGmihN4o943vdvAoAKxggaRoAGAi1ZkAQIwifZbMNTvgTAz3v3eEIEVQEBqAN/IgCAAnUAQdUEFAAANHcI4gIEFBMXLG0mbkyZF2vPV/PHX1PqCYrtcjoW/Z9UI9wav9inUVK33mClLrtCpaEc1tanGp3HrHBiBAAA") format("woff2"); }
@font-face { font-family: "Latin Modern Sans"; font-weight: bold; font-style: italic; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAE4AAoAAAAAAqAAAADwAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIALgbsJnkYm4OZtEhjzPHLjZcJq/H8/9//fq5zdt+/hlGYBnINGx5TmGj4BJ/vd/pvCPcFrImdcEHG2MBSTvFA9us0/r6aMXSD4wAw8cAifSCabPLNlkFgT5lNkSmy8k/Ra0iMFPEb8FQB1xnF6LkCGjqOnODIu4GxEq0lVPHn/fqJAKCDMYLCCFAgUMmCJEAQvjnd+KfusgH8+bzxhAi6BgJQA/yrCACgQQ2AoCsBDQAA5cGAuICAZuLCSc3EXZTrZm141V9464JuUDzmUoT5odT2cal9gletQC6d3oKcNrlSjQjBWKLWuk1yB4cA") format("woff2"); }
]]

-- a face's descriptors for a shape
local function descriptors(shape)
  return (shape:find("bold") and " font-weight: bold;" or "") .. (shape:find("italic") and " font-style: italic;" or "")
end

-- the stylesheet rules for those fonts: each font's faces (as WOFF2 cut
-- down by prerender.mjs, or else whole, M.originals), the roles' custom
-- properties (css/tex8web.css), the text's role, and tex4ht's classes for
-- each font, in its role (its htf files call Times monospace) or in its
-- own family. With the text in sans-serif, Latin Modern's roman classes are
-- set in roman.
local function font_css(roles)
  local css = {}
  local stacks = {roman = '"Latin Modern Roman", serif', sans = '"Latin Modern Sans", sans-serif',
    mono = '"Latin Modern Mono", monospace'}
  local function faces(font)
    for _, shape in ipairs(shapes) do
      local file = font.files[shape]
      css[#css + 1] = ('@font-face { font-family: "%s";%s src: url("fonts/%s.woff2") format("woff2"),'
        .. ' url("fonts/%s.otf") format("opentype"); }'):format(font.name, descriptors(shape), file, file)
    end
  end
  for _, role in ipairs({"roman", "sans", "mono"}) do
    local font = roles[role]
    if font then
      faces(font)
      css[#css + 1] = (':root { --tex8web-%s: "%s", %s; }'):format(role, font.name, stacks[role])
      css[#css + 1] = ("%s { font-family: var(--tex8web-%s); }"):format(selector(font.classes), role)
    end
  end
  for _, font in ipairs(roles.others) do
    faces(font)
    css[#css + 1] = ('%s { font-family: "%s"; }'):format(selector(font.classes), font.name)
  end
  if roles.body ~= "roman" then
    css[#css + 1] = ("html body { font-family: var(--tex8web-%s); }"):format(roles.body)
    css[#css + 1] = (".tex8web-listing-label { font-family: var(--tex8web-%s); }"):format(roles.body)
    css[#css + 1] = ("%s { font-family: var(--tex8web-roman); }"):format(selector(roman_classes))
  end
  return table.concat(css, "\n")
end

-- Each face of the page's fonts again for U+2009 and U+202F (\, in text),
-- which they have no glyph for or draw at another width than TeX's: in a
-- <noscript><style> after the stylesheet's link, as the later of two faces
-- is taken first where their unicode-ranges overlap (CSS Fonts 4), and in
-- data URIs, so the width is right before any font file arrives. With
-- scripts on, tex8web-head.js adds the same faces from their bytes. A face
-- in a stylesheet would load only at the first glyph lookup, and finish in
-- a later task, where each face's arrival restyles the whole page
-- (WebKit's CSSFontSelector::fontLoaded).
function M.thin_spaces(document, context)
  local css = {latin_modern_thin_spaces}
  for _, font in ipairs(fonts_of(context.roles)) do
    for _, shape in ipairs(shapes) do
      css[#css + 1] = ('@font-face { font-family: "%s";%s unicode-range: U+2009, U+202F; src: url("%s")'
        .. ' format("woff2"); }\n'):format(font.name, descriptors(shape), thin_space)
    end
  end
  local head = document:query_selector("head")[1]
  local noscript = head:create_element("noscript", {id = "tex8web-thin-spaces"})
  local style = noscript:create_element("style")
  style:add_child_node(style:create_text_node(table.concat(css)))
  noscript:add_child_node(style)
  head:add_child_node(noscript, head:query_selector("link[rel='stylesheet']")[1]:find_element_pos() + 1)
end

local function exists(path)
  return lfs.attributes(path) ~= nil
end

-- copies source to path and lists path among the page's files
function M.add(source, path)
  copy(source, path)
  Make:add_file(path)
end

-- the first line of tex8web's scripts, and the line before its rules in
-- the stylesheet
local license = "/*! tex8web | (c) 2026 Justin Li | MIT License */"

-- css without its comments, except those that start with /*!, such as a
-- font's license. A /* in a quoted string is not a comment.
function M.without_comments(css)
  local kept, i = {}, 1
  while true do
    local j = css:find("[\"'/]", i)
    if not j then break end
    local c = css:sub(j, j)
    if c ~= "/" then
      -- (the string ends at the next quote of its kind after j that no \
      -- escapes)
      local k = j + 1
      repeat
        local e = css:find("[\\" .. c .. "]", k)
        local escape = e and css:sub(e, e) == "\\"
        k = e and e + (escape and 2 or 1) or #css + 1
      until not escape
      kept[#kept + 1], i = css:sub(i, k - 1), k
    elseif css:sub(j + 1, j + 1) == "*" then
      local e = (select(2, css:find("*/", j + 2, true)) or #css) + 1
      kept[#kept + 1] = css:sub(i, css:sub(j + 2, j + 2) == "!" and e - 1 or j - 1)
      i = e
    else
      kept[#kept + 1], i = css:sub(i, j), j + 1
    end
  end
  kept[#kept + 1] = css:sub(i)
  return table.concat(kept)
end

-- writes tex8web's script source to path without its comments, and lists
-- path among the page's files. Only lines that start with // are removed,
-- as tex8web's scripts have no other comments. Such a line inside a
-- template literal would be removed too.
function M.add_script(source, path)
  local code = ("\n" .. assert(files.read(source))):gsub("\n[ \t]*//[^\n]*", "")
  local f = assert(io.open(path, "w"))
  f:write(license, code)
  f:close()
  Make:add_file(path)
end

-- the last value the stylesheet gives --tex8web-<name>, or nil
local function custom(css, name)
  local value
  local declarations = css:gsub("/%*.-%*/", "")
  local pattern = "%-%-tex8web%-" .. name:gsub("%-", "%%-") .. "%s*:%s*([^;}]-)%s*[;}]"
  for v in declarations:gmatch(pattern) do value = v end
  return value
end

-- the set of font files the page's text uses, with the text's regular
-- face, which the page's controls use. Faces of Latin Modern are found
-- from the rules that set the font: tex4ht's for its font classes
-- (.ec-lmbx-10 bold, .ec-lmro-10 oblique, which is the italic),
-- css/tex8web.css's for their families, headings, table of contents
-- entries (in the fonts tex8web-page.tex gives them in css), and literals,
-- and the browser's for other elements. A role or class of another font
-- (roles_of) gives that font's face.
function M.faces(document, css, roles)
  roles = roles or {body = "roman", others = {}}
  -- (each rule a face: what it sets of bold, italic, and family, where the
  -- family is mono or sans in Latin Modern, or system for the browser's
  -- monospace)
  local rules = {
    h1 = {bold = true}, h2 = {bold = true}, h3 = {bold = true}, h4 = {bold = true},
    h5 = {bold = true}, h6 = {bold = true}, b = {bold = true}, strong = {bold = true},
    em = {italic = true}, i = {italic = true}, cite = {italic = true},
    pre = {family = "system"}, code = {family = "system"}, tt = {family = "system"},
    kbd = {family = "system"}, samp = {family = "system"},
  }
  -- (css/tex8web.css's literals, by element and class as its rules give
  -- them, which set the document's typewriter font in place of the
  -- element's rule above; an inline listing inherits the text's font)
  local literal = {family = "mono", bold = false, italic = false}
  local literals = {code = {verb = literal, lstinline = {}}, pre = {verbatim = literal, boxedverbatim = literal},
    div = {verbatiminput = literal, listing = literal, listinginput = literal, verbatimtabinput = literal}}
  local classes = {titleHead = {bold = false}, id = {bold = true}, ["tex8web-toc-title"] = {bold = true}}
  -- (the face the stylesheet sets from --tex8web-<prefix>-weight, -style,
  -- and -family)
  local function font_of(prefix, default_weight)
    local family = custom(css, prefix .. "-family") or ""
    return {bold = (custom(css, prefix .. "-weight") or default_weight) == "bold",
      italic = (custom(css, prefix .. "-style") or "normal") == "italic",
      family = family:find("sans") and "sans" or family:find("mono") and "mono" or nil}
  end
  for _, level in ipairs({"part", "chapter", "section", "subsection", "subsubsection", "paragraph",
      "subparagraph"}) do
    local font = font_of(level, "bold")
    classes[level .. "Head"], classes["like" .. level .. "Head"] = font, font
  end
  classes.appendixHead = classes.chapterHead
  -- (a part's or chapter's label in its own font, with memoir, inside the
  -- heading's titlemark)
  local labels = {}
  for _, level in ipairs({"part", "chapter"}) do
    if custom(css, level .. "-label-weight") then labels[level .. "Head"] = font_of(level .. "-label", "bold") end
  end
  labels.appendixHead = labels.chapterHead
  -- (entries are bold without tocloft only for parts and chapters, as in
  -- css/tex8web.css)
  for _, level in ipairs({"part", "chapter", "section", "subsection", "subsubsection", "paragraph", "subparagraph"}) do
    local font = font_of("toc-" .. level, (level == "part" or level == "chapter") and "bold" or "normal")
    classes[level .. "Toc"], classes["like" .. level .. "Toc"] = font, font
  end
  classes.appendixToc = classes.chapterToc
  -- (a class at its own size, ec-lmr-10 or ptmr7t-x-x-120, or at the
  -- text's, ptmri7t- or ntx-Italic-tlf-t1-)
  local function read(class, rule)
    local face = classes[class] or {}
    for property, value in rule:gmatch("([%w-]+)%s*:%s*([^;}]+)") do
      if property == "font-weight" then face.bold = value:find("bold") ~= nil end
      if property == "font-style" then face.italic = (value:find("italic") or value:find("oblique")) ~= nil end
      if property == "font-family" and value:find("monospace") then face.family = "system" end
    end
    classes[class] = face
  end
  for class, rule in css:gmatch("%.([%w-]+%-%d[%w-]*)%s*(%b{})") do read(class, rule) end
  for class, rule in css:gmatch("%.([%w-]+%-)%s*(%b{})") do read(class, rule) end
  -- (css/tex8web.css's family rules, which come after tex4ht's)
  for class, face in pairs(classes) do
    if class:find("%-lmtt") or class:find("^cmtt%-") or class:find("^ectt%-") then face.family = "mono"
    elseif class:find("%-lmss") or class:find("^cmss") or class:find("^ecss") then face.family = "sans"
    elseif class:find("^ptmr7t%-") then face.family = nil end
  end
  -- (the role of a class: a role's font, or another font set in roman, as
  -- in font_css)
  local function role_of(class)
    for _, role in ipairs({"roman", "sans", "mono"}) do
      if roles[role] and matches(class, roles[role].classes) then return role end
    end
    for _, font in ipairs(roles.others) do
      if matches(class, font.classes) then return "roman", font end
    end
    if roles.body ~= "roman" and matches(class, roman_classes) then return "roman" end
  end
  local function file(face)
    if face.family == "system" then return end
    local shape = face.bold and (face.italic and "bolditalic" or "bold") or face.italic and "italic" or "regular"
    local font = not face.family and face.font or roles[face.family or "roman"]
    if font then return font.files[shape] .. ".woff2" end
    if face.family == "mono" then return "lmmono10-regular.woff2" end
    if face.family == "sans" then return "lmsans10-" .. shape:gsub("italic", "oblique") .. ".woff2" end
    return "lmroman10-" .. shape .. ".woff2"
  end
  local body = {family = roles.body ~= "roman" and roles.body or nil}
  local used = {[file(body)] = true}
  -- (the text of each element except scripts, styles, and the math, which
  -- MathJax sets in its fonts)
  local function walk(el, inherited)
    local face = {}
    for key, value in pairs(inherited) do face[key] = value end
    local function apply(rule)
      for key, value in pairs(rule or {}) do face[key] = value end
    end
    local name = el:get_element_name()
    local own = rules[name]
    for class in (el:get_attribute("class") or ""):gmatch("%S+") do
      own = (literals[name] or {})[class] or own
    end
    apply(own)
    for class in (el:get_attribute("class") or ""):gmatch("%S+") do
      if class:find("^mathjax%-") then return end
      apply(classes[class])
      if class == "titlemark" and face.label then
        face.family, face.font = nil, nil
        apply(face.label)
      end
      face.label = labels[class] or face.label
      -- (moreverb's line numbers, in roman, and a document's labels, in
      -- the text's font: css/tex8web.css and font_css)
      if class == "tex8web-listing-number" then face.family, face.font = nil, nil end
      if class == "tex8web-listing-label" then face.family, face.font = body.family, nil end
      local role, font = role_of(class)
      if role then face.family, face.font = role ~= "roman" and role or nil, font end
    end
    for _, child in ipairs(el:get_children()) do
      if child:is_element() and not ({script = true, style = true})[child:get_element_name()] then
        walk(child, face)
      elseif child:is_text() and child:get_text():find("%S") and file(face) then
        used[file(face)] = true
      end
    end
  end
  walk(document:query_selector("body")[1], body)
  return used
end

-- copies the fonts, and the pictures the page references relative to the
-- document (\includegraphics), unless tex4ht made them. The faces the text
-- uses (M.faces) are listed for tex8web-fonts.js to preload (see "Preloaded
-- fonts" in CONTRIBUTING.md).
function M.copy(document, context)
  local function add_font(font)
    M.add(context.root .. "/fonts/" .. font, context.dir .. "/fonts/" .. font)
  end
  for _, font in ipairs(fonts) do add_font(font) end
  -- (the fonts' copyright, licenses, and changes, which the licenses
  -- require with each copy)
  add_font("LICENSE.txt")
  local roles = roles_of(context, document)
  context.roles = roles
  local faces = M.faces(document, assert(files.read(context.dir .. "/" .. context.input .. ".css")), roles)
  local sans = false
  for font in pairs(faces) do sans = sans or font:find("^lmsans10%-") ~= nil end
  if sans then
    for _, font in ipairs(sans_fonts) do add_font(font) end
  end
  local preloaded = {}
  local function preload(font)
    if faces[font] then preloaded[#preloaded + 1] = "fonts/" .. font end
  end
  for _, font in ipairs(fonts) do preload(font) end
  if sans then
    for _, font in ipairs(sans_fonts) do preload(font) end
  end
  for _, font in ipairs(prerender.available(context) and fonts_of(roles) or {}) do
    for _, shape in ipairs(shapes) do preload(font.files[shape] .. ".woff2") end
  end
  if #preloaded > 0 then
    document:query_selector("script#tex8web-fonts")[1]
      :set_attribute("data-fonts", table.concat(preloaded, " "))
  end
  local converted = {}
  for _, img in ipairs(document:query_selector("img")) do
    local src = img:get_attribute("src") or ""
    local file, page = img:get_attribute("data-tex8web-file"), img:get_attribute("data-tex8web-page")
    if file then
      img:set_attribute("data-tex8web-file", nil)
      img:set_attribute("data-tex8web-page", nil)
      M.convert(file, page, img, context, converted)
    elseif src ~= "" and not src:match("^%a+:") and exists(src)
        and (M.leaves(src) or not exists(context.dir .. "/" .. src)) then
      local inside = M.inside(src)
      img:set_attribute("src", inside)
      M.add(src, context.dir .. "/" .. inside)
    end
  end
end

-- the picture's path without ./ and dir/.., as a list of its parts
local function parts_of(path)
  local parts = {}
  for part in path:gmatch("[^/]+") do
    if part == ".." and #parts > 0 and parts[#parts] ~= ".." then
      table.remove(parts)
    elseif part ~= "." then
      parts[#parts + 1] = part
    end
  end
  return parts
end

-- whether a picture named by path, relative to the document's folder,
-- lies outside that folder
function M.leaves(path)
  return path:find("^/") ~= nil or parts_of(path)[1] == ".."
end

-- whether an entry of the .lg names a picture outside the document's
-- folder, by the extensions of html4.4ht's pictures and of the conversions.
-- Other entries, such as \Configure{AddCss} and \AddFontFace files
-- (html4.4ht) and embedfile.4ht's files, stay with make4ht. make4ht joins
-- the entry's name to the build directory builddir ("" for none) when the
-- file is found there, and a ../ name joined so still leaves the folder.
local picture_extensions = {png = true, jpg = true, jpeg = true, gif = true, svg = true, pdf = true, eps = true}
function M.lg_leaves(filename, builddir)
  if not picture_extensions[(filename:match("%.([^./]+)$") or ""):lower()] then return false end
  local prefix = builddir ~= "" and builddir .. "/"
  if prefix and filename:sub(1, #prefix) == prefix then filename = filename:sub(#prefix + 1) end
  return M.leaves(filename)
end

-- the name inside the page's folder for a picture the page names by path,
-- relative to the document's folder. A picture outside that folder goes
-- in a folder of tex8web-pictures/ named by a hash of its path, so that two
-- pictures never share a name and no folder of the writer's shows in it.
function M.inside(path)
  local parts = parts_of(path)
  if not M.leaves(path) then return table.concat(parts, "/") end
  local hash = md5.sumhexa((path:find("^/") and "/" or "") .. table.concat(parts, "/")):sub(1, 8)
  return "tex8web-pictures/" .. hash .. "/" .. parts[#parts]
end

-- the width and height in pixels of the PNG at path, from its header
local function png_size(path)
  local f = assert(io.open(path, "rb"))
  local header = f:read(24)
  f:close()
  return string.unpack(">I4I4", header, 17)
end

-- Ghostscript's options that crop file to the part TeX places: for a PDF,
-- its CropBox; for an EPS shown as an <img> (M.convert, without bbox),
-- its BoundingBox, as html4.4ht crops it; and for PostScript in a picture,
-- a page the size of bbox ("llx lly urx ury", TeX's bounding box of it),
-- moved to its corner. -dEPSCrop works only on a file whose first line
-- names EPSF, which MetaPost's "%!PS" does not, and it reads no bounding
-- box given in TeX or at the file's end.
local function crop_options(file, bbox)
  if file:lower():find("%.pdf$") then return "-dUseCropBox" end
  if not bbox then return "-dEPSCrop" end
  local llx, lly, urx, ury = bbox:match("^(%-?[%d.]+) (%-?[%d.]+) (%-?[%d.]+) (%-?[%d.]+)$")
  llx, lly, urx, ury = tonumber(llx), tonumber(lly), tonumber(urx), tonumber(ury)
  if not (llx and urx > llx and ury > lly) then return "-dUseCropBox" end
  return ("-dDEVICEWIDTHPOINTS=%s -dDEVICEHEIGHTPOINTS=%s -dFIXEDMEDIA -c '<</Install {%s %s translate}>> setpagedevice' -f")
    :format(urx - llx, ury - lly, -llx, -lly)
end

-- converts page page of the PDF or EPS picture src into a PNG in the
-- build directory, at 300 dpi, with the crop options of html4.4ht's
-- PdfConvert and EpsConvert, and points img at it. html4.4ht spells the PDF
-- one -dusecropbox, which Ghostscript ignores: it is -dUseCropBox here.
-- Ghostscript runs from the document's folder, and the PNG is written in
-- the build directory (context.dir), never beside the picture: the source
-- may be read-only. A picture that is not found from the document's
-- folder, such as one in TeX Live, is looked up in kpathsea.
-- A picture whose bounding box TeX could not read carries the size asked
-- for (data-tex8web-size: a width and a height as shares of the text
-- width, - for none, a scale, and the factor of the \scalebox or
-- \resizebox around it if any, between commas), which is applied to the
-- PNG's size.
-- converted holds, for each PNG of the page already tried, whether its
-- conversion worked, so that a failed one is tried and reported once. A
-- PNG left by an earlier build, newer than its picture, is kept, as
-- html4.4ht kept it.
-- The PNG has a white background (png16m, where html4.4ht has pngalpha),
-- as the picture has on the PDF's page, so that its lines show in dark
-- mode too. A page that is not a whole number
-- (graphicx's page=, which goes into the command and the PNG's name) is
-- page 1, with a warning.
function M.convert(src, page, img, context, converted)
  local file = exists(src) and src or kpse.find_file(src, "graphic/figure") or src
  if not page:match("^%d+$") then
    log:warning("page " .. page .. " of " .. file .. " is not a whole number; page 1 is shown")
    page = "1"
  end
  -- (the name keeps the picture's extension: plot.pdf and plot.eps, or
  -- fig.pdf and the writer's own fig-1.png, never share a PNG)
  local png = M.inside(file) .. "-" .. page .. ".png"
  local path = context.dir .. "/" .. png
  img:set_attribute("src", png)
  local size = img:get_attribute("data-tex8web-size")
  img:set_attribute("data-tex8web-size", nil)
  if converted[path] == nil then
    converted[path] = M.convert_file(file, page, path, png, crop_options(file))
    -- (after the conversion: Make:add_file copies the file at once)
    if converted[path] then Make:add_file(path) end
  end
  if converted[path] and size then M.size(img, path, size, context) end
  -- (a picture that loads only near the screen, such as a later page of
  -- pdfpages: its height before it loads, from the PNG's aspect, so that
  -- the text below does not move when it loads. auto keeps the PNG's own
  -- aspect once loaded.)
  if converted[path] and img:get_attribute("loading") == "lazy" then
    local px, py = png_size(path)
    dom.add_style(img, ("aspect-ratio:auto %d / %d"):format(px, py))
  end
end

-- page page of the picture src as a data: URI, for an SVG that dvisvgm
-- draws, which is shown through an <img> and so loads no other file. A
-- PDF is converted as in M.convert. Other PostScript is cropped to bbox,
-- TeX's bounding box of it ("llx lly urx ury", in bp), which sizes its
-- <image> (tex8web-text.tex), and its PNG's name holds a hash of the
-- crop, so that a PNG cropped otherwise, by an earlier build or for
-- another bb=, is not reused.
local types = {png = "image/png", jpg = "image/jpeg", jpeg = "image/jpeg", gif = "image/gif", svg = "image/svg+xml"}
function M.data_uri(src, page, context, bbox)
  local file = exists(src) and src or kpse.find_file(src, "graphic/figure") or src
  local ext = (file:match("%.([^./]+)$") or ""):lower()
  if not types[ext] then
    local crop = crop_options(file, bbox)
    local png = M.inside(file) .. "-" .. page
      .. (ext == "pdf" and "" or "-" .. md5.sumhexa(crop):sub(1, 8)) .. ".png"
    if not M.convert_file(file, page, context.dir .. "/" .. png, png, crop) then return "" end
    file, ext = context.dir .. "/" .. png, "png"
  end
  local f = io.open(file, "rb")
  local data = f and f:read("*a")
  if f then f:close() end
  if not data then
    log:error(src .. " is missing: its picture is empty")
    return ""
  end
  return "data:" .. types[ext] .. ";base64," .. mime.b64(data)
end

-- runs Ghostscript on page page of file into path, with the options crop
-- (crop_options), unless the PNG there is newer than the picture; false
-- when the conversion failed
function M.convert_file(file, page, path, png, crop)
  local made, source = lfs.attributes(path), lfs.attributes(file)
  if not (made and made.size > 0 and source and made.modification >= source.modification) then
    -- (the crop last, just before the file, as -c runs its code at once,
    -- which sets up the device)
    local command = ("mkdir -p %s && rungs -q -dNOPAUSE -dBATCH -sDEVICE=png16m -r300 "
      .. "-dFirstPage=%s -dLastPage=%s -sOutputFile=%s %s %s"):format(files.quote(path:match("^(.*)/")),
      page, page, files.quote(path), crop, files.quote(file))
    -- (removed first, so that a failed run never leaves an earlier PNG.
    -- texlua's os.execute returns the exit status, not Lua 5.3's true.)
    os.remove(path)
    if os.execute(command) ~= 0 or not exists(path) then
      os.remove(path)
      log:error("Ghostscript could not convert " .. file .. " to " .. png)
      return false
    end
  end
  return true
end

-- sets img's width from size, the width and height shares and the scale
-- that TeX asked for and the factor of the boxes around the picture, and
-- from the natural size of the PNG at path, made at 300 dpi. Both shares
-- come only with keepaspectratio.
function M.size(img, path, size, context)
  local width, height, scale, factor = size:match("^([^,]+),([^,]+),([^,]+),?([^,]*)$")
  local px, py = png_size(path)
  local natural = px / 300 * 72.27 / context.textwidth
  local aspect = px / py
  width, height = tonumber(width), tonumber(height)
  local shown
  if width and height then shown = math.min(width, height * aspect)
  elseif height then shown = height * aspect
  elseif width then shown = width
  -- (in the PDF, a negative scale mirrors the picture at the size of its absolute value)
  else shown = natural * math.abs(tonumber(scale) or 1) end
  shown = shown * (tonumber(factor) or 1)
  dom.add_style(img, ("width:calc(var(--tex8web-textwidth) * %.4f)"):format(shown))
end

-- copies the fonts of context.roles (set in M.copy) whole from TeX Live,
-- and tex8web's math fonts (tex8web.js), for a page whose fonts
-- prerender.mjs did not cut down
function M.originals(context)
  for _, name in ipairs(math_fonts) do
    M.add(context.root .. "/fonts/" .. name, context.dir .. "/fonts/" .. name)
  end
  for _, font in ipairs(fonts_of(context.roles)) do
    for _, shape in ipairs(shapes) do
      local file = font.files[shape] .. ".otf"
      M.add(kpse.find_file(file, "opentype fonts"), context.dir .. "/fonts/" .. file)
    end
  end
end

-- removes the cut-down TeX Live faces, which M.copy lists for preloading
-- and prerender.mjs writes, from the list; without prerendering, the page
-- uses the whole fonts
function M.drop_preloads(filename, roles)
  local gone = {}
  for _, font in ipairs(fonts_of(roles)) do
    for _, shape in ipairs(shapes) do gone["fonts/" .. font.files[shape] .. ".woff2"] = true end
  end
  local html = assert(files.read(filename))
  html = html:gsub("<script data%-fonts='([^']*)'", function(list)
    local kept = {}
    for href in list:gmatch("%S+") do
      if not gone[href] then kept[#kept + 1] = href end
    end
    return "<script data-fonts='" .. table.concat(kept, " ") .. "'"
  end)
  local f = assert(io.open(filename, "w"))
  f:write(html)
  f:close()
end

-- tex4ht draws rules (\hline, \fbox, a table's | columns) in black. They
-- are set in the text's color instead, so they show in dark mode.
function M.rules_in_text_color(css)
  return (css:gsub("border[%w-]*%s*:[^;{}]*", function(declaration)
    return (declaration:gsub("%f[%w]black%f[%W]", "currentColor"))
  end))
end

-- tex4ht's colors, in its stylesheet (\colorbox, \fcolorbox, soul's
-- highlights) and in style attributes (\textcolor, listings), at another
-- lightness in dark mode (css/tex8web.css's --tex8web-dark-*); black text
-- and rules in the text's color. (Without xcolor, tex4ht writes rgb(r,g,b):
-- html4.4ht's \Configure{HColor:rgb} and its gray and cmyk ones.)
local kinds = {color = true, background = true, border = true}
local black = {color = "var(--tex8web-text)", border = "currentColor"}
function M.colors_in_dark_mode(css)
  return (css:gsub("%f[%w-]([%a-]+)(%s*:%s*)([^;{}]*)", function(property, colon, value)
    local kind = property:match("^%a+")
    if not kinds[kind] or value:find("light-dark", 1, true) then return end
    value = value:gsub("rgb%((%d+),(%d+),(%d+)%)", function(r, g, b)
      return ("#%02X%02X%02X"):format(r, g, b)
    end)
    return property .. colon .. value:gsub("#%x%x%x%x%x%x%f[^%w]", function(hex)
      if hex == "#000000" and black[kind] then return black[kind] end
      return ("light-dark(%s, oklch(from %s var(--tex8web-dark-%s) c h))"):format(hex, hex, kind)
    end)
  end))
end

function M.inline_colors(document)
  for _, el in ipairs(document:query_selector("[style]")) do
    el:set_attribute("style", M.colors_in_dark_mode(el:get_attribute("style")))
  end
end

-- the last value the stylesheet gives --tex8web-<name>, in ems or rems,
-- and its unit, or nil with a warning
local function ems(css, name, without)
  local value = custom(css, name)
  local n, unit = (value or ""):match("^([%d.]+)(r?em)%f[^%w]")
  if not n then
    log:warning("--tex8web-" .. name .. " is " .. (value or "not set") .. ", not a length in em "
      .. "or rem: " .. (without or "every screen gets the narrow layout"))
  end
  return tonumber(n), unit
end

-- css/tex8web.css's @media (--tex8web-wide): a screen with room for the
-- text (--tex8web-textwidth, which tex8web-page.tex sets and a config may
-- set again) and, on each side, a column (--tex8web-margin) with a gap
-- (--tex8web-gap) on either side of it. Media queries cannot read custom
-- properties, so the query is written here. A media query's em is the
-- browser's default font size, which equals a rem and an em of the text.
-- With \WebLikePDF, an em of the text is that times --tex8web-pdf-scale.
-- Without the lengths, no screen is wide (the query is 10000em), and the
-- narrow layout is used at any width. @media (--tex8web-phone): a screen
-- narrower than the text, the body's side padding (twice --tex8web-gutter),
-- and a classic scrollbar (up to 1.25em), where a multicols block is one
-- column. The query's width counts such a scrollbar, and the body's does
-- not, so without it a block would lose a column beside the scrollbar.
-- Without the text width or the padding, no screen is a phone's.
function M.wide_screens(css)
  local width, unit = ems(css, "textwidth")
  local margin, gap = ems(css, "margin"), ems(css, "gap")
  local gutter, gutter_unit = ems(css, "gutter", "no screen gets a phone's layout")
  local scale = tonumber((custom(css, "pdf-scale") or ""):match("^([%d.]+)%f[^%w.]"))
  if width and unit == "em" and scale then width = width * scale end
  if gutter and gutter_unit == "em" and scale then gutter = gutter * scale end
  local query = string.format("(min-width: %.2fem)",
    width and margin and gap and width + 2 * (margin + 2 * gap) or 10000)
  local phone = string.format("(width < %.2fem)", width and gutter and width + 2 * gutter + 1.25 or 0)
  return (css:gsub("%(%-%-tex8web%-wide%)", query):gsub("%(%-%-tex8web%-phone%)", phone))
end

-- html4.4ht's rules for paragraphs and blocks in an <li>, which space and
-- indent them unlike LaTeX, limited to lists other than tex8web's
-- (tex8web-text.tex), such as paralist's
function M.other_lists(css)
  return (css:gsub("[^\n]+", function(line)
    local selectors, rule = line:match("^(li [^{]-)%s*({.*)$")
    if not selectors then return end
    return selectors:gsub("[^,]+", function(selector)
      return (selector:gsub("%s+$", "")) .. ":not(.tex8web-list *)"
    end) .. " " .. rule
  end))
end

-- adds tex4ht's rules for the fonts whose class keeps the size in the
-- name, such as ts1-lmbx10- for the bold Latin Modern TS1 font. Their
-- file, ts1-.htf, gives the face for the name without the size,
-- ts1-lmbx, and t4ht matches that only to a class it splits into name and
-- size, such as ec-lmbx-10. Without the rule, a TS1 symbol in bold or
-- italic text is regular and upright. A magnified font's class ends in
-- its magnification, as ts1-lmbx10-x-x-109 in an 11pt document. The
-- rules go before the mark of css/tex8web.css, with tex4ht's.
function M.unsized_fonts(context)
  local log = assert(files.read(context.dir .. "/" .. context.input .. ".lg"))
  local faces, rules, seen = {}, {}, {}
  for name, rule in log:gmatch("htfcss:%s*(%S+)%s+([^\n]-)%s*\n") do faces[name] = rule end
  for name, mag in log:gmatch('Font%("([^"]-%d)","","[^"]*","(%d+)"%)') do
    local rule = not faces[name] and faces[(name:gsub("%d+$", ""))]
    local class = name .. "-" .. (mag == "100" and "" or "x-x-" .. mag)
    if rule and not seen[class] then
      seen[class] = true
      rules[#rules + 1] = (".%s{%s}\n"):format(class, rule)
    end
  end
  if #rules == 0 then return end
  local path = context.dir .. "/" .. context.input .. ".css"
  local css = assert(files.read(path))
  local i = assert(css:find("/* tex8web.css */", 1, true))
  local f = assert(io.open(path, "w"))
  f:write(css:sub(1, i - 1), table.concat(rules), css:sub(i))
  f:close()
end

-- inserts css/tex8web.css and the font rules where tex8web-core.tex marks
-- their place in the document's stylesheet, then adjusts the colors and the
-- wide-screen query, and removes the comments but tex8web's license line
function M.stylesheet(context)
  local path = context.dir .. "/" .. context.input .. ".css"
  local css = assert(files.read(path))
  local i, j = assert(css:find("/* tex8web.css */", 1, true))
  css = M.other_lists(css:sub(1, i - 1)) .. license .. "\n"
    .. assert(files.read(context.root .. "/css/tex8web.css")) .. font_css(context.roles) .. css:sub(j + 1)
  local f = assert(io.open(path, "w"))
  f:write(M.without_comments(M.wide_screens(M.colors_in_dark_mode(M.rules_in_text_color(css)))))
  f:close()
end

return M
