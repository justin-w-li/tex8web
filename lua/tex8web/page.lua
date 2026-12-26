-- The page around the text: the build data from tex8web-page.tex, links to
-- headings, theorems, and boxes, the controls, the table of contents beside
-- the text, meta tags for link previews, and the scripts.
local assets = require "tex8web.assets"
local darksvg = require "tex8web.darksvg"
local dom = require "tex8web.dom"
local files = require "tex8web.files"

local log = logging.new("tex8web")

local M = {}

local function trim(s)
  return s:match("^%s*(.-)%s*$")
end

-- the page's labels, from js/labels.json, whose strings hold no escapes
-- (assets.add_script puts the same file in tex8web-page.js)
local labels
local function label(context, key)
  if not labels then
    local json = assert(files.read(context.root .. "/js/labels.json"))
    assert(not json:find("\\", 1, true), "js/labels.json has a \\")
    labels = {}
    for k, v in json:gmatch('"(%w+)":%s*"([^"]*)"') do labels[k] = v end
  end
  return assert(labels[key], key)
end

-- an element's text on one line, as TeX may have broken it over several
local function text_of(element)
  return trim((element:get_text():gsub("%s+", " ")))
end

-- an element's text without its marks: superscripts, the marks of
-- \thanks and footnotes in a title block, and inline math. Of a table,
-- such as an author set in a tabular, only the first row.
local function unmarked_text(node)
  if node:is_text() then return node:get_text() end
  if not node:is_element() or node:get_element_name() == "sup" or dom.has_class(node, "thank-mark")
    or dom.has_class(node, "mathjax-inline") then
    return ""
  end
  if node:get_element_name() == "table" then
    local row = node:query_selector("tr")[1]
    return row and unmarked_text(row) or ""
  end
  local parts = {}
  for _, child in ipairs(node:get_children()) do parts[#parts + 1] = unmarked_text(child) end
  return table.concat(parts, node:get_element_name() == "tr" and ";" or "")
end

local suffixes = {["Jr."] = true, Jr = true, ["Sr."] = true, Sr = true, II = true, III = true, IV = true}

-- the authors for the citation tags: the names in hyperref's pdfauthor, if
-- the writer set it, or else those of the title block. Each text may hold
-- several names, split at semicolons if it has any, or else at commas and
-- "and". Marks typed as text, such as *, footnote marks such as [1], and
-- email addresses are left out.
local function authors(document)
  local names, seen = {}, {}
  local function add(text)
    text = text:gsub("\u{a0}", " "):gsub("%S*@%S*", ""):gsub("%[%w*%]", "")
    for _, mark in ipairs({"%*", "†", "‡", "§", "¶"}) do text = text:gsub(mark, "") end
    text = text:gsub("%s+", " ")
    if not text:find(";") then text = text:gsub(",", ";") end
    text = text:gsub(";? and ", ";")
    for name in (text .. ";"):gmatch("([^;]*);") do
      name = trim(name)
      if suffixes[name] and #names > 0 then
        names[#names] = names[#names] .. ", " .. name
      elseif name ~= "" and not seen[name] then
        seen[name] = true
        names[#names + 1] = name
      end
    end
  end
  local pdfauthor = document:query_selector("script[type='text/x-tex8web-pdfauthor']")[1]
  if pdfauthor then
    add(pdfauthor:get_text())
    pdfauthor:remove_node()
  end
  for _, script in ipairs(document:query_selector("script[type='text/x-tex8web-author']")) do
    if not pdfauthor then add(unmarked_text(script)) end
    script:remove_node()
  end
  -- (tex4ht separates the authors with <br class="and">, or
  -- tex8web-text.tex's mark before each \and; a <br> ends an author's
  -- line, and what follows it, such as an affiliation or an email
  -- address, is left out. revtex writes one element for each author, and
  -- scrreprt's title page and \maketitle the same names twice.)
  for _, author in ipairs(pdfauthor and {} or document:query_selector(".maketitle div.author")) do
    local text, rest = "", false
    for _, node in ipairs(author:get_children()) do
      if dom.has_class(node, "and") or dom.has_class(node, "tex8web-and") then
        add(text)
        text, rest = "", false
      elseif node:is_element() and node:get_element_name() == "br" then
        rest = rest or text:find("%S") ~= nil
      elseif not rest then
        text = text .. unmarked_text(node)
      end
    end
    add(text)
  end
  for _, mark in ipairs(document:query_selector("span.tex8web-and")) do mark:remove_node() end
  return names
end

-- moves tex8web-page.tex's build elements into context, for the later
-- passes: the PDF (context.pdf: TEX8WEB_PDF, set by --pdf, or else \WebPDF's),
-- the page above (context.up: TEX8WEB_UP, from --up, or else \WebUp's), the
-- tab icon (context.icon: TEX8WEB_ICON, from --icon, or else \WebIcon's), the
-- address of the page's folder, ending in / (context.base_url:
-- TEX8WEB_PAGE_URL, from --page-url, or else \WebPageURL's), the font
-- families (context.families), the \WebMathMacros definitions
-- (context.macros), the colors for math (context.colors), the lengths for
-- math (context.lengths: macros.lua), \contentsname as
-- tex4ht writes it (context.contents), and the document's text color
-- (context.text_color) and page color (context.page: darksvg.page). Also
-- gives <html> its classes, as html5.4ht's tag has no hook for them, with
-- those of the page and text colors for css/tex8web.css: tex8web-page-color
-- for a page lighter than its text, tex8web-dark-page for one darker, and
-- tex8web-text-color.
function M.build_data(document, context)
  local element = document:query_selector("script[type='text/x-tex8web-build']")[1]
  local name = document:query_selector("script[type='text/x-tex8web-contents']")[1]
  local colors = document:query_selector("script[type='text/x-tex8web-colors']")[1]
  -- (tex8web-page.tex writes all three in one page; a page without them
  -- was split off by tex4ht, as with a config's \CutAt)
  if not (element and name and colors) then
    error("tex8web makes one page per document; remove \\CutAt or the split option")
  end
  local pdf = os.getenv("TEX8WEB_PDF") or ""
  if pdf == "" then pdf = element:get_attribute("data-pdf") end
  context.pdf = pdf ~= "" and pdf or nil
  local up = os.getenv("TEX8WEB_UP") or ""
  if up == "" then up = element:get_attribute("data-up") end
  context.up = up ~= "" and up or nil
  local icon = os.getenv("TEX8WEB_ICON") or ""
  if icon == "" then icon = element:get_attribute("data-icon") end
  context.icon = icon ~= "" and icon or nil
  local url = os.getenv("TEX8WEB_PAGE_URL") or ""
  if url == "" then url = element:get_attribute("data-page-url") or "" end
  if url ~= "" then
    -- (Open Graph's apps read only a full address. The page is index.html
    -- in its folder, and an address copied from a browser may end in a
    -- query or a heading's #)
    if not url:match("^https?://[^/]") then
      error("the page's address " .. url .. " is not a full address, starting with https://")
    end
    url = url:gsub("[?#].*", "")
    context.base_url = url:match("^(.*/)index%.html$") or url:match("/$") and url or url .. "/"
  end
  local body, roman, sans, mono = (element:get_attribute("data-fonts") or ""):match("(%S+) (%S+) (%S+) (%S+)")
  context.families = {body = body, roman = roman, sans = sans, mono = mono}
  context.textwidth = tonumber(element:get_attribute("data-textwidth"))
  local classes = element:get_attribute("data-classes") or ""
  context.macros = element:get_text()
  element:remove_node()
  context.contents = text_of(name)
  name:remove_node()
  context.colors = colors:get_text()
  -- (the math's lengths: tex8web-page.tex writes them with the colors)
  local lengths = document:query_selector("script[type='text/x-tex8web-lengths']")[1]
  if lengths then
    context.lengths = {registers = {}, units = {em = tonumber(lengths:get_attribute("data-em")),
      ex = tonumber(lengths:get_attribute("data-ex")), pt = tonumber(lengths:get_attribute("data-pt"))}}
    for name, value in lengths:get_text():gmatch("\\(%S+)%s+([-%d.]+);") do
      context.lengths.registers[name] = tonumber(value)
    end
    context.lengths.macros = {}
    for name, body in (lengths:get_attribute("data-macros") or ""):gmatch("\\([%a@]+)=([^;]*);") do
      context.lengths.macros[name] = body
    end
    context.lengths.vary = {}
    for name in (lengths:get_attribute("data-vary") or ""):gmatch("\\(%S+)") do context.lengths.vary[name] = true end
    context.lengths.fill = {}
    for name in (lengths:get_attribute("data-fill") or ""):gmatch("\\(%S+)") do context.lengths.fill[name] = true end
    lengths:remove_node()
  end
  local page, text = colors:get_attribute("data-page") or "", colors:get_attribute("data-text") or ""
  colors:remove_node()
  if text ~= "" then
    context.text_color = text
    classes = classes .. " tex8web-text-color"
  end
  if page ~= "" then
    context.page = darksvg.page(page, context.text_color)
    classes = classes .. (context.page.dark and " tex8web-dark-page" or " tex8web-page-color")
  end
  classes = trim(classes)
  if classes ~= "" then document:query_selector("html")[1]:set_attribute("class", classes) end
  context.authors = authors(document)
end

local function permalink(el, id, context)
  local a = el:create_element("a", {class = "tex8web-permalink", href = "#" .. id,
    ["aria-label"] = label(context, "linkHere")})
  a:add_child_node(a:create_text_node("#"))
  dom.set_children(el, {a, table.unpack(el:get_children())})
end

-- the id of tex4ht's anchor in el (<a id="x1-20001"></a>)
local function anchor(el)
  for _, child in ipairs(el:get_children()) do
    if child:is_element() and child:get_element_name() == "a" and child:get_attribute("id") then
      return child:get_attribute("id")
    end
  end
end

-- a heading's label on a line of its own, as a part's (html4.4ht ends it
-- with a <br />)
local function label_line(head)
  local mark = dom.elements(head)[1]
  if not (mark and mark:get_attribute("class") == "titlemark") then return end
  for _, child in ipairs(dom.elements(mark)) do
    if child:get_element_name() == "br" then return mark end
  end
end

-- a # link before each heading, theorem head, and box title, to its anchor
-- (make4ht later gives headings ids from their titles, and rewrites links
-- to their anchors to use those ids). A part's heading is an h1, as is the
-- document's title (html4.4ht). The # of a label on a line of its own
-- starts that line, in the label's size, also when the label is centered.
function M.permalinks(document, context)
  for _, head in ipairs(document:query_selector(".newtheorem span.head, h1.partHead, h1.likepartHead, h2, h3, h4, h5, h6")) do
    local id = anchor(head)
    if id then permalink(label_line(head) or head, id, context) end
  end
  -- (a box's anchors are in the box, before its title; with a label,
  -- tcolorbox.4ht can make two, and \ref leads to the last)
  for _, title in ipairs(document:query_selector("div.tcolorbox > div.tcolorbox-title")) do
    local id
    for _, child in ipairs(dom.elements(title:get_parent())) do
      if child == title then break end
      id = child:get_attribute("id")
    end
    if id then permalink(title, id, context) end
  end
end

-- an id for each \WebTerm, for the search to link to:
-- term-<text>, without the math, which would show its source. Letters
-- beyond ASCII are kept, as in make4ht's ids for headings.
function M.terms(document)
  local used = {}
  for _, term in ipairs(document:query_selector("span.tex8web-term")) do
    local slug = term:get_text():gsub("\\%(.-\\%)", ""):lower():gsub("[^%w\128-\255]+", "-"):gsub("^%-", ""):gsub("%-$", "")
    local base = slug ~= "" and "term-" .. slug or "term"
    local id, n = base, 1
    while used[id] do
      n = n + 1
      id = base .. "-" .. n
    end
    used[id] = true
    term:set_attribute("id", id)
  end
end

-- line icons for the controls (24 by 24, drawn with css/tex8web.css's
-- stroke)
local icons = {
  up = '<path d="M20.5 12H5.75M12.25 5.5 5.75 12l6.5 6.5"/>',
  contents = '<g fill="currentColor" stroke="none"><circle cx="4.4" cy="6" r="0.95"/>'
    .. '<circle cx="4.4" cy="12" r="0.95"/><circle cx="4.4" cy="18" r="0.95"/></g>'
    .. '<path d="M8.4 6h11.2M8.4 12h11.2M8.4 18h11.2"/>',
  -- (the top of a page, above the letters. The letters are outlines of
  -- Inter SemiBold, under the SIL Open Font License, so that they look the
  -- same in every browser)
  pdf = '<path stroke-width="1.3" d="M13.75 3H8a2 2 0 0 0-2 2V11M13.75 3v4.25H18M13.75 3 18 7.25V11"/>'
    .. '<path fill="currentColor" stroke="none" d="M3.85 21.5H4.99V19.33H6.22C7.7 19.33 8.5 18.44 8.5 17.22C8.5 16 7.71 15.1 6.24 15.1H3.85ZM4.99 18.39V16.06H6.06C6.94 16.06 7.32 16.53 7.32 17.22C7.32 17.9 6.94 18.39 6.07 18.39ZM11.92 21.5C13.87 21.5 15.02 20.29 15.02 18.29C15.02 16.3 13.87 15.1 11.97 15.1H9.76V21.5ZM10.91 20.51V16.09H11.9C13.21 16.09 13.89 16.82 13.89 18.29C13.89 19.77 13.21 20.51 11.87 20.51ZM16.35 21.5H17.5V18.94H20.16V17.99H17.5V16.06H20.45V15.1H16.35Z"/>',
  -- (the sun, with its rays, and the moon: css/tex8web.css shows one by the
  -- theme. The sun's disc, of radius 5.5, and the moon have the same
  -- commands, so that tex8web-page.js reshapes one into the other by moving
  -- each number. The moon is a disc of radius 8 at (12, 12) less one of 6.5
  -- at (17.5, 6.5), moved by (0.6, -0.5) to look centered)
  theme = '<path class="tex8web-sun" d="M17.49 12.35C17.3 15.29 14.83 17.56 11.88 17.5C8.94 17.44 6.56 15.06 6.5 12.12C6.44 9.17 8.71 6.7 11.65 6.51C13.23 6.41 14.77 6.99 15.89 8.11C17.01 9.23 17.59 10.77 17.49 12.35Z"/>'
    .. '<path class="tex8web-sun" d="M20 12L21.9 12M17.66 17.66L19 19M12 20L12 21.9M6.34 17.66L5 19M4 12L2.1 12M6.34 6.34L5 5M12 4L12 2.1M17.66 6.34L19 5"/>'
    .. '<path class="tex8web-moon" d="M20.58 12.01C20.31 16.28 16.72 19.59 12.43 19.5C8.15 19.41 4.69 15.95 4.6 11.67C4.51 7.38 7.82 3.79 12.09 3.52C11.09 5.94 11.65 8.74 13.5 10.6C15.36 12.45 18.16 13.01 20.58 12.01Z"/>',
  -- (Feather's, MIT License; at 80%, as it fills the box, with a
  -- stroke-width that makes it look as heavy as the others)
  github = '<g transform="translate(2.4 3.2) scale(0.8)" stroke-width="1.65"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7'
    .. 'A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0'
    .. 'C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7'
    .. 'A3.37 3.37 0 0 0 9 18.13V22"/></g>',
  search = '<circle cx="10.5" cy="10.5" r="5.75"/><path d="M14.75 14.75 19.5 19.5"/>',
  close = '<path d="M7 7 17 17M17 7 7 17"/>',
}

local function icon(name)
  return '<svg viewBox="0 0 24 24" aria-hidden="true">' .. icons[name] .. '</svg>'
end

local function control(parent, name, attributes)
  local el = parent:create_element(attributes.href and "a" or "button", attributes)
  dom.set_children(el, el:create_template(icon(name)):get_children())
  parent:add_child_node(el)
end

-- a control for a page without tex8web-page.js: a checkbox in a label,
-- which css/tex8web.css reads with :has(). It is hidden with the script,
-- whose button does the same.
local function switch(parent, name, class, title, label)
  local el = parent:create_element("label", {class = "tex8web-control " .. class, title = title})
  -- (autocomplete="off": a box ticked without the script is not restored
  -- on a reload with it, where the switch is hidden)
  el:add_child_node(el:create_element("input", {type = "checkbox", autocomplete = "off",
    ["aria-label"] = label}))
  for _, node in ipairs(el:create_template(icon(name)):get_children()) do el:add_child_node(node) end
  parent:add_child_node(el)
end

-- the number of a tex4ht list's entries of the table of contents:
-- \listoffigures and \listoftables make a div.tableofcontents too, of
-- lofToc and lotToc entries
local function contents_entries(list)
  local count = 0
  for _, entry in ipairs(dom.elements(list)) do
    for _, level in ipairs({"part", "chapter", "appendix", "section", "paragraph"}) do
      if dom.class_matches(entry, "%a*" .. level .. "Toc") then count = count + 1 break end
    end
  end
  return count
end

-- moves tex4ht's table of contents out of the text into a sidebar, which
-- on a narrow screen is a drawer: a popover opened by the contents button.
-- The title is that of the unnumbered heading above the list, or of the
-- box around it if the list is all the box holds, or else \contentsname;
-- the heading or box is removed. Returns the sidebar and its title.
local function contents(document, body, title)
  -- (the list that tex8web-text.tex makes for a document that prints
  -- none, shown with three entries or more, unless --no-contents)
  local generated = document:query_selector("div.tex8web-generated")[1]
  if generated then generated:remove_node() end
  local list
  for _, candidate in ipairs(document:query_selector("div.tableofcontents")) do
    if contents_entries(candidate) > 0 then list = candidate break end
  end
  local made = generated and generated:query_selector("div.tableofcontents")[1]
  local skipped = (os.getenv("TEX8WEB_NO_CONTENTS") or "") ~= ""
  if list and made then
    log:warning("a table of contents was made for a document that prints one")
  elseif list and skipped then
    log:warning("--no-contents has no effect: a table of contents that the document prints is always shown")
  elseif made and not skipped and contents_entries(made) >= 3 then
    list = made
  end
  if not list then return end
  local heading = dom.previous_element(list)
  if heading and dom.class_matches(heading, "like%a*Head") then
    title = text_of(heading)
    heading:remove_node()
  end
  local content = list:get_parent()
  local box = dom.has_class(content, "tcolorbox-content") and content:get_parent()
  if box and #dom.elements(content) == 1 then
    local box_title = box:query_selector(".tcolorbox-title")[1]
    if box_title then title = text_of(box_title) end
    box:remove_node()
  else
    list:remove_node()
  end
  local nav = body:create_element("nav", {id = "tex8web-toc", class = "tex8web-toc",
    popover = "auto", ["aria-labelledby"] = "tex8web-toc-title"})
  -- (the document's title, above the table of contents title, links to the
  -- top)
  local document_title = document:query_selector("title")[1]
  if document_title and trim(document_title:get_text()) ~= "" then
    local a = nav:create_element("a", {class = "tex8web-toc-doctitle", href = "#"})
    a:add_child_node(a:create_text_node(trim(document_title:get_text())))
    nav:add_child_node(a)
  end
  local p = nav:create_element("p", {id = "tex8web-toc-title", class = "tex8web-toc-title"})
  p:add_child_node(p:create_text_node(title))
  nav:add_child_node(p)
  nav:add_child_node(list)
  return nav, title
end

-- copies source next to the page as name, and adds it to the output. It is
-- written here, as mkutils' copy keeps the source's name. The source is
-- read first, as it may be the file written: a \WebIcon{favicon.svg} with
-- the page in the document's directory.
local function copy(context, source, name)
  local path = context.dir .. "/" .. name
  local data = assert(files.read(source))
  local f = assert(io.open(path, "wb"))
  f:write(data)
  f:close()
  Make:add_file(path)
end

-- the search: a button at the end of the controls, and the popover it
-- opens, with the field's row and the results under it. tex8web-page.js
-- does the searching; without it, the button is hidden (css/tex8web.css).
local function search_popover(controls, body, context)
  local open, close = label(context, "openSearch"), label(context, "closeSearch")
  control(controls, "search", {class = "tex8web-control tex8web-search-button", type = "button",
    popovertarget = "tex8web-search", title = open, ["aria-label"] = open,
    ["aria-keyshortcuts"] = "/ Control+K Meta+K"})
  local pop = body:create_element("div", {id = "tex8web-search", class = "tex8web-search",
    popover = "manual", role = "dialog", tabindex = "-1", ["aria-label"] = label(context, "search")})
  local head = pop:create_element("div", {class = "tex8web-search-head"})
  local glass = head:create_element("span", {class = "tex8web-search-glass"})
  dom.set_children(glass, glass:create_template(icon("search")):get_children())
  head:add_child_node(glass)
  head:add_child_node(head:create_element("input", {type = "search", class = "tex8web-search-field",
    placeholder = label(context, "searchPage"), ["aria-label"] = label(context, "searchPage"),
    role = "combobox", ["aria-controls"] = "tex8web-search-results", ["aria-autocomplete"] = "list",
    ["aria-expanded"] = "false", autocomplete = "off", autocapitalize = "off", autocorrect = "off",
    spellcheck = "false"}))
  control(head, "close", {class = "tex8web-control tex8web-search-close", type = "button",
    popovertarget = "tex8web-search", popovertargetaction = "hide", title = close, ["aria-label"] = close})
  pop:add_child_node(head)
  local results = pop:create_element("div", {class = "tex8web-search-body", hidden = "hidden"})
  -- (without a child, LuaXML writes <ol/>, which HTML parses as an open
  -- tag)
  local list = results:create_element("ol", {id = "tex8web-search-results", class = "tex8web-search-results",
    role = "listbox", ["aria-label"] = label(context, "searchResults"), hidden = "hidden"})
  list:add_child_node(list:create_text_node(""))
  results:add_child_node(list)
  local status = results:create_element("p", {class = "tex8web-search-status", role = "status"})
  status:add_child_node(status:create_text_node(""))
  results:add_child_node(status)
  pop:add_child_node(results)
  return pop
end

-- the controls at the top left: the page above (--up, \WebUp), the table of
-- contents (a drawer on a narrow screen; hidden or shown on a wide one),
-- the PDF (--pdf, \WebPDF, copied next to the page), the theme, tex8web's
-- repository, and, on a narrow screen, the section being read, which
-- tex8web-page.js fills in and which also opens the table of contents;
-- then the search button, at the top right. Without tex8web-page.js, a
-- switch hides the column, and another flips the theme. Then the search,
-- the table of contents, and the text in a <main>, which screen readers
-- can jump to.
function M.controls(document, context)
  local body = document:query_selector("body")[1]
  local controls = body:create_element("div", {class = "tex8web-controls"})
  local toc, title = contents(document, body, context.contents)
  if context.up then
    control(controls, "up", {class = "tex8web-control tex8web-up", href = context.up,
      title = label(context, "up"), ["aria-label"] = label(context, "up")})
  end
  if toc then
    control(controls, "contents", {class = "tex8web-control tex8web-contents", type = "button",
      popovertarget = "tex8web-toc", title = title, ["aria-label"] = title})
    switch(controls, "contents", "tex8web-toc-switch", label(context, "hideOrShowContents"),
      label(context, "hideContents"))
  end
  if context.pdf then
    if lfs.attributes(context.pdf) == nil then
      log:warning("no PDF at " .. context.pdf .. "; build it first")
    else
      copy(context, context.pdf, context.input .. ".pdf")
      context.pdf_copy = context.input .. ".pdf"
      control(controls, "pdf", {class = "tex8web-control tex8web-pdf", href = context.input .. ".pdf",
        target = "_blank", title = label(context, "viewAsPdf"), ["aria-label"] = label(context, "viewAsPdf")})
    end
  end
  control(controls, "theme", {class = "tex8web-control tex8web-theme", type = "button",
    title = label(context, "theme"), ["aria-label"] = label(context, "theme")})
  switch(controls, "theme", "tex8web-theme-switch", label(context, "switchTheme"), label(context, "switchTheme"))
  control(controls, "github", {class = "tex8web-control tex8web-repository", href = "https://github.com/justin-w-li/tex8web",
    target = "_blank", title = label(context, "madeWith"), ["aria-label"] = label(context, "madeWith")})
  if toc then
    local where = controls:create_element("button", {class = "tex8web-control tex8web-where",
      type = "button", popovertarget = "tex8web-toc", hidden = "hidden",
      ["aria-describedby"] = "tex8web-toc-title"})
    -- (without a child, LuaXML writes <button/>, which HTML parses as an
    -- open tag)
    where:add_child_node(where:create_text_node(""))
    controls:add_child_node(where)
  end
  local search = search_popover(controls, body, context)
  local main = body:create_element("main")
  dom.set_children(main, body:get_children())
  dom.set_children(body, toc and {controls, search, toc, main} or {controls, search, main})
end

local icon_types = {svg = "image/svg+xml", png = "image/png", ico = "image/x-icon"}

-- the tab icon (--icon, \WebIcon), copied next to the page as favicon.svg,
-- .png, or .ico. Without one, prerender.mjs draws the title's first letter.
function M.icon(document, context)
  if not context.icon then return end
  local extension = (context.icon:match("%.(%w+)$") or ""):lower()
  local type = icon_types[extension]
  if not type then
    error("the tab icon " .. context.icon .. " is not an SVG, PNG, or ICO file")
  end
  if lfs.attributes(context.icon) == nil then
    log:warning("no icon at " .. context.icon)
    return
  end
  copy(context, context.icon, "favicon." .. extension)
  local head = document:query_selector("head")[1]
  head:add_child_node(head:create_element("link", {rel = "icon", href = "favicon." .. extension, type = type}))
end

-- tex4ht's \addcontentsline puts the entry's anchor where it is called
-- (latex.4ht), so an entry added before or after an unnumbered heading
-- links to an empty paragraph beside the heading. Such an entry is moved to
-- the heading. make4ht's sectionid filter names ids from the titles in the
-- order of the .4tc file, and suffixes a repeated title with a number. So
-- an entry before its heading has the plain name, and its anchor is moved
-- to the front of the heading, which then takes that name. Its paragraph
-- goes if nothing is left in it, so that css/tex8web.css sets the heading
-- right under a heading before it. Paragraphs of anchors alone between
-- the two, as memoir's \chapter* writes with hyperref, are passed over. An
-- entry after its heading links to the heading's anchor instead, as does
-- one whose anchor text.lua's heading_lists has moved into the heading,
-- and one after a \phantomsection, whose anchors start the paragraph of
-- text under the heading.
local function unnumbered(el)
  return el and dom.class_matches(el, "like%a*Head") and el:get_element_name():match("^h[1-6]$") and el
end

-- whether only anchors and space come before node in its parent
local function leads(node)
  for _, child in ipairs(node:get_parent():get_children()) do
    if child == node then return true end
    if child:is_element() and not (child:get_element_name() == "a" and dom.is_blank(child))
        or child:is_text() and child:get_text():find("%S") then
      return false
    end
  end
end

-- whether el is a paragraph of anchors alone
local function anchors_only(el)
  if el:get_element_name() ~= "p" or el:get_text():find("%S") then return false end
  for _, child in ipairs(dom.elements(el)) do
    if child:get_element_name() ~= "a" then return false end
  end
  return true
end

function M.toc_targets(document)
  local anchors = {}
  for _, a in ipairs(document:query_selector("a[id]")) do anchors[a:get_attribute("id")] = a end
  for _, link in ipairs(document:query_selector("nav.tex8web-toc div.tableofcontents a")) do
    local target = anchors[(link:get_attribute("href") or ""):match("^#(.+)")]
    local paragraph = target and target:get_parent()
    local blank = paragraph and not paragraph:get_text():find("%S")
    if unnumbered(paragraph) then
      link:set_attribute("href", "#" .. anchor(paragraph))
    elseif paragraph and paragraph:get_element_name() == "p" and (blank or leads(target)) then
      local siblings, before, after = dom.elements(paragraph:get_parent())
      for i, el in ipairs(siblings) do
        if el == paragraph then
          local j = i + 1
          while blank and siblings[j] and anchors_only(siblings[j]) do j = j + 1 end
          before, after = unnumbered(siblings[i - 1]), blank and unnumbered(siblings[j])
          break
        end
      end
      if before then
        link:set_attribute("href", "#" .. anchor(before))
      elseif after then
        target:remove_node()
        after:add_child_node(target, 1)
        if dom.is_blank(paragraph) then paragraph:remove_node() end
      end
    end
  end
end

-- tex4ht puts the anchor of an equation's number right before the display,
-- with the anchors of an alignment's other lines, or, for a block display
-- such as gather, at the end of the paragraph before. The stylesheet tints
-- a display when one of its anchors is the :target. The anchors of \index
-- (dx..., latex.4ht's indexhaddr) also come before text and displays, so
-- they are skipped, and only the others that space alone separates from a
-- display are marked. Anchors that end a paragraph get another class, as a
-- paragraph may hold the anchors of several displays. A display with only
-- such anchors before it in its paragraph is marked too, for the label of
-- a list item that starts with it, which LaTeX sets on a line of its own.
local function is_anchor(node)
  return node:is_element() and node:get_element_name() == "a" and node:get_attribute("id") ~= nil
    and dom.is_blank(node)
end

local function is_index_anchor(node)
  return is_anchor(node) and node:get_attribute("id"):find("^dx") ~= nil
end

-- marks the anchors that end nodes[1..last], ignoring space and comments;
-- returns how many, and the index of the node before them (0 if none)
local function mark_anchors(nodes, last, name)
  local count = 0
  for i = last, 1, -1 do
    local node = nodes[i]
    if is_index_anchor(node) then
      -- (skipped, not marked)
    elseif is_anchor(node) then
      local class = node:get_attribute("class")
      node:set_attribute("class", (class and class .. " " or "") .. name)
      count = count + 1
    elseif node:is_element() or node:is_text() and node:get_text():find("%S") then
      return count, i
    end
  end
  return count, 0
end

-- (an empty display is left before a picture's display with a \tag in a
-- \[ \], so that the tag's anchor comes before the picture's display:
-- tex8web-math.tex. It is removed)
local function empty(element)
  for _, node in ipairs(element:get_children()) do
    if node:is_element() or node:is_text() and node:get_text():find("%S") then return false end
  end
  return true
end

-- (the anchors of a display drawn whole as one picture, with its math and
-- numbers, come after the picture, as tex4ht writes a picture's anchors
-- after it: tex8web-math.tex. They are moved before the display)
local function anchors_before(display)
  local picture, moved = false, {}
  for _, node in ipairs(display:get_children()) do
    if node:is_element() and node:get_element_name() == "img" then
      picture = true
    elseif picture and is_anchor(node) and not is_index_anchor(node) then
      moved[#moved + 1] = node
    end
  end
  for _, node in ipairs(moved) do
    node:remove_node()
    display:get_parent():add_child_node(node, display:find_element_pos())
  end
end

function M.equation_anchors(document)
  for _, display in ipairs(document:query_selector(".mathjax-env, .mathjax-block")) do
    if empty(display) then display:remove_node() goto next end
    anchors_before(display)
    local nodes = display:get_parent():get_children()
    local at
    for i, node in ipairs(nodes) do
      if node == display then at = i break end
    end
    local count, before = mark_anchors(nodes, at - 1, "tex8web-eq-anchor")
    if before == 0 then
      local class = display:get_attribute("class")
      display:set_attribute("class", class .. " tex8web-display-start")
    end
    if count == 0 and before > 0 and nodes[before]:is_element() and nodes[before]:get_element_name() == "p" then
      local inside = nodes[before]:get_children()
      mark_anchors(inside, #inside, "tex8web-eq-anchor-end")
    end
    ::next::
  end
end

-- the picture of a link's preview card, tex8web-preview.png beside the
-- page, from the PDF's first page (js/preview.mjs). Made only when pdftoppm
-- is on the path, with no message otherwise
local function preview(context)
  if not context.pdf or lfs.attributes(context.pdf) == nil then return false end
  local path = context.dir .. "/tex8web-preview.png"
  -- (preview.mjs writes nothing without pdftoppm, and a picture left from
  -- an earlier build would be linked)
  os.remove(path)
  -- (texlua's os.execute returns the exit status, not Lua 5.3's true)
  if os.execute("node " .. files.quote(context.root .. "/js/preview.mjs") .. " "
      .. files.quote(context.pdf) .. " " .. files.quote(path)) ~= 0 then
    log:warning("the picture for link previews failed (js/preview.mjs)")
    return false
  end
  if lfs.attributes(path) == nil then return false end
  Make:add_file(path)
  return true
end

-- the abstract's text, with the math's source, in at most about 200
-- characters, cut at a word if it has spaces
local function abstract_text(document)
  local abstract = document:query_selector(".abstract")[1]
  if not abstract then return end
  local parts = {}
  for _, p in ipairs(abstract:query_selector("p")) do parts[#parts + 1] = p:get_text() end
  local text = trim(table.concat(parts, " "):gsub("\\[()]", ""):gsub("%s+", " "))
  if utf8.len(text) > 200 then
    local cut = text:sub(1, utf8.offset(text, 198) - 1)
    text = (cut:match("^(.*)%s") or cut) .. "…"
  end
  return text
end

local months = {"january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december"}

-- a month's number from its English name, or the name's first three
-- letters or more
local function month(name)
  name = name:lower()
  if #name < 3 then return end
  for i, full in ipairs(months) do
    if full:sub(1, #name) == name then return i end
  end
end

local ordinals = {[""] = true, st = true, nd = true, rd = true, th = true}

-- the date that the title block prints, as YYYY/MM/DD, YYYY/MM, or YYYY,
-- if it is a date in English or in numbers. The AMS classes print a label
-- ("Date:") before it and a period after.
local function citation_date(document)
  local date = document:query_selector(".maketitle .date")[1]
  if not date then return end
  local text = trim(unmarked_text(date):gsub("\u{a0}", " "):gsub("%s+", " ")):gsub("^[^%s:]+: ", ""):gsub("%.$", "")
  local name, year, m, day, suffix
  name, day, suffix, year = text:match("^(%a+)%.? (%d%d?)(%a*),? (%d%d%d%d)$")
  if not name then day, suffix, name, year = text:match("^(%d%d?)(%a*) (%a+)%.?,? (%d%d%d%d)$") end
  if not name then name, year = text:match("^(%a+)%.?,? (%d%d%d%d)$") end
  if name then
    m = month(name)
    if not m or suffix and not ordinals[suffix] then return end
  else
    year, m, day = text:match("^(%d%d%d%d)[-/](%d%d?)[-/](%d%d?)$")
    if not year then year, m = text:match("^(%d%d%d%d)[-/](%d%d?)$") end
    if not year then year = text:match("^%d%d%d%d$") end
    if not year then return end
  end
  m, day = tonumber(m), tonumber(day)
  if m and (m < 1 or m > 12) or day and (day < 1 or day > 31) then return end
  return year .. (m and ("/%02d"):format(m) or "") .. (day and ("/%02d"):format(day) or "")
end

-- og:title (if the title is not empty), og:type, and, from the abstract,
-- if there is one, the description; then the tags that citation managers
-- and Google Scholar read: the title, each author, the date, and the PDF.
-- With the page's address, og:url, and the picture of a link's preview
-- card if one was made. Open Graph asks for full addresses, so without the
-- page's address there are neither, and the PDF's address is relative.
function M.meta_tags(document, context)
  local head = document:query_selector("head")[1]
  local title = document:query_selector("title")[1]
  local function add(attribute, name, content)
    head:add_child_node(head:create_element("meta", {[attribute] = name, content = content}))
  end
  local title_text = title and trim(title:get_text()) or ""
  if title_text ~= "" then add("property", "og:title", title_text) end
  add("property", "og:type", "article")
  local description = abstract_text(document)
  if description and description ~= "" then
    add("name", "description", description)
    add("property", "og:description", description)
  end
  if #context.authors > 0 then add("name", "author", table.concat(context.authors, ", ")) end
  if title_text ~= "" then add("name", "citation_title", title_text) end
  for _, author in ipairs(context.authors) do add("name", "citation_author", author) end
  local date = citation_date(document)
  if date then add("name", "citation_publication_date", date) end
  if context.pdf_copy then add("name", "citation_pdf_url", (context.base_url or "") .. context.pdf_copy) end
  if context.base_url then
    add("property", "og:url", context.base_url)
    if preview(context) then
      add("property", "og:image", context.base_url .. "tex8web-preview.png")
      add("property", "og:image:width", "1200")
      add("property", "og:image:height", "630")
      if title_text ~= "" then add("property", "og:image:alt", title_text) end
      add("name", "twitter:card", "summary_large_image")
    end
  end
end

-- the scripts, and the color-scheme meta tag before the stylesheet link,
-- for a page drawn before the stylesheet applies, such as the next page of
-- a view transition:
-- - tex8web-fonts.js, inline before the stylesheet link: inserts the font
--   preloads, so the fonts are requested as soon as the parser reaches it,
--   and writes the reader's theme into the meta tag. It must stay small: a
--   large script there delays the stylesheet request.
-- - tex8web-head.js (the reader's theme before the page is drawn, the
--   transition from the previous page, and the listeners for the reader's
--   scrolling before the page is styled), a file after the link. Inline
--   before the link, it delayed the stylesheet. A script after the link
--   waits for the stylesheet, so the preloads are not in this file.
-- - an empty deferred script before tex8web-page.js, which gives the
--   event loop one turn between the end of parsing and tex8web-page.js.
--   Without the turn, in WebKit, fonts preloaded during parsing are
--   handled only after tex8web-page.js has laid out the page, and each
--   one's arrival restyles the whole page again.
-- - tex8web-page.js: the controls, the table of contents, the search,
--   previews, the picture viewer, and the fade at an edge, after
--   tex8web-search.js, the search's part that needs no page
-- - for MathJax in the browser: MathJax, and tex8web.js, which configures
--   it from tex8web-config and from whether the page has a table of
--   contents (data-contents). These scripts and tex8web-config are marked
--   data-tex8web-browser, for prerender.mjs to remove.
function M.scripts(document, context)
  local head = document:query_selector("head")[1]
  local function script(attributes)
    local el = head:create_element("script", attributes)
    el:add_child_node(el:create_text_node(""))
    head:add_child_node(el)
  end
  local js = context.root .. "/js/"
  assets.add_script({js .. "tex8web-head.js"}, context.dir .. "/tex8web-head.js")
  -- (the search's part without the page first, which the page script reads)
  assets.add_script({js .. "tex8web-search.js", js .. "tex8web-page.js"}, context.dir .. "/tex8web-page.js")
  local inline = head:create_element("script", {id = "tex8web-fonts"})
  -- (in a CDATA section behind comment marks: the serializer would escape
  -- the <, >, and & of the code, and make4ht's later XML parse needs them
  -- whole)
  local code = inline:create_text_node("*/\n" .. assert(files.read(context.root .. "/js/tex8web-fonts.js")) .. "\n/*")
  code._type = "CDATA"
  inline:add_child_node(inline:create_text_node("/*"))
  inline:add_child_node(code)
  inline:add_child_node(inline:create_text_node("*/"))
  local link = head:query_selector("link[rel='stylesheet']")[1]
  head:add_child_node(head:create_element("meta", {name = "color-scheme", content = "light dark"}),
    link:find_element_pos())
  head:add_child_node(inline, link:find_element_pos())
  script({src = "tex8web-head.js"})
  script({src = "data:text/javascript,", defer = "defer"})
  script({src = "tex8web-page.js", defer = "defer"})
  script({src = "tex8web.js", ["data-tex8web-browser"] = "", ["data-mathjax"] = context.mathjax,
    ["data-contents"] = document:query_selector("#tex8web-toc")[1] and "" or nil})
  script({async = "async", id = "MathJax-script", ["data-tex8web-browser"] = "",
    src = "https://cdn.jsdelivr.net/npm/mathjax@" .. context.mathjax .. "/tex-chtml.js"})
end

return M
