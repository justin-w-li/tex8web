-- The writer's files named like tex4ht's configuration files. tex4ht
-- reads <N>.4ht for each name N in \@filelist, at the first file of that
-- name, and a writer's glossary.tex would get glossary.4ht's configuration.
-- M.probe runs LaTeX up to \begin{document} with TeX's record of the run
-- (-recorder), and writes the names that are the writer's to
-- <job>.own4ht in the build directory, which tex8web-hooks.sty reads.
local files = require "tex8web.files"

local M = {}

-- The extensions of a package's or class's files: a writer's file of such
-- a name can be a copy of the tree's file, which needs its .4ht.
local kept = {}
for ext in ("sty cls def clo cfg ldf fd bbx cbx lbx"):gmatch("%S+") do kept[ext] = true end
-- The plain TeX macro files that a .4ht configures and that TeX Live does
-- not ship as .tex. A writer's copy of one needs its .4ht, as does a copy
-- of a .tex file of TeX's trees, such as the epsf.tex that old documents
-- ship.
local plain = {psfig = true, diagrams = true, fig4tex = true, dratex = true, DraTex = true}

-- the physical path of the folder dir, or nil
local function real(dir)
  local here = lfs.currentdir()
  if not lfs.chdir(dir) then return end
  local path = lfs.currentdir()
  lfs.chdir(here)
  return path
end

