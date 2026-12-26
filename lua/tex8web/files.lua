-- Reading files, and quoting their names for the shell.
local M = {}

-- the file's text, or nil if it cannot be read
function M.read(path)
  local f = io.open(path)
  if not f then return end
  local s = f:read("*a")
  f:close()
  return s
end

-- The files that the last LaTeX run read and wrote, from TeX's record of
-- them, <job>.fls in the build directory dir (-recorder): read and
-- written, by their names in dir, and beside, the names of the files read
-- from the document's directory when dir is another directory. pre holds
-- the files of dir that the run read before it wrote them, which were
-- there before the run. TeX records a file under the name it opened: one
-- in dir with dir's path, and one beside the document relative to it, as
-- ./name or name.
function M.recorded(dir, job)
  local out, here = lfs.attributes(dir), lfs.attributes(".")
  local separate = out and not (out.ino == here.ino and out.dev == here.dev)
  local function clean(path) return (path:gsub("/%./", "/"):gsub("//+", "/"):gsub("^%./", "")) end
  local prefix = clean(dir .. "/")
  local read, written, beside, pre = {}, {}, {}, {}
  for kind, path in (M.read(dir .. "/" .. job .. ".fls") or ""):gmatch("(%u+) ([^\n]+)") do
    path = clean(path)
    local name = prefix ~= "" and path:sub(1, #prefix) == prefix and path:sub(#prefix + 1)
      or not separate and not path:find("^/") and path or nil
    if kind == "INPUT" and name then
      read[name] = true
      if not written[name] then pre[name] = true end
    elseif kind == "INPUT" and not path:find("^/") then
      beside[path] = true
    elseif kind == "OUTPUT" and name then
      written[name] = true
    end
  end
  return {read = read, written = written, beside = beside, pre = pre}
end

-- s quoted for a POSIX shell
function M.quote(s)
  return "'" .. s:gsub("'", "'\\''") .. "'"
end

-- A name for the folder dir that kpathsea reads as one folder on a search
-- path, and bibtex as one name in a list, from the build directory
-- builddir: dir itself, ".", when builddir is dir, or the name of a link to
-- dir in builddir. kpathsea splits a path at a colon, a semicolon, or a
-- comma, and expands braces and a $ before a variable's name, and it has
-- no way to quote them. So a folder whose path has one of these is reached
-- through the link, named with prefix and a checksum of the path, which
-- stays, as bin/tex8web's copy of a config does. dir is absolute.
function M.searchable(dir, builddir, prefix)
  if not dir:find("[:;,{}$]") then return dir end
  local a, b = lfs.attributes(dir), lfs.attributes(builddir)
  if a and b and a.ino == b.ino and a.dev == b.dev then return "." end
  local name = prefix .. md5.sumhexa(dir):sub(1, 8)
  local link = builddir .. "/" .. name
  if not lfs.symlinkattributes(link) then lfs.link(dir, link, true) end
  if not lfs.symlinkattributes(link) then error("tex8web: cannot make the link " .. link) end
  return name
end

return M
