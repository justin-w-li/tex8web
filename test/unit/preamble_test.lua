-- preamble.lua: reading macro definitions from LaTeX source
local preamble = require "tex8web.preamble"

local function read(source)
  local definitions = {}
  local packages = preamble.read(source, definitions)
  return definitions, packages
end

local function def(source, name)
  return (read(source))[name]
end

return {
  ["newcommand, with arguments and a default"] = function()
    equal(def("\\newcommand{\\R}{\\mathbb{R}}", "\\R").def, "\\newcommand{\\R}{\\mathbb{R}}")
    equal(def("\\newcommand\\norm[1]{\\|#1\\|}", "\\norm").def, "\\newcommand{\\norm}[1]{\\|#1\\|}")
    equal(def("\\renewcommand{\\x}[2][a]{#1+#2}", "\\x").def, "\\newcommand{\\x}[2][a]{#1+#2}")
    equal(def("\\providecommand*{\\y}{y}", "\\y").def, "\\newcommand{\\y}{y}")
  end,

  ["NewDocumentCommand with mandatory arguments and O{}"] = function()
    equal(def("\\NewDocumentCommand{\\prob}{m}{P(#1)}", "\\prob").def, "\\newcommand{\\prob}[1]{P(#1)}")
    equal(def("\\NewDocumentCommand\\dist{O{2} m m}{d_{#1}(#2,#3)}", "\\dist").def,
      "\\newcommand{\\dist}[3][2]{d_{#1}(#2,#3)}")
    equal(def("\\DeclareDocumentCommand{\\c}{}{c}", "\\c").def, "\\newcommand{\\c}{c}")
  end,

  ["NewDocumentCommand with other argument types is kept with the reason"] = function()
    local d = def("\\NewDocumentCommand{\\s}{s m}{#2}", "\\s")
    equal(d.def, nil)
    equal(d.problem, "has the argument spec {s m}")
  end,

  ["DeclareMathOperator: \\mathop, limits only for the starred form"] = function()
    equal(def("\\DeclareMathOperator{\\Var}{Var}", "\\Var").def,
      "\\newcommand{\\Var}{\\mathop{\\mathrm{\\webmcodes Var}}\\nolimits}")
    equal(def("\\DeclareMathOperator*{\\argmax}{arg\\,max}", "\\argmax").def,
      "\\newcommand{\\argmax}{\\mathop{\\mathrm{\\webmcodes arg\\,max}}}")
  end,

  ["DeclarePairedDelimiter and DeclarePairedDelimiterX"] = function()
    equal(def("\\DeclarePairedDelimiter{\\abs}{\\lvert}{\\rvert}", "\\abs").def,
      "\\DeclarePairedDelimiter{\\abs}{\\lvert}{\\rvert}")
    equal(def("\\DeclarePairedDelimiterX{\\inner}[2]{\\langle}{\\rangle}{#1,#2}", "\\inner").def,
      "\\DeclarePairedDelimiterX{\\inner}[2]{\\langle}{\\rangle}{#1,#2}")
  end,

  ["def and let"] = function()
    equal(def("\\def\\eps{\\varepsilon}", "\\eps").def, "\\def\\eps{\\varepsilon}")
    equal(def("\\def\\pair#1#2{(#1,#2)}", "\\pair").def, "\\def\\pair#1#2{(#1,#2)}")
    equal(def("\\let\\phi\\varphi", "\\phi").def, "\\let\\phi\\varphi")
    equal(def("\\let\\phi=\\varphi", "\\phi").def, "\\let\\phi\\varphi")
  end,

  ["comments are skipped, an escaped % is kept"] = function()
    local definitions = read("% \\newcommand{\\a}{a}\n\\newcommand{\\b}{50\\%} % \\newcommand{\\c}{c}")
    equal(definitions["\\a"], nil)
    equal(definitions["\\c"], nil)
    equal(definitions["\\b"].def, "\\newcommand{\\b}{50\\%}")
  end,

  ["the local packages a source loads"] = function()
    local _, packages = read("\\usepackage{amsmath,styles/macros}\\usepackage[x]{shapes}\\RequirePackage{more}")
    table.sort(packages)
    equal(packages, {"amsmath.sty", "more.sty", "shapes.sty", "styles/macros.sty"})
  end,

  ["the files a source inputs, with .tex added to a bare name"] = function()
    local _, files = read("\\input{a}\\input b\\include{dir/c}\\input{d.txt}\\InputIfFileExists{e}{}{}"
      .. "\\inputminted{x}{y} % \\input{commented}")
    table.sort(files)
    equal(files, {"a.tex", "b.tex", "d.txt", "dir/c.tex", "e.tex"})
  end,

  ["document: a later definition in the main file beats one in a package it loaded earlier"] = function()
    local dir = os.tmpname()
    os.remove(dir)
    lfs.mkdir(dir)
    local function write(name, text)
      local f = assert(io.open(dir .. "/" .. name, "w"))
      f:write(text)
      f:close()
    end
    write("mysty.sty", "\\newcommand{\\R}{\\mathbb{R}}\\newcommand{\\S}{s}")
    write("defs.tex", "\\newcommand{\\S}{\\mathbf{S}}")
    write("main.tex", "\\usepackage{" .. dir .. "/mysty}\\input{" .. dir .. "/defs}\n"
      .. "\\renewcommand{\\R}{\\mathbf{R}}")
    local definitions = preamble.document(dir .. "/main.tex")
    for _, name in ipairs({"mysty.sty", "defs.tex", "main.tex"}) do os.remove(dir .. "/" .. name) end
    lfs.rmdir(dir)
    equal(definitions["\\R"].def, "\\newcommand{\\R}{\\mathbf{R}}")
    equal(definitions["\\S"].def, "\\newcommand{\\S}{\\mathbf{S}}")
  end,

  ["document: \\providecommand keeps a package's definition, a later \\renewcommand in an input beats the preamble's"] = function()
    local dir = os.tmpname()
    os.remove(dir)
    lfs.mkdir(dir)
    local function write(name, text)
      local f = assert(io.open(dir .. "/" .. name, "w"))
      f:write(text)
      f:close()
    end
    write("mysty.sty", "\\newcommand{\\E}{\\mathbb{E}}")
    write("chapter.tex", "\\renewcommand{\\P}{\\mathrm{P}}")
    write("main.tex", "\\usepackage{" .. dir .. "/mysty}\\providecommand{\\E}{E}\\providecommand{\\Q}{Q}\n"
      .. "\\newcommand{\\P}{\\mathbb{P}}\n\\input{" .. dir .. "/chapter}")
    local definitions = preamble.document(dir .. "/main.tex")
    for _, name in ipairs({"mysty.sty", "chapter.tex", "main.tex"}) do os.remove(dir .. "/" .. name) end
    lfs.rmdir(dir)
    equal(definitions["\\E"].def, "\\newcommand{\\E}{\\mathbb{E}}")
    equal(definitions["\\Q"].def, "\\newcommand{\\Q}{Q}")
    equal(definitions["\\P"].def, "\\newcommand{\\P}{\\mathrm{P}}")
  end,

  ["read: a \\usepackage whose brace never closes ends"] = function()
    local definitions, packages = read("\\newcommand{\\a}{a}\\verb|\\usepackage{| text")
    equal(packages, {})
    equal(definitions["\\a"].def, "\\newcommand{\\a}{a}")
    read("\\usepackage{x")
    read("\\input{x")
    read("\\usepackage[x")
  end,

  ["document: a file input twice is read twice, a package once, and a cycle ends"] = function()
    local dir = os.tmpname()
    os.remove(dir)
    lfs.mkdir(dir)
    local function write(name, text)
      local f = assert(io.open(dir .. "/" .. name, "w"))
      f:write(text)
      f:close()
    end
    write("defs.tex", "\\newcommand{\\x}{1}\\input{" .. dir .. "/defs}")
    write("pkg.sty", "\\newcommand{\\y}{1}")
    write("main.tex", "\\input{" .. dir .. "/defs}\\renewcommand{\\x}{2}\\input{" .. dir .. "/defs}\n"
      .. "\\usepackage{" .. dir .. "/pkg}\\renewcommand{\\y}{2}\\usepackage{" .. dir .. "/pkg}")
    local definitions = preamble.document(dir .. "/main.tex")
    for _, name in ipairs({"defs.tex", "pkg.sty", "main.tex"}) do os.remove(dir .. "/" .. name) end
    lfs.rmdir(dir)
    equal(definitions["\\x"].def, "\\newcommand{\\x}{1}")
    equal(definitions["\\y"].def, "\\newcommand{\\y}{2}")
  end,

  ["document follows \\input and \\include, and skips a missing file"] = function()
    local dir = os.tmpname()
    os.remove(dir)
    lfs.mkdir(dir)
    local function write(name, text)
      local f = assert(io.open(dir .. "/" .. name, "w"))
      f:write(text)
      f:close()
    end
    write("braced.tex", "\\newcommand{\\a}{a}")
    write("bare.tex", "\\newcommand{\\b}{b}")
    write("chapter.tex", "\\newcommand{\\c}{c}")
    write("commented.tex", "\\newcommand{\\d}{d}")
    write("main.tex", "\\input{" .. dir .. "/braced}\\input " .. dir .. "/bare.tex\n"
      .. "\\include{" .. dir .. "/chapter}\\input{" .. dir .. "/missing}\n"
      .. "% \\input{" .. dir .. "/commented}\n")
    local definitions = preamble.document(dir .. "/main.tex")
    for _, name in ipairs({"braced", "bare", "chapter", "commented", "main"}) do
      os.remove(dir .. "/" .. name .. ".tex")
    end
    lfs.rmdir(dir)
    equal(definitions["\\a"].def, "\\newcommand{\\a}{a}")
    equal(definitions["\\b"].def, "\\newcommand{\\b}{b}")
    equal(definitions["\\c"].def, "\\newcommand{\\c}{c}")
    equal(definitions["\\d"], nil)
  end,

  ["the macros a source uses, control symbols too"] = function()
    local names = preamble.uses("\\frac{a}{b} + \\1 + \\alpha")
    table.sort(names)
    equal(names, {"\\1", "\\alpha", "\\frac"})
  end,

  ["what MathJax can't read"] = function()
    equal(preamble.problem("\\mathpalette\\x{y}"), "uses \\mathpalette")
    equal(preamble.problem("\\x@helper{x}"), "uses an internal (@) macro")
    equal(preamble.problem("\\frac{1}{2}"), nil)
  end,

  -- (graphicx's turns by 180 degrees about any origin, mirrors, and
  -- scales by any factor but 0, which tex8web.js defines for MathJax. A
  -- turn by another angle, an angle or factor given as an argument, the
  -- keys x and y, \resizebox, \mathpalette, and \raisebox{\depth} are not)
  ["graphicx boxes MathJax can read, and those it can't"] = function()
    for _, body in ipairs({
      "\\rotatebox[origin=c]{180}{$\\iota$}", "\\reflectbox{$\\in$}", "\\reflectbox{$#1$}",
      "\\rotatebox[origin=l]{180}{$\\iota$}", "\\rotatebox[origin=r]{180}{$\\iota$}",
      "\\rotatebox[origin=lc]{180}{$\\iota$}", "\\rotatebox[origin=rc]{180}{$\\iota$}",
      "\\rotatebox[origin=c]{-180}{$\\iota$}", "\\rotatebox[origin=c]{540}{$\\iota$}",
      "\\rotatebox[origin=c,units=-360]{180}{$\\iota$}", "\\rotatebox[origin=c]{180}{\\ensuremath{\\iota}}",
      "\\scalebox{-1}[1]{$\\in$}", "\\scalebox{2}{$x$}", "\\scalebox{0.5}{$x$}", "\\scalebox{.5}{$x$}",
      "\\rotatebox{180}{$\\iota$}", "\\rotatebox[origin=B]{180}{$y$}", "\\rotatebox[origin=b]{180}{$y$}",
      "\\rotatebox[origin=t]{180}{$\\iota$}", "\\scalebox{1}[-1]{$A$}", "\\scalebox{-1}{$A$}",
      "\\scalebox{2}[1]{$x$}", "\\reflectbox{\\(\\in\\)}", "\\mathrel{\\reflectbox{$\\in$}}", "\\reflectbox{#1}",
      -- (a box's size in \raisebox's brackets keeps the box's height or depth)
      "\\raisebox{0pt}[\\height][0pt]{$x$}", "\\raisebox{0pt}[0pt][\\depth]{$x$}",
      "\\raisebox{0pt}[\\totalheight]{\\rotatebox[origin=c]{180}{$\\iota$}}",
    }) do
      equal({body, preamble.problem(body)}, {body})
    end
    for _, body in ipairs({
      "\\rotatebox[origin=c]{90}{$x$}", "\\rotatebox{45}{$x$}", "\\rotatebox[origin=c]{#1}{$\\iota$}",
      "\\resizebox{1em}{!}{$x$}", "\\mathrel{\\mathpalette\\reflect\\in}",
      "\\scalebox{#1}{$x$}", "\\scalebox{0}{$x$}", "\\scalebox{1}[\\factor]{$|$}", "\\scalebox{2}[#1]{$x$}",
      "\\scalebox{2}[0]{$x$}", "\\rotatebox[x=1pt,y=1pt]{180}{$x$}",
      "\\raisebox{\\depth}{\\rotatebox{180}{$\\iota$}}", "\\raisebox{-.5\\height}{$x$}",
      "\\raisebox{-\\totalheight}{$x$}", "\\raisebox{\\width}{$x$}", "\\raisebox{{x}\\rotatebox{90}{x}",
      -- an unclosed [ or group, which must not stop the build
      "\\scalebox{2}[{x}", "\\scalebox{2", "\\rotatebox[origin=c{180}{x}", "\\rotatebox{180",
    }) do
      equal({body, preamble.problem(body) ~= nil}, {body, true})
    end
  end,
}
