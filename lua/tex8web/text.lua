-- The text around the math.
local assets = require "tex8web.assets"
local darksvg = require "tex8web.darksvg"
local dom = require "tex8web.dom"
local files = require "tex8web.files"

local log = logging.new("tex8web")

local M = {}

-- whether a node shows something: text, or a picture, table, or formula
local pictures = {img = true, svg = true, table = true, ["mjx-container"] = true}
local function shows(node)
  if (node:get_text() or ""):find("%S") then return true end
  return node:is_element() and (pictures[node:get_element_name()]
    or #node:query_selector("img, svg, table, mjx-container") > 0)
end

-- whether a caption comes before anything else in its float, minipage, or
-- subfigure, as caption's position=auto decides in TeX
local function first_in_float(caption)
  local node = caption
  while true do
    local parent = node:get_parent()
    if not (parent and parent:is_element()) then return false end
    for _, sibling in ipairs(parent:get_children()) do
      if sibling == node then break end
      if shows(sibling) then return false end
    end
    if parent:get_element_name() == "figure" or dom.has_class(parent, "minipage")
        or dom.has_class(parent, "subfigure") then
      return true
    end
    node = parent
  end
end

-- the space around theorems and captions, which tex8web-text.tex writes
-- in a mark inside each, as TeX knows it only there: a
-- <span class="tex8web-thmskip"> in a theorem's heading, as margins of the
-- theorem, and a <span class="tex8web-capskip"> in a caption, as custom
-- properties of the caption, which the stylesheet's rules for ruled and
-- algorithm2e captions can then override. With the caption package, a
-- caption at the top has the skips the other way round. With position=auto,
-- TeX fixes the position once for each float, and this pass decides it for
-- each caption.
function M.block_spacing(document)
  for _, mark in ipairs(document:query_selector("span.tex8web-thmskip")) do
    local theorem = dom.closest(mark, function(el)
      return el:get_element_name() == "div" and dom.has_class(el, "newtheorem")
    end)
    if theorem then
      dom.add_style(theorem, ("margin-top: %s; margin-bottom: %s"):format(mark:get_attribute("data-before"),
        mark:get_attribute("data-after")))
    end
    mark:remove_node()
  end
  for _, mark in ipairs(document:query_selector("span.tex8web-capskip")) do
    local caption = dom.closest(mark, function(el)
      local name = el:get_element_name()
      return (name == "figcaption" or name == "div") and dom.has_class(el, "caption")
    end)
    if caption then
      local before, after = mark:get_attribute("data-above"), mark:get_attribute("data-below")
      local position = mark:get_attribute("data-position")
      if position == "top" or position == "auto" and first_in_float(caption) then
        before, after = after, before
      end
      dom.add_style(caption, ("--tex8web-caption-before: %s; --tex8web-caption-after: %s"):format(before, after))
    else
      log:warning("a caption's space is lost: no <figcaption> or <div> of class caption holds its mark")
    end
    mark:remove_node()
  end
end

-- removes, from an mdframed box that ends with its theorem
-- (\newmdtheoremenv), the empty paragraph tex8web-text.tex starts after a
-- theorem for the text that follows (\indent). Its margin would add to the
-- box's padding.
function M.box_theorems(document)
  for _, box in ipairs(document:query_selector("div.mdframed")) do
    local elements = dom.elements(box)
    local p, theorem = elements[#elements], elements[#elements - 1]
    if theorem and p:get_element_name() == "p" and dom.is_blank(p)
        and dom.has_class(theorem, "newtheorem") then
      p:remove_node()
    end
  end
end

-- sets on an abstract's heading the space below it that tex8web-page.tex
-- writes in a comment after a later abstract's heading, when it differs
-- from the first abstract's. The comment comes before the abstract's
-- first paragraph, or in it. Then removes the empty paragraph tex4ht
-- opens under the heading when the abstract follows a paragraph. Through
-- it, p + p would add a paragraph's space to the heading's
-- (css/tex8web.css). (LuaXML's + combinator fails on the placeholders that
-- earlier passes' remove_node leaves, luaxml-domobject.lua's get_siblings)
function M.abstract_titles(document)
  local title
  document:traverse(function(node)
    if node:is_element() and dom.has_class(node, "abstracttitle") then title = node end
    local after = (dom.comment_text(node) or ""):match("^%s*tex8web:abstract%-title%-after (%S+)")
    if after and title then dom.add_style(title, "--tex8web-abstract-title-after: " .. after) end
  end)
  for _, h in ipairs(document:query_selector(".abstracttitle")) do
    local elements = dom.elements(h:get_parent())
    for i, el in ipairs(elements) do
      if el == h then
        local p = elements[i + 1]
        if p and p:get_element_name() == "p" and dom.is_blank(p) then p:remove_node() end
        break
      end
    end
  end
end

-- the anchors in p, if p holds nothing else
local function only_anchors(p)
  local anchors = {}
  for _, node in ipairs(p:get_children()) do
    if node:is_element() then
      if node:get_element_name() ~= "a" or not node:get_attribute("id") or not dom.is_blank(node) then return nil end
      anchors[#anchors + 1] = node
    elseif node:is_text() and node:get_text():find("%S") then
      return nil
    end
  end
  return anchors
end

-- removes the empty paragraph html4.4ht opens between a heading and an
-- enumerate or a description. Through that paragraph, the list's margin
-- would still collapse with the heading's (css/tex8web.css sets that
-- margin as LaTeX does, with no \topsep under a heading). A paragraph
-- that holds only anchors goes too, and its anchors go to the end of the
-- heading. Such anchors come from a \phantomsection or an
-- \addcontentsline under a heading, or from anchors before the list's
-- first \item (tex8web-hooks.sty). They go after the heading's own anchor,
-- which page.lua reads as the first one. Anchors alone between two
-- headings go to the end of the first too, so that css/tex8web.css sets
-- the second right under it. Such anchors also come from a \label, as
-- latex.4ht's \:currentlabel{doc} writes one under an unnumbered heading,
-- or from an \index. Between a numbered heading and an unnumbered one
-- they are left, as page.lua's toc_targets may move a contents entry's
-- anchor to the heading below.
function M.heading_lists(document)
  -- (each parent's elements are listed once; the list goes stale, but a
  -- removed paragraph was before only the element it was found for)
  local siblings = {}
  local function before(el)
    local parent = el:get_parent()
    if not siblings[parent] then
      local elements, at = dom.elements(parent), {}
      for i, element in ipairs(elements) do at[element] = i end
      siblings[parent] = {elements = elements, at = at}
    end
    local group = siblings[parent]
    return group.elements[group.at[el] - 1]
  end
  for _, el in ipairs(document:query_selector("ol, ul, dl, h3, h4, h5")) do
    local p = before(el)
    local heading, anchors
    if el:get_element_name():match("^h") then
      -- (anchors between headings are loose here: make4ht's fixinlines
      -- puts them in a paragraph later)
      anchors = {}
      while p and p:get_element_name() == "a" and p:get_attribute("id") and dom.is_blank(p) do
        table.insert(anchors, 1, p)
        p = before(p)
      end
      heading = #anchors > 0 and p and p:get_element_name():match("^h[1-6]$")
        and (dom.class_matches(p, "like%a*Head") or not dom.class_matches(el, "like%a*Head")) and p
      p = nil
    else
      heading = p and before(p)
      anchors = heading and heading:get_element_name():match("^h[2-6]$") and p:get_element_name() == "p"
        and only_anchors(p)
    end
    if heading and anchors then
      for _, a in ipairs(anchors) do
        a:remove_node()
        heading:add_child_node(a)
      end
      if p then p:remove_node() end
    end
  end
end

-- rewrites links to the page by file name, as biblatex.4ht writes
-- citations (page.html#X0-key), as links within it (#X0-key), which the
-- stylesheet's citation color and tex8web-page.js's previews look for; and
-- removes the href of an empty link to page.html
function M.same_page_links(document, context)
  local page = context.input .. ".html"
  for _, a in ipairs(document:query_selector("a[href]")) do
    local href = a:get_attribute("href")
    if href == page and #a:get_children() == 0 then
      a:set_attribute("href", nil)
    elseif href:sub(1, #page + 1) == page .. "#" then
      a:set_attribute("href", href:sub(#page + 1))
    end
  end
end

-- the space between a heading's number and its title, as one space in a
-- <span class="tex8web-labelsep">, which css/tex8web.css makes as wide as
-- in the PDF. tex4ht writes it as spaces (KOMA's as no-break spaces) in the
-- number and after it, which the browser would collapse into one.
local function last_text(el)
  local children = el:get_children()
  local last = children[#children]
  if last and last:is_element() then return last_text(last) end
  return last and last:is_text() and last or nil
end

local function trim(text, space, nbsp)
  repeat
    local before = text
    text = text:gsub(space, ""):gsub(nbsp, "")
  until text == before
  return text
end

function M.label_space(document)
  for _, mark in ipairs(document:query_selector(".titlemark")) do
    local spaced = false
    local function strip(node, space, nbsp)
      local text = trim(node:get_text(), space, nbsp)
      spaced = spaced or text ~= node:get_text()
      dom.set_node_text(node, text)
    end
    local last = last_text(mark)
    if last then strip(last, "%s+$", "\u{A0}$") end
    local parent = mark:get_parent()
    local siblings = parent:get_children()
    for i, node in ipairs(siblings) do
      if node == mark then
        local after = siblings[i + 1]
        -- (KOMA's \autodot after a letter, as in "A.", is outside the
        -- number, before the space)
        local first = after and after:is_text() and after:get_text() or ""
        local dot = first:match("^%.%s") ~= nil or first:sub(1, 3) == ".\u{A0}"
        if dot then
          local text = after:get_text():sub(2)
          local trimmed = trim(text, "^%s+", "^\u{A0}")
          if trimmed ~= text then
            spaced = true
            dom.set_node_text(after, "." .. trimmed)
          end
        elseif after and after:is_text() then
          strip(after, "^%s+", "^\u{A0}")
        end
        if spaced then
          local space = mark:create_element("span", {class = "tex8web-labelsep"})
          space:add_child_node(space:create_text_node(" "))
          table.insert(siblings, dot and i + 2 or i + 1, space)
          dom.set_children(parent, siblings)
        end
        break
      end
    end
  end
end

-- an \hspace without the star (span.tex8web-hspace, tex8web-text.tex) at
-- the end of a line, before a <br> or at the end of its block, is taken
-- out, as TeX drops it there: \\ and \par remove a skip that ends the
-- line, which the special after the skip keeps them from doing in tex4ht's
-- run, where its box is already written. So is one at the start of a line
-- after \\ in a paragraph (<br class="newline">), which TeX drops after
-- the break; \\ in a centered line or a verse (a <br> of no class) ends a
-- paragraph, and the \hspace that starts the next one stays. The end of a
-- box is not the end of a line: the line's end is looked for through links
-- and tex4ht's font spans only, and an \hspace in an \hbox, \underline,
-- or a tabular cell is marked tex8web-hspace-box (tex8web-text.tex), with
-- no <wbr> after it: one so marked is
-- taken out only at the end of a cell, which \unskip ends in TeX. One in
-- a column spec's @-expression, marked tex8web-hspace-col, comes after
-- that \unskip and is kept, as is an \hspace*. An \item's label (<dt>) is
-- set in a box too.
local line_blocks = {p = true, div = true, li = true, dd = true, td = true, th = true,
  h1 = true, h2 = true, h3 = true, h4 = true, h5 = true, h6 = true, figcaption = true}
local function passes_through(el)
  local name = el:get_element_name()
  if name == "a" then return true end
  local class = name == "span" and el:get_attribute("class")
  if not class or not class:find("%S") then return false end
  for c in class:gmatch("%S+") do
    if not dom.is_font_class(c) then return false end
  end
  return true
end

-- (a <wbr>, which follows each \hspace's box, so that a line may break
-- after it)
local function is_wbr(node)
  return node:is_element() and node:get_element_name() == "wbr"
end

-- (past each <wbr>, and past the mark of a table row's \\, which
-- text.empty_rows takes out later)
local function ends_line_after(el, blocks)
  while el do
    local parent = el:get_parent()
    if not parent or not parent:is_element() then return false end
    local after = false
    for _, node in ipairs(parent:get_children()) do
      if after then
        if node:is_text() and node:get_text():find("%S") then return false end
        if node:is_element() and not is_wbr(node) and not dom.has_class(node, "tex8web-row") then
          return node:get_element_name() == "br"
        end
      elseif node == el then
        after = true
      end
    end
    if line_blocks[parent:get_element_name()] then return blocks[parent:get_element_name()] ~= nil end
    if not passes_through(parent) then return false end
    el = parent
  end
  return false
end

local cells = {td = true, th = true}

-- whether the last thing in el, through font spans and links, is a <br>
-- of \\ in a paragraph
local function ends_with_newline(el)
  local children = el:get_children()
  for i = #children, 1, -1 do
    local node = children[i]
    if node:is_text() and node:get_text():find("%S") then return false end
    if node:is_element() and not is_wbr(node) then
      if node:get_element_name() == "br" then return dom.has_class(node, "newline") end
      return passes_through(node) and ends_with_newline(node)
    end
  end
  return false
end

local function starts_line_after_newline(el)
  while el do
    local parent = el:get_parent()
    if not parent or not parent:is_element() then return false end
    local children = parent:get_children()
    local index
    for i, node in ipairs(children) do
      if node == el then index = i break end
    end
    for i = index - 1, 1, -1 do
      local node = children[i]
      if node:is_text() and node:get_text():find("%S") then return false end
      if node:is_element() and not is_wbr(node) then
        if node:get_element_name() == "br" then return dom.has_class(node, "newline") end
        return passes_through(node) and ends_with_newline(node)
      end
    end
    if not passes_through(parent) then return false end
    el = parent
  end
  return false
end

-- (the word space after an \hspace*, where TeX does not break a line, as
-- it follows the \hspace*'s skip, made a no-break space, which
-- no_break_spaces writes as a tex8web-nbsp span: the first text after the
-- span in its line, through tex4ht's font spans and links, which ends or
-- starts them, if it starts with whitespace. A text node that is only
-- whitespace, as between two font spans or before a formula, is the space.
-- Anything else after the span, as a formula or a <br>, ends the search)
local function tie_after(span)
  local node = span
  while node do
    local parent = node:get_parent()
    local siblings = parent and parent:get_children() or {}
    local next_node
    for i, child in ipairs(siblings) do
      if child == node then next_node = siblings[i + 1] break end
    end
    if next_node then
      node = next_node
      -- (into a font span or link, to its first child)
      while node:is_element() and passes_through(node) and node:get_children()[1] do
        node = node:get_children()[1]
      end
      if node:is_text() then
        local text = node:get_text()
        if text ~= "" then
          local rest = text:match("^%s+(.*)$")
          if rest then dom.set_node_text(node, "\u{A0}" .. rest) end
          return
        end
      elseif not (node:is_element() and passes_through(node)) then
        return
      end
    elseif parent and parent:is_element() and passes_through(parent) then
      node = parent
    else
      return
    end
  end
end

function M.trailing_hspaces(document)
  for _, span in ipairs(document:query_selector("span.tex8web-hspace")) do
    local drop
    if dom.has_class(span, "tex8web-hspace-star") then tie_after(span) end
    if dom.has_class(span, "tex8web-hspace-star") or dom.has_class(span, "tex8web-hspace-col") then
      drop = false
    elseif dom.has_class(span, "tex8web-hspace-box") then
      drop = ends_line_after(span, cells)
    else
      drop = ends_line_after(span, line_blocks) or starts_line_after_newline(span)
    end
    if drop then
      -- (with the <wbr> after it)
      local parent, kept, after = span:get_parent(), {}, false
      for _, node in ipairs(parent:get_children()) do
        if node == span then
          after = true
        elseif after and is_wbr(node) then
          after = false
        else
          if after and (node:is_element() or node:is_text() and node:get_text():find("%S")) then after = false end
          kept[#kept + 1] = node
        end
      end
      dom.set_children(parent, kept)
    end
  end
end

-- tex4ht's mathjax option puts each formula's source in a <span> or <div>
-- of class mathjax-inline, mathjax-block or mathjax-env
local function is_math(el)
  return dom.class_starts(el, "mathjax-")
end

-- tex4ht writes the space after a formula outside both the formula and the
-- span of the text's size, so in \small text or a footnote the space would
-- be at the body size. After a formula given its size (tex8web-math.tex),
-- the space goes in the formula's span. (Without prerendering, make4ht's
-- joincharacters filter would move it there; after prerendering, it does
-- not, as the span holds MathJax's elements.)
function M.sized_math_spaces(document)
  for _, el in ipairs(document:query_selector(".mathjax-inline")) do
    local space = el:get_next_node()
    if el:get_attribute("style") and space and space:is_text() and space:get_text():match("^%s+$") then
      el:add_child_node(el:create_text_node(space:get_text()))
      dom.set_node_text(space, "")
    end
  end
end

-- tex4ht writes a space in a D cell of dcolumn (tex8web-text.tex) at the
-- glue that sets a part's width, and after a math minus, where TeX sets
-- none. Those spaces are dropped. A space inside the number, such as
-- between the words of an \mbox, stays.
function M.dcolumn_spaces(document)
  for _, part in ipairs(document:query_selector(".tex8web-dc > span")) do
    local texts = {}
    part:traverse(function(node)
      if node:is_text() then texts[#texts + 1] = node end
    end)
    for i, node in ipairs(texts) do
      local text = node:get_text():gsub("\u{2212}%s+", "\u{2212}")
      local previous = texts[i - 1] and texts[i - 1]:get_text()
      if previous and previous:find("\u{2212}$") then text = text:gsub("^%s+", "") end
      dom.set_node_text(node, text)
    end
    for _, node in ipairs(texts) do
      local text = node:get_text():gsub("^%s+", "")
      dom.set_node_text(node, text)
      if text ~= "" then break end
    end
    for i = #texts, 1, -1 do
      local text = texts[i]:get_text():gsub("%s+$", "")
      dom.set_node_text(texts[i], text)
      if text ~= "" then break end
    end
  end
end

local narrow = "\u{202F}"

-- where the next no-break space (~) or narrow no-break space (\, in text)
-- in text is, from start
local function next_space(text, start)
  local i, j = text:find("\u{A0}", start, true)
  local k, l = text:find(narrow, start, true)
  if k and (not i or k < i) then return k, l end
  return i, j
end

-- a ~: a space in a span that css/tex8web.css keeps from collapsing or
-- breaking, of class tex8web-last too if text.last_words made it
local function new_tie(el, last)
  local nbsp = el:create_element("span", {class = last and "tex8web-nbsp tex8web-last" or "tex8web-nbsp"})
  nbsp:add_child_node(nbsp:create_text_node(" "))
  return nbsp
end

-- the children of el, with each no-break space as a ~ (new_tie), and
-- each narrow no-break space in a text node of its own. A line end alone
-- after a no-break space, at the end of its text, is dropped: tex4ht ends
-- a long line of a table there, where TeX has no space, and make4ht's
-- joincharacters would move it into the span, whose pre shows it as a
-- line break. A line end before text, as in "a~ b", stands for a space
-- and is kept
local function mark_nbsp(el)
  local children = {}
  for _, child in ipairs(el:get_children()) do
    local text = child:is_text() and child:get_text() or ""
    if next_space(text, 1) then
      local start, after = 1, false
      repeat
        local i, j = next_space(text, start)
        local run = text:sub(start, (i or 0) - 1)
        if after and not i and run:match("^\n+$") then run = "" end
        after = i ~= nil and text:sub(i, j) ~= narrow
        if run ~= "" then children[#children + 1] = el:create_text_node(run) end
        if i and text:sub(i, j) == narrow then
          children[#children + 1] = el:create_text_node(narrow)
        elseif i then
          children[#children + 1] = new_tie(el)
        end
        start = (j or 0) + 1
      until not i
    else
      children[#children + 1] = child
    end
  end
  return children
end

-- (tex4ht writes each space of verbatim text as a no-break space)
local function is_verbatim(el)
  local name = el:get_element_name()
  return name == "pre" or name == "code" or dom.has_class(el, "lstlisting")
    or dom.has_class(el, "verbatiminput") or dom.has_class(el, "alltt")
    or dom.has_class(el, "listing") or dom.has_class(el, "listinginput")
    or dom.has_class(el, "verbatimtabinput")
end

local function is_nbsp(node)
  return node:is_element() and dom.has_class(node, "tex8web-nbsp")
end

-- (an \hspace's box, span.tex8web-hspace, which holds a space)
local function is_hspace(node)
  return node:is_element() and dom.has_class(node, "tex8web-hspace")
end

local function is_narrow(node)
  return node:is_text() and node:get_text() == narrow
end

-- the text of a span of tex4ht's fonts (<span class="cmti-10">) that holds
-- only text, or nil. Other spans, as an \fbox or a term, are left out, as
-- splitting one would give two boxes or two terms.
local function font_span(node)
  local classes = node and node:is_element() and node:get_element_name() == "span" and node:get_attribute("class")
  if not (classes and classes:find("%S")) then return false end
  for class in classes:gmatch("%S+") do
    if not dom.is_font_class(class) then return false end
  end
  return true
end

local function span_text(node)
  if not font_span(node) then return end
  local children = node:get_children()
  return #children == 1 and children[1]:is_text() and children[1]:get_text() or nil
end

-- (also a ~ alone in a span of its font, as in \small text)
local function is_tie(node)
  if not node then return false end
  local text = span_text(node)
  return is_nbsp(node) or is_narrow(node) or text == "\u{A0}" or text == narrow
end

local function is_inline_math(node)
  return node and dom.has_class(node, "mathjax-inline")
end

local function is_image(node)
  return node and node:is_element() and node:get_element_name() == "img"
end

local function has_nbsp_or_math(el)
  for _, child in ipairs(el:get_children()) do
    if is_inline_math(child) or is_hspace(child) or child:is_text() and next_space(child:get_text(), 1) then return true end
  end
  return false
end

-- the index of the first text or element child after i (the math may
-- follow after a comment)
local function next_child(children, i)
  repeat i = i + 1 until not children[i] or children[i]:is_element() or children[i]:is_text()
  return i
end

local blocks = {p = true, div = true, ul = true, ol = true, li = true, dl = true, dt = true,
  dd = true, h1 = true, h2 = true, h3 = true, h4 = true, h5 = true, h6 = true, table = true,
  caption = true, colgroup = true, col = true, thead = true, tbody = true, tr = true, td = true,
  th = true, figure = true, figcaption = true, aside = true, blockquote = true, pre = true,
  section = true, hr = true}

-- (a <br>, a block, or display math)
local function ends_line(node)
  return node:is_element() and (node:get_element_name() == "br" or blocks[node:get_element_name()]
    or is_math(node) and not dom.has_class(node, "mathjax-inline"))
end

-- the text of node, if it is text or a span of text in tex4ht's fonts
local function text_of(node)
  return node and (node:is_text() and node:get_text() or span_text(node))
end

-- a node like node, text or a span of text in tex4ht's fonts, with text
local function with_text(el, node, text)
  if node:is_text() then return el:create_text_node(text) end
  local copy = node:copy_node()
  dom.set_children(copy, {copy:create_text_node(text)})
  return copy
end

-- the index of the last child that shows something or is a ~, from i
-- on, before the first whitespace. A text child, or a span of text, is
-- split at the whitespace. Inline math with a space at its end
-- (sized_math_spaces) ends the run with it. These end the run before them:
-- - empty text, where text.hfill took the whitespace out
-- - an element with whitespace in it, other than a ~ or an \hspace's box
--   (tex8web-text.tex), which a line must not start with, or where a line
--   ends
-- - an \hfill's gap, or a qed box, which the stylesheet needs as a child of
--   its paragraph
-- - a <wbr>, where a line may break, as after an \hspace's box
-- (The whitespace in a formula's source is not text.)
local function word_end(el, children, i)
  local last = i - 1
  while children[i] do
    local child, text = children[i], text_of(children[i])
    local head, rest = (text or ""):match("^(%S*)(%s.*)$")
    if head == "" or text == "" then break end
    if head then
      children[i] = with_text(el, child, head)
      table.insert(children, i + 1, with_text(el, child, rest))
      return i
    elseif is_inline_math(child) then
      if child:get_text():find("%s$") then return i end
    elseif child:is_element() and (child:get_text():find("%s") and not is_nbsp(child) and not is_hspace(child)
        or ends_line(child) or is_wbr(child) or dom.has_class(child, "tex8web-hfill-gap")
        or dom.has_class(child, "tex8web-qed")) then
      break
    end
    if shows(child) or is_nbsp(child) or is_hspace(child) then last = i end
    i = i + 1
  end
  return last
end

-- the characters other than whitespace at the end of the last node in
-- wrapped, if it is text or a span of text, taken out of wrapped
local function word_start(el, wrapped)
  local node = wrapped[#wrapped]
  local head, tail = (text_of(node) or ""):match("^(.-)(%S+)$")
  if not tail then return end
  if head == "" then
    wrapped[#wrapped] = nil
    return node
  end
  wrapped[#wrapped] = with_text(el, node, head)
  return with_text(el, node, tail)
end

-- tex4ht writes ~ as a no-break space, which is drawn at the font's
-- width for U+00A0 in Chrome and Firefox and as a space in Safari. So each
-- is written as a space in a span, which css/tex8web.css keeps from
-- collapsing or breaking, as wide as a space in its font. A browser
-- may break a line before and after an atomic inline, as MathJax's
-- inline-block mjx-math is, even next to a no-break space or a letter
-- (CSS Text 3, section 5.1). So a no-break space or a narrow one before
-- inline math (Lemma~$1$, p.\,$5$) is wrapped with the math, and so are
-- the characters right before it and what follows it, up to whitespace
-- ($i$th, ($x$), $n$-dimensional, $n$\textsuperscript{th}). Safari (26.5
-- and 27.0) also breaks between inline math and a no-break space after it
-- ($x$~and), even when the two are wrapped, unless the wrapper reaches the
-- next whitespace. Safari (26.5) also breaks after an image, so an image
-- and an \hspace's box after it are wrapped the same way, as a line must
-- not start with the box.
-- Verbatim text, alltt, and listings are left as they are.
function M.no_break_spaces(document)
  document:traverse_elements(function(el)
    local class = el:get_attribute("class")
    if class == "tex8web-nbsp" or class == "tex8web-nowrap" or not has_nbsp_or_math(el)
        or dom.closest(el, function(up) return is_math(up) or is_verbatim(up) end) then
      return
    end
    local children, wrapped, i = mark_nbsp(el), {}, 1
    while i <= #children do
      local j = next_child(children, i)
      local inline = is_tie(children[i]) and is_inline_math(children[j]) and j
        or is_inline_math(children[i]) and i
        or is_image(children[i]) and children[j] and is_hspace(children[j]) and i
      local last, before
      if inline then
        last = word_end(el, children, inline)
        if inline == i then before = word_start(el, wrapped) end
        -- (an \hspace*'s box right before the math or its tie, which TeX
        -- keeps on the math's line, goes in the run, so that widen
        -- (tex8web.js) gives the math the rest of the line)
        local box = wrapped[#wrapped]
        if not before and not is_image(children[i]) and box and is_hspace(box)
            and dom.has_class(box, "tex8web-hspace-star") then
          before = table.remove(wrapped)
        end
      end
      if last and (last ~= i or before) then
        local nowrap = el:create_element("span", {class = "tex8web-nowrap"})
        if before then nowrap:add_child_node(before) end
        for n = i, last do nowrap:add_child_node(children[n]) end
        wrapped[#wrapped + 1] = nowrap
        i = last + 1
      else
        wrapped[#wrapped + 1] = children[i]
        i = i + 1
      end
    end
    dom.set_children(el, wrapped)
  end)
end

-- HTML parsing drops the first newline of a pre, but not of moreverb's
-- divs. Drop the same newline from the divs so these blocks start at the
-- same height. A pre and these divs keep every space, so also drop
-- tex4ht's padding spaces on the first line and after the last, which
-- make a short block wider than the column. Source spaces are no-break
-- spaces, which stay. A pre keeps one space on its first line, so that
-- the line survives when the page is serialized and parsed again. An
-- empty first line of a pre is dropped by that second parse. (The
-- padding may span several text nodes: each edit reads the run of text
-- nodes at that end of the block as one text.)
function M.literal_blocks(document)
  local function edit(nodes, change)
    if #nodes == 0 then return end
    local parts = {}
    for i, node in ipairs(nodes) do parts[i] = node:get_text() end
    for i, node in ipairs(nodes) do dom.set_node_text(node, i == 1 and change(table.concat(parts)) or "") end
  end
  for _, block in ipairs(document:query_selector("pre, div.listing, div.verbatimtabinput")) do
    local pre = block:get_element_name() == "pre"
    local children = block:get_children()
    local first, last = {}, {}
    for _, child in ipairs(children) do
      if not child:is_text() then break end
      first[#first + 1] = child
    end
    for i = #children, 1, -1 do
      if not children[i]:is_text() then break end
      table.insert(last, 1, children[i])
    end
    edit(first, function(text)
      if pre then return (text:gsub("^\n +\n", "\n \n", 1)) end
      return (text:gsub("^\n", "", 1):gsub("^ +\n", "\n", 1))
    end)
    edit(last, function(text) return (text:gsub(" +$", "", 1)) end)
  end
  -- A label that the document defines (tex8web-text.tex) ends in the
  -- spaces of moreverb's \listingoffset, which are in the listing's font,
  -- as after moreverb's numbers. They go after the label's span, in a span
  -- of their own: make4ht's joincharacters (common_domfilters) moves the
  -- space between two spans into the first if it holds only text.
  local paddings, parents, seen = {}, {}, {}
  for _, label in ipairs(document:query_selector("span.tex8web-listing-label")) do
    -- (the last text, which may be in a font span)
    local last = label
    while last and last:is_element() do
      local children = last:get_children()
      last = children[#children]
    end
    local text, spaces = (last and last:is_text() and last:get_text() or ""):match("^(.-)( +)$")
    if spaces then
      dom.set_node_text(last, text)
      local parent = label:get_parent()
      paddings[label] = parent:create_element("span", {class = "tex8web-listing-padding"})
      paddings[label]:add_child_node(paddings[label]:create_text_node(spaces))
      if not seen[parent] then seen[parent], parents[#parents + 1] = true, parent end
    end
  end
  for _, parent in ipairs(parents) do
    local siblings = {}
    for _, child in ipairs(parent:get_children()) do
      siblings[#siblings + 1] = child
      if paddings[child] then siblings[#siblings + 1] = paddings[child] end
    end
    dom.set_children(parent, siblings)
  end
end

-- A displayed listing that a box holds in a paragraph, as in
-- \fbox{\lstinputlisting{f}}. An HTML parser closes the <p> at a <pre> or
-- <figcaption> start tag (the HTML spec, "in body" insertion mode), which
-- leaves the box empty and the listing after it. Such a listing and its
-- caption are set in an inline block, as listings sets them in a \vtop or
-- a \vcenter, the listing as a <code> and the caption as a <span>. A <pre>
-- drops a newline at its start, and the <code> drops it here.
function M.boxed_listings(document)
  -- (the nearest <p> or <div>: a listing in a minipage in a frame in a
  -- paragraph is set in vertical mode, as a <pre> in the minipage's <div>)
  local function is_block(el) return el:get_element_name() == "p" or el:get_element_name() == "div" end
  -- the index of the caption next to nodes[i] in direction step, or nil.
  -- A caption after the listing is taken only after tex8web-text.tex's
  -- mark of a bottom caption: otherwise it is the next listing's.
  local function caption(nodes, i, step)
    local marked = step < 0
    repeat i = i + step
      local node = nodes[i]
      if node and (dom.comment_text(node) or ""):find("tex8web:bottom caption", 1, true) then
        marked = true
      end
    until not nodes[i] or nodes[i]:is_element() or nodes[i]:is_text() and nodes[i]:get_text():find("%S")
    if marked and nodes[i] and nodes[i]:is_element() and nodes[i]:get_element_name() == "figcaption" then return i end
  end
  for _, listing in ipairs(document:query_selector("pre.lstlisting, pre.lstinputlisting, pre.listings")) do
    local parent = listing:get_parent()
    local block = dom.closest(parent, is_block)
    if block and block:get_element_name() == "p" then
      local nodes, at = parent:get_children(), nil
      for i, node in ipairs(nodes) do
        if node == listing then at = i end
      end
      local first, last = caption(nodes, at, -1) or at, caption(nodes, at, 1) or at
      listing._name = "code"
      -- A caption at the bottom of \lstinputlisting is inside the <pre>,
      -- before html4.4ht's </pre>. The caption, with the spaces before it
      -- and the comment of its label after it, goes after the <code>, so
      -- that it is set in the text's font and does not scroll with the code.
      local code, below = {}, {}
      local found = false
      for _, child in ipairs(listing:get_children()) do
        if not found and child:is_element() and child:get_element_name() == "figcaption" then
          found = true
          while #code > 0 and code[#code]:is_text() and not code[#code]:get_text():find("%S") do
            table.insert(below, 1, table.remove(code))
          end
        end
        table.insert(found and below or code, child)
      end
      dom.set_children(listing, code)
      -- (in a link, as \href{u}{\mbox{...}}, an <a> of a line's anchor would
      -- end the link, and a <span> keeps its id)
      if dom.closest(parent, function(el) return el:get_element_name() == "a" end) then
        for _, anchor in ipairs(listing:query_selector("a")) do
          if not anchor:get_attribute("href") then anchor._name = "span" end
        end
      end
      local text = listing:get_children()[1]
      if text and text:is_text() then dom.set_node_text(text, (text:get_text():gsub("^\n", "", 1))) end
      -- (tex8web-text.tex's mark of boxpos=t or b, before the listing and its
      -- caption, and before the empty anchors of the caption's counter and label)
      local class = "tex8web-boxed-listing"
      for i = first - 1, 1, -1 do
        local node = nodes[i]
        local pos = (dom.comment_text(node) or ""):match("tex8web:boxpos (%a)")
        if pos then class = class .. (({t = " tex8web-boxed-top", b = " tex8web-boxed-bottom"})[pos] or "") break end
        local anchor = node:is_element() and node:get_element_name() == "a" and node:get_attribute("id")
          and #node:get_children() == 0
        if not anchor and (node:is_element() or node:is_text() and node:get_text():find("%S")) then break end
      end
      local box = parent:create_element("span", {class = class})
      local inside, around = {}, {}
      for i, node in ipairs(nodes) do
        if i == first then around[#around + 1] = box end
        if i >= first and i <= last then
          inside[#inside + 1] = node
          if node == listing then table.move(below, 1, #below, #inside + 1, inside) end
        else
          around[#around + 1] = node
        end
      end
      for _, node in ipairs(inside) do
        if node:is_element() and node:get_element_name() == "figcaption" then node._name = "span" end
      end
      dom.set_children(box, inside)
      dom.set_children(parent, around)
    end
  end
end

-- the page's stylesheet, or css in a test
local function page_css(context, css)
  return css or files.read(context.dir .. "/" .. context.input .. ".css") or ""
end

-- a function that gives the size of a font span in percent of the text's,
-- from tex4ht's rules for its class (a class without a size is at the
-- text's), and nil for another element
local function font_sizes(css)
  local sizes = dom.font_sizes(css)
  return function(span)
    for class in (span:get_attribute("class") or ""):gmatch("%S+") do
      if dom.is_font_class(class) then return sizes[class] or 100 end
    end
  end
end

-- A literal block whose font spans share one size, as after \small or
-- with \verbatim@font set to it, holds its text in a box of that size,
-- from tex4ht's rules for the spans' classes. The spans inherit the box's
-- size (css/tex8web.css), so its lines are as far apart as lines of that
-- size: a block's own size sets the least height of each of its lines.
-- The block keeps the text's size, which its margins use.
function M.literal_sizes(document, context, css)
  local size_of = font_sizes(page_css(context, css))
  local function is_label(el)
    return dom.has_class(el, "tex8web-listing-number") or dom.has_class(el, "tex8web-listing-label")
  end
  local function in_label(span, block)
    local el = span:get_parent()
    while el ~= block do
      if is_label(el) then return true end
      el = el:get_parent()
    end
    return false
  end
  for _, block in ipairs(document:query_selector("pre.verbatim, pre.boxedverbatim, div.verbatiminput, "
      .. "div.listing, div.listinginput, div.verbatimtabinput")) do
    -- (moreverb's line numbers are \small at any size of the listing, and
    -- a document's labels have sizes of their own: a label is at the
    -- text's size, and each font span in it at its class's size)
    local size, same, labels, inside = nil, true, {}, {}
    for _, span in ipairs(block:query_selector("span")) do
      if is_label(span) then
        labels[#labels + 1] = span
      elseif in_label(span, block) then
        inside[#inside + 1] = span
      else
        local own = size_of(span)
        if own and size and size ~= own then same = false end
        size = own or size
      end
    end
    if same and size and size ~= 100 then
      for _, label in ipairs(labels) do
        dom.add_style(label, ("font-size: %g%%"):format(100 / size * 100))
      end
      for _, span in ipairs(inside) do
        local own = size_of(span)
        if own then dom.add_style(span, ("font-size: %g%%"):format(own)) end
      end
      local box = block:create_element("span", {class = "tex8web-sized-literal", style = "font-size: " .. size .. "%"})
      local children = block:get_children()
      -- (the newline a browser drops right after <pre>, and would keep in
      -- the box)
      if block:get_element_name() == "pre" and children[1] and children[1]:is_text() then
        dom.set_node_text(children[1], (children[1]:get_text():gsub("^\n", "", 1)))
      end
      dom.set_children(block, {box})
      for _, child in ipairs(children) do box:add_child_node(child) end
    end
  end
end

-- A paragraph, bibliography entry, or caption set smaller than the text
-- with another leading, as in \small, whose text is all in font spans of that
-- size, is given that leading (css/tex8web.css). tex4ht sizes only the
-- spans, so the block would keep the text's leading. tex8web-page.tex
-- marks the end of each such paragraph with its leading and size. The
-- mark is inside the block at a \par, and after the block when tex4ht
-- closes a list or quotation first. A footnote's mark comes where its
-- note is, so only a block's last mark counts, and only at the size of
-- its spans. A font class's size is cut to a whole percent of a size cut
-- to whole points, as 90% for 10pt under 10.95pt, so it matches within
-- 0.02. Math and raised marks have sizes of their own. A block inside a
-- block with the leading inherits it, as line-height's lh is the
-- parent's. The label of a bibliography entry, or of a list item that
-- starts with the paragraph, has its leading, so that their first lines
-- share a baseline. Footnotes and the abstract have
-- rules of their own. A caption, a figcaption or a div, is one block with
-- its label. subfig's caption holds its text in a div inside it.
local function leading_block(el)
  local name = el:get_element_name()
  return name == "p" or name == "dd" or (name == "figcaption" or name == "div") and dom.has_class(el, "caption")
end

-- the leading block a mark ends: the one it is in after text, or the
-- last one in the block it follows
local function marked_block(mark)
  local before
  for _, node in ipairs(mark:get_parent():get_children()) do
    if node == mark then break end
    if node:is_element() or node:is_text() and node:get_text():find("%S") then before = node end
  end
  if not before then return end
  if before:is_element() and blocks[before:get_element_name()] then
    local last = leading_block(before) and before or nil
    before:traverse_elements(function(el)
      if leading_block(el) then last = el end
    end)
    return last
  end
  local block = dom.closest(mark:get_parent(), function(el) return blocks[el:get_element_name()] end)
  local parent = block and block:get_parent()
  if block and block:get_element_name() == "div" and dom.has_class(parent, "caption") then block = parent end
  return block and leading_block(block) and block
end

function M.small_leading(document, context, css)
  local size_of, marks = font_sizes(page_css(context, css)), {}
  document:traverse(function(node)
    local leading, size = (dom.comment_text(node) or ""):match("^%s*tex8web:leading (%S+)%s+(%S+)")
    local block = leading and marked_block(node)
    if block then marks[block] = {leading, tonumber(size)} end
  end)
  local function text_size(block)
    local size, ok = nil, true
    local function walk(el, font)
      for _, node in ipairs(el:get_children()) do
        if node:is_text() and node:get_text():find("%S") then
          if not font or (size and size ~= font) then ok = false end
          size = font
        elseif node:is_element() and not is_math(node) and not dom.has_class(node, "footnote-mark")
            and node:get_element_name() ~= "sup" and node:get_element_name() ~= "sub" then
          walk(node, size_of(node) or font)
        end
      end
    end
    walk(block)
    return ok and size
  end
  local marked = {}
  for _, block in ipairs(document:query_selector("p, dd, .caption")) do
    local mark = marks[block]
    local skipped = dom.closest(block, function(el)
      return marked[el] or el:get_element_name() == "aside" or dom.has_class(el, "abstract")
    end)
    local size = mark and not skipped and text_size(block)
    if size and math.abs(size / 100 - mark[2]) <= 0.02 then
      marked[block] = true
      dom.add_style(block, "--tex8web-block-leading: " .. mark[1])
      local item = block:get_parent()
      local label = block:get_element_name() == "dd" and dom.previous_element(block)
        or dom.elements(item)[1] == block and item:get_parent():get_element_name() == "li" and dom.previous_element(item)
      if label and (label:get_element_name() == "dt" or dom.has_class(label, "tex8web-label")) then
        dom.add_style(label, "--tex8web-block-leading: " .. mark[1])
      end
    end
  end
end

-- Short inline literals keep opening punctuation on their line. Only
-- longer literals need a constrained box on a narrow screen. A literal of
-- 20 characters is at most about 11em wide (a typewriter character is
-- about 0.525em), half of a phone's column of about 22em, so it fits on a
-- line with its punctuation.
-- A literal in a cell of one line (white-space:nowrap, tex8web-text.tex)
-- stays on that line, as in the PDF.
local function in_line_cell(node)
  local el = node:get_parent()
  while el and el:is_element() do
    if el:get_element_name() == "p" or dom.has_class(el, "tex8web-parbox")
        or dom.has_class(el, "tex8web-varwidth") or dom.has_class(el, "minipage")
        or dom.has_class(el, "tex8web-minipages") then
      return false
    end
    local space = (el:get_attribute("style") or ""):match("white%-space:(%a+)")
    if space then return space == "nowrap" end
    el = el:get_parent()
  end
  return false
end

function M.long_literals(document)
  for _, code in ipairs(document:query_selector("code.verb, code.lstinline")) do
    if utf8.len(code:get_text()) > 20 and not in_line_cell(code) then
      local parent = code:get_parent()
      local box = parent:create_element("span", {class = "tex8web-long-literal"})
      local children = parent:get_children()
      for i, child in ipairs(children) do
        if child == code then children[i] = box end
      end
      dom.set_children(parent, children)
      box:add_child_node(code)
    end
  end
end

-- minipages and subfigures side by side (tex8web-text.tex): each run of
-- them with only space between, on one line in the PDF, goes in one row.
-- One that begins a paragraph (tex8web-par) starts a new row.
local function is_minipage(node)
  return node:is_element() and node:get_element_name() == "div"
    and dom.class_starts(node, "tex8web-minipage-")
end

-- (~ between two is a space too, and so is \, which tex4ht writes as a
-- narrow no-break space)
local function is_space(node)
  if node:is_text() then
    return not node:get_text():gsub("\u{A0}", " "):gsub("\u{202F}", " "):find("%S")
  end
  return not node:is_element() or is_nbsp(node)
end

local function is_empty_paragraph(node)
  return node:is_element() and node:get_element_name() == "p" and dom.is_blank(node)
end

-- (an <a id> with nothing in it)
local function is_anchor(node)
  return node:is_element() and node:get_element_name() == "a" and not node:get_attribute("href")
    and #node:get_children() == 0
end

function M.minipages(document)
  local parents, seen = {}, {}
  for _, el in ipairs(document:query_selector("div.minipage, div.subfigure")) do
    local parent = el:get_parent()
    if not seen[parent] then seen[parent], parents[#parents + 1] = true, parent end
  end
  for _, parent in ipairs(parents) do
    local children, out, i = parent:get_children(), {}, 1
    while i <= #children do
      if is_minipage(children[i]) then
        local row = parent:create_element("div", {class = "tex8web-minipages"})
        row:add_child_node(children[i])
        local j = i + 1
        while true do
          local k, between = j, {}
          while children[k] and (is_space(children[k]) or is_anchor(children[k])) do
            if is_anchor(children[k]) then between[#between + 1] = children[k] end
            k = k + 1
          end
          if not (children[k] and is_minipage(children[k]))
              or dom.has_class(children[k], "tex8web-par") then
            break
          end
          -- (the anchor of a subfloat's \refstepcounter, before it, goes
          -- to its top)
          if #between > 0 then
            local inside = children[k]:get_children()
            for n = #between, 1, -1 do table.insert(inside, 1, between[n]) end
            dom.set_children(children[k], inside)
          end
          row:add_child_node(children[k])
          j = k + 1
        end
        -- (removes \noindent's empty paragraph before the row, which would
        -- add a paragraph's space at the top of a box. The anchors a
        -- \refstepcounter left before the row go to the top of its first
        -- minipage: fixinlines would put them in a paragraph, which would
        -- add the same space, for example between two [H] algorithms of
        -- algorithm2e.)
        local k, anchors = #out, {}
        while k > 0 and (is_space(out[k]) or is_anchor(out[k]) or is_empty_paragraph(out[k])) do
          if is_anchor(out[k]) then
            table.insert(anchors, 1, table.remove(out, k))
          elseif is_empty_paragraph(out[k]) then
            table.remove(out, k)
          end
          k = k - 1
        end
        if #anchors > 0 then
          local first = dom.elements(row)[1]
          local inside = first:get_children()
          for n = #anchors, 1, -1 do table.insert(inside, 1, anchors[n]) end
          dom.set_children(first, inside)
        end
        out[#out + 1] = row
        i = j
      else
        out[#out + 1] = children[i]
        i = i + 1
      end
    end
    dom.set_children(parent, out)
  end
end

-- The vertical-align that lowers a picture by ratio times its width, a
-- CSS length. img's max-width (css/tex8web.css) can shrink the picture to
-- the column, which then gives the width.
local function lowered(width, ratio)
  return string.format("vertical-align:calc(min(%s, var(--tex8web-column)) * %.4f)", width, ratio)
end

-- pictures that dvisvgm draws for tex4ht (TikZ, as <document>0x.svg and so
-- on), as wide as in the PDF, as a share of the PDF's text width, which the
-- stylesheet's text width also is. dvisvgm writes the size of what is
-- drawn (--exact), which can differ from TeX's box, in bp and scaled by
-- tex4ht.env's -c (1.4), which it records as the page's matrix. A picture
-- between the marks of \scalebox or \resizebox (span.tex8web-scale, with
-- the factors, and span.tex8web-scale-end) is drawn at its natural size,
-- so its width is multiplied by the factors of the boxes around it, as is
-- the width that tex8web-text.tex gives an \includegraphics. A picture
-- that pgf lowers or raises has its baseline's y in the SVG
-- (g.tex8web-baseline), from which its vertical-align is set. A negative
-- factor mirrors or turns over any picture, drawn or not, with a transform.
-- tex4ht rotates a box in a span.rotatebox, so a box's mirror goes on the
-- outermost such span inside the box, before its rotation, as in the PDF.
-- A table between the marks is zoomed by the width factor, less the zoom
-- of the tables around it, and a picture in such a table is zoomed back,
-- so that the factors scale it once. (Safari sets text no smaller than
-- 9px, so the em of a table zoomed below 0.5625 is larger than its zoom
-- makes it, and a picture's width, in ems, would be too.)
function M.pictures(document, context)
  local scales, marks, depths, flipped, zooms = {{1, 1}}, {}, {}, {}, {}
  -- (each SVG's name, in order, and its <img> elements)
  local svgs, imgs = {}, {}
  local sign = function(v) return v < 0 and -1 or 1 end
  -- (the zoom of the tables around el)
  local function zoomed(el)
    local z, up = 1, el:get_parent()
    while up and up:is_element() do
      z = z * (zooms[up] or 1)
      up = up:get_parent()
    end
    return z
  end
  document:traverse_elements(function(el)
    if dom.has_class(el, "rotatebox") then depths[el] = #scales end
    if dom.has_class(el, "tex8web-scale") then
      local x, y = scales[#scales][1], scales[#scales][2]
      scales[#scales + 1] = {x * tonumber(el:get_attribute("data-x")), y * tonumber(el:get_attribute("data-y")),
        w = tonumber(el:get_attribute("data-w")), h = tonumber(el:get_attribute("data-h")), imgs = {}}
      marks[#marks + 1] = el
    elseif dom.has_class(el, "tex8web-scale-end") then
      -- (a \resizebox that holds one converted picture whose bounding box
      -- TeX could not read: the size asked for, in place of the factor,
      -- which comes from a 72bp square)
      local box = scales[#scales]
      local img = #box.imgs == 1 and box.imgs[1]
      if (box.w or box.h) and img and img:get_attribute("data-tex8web-size") then
        local share = string.format("%.4f", (box.w or box.h) / context.textwidth)
        img:set_attribute("data-tex8web-size", string.format("%s,%s,1,%.4f",
          box.w and share or "-", box.w and "-" or share, math.abs(scales[#scales - 1][1])))
      end
      scales[#scales] = nil
      marks[#marks + 1] = el
    end
    -- (a table between the marks, as in \resizebox{\textwidth}{!}{...}:
    -- with its l, c, and r cells on one line, it is as wide as in the PDF
    -- before the box scales it, so it is scaled too, by the box's width
    -- factor, and fits the column as in the PDF. A table in a zoomed table
    -- scales with it, so it is zoomed only by what the boxes between them
    -- add, whether or not the outer table is in a box.)
    if el:get_element_name() == "table" then
      local z = math.abs(scales[#scales][1]) / zoomed(el)
      if math.abs(z - 1) > 1e-4 then
        dom.add_style(el, string.format("zoom: %.4f", z))
        zooms[el] = z
      end
    end
    if el:get_element_name() ~= "img" then return end
    for level = 2, #scales do table.insert(scales[level].imgs, el) end
    local zoom = zoomed(el)
    if zoom ~= 1 then dom.add_style(el, string.format("zoom: %.4f", 1 / zoom)) end
    local x, y = math.abs(scales[#scales][1]), math.abs(scales[#scales][2])
    local src = el:get_attribute("src") or ""
    if src:sub(1, #context.input) == context.input and src:sub(#context.input + 1):match("^%d+x%.svg$") then
      local svg = files.read(context.dir .. "/" .. src)
      if not svg then error(src .. " is missing: dvisvgm did not write it") end
      if not imgs[src] then
        svgs[#svgs + 1] = src
        imgs[src] = {}
      end
      table.insert(imgs[src], el)
      -- (an \includegraphics: tex8web-text.tex. dvisvgm writes the
      -- attributes in the order of their names.)
      local filled = svg:gsub("data%-tex8web%-bbox='([^']*)' data%-tex8web%-file='([^']*)' data%-tex8web%-page='(%d+)'",
        function(bbox, file, page) return "xlink:href='" .. assets.data_uri(file, page, context, bbox) .. "'" end)
      -- (dvisvgm's comment names the program, which readers do not need)
      filled = filled:gsub("\n<!%-%- This file was generated by dvisvgm [^\n]*%-%->", "", 1)
      if filled ~= svg then
        svg = filled
        local f = io.open(context.dir .. "/" .. src, "w")
        f:write(svg)
        f:close()
      end
      local _, top, width, height = (svg:match("<svg[^>]- viewBox='([^']+)'") or ""):match("^(%S+) (%S+) (%S+) (%S+)$")
      if not width then error("no viewBox in " .. src) end
      local scale = tonumber(svg:match("<g id='page1' transform='matrix%(([%d.]+) 0 0 ")) or 1
      local share = 72.27 / 72 / scale / context.textwidth -- of a unit of the SVG
      local wide = share * x * width
      dom.add_style(el, string.format("width:calc(var(--tex8web-textwidth) * %.4f)", wide))
      local baseline = svg:match("<g class='tex8web%-baseline' data%-y='([-%d.]+)'")
      local below = baseline and top + height - scale * baseline or 0
      -- (turned over, as graphics.sty swaps the box's height and depth)
      if scales[#scales][2] < 0 then below = height - below end
      -- (in display math, the picture is a block: css/tex8web.css)
      if below ~= 0 and not dom.closest(el, function(block) return dom.has_class(block, "mathjax-block") end) then
        dom.add_style(el, lowered(string.format("var(--tex8web-textwidth) * %.4f", wide), -share * y * below / wide))
      end
      -- (an aspect ratio, so that the picture keeps its height while its
      -- dark copy loads, on the first switch to dark mode)
      if y ~= x then
        -- (on the root <svg>, as the <svg> of an \includegraphics has one too)
        if not svg:match("<svg[^>]*>"):find("preserveAspectRatio") then
          local f = io.open(context.dir .. "/" .. src, "w")
          f:write((svg:gsub("<svg ", "<svg preserveAspectRatio='none' ", 1)))
          f:close()
        end
        dom.add_style(el, string.format("aspect-ratio:%.4f", x * width / (y * height)))
      else
        dom.add_style(el, "aspect-ratio:auto " .. width .. " / " .. height)
      end
    else
      local style = el:get_attribute("style")
      local wide = style and tonumber(style:match("width:calc%(var%(%-%-tex8web%-textwidth%) %* ([%d.]+)%)"))
      if x ~= 1 and wide then
        wide = x * wide
        el:set_attribute("style", (style:gsub("(width:calc%(var%(%-%-tex8web%-textwidth%) %* )[%d.]+%)",
          function(start) return string.format("%s%.4f)", start, wide) end)))
      end
      -- (a converted picture whose bounding box TeX could not read gets its
      -- width later, in assets.size, which multiplies it by this factor)
      local size = el:get_attribute("data-tex8web-size")
      if x ~= 1 and size then el:set_attribute("data-tex8web-size", string.format("%s,%.4f", size, x)) end
      -- (an \includegraphics: the height that tex8web-text.tex writes beside
      -- a width, as a share of the text width. Only the width is scaled, so
      -- the picture is shown x times that high, whatever y is. tex4ht's
      -- size stays unscaled, so a picture at its natural size is lowered by
      -- its whole height.)
      local height = tonumber(el:get_attribute("data-tex8web-height"))
      el:set_attribute("data-tex8web-height", nil)
      -- (turned over, as graphics.sty swaps the box's height and depth)
      if scales[#scales][2] < 0 and height then
        dom.add_style(el, lowered(string.format("var(--tex8web-textwidth) * %.4f", wide), -x * height / wide))
      elseif scales[#scales][2] < 0 and el:get_attribute("height") then
        dom.add_style(el, lowered(el:get_attribute("width") .. "px", -el:get_attribute("height") / el:get_attribute("width")))
      end
    end
    -- (each box's signs, on the outermost span.rotatebox inside the box,
    -- or else on the picture. Every span.rotatebox has a transform, from
    -- html4.4ht, which the signs go before.)
    local rotations, up = {}, el:get_parent()
    while up and up:is_element() do
      if depths[up] then table.insert(rotations, 1, up) end
      up = up:get_parent()
    end
    local flips = {}
    for level = 2, #scales do
      local target = el
      for _, span in ipairs(rotations) do
        if depths[span] >= level then target = span break end
      end
      local f = flips[target] or {1, 1}
      flips[target] = {f[1] * sign(scales[level][1]) * sign(scales[level - 1][1]),
        f[2] * sign(scales[level][2]) * sign(scales[level - 1][2])}
    end
    for target, f in pairs(flips) do
      if (f[1] < 0 or f[2] < 0) and not flipped[target] then
        local scale = string.format("scale(%d, %d)", f[1], f[2])
        if target ~= el then
          target:set_attribute("style", (target:get_attribute("style"):gsub("transform:%s*", "transform: " .. scale .. " ", 1)))
          flipped[target] = true
        else
          dom.add_style(target, "transform:" .. scale)
        end
      end
    end
  end)
  for _, mark in ipairs(marks) do mark:remove_node() end
  -- (each picture's dark copy, from its SVG as this pass leaves it, which
  -- dark mode shows in its place: css/tex8web.css. The URL stays on the
  -- <img>, as a url() in a custom property is resolved against the
  -- stylesheet that uses it.)
  for _, src in ipairs(svgs) do
    local svg = files.read(context.dir .. "/" .. src)
    local dark, copy = darksvg.dark(svg, context.page), src:gsub("%.svg$", "-dark.svg")
    if dark then
      local f = io.open(context.dir .. "/" .. copy, "w")
      f:write(dark)
      f:close()
      Make:add_file(context.dir .. "/" .. copy)
    end
    for _, el in ipairs(imgs[src]) do
      if dark then
        dom.add_style(el, "content: var(--tex8web-light-picture, url('" .. copy .. "'))")
      elseif svg:find("<image ") then
        -- (shown as it is in dark mode too, on white)
        local class = el:get_attribute("class")
        el:set_attribute("class", (class and class .. " " or "") .. "tex8web-graphic")
      end
    end
  end
end

-- footnotes, which fn-in (tex8web.mk4) puts at the end of the page, each
-- moved after the paragraph, list, or theorem that holds its mark, in
-- order; css/tex8web.css sets them beside the text on a wide screen. A
-- footnote in a table, a figure, a box, or math stays. A \thanks note
-- (tex8web-text.tex) goes after the title block, which holds its mark.
-- The first page's footer (tex8web-text.tex) goes right after the title
-- block, before its \thanks notes, or first on a page without one.
local function stays(el)
  local name = el:get_element_name()
  return name == "table" or name == "figure" or dom.class_starts(el, "tcolorbox") or is_math(el)
end

local function is_top(el)
  local name = el:is_element() and el:get_element_name()
  return not name or name == "body" or name == "section"
end

function M.sidenotes(document)
  local last = {} -- the last note put after each block
  local foot = document:query_selector("aside.tex8web-footer")[1]
  if foot then
    foot:remove_node()
    foot:set_attribute("class", foot:get_attribute("class") .. " tex8web-sidenote")
    local title = document:query_selector(".maketitle, .titleHead")[1]
    if title then
      while not is_top(title:get_parent()) do title = title:get_parent() end
      title:get_parent():add_child_node(foot, title:find_element_pos() + 1)
      last[title] = foot
    else
      document:query_selector("body")[1]:add_child_node(foot, 1)
    end
  end
  local list = document:query_selector("div.footnotes")[1]
  if not list then return end
  -- (a selector for each id would search the whole page once for each note)
  local by_id = {}
  document:traverse_elements(function(el)
    local id = el:get_attribute("id")
    if id and not by_id[id] then by_id[id] = el end
  end)
  for _, note in ipairs(list:query_selector("aside.footnotetext")) do
    local back = note:query_selector("span.footnote-mark a")[1]
    local id = (back and back:get_attribute("href") or ""):match("^#(.+)")
    local mark = id and by_id[id]
    if mark and not dom.closest(mark, stays) then
      local block = mark
      while not is_top(block:get_parent()) do block = block:get_parent() end
      local before = last[block] or block
      note:remove_node()
      note:set_attribute("class", note:get_attribute("class") .. " tex8web-sidenote")
      before:get_parent():add_child_node(note, before:find_element_pos() + 1)
      last[block] = note
    end
  end
  if #dom.elements(list) == 0 then list:remove_node() end
end

-- \color as a declaration ({\color{red} text}): tex8web-page.tex marks
-- where it is set (span.tex8web-color, with the color) and where its group
-- ends (span.tex8web-color-end), each pair with an id. What lies between
-- takes the color: a block wholly between them in its style, and each run
-- of inline content in a span. Inner colors are applied first, and a block
-- keeps a color it has. tcolorbox's boxes keep their colors; floats and
-- footnotes keep the text's (LaTeX's \@xfloat and \@makecol set
-- \normalcolor; tex4ht's table float is a div.table); listings' tokens keep
-- html4.4ht's. tex4ht's link text is not a group, as hyperref's is in the
-- PDF, so a color set in a link ends with the link.
local function is_mark(node)
  return dom.has_class(node, "tex8web-color") or dom.has_class(node, "tex8web-color-end")
end

local function own_color(el)
  return dom.class_starts(el, "tcolorbox") or el:get_element_name() == "figure"
    or dom.has_class(el, "table") or dom.has_class(el, "footnotes")
end

local function index(node)
  for i, child in ipairs(node:get_parent():get_children()) do
    if child == node then return i end
  end
end

-- whether a run holds only anchors, marks, and space
local function shows_nothing(run)
  for _, node in ipairs(run:get_children()) do
    if node:is_element() and not is_mark(node) and not (node:get_element_name() == "a" and dom.is_blank(node))
        or node:is_text() and node:get_text():find("%S") then
      return false
    end
  end
  return true
end

-- colors parent's children i to j, which are all between the marks
local function paint(parent, i, j, value)
  local children, out, run, runs = parent:get_children(), {}, nil, {}
  for k, node in ipairs(children) do
    local block = node:is_element() and blocks[node:get_element_name()]
    if k < i or k > j or block then
      run = nil
      out[#out + 1] = node
      local style = node:is_element() and node:get_attribute("style") or ""
      if k >= i and k <= j and not own_color(node) and not style:find("%f[%w-]color:") then
        node:set_attribute("style", (style:gsub(";?%s*$", "; ", 1):gsub("^; $", ""))
          .. "color:" .. value .. ";")
      end
    -- (a run starts at visible content: not at a mark, a space, or a ~)
    elseif run or node:is_element() and not is_mark(node)
        or node:is_text() and node:get_text():gsub("\u{A0}", " "):find("%S") then
      if not run then
        run = parent:create_element("span", {style = "color:" .. value .. ";"})
        out[#out + 1], runs[run] = run, true
      end
      run:add_child_node(node)
    else
      out[#out + 1] = node
    end
  end
  -- (a run of anchors alone, as \addcontentsline writes beside a heading,
  -- stays uncolored, so that heading_lists and page.lua's toc_targets find
  -- its anchors as they do without a color)
  local kept = {}
  for _, node in ipairs(out) do
    if runs[node] and shows_nothing(node) then
      for _, child in ipairs(node:get_children()) do kept[#kept + 1] = child end
    else
      kept[#kept + 1] = node
    end
  end
  dom.set_children(parent, kept)
end

-- colors from the mark from to the mark to, or without to, to the end of
-- limit: at each level below the common ancestor, the siblings after from's
-- side and before to's side, and the ancestor's children between the sides
local function color(from, to, limit, value)
  local holds, up = {}, to
  while up do
    holds[up] = true
    up = up:get_parent()
  end
  local node = from
  while node:get_parent() ~= limit and not holds[node:get_parent()] do
    local parent = node:get_parent()
    paint(parent, index(node) + 1, #parent:get_children(), value)
    node = parent
  end
  local parent = node:get_parent()
  if not to then return paint(parent, index(node) + 1, #parent:get_children(), value) end
  local last, n = to, to
  while last:get_parent() ~= parent do last = last:get_parent() end
  while n ~= last do
    local up = n:get_parent()
    paint(up, 1, index(n) - 1, value)
    n = up
  end
  paint(parent, index(node) + 1, index(last) - 1, value)
end

function M.colors(document)
  local body = document:query_selector("body")[1]
  local marks, starts, open = {}, {}, {}
  local function walk(el)
    for _, node in ipairs(dom.elements(el)) do
      if is_mark(node) then marks[#marks + 1] = node else walk(node) end
    end
  end
  -- (from <html>: the <title> holds marks too, which are removed but color
  -- nothing)
  walk(document:query_selector("html")[1])
  local function start(from, to)
    if not dom.closest(from, function(el) return el == body end)
        or dom.closest(from, function(el) return dom.class_starts(el, "lst") end) then
      return
    end
    local link = dom.closest(from, function(el) return el:get_element_name() == "a" end)
    if link and to and not dom.closest(to, function(el) return el == link end) then to = nil end
    color(from, to, to and body or link or body, from:get_attribute("data-color"))
  end
  -- (a box used twice has its marks twice; a copy made after its group
  -- ended has its end mark first, and colors nothing)
  for _, mark in ipairs(marks) do
    local id = mark:get_attribute("data-id")
    if dom.has_class(mark, "tex8web-color") then
      if starts[id] == nil or starts[id] == "closed" then
        starts[id] = mark
        open[#open + 1] = mark
      end
    elseif starts[id] == nil then
      starts[id] = false
    elseif starts[id] then
      start(starts[id], mark)
      starts[id] = "closed"
    end
  end
  for k = #open, 1, -1 do
    local from = open[k]
    if starts[from:get_attribute("data-id")] == from then start(from) end
  end
  -- (a mark set between paragraphs can be alone in a paragraph)
  for _, mark in ipairs(marks) do
    local parent = mark:get_parent()
    mark:remove_node()
    if parent:get_element_name() == "p" and not parent:get_attribute("class")
        and not parent:get_attribute("id") and dom.is_blank(parent) then
      parent:remove_node()
    end
  end
end

-- what follows an \hfill, set at the right of its line as in the PDF.
-- tex8web-text.tex marks each \hfill in a paragraph (span.tex8web-hfill-mark).
-- What follows the last mark on a line, up to a \\ (<br>), a block, or a
-- display, goes in a span that css/tex8web.css floats right, after a gap
-- span that holds the space before the floated part and keeps that part a
-- quad from the text. In a paragraph, the whole line and its <br> also go
-- in a span, which the stylesheet makes a block that holds the float and
-- can be aligned alone. A break mark (span.tex8web-break, from \break or
-- \linebreak) after text on its line becomes a <br>. One with nothing
-- before it is dropped, as tex4ht's \hfill\break in list labels
-- (latex.4ht) and in the index (html4.4ht) starts a line.
-- (Not in a heading: make4ht's sectionid makes the heading's anchor its id
-- only while the anchor is the heading's child.)
-- (an empty anchor, as before a theorem's head, shows nothing)
local function shows(node)
  return node:is_text() and node:get_text():find("%S")
    or node:is_element() and (node:get_element_name() == "img" or not dom.is_blank(node))
end

function M.hfill(document)
  local parents, seen = {}, {}
  for _, class in ipairs({"tex8web-hfill-mark", "tex8web-break"}) do
    for _, mark in ipairs(document:query_selector("span." .. class)) do
      local parent = mark:get_parent()
      if not seen[parent] then seen[parent], parents[#parents + 1] = true, parent end
    end
  end
  for _, parent in ipairs(parents) do
    local in_p = parent:get_element_name() == "p"
    -- (line: where out's current line starts; from: where its part after
    -- the line's last mark starts)
    local out, line, from = {}, 1, nil
    local function wrap(first, class)
      local span = parent:create_element("span", {class = class})
      dom.set_children(span, {table.unpack(out, first)})
      for k = #out, first, -1 do out[k] = nil end
      out[#out + 1] = span
    end
    -- (stop: the node that ends the line, if any)
    local function close(stop)
      local shown = false
      for k = from or #out + 1, #out do shown = shown or shows(out[k]) end
      if shown then
        -- (the space before the rest goes in the gap, so that a line
        -- cannot break between the text and the gap. The space can be at
        -- the end of an element, as in \textbf{a \hfill b})
        local before = out[from - 1]
        while before and before:is_element() and not ends_line(before) do
          local children = before:get_children()
          before = children[#children]
        end
        if before and before:is_text() then
          dom.set_node_text(before, (before:get_text():gsub("%s+$", "")))
        end
        wrap(from, "tex8web-hfill")
        local gap = parent:create_element("span", {class = "tex8web-hfill-gap"})
        gap:add_child_node(gap:create_text_node(" "))
        table.insert(out, #out, gap)
        if in_p then
          if stop and stop:get_element_name() == "br" then out[#out + 1], stop = stop, nil end
          wrap(line, "tex8web-hfill-line")
        end
      end
      if stop then out[#out + 1] = stop end
      line, from = #out + 1, nil
    end
    for _, node in ipairs(parent:get_children()) do
      if dom.has_class(node, "tex8web-hfill-mark") then
        from = #out + 1
      elseif dom.has_class(node, "tex8web-break") then
        local shown = false
        for k = line, #out do shown = shown or shows(out[k]) end
        if shown then close(parent:create_element("br", {class = "newline"})) end
      elseif ends_line(node) then
        close(node)
      else
        out[#out + 1] = node
      end
    end
    close()
    dom.set_children(parent, out)
  end
end

-- a box of fixed width with \hrulefill (tex8web-text.tex) that starts an
-- indented paragraph, with nothing shown before it, marked as such: the
-- stylesheet sets it narrower by the indent, as the first line is. A box
-- after text may start a new line, which has no indent. The box may be
-- inside inline elements, such as a color's span (M.colors), a link, or
-- a font's span, with nothing shown before it at each level, whose width
-- is the paragraph's. In an element that is a box of its own, such as a
-- frame or another box with \hrulefill, it is not first.
local inline_names = {a = true, span = true, b = true, i = true, em = true, strong = true,
  u = true, small = true, big = true, code = true, tt = true, s = true, mark = true}
local function inline(el)
  return inline_names[el:get_element_name()] and not (dom.class_starts(el, "tex8web-")
    or dom.class_starts(el, "framebox") or dom.class_starts(el, "tcolorbox")
    or dom.has_class(el, "fbox") or dom.has_class(el, "colorbox") or dom.has_class(el, "fcolorbox"))
end

function M.fill_first(document)
  for _, box in ipairs(document:query_selector("p.indent span.tex8web-fillbox")) do
    local first, node = true, box
    while first do
      local parent = node:get_parent()
      for _, child in ipairs(parent:get_children()) do
        if child == node then break end
        if shows(child) then first = false break end
      end
      if parent:get_element_name() == "p" then break end
      first, node = first and inline(parent), parent
    end
    if first then box:set_attribute("class", box:get_attribute("class") .. " tex8web-fillbox-first") end
  end
end

-- an empty table row (\web@rowend, tex8web-text.tex): the mark that a \\
-- leaves in its row becomes a no-break space where the row shows nothing
-- else, so that the row is a line high, as its strut is in the PDF. A
-- negative \\[len], which the mark carries, comes off the line's height
-- (tex8web.css). The mark goes from every other row. A row shows nothing
-- if it has no text, and no element that shows without text (an image,
-- SVG, MathML, a break, a rule, or an object, or a box that tex8web or
-- tex4ht draws: a \rule, \hrulefill, a box of fills, a frame, or a
-- colored box), in any element, such as a \multicolumn's div
-- (\HColAlign, html4.4ht) or a column's color span (text.colors).
local shown = {img = true, svg = true, math = true, br = true, hr = true, object = true}
local drawn = {["tex8web-rule"] = true, ["tex8web-hrulefill"] = true, ["tex8web-fillbox"] = true,
  ["framebox-c"] = true, ["framebox-l"] = true, ["framebox-r"] = true,
  fbox = true, colorbox = true, fcolorbox = true}
local function is_drawn(el)
  for class in (el:get_attribute("class") or ""):gmatch("%S+") do
    if drawn[class] then return true end
  end
  return false
end
local function blank(el)
  for _, node in ipairs(el:get_children()) do
    if node:is_element() then
      if shown[node:get_element_name()] or is_drawn(node) or not blank(node) then return false end
    elseif node:is_text() and node:get_text():find("%S") then
      return false
    end
  end
  return true
end

function M.empty_rows(document)
  for _, mark in ipairs(document:query_selector("span.tex8web-row")) do
    local parent = mark:get_parent()
    local row = assert(dom.closest(parent, function(el) return el:get_element_name() == "tr" end),
      "tex8web: a row's mark outside its row")
    local children = {}
    for _, node in ipairs(parent:get_children()) do
      if node ~= mark then
        children[#children + 1] = node
      elseif blank(row) then
        children[#children + 1] = parent:create_text_node("\u{A0}")
        local len = (mark:get_attribute("style") or ""):match("%-%-tex8web%-rowlen:%s*([^;]+)")
        local cell = len and dom.closest(parent, function(el)
          local name = el:get_element_name()
          return name == "td" or name == "th"
        end)
        if cell then
          dom.add_style(cell, "--tex8web-rowlen: " .. len)
          local class = cell:get_attribute("class")
          cell:set_attribute("class", class and class .. " tex8web-rowlen" or "tex8web-rowlen")
        end
      end
    end
    dom.set_children(parent, children)
  end
end

-- a paragraph cell's alignment and share of the text width
-- (tex8web-text.tex), moved from the marks at the cell's end onto its
-- <td>, the alignment in place of tex4ht's text-align:left. A
-- \multicolumn's text is in a div with a style of its own (\HColAlign,
-- html4.4ht), which takes them instead. tex4ht closes that div before the
-- cell's end, and so before the marks.
function M.cell_align(document)
  local marks = {}
  document:traverse(function(node)
    local kind, value = (dom.comment_text(node) or ""):match("^tex8web%-cell%-(%a+) ([%w.]+)$")
    if kind == "align" or kind == "share" then marks[#marks + 1] = {node, kind, value} end
  end)
  for _, entry in ipairs(marks) do
    local mark, kind, value = entry[1], entry[2], entry[3]
    local cell = mark:get_parent()
    while cell:get_element_name() ~= "td" do
      cell = assert(cell:get_parent(), "tex8web: a cell's mark outside its cell")
    end
    for _, child in ipairs(cell:get_children()) do
      if dom.has_class(child, "multicolumn") then cell = child break end
    end
    local style = cell:get_attribute("style")
    if kind == "align" then
      style = style:gsub("text%-align:%a+", "text-align:" .. value)
    else
      style = style .. " --tex8web-share: " .. value .. ";"
    end
    cell:set_attribute("style", style)
    mark:remove_node()
  end
end

-- A table that tex4ht writes without a <div class="tabular"> around it
-- (tabularx, xltabular, supertabular* and mpsupertabular, tabu: each
-- starts its table with \tabular, without the \begin that html4.4ht's
-- \ConfigureEnv{tabular} writes the div in) gets one here, so that,
-- wider than the column, it scrolls sideways inside the div
-- (css/tex8web.css) and the page does not widen. A table in another
-- table, or in a div.longtable or div.supertabular, which scroll too, is
-- left as it is.
local scrolls = {tabular = true, longtable = true, supertabular = true}

local function in_scroll(el)
  el = el:get_parent()
  while el and el:is_element() do
    local name = el:get_element_name()
    if name == "table" then return true end
    if name == "div" then
      for class in (el:get_attribute("class") or ""):gmatch("%S+") do
        if scrolls[class] then return true end
      end
    end
    el = el:get_parent()
  end
  return false
end

function M.scroll_tables(document)
  for _, table in ipairs(document:query_selector("table.tabular, table.longtable")) do
    if not in_scroll(table) then
      local parent = table:get_parent()
      local box = parent:create_element("div", {class = "tabular"})
      local children = parent:get_children()
      for i, child in ipairs(children) do
        if child == table then children[i] = box end
      end
      dom.set_children(parent, children)
      box:add_child_node(table)
    end
  end
end

-- a declaration --tex8web-<name> of a style, as a number
local function style_number(style, name)
  return tonumber((style or ""):match("%-%-tex8web%-" .. name .. ":%s*([%d.]+)"))
end

-- a table's rows, without those of a table in a cell
local function table_rows(table)
  local rows = {}
  for _, el in ipairs(dom.elements(table)) do
    local name = el:get_element_name()
    if name == "tr" then rows[#rows + 1] = el end
    if name == "tbody" or name == "thead" or name == "tfoot" then
      for _, row in ipairs(dom.elements(el)) do
        if row:get_element_name() == "tr" then rows[#rows + 1] = row end
      end
    end
  end
  return rows
end

-- tabulary's widths for its L, C, R, and J columns (tex8web-text.tex),
-- each a share of the text width, as tabulary.sty's \endtabulary and
-- \TY@checkmin set them. The width that the other columns and the
-- \tabcolsep at each side of each column leave of the table's width is
-- shared among these columns in proportion to their widest cells, no
-- column wider than its widest cell and none less than \tymin unless its
-- widest cell is. A column at its widest cell's width is one line, as in
-- the PDF (the table is then narrower than its width); a narrower one,
-- or one that \tymax caps, has its share of the text width. Each cell
-- has a mark with its natural width; a p, m, or b cell has its share. A
-- cell that spans columns is left out, and so are the rules.
function M.tabulary(document)
  local naturals, marks = {}, {}
  document:traverse(function(node)
    local value = (dom.comment_text(node) or ""):match("^tex8web%-cell%-natural ([%d.]+)$")
    if value then marks[#marks + 1] = {node, tonumber(value)} end
  end)
  for _, entry in ipairs(marks) do
    local td = dom.closest(entry[1]:get_parent(), function(el) return el:get_element_name() == "td" end)
    if td then naturals[td] = math.max(naturals[td] or 0, entry[2]) end
    entry[1]:remove_node()
  end
  for _, table in ipairs(document:query_selector("table")) do
    local style = table:get_attribute("style")
    local target = style_number(style, "table%-share")
    if target and style_number(style, "tysep") then
      local sep, least = style_number(style, "tysep"), style_number(style, "tymin")
      local most = style_number(style, "tymax")
      local widths, flexible, cells, count = {}, {}, {}, 0
      for _, row in ipairs(table_rows(table)) do
        local column = 0
        for _, td in ipairs(dom.elements(row)) do
          if td:get_element_name() == "td" then
            local span = tonumber(td:get_attribute("colspan") or "") or 1
            column = column + 1
            if span == 1 then
              local cell_style = td:get_attribute("style") or ""
              local width = naturals[td] or style_number(cell_style, "share") or 0
              widths[column] = math.max(widths[column] or 0, width)
              if cell_style:find("--tex8web-tabulary: 1;", 1, true) then
                flexible[column] = true
                cells[#cells + 1] = {td, column}
              end
            end
            column = column + span - 1
            count = math.max(count, column)
          end
        end
      end
      -- (\endtabulary lowers \tymin to an equal part of the width)
      least = math.min(least, target / math.max(count, 1))
      local line, total, fixed, natural, capped = target - 2 * sep * count, 0, {}, {}, {}
      for column = 1, count do
        local width = widths[column] or 0
        if flexible[column] then
          capped[column] = width > most
          width = math.min(width, most)
          widths[column] = width
          if width < least then fixed[column], natural[column] = width, true end
        end
        if fixed[column] or not flexible[column] then line = line - width else total = total + width end
      end
      local ratio
      for _ = 1, 4 do
        ratio = (total > 0 and total > line) and line / total or 1
        local again = false
        for column = 1, count do
          if flexible[column] and not fixed[column] and widths[column] * ratio < least then
            fixed[column], line, total, again = least, line - least, total - widths[column], true
          end
        end
        if not again then break end
      end
      for _, entry in ipairs(cells) do
        local td, column = entry[1], entry[2]
        local cell_style = td:get_attribute("style"):gsub(" %-%-tex8web%-tabulary: 1;", "")
        if natural[column] or not fixed[column] and ratio == 1 and not capped[column] then
          cell_style = cell_style:gsub("white%-space:normal", "white-space:nowrap")
        else
          cell_style = cell_style .. (" --tex8web-share: %.5f;"):format(fixed[column] or widths[column] * ratio)
        end
        td:set_attribute("style", cell_style)
      end
      table:set_attribute("style", (style:gsub("%s*%-%-tex8web%-ty%a+:%s*[%d.]+;?", "")))
    end
  end
end

-- url.sty sets the characters of \UrlBreaks as binary operators, those of
-- \UrlBigBreaks as relations, and those of \UrlNoBreaks as opening atoms
local function url_atom(c)
  if c == ":" then return "rel" end
  if c:match("[%.@\\/!_|;>%]%),%?&'+=#%%]") then return "bin" end
  if c:match("[%(%[{<]") then return "open" end
  return "ord"
end

-- the positions in url after which TeX may end a line: after a binary
-- operator, and after a relation not followed by another. A binary operator
-- that comes first, or after another operator, a relation, or an opening
-- atom, is an ordinary one, and so is one before a relation (The TeXbook,
-- appendix G, rules 5, 6, and 20).
local function url_break_points(url)
  local atoms, points = {}, {}
  for i = 1, #url do
    local atom = url_atom(url:sub(i, i))
    local before = atoms[i - 1]
    if atom == "bin" and (i == 1 or before == "bin" or before == "rel" or before == "open") then atom = "ord" end
    if atom == "rel" and before == "bin" then atoms[i - 1] = "ord" end
    atoms[i] = atom
  end
  for i = 1, #url - 1 do
    points[i] = atoms[i] == "bin" or atoms[i] == "rel" and atoms[i + 1] ~= "rel"
  end
  return points
end

local function text_nodes(el, nodes)
  for _, child in ipairs(el:get_children()) do
    if child:is_text() then nodes[#nodes + 1] = child
    elseif child:is_element() then text_nodes(child, nodes) end
  end
  return nodes
end

-- A <wbr> where url.sty lets a line end, in a \url, a \path, and a
-- \nolinkurl (tex8web-text.tex). Without one, a URL is a single word to a
-- browser: it moves to the next line whole, or breaks at any character
-- (html4.4ht's overflow-wrap). No <wbr> goes in a scheme or right after its
-- //, where "https://" would end a line alone, or after the last character,
-- where the punctuation after a URL would wrap alone.
function M.url_breaks(document)
  for _, el in ipairs(document:query_selector("a.url, span.path, span.tex8web-nolinkurl")) do
    local nodes = text_nodes(el, {})
    local url = {}
    for i, node in ipairs(nodes) do url[i] = node:get_text() end
    url = table.concat(url)
    local points = url_break_points(url)
    local from = url:match("^%a[%w+.-]*://()") or 1
    local offset = 0
    for _, node in ipairs(nodes) do
      local text, parent = node:get_text(), node:get_parent()
      local pieces, start = {}, 1
      for i = 1, #text do
        local at = offset + i
        if at >= from and points[at] then
          pieces[#pieces + 1] = parent:create_text_node(text:sub(start, i))
          pieces[#pieces + 1] = parent:create_element("wbr")
          start = i + 1
        end
      end
      offset = offset + #text
      if #pieces > 0 then
        if start <= #text then pieces[#pieces + 1] = parent:create_text_node(text:sub(start)) end
        local children = {}
        for _, child in ipairs(parent:get_children()) do
          if child == node then
            for _, piece in ipairs(pieces) do children[#children + 1] = piece end
          else
            children[#children + 1] = child
          end
        end
        dom.set_children(parent, children)
      end
    end
  end
end

-- tex4ht's <!--l. 65--> before each paragraph gives its line in the .tex,
-- which readers do not need and which makes the page larger, and
-- tex8web-text.tex's marks for the passes (<!-- tex8web:... -->) go too,
-- as do tex4ht's own marks (<!--tex4ht:...-->), such as the label's name
-- in each reference (<!-- tex4ht:ref: eq:one -->) and the source file
-- after a graphic drawn as a picture, which the page does not have
-- (taken out of each element's children: the copy of an element that a
-- pass made, such as a reference's <a>, holds the original's children,
-- whose parent is still the original, from which remove_node would remove
-- them)
function M.line_comments(document)
  local function dropped(node)
    local comment = dom.comment_text(node) or ""
    return comment:match("^%s*l%.%s*%d+%s*$") or comment:match("^%s*tex8web:")
      or comment:match("^%s*tex4ht:")
  end
  document:traverse_elements(function(el)
    local kept = {}
    for _, node in ipairs(el:get_children()) do
      if not dropped(node) then kept[#kept + 1] = node end
    end
    dom.set_children(el, kept)
  end)
end

-- Each run of text keeps its last two words on one line, as TeX's ~
-- before a paragraph's last word does. A run is a paragraph, a list item,
-- a description, or a caption, or its part before or after a displayed
-- formula or a line break. Words end at whitespace or a ~, and a formula
-- is one word here (widen, js/tex8web.js, counts its pieces). Two words of
-- text are joined by a ~ (a tex8web-nbsp span), and a last one with a
-- hyphen, where a line may break, is kept whole. Two words with a
-- formula go in a tex8web-nowrap span of class tex8web-last, as Safari
-- breaks a line between a formula and a ~ (no_break_spaces). widen takes
-- the span out where the two are wider than the room of a formula, or
-- where it keeps the formula's last two pieces together instead. Left
-- alone: a run of fewer than three words, so that a short item does not
-- grow wider than its box; two words of text longer than 30 characters,
-- that room at about Latin Modern's 0.49em for a lower-case letter, with
-- a box's characters; a run with a picture or an \hspace, whose box a line
-- must not start with, or with a box of \hrulefill, as wide as it is in
-- TeX; a verbatim block; a heading, which the stylesheet balances; the
-- table of contents; and a run in a table cell, a minipage, a \parbox, a
-- subfigure, or multicols, whose column may be narrower than that room.
local run_blocks = {p = true, div = true, li = true, dd = true, dt = true,
  figcaption = true, caption = true, blockquote = true, aside = true}
local longest_pair = 30

local function in_box(el)
  return dom.closest(el, function(up)
    return up:get_element_name() == "td" or up:get_element_name() == "th"
      or dom.has_class(up, "multicolumn") or dom.has_class(up, "minipage") or dom.has_class(up, "tex8web-minipages")
      or dom.has_class(up, "tex8web-parbox") or dom.has_class(up, "tex8web-varwidth")
      or dom.has_class(up, "tex8web-subfloat") or dom.has_class(up, "tex8web-multicols")
  end) ~= nil
end

local function keeps_lines(el)
  local name = el:get_element_name()
  return name:match("^h%d$") or is_verbatim(el) or is_math(el) or dom.has_class(el, "tableofcontents")
end

-- the runs in nodes, each a list of its leaves in order: text nodes, ~s
-- (tie), formulas (math), and other elements that hold no place to break,
-- as a box or \verb text. A line break or a displayed formula inside an
-- inline element, as in an \emph, ends a run too. A run with a picture or
-- an \hspace is left out.
local function runs_of(nodes)
  local runs, leaves, ok = {}, {}, true
  local function finish()
    if ok and #leaves > 0 then runs[#runs + 1] = leaves end
    leaves, ok = {}, true
  end
  local function walk(node)
    if node:is_text() then
      leaves[#leaves + 1] = {node = node}
    elseif not node:is_element() or dom.has_class(node, "tex8web-qed") or dom.has_class(node, "marginnote") then
      -- (tex4ht's stylesheet floats a \marginnote into the margin)
      return
    elseif is_nbsp(node) or dom.has_class(node, "tex8web-labelsep") then
      -- (the space after a theorem's head, like a ~, is no space to tie)
      leaves[#leaves + 1] = {node = node, tie = true}
    elseif is_inline_math(node) then
      leaves[#leaves + 1] = {node = node, math = true}
      -- (the space text.sized_math_spaces moved into the formula)
      local children = node:get_children()
      if children[#children]:is_text() and children[#children]:get_text():find("^%s+$") then
        leaves[#leaves + 1] = {node = node, space = true}
      end
    elseif ends_line(node) or dom.has_class(node, "tex8web-hfill-gap") then
      finish()
    elseif is_hspace(node) or dom.has_class(node, "tex8web-fillbox") or pictures[node:get_element_name()]
        or #node:query_selector("img, svg, table") > 0 then
      ok = false
    elseif dom.has_class(node, "tex8web-nowrap") or dom.has_class(node, "tex8web-term")
        or dom.has_class(node, "tex8web-intertext") or dom.has_class(node, "tex8web-nolinkurl")
        or dom.has_class(node, "tex8web-hfill-line") or inline(node) and node:get_element_name() ~= "code" then
      for _, child in ipairs(node:get_children()) do walk(child) end
    elseif node:get_text():find("%S") then
      leaves[#leaves + 1] = {node = node}
    end
  end
  for _, node in ipairs(nodes) do walk(node) end
  finish()
  return runs
end

-- node replaced among its parent's children by the nodes in list
local function replace(node, list)
  local children = {}
  for _, child in ipairs(node:get_parent():get_children()) do
    if child == node then
      for _, new in ipairs(list) do children[#children + 1] = new end
    else
      children[#children + 1] = child
    end
  end
  dom.set_children(node:get_parent(), children)
end

-- the whitespace at the places in gap, each a leaf and a byte, the last
-- first, made one ~ at the first
local function tie(leaves, gap)
  local bytes = {}
  for _, at in ipairs(gap) do
    bytes[at[1]] = bytes[at[1]] or {}
    bytes[at[1]][at[2]] = true
  end
  local first = gap[#gap]
  -- (a space alone between two spans of text in a font, as tex4ht writes
  -- at a line end of the source in \small text, becomes a ~ in the font of
  -- the text after it: at the paragraph's size, the tie's box would reach
  -- below a footnote's. The ~ stays where the space was, outside the
  -- spans, as a space that tex4ht wrote inside a span is tied there.)
  local alone = leaves[first[1]].node
  local after = alone:get_next_node()
  if alone:get_text():find("^%s+$") and font_span(alone:get_prev_node()) and font_span(after) then
    local nbsp = new_tie(after, true)
    -- the font classes first, as the stylesheet's font rules match [class^="ptmr7t-"]
    nbsp:set_attribute("class", after:get_attribute("class") .. " " .. nbsp:get_attribute("class"))
    replace(alone, {nbsp})
    bytes[first[1]], first = nil, {}
  end
  for k, drop in pairs(bytes) do
    local node, kept, list = leaves[k].node, {}, {}
    local text = node:get_text()
    for i = 1, #text do
      if k == first[1] and i == first[2] then
        list[#list + 1] = node:create_text_node(table.concat(kept))
        list[#list + 1], kept = new_tie(node:get_parent(), true), {}
      elseif not drop[i] then
        kept[#kept + 1] = text:sub(i, i)
      end
    end
    if k == first[1] then
      list[#list + 1] = node:create_text_node(table.concat(kept))
      replace(node, list)
    else
      dom.set_node_text(node, table.concat(kept))
    end
  end
end

-- the child of ancestor that holds node, or node if it is one
local function child_holding(ancestor, node)
  while node:get_parent() ~= ancestor do node = node:get_parent() end
  return node
end

local function holds(el, node)
  repeat node = node:get_parent() until not node or node == el
  return node == el
end

-- whether el holds a line end
local function breaks_line(el)
  local found = false
  el:traverse_elements(function(node)
    found = found or ends_line(node) or dom.has_class(node, "tex8web-hfill-gap")
  end)
  return found
end

-- the nodes from leaf s, from its byte i, to leaf f, to its byte j, put in
-- a tex8web-nowrap span of class tex8web-last, in the nearest element that
-- holds both. A text node, or a span of text in tex4ht's fonts, is split
-- where the span starts or ends. Another element is put in whole if the
-- span starts at its first leaf, or if it is a tex8web-nowrap span, and,
-- at the end, if it holds no line end; if not, nothing is done. Returns
-- the text split off before the span.
local function keep_together(leaves, s, i, f, j)
  local a, b = leaves[s].node, leaves[f].node
  local parent = b:get_parent()
  while not holds(parent, a) do parent = parent:get_parent() end
  local from, to = child_holding(parent, a), child_holding(parent, b)
  local function splits(child, node)
    return child == node and node:is_text() or span_text(child) and child:get_children()[1] == node
  end
  local first, last, head, tail = from, to
  if splits(to, b) then
    local text = text_of(to)
    last, tail = with_text(parent, to, text:sub(1, j)), j < #text and with_text(parent, to, text:sub(j + 1))
    if from == to then first = last end
  elseif breaks_line(to) then
    return
  end
  if splits(from, a) then
    local text = text_of(first)
    head, first = i > 1 and with_text(parent, first, text:sub(1, i - 1)), with_text(parent, first, text:sub(i))
    if from == to then last = first end
  elseif not (dom.has_class(from, "tex8web-nowrap") or i == 1 and not holds(from, leaves[s - 1].node)) then
    return
  end
  local span = parent:create_element("span", {class = "tex8web-nowrap tex8web-last"})
  local children, inside = {}, false
  for _, child in ipairs(parent:get_children()) do
    if child == from then
      if head then children[#children + 1] = head end
      children[#children + 1] = span
      span:add_child_node(first)
      inside = from ~= to
      if not inside and tail then children[#children + 1] = tail end
    elseif child == to then
      span:add_child_node(last)
      if tail then children[#children + 1] = tail end
      inside = false
    elseif inside then
      span:add_child_node(child)
    else
      children[#children + 1] = child
    end
  end
  dom.set_children(parent, children)
  return head
end

-- the run's last two words kept together, as above
local function last_two(leaves)
  -- (from the end: 0 after the last word, 1 in it, 2 between the two
  -- words, 3 in the word before, 4 before it, 5 in a word before that)
  local state, gap, math, box, hyphen, chars, trailing = 0, {}, false, false, false, 0, {}
  local s, i, f, j, last_start
  local function space(k, n)
    if state == 1 then state = 2 elseif state == 3 then state = 4 end
    if state == 2 and n then gap[#gap + 1] = {k, n} end
  end
  local function shown(k, n)
    if state == 0 then
      for _, node in ipairs(trailing) do node:remove_node() end
    end
    if state == 0 then state, f, j = 1, k, n elseif state == 2 then state = 3 elseif state == 4 then state = 5 end
    if state == 1 then last_start = {k, n or 1} end
    if state == 3 then s, i = k, n or 1 end
  end
  for k = #leaves, 1, -1 do
    local leaf = leaves[k]
    if leaf.tie then
      if state ~= 0 and state < 3 then return end
      -- (a ~ at the end of a run after a word, as after a theorem's head
      -- before a list, shows nothing in TeX, which drops the space at a
      -- line end; on the page, it would reach past the line's end. A ~
      -- alone, as in an empty cell, keeps its line's height.)
      if state == 0 and is_nbsp(leaf.node) then trailing[#trailing + 1] = leaf.node end
      space(k)
    elseif leaf.space then
      space(k)
    elseif leaf.node:is_text() then
      local text = leaf.node:get_text()
      for n = #text, 1, -1 do
        if text:sub(n, n):find("%s") then
          space(k, n)
        else
          shown(k, n)
          if state == 5 then break end
          -- (bytes that start a character)
          if text:byte(n) < 0x80 or text:byte(n) >= 0xC0 then chars = chars + 1 end
          hyphen = hyphen or state == 1 and text:sub(n, n) == "-"
        end
      end
    else
      shown(k)
      math = math or state < 5 and leaf.math
      box = box or state < 5 and leaf.node:get_element_name() ~= "code"
      -- (a box or \verb text, as long as its characters)
      if state < 5 and not leaf.math then chars = chars + (utf8.len(leaf.node:get_text()) or #leaf.node:get_text()) end
    end
    if state == 5 then break end
  end
  if state ~= 5 then return end
  if math then
    keep_together(leaves, s, i, f, j or 1)
    return
  end
  if chars > longest_pair then return end
  -- (a line may break before or after a box, an inline-block, also next to
  -- a ~ with a word joiner, in Chrome 158)
  if box then
    keep_together(leaves, s, i, f, j or 1)
    return
  end
  -- (a hyphen in the last word, outside a URL, whose text is the address,
  -- may break: the word is kept whole. U+2011 would change the text that
  -- is copied and found.)
  if hyphen and not dom.closest(leaves[f].node:get_parent(), function(up)
      return dom.has_class(up, "url") or dom.has_class(up, "path") or dom.has_class(up, "tex8web-nolinkurl")
    end) then
    local head = keep_together(leaves, last_start[1], last_start[2], f, j or 1)
    if head then leaves[last_start[1]].node = head:is_text() and head or head:get_children()[1] end
  end
  tie(leaves, gap)
end

function M.last_words(document)
  document:traverse_elements(function(el)
    if not run_blocks[el:get_element_name()]
        or dom.closest(el, keeps_lines) or in_box(el) then
      return
    end
    for _, leaves in ipairs(runs_of(el:get_children())) do last_two(leaves) end
  end)
end

return M
