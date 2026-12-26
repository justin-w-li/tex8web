-- Addresses that keep their target when text is added before it. tex4ht
-- numbers its anchors in order (x1-3004r1), so a link that a reader shared
-- lands on another target after such an edit. An anchor that a \label names
-- gets an id from the label's key. A heading gets one from its title as
-- plain text, which tex8web-text.tex writes to the .aux file as
-- \web@address{<anchor>}{<hex>}. A theorem or box without a label gets one
-- from its kind and name, or else from its section, its kind, and its
-- count among the unnamed ones of that kind in the section. Its name as
-- plain text comes in a comment that tex8web-text.tex puts in its head,
-- tex8web.name or tex8web.title, which is removed here. Figures and tables
-- with a caption keep the ids that make4ht's sectionid gives them.
local dom = require "tex8web.dom"

local M = {}

-- letters' lower case and base letter, shipped with make4ht for its
-- sectionid filter, which lists no other categories
local chardata
-- Unicode's general category of each mark, punctuation, symbol, space, and
-- control character (TeX Live's UnicodeData.txt), by its first letter
local categories

local function category(code)
  if not categories then
    categories = {}
    local file = assert(kpse.find_file("UnicodeData.txt"), "tex8web: no UnicodeData.txt in TeX Live")
    for line in io.lines(file) do
      local point, kind = line:match("^(%x+);[^;]*;([MPSZC])")
      if point and (kind ~= "C" or line:find("^%x+;[^;]*;Cc")) then categories[tonumber(point, 16)] = kind end
    end
  end
  return categories[code]
end

local function separator(code)
  local kind = category(code)
  return kind ~= nil and kind ~= "M"
end

-- text as an id: its letters, digits, and combining marks, the ASCII
-- characters of keep, and a hyphen for each run of other characters, which
-- are punctuation, symbols, spaces, and controls. If lower, the letters are
-- in lower case and without accents, as in sectionid's ids. An accent typed
-- as a combining mark is first composed with its letter (NFC), so that it
-- is dropped as well.
function M.id_text(text, keep, lower)
  chardata = chardata or require "make4ht-char-def"
  if text:find("[\128-\255]") then
    for _, code in utf8.codes(text) do
      if category(code) == "M" then
        text = require("lua-uni-normalize").NFC(text)
        break
      end
    end
  end
  local out = {}
  for _, code in utf8.codes(text) do
    local char = utf8.char(code)
    if char:find("^[%w" .. keep .. "]$") or code > 127 and not separator(code) then
      if lower then
        local lc = (chardata[code] or {}).lccode or code
        local base = (chardata[lc] or {}).shcode or lc
        for _, c in ipairs(type(base) == "table" and base or {base}) do out[#out + 1] = utf8.char(c) end
      else
        out[#out + 1] = char
      end
    else
      out[#out + 1] = " "
    end
  end
  return (table.concat(out):gsub(" +", "-"):gsub("^%-", ""):gsub("%-$", ""))
end
local id_text = M.id_text

local function path(par, name)
  return require("mkutils").file_in_builddir(name, par)
end

local function unhex(hex)
  return (hex:gsub("%x%x", function(byte) return string.char(tonumber(byte, 16)) end))
end

-- the first label of each anchor, and the text of each heading's anchor,
-- from the .aux of the document and of each file it includes, where
-- latex.4ht writes \newlabel{key}{{\rEfLiNK{anchor}..., and
-- tex8web-text.tex \web@address{anchor}{text in hex}
local function labels(par)
  local keys, headings = {}, {}
  local function read(name)
    local file = io.open(path(par, name))
    if not file then return end
    for line in file:lines() do
      local key, anchor = line:match("^\\newlabel{([^}]*)}{{\\rEfLiNK{([^}]*)}")
      local heading, hex = line:match("^\\web@address{([^}]*)}{(%x*)}")
      if key then
        keys[anchor] = keys[anchor] or key
      elseif heading then
        headings[heading] = unhex(hex)
      else
        local included = line:match("^\\@input{([^}]*)}")
        if included then read(included) end
      end
    end
    file:close()
  end
  read(par.input .. ".aux")
  return keys, headings
end

-- the anchors that sectionid names from the .4tc (make4ht-sectionid.lua)
local function titled(par)
  local found = {}
  local file = io.open(path(par, par.input .. ".4tc"))
  if not file then return found end
  for line in file:lines() do
    local id = line:match("a:TocLink.-{.-}{(.-)}")
    if id then found[id] = true end
  end
  file:close()
  return found
end

-- each other document whose labels xr read, by its .xref in the .fls: the
-- ids that its tex8web build gave its anchors, from the .ids that M.run
-- writes beside its .aux, and the names of its pages in its .xref.
-- xr-hooks.4ht links to the folder of \externaldocument's file followed by
-- such a name. TeX records the .xref under the name it opened, which ends
-- with that folder and the file's name.
local function external(par)
  local others = {}
  local mine = lfs.attributes(path(par, par.input .. ".xref")) or {}
  local fls = io.open(path(par, par.input .. ".fls"))
  if not fls then return others end
  local seen = {}
  for recorded in fls:read("a"):gmatch("INPUT ([^\n]-)%.xref\n") do
    local name = recorded:gsub("^%./", "")
    local ids, at = not seen[name] and io.open(name .. ".ids"), lfs.attributes(name .. ".xref") or {}
    seen[name] = true
    if ids and not (at.ino == mine.ino and at.dev == mine.dev) then
      local other = {name = name, pages = {}, ids = {}}
      for line in ids:lines() do
        local old, id = line:match("^(%S+) (%S+)$")
        if old then other.ids[old] = id end
      end
      for line in io.lines(name .. ".xref") do
        other.pages[#other.pages + 1] = line:match("^\\:CrossWord{%)F%d+F%-}{([^}]*)}")
      end
      others[#others + 1] = other
    end
    if ids then ids:close() end
  end
  fls:close()
  return others
end

-- the other document that a link to page leads to
local function linked(others, page)
  for _, other in ipairs(others) do
    local base = other.name:match("[^/]*$")
    for _, name in ipairs(other.pages) do
      local folder = page:sub(-#name) == name and page:sub(1, -#name - 1)
      if folder and other.name:sub(-#folder - #base) == folder .. base then return other end
    end
  end
end

-- el's text, without the # link and the math
local function text(el)
  local parts = {}
  local function walk(node)
    if node:is_text() then
      parts[#parts + 1] = node:get_text()
    elseif node:is_element() and node:get_element_name() ~= "mjx-container"
        and not dom.has_class(node, "tex8web-permalink") then
      for _, child in ipairs(node:get_children()) do walk(child) end
    end
  end
  walk(el)
  return (table.concat(parts):gsub("\\%(.-\\%)", ""))
end

-- a theorem's or box's head as its kind and name: "Theorem 1.2 (Schur's
-- lemma).", "1.2 Theorem (Schur's lemma)." under amsthm's \swapnumbers,
-- and a box's "Note 1: A box" have names, "Proposition 1.4." has none. The
-- number has a digit, or is a capital letter alone, as in "Theorem A". A
-- kind in a script without spaces may have its number right after it, as
-- in "定理1.2".
function M.kind_name(head)
  head = head:gsub("\194\160", " "):gsub("%s+", " "):gsub("^ ", ""):gsub("[ .]+$", "")
    :gsub("^(%S-[\128-\255])(%d)", "%1 %2")
  local words, number = {}, nil
  for word in head:gmatch("%S+") do words[#words + 1] = word end
  for i, word in ipairs(words) do
    if word:find("^%(") then break end
    local bare = word:gsub("[%p]+$", "")
    if bare:find("^[%w.]*%d[%w.]*$") or i > 1 and bare:find("^%u$") then
      number = i
      break
    end
  end
  -- (the kind's words, and the first word after the kind and number)
  local first, last, after = 1, (number or 0) - 1, (number or 0) + 1
  if number == 1 or not number then
    first = number and 2 or 1
    last = #words
    for i = first, #words do
      if words[i]:find("^%(") then
        last = i - 1
        break
      end
    end
    after = last + 1
  end
  local kind = table.concat(words, " ", first, last)
  local rest = table.concat(words, " ", after)
  local name = rest:match("^(%b())$")
  name = name and name:sub(2, -2) or rest:gsub("^[%s%p]+", "")
  return kind, name ~= "" and name or nil
end

-- a name as an id, in lower case, without apostrophes ("schurs-lemma")
local function slug(name)
  return id_text(name:gsub("'", ""):gsub("\226\128\153", ""), "", true)
end

local function is_heading(el)
  return el:get_element_name():match("^h[1-6]$") ~= nil
end

-- the mark that tex8web-text.tex writes in a theorem's head, or
-- tex8web-boxes.tex in a box's title: <!--tex8web.name text in hex--> for
-- the name, or <!--tex8web.title text in hex--> for the whole title. (No
-- hyphen: luaxml's HTML parser, which reads a page that is not XML, drops
-- a single hyphen in a comment and doubles the character after it.)
local function mark(node)
  return (dom.comment_text(node) or ""):match("^%s*tex8web%.(%a+)%s+(%x*)%s*$")
end

-- the kind and text of the first mark in el
local function marked(el)
  for _, node in ipairs(el:get_children()) do
    local kind, hex = mark(node)
    if kind then return kind, unhex(hex) end
    if node:is_element() then
      kind, hex = marked(node)
      if kind then return kind, hex end
    end
  end
end

function M.run(document, par)
  local by_id, used = {}, {}
  local with_ids = document:query_selector("[id]")
  for _, el in ipairs(with_ids) do
    by_id[el:get_attribute("id")] = el
    used[el:get_attribute("id")] = true
  end
  local renamed = {}
  local function rename(old, base)
    local el = old and by_id[old]
    if not el or renamed[old] or base == "" or base == old then return end
    local id, n = base, 1
    while used[id] do
      n = n + 1
      id = base .. "-" .. n
    end
    used[id], renamed[old] = true, id
    el:set_attribute("id", id)
  end

  local skip = titled(par)
  local keys, headings = labels(par)
  -- (a heading that is renamed below gives up its id before the renames,
  -- so that another heading may take it: sectionid gives "spaces" to a
  -- heading "$L^2$ spaces" added before "Spaces". The condition is the
  -- one that rename tests, so the id is never left on two elements.)
  for _, el in ipairs(with_ids) do
    local title = headings[el:get_attribute("id")]
    local old = title and el:get_parent():get_attribute("id")
    if old and slug(title) ~= "" and slug(title) ~= old then used[old] = nil end
  end
  -- (labels first, in the order of the page, as the writer chose them)
  for _, el in ipairs(with_ids) do
    local key = keys[el:get_attribute("id")]
    if key and not skip[el:get_attribute("id")] then rename(el:get_attribute("id"), id_text(key, "._")) end
  end
  -- headings by their text, in the order of the page: sectionid gives the
  -- id to the element around tex4ht's anchor, which it keeps
  local sections = {}
  for _, el in ipairs(with_ids) do
    local title = headings[el:get_attribute("id")]
    if title then
      sections[el] = el:get_parent():get_attribute("id")
      rename(sections[el], slug(title))
    end
  end

  -- theorems and boxes by their # links, which page.permalinks puts in
  -- their heads, in the order of the page, with the heading of each. The
  -- kind is read from the head, and the name from its mark, or from the
  -- head where no hook wrote one.
  local section, counts = nil, {}
  local function walk(el)
    local name = el:get_element_name()
    if is_heading(el) and el:get_attribute("id") then
      section, counts = el:get_attribute("id"), {}
    elseif name == "a" and dom.has_class(el, "tex8web-permalink") and not dom.closest(el, is_heading) then
      local old = (el:get_attribute("href") or ""):match("^#(.+)")
      local which, given = marked(el:get_parent())
      local kind, title
      if which == "title" then kind, title = M.kind_name(given) end
      -- (or from the head, where the title gives no name: in plain text, a
      -- \newtcbtheorem's title has no space or colon around its number)
      if not title then kind, title = M.kind_name(text(el:get_parent())) end
      if which == "name" then title = given end
      kind, title = slug(kind), slug(title or "")
      if title ~= "" then
        rename(old, kind ~= "" and kind .. "-" .. title or title)
      elseif old and not renamed[old] and kind ~= "" then
        counts[kind] = (counts[kind] or 0) + 1
        rename(old, (section and section .. "-" or "") .. kind .. "-" .. counts[kind])
      end
    end
    if name ~= "mjx-container" then
      for _, child in ipairs(dom.elements(el)) do walk(child) end
    end
  end
  for _, main in ipairs(document:query_selector("main")) do walk(main) end

  -- tex4ht's anchors and their ids, for other documents' xr links: a
  -- heading's anchor stays in it, so its id is the heading's. (Written
  -- under another name first, so that a build of another document never
  -- reads a part of the file.)
  local lines, sectionid = {}, {}
  for el, old in pairs(sections) do
    sectionid[old] = true
    lines[#lines + 1] = el:get_attribute("id") .. " " .. el:get_parent():get_attribute("id")
  end
  for old, id in pairs(renamed) do
    if not sectionid[old] then lines[#lines + 1] = old .. " " .. id end
  end
  table.sort(lines)
  local ids = path(par, par.input .. ".ids")
  local file = assert(io.open(ids .. ".tmp", "w"))
  for _, line in ipairs(lines) do file:write(line, "\n") end
  file:close()
  assert(os.rename(ids .. ".tmp", ids))
  local others = external(par)
  for _, a in ipairs(document:query_selector("[href]")) do
    local page, anchor = a:get_attribute("href"):match("^([^#]*)#(.+)")
    local other = page and page ~= "" and linked(others, page)
    local new = page == "" and renamed[anchor] or other and other.ids[anchor]
    if new then a:set_attribute("href", page .. "#" .. new) end
  end
  document:traverse_elements(function(el)
    local kept, removed = {}, false
    for _, node in ipairs(el:get_children()) do
      local text = dom.comment_text(node)
      if mark(node) then
        removed = true
      elseif text and text:find("tex8web") and (text:find("name") or text:find("title")) then
        error("tex8web: a name or title mark that addresses.lua cannot read: <!--" .. text .. "-->")
      else
        kept[#kept + 1] = node
      end
    end
    if removed then dom.set_children(el, kept) end
  end)
  return document
end

return M
