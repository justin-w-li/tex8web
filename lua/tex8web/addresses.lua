-- Addresses that keep their target when text is added before it. tex4ht
-- numbers its anchors in order (x1-3004r1), so a link that a reader shared
-- lands on another target after such an edit. An anchor that a \label names
-- gets an id from the label's key. A theorem or box without a label gets
-- one from its kind and name, or else from its section, its kind, and its
-- count among the unnamed ones of that kind in the section. Headings, and
-- figures and tables with a caption, keep the ids that make4ht's sectionid
-- gives them from their titles. Each old id
-- stays on an empty anchor before the new one, with the class
-- tex8web-old-id, so that a link shared before still lands.
local dom = require "tex8web.dom"

local M = {}

-- Unicode's categories, shipped with make4ht for its sectionid filter
local chardata

-- text as an id: its letters and digits, the ASCII characters of keep, and
-- a hyphen for each run of other characters. If lower, the letters are in
-- lower case and without accents, as in sectionid's ids.
local function id_text(text, keep, lower)
  chardata = chardata or require "make4ht-char-def"
  local out = {}
  for _, code in utf8.codes(text) do
    local char, info = utf8.char(code), chardata[code] or {}
    if char:find("^[%w" .. keep .. "]$") or code > 127 and (info.category or ""):find("^[ln]") then
      if lower then
        local lc = info.lccode or code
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

local function path(par, name)
  return require("mkutils").file_in_builddir(name, par)
end

-- the first label of each anchor, from the .aux of the document and of
-- each file it includes, where latex.4ht writes \newlabel{key}{{\rEfLiNK
-- {anchor}...
local function labels(par)
  local found = {}
  local function read(name)
    local file = io.open(path(par, name))
    if not file then return end
    for line in file:lines() do
      local key, anchor = line:match("^\\newlabel{([^}]*)}{{\\rEfLiNK{([^}]*)}")
      if key then
        found[anchor] = found[anchor] or key
      else
        local included = line:match("^\\@input{([^}]*)}")
        if included then read(included) end
      end
    end
    file:close()
  end
  read(par.input .. ".aux")
  return found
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
-- number has a digit, or is a capital letter alone, as in "Theorem A".
function M.kind_name(head)
  head = head:gsub("\194\160", " "):gsub("%s+", " "):gsub("^ ", ""):gsub("[ .]+$", "")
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
    if not el or renamed[old] or base == "" then return end
    local id, n = base, 1
    while used[id] do
      n = n + 1
      id = base .. "-" .. n
    end
    used[id], renamed[old] = true, id
    el:set_attribute("id", id)
    local class = ((el:get_attribute("class") or "") .. " tex8web-old-id"):gsub("^ ", "")
    local alias = el:create_element("a", {id = old, class = class})
    -- (before an anchor, as the preview card of an equation's link reads
    -- the display after it: tex8web-page.js; first in any other element,
    -- so that the rules for an element after another still apply)
    if el:get_element_name() ~= "a" then
      el:add_child_node(alias, 1)
      return
    end
    local parent = el:get_parent()
    for i, child in ipairs(parent:get_children()) do
      if child == el then
        parent:add_child_node(alias, i)
        break
      end
    end
  end

  local skip = titled(par)
  local keys = labels(par)
  -- (labels first, in the order of the page, as the writer chose them)
  for _, el in ipairs(with_ids) do
    local key = keys[el:get_attribute("id")]
    if key and not skip[el:get_attribute("id")] then rename(el:get_attribute("id"), id_text(key, "._")) end
  end

  -- theorems and boxes by their # links, which page.permalinks puts in
  -- their heads, in the order of the page, with the heading of each
  local section, counts = nil, {}
  local function walk(el)
    local name = el:get_element_name()
    if is_heading(el) and el:get_attribute("id") then
      section, counts = el:get_attribute("id"), {}
    elseif name == "a" and dom.has_class(el, "tex8web-permalink") and not dom.closest(el, is_heading) then
      local old = (el:get_attribute("href") or ""):match("^#(.+)")
      local kind, title = M.kind_name(text(el:get_parent()))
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

  for _, a in ipairs(document:query_selector("[href]")) do
    local new = renamed[(a:get_attribute("href")):match("^#(.+)") or ""]
    if new then a:set_attribute("href", "#" .. new) end
  end
  return document
end

return M
