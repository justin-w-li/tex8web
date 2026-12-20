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
