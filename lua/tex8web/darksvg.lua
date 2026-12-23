-- darksvg.lua: the dark copy of a picture that dvisvgm wrote, which dark
-- mode shows in place of the picture (text.pictures, css/tex8web.css).
-- Each color is changed in oklch, with its chroma and hue kept, as the
-- document's colors are in css/tex8web.css in oklab. Black becomes the text's color, and
-- white the page's background, as white fills and strokes hide what is
-- behind them (tikz-cd's double lines and crossings). A fill or a shading's
-- stop mixed with 40% white or more, whose smallest channel is 40% of 255
-- or more, is a tint. A tint gets the lightness of \colorbox backgrounds,
-- so it stays behind what is drawn on it, and a gray tint that comes out
-- within 0.03 of the background's lightness is the background. Any other
-- fill at least 1em of 10pt high and wide, which can hold text, at least
-- half opaque, and lighter than 0.57, on which black text reads better
-- than white, gets the lightness 0.425, with its hue and as much chroma as
-- sRGB holds: the text, now light, has a contrast of 4.5:1 or more on it,
-- and the fill keeps as much of its color as that allows. Every other
-- color gets the lightness of links, so a light line or dot stays light,
-- and so does a dark fill, as its white text turns dark, and a fill less
-- opaque, which shades the page. Graphics (<image>) and opacities are left
-- as they are, and each graphic is drawn on white.
-- On a page with the document's page color, colors are changed as
-- css/tex8web.css changes the page's, in oklab. The page's color becomes
-- the page in the other mode, so that the box dvisvgm fills with it stays
-- unseen. On a page lighter than its text, white and tints are as far from
-- the page in dark mode as in light mode, or darker. On a page darker than
-- its text, the copy is for light mode: the text's color is as dark as it
-- was light, a large fill and a fill of 0.62 or lighter are as far from
-- the page in light mode as in dark mode, or lighter, as a background is,
-- and every other color, as of text and lines, is at most 0.45, with
-- chroma at most 0.14, as colored text is.
local M = {}

-- the page's text and background in dark mode
local text, background = "#E3E3E3", "#201E1D"

-- the oklab lightness, a, and b of an sRGB color, each channel from 0 to
-- 255 (Björn Ottosson's OKLab)
function M.oklab(r, g, b)
  local function linear(c)
    c = c / 255
    return c <= 0.04045 and c / 12.92 or ((c + 0.055) / 1.055) ^ 2.4
  end
  r, g, b = linear(r), linear(g), linear(b)
  local l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) ^ (1 / 3)
  local m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ^ (1 / 3)
  local s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ^ (1 / 3)
  return 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
end

-- the oklch lightness, chroma, and hue in degrees of an sRGB color
local function oklch(r, g, b)
  local L, A, B = M.oklab(r, g, b)
  return L, math.sqrt(A * A + B * B), math.deg(math.atan(B, A)) % 360
end

-- the channels of a color #rrggbb
function M.rgb(hex)
  return tonumber(hex:sub(2, 3), 16), tonumber(hex:sub(4, 5), 16), tonumber(hex:sub(6, 7), 16)
end

local background_l = oklch(0x20, 0x1E, 0x1D)

-- the linear sRGB channels of the oklab color l, a, b, outside 0 to 1
-- when it is not in sRGB (the inverse of M.oklab)
function M.linear(l, a, b)
  local L = (l + 0.3963377774 * a + 0.2158037573 * b) ^ 3
  local M = (l - 0.1055613458 * a - 0.0638541728 * b) ^ 3
  local S = (l - 0.0894841775 * a - 1.2914855480 * b) ^ 3
  return 4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.7076147010 * S
end

-- whether the oklch color l, c, h is in sRGB
local function inside(l, c, h)
  for _, v in ipairs({M.linear(l, c * math.cos(math.rad(h)), c * math.sin(math.rad(h)))}) do
    if v < -1e-4 or v > 1 + 1e-4 then return false end
  end
  return true
end

local function oklab(l, a, b)
  return string.format("oklab(%.4f %.4f %.4f)", l, a, b)
end

-- the colors of a page with a page color: the page's color and text color
-- as #RRGGBB, the page's lightness (l) and its lightness in the other mode
-- (other), and whether the page is darker than its text (dark). Nil
-- without a page color. Without a text color, a page darker than 0.5 is
-- taken to have white text, set where tex8web does not read it (as in the
-- body), and another page black text.
function M.page(color, textcolor)
  if not color then return nil end
  local l = M.oklab(M.rgb(color))
  textcolor = (textcolor or l < 0.5 and "#FFFFFF" or "#000000"):upper()
  local dark = l < M.oklab(M.rgb(textcolor))
  return {color = color:upper(), text = textcolor, l = l, dark = dark,
    other = dark and math.max(l, 1.24 - l, 0.9) or math.min(l, 1.24 - l, 0.3)}
end

-- the color of r, g, b on page, a page with a page color, in the other mode
local function on_page(r, g, b, fill, page)
  local hex, l, A, B = ("#%02X%02X%02X"):format(r, g, b), M.oklab(r, g, b)
  if hex == page.color then return oklab(page.other, A, B) end
  -- (the chroma of colored text, at most 0.14)
  local k = math.min(1, 0.14 / math.max(math.sqrt(A * A + B * B), 1e-9))
  if page.dark then
    if hex == page.text then return oklab(math.min(l, 1 - l), A, B) end
    if fill == "large" or fill and l >= 0.62 then return oklab(math.max(l, page.other - math.abs(page.l - l)), A, B) end
    return oklab(math.min(l, 0.45), A * k, B * k)
  end
  -- (with a text color, black is a color like the others, as in the CSS's
  -- --tex8web-black)
  if hex == page.text and hex ~= "#000000" or hex == "#000000" and page.text ~= "#000000" then
    return oklab(math.max(l, 1 - l, 0.75), A * k, B * k)
  end
  if r + g + b == 3 * 255 or fill and math.min(r, g, b) >= 0.4 * 255 then
    return oklab(math.min(l, page.other + math.abs(page.l - l)), A, B)
  end
end

-- the dark mode color of r, g, b, from 0 to 255, as a fill (true: a fill
-- or a gradient's stop), a large fill ("large"), or else as a line (a
-- stroke or text), on page (M.page) if the document sets a page color. An
-- oklch color is gamut-mapped by the browser, as the page's oklab(from …)
-- colors are.
function M.color(r, g, b, fill, page)
  local mapped = page and on_page(r, g, b, fill, page)
  if mapped then return mapped end
  if r + g + b == 0 then return text end
  if r + g + b == 3 * 255 then return background end
  local l, c, h = oklch(r, g, b)
  if fill and math.min(r, g, b) >= 0.4 * 255 then
    l = math.min(l, 1.24 - l)
    if c < 0.01 and math.abs(l - background_l) <= 0.03 then return background end
  elseif fill == "large" and l > 0.57 then
    -- (with as much of its chroma as sRGB holds, found by halving: Chrome
    -- clips an oklch color out of sRGB channel by channel, which turns a
    -- dark orange red and changes its lightness)
    l = 0.425
    local lo, hi = 0, c
    for _ = 1, 20 do
      local mid = (lo + hi) / 2
      if inside(l, mid, h) then lo = mid else hi = mid end
    end
    c = lo
  else
    l = math.max(l, 1 - l, 0.75)
  end
  return string.format("oklch(%.4f %.4f %.4f)", l, c, h)
end

-- value with each #rgb and #rrggbb in it mapped, the forms dvisvgm writes.
-- none, currentColor, and url(#…) stay, as no id that pgf or dvisvgm
-- writes is three or six hex digits.
local function colors(value, fill, page)
  return (value:gsub("#(%x+)%f[^%w]", function(hex)
    if #hex == 3 then hex = hex:gsub(".", "%0%0") end
    if #hex ~= 6 then return end
    return M.color(tonumber(hex:sub(1, 2), 16), tonumber(hex:sub(3, 4), 16), tonumber(hex:sub(5, 6), 16), fill, page)
  end))
end

local roles = {fill = "fill", stroke = "line", ["stop-color"] = "fill", color = "line"}

-- a start tag's attributes, with the colors mapped in fill, stroke,
-- stop-color, and color, and in those properties of a style attribute
local function attributes(attrs, page)
  return (attrs:gsub("%f[%w-]([%a-]+)(%s*=%s*)(['\"])(.-)%3", function(name, eq, quote, value)
    if name == "style" then
      value = value:gsub("%f[%w-]([%a-]+)(%s*:%s*)([^;]*)", function(property, colon, v)
        if roles[property] then return property .. colon .. colors(v, roles[property] == "fill", page) end
      end)
    elseif roles[name] then
      value = colors(value, roles[name] == "fill", page)
    else
      return
    end
    return name .. eq .. quote .. value .. quote
  end))
end

-- the product of affine matrices {a, b, c, d, e, f}, as in SVG
local function times(m, n)
  return {m[1] * n[1] + m[3] * n[2], m[2] * n[1] + m[4] * n[2],
    m[1] * n[3] + m[3] * n[4], m[2] * n[3] + m[4] * n[4],
    m[1] * n[5] + m[3] * n[6] + m[5], m[2] * n[5] + m[4] * n[6] + m[6]}
end

-- the matrix of a transform attribute, in the functions dvisvgm writes
local function matrix(transform)
  local m = {1, 0, 0, 1, 0, 0}
  for name, args in transform:gmatch("(%a+)(%b())") do
    local n = {}
    for v in args:gmatch("[-+%d.e]+") do n[#n + 1] = tonumber(v) end
    if name == "matrix" then m = times(m, n)
    elseif name == "translate" then m = times(m, {1, 0, 0, 1, n[1], n[2] or 0})
    elseif name == "scale" then m = times(m, {n[1], 0, 0, n[2] or n[1], 0, 0})
    elseif name == "rotate" then
      local a = math.rad(n[1])
      m = times(m, {math.cos(a), math.sin(a), -math.sin(a), math.cos(a), 0, 0})
    end
  end
  return m
end

local function apply(m, x, y)
  return m[1] * x + m[3] * y + m[5], m[2] * x + m[4] * y + m[6]
end

local function inverse(m)
  local det = m[1] * m[4] - m[2] * m[3]
  return {m[4] / det, -m[2] / det, -m[3] / det, m[1] / det,
    (m[3] * m[6] - m[4] * m[5]) / det, (m[2] * m[5] - m[1] * m[6]) / det}
end

-- whether the picture is drawn for a graphic: one graphic covers 95% of it
-- or more, or a glyph, a rule, or the start of a path lies on a graphic
-- drawn before it, as an overpic's labels and grid do. dvisvgm puts each
-- <image> in an <svg> with its place and size, in a group that turns it
-- for \rotatebox, so a mark is tested in the graphic's coordinates. A mark
-- within one unit of the picture of a graphic's edge, such as a frame
-- around it, is not on it, nor is a clip path, which pgf writes in place
-- (pgfsys-common-svg.def).
local function forGraphic(svg)
  local _, _, width, height = (svg:match("<svg[^>]- viewBox='([^']+)'") or ""):match("^(%S+) (%S+) (%S+) (%S+)$")
  local m, stack, graphics, clip = {1, 0, 0, 1, 0, 0}, {}, {}, false
  for slash, name, attrs in svg:gmatch("<(/?)([%a][%w:-]*)([^>]*)>") do
    local num = function(key) return tonumber(attrs:match("%s" .. key .. "='([-%d.e]+)'")) end
    if name == "clipPath" then
      clip = slash == "" and not attrs:match("/$")
    elseif name == "g" and slash == "/" then
      m = table.remove(stack)
    elseif name == "g" and not attrs:match("/$") then
      stack[#stack + 1] = m
      m = times(m, matrix(attrs:match("transform='([^']*)'") or ""))
    elseif name == "svg" and num("x") and attrs:match("viewBox") then
      local x, y, w, h = num("x"), num("y"), num("width"), num("height")
      local det = math.abs(m[1] * m[4] - m[2] * m[3])
      if det * w * h >= 0.95 * width * height then return true end
      -- (one unit of the picture, in the graphic's units)
      local e = 1 / math.sqrt(det)
      graphics[#graphics + 1] = {inverse(m), x + e, y + e, x + w - e, y + h - e}
    elseif #graphics > 0 and slash == "" and not clip then
      local x, y
      if name == "use" then x, y = num("x"), num("y")
      elseif name == "rect" and num("width") then
        x, y = (num("x") or 0) + num("width") / 2, (num("y") or 0) + num("height") / 2
      elseif name == "path" then
        -- (dvisvgm writes no space before a minus sign or a second point:
        -- M-31.7-46.0, M20.5.5)
        x, y = attrs:match("%sd='%s*M%s*([-+]?%d*%.?%d+)[%s,]*([-+]?%d*%.?%d+)")
        x, y = tonumber(x), tonumber(y)
      end
      if x and y then
        x, y = apply(m, x, y)
        for _, b in ipairs(graphics) do
          local u, v = apply(b[1], x, y)
          if u > b[2] and u < b[4] and v > b[3] and v < b[5] then return true end
        end
      end
    end
  end
  return false
end

-- the width and height, in m, of the box of a rect, or of a path's points
-- with its control points, from the commands dvisvgm writes
local function size(name, attrs, m)
  local num = function(key) return tonumber(attrs:match("%s" .. key .. "='([-%d.e]+)'")) end
  local points = {}
  if name == "rect" then
    local x, y = num("x") or 0, num("y") or 0
    points = {{x, y}, {x + (num("width") or 0), y + (num("height") or 0)}}
  else
    local x, y, x0, y0 = 0, 0, 0, 0
    for command, args in (attrs:match("%sd='([^']*)'") or ""):gmatch("([MLHVCSQTZmlhvcsqtz])([^MLHVCSQTZmlhvcsqtz]*)") do
      local n, relative, C = {}, command:match("%l"), command:upper()
      for v in args:gmatch("[-+]?%d*%.?%d+") do n[#n + 1] = tonumber(v) end
      if C == "Z" then
        x, y = x0, y0
      elseif C == "H" or C == "V" then
        for _, v in ipairs(n) do
          if C == "H" then x = relative and x + v or v else y = relative and y + v or v end
          points[#points + 1] = {x, y}
        end
      else
        local step = ({M = 2, L = 2, T = 2, C = 6, S = 4, Q = 4})[C]
        for i = 1, #n - step + 1, step do
          local bx, by = x, y
          for j = i, i + step - 1, 2 do
            x, y = n[j] + (relative and bx or 0), n[j + 1] + (relative and by or 0)
            points[#points + 1] = {x, y}
          end
          if C == "M" and i == 1 then x0, y0 = x, y end
        end
      end
    end
  end
  local x0, y0, x1, y1 = math.huge, math.huge, -math.huge, -math.huge
  for _, p in ipairs(points) do
    local px, py = apply(m, p[1], p[2])
    x0, y0, x1, y1 = math.min(x0, px), math.min(y0, py), math.max(x1, px), math.max(y1, py)
  end
  return x1 - x0, y1 - y0
end

-- the dark copy of svg, or nil for a picture drawn for a graphic, on page
-- (M.page) if the document sets a page color: on a dark page, the copy is
-- for light mode
function M.dark(svg, page)
  if forGraphic(svg) then return nil end
  -- (1em of 10pt in the picture's units, bp, which tex4ht scales by the
  -- page's matrix: text.pictures)
  local em = 10 * 72 / 72.27 * (tonumber(svg:match("id='page1' transform='matrix%(([-%d.e]+)")) or 1)
  -- (the fill and its opacity set by the groups around a tag, and how many
  -- definitions, such as glyphs, clip paths, and a fading's masks, the tag
  -- is in)
  local m, fill, alpha, stack, defined = {1, 0, 0, 1, 0, 0}, nil, 1, {}, 0
  local opacity = function(attrs)
    return (tonumber(attrs:match("%sfill%-opacity='([^']*)'")) or 1) * (tonumber(attrs:match("%sopacity='([^']*)'")) or 1)
  end
  local definitions = {defs = true, clipPath = true, mask = true, pattern = true}
  svg = svg:gsub("<(/?)([%a][%w:-]*)([^>]*)>", function(slash, name, attrs)
    if slash == "/" then
      if name == "g" then m, fill, alpha = table.unpack(table.remove(stack), 1, 3) end
      if definitions[name] then defined = defined - 1 end
      return
    end
    if definitions[name] and not attrs:match("/$") then defined = defined + 1 end
    local own = attrs:match("%sfill='([^']*)'")
    if name == "g" and not attrs:match("/$") then
      stack[#stack + 1] = {m, fill, alpha}
      m = times(m, matrix(attrs:match("transform='([^']*)'") or ""))
      fill, alpha = own or fill, alpha * opacity(attrs)
    elseif (name == "path" or name == "rect") and defined == 0 and (own or fill or ""):match("^#%x+$")
        and alpha * opacity(attrs) >= 0.5 then
      local w, h = size(name, attrs, m)
      if w >= em and h >= em then
        attrs = attributes(attrs:gsub("%sfill='[^']*'", ""), page)
        return "<" .. name .. attrs:gsub("/?$", " fill='" .. colors(own or fill, "large", page) .. "'%0", 1) .. ">"
      end
    end
    if name ~= "image" then return "<" .. name .. attributes(attrs, page) .. ">" end
    -- (a white plate behind the graphic, whose transparent parts are drawn
    -- for a white page)
    local place = ""
    for _, key in ipairs({"x", "y", "width", "height"}) do
      place = place .. (attrs:match("%s" .. key .. "='[^']*'") or "")
    end
    return "<rect" .. place .. " fill='#fff'/><image" .. attrs .. ">"
  end)
  -- (what has no fill or color is drawn in black, which stays black on a
  -- dark page made light)
  if page and page.dark then return svg end
  return (svg:gsub("<svg ", "<svg fill='" .. text .. "' color='" .. text .. "' ", 1))
end

return M