local function inside(path, dirs)
  for _, dir in ipairs(dirs) do
    if path == dir or path:sub(1, #dir + 1) == dir .. "/" then return true end
  end
  return false
end

-- the physical path of the file path, from the folder here
local cache = {}
local function physical(path, here)
  if not path:find("^/") then path = here .. "/" .. path end
  local dir, name = path:match("^(.*)/([^/]*)$")
  if dir == "" then dir = "/" end
  if cache[dir] == nil then cache[dir] = real(dir) or false end
  return cache[dir] and cache[dir]:gsub("/$", "") .. "/" .. name or path
end

-- the paths that kpsewhich prints for names, one a line
local function kpsewhich(args, names)
  local quoted = {}
  for _, name in ipairs(names) do
    -- (a name that kpsewhich would read as an option)
    if not name:find("^%-") then quoted[#quoted + 1] = files.quote(name) end
  end
  if #quoted == 0 then return {} end
  local pipe = io.popen("kpsewhich " .. args .. table.concat(quoted, " "))
  local paths = {}
  for path in pipe:read("a"):gmatch("[^\n]+") do paths[#paths + 1] = path end
  pipe:close()
  return paths
end

local function stem(name) return name:match("^[^.]*") end

-- TeX's trees: the folders of $TEXMF
local function trees()
  local list = {}
  for tree in kpse.expand_braces("$TEXMF"):gmatch("[^:]+") do
    list[#list + 1] = real((tree:gsub("^!!", "")))
  end
  return list
end

-- Runs LaTeX to \begin{document} with par, LaTeX's parameters, and writes
-- <job>.own4ht. Without the run's list of files, as after a fatal error in
-- the preamble, it writes nothing, and tex4ht reads every .4ht. ownpkgs
-- names the writer's packages and classes beside the document that are no
-- copies of the tree's files (tex8web.mk4).
function M.probe(par, ownpkgs, root)
  local dir = par.builddir ~= "" and par.builddir or "."
  local base = dir .. "/" .. par.input
  os.remove(base .. ".own4ht")
  os.remove(base .. ".filelist")
  -- (make4ht's command, as htlatex.htlatex runs it, without its line in
  -- the log and its list of the log's errors, which the run after this
  -- one gives again)
  local probe = {}
  for key, value in pairs(par) do probe[key] = value end
  probe.packages = "\\def\\web@filelistprobe{}" .. par.packages
  probe.interaction = "batchmode"
  probe.build_dir_arg = par.builddir ~= "" and "--output-directory=" .. par.builddir or ""
  os.execute((Make.latex_command .. " > /dev/null 2>&1") % probe)
  local list, record = files.read(base .. ".filelist"), files.read(base .. ".fls") or ""
  os.remove(base .. ".filelist")
  os.remove(base .. ".fls")
  if not list then return end
  -- (the document's name too: a file that the first run writes, such as
  -- elsarticle's \jobname.spl, is in \@filelist from the second run on,
  -- and the document itself is a file of that name that the run read)
  local entries, wanted, seen = {}, {stem(par.input) .. ".4ht"}, {[stem(par.input)] = true}
  for entry in list:gmatch("[^\n]+") do
    entries[#entries + 1] = entry
    local name = not entry:find("/") and stem(entry)
    if name and name ~= "" and not seen[name] then
      seen[name] = true
      wanted[#wanted + 1] = name .. ".4ht"
    end
  end
  local configured = {}
  for _, path in ipairs(kpsewhich("", wanted)) do configured[stem(path:match("[^/]*$"))] = true end
  if not next(configured) then return end
  local tex = trees()
  local tex8web = {real(root .. "/tex")}
  -- (the files that the run read, of the names that have a .4ht: tree
  -- holds the names of those found in TeX's trees, and own the writer's
  -- files by name)
  record = "\n" .. record
  local here = record:match("\nPWD ([^\n]+)") or lfs.currentdir()
  local tree, own, read = {}, {}, {}
  for kind, path in record:gmatch("\n(%u+) ([^\n]+)") do
    local name = path:match("[^/]*$")
    local n = stem(name)
    if kind == "INPUT" and configured[n] and not name:find("%.4ht$") then
      local full = physical(path, here)
      -- (tex8web's files are not the writer's)
      if not inside(full, tex8web) then
        read[n] = true
        if inside(full, tex) then tree[n] = true else own[name] = n end
      end
    end
  end
  local pkgs = {}
  for _, name in ipairs(ownpkgs) do pkgs[name] = true end
  local function copy(name) return kept[name:match("%.([^.]*)$") or ""] and not pkgs[name] end
  -- (a .tex file of that name in TeX's trees, for the names not yet kept)
  local names, texfile = {}, {}
  for n in pairs(configured) do names[#names + 1] = n .. ".tex" end
  for _, path in ipairs(kpsewhich("-all ", names)) do
    if inside(physical(path, lfs.currentdir()), tex) then texfile[stem(path:match("[^/]*$"))] = true end
  end
  -- (a name is the writer's when no file of TeX's has it and none of the
  -- writer's files of that name can be a copy. Otherwise the writer's
  -- other files of that name move to the end of \@filelist.)
  local mark, last, provided, copied = {}, {}, {}, {}
  local function keep(n) return texfile[n] or plain[n] end
  for name, n in pairs(own) do
    if copy(name) then copied[n] = true end
  end
  for name, n in pairs(own) do
    if not (copy(name) or keep(n)) then
      if tree[n] or copied[n] then last[name] = true else mark[n] = true end
    end
  end
  -- (a name in \@filelist that no file read has: a name that a file gives
  -- in \ProvidesFile, which tex4ht.sty's \@providesfile lists. It is the
  -- writer's when no file has that name, as for a file in a subfolder, or
  -- when kpsewhich finds a file outside TeX's trees.)
  for _, entry in ipairs(entries) do
    local n = not entry:find("/") and stem(entry)
    if n and configured[n] and not read[n] and not copy(entry) and not keep(n) then
      provided[#provided + 1] = entry
    end
  end
  local found = {}
  for _, path in ipairs(kpsewhich("", provided)) do
    local name = path:match("[^/]*$")
    found[name] = found[name] or inside(physical(path, lfs.currentdir()), tex) and "tree" or "own"
  end
  for _, entry in ipairs(provided) do
    local where = found[entry] or found[entry .. ".tex"]
    if where ~= "tree" then mark[stem(entry)] = true end
  end
  local lines = {}
  for n in pairs(mark) do lines[#lines + 1] = "m" .. n end
  table.sort(lines)
  for _, entry in ipairs(entries) do
    if last[entry] then
      lines[#lines + 1] = "l" .. entry
      last[entry] = nil
    end
  end
  if #lines == 0 then return end
  local file = assert(io.open(base .. ".own4ht", "w"))
  file:write(table.concat(lines, "\n"), "\n")
  file:close()
end

return M
