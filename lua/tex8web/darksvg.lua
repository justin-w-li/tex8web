-- darksvg.lua: the dark copy of a picture that dvisvgm wrote, which dark
-- mode shows in place of the picture (text.pictures, css/tex8web.css).
-- Each color is changed in oklch, with its chroma and hue kept, as the
-- page's colors are in css/tex8web.css. Black becomes the text's color, and
-- white the page's background, as white fills and strokes hide what is
-- behind them (tikz-cd's double lines and crossings). A fill or a shading's
-- stop mixed with 40% white or more, whose smallest channel is 40% of 255
-- or more, is a tint. A tint gets the lightness of \colorbox backgrounds,
-- so it stays behind what is drawn on it, and a gray tint that comes out
-- within 0.03 of the background's lightness is the background. Every other
-- color gets the lightness of links, so a light line stays light. Graphics
-- (<image>) and opacities are left as they are.
local M = {}

-- the page's text and background in dark mode
local text, background = "#E3E3E3", "#201E1D"

-- the oklch lightness, chroma, and hue in degrees of an sRGB color, each
-- channel from 0 to 255 (Björn Ottosson's OKLab)
local function oklch(r, g, b)
  local function linear(c)
    c = c / 255
    return c <= 0.04045 and c / 12.92 or ((c + 0.055) / 1.055) ^ 2.4
  end
  r, g, b = linear(r), linear(g), linear(b)
  local l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) ^ (1 / 3)
  local m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ^ (1 / 3)
  local s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ^ (1 / 3)
  local L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
  local A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
  local B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  return L, math.sqrt(A * A + B * B), math.deg(math.atan(B, A)) % 360
end

local page = oklch(0x20, 0x1E, 0x1D)

-- the dark mode color of r, g, b, from 0 to 255, as a fill (a fill or a
-- gradient's stop) or else as a line (a stroke or text). An oklch color is
-- gamut-mapped by the browser, as the page's oklch(from …) colors are.
function M.color(r, g, b, fill)
  if r + g + b == 0 then return text end
  if r + g + b == 3 * 255 then return background end
  local l, c, h = oklch(r, g, b)
  if fill and math.min(r, g, b) >= 0.4 * 255 then
    l = math.min(l, 1.24 - l)
    if c < 0.01 and math.abs(l - page) <= 0.03 then return background end
  else
    l = math.max(l, 1 - l, 0.75)
  end
  return string.format("oklch(%.4f %.4f %.4f)", l, c, h)
end

-- value with each #rgb and #rrggbb in it mapped, the forms dvisvgm writes.
-- none, currentColor, and url(#…) stay, as no id that pgf or dvisvgm
-- writes is three or six hex digits.
local function colors(value, fill)
  return (value:gsub("#(%x+)%f[^%w]", function(hex)
    if #hex == 3 then hex = hex:gsub(".", "%0%0") end
    if #hex ~= 6 then return end
    return M.color(tonumber(hex:sub(1, 2), 16), tonumber(hex:sub(3, 4), 16), tonumber(hex:sub(5, 6), 16), fill)
  end))
end

local roles = {fill = "fill", stroke = "line", ["stop-color"] = "fill", color = "line"}

-- a start tag's attributes, with the colors mapped in fill, stroke,
-- stop-color, and color, and in those properties of a style attribute
local function attributes(attrs)
  return (attrs:gsub("%f[%w-]([%a-]+)(%s*=%s*)(['\"])(.-)%3", function(name, eq, quote, value)
    if name == "style" then
      value = value:gsub("%f[%w-]([%a-]+)(%s*:%s*)([^;]*)", function(property, colon, v)
        if roles[property] then return property .. colon .. colors(v, roles[property] == "fill") end
      end)
    elseif roles[name] then
      value = colors(value, roles[name] == "fill")
    else
      return
    end
    return name .. eq .. quote .. value .. quote
  end))
end

-- the share of the picture that its largest graphic covers: dvisvgm puts
-- each <image> in an <svg> with its place and size, in the units of the
-- page's matrix
local function covered(svg)
  local _, _, width, height = (svg:match("<svg[^>]- viewBox='([^']+)'") or ""):match("^(%S+) (%S+) (%S+) (%S+)$")
  local scale = tonumber(svg:match("<g id='page1' transform='matrix%(([%d.]+) 0 0 ")) or 1
  local largest = 0
  for attrs in svg:gmatch("<svg([^>]*)>%s*<image") do
    local w, h = tonumber(attrs:match("width='([%d.]+)'")), tonumber(attrs:match("height='([%d.]+)'"))
    if w and h then largest = math.max(largest, w * h * scale * scale / (width * height)) end
  end
  return largest
end

-- the dark copy of svg, or nil for a picture that one graphic fills (95%
-- or more of its area), whose labels were drawn for the graphic, as with
-- overpic
function M.dark(svg)
  if covered(svg) >= 0.95 then return nil end
  svg = svg:gsub("<([%a][%w:-]*)([^>]*)>", function(name, attrs)
    if name ~= "image" then return "<" .. name .. attributes(attrs) .. ">" end
  end)
  -- (what has no fill or color is drawn in black)
  return (svg:gsub("<svg ", "<svg fill='" .. text .. "' color='" .. text .. "' ", 1))
end

return M
