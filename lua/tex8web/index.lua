-- The indexes and glossaries, which make4ht does not build: after the first
-- LaTeX run, makeindex on each index, and makeglossaries; then each again
-- before one more LaTeX run while its input changes. Each number in an
-- index counts \index commands and links back to its \index (see "Indexes"
-- in CONTRIBUTING.md).
local bibliography = require "tex8web.bibliography"
local files = require "tex8web.files"
local indexing = require "make4ht-indexing"

local log = logging.new("tex8web")

local M = {}

-- makeindex is given offset + n in place of each \index's page: a number
-- no entry's text holds, so M.link can replace each one wherever it is.
-- (make4ht-indexing.lua's fix_idx_pages, not used here, takes the numbers
-- after an entry's first ^, [, or comma as its pages, so it misreads a
-- number in $L^2$ or "Theorem, 2nd form".)
local offset = 1000000

-- the indexes the document prints, as {name =, options =}: imakeidx's, from
-- the commands tex8web-hooks.sty records in the .aux, or else makeidx's
-- .idx, if there is one. Only makeindex's options are kept, as makeindex
-- runs in place of xindy.
function M.indexes(aux, input, has_idx)
  local found = {}
  for program, options, name in aux:gmatch("%% tex8web index: (%S+) +(.-) *(%S+)%.idx\n") do
    found[#found + 1] = {name = name, options = program == "makeindex" and options or ""}
  end
  if #found == 0 and has_idx then found[1] = {name = input, options = ""} end
  return found
end

-- the .ind with each number from M.prepare made a link to its \index
-- (map: make4ht-indexing.lua's parse_idx map, keyed by those numbers)
function M.link(ind, map)
  return (ind:gsub("%d+", function(number)
    local entry = map[tonumber(number)]
    if not entry then return end
    return "\\Link[" .. entry.file .. "]{" .. entry.dest .. "}{}" .. entry.locator .. "\\EndLink{}"
  end))
end

-- the .idx for makeindex, with the numbers past offset, and the map for
-- M.link, from tex4ht's .idx (a \beforeentry before each \indexentry)
function M.prepare(idx)
  local parsed = indexing.parse_idx(idx)
  local map = {}
  for n, entry in pairs(parsed.map) do
    -- (entry.locator comes from \Configure{makeindex})
    entry.locator = entry.locator or tostring(n)
    map[offset + n] = entry
  end
  return (parsed.idx:gsub("(\\indexentry[^\n]*{)(%d+)}", function(head, n)
    return head .. offset + tonumber(n) .. "}"
  end)), map
end

-- the text of each index's .idx last given to makeindex, without the file
-- names, by the index's name
local given = {}

-- each index the document prints, as M.indexes gives it, with the text of
-- its .idx (written) and that text without the file names (compared, as
-- given holds it); and the build directory
local function found(par)
  local dir = (par.builddir ~= "" and par.builddir) or "."
  local aux = files.read(dir .. "/" .. par.input .. ".aux") or ""
  local indexes = M.indexes(aux, par.input, lfs.attributes(dir .. "/" .. par.input .. ".idx"))
  for _, index in ipairs(indexes) do
    index.written = files.read(dir .. "/" .. index.name .. ".idx") or ""
    -- (tex4ht writes the page's file name in \beforeentry only from the
    -- second LaTeX run, and a link to the page's file is written #id)
    index.compared = index.written:gsub("\\beforeentry{[^}]*}", "")
  end
  return indexes, dir
end

-- the names of the stale indexes: those whose .idx changed since it was last sorted
function M.stale(par)
  local names = {}
  for _, index in ipairs((found(par))) do
    if given[index.name] ~= index.compared then names[#names + 1] = index.name end
  end
  return names
end

-- runs makeindex with imakeidx's options on each index, or with changed, on
-- each index whose .idx changed since it was last sorted. Returns whether
-- it ran. A style file is found in the document's directory, where make4ht
-- runs. makeindex runs in the build directory because it does not write
-- the .ind to a directory above it (openout_any = p). -r: the numbers are
-- not pages, so three \index in a row are not a range. A failed run is a
-- warning, as for the bibliography.
local function sort(par, changed)
  local ran = false
  local indexes, dir = found(par)
  -- (the document's directory from the build directory, or a link to it
  -- there, as files.searchable gives it)
  local styles = files.searchable(lfs.currentdir(), dir, "tex8web-doc-") .. ":" .. (os.getenv("INDEXSTYLE") or "")
  for _, index in ipairs(indexes) do
    if not changed or given[index.name] ~= index.compared then
      given[index.name], ran = index.compared, true
      local options = index.options:gsub("%S+", files.quote)
      local command = "cd " .. files.quote(dir) .. " && INDEXSTYLE=" .. files.quote(styles)
        .. " makeindex -q -r -i -t " .. files.quote(index.name .. ".ilg") .. " -o " .. files.quote(index.name .. ".ind")
        .. " " .. options
      log:info("index: " .. command)
      indexing.load_enc()
      local idx, map = M.prepare(index.written)
      local makeindex = io.popen(command, "w")
      makeindex:write(idx)
      local ind = dir .. "/" .. index.name .. ".ind"
      local text = makeindex:close() and files.read(ind)
      if text then
        local f = io.open(ind, "w")
        f:write(M.link(text, map))
        f:close()
      else
        log:warning("the index failed (" .. command .. ")")
      end
    end
  end
  return ran
end

-- makeindex on each index, after the first LaTeX run
function M.run(par)
  sort(par)
  return 0
end

-- makeindex on each index whose .idx changed since it was sorted. Returns
-- whether it ran. (minted writes no ids for a listing's lines in the first
-- LaTeX run when the listing is not in its cache, as its default
-- highlightmode=fastfirst highlights the listing only after that run. So
-- the ids of the \index commands after the listing change in the second
-- run, and an \index escaped inside the listing is first written then.)
function M.again(par)
  return sort(par, true)
end

-- the text of the glossaries' input files (.glo, .acn, ...) last given to
-- makeglossaries
local sorted

-- when this build started: tex8web.mk4 loads this file before the first
-- LaTeX run
local started = os.time()

-- the style file's name, if the document has \makeglossaries (glossaries
-- writes it to the .aux then; \makenoidxglossaries sorts in LaTeX and
-- writes none), and the input files of the glossaries listed in the .aux
local function inputs(par)
  local dir = (par.builddir ~= "" and par.builddir) or "."
  local aux = files.read(dir .. "/" .. par.input .. ".aux") or ""
  local style = aux:match("\\@istfilename{([^}]*)}")
  if not style then return end
  local found = {}
  for ext in aux:gmatch("\\@newglossary{[^}]*}{[^}]*}{[^}]*}{([^}]*)}") do
    found[#found + 1] = files.read(dir .. "/" .. par.input .. "." .. ext) or ""
  end
  return style, table.concat(found, "\0")
end

-- runs makeglossaries if the document has \makeglossaries and the
-- glossaries' input files changed since the last run. Returns whether it
-- ran. A failed run is a warning, as for the index.
local function makeglossaries(par)
  local style, text = inputs(par)
  if not style or text == sorted then return false end
  sorted = text
  local dir = (par.builddir ~= "" and par.builddir) or "."
  -- (glossaries writes its style file to the build directory, the working
  -- directory of makeindex or xindy after -d; with \noist, the document's
  -- own is next to the document, where make4ht runs. A style file in the
  -- build directory from before this build is one that glossaries wrote
  -- before the document had \noist)
  local own = lfs.currentdir() .. "/" .. style
  local written = lfs.attributes(dir .. "/" .. style, "modification")
  local option = ""
  if not (written and written >= started) and lfs.attributes(own) then option = " -s " .. files.quote(own) end
  local command = "makeglossaries -q" .. option .. " -d " .. files.quote(dir) .. " " .. files.quote(par.input)
  log:info("glossaries: " .. command)
  -- (texlua's os.execute returns the exit status, not Lua 5.3's true)
  if os.execute(command .. " > /dev/null") ~= 0 then log:warning("the glossaries failed (" .. command .. ")") end
  return true
end

-- makeglossaries, after the first LaTeX run
function M.glossaries(par)
  makeglossaries(par)
  return 0
end

-- makeglossaries, makeindex, and LaTeX again, after LaTeX has settled,
-- while the glossaries' or indexes' input files or LaTeX's cross-references
-- change: an entry used only in the description of another reaches the .glo
-- only when the glossary is printed (the glossaries manual asks for a second
-- makeglossaries run then), and a glossary that first has entries then adds
-- a heading to the table of contents. Returns LaTeX's status.
function M.glossaries_again(par)
  -- (the checksums before this loop's last LaTeX run, nil before it
  -- runs LaTeX)
  local before
  for _ = 1, bibliography.runs do
    local glossaries, indexes = makeglossaries(par), M.again(par)
    if not (glossaries or indexes or before and bibliography.changed(par, before)) then return 0 end
    before = bibliography.snapshot(par)
    -- (required here, as it needs make4ht's Make, which the unit tests lack)
    local status = require("make4ht-htlatex").htlatex(par)
    if status ~= 0 then return status end
  end
  -- (a stale index links to ids the page may not have)
  local _, text = inputs(par)
  local stale = M.stale(par)
  local more = " did not settle after " .. bibliography.runs .. " more LaTeX runs"
  if #stale > 0 then
    log:warning("the index " .. table.concat(stale, ", ") .. more .. ", so its links may name missing places")
  end
  if text ~= sorted or (#stale == 0 and bibliography.changed(par, before)) then
    log:warning("the glossaries" .. more)
  end
  return 0
end

return M
