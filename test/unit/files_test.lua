-- files.lua: TeX's record of a LaTeX run's files
local files = require "tex8web.files"

local tests = {}

-- a record in a build directory other than the current one, as pdfTeX
-- writes it with --output-directory: files beside the document relative
-- to it, those of the build directory under its path (here given with a
-- trailing slash, which TeX keeps), and TeX's own by absolute paths
tests["recorded: build directory and files beside the document"] = function()
  local dir = os.tmpname()
  os.remove(dir)
  lfs.mkdir(dir)
  local f = assert(io.open(dir .. "/x.fls", "w"))
  f:write("PWD /doc\n", "INPUT /usr/share/texmf/tex/latex/base/article.cls\n", "INPUT x.tex\n",
    "INPUT " .. dir .. "//x.aux\n", "OUTPUT " .. dir .. "//x.aux\n", "INPUT ./x.toc\n", "INPUT x.toc\n",
    "OUTPUT " .. dir .. "//x.toc\n", "OUTPUT " .. dir .. "//part/ch.aux\n", "INPUT " .. dir .. "//part/ch.aux\n",
    "INPUT ./x.sty\n", "OUTPUT " .. dir .. "//x.dvi\n")
  f:close()
  local run = files.recorded(dir .. "/", "x")
  equal(run.read, {["x.aux"] = true, ["part/ch.aux"] = true})
  equal(run.written, {["x.aux"] = true, ["x.toc"] = true, ["part/ch.aux"] = true, ["x.dvi"] = true})
  equal(run.pre, {["x.aux"] = true})
  equal(run.beside, {["x.tex"] = true, ["x.toc"] = true, ["x.sty"] = true})
  os.remove(dir .. "/x.fls")
  lfs.rmdir(dir)
end

-- a record with the document's directory as the build directory (-B .),
-- where each file's name is relative to it
tests["recorded: the document's directory as the build directory"] = function()
  local f = assert(io.open("x-recorded-test.fls", "w"))
  f:write("INPUT ./x.aux\n", "OUTPUT ./x.aux\n", "INPUT x.toc\n", "OUTPUT ./x.toc\n", "INPUT /usr/share/texmf/article.cls\n")
  f:close()
  local run = files.recorded(".", "x-recorded-test")
  os.remove("x-recorded-test.fls")
  equal(run, {read = {["x.aux"] = true, ["x.toc"] = true}, written = {["x.aux"] = true, ["x.toc"] = true},
    beside = {}, pre = {["x.aux"] = true, ["x.toc"] = true}})
end

-- without a record, as after a run that stopped before it started one
tests["recorded: no record"] = function()
  equal(files.recorded("/nonexistent-tex8web-dir", "x"), {read = {}, written = {}, beside = {}, pre = {}})
end

return tests
