-- MathJax is not given the preamble, so the definitions of the macros the
-- math uses go in a hidden element as text, which tex8web.js gives MathJax
-- before it typesets. Nothing else of the source is published. See "Macros
-- in math" in CONTRIBUTING.md.
local dom = require "tex8web.dom"
local preamble = require "tex8web.preamble"
local source = require "tex8web.source"

local log = logging.new("tex8web")

local M = {}

-- macros of common packages that MathJax lacks (the document's definitions
-- take precedence)
local fallbacks = {
  -- (\webbm marks bm's \bm, which sets a letter alone, where \boldsymbol
  -- may be amsbsy's, which boxes it: tex8web.js, addBm)
  ["\\bm"] = "\\newcommand{\\bm}[1]{\\webbm\\boldsymbol{#1}}",
  ["\\qedhere"] = "\\newcommand{\\qedhere}{}",
  -- (LaTeX's, in the units siunitx prints. siunitx's \degree reaches
  -- MathJax as \TextOrMath{°}{{}^{\circ}} under pdfTeX, and in math the PDF
  -- has the second. MathJax sets ° as a small ring accent.)
  ["\\TextOrMath"] = "\\newcommand{\\TextOrMath}[2]{#2}",
  ["\\ensuremath"] = "\\newcommand{\\ensuremath}[1]{#1}",
  -- (xfrac's, as \nicefrac from MathJax's units extension, which
  -- tex8web-math.tex loads with xfrac)
  ["\\sfrac"] = "\\newcommand{\\sfrac}[3][]{\\nicefrac{#2}{#3}}",
  -- (LaTeX's \rlap{$\displaystyle #1$}, in latex.ltx. MathJax's \rlap
  -- takes math in math, so the dollar signs would be drawn.)
  ["\\lefteqn"] = "\\newcommand{\\lefteqn}[1]{\\rlap{\\displaystyle #1}}",
  -- (amsmath's page breaks, which a page does not have)
  ["\\displaybreak"] = "\\newcommand{\\displaybreak}[1][]{}",
  ["\\allowdisplaybreaks"] = "\\newcommand{\\allowdisplaybreaks}[1][]{}",
  -- LaTeX's text commands, which it also sets in math. MathJax expands these
  -- in \text too (textmacros), so each body is valid in text and in math. A
  -- script is math in \(...\), which textmacros reads in text, and which
  -- are empty in math. The script goes on an empty base in a group, as
  -- after V_{0} a bare _ is a double subscript.
  ["\\enskip"] = "\\newcommand{\\enskip}{\\enspace}",
  -- (amsmath's and LaTeX's, as \medmuskip and \thickmuskip)
  ["\\medspace"] = "\\newcommand{\\medspace}{\\:}",
  ["\\thickspace"] = "\\newcommand{\\thickspace}{\\;}",
  ["\\textsubscript"] = "\\def\\({}\\def\\){}\\newcommand{\\textsubscript}[1]{{\\({}_{\\text{#1}}\\)}}",
  ["\\textsuperscript"] = "\\def\\({}\\def\\){}\\newcommand{\\textsuperscript}[1]{{\\({}^{\\text{#1}}\\)}}",
  ["\\emph"] = "\\newcommand{\\emph}[1]{\\textit{#1}}",
  ["\\textsl"] = "\\newcommand{\\textsl}[1]{\\textit{#1}}",
  ["\\textsc"] = "\\newcommand{\\textsc}[1]{\\textup{#1}}",
  ["\\textmd"] = "\\newcommand{\\textmd}[1]{\\textup{#1}}",
  -- (counters mean nothing to MathJax)
  ["\\setcounter"] = "\\newcommand{\\setcounter}[2]{}",
  ["\\addtocounter"] = "\\newcommand{\\addtocounter}[2]{}",
  ["\\stepcounter"] = "\\newcommand{\\stepcounter}[1]{}",
  ["\\refstepcounter"] = "\\newcommand{\\refstepcounter}[1]{}",
}
-- amsmath's matrices as the macro pairs that \begin and \end run, such as
-- \bmatrix ... \endbmatrix, which MathJax has only as environments. MathJax
-- puts a macro's text in place of its name before it reads on (Macro and
-- ParseUtil.addArgs, NewcommandMethods), so a \begin may open in one macro
-- and close in another. (Not \pmatrix and \matrix, which MathJax has with
-- braces, as in plain TeX.) Keep the names the same as those that
-- tex8web-hooks.sty checks for \web@envpairs, the pairs that
-- tex8web-math.tex walks as environments.
for _, env in ipairs {"bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "smallmatrix"} do
  fallbacks["\\" .. env] = "\\newcommand{\\" .. env .. "}{\\begin{" .. env .. "}}"
  fallbacks["\\end" .. env] = "\\newcommand{\\end" .. env .. "}{\\end{" .. env .. "}}"
end

-- The math's colors that MathJax would get wrong (see "Macros in math" in
-- CONTRIBUTING.md) are given as \definecolor lines, from the values
-- tex8web-page.tex writes as "name v,v,v;", in the color's xcolor model:
-- gray (one value), rgb (three), or cmyk (four). css holds MathJax's
-- values; a name whose xcolor value is the same is left out.
local css = {red = "FF0000", blue = "0000FF", cyan = "00FFFF", magenta = "FF00FF",
  yellow = "FFFF00", black = "000000", white = "FFFFFF", gray = "808080"}

-- conversions as in xcolor: each value held to 0 to 1, and rgb to cmyk
-- with xcolor's default undercolor removal and black generation
-- (\adjustUCRBG)
local function clamp(x)
  return math.max(0, math.min(1, x))
end

local function rgb(color)
  if #color == 1 then return {clamp(color[1]), clamp(color[1]), clamp(color[1])} end
  if #color == 3 then return color end
  local k = color[4]
  return {1 - clamp(color[1] + k), 1 - clamp(color[2] + k), 1 - clamp(color[3] + k)}
end

local function convert(color, n)
  if #color == n then return color end
  if n == 3 then return rgb(color) end
  if #color == 1 then return {0, 0, 0, clamp(1 - color[1])} end
  local c, m, y = clamp(1 - color[1]), clamp(1 - color[2]), clamp(1 - color[3])
  local k = math.min(c, m, y)
  return {c - k, m - k, y - k, k}
end

-- (xcolor takes a cmyk color's complement through cmy)
local function complement(color)
  if #color == 4 then return convert(complement(rgb(color)), 4) end
  local flipped = {}
  for i, x in ipairs(color) do flipped[i] = clamp(1 - x) end
  return flipped
end

-- the unrounded {r, g, b} of an xcolor expression, or nil for an unknown
-- name. name!p!name!p!name mixes from the left, and a last p alone mixes
-- with white. A minus before a name takes its complement; before the first
-- name, the complement of the result. As in xcolor, a mix is in the first
-- color's model, or in the second's if the first is gray or its share is
-- 0, and a share of 100 keeps the first color. A share outside 0 to 100
-- extrapolates: values are held to 0 to 1 only on conversion.
local function evaluate(expression, known)
  local parts = {}
  for part in (expression .. "!"):gmatch("(.-)!") do parts[#parts + 1] = part end
  local minuses, name = parts[1]:match("^(-*)(.*)")
  local color, flip = known[name], #minuses % 2 == 1
  for i = 2, #parts, 2 do
    local share = tonumber(parts[i])
    local other = {1}
    if parts[i + 1] then
      minuses, name = parts[i + 1]:match("^(-*)(.*)")
      other = known[name]
      if other and #minuses % 2 == 1 then other = complement(other) end
    end
    if not (color and share and other) then return end
    if share == 0 then
      color = other
    elseif share ~= 100 then
      if #color == 1 then color = convert(color, #other) else other = convert(other, #color) end
      local mixed = {}
      for c = 1, #color do mixed[c] = (share * color[c] + (100 - share) * other[c]) / 100 end
      color = mixed
    end
  end
  if color and flip then color = complement(color) end
  return color and rgb(color)
end

-- as xcolor rounds a fraction to a byte, in TeX's units of 1/65536
local function byte(fraction)
  local scaled = math.floor(fraction * 65536 + 0.5)
  return math.max(0, math.min(255, math.floor(scaled * 255 / 65536 + 0.5)))
end

-- \definecolor lines for the colors the math may name. Every word in braces
-- is tried, so a color passed through a macro's argument is found too.
local function color_definitions(texts, values_text)
  local known = {}
  for name, values in values_text:gmatch("([^;]-)%s+([^;%s]+);") do
    local color = {}
    for value in values:gmatch("[^,]+") do color[#color + 1] = tonumber(value) end
    known[name] = color
  end
  local names = {}
  for _, text in ipairs(texts) do
    for name in text:gmatch("{([^{}]*)}") do names[name] = true end
  end
  local defs = {}
  for name in pairs(names) do
    local color = evaluate(name, known)
    if color then
      local r, g, b = byte(color[1]), byte(color[2]), byte(color[3])
      if css[name] ~= string.format("%02X%02X%02X", r, g, b) then
        defs[#defs + 1] = string.format("\\definecolor{%s}{RGB}{%d,%d,%d}", name, r, g, b)
      end
    end
  end
  table.sort(defs)
  return defs
end

-- pdfTeX's primitives that tex8web-hooks.sty makes do nothing in DVI mode,
-- each with its keywords and end as there, where \web@pdf@skip explains
-- them. A keyword's action: "-" none, "." or "s" the end, "n" a number,
-- "N" a number that ends, "d" a dimen, "g" a general text, "G" a general
-- text that ends, "k" the keywords in `after` instead. A target, after
-- which only the keywords of the fourth entry come: "t" a general text,
-- "m" a number, "q" a number and a general text. After "e" (newwindow) and
-- "u" (user, a general text) come those of the fifth. "r" (a goto's struct)
-- takes num and a number, name and a general text, or a general text. The
-- end: "g" a general text, "n" a number, "d" a dimen, "s" a glue. A number before the
-- keywords (\pdfcolorstack) or a font is given as "n" or "f" third. A
-- keyword matches in either case, as in pdfTeX. Removed with their
-- arguments from the definitions and the math MathJax gets, which would show
-- them in red.
local rule = "width=d height=d depth=d "
local action = "attr=g user=u goto=- thread=- file=g struct=r page=q num=m name=t "
local window = "newwindow=e nonewwindow=e "
local after = {xyz = "zoom=N", fitr = rule}
local primitives = {
  pdfliteral = {"shipout=- direct=- page=-", "g"}, pdfmapfile = {"", "g"}, pdfmapline = {"", "g"},
  pdfsetmatrix = {"", "g"}, pdfnames = {"", "g"}, pdfspacefont = {"", "g"},
  pdffontattr = {"", "g", "f"}, pdfincludechars = {"", "g", "f"}, pdfnobuiltintounicode = {"", "", "f"},
  pdfximage = {rule .. "attr=g page=n named=g colorspace=n mediabox=- cropbox=- bleedbox=- trimbox=- artbox=-", "g"},
  pdfobj = {"reserveobjnum=s useobjnum=n stream=- attr=g file=-", "g"},
  pdfannot = {rule .. "reserveobjnum=s useobjnum=n", "g"},
  pdfxform = {"attr=g resources=g", "n"},
  pdfrefximage = {"", "n"}, pdfrefobj = {"", "n"}, pdfrefxform = {"", "n"},
  pdfcolorstack = {"push=G set=G pop=. current=.", "", "n"},
  pdfstartlink = {rule .. action, "", nil, window}, pdfoutline = {action, "g", nil, window .. "count=n", "count=n"},
  pdfdest = {rule .. "struct=n num=m name=t", "", nil, "xyz=k fit=s fith=s fitv=s fitb=s fitbh=s fitbv=s fitr=k"},
  pdfthread = {rule .. "attr=g num=N name=G", ""}, pdfstartthread = {rule .. "attr=g num=N name=G", ""},
  pdfsnapy = {"", "s"}, pdfsnapycomp = {"", "n"},
}
for _, name in ipairs {"save", "restore", "endlink", "endthread", "snaprefpoint", "runninglinkon",
    "runninglinkoff", "interwordspaceon", "interwordspaceoff", "fakespace"} do
  primitives["pdf" .. name] = {"", ""}
end
-- \pdfprimitive and pdftexcmds' copy, which run the primitive of the name
-- after them, are removed and leave that name
primitives.pdfprimitive, primitives["pdf@primitive"] = {"", ""}, {"", ""}

-- the end of a number (or a dimen: a factor and a unit or a register) or a
-- control sequence that starts at i, or of a general text
local function value(text, i, unit)
  local _, e = text:find("^%s*[-+]?%d*[.,]?%d+ ?", i)
  if e and unit then
    local _, u = text:find("^%s*%a%a ?", e + 1)
    if not u then _, u = text:find("^%s*\\%a+ ?", e + 1) end
    e = u
  end
  if not e then _, e = text:find("^%s*\\%a+ ?", i) end
  return e and e + 1 or i
end
-- the end of a glue: a dimen, then plus and minus, each with a dimen or fil
local function glue(text, i)
  i = value(text, i, true)
  for _, key in ipairs {"[pP][lL][uU][sS]", "[mM][iI][nN][uU][sS]"} do
    local _, e = text:find("^%s*" .. key, i)
    if e then
      local _, f = text:find("^%s*[-+]?%d*[.,]?%d+%s*[fF][iI][lL][lL]?[lL]? ?", e + 1)
      i = f and f + 1 or value(text, e + 1, true)
    end
  end
  return i
end
local function group(text, i)
  local _, e = text:find("^%s*%b{}", i)
  return e and e + 1 or i
end

-- a family's font, such as \textfont1, as pdfTeX's font scan reads it
local families = {textfont = true, scriptfont = true, scriptscriptfont = true}

local function skip(text, i, shape)
  local keys, last, first, post, rest = shape[1], shape[2], shape[3], shape[4] or "", shape[5] or ""
  if first then
    local _, _, font = text:find("^%s*\\(%a+)", i)
    i = value(text, i, false)
    if first == "f" and families[font] then i = value(text, i) end
  end
  while true do
    local _, e, word = text:find("^%s*(%a+)", i)
    word = word and word:lower()
    local act = word and keys:match("%f[%a]" .. word .. "=(%S)")
    if not act then break end
    i = e + 1
    if act == "." or act == "s" then return i end
    if act == "k" then keys = after[word] end
    if act == "e" or act == "u" then post = rest end
    if act:match("[nNmq]") then i = value(text, i) end
    if act == "d" then i = value(text, i, true) end
    if act == "r" then
      local _, w, id = text:find("^%s*(%a+)", i)
      id = id and id:lower()
      if id == "num" then i = value(text, w + 1)
      elseif id == "name" then i = group(text, w + 1)
      else i = group(text, i) end
    end
    if act:match("[gGqtu]") then i = group(text, i) end
    if act == "G" or act == "N" then return i end
    if act:match("[tmqeu]") then
      if post == "" then break end
      keys = post
    end
  end
  if last == "g" then return group(text, i) end
  if last == "s" then return glue(text, i) end
  if last ~= "" then return value(text, i, last == "d") end
  return i
end

-- (prims: the primitives, and the document's names \let to one)
local function strip(text, prims)
  local out, i = {}, 1
  while true do
    local s, e, name = text:find("\\([%a@]+)", i)
    if not s then break end
    out[#out + 1] = text:sub(i, s - 1)
    if prims[name] then
      i = skip(text, e + 1, prims[name])
    else
      out[#out + 1] = text:sub(s, e)
      i = e + 1
    end
  end
  out[#out + 1] = text:sub(i)
  return table.concat(out)
end

-- TeX's units in pt
local units = {pt = 1, pc = 12, ["in"] = 72.27, bp = 72.27 / 72, cm = 72.27 / 2.54, mm = 72.27 / 25.4,
  dd = 1238 / 1157, cc = 12 * 1238 / 1157, sp = 1 / 65536}

-- the name of a register or a macro of a length at i, and its end. A
-- name with an @, as \WebMathMacros gives it from a config read with @
-- not a letter, comes as "\pbk @indent", with a space before each @.
local function length_name(text, i, lengths)
  local _, f, name = text:find("^\\([%a@]+)%s*", i)
  if not name then return end
  local joined, g = name, f
  while true do
    local _, h, more = text:find("^(@[%a@]*)%s*", g + 1)
    if not more then break end
    joined, g = joined .. more, h
  end
  local function known(n) return lengths.registers[n] or lengths.macros[n] end
  if g > f and known(joined) then return joined, g end
  return name, f
end

-- the width of the dimen at i, as ems and exes of the formula's text
-- font and ems of the body, which tex8web.js adds (\webhbox), and its
-- end; nil when it is not a literal or a factor of a register that
-- tex8web-page.tex wrote. TeX's em and ex are the text font's quad and
-- x-height: lengths.units gives the body font's, in ems of its size, and
-- tex8web.js scales them to the formula's text font. A macro whose body
-- is a length (lengths.macros, as tex8web-hooks.sty writes them) is read
-- as TeX expands it: its body after the sign and the factor, so that 0.5
-- before a macro of 2em is 0.52em.
-- register: whether a register or such a macro is required.
local function dimen(text, i, lengths, register, depth)
  local _, e, signs, factor = text:find("^([-+%s]*)(%d*[.,]?%d*)%s*", i)
  local n = factor == "" and 1 or tonumber((factor:gsub(",", ".")))
  if not n then return end
  local _, minus = signs:gsub("-", "")
  if minus % 2 == 1 then n = -n end
  local name, f = length_name(text, e + 1, lengths)
  if name then
    if lengths.registers[name] then return 0, 0, n * lengths.registers[name], f + 1 end
    local body = lengths.macros[name]
    if body and (depth or 0) < 10 then
      local expanded = signs .. factor .. body
      local m, x, b, g = dimen(expanded, 1, lengths, false, (depth or 0) + 1)
      if g and not expanded:find("%S", g) then return m, x, b, f + 1 end
    end
    return
  end
  local _, u, unit = text:find("^(%a%a)%f[^%a]%s*", e + 1)
  if register or factor == "" or not unit then return end
  if unit == "em" then return n * lengths.units.em, 0, 0, u + 1 end
  if unit == "ex" then return 0, n * lengths.units.ex, 0, u + 1 end
  if units[unit] then return 0, 0, n * units[unit] * lengths.units.pt, u + 1 end
end

-- the glue at the start (or the end) of a box's text: its order (1 for
-- \hfil and \hss, 2 for \hfill, 3 for \hfilll) and the text without it
local function fill(text, at_end)
  local patterns = at_end and {"\\hfil(l*)%s*$", "\\hss%s*$"} or {"^%s*\\hfil(l*)%f[^%a@]%s*", "^%s*\\hss%f[^%a@]%s*"}
  for _, pattern in ipairs(patterns) do
    local s, e, ls = text:find(pattern)
    if s then return ls and #ls + 1 or 1, text:sub(1, s - 1) .. text:sub(e + 1) end
  end
  return 0, text
end

-- Boxes of a set width, which MathJax lacks or sets at the size of its
-- script and with its own em, as \webhbox and \webmbox (tex8web.js):
-- \hbox to <dimen>{<text>}, \makebox[<length>][<pos>]{<text>},
-- mathtools' \mathmakebox with a length, and \hspace, \hskip, and \kern
-- of a length. A box's text goes to the side of its stronger glue, and to
-- the left with none, as in TeX. A box with glue inside its text, \hfil
-- or a length that stretches without end (lengths.fill), is left as it
-- is.
local commands = {hbox = true, makebox = true, mathmakebox = true, hspace = true, hskip = true, kern = true}
local sized
-- whether the text names a length that stretches without end
-- (lengths.fill), also through macros whose body is a length
local function stretches(text, lengths)
  for name in text:gmatch("\\([%a@]+)") do
    for _ = 1, 10 do
      if lengths.fill[name] then return true end
      name = (lengths.macros[name] or ""):match("\\([%a@]+)")
      if not name then break end
    end
  end
  return false
end
local function box(text, i, name, lengths)
  local width = function(m, x, b) return string.format("{%.4f %.4f %.4f}", m, x, b) end
  if name == "hbox" then
    local _, e = text:find("^%s*to", i)
    if not e then return end
    local m, x, b, f = dimen(text, e + 1, lengths)
    if not f then return end
    local _, g, content = text:find("^%s*(%b{})", f)
    if not content then return end
    content = content:sub(2, -2)
    local left, right
    left, content = fill(content)
    right, content = fill(content, true)
    if content:find("\\hfil") or content:find("\\hss%f[^%a@]") or stretches(content, lengths) then return end
    local align = left > right and "r" or left == right and left > 0 and "c" or "l"
    return "\\webhbox" .. width(m, x, b) .. "{" .. align .. "}{" .. sized(content, lengths) .. "}", g + 1
  elseif name == "makebox" or name == "mathmakebox" then
    local _, e, size = text:find("^%s*%[([^%]]*)%]", i)
    if not size then return end
    local m, x, b, f = dimen(size, 1, lengths, true)
    if not f or size:find("%S", f) then return end
    local _, p, pos = text:find("^%s*%[%s*(%a?)%s*%]", e + 1)
    local _, g, content = text:find("^%s*(%b{})", (p or e) + 1)
    if not content then return end
    -- (\makebox's s spreads the text's words over the box: left as it is)
    if pos and pos ~= "" and pos ~= "l" and pos ~= "r" and pos ~= "c" then return end
    local align = (pos == "l" or pos == "r") and pos or "c"
    return "\\" .. (name == "makebox" and "webhbox" or "webmbox") .. width(m, x, b) .. "{" .. align .. "}{"
      .. sized(content:sub(2, -2), lengths) .. "}", g + 1
  elseif name == "hspace" then
    local _, e, size = text:find("^%s*{([^{}]*)}", i)
    if not size then return end
    local m, x, b, f = dimen(size, 1, lengths, true)
    if not f or size:find("%S", f) then return end
    return "\\webhbox" .. width(m, x, b) .. "{l}{}", e + 1
  else
    local m, x, b, f = dimen(text, i, lengths, true)
    if not f or text:find("^[pPmM][lLiI][uUnN][sSuU]", f) then return end
    return "\\webhbox" .. width(m, x, b) .. "{l}{}", f
  end
end
-- the length in text, all of it, as a literal for MathJax, when it is a
-- register, or a macro whose body is a length, through other such macros
-- (lengths.macros): nil for any other text. A length in em, ex, or mu
-- stays in its unit. One in another unit, or of a register, is in ems
-- of the body, as MathJax's conversion of pt and the other units to its
-- em is not TeX's, or, with absolute, in its unit, or pt for a register:
-- tex8web.js reads the width of a box of text in such a unit as TeX does
-- (textBox), and a width in ems relative to the formula's size.
local function literal(text, lengths, absolute)
  local _, e = text:find("^[-+%s]*%d*[.,]?%d*%s*")
  local name, f = length_name(text, e + 1, lengths)
  if not (name and (lengths.macros[name] or lengths.registers[name])) or text:find("%S", f + 1) then return end
  local expanded = text
  for _ = 1, 10 do
    local _, p = expanded:find("^[-+%s]*%d*[.,]?%d*%s*")
    local inner, q = length_name(expanded, p + 1, lengths)
    -- (a name not defined at its first formula has an empty body, and
    -- may be a register later)
    if not (inner and lengths.macros[inner]) or lengths.registers[inner] or expanded:find("%S", q + 1) then break end
    expanded = expanded:sub(1, p) .. lengths.macros[inner]
  end
  local sign, value, unit = expanded:match("^([-+%s]*)(%d*[.,]?%d*)%s*(%a%a)%s*$")
  if value and value:find("%d") and (unit == "em" or unit == "ex" or unit == "mu"
    or (absolute and units[unit])) then
    local _, minus = sign:gsub("-", "")
    return (minus % 2 == 1 and "-" or "") .. value:gsub(",", ".") .. unit
  end
  local m, x, b, g = dimen(expanded, 1, lengths, false)
  if not g or expanded:find("%S", g) or m ~= 0 or x ~= 0 then return end
  if absolute then return string.format("%.4fpt", b / lengths.units.pt) end
  return string.format("%.4fem", b)
end

-- The lengths of commands MathJax reads with a literal length, but not
-- with a macro: each argument, o in brackets and m in braces, that is a
-- length, p one in brackets that is not, t the text in braces, and u a
-- length with no braces, which ends at the macro. A register, or a
-- macro whose body is a length, becomes its value there. A \framebox of
-- such a width in math becomes the one of \text (tex8web.js), which is
-- that wide with its rules, as in LaTeX, where MathJax's own adds its
-- padding outside the width; the text of a \framebox is text in LaTeX.
-- The width of a box of text keeps its unit (literal).
local literal_commands = {rule = "omm", raisebox = "moo", framebox = "opt", mspace = "m",
  makebox = "op", mathmakebox = "op", mkern = "u", mskip = "u"}
local text_boxes = {framebox = true, makebox = true, mathmakebox = true}
local function literals(text, i, name, lengths)
  local out, changed = {}, false
  for kind in literal_commands[name]:gmatch(".") do
    local s, e, arg
    if kind == "u" then
      local _, p = text:find("^%s*[-+%s]*%d*[.,]?%d*%s*", i)
      local inner, q = length_name(text, p + 1, lengths)
      if not inner then break end
      s, e, arg = i, q, text:sub(i, q)
      local value = literal(arg, lengths)
      if value then arg, changed = value, true end
    elseif kind == "m" or kind == "t" then
      s, e, arg = text:find("^(%s*%b{})", i)
    else
      s, e, arg = text:find("^(%s*%b[])", i)
    end
    if not s and (kind == "m" or kind == "t") then break end
    if s and kind == "t" then
      arg = sized(arg, lengths)
    elseif s and kind ~= "p" and kind ~= "u" then
      local open, inner, close = arg:match("^(%s*.)(.*)(.)$")
      local value = literal(inner, lengths, text_boxes[name])
      if value then arg, changed = open .. value .. close, true end
    end
    if s then
      out[#out + 1] = arg
      i = e + 1
    end
  end
  if not changed then return end
  if name == "framebox" then return "\\text{\\framebox" .. table.concat(out) .. "}", i end
  return "\\" .. name .. table.concat(out), i
end

function sized(text, lengths)
  local out, i = {}, 1
  while true do
    local s, e, name = text:find("\\([%a@]+)", i)
    if not s then break end
    local replacement, after
    if commands[name] then replacement, after = box(text, e + 1, name, lengths) end
    if not replacement and literal_commands[name] then replacement, after = literals(text, e + 1, name, lengths) end
    out[#out + 1] = text:sub(i, s - 1) .. (replacement or text:sub(s, e))
    i = after or e + 1
  end
  out[#out + 1] = text:sub(i)
  return table.concat(out)
end

-- \hspace* is \hspace, as the page has no line breaks to keep it at, and
-- MathJax's \hspace reads the * as its dimension. \thanks writes its text
-- with \protected@xdef, so a robust command in its math comes with
-- \protect, and \mathrm, \mathbf, \mathit, \mathsf, and \mathtt as
-- tex4ht's \mathrm@@ (fontmath.4ht). MathJax knows neither \protect nor
-- \mathrm@@. \m@th sets \mathsurround, the space around a formula, to
-- zero, and MathJax adds no such space. MathJax knows neither \m@th nor
-- \mathsurround\z@, which \m@th expands to in the table of contents.
-- Each is dropped. After a control word it becomes a space, which ends
-- the word: in the text of \text or \hbox, any other space would show.
local function rewrite(text, prims, lengths)
  text = strip(text, prims):gsub("\\hspace%s*%*", "\\hspace"):gsub("\\protect%f[^%a@]%s*", "")
    :gsub("\\(math%l%l)@@%f[^%a@]", "\\%1")
  if lengths then text = sized(text, lengths) end
  for _, pattern in ipairs({"\\m@th%f[^%a@]%s*", "\\mathsurround%s*\\z@%f[^%a@]%s*"}) do
    text = text:gsub("(\\[%a@]+)" .. pattern, "%1 "):gsub(pattern, "")
  end
  return text
end

-- data-tex8web-font is read only for the width of a \webhbox or a
-- \webmbox (tex8web.js, setWidths): a formula without one, directly or
-- through the macros it uses, keeps its element as before
local function boxes_only(formulas, used)
  local boxed, found = {}, true
  local function has(text)
    if text:find("\\web[hm]box%f[^%a@]") then return true end
    for _, name in ipairs(preamble.uses(text)) do
      if boxed[name] then return true end
    end
  end
  while found do
    found = false
    for name, definition in pairs(used) do
      if not boxed[name] and has(definition.body) then boxed[name], found = true, true end
    end
  end
  for _, formula in ipairs(formulas) do
    if not has(formula.text) then formula.el:set_attribute("data-tex8web-font", nil) end
  end
end

function M.define(document, context)
  local definitions = preamble.document(context.tex_file)
  for name, def in pairs(fallbacks) do
    definitions[name] = definitions[name] or {def = def, body = "", override = true}
  end
  -- the config's \WebMathMacros, which take precedence
  local overrides = {}
  preamble.read(context.macros or "", overrides)
  for name, definition in pairs(overrides) do
    definition.override = true
    definitions[name] = definition
  end

  -- a name \let to a primitive, or to such a name, is removed as the
  -- primitive is, and its definition with it
  local prims = setmetatable({}, {__index = primitives})
  repeat
    local found = false
    for name, definition in pairs(definitions) do
      local target = definition.def and definition.def:match("^\\let\\[%a@]+\\([%a@]+)$")
      if target and prims[target] then
        prims[name:sub(2)], definitions[name], found = prims[target], nil, true
      end
    end
  until not found

  -- (no lengths in a page that tex8web-page.tex did not write: its boxes
  -- stay as they are.) A formula takes the values its
  -- data-tex8web-lengths gives, where they differ from the first ones, and
  -- a macro's definition only the lengths with one value at every formula
  -- (tex8web-hooks.sty): a box of another length in it is left as it is.
  -- The same for the macros whose body is a length, in
  -- data-tex8web-macros. A macro's definition also takes the value of a
  -- length that differs at some formula, when it has one value at every
  -- formula that uses the definition.
  local lengths, fixed = context.lengths, nil
  if lengths then
    fixed = {units = lengths.units, fill = lengths.fill, registers = {}, macros = {}}
    for _, kind in ipairs({"registers", "macros"}) do
      for name, value in pairs(lengths[kind]) do
        if not lengths.vary[name] then fixed[kind][name] = value end
      end
    end
  end
  -- the macros the math uses, and those they use in turn
  local used, queue, texts, formulas = {}, {}, {}, {}
  for _, el in ipairs(document:query_selector(".mathjax-inline, .mathjax-block, .mathjax-env")) do
    local own, data, macros = lengths, el:get_attribute("data-tex8web-lengths"), el:get_attribute("data-tex8web-macros")
    el:set_attribute("data-tex8web-lengths", nil)
    el:set_attribute("data-tex8web-macros", nil)
    if (data or macros) and lengths then
      own = {units = lengths.units, fill = lengths.fill, registers = setmetatable({}, {__index = lengths.registers}),
        macros = setmetatable({}, {__index = lengths.macros})}
      for name, value in (data or ""):gmatch("\\(%S+)%s+([-%d.]+);") do own.registers[name] = tonumber(value) end
      for name, body in (macros or ""):gmatch("\\([%a@]+)=([^;]*);") do own.macros[name] = body end
    end
    source.each_text(el, function(node) dom.set_node_text(node, rewrite(node:get_text(), prims, own)) end)
    texts[#texts + 1] = el:get_text()
    formulas[#formulas + 1] = {el = el, text = texts[#texts], lengths = own}
    -- (an empty inline formula, such as hologo's $\m@th$ between B and IB,
    -- sets nothing in the PDF, and is removed. Between two spaces, as in
    -- "a $ $ b", it stays: the PDF sets both spaces, and the page would
    -- join them. The space text.sized_math_spaces may have moved into the
    -- formula stays in the formula's size.)
    local space = texts[#texts]:match("^\\%(%s*\\%)(%s*)$")
    local previous, following = el:get_prev_node(), el:get_next_node()
    if space and not ((previous and previous:get_text():find("%s$"))
        and (space ~= "" or (following and following:get_text():find("^%s")))) then
      local style, kept = el:get_attribute("style"), el:get_parent():create_text_node(space)
      if style and space ~= "" then
        local span = el:create_element("span", {class = "tex8web-math-space", style = style}, el:get_parent())
        span:add_child_node(kept)
        kept = span
      end
      el:replace_node(kept)
    end
    for _, name in ipairs(preamble.uses(texts[#texts])) do queue[#queue + 1] = name end
  end
  -- (each varying length's values at the formulas that use a definition,
  -- directly or through others: one value is the definition's. A
  -- definition's varying lengths are those its body names, and those the
  -- macros of lengths it names name in turn.)
  local own_lengths = {}
  if lengths and next(lengths.vary) then
    local values, varying = {}, {}
    local function vary_in(name)
      if varying[name] then return varying[name] end
      local list, seen, names = {}, {}, {}
      for inner in definitions[name].body:gsub("%s+@", "@"):gmatch("\\([%a@]+)") do names[#names + 1] = inner end
      while #names > 0 do
        local inner = table.remove(names)
        if not seen[inner] then
          seen[inner] = true
          if lengths.vary[inner] then list[#list + 1] = inner end
          local body = lengths.macros[inner]
          if body then for more in body:gmatch("\\([%a@]+)") do names[#names + 1] = more end end
        end
      end
      varying[name] = list
      return list
    end
    for _, formula in ipairs(formulas) do
      local seen, names = {}, preamble.uses(formula.text)
      while #names > 0 do
        local name = table.remove(names)
        if not seen[name] and definitions[name] then
          seen[name] = true
          values[name] = values[name] or {}
          for _, vary in ipairs(vary_in(name)) do
            local kind = lengths.registers[vary] and "registers" or "macros"
            local value = formula.lengths[kind][vary]
            local known = values[name][vary]
            if known == nil then values[name][vary] = value or false
            elseif known ~= value then values[name][vary] = false end
          end
          for _, inner in ipairs(preamble.uses(definitions[name].body)) do names[#names + 1] = inner end
        end
      end
    end
    for name, list in pairs(values) do
      local at = {units = lengths.units, fill = lengths.fill, registers = setmetatable({}, {__index = fixed.registers}),
        macros = setmetatable({}, {__index = fixed.macros})}
      for vary, value in pairs(list) do
        if value then at[lengths.registers[vary] and "registers" or "macros"][vary] = value end
      end
      own_lengths[name] = at
    end
  end
  while #queue > 0 do
    local name = table.remove(queue)
    local definition = definitions[name]
    if definition and not used[name] then
      local at = own_lengths[name] or fixed
      -- (a name \let to \m@th means nothing to MathJax, as \m@th does,
      -- and the rewrite would leave the \let with no target)
      if definition.def and definition.def:match("^\\let\\[%a@]+\\m@th$") then
        definition.def, definition.body = "\\def" .. name .. "{}", ""
      end
      -- (a definition with a problem, such as xparse's with an `o`
      -- argument, may have no def)
      definition.def = definition.def and rewrite(definition.def, prims, at)
      definition.body = rewrite(definition.body, prims, at)
      used[name] = definition
      texts[#texts + 1] = definition.body
      for _, inner in ipairs(preamble.uses(definition.body)) do queue[#queue + 1] = inner end
    end
  end
  boxes_only(formulas, used)

  local names = {}
  for name in pairs(used) do names[#names + 1] = name end
  table.sort(names)
  -- (colors first: a \definecolor restarts MathJax's run, and in the
  -- restarted run a repeated \DeclarePairedDelimiter is an error)
  local defs, skipped = color_definitions(texts, context.colors or ""), {}
  for _, name in ipairs(names) do
    local definition = used[name]
    local why = not definition.override and (definition.problem or preamble.problem(definition.body))
    if why then
      skipped[#skipped + 1] = name .. " (" .. why .. ")"
    else
      defs[#defs + 1] = definition.def
    end
  end
  if #skipped > 0 then
    log:warning(#skipped .. " macro(s) left undefined for MathJax, which can't read their definitions: "
      .. table.concat(skipped, ", ") .. ". Define them for MathJax with \\WebMathMacros in your config")
  end
  if #defs == 0 then return end
  local body = document:query_selector("body")[1]
  -- (mathjax_ignore: MathJax's class for text not searched for math)
  local div = body:create_element("div", {id = "tex8web-macros", class = "mathjax_ignore",
    hidden = "hidden", ["data-tex8web-browser"] = ""})
  div:add_child_node(div:create_text_node(table.concat(defs, "\n")))
  body:add_child_node(div)
end

return M
