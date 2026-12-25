-- assets.lua: the fonts a page needs, and the rewriting of the stylesheet
local dom = require "luaxml-domobject"
local assets = require "tex8web.assets"

-- the font files M.faces finds, in order
local function faces(body, css, roles)
  local found = {}
  for font in pairs(assets.faces(dom.html_parse("<html><head></head><body>" .. body .. "</body></html>"), css,
      roles)) do
    found[#found + 1] = font
  end
  table.sort(found)
  return table.concat(found, " ")
end

return {
  ["assets.faces: tex4ht's rules for its font classes, and css/tex8web.css's families"] = function()
    local css = ".ec-lmro-10{ font-style: oblique;}\n.ec-lmbxo-10{ font-weight: bold;}\n"
      .. ".ec-lmbxo-10{ font-style: oblique;}\n.ec-lmtt-10{ font-family: monospace,monospace;}\n"
      .. ".ecit-1000{ font-family: monospace,monospace; font-style: italic;}\n.ecsl-1000{}\n"
      .. ".t5-lmri-10{ font-style:italic;}\n.ec-lmss-10{}\n"
    equal(faces('<p><span class="ec-lmbxo-10">a</span> <span class="ecit-1000">b</span> '
      .. '<span class="ecsl-1000">c</span> <span class="ec-lmtt-10">d</span></p>', css),
      "lmmono10-regular.woff2 lmroman10-bolditalic.woff2 lmroman10-regular.woff2")
    equal(faces('<p><span class="ec-lmro-10">a</span></p>', css), "lmroman10-italic.woff2 lmroman10-regular.woff2")
    equal(faces('<p><span class="t5-lmri-10">a</span></p>', css), "lmroman10-italic.woff2 lmroman10-regular.woff2")
    equal(faces('<p><span class="ec-lmss-10"><span class="ec-lmro-10">a</span></span></p>', css),
      "lmroman10-regular.woff2 lmsans10-oblique.woff2")
  end,

  ["assets.faces: headings and their labels in the fonts the stylesheet gives them"] = function()
    equal(faces('<h3 class="sectionHead">A</h3><pre>b</pre><code>c</code>', ""),
      "lmroman10-bold.woff2 lmroman10-regular.woff2")
    equal(faces('<h3 class="sectionHead">A</h3><h1 class="titleHead">T</h1>',
      ":root { --tex8web-section-family: var(--tex8web-sans);\n --tex8web-section-weight: normal; "
      .. "--tex8web-section-style: normal; }"), "lmroman10-regular.woff2 lmsans10-regular.woff2")
    equal(faces('<h2 class="chapterHead"><span class="titlemark">Chapter 1</span>A</h2>',
      ":root { --tex8web-chapter-weight: normal;\n --tex8web-chapter-style: italic;\n"
      .. " --tex8web-chapter-label-weight: bold; --tex8web-chapter-label-style: normal; }"),
      "lmroman10-bold.woff2 lmroman10-italic.woff2 lmroman10-regular.woff2")
    equal(faces('<h2 class="chapterHead"><span class="titlemark">Chapter 1</span>A</h2>',
      ":root { --tex8web-chapter-family: var(--tex8web-sans);\n --tex8web-chapter-weight: normal;\n"
      .. " --tex8web-chapter-label-family: var(--tex8web-roman); --tex8web-chapter-label-weight: bold; }"),
      "lmroman10-bold.woff2 lmroman10-regular.woff2 lmsans10-regular.woff2")
  end,

  ["assets.faces: literals in the document's typewriter font, an inline listing in the text's"] = function()
    for _, literal in ipairs({'<pre class="verbatim">b</pre>', '<em><code class="verb">b</code></em>',
        '<div class="listing">b</div>', '<div class="verbatimtabinput">b</div>'}) do
      equal(faces(literal, ""), "lmmono10-regular.woff2 lmroman10-regular.woff2")
    end
    equal(faces('<em><code class="lstinline">b</code></em>', ""), "lmroman10-italic.woff2 lmroman10-regular.woff2")
    -- (the stylesheet's rules name the element too: a span.verb or a
    -- div.verbatim stays in the text's font)
    equal(faces('<span class="verb">b</span><div class="verbatim">c</div>', ""), "lmroman10-regular.woff2")
    local roles = {body = "roman", others = {}, mono = {files = {regular = "texgyrecursor-regular"}, classes = {"pcrr"}}}
    equal(faces('<pre class="verbatim">b</pre>', "", roles), "lmroman10-regular.woff2 texgyrecursor-regular.woff2")
  end,

  ["assets.faces: roman text in moreverb's listings, as its line numbers"] = function()
    equal(faces('<div class="listinginput"><span class="tex8web-listing-number"><span class="cmbx-9">1</span></span></div>',
      ".cmbx-9{ font-weight: bold;}\n"), "lmroman10-bold.woff2 lmroman10-regular.woff2")
    -- (a roman font tex8web does not have: the number is in the text's roman)
    equal(faces('<div class="listing"><span class="tex8web-listing-number"><span class="fver-9">1</span></span></div>',
      ""), "lmroman10-regular.woff2")
  end,

  ["assets.faces: text in the base font in a document's listing label, in the text's font"] = function()
    local label = '<div class="listing"><span class="tex8web-listing-label">1</span></div>'
    equal(faces(label, ""), "lmroman10-regular.woff2")
    equal(faces(label, "", {body = "sans", others = {}}), "lmsans10-regular.woff2")
  end,

  ["assets.faces: a table of contents' entries in their level's font"] = function()
    local entries = '<span class="chapterToc">A</span><span class="subsectionToc">B</span>'
    equal(faces(entries, ""), "lmroman10-bold.woff2 lmroman10-regular.woff2")
    equal(faces(entries, ":root { --tex8web-toc-chapter-weight: normal;\n --tex8web-toc-subsection-style: italic;"
      .. "\n --tex8web-toc-subsection-family: var(--tex8web-sans); }"),
      "lmroman10-regular.woff2 lmsans10-oblique.woff2")
  end,

  ["assets.faces: TeX Gyre's, for a font in a role, by its classes; roman in a sans-serif text"] = function()
    local roles = {body = "sans", others = {},
      roman = {files = {bold = "texgyretermes-bold", italic = "texgyretermes-italic"}, classes = {"ntx-"}}}
    equal(faces('<p>a <span class="ntx-Italic-tlf-t1-">b</span> <span class="ec-lmbx-10">c</span></p>',
      ".ntx-Italic-tlf-t1-{font-style: italic; font-name: 'ntx', serif}\n.ec-lmbx-10{ font-weight: bold;}\n", roles),
      "lmsans10-regular.woff2 texgyretermes-bold.woff2 texgyretermes-italic.woff2")
  end,

  ["assets.faces: another font's, for its classes; Latin Modern's for a family inside them"] = function()
    local roles = {body = "roman", others = {{files = {bold = "XCharter-Bold"}, classes = {"bch"}}}}
    equal(faces('<p>a <span class="bchb8t-">b <span class="ec-lmss-10">c</span></span></p>',
      ".bchb8t-{font-weight: bold;}\n.ec-lmss-10{}\n", roles),
      "XCharter-Bold.woff2 lmroman10-regular.woff2 lmsans10-bold.woff2")
  end,

  ["assets.faces: not the math, which MathJax sets"] = function()
    equal(faces('<h3 class="sectionHead"><span class="mathjax-inline">\\(x\\)</span></h3>', ""),
      "lmroman10-regular.woff2")
  end,
  ["assets.nfss_face: the weight, slope, and small caps of an NFSS series and shape"] = function()
    local function face(series, shape)
      local f = assets.nfss_face(series, shape)
      return (f.bold and "b" or "") .. (f.slope or "") .. (f.caps and "c" or "")
    end
    equal(face("m", "n"), "")
    equal(face("b", "n"), "b")
    equal(face("bx", "it"), "bitalic")
    equal(face("sb", "sl"), "boblique")
    equal(face("ebc", "n"), "b")
    equal(face("ub", "scit"), "bitalicc")
    equal(face("heavy", "n"), "b")
    equal(face("semibold", "n"), "b")
    equal(face("medium", "it"), "italic")
    equal(face("l", "sc"), "c")
    equal(face("sl", "n"), "")
    equal(face("sc", "n"), "")
    equal(face("book", "n"), "")
    equal(face("m", "scsl"), "obliquec")
    equal(face("m", "si"), "italicc")
    equal(face("m", "ui"), "")
  end,

  ["assets.nfss_faces: the faces in the log, by font, over wrapped lines, upright in math encodings"] = function()
    local faces = assets.nfss_faces(table.concat({"This is pdfTeX",
      "tex8web face T1 b n fvmb8t at8.5pt;",
      "tex8web face T1 b sc fvmb8t at8.5pt;",
      "tex8web face T1 m it Baskervaldx-Ita-tlf-t1 at 10.95pt;",
      "tex8web face T1 m sl Baskervaldx-Ita-tlf-t1 at 10.95pt;",
      "tex8web face T1 m sc A-very-long-font-name-that-the-log-wraps-at-seventy-nine",
      "-characters-tlf-sc-t1 at 10.95pt;",
      "tex8web face OT1 m n cmr10;",
      "tex8web face OML m it cmmi10;",
      "tex8web face OML b it cmmib10;", ""}, "\n"))
    equal(faces["fvmb8t"].bold, true)
    equal(faces["fvmb8t"].caps, nil)
    equal(faces["Baskervaldx-Ita-tlf-t1"].slope, "italic")
    equal(faces["A-very-long-font-name-that-the-log-wraps-at-seventy-nine-characters-tlf-sc-t1"].caps, true)
    equal(next(faces["cmr10"]), nil)
    equal(next(faces["cmmi10"]), nil)
    equal(faces["cmmib10"].bold, true)
    equal(faces["cmmib10"].slope, nil)
  end,

  ["assets.htf_lower_class: the class of the letters a to z in an htf file"] = function()
    local lines = {"ptmrc7t 96 123", "'&#x2018;' '' 96"}
    for code = 97, 122 do lines[#lines + 1] = ("'%s' '4'   %d"):format(string.char(code), code) end
    lines[#lines + 1] = "'{' '' 123"
    lines[#lines + 1] = "ptmrc7t 96 123"
    equal(assets.htf_lower_class(table.concat(lines, "\n")), "4")
    lines[3] = '"a" "" 97'
    equal(assets.htf_lower_class(table.concat(lines, "\n")), nil)
    equal(assets.htf_lower_class("ptmrc7t 0 96\n"), nil)
    equal(assets.htf_lower_class(".lm-ec\n"), nil)
  end,

  ["assets.drawn_caps: the fonts whose htf sets their lower case in tex4ht's small-caps class"] = function()
    local lg = 'Font_Css("4"): .small-caps{font-variant: small-caps; }\nFont_Css("14"): .htf-italic {font-style: italic;}\n'
    local lower = {"x 97 122"}
    for code = 97, 122 do lower[#lower + 1] = ("'%s' '4'"):format(string.char(code)) end
    local texts = {ptmrc7t = table.concat(lower, "\n"), ptmr7t = (table.concat(lower, "\n"):gsub("'4'", "''"))}
    local fonts = {{name = "ptmrc7t", size = ""}, {name = "ptmr7t", size = ""}, {name = "ntx-Regular-tlf-sc-ot1", size = ""}}
    local drawn = assets.drawn_caps(lg, fonts, function(name) return texts[name] end)
    equal(drawn["ptmrc7t"], true)
    equal(drawn["ptmr7t"], false)
    equal(drawn["ntx-Regular-tlf-sc-ot1"], false)
    equal(next(assets.drawn_caps("", fonts, function(name) return texts[name] end)), nil)
  end,

  ["assets.colors_in_dark_mode: tex4ht's colors, not tex8web's"] = function()
    equal(assets.colors_in_dark_mode(
      "span#colorbox1{background-color:#FFFFB2;}\n#colorbox2{border: solid 1px #0000FF;}\n"
      .. "pre#fancyvrb1 { color: #000000; }\n#colorbox3{border: solid 1px #000000;}\n"
      .. ":root { --tex8web-bg: light-dark(#FFFFFF, #221D1B); }\na:hover{color:currentColor}\n"
      .. ".x{color: light-dark(#111111, #EEEEEE)}\n #TBL-1-2-1{ background-color:rgb(199,0,99)}"),
      "span#colorbox1{background-color:light-dark(#FFFFB2, oklab(from #FFFFB2 var(--tex8web-dark-background) a b));}\n"
      .. "#colorbox2{border: solid 1px light-dark(#0000FF, oklab(from #0000FF var(--tex8web-dark-border) a b));}\n"
      .. "pre#fancyvrb1 { color: var(--tex8web-black, var(--tex8web-text)); }\n#colorbox3{border: solid 1px currentColor;}\n"
      .. ":root { --tex8web-bg: light-dark(#FFFFFF, #221D1B); }\na:hover{color:currentColor}\n"
      .. ".x{color: light-dark(#111111, #EEEEEE)}\n"
      .. " #TBL-1-2-1{ background-color:light-dark(#C70063, oklab(from #C70063 var(--tex8web-dark-background) a b))}")
  end,
  ["assets.inline_colors: \\textcolor's and listings' spans"] = function()
    local document = dom.html_parse("<html><body><span style='color:#000080;'>a</span>"
      .. "<span style='color:#000000'>b</span><p>c</p></body></html>")
    assets.inline_colors(document)
    equal(document:query_selector("body")[1]:serialize(), "<body><span style='color:light-dark(#000080, "
      .. "oklab(from #000080 var(--tex8web-dark-color) var(--tex8web-dark-color-a) var(--tex8web-dark-color-b)));'>a</span><span style='color:var(--tex8web-black, var(--tex8web-text))'>b</span>"
      .. "<p>c</p></body>")
  end,
  ["assets.rules_in_text_color: black borders only"] = function()
    equal(assets.rules_in_text_color(
      ".hline {border-top: 1px solid black;}\n#TBL-2-1{border-right:1px solid black;}\n"
      .. ".fbox {border:solid black 0.4pt; color: black}\n.x {border-color: blackish}\n"
      .. ".border:hover{color:black}"),
      ".hline {border-top: 1px solid currentColor;}\n#TBL-2-1{border-right:1px solid currentColor;}\n"
      .. ".fbox {border:solid currentColor 0.4pt; color: black}\n.x {border-color: blackish}\n"
      .. ".border:hover{color:black}")
  end,

  ["assets.without_comments: comments removed, /*! comments and quoted strings kept"] = function()
    equal(assets.without_comments("/* the page's */a{x:1}/* \"b\" *//*! (c) x */\n"
      .. "c::after{content:\"/* d */\\\"/*\"}e{content:'/*\\'*/'}f/**/g{}/* open"),
      "a{x:1}/*! (c) x */\nc::after{content:\"/* d */\\\"/*\"}e{content:'/*\\'*/'}fg{}")
  end,

  ["assets.other_lists: html4.4ht's rules for an li's paragraphs, not in tex8web's lists"] = function()
    equal(assets.other_lists("li p.indent { text-indent: 0em }\n"
      .. "li p:last-child, li div:last-child { margin-bottom:0.5em; }\nul li { x }"),
      "li p.indent:not(.tex8web-list *) { text-indent: 0em }\n"
      .. "li p:last-child:not(.tex8web-list *), li div:last-child:not(.tex8web-list *) { margin-bottom:0.5em; }\nul li { x }")
  end,

  ["assets.wide_screens: the text's width, and a column and its gaps from the text and the edge each side"] = function()
    local css = ":root { --tex8web-margin: 14rem; --tex8web-gap: 2.5rem; --tex8web-margin-edge: 1.5rem; }\n"
      .. ":root { --tex8web-textwidth: 40em; }\n:root { --tex8web-textwidth: 42.9em; }\n"
      .. "@media not (--tex8web-wide) { x { width: var(--tex8web-textwidth); } }"
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-wide%)", "(min-width: 78.90em)")))
  end,

  ["assets.wide_screens: comments skipped, and !important read"] = function()
    local css = "/* --tex8web-textwidth: see below; */ :root { --tex8web-margin: 14rem; --tex8web-gap: 2.5rem; --tex8web-margin-edge: 1.5rem; }\n"
      .. ":root { --tex8web-textwidth: 45em !important; }\n@media (--tex8web-wide) { x }"
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-wide%)", "(min-width: 81.00em)")))
  end,

  -- (\WebLikePDF in a 14.4pt document: an em of the text is 1.2 of the
  -- query's, also when marked !important. A width in rems is not scaled)
  ["assets.wide_screens: the text's ems at \\WebLikePDF's size"] = function()
    local css = ":root { --tex8web-margin: 14rem; --tex8web-gap: 2.5rem; --tex8web-margin-edge: 1.5rem; --tex8web-textwidth: 32.5em; }\n"
      .. ":root { --tex8web-pdf-scale: 1.2; }\n@media (--tex8web-wide) { x }"
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-wide%)", "(min-width: 75.00em)")))
    css = css:gsub("1%.2;", "1.2 !important;")
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-wide%)", "(min-width: 75.00em)")))
    css = css:gsub("32%.5em", "40rem")
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-wide%)", "(min-width: 76.00em)")))
  end,

  ["assets.wide_screens: a width not in ems, a warning and no wide screens"] = function()
    local css = ":root { --tex8web-margin: 14rem; --tex8web-gap: 2.5rem; --tex8web-margin-edge: 1.5rem; --tex8web-textwidth: 700px }\n"
      .. "@media (--tex8web-wide) { x }"
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-wide%)", "(min-width: 10000.00em)")))
    check(logged[1]:find("--tex8web-textwidth is 700px, not", 1, true), logged[1])
  end,

  ["assets.wide_screens: a phone's screen narrower than the text, its padding, and a scrollbar"] = function()
    local css = ":root { --tex8web-margin: 14rem; --tex8web-gap: 2.5rem; --tex8web-margin-edge: 1.5rem; --tex8web-textwidth: 32.5em; }\n"
      .. "html body { --tex8web-gutter: 1.25rem; }\n@media screen and (--tex8web-phone) { x }"
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-phone%)", "(width < 36.25em)")))
    css = css .. "\n:root { --tex8web-pdf-scale: 1.2; }"
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-phone%)", "(width < 42.75em)")))
    css = css .. "\nhtml body { --tex8web-gutter: 2rem; }"
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-phone%)", "(width < 44.25em)")))
    css = css:gsub("32%.5em", "700px")
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-phone%)", "(width < 0.00em)")))
  end,

  ["assets.wide_screens: a padding not in ems, a warning and no phone's screens"] = function()
    local css = ":root { --tex8web-margin: 14rem; --tex8web-gap: 2.5rem; --tex8web-margin-edge: 1.5rem; --tex8web-textwidth: 32.5em; }\n"
      .. "html body { --tex8web-gutter: 20px; }\n@media screen and (--tex8web-phone) { x }"
    equal(assets.wide_screens(css), (css:gsub("%(%-%-tex8web%-phone%)", "(width < 0.00em)")))
    check(logged[1]:find("--tex8web-gutter is 20px, not", 1, true), logged[1])
  end,

  ["assets.drop_preloads: a font's faces leave the list, the others stay"] = function()
    local file = os.tmpname()
    local function font(name)
      return {files = {regular = name .. "-regular", bold = name .. "-bold", italic = name .. "-italic",
        bolditalic = name .. "-bolditalic"}}
    end
    local f = assert(io.open(file, "w"))
    f:write("<head><script data-fonts='fonts/a-bold.woff2 fonts/lmroman10-regular.woff2 fonts/b-regular.woff2'"
      .. " id='tex8web-fonts'></script></head>")
    f:close()
    assets.drop_preloads(file, {roman = font("a"), others = {font("b")}})
    local html = require("tex8web.files").read(file)
    os.remove(file)
    equal(html, "<head><script data-fonts='fonts/lmroman10-regular.woff2'"
      .. " id='tex8web-fonts'></script></head>")
  end,

  -- (Ghostscript is not run: os.execute only records the command)
  ["assets.convert: a page that is not a whole number is page 1, and a newer PNG is kept"] = function()
    local dir = os.tmpname()
    os.remove(dir)
    lfs.mkdir(dir)
    local picture = dir .. "/pic.pdf"
    local f = assert(io.open(picture, "w"))
    f:write("%PDF")
    f:close()
    lfs.touch(picture, os.time() - 100)
    local commands, execute, make = {}, os.execute, Make
    os.execute = function(command) commands[#commands + 1] = command; return 0 end
    Make = {add_file = function() end}
    local function convert(page)
      local img = dom.html_parse("<html><body><img src='x'/></body></html>"):query_selector("img")[1]
      local ok, err = pcall(assets.convert, picture, page, img, {dir = dir}, {})
      return ok and img:get_attribute("src") or error(err)
    end
    local ok, err = pcall(function()
      local src = convert("1;touch x")
      check(src:match("^tex8web%-pictures/%x+/pic%.pdf%-1%.png$"), src)
      check(commands[1]:find("-dFirstPage=1 -dLastPage=1 ", 1, true) and not commands[1]:find("touch"), commands[1])
      check(commands[1]:find("-sDEVICE=png16m ", 1, true), commands[1])
      src = convert("1/../../x")
      check(src:match("^tex8web%-pictures/%x+/pic%.pdf%-1%.png$"), src)
      -- (the PNG, made after the picture)
      local png = dir .. "/" .. src
      os.execute = execute
      os.execute("mkdir -p '" .. png:match("^(.*)/") .. "'")
      os.execute = function(command) commands[#commands + 1] = command; return 0 end
      f = assert(io.open(png, "w"))
      f:write("png")
      f:close()
      local before = #commands
      convert("1")
      equal(#commands, before)
      lfs.touch(picture, os.time() + 100)
      convert("1")
      equal(#commands, before + 1)
    end)
    os.execute, Make = execute, make
    os.execute("rm -rf '" .. dir .. "'")
    check(ok, err)
  end,

  ["assets.lg_leaves: a .lg entry outside the document's folder, joined to the build directory or not"] = function()
    check(not assets.lg_leaves("build/tex4ht/pic.png", "build/tex4ht"))
    check(not assets.lg_leaves("figs/pic.png", "build/tex4ht"))
    check(not assets.lg_leaves("pic.png", ""))
    check(assets.lg_leaves("build/tex4ht/../../x.png", "build/tex4ht"))
    check(assets.lg_leaves("../x.png", "build/tex4ht"))
    check(assets.lg_leaves("/abs/x.png", "build/tex4ht"))
    check(assets.lg_leaves("../x.png", ""))
  end,

  -- (Ghostscript is not run: os.execute fails, or writes the PNG and exits 0)
  ["assets.convert: a failed conversion leaves no PNG, an earlier one either"] = function()
    local dir = os.tmpname()
    os.remove(dir)
    lfs.mkdir(dir)
    local picture = dir .. "/pic.pdf"
    local f = assert(io.open(picture, "w"))
    f:write("%PDF")
    f:close()
    local execute, make, added = os.execute, Make, {}
    Make = {add_file = function(file) added[#added + 1] = file end}
    local png
    local function convert(status)
      os.execute = function(command)
        execute("mkdir -p '" .. png:match("^(.*)/") .. "'")
        local out = assert(io.open(png, "w"))
        out:write("partial")
        out:close()
        return status
      end
      local img = dom.html_parse("<html><body><img src='x'/></body></html>"):query_selector("img")[1]
      assert(pcall(assets.convert, picture, "1", img, {dir = dir}, {}))
      os.execute = execute
      return img:get_attribute("src")
    end
    local ok, err = pcall(function()
      png = dir .. "/" .. assets.inside(picture) .. "-1.png"
      convert(0)
      equal(#added, 1)
      -- (a newer picture that Ghostscript cannot render, over the PNG of an
      -- earlier build)
      lfs.touch(picture, os.time() + 100)
      convert(1)
      equal(#added, 1)
      check(not lfs.attributes(png), "the PNG is still there")
    end)
    os.execute, Make = execute, make
    os.execute("rm -rf '" .. dir .. "'")
    check(ok, err)
  end,

  -- (Ghostscript is not run: os.execute fails and writes nothing)
  ["assets.convert: a failed conversion used twice with no size, one error and no size read"] = function()
    local dir = os.tmpname()
    os.remove(dir)
    lfs.mkdir(dir)
    local picture = dir .. "/pic.pdf"
    local f = assert(io.open(picture, "w"))
    f:write("%PDF")
    f:close()
    local execute, make, errors = os.execute, Make, #logged
    Make = {add_file = function() end}
    os.execute = function() return 1 end
    local converted = {}
    local ok, err = pcall(function()
      for _ = 1, 2 do
        local img = dom.html_parse("<html><body><img src='x' data-tex8web-size='-,-,-'/></body></html>")
          :query_selector("img")[1]
        assets.convert(picture, "1", img, {dir = dir, textwidth = 345}, converted)
      end
    end)
    os.execute, Make = execute, make
    local failed = 0
    for i = errors + 1, #logged do
      if logged[i]:find("^error: Ghostscript could not convert") then failed = failed + 1 end
    end
    os.execute("rm -rf '" .. dir .. "'")
    check(ok, err)
    equal(failed, 1)
  end,

  ["assets.lg_leaves: only a picture outside the document's folder, not a stylesheet, script, or font"] = function()
    check(assets.lg_leaves("../x.png", ""))
    check(assets.lg_leaves("../x.JPG", ""))
    check(assets.lg_leaves("/abs/fig.pdf-1.png", ""))
    check(not assets.lg_leaves("../site.css", ""))
    check(not assets.lg_leaves("../site.js", ""))
    check(not assets.lg_leaves("/abs/font.woff2", ""))
    check(not assets.lg_leaves("build/tex4ht/../../x.otf", "build/tex4ht"))
  end,

  ["assets.size: a negative scale gives the size of its absolute value, as a share to four places"] = function()
    -- (the start of a PNG 600 by 300 pixels: 0.4190 of a 345pt text width)
    local png = os.tmpname()
    local f = assert(io.open(png, "wb"))
    f:write("\137PNG\r\n\26\n" .. string.pack(">I4", 13) .. "IHDR" .. string.pack(">I4I4", 600, 300))
    f:close()
    for _, scale in ipairs({"-1", "1"}) do
      local img = dom.html_parse("<html><body><img src='x'/></body></html>"):query_selector("img")[1]
      assets.size(img, png, "-,-," .. scale, {textwidth = 345})
      equal(img:get_attribute("style"), "width:calc(var(--tex8web-textwidth) * 0.4190)")
    end
    os.remove(png)
  end,
}
