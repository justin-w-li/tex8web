-- darksvg.lua: the colors of a picture's dark copy
local darksvg = require "tex8web.darksvg"

-- the lightness, chroma, and hue of an oklch() color
local function lch(color)
  local l, c, h = color:match("^oklch%((%S+) (%S+) (%S+)%)$")
  check(l, color .. " is not an oklch() color")
  return tonumber(l), tonumber(c), tonumber(h)
end

local function near(actual, expected, what)
  check(math.abs(actual - expected) < 0.002, string.format("%s: %.4f, not %.4f", what, actual, expected))
end

return {
  ["darksvg.color: black is the text's color, and white the page's background"] = function()
    equal(darksvg.color(0, 0, 0, true), "#E3E3E3")
    equal(darksvg.color(0, 0, 0, false), "#E3E3E3")
    equal(darksvg.color(255, 255, 255, true), "#201E1D")
    -- (a white line hides what is behind it too, as tikz-cd's double lines do)
    equal(darksvg.color(255, 255, 255, false), "#201E1D")
  end,

  ["darksvg.color: a fill with 40% white or more is a tint, min(L, 1.24 - L)"] = function()
    -- (blue!10, #E6E6FF: L 0.9325, chroma 0.0337, hue 285.728)
    local l, c, h = lch(darksvg.color(0xE6, 0xE6, 0xFF, true))
    near(l, 1.24 - 0.9325, "blue!10's lightness")
    near(c, 0.0337, "blue!10's chroma")
    near(h, 285.728, "blue!10's hue")
    -- (gray 128 is a tint, at its lightness 0.5999)
    near(lch(darksvg.color(128, 128, 128, true)), 0.5999, "gray 128")
    -- (a gray tint that comes out within 0.03 of the background is the
    -- background; one further off, or one with chroma, is not)
    equal(darksvg.color(0xF8, 0xF8, 0xF8, true), "#201E1D")
    check(darksvg.color(0xF5, 0xF5, 0xF5, true) ~= "#201E1D", "gray 245 is the background")
    check(darksvg.color(0xFF, 0xFF, 0xCC, true) ~= "#201E1D", "yellow!20 is the background")
    -- (a smallest channel under 0.4 * 255 is no tint, nor is a line)
    near(lch(darksvg.color(0xFF, 0xFF, 101, true)), 0.9722, "a yellow fill under 40% white")
    near(lch(darksvg.color(0xE6, 0xE6, 0xFF, false)), 0.9325, "blue!10 as a line")
  end,

  ["darksvg.color: other colors max(L, 1 - L, 0.75), with chroma and hue kept"] = function()
    -- (yellow, L 0.9680; blue, L 0.4520, chroma 0.3132, hue 264.052)
    near(lch(darksvg.color(255, 255, 0, false)), 0.9680, "yellow")
    local l, c, h = lch(darksvg.color(0, 0, 255, false))
    near(l, 0.75, "blue's lightness")
    near(c, 0.3132, "blue's chroma")
    near(h, 264.052, "blue's hue")
    near(lch(darksvg.color(0, 0, 255, true)), 0.75, "a blue fill")
    -- (gray 51, L 0.3211, and gray 17, L 0.1776)
    near(lch(darksvg.color(51, 51, 51, false)), 0.75, "gray 51")
    near(lch(darksvg.color(17, 17, 17, false)), 1 - 0.1776, "gray 17")
  end,

  ["darksvg.color: a large light fill at 0.425, a large dark fill a line, and a large tint a tint"] = function()
    local l, c, h = lch(darksvg.color(255, 255, 0, "large"))
    near(l, 0.425, "yellow's lightness")
    -- (as much of yellow's chroma, 0.2110, as sRGB holds at 0.425)
    near(c, 0.0928, "yellow's chroma")
    near(h, 109.769, "yellow's hue")
    -- (red, L 0.6280, is light; blue, L 0.4520, and dark red, L 0.3999,
    -- whose text is white, take the rule of lines)
    near(lch(darksvg.color(255, 0, 0, "large")), 0.425, "red")
    near(lch(darksvg.color(0, 0, 255, "large")), 0.75, "blue")
    near(lch(darksvg.color(139, 0, 0, "large")), 0.75, "dark red")
    near(lch(darksvg.color(0xE6, 0xE6, 0xFF, "large")), 1.24 - 0.9325, "blue!10")
  end,

  ["darksvg.dark: a fill 1em of 10pt or more both ways is a large fill"] = function()
    -- (at the page's matrix of 2, 1em is 20 units of the picture: 10 of
    -- the paths, in a group that scales by 1)
    local picture = function(path)
      return "<svg width='100pt' height='100pt' viewBox='0 0 100 100'><g id='page1' transform='matrix(2 0 0 2 0 0)'>"
        .. "<g fill='#ff0'><g transform='scale(1)'>" .. path .. "</g></g></svg>"
    end
    local large, fill = darksvg.color(255, 255, 0, "large"), darksvg.color(255, 255, 0, true)
    equal(darksvg.dark(picture("<path d='M0 0H10V10H0Z'/>")):match("<path[^>]*>"), "<path d='M0 0H10V10H0Z' fill='" .. large .. "'/>")
    equal(darksvg.dark(picture("<path d='m1 1h10v10z' fill='#000'/>")):match("<path[^>]*>"),
      "<path d='m1 1h10v10z' fill='" .. darksvg.color(0, 0, 0, "large") .. "'/>")
    equal(darksvg.dark(picture("<rect x='0' y='0' width='10' height='10'/>")):match("<rect[^>]*>"),
      "<rect x='0' y='0' width='10' height='10' fill='" .. large .. "'/>")
    -- (a circle of radius 4.5, from its Bézier curves' points)
    local circle = "<path d='M4.5 0C4.5 2.5 2.5 4.5 0 4.5S-4.5 2.5-4.5 0S-2.5-4.5 0-4.5S4.5-2.5 4.5 0Z'/>"
    equal(darksvg.dark(picture(circle)):match("<path[^>]*>"), circle)
    equal(darksvg.dark(picture("")):match("<g fill='([^']*)'"), fill)
    equal(darksvg.dark(picture("<path d='M0 0H10V9H0Z'/>")):match("<path[^>]*>"), "<path d='M0 0H10V9H0Z'/>")
    equal(darksvg.dark(picture("<path d='M0 0H10V10H0Z' fill='none'/>")):match("<path[^>]*>"), "<path d='M0 0H10V10H0Z' fill='none'/>")
    -- (a fill under half opaque, by its group or itself, shades the page)
    equal(darksvg.dark(picture("<g fill-opacity='0.15'><path d='M0 0H10V10H0Z'/></g>")):match("<path[^>]*>"), "<path d='M0 0H10V10H0Z'/>")
    equal(darksvg.dark(picture("<path d='M0 0H10V10H0Z' opacity='0.4'/>")):match("<path[^>]*>"), "<path d='M0 0H10V10H0Z' opacity='0.4'/>")
    equal(darksvg.dark(picture("<g opacity='0.8'><path d='M0 0H10V10H0Z' fill-opacity='0.7'/></g>")):match("<path[^>]*>"),
      "<path d='M0 0H10V10H0Z' fill-opacity='0.7' fill='" .. large .. "'/>")
    -- (a large glyph, a clip path, or a fading's mask, in a group's fill or
    -- none, keeps the color its use or its picture gives it)
    for _, path in ipairs({"<defs><path id='g0-77' d='M0 0H10V10H0Z'/></defs>", "<clipPath id='c'><path d='M0 0H10V10H0Z'/></clipPath>",
        "<mask id='m'><path d='M0 0H10V10H0Z' fill='#808080'/></mask>"}) do
      equal(darksvg.dark(picture(path)):match("<path[^>]*>"), path:match("<path[^>]*>"):gsub("#808080", darksvg.color(128, 128, 128, true)))
    end
  end,

  ["darksvg.dark: the colors of attributes and styles, the root, and graphics on white"] = function()
    local svg = "<?xml version='1.0' encoding='UTF-8'?>\n"
      .. "<svg version='1.1' width='100pt' height='100pt' viewBox='0 0 100 100'>\n"
      .. "<g fill='#000' stroke='#f00' fill-opacity='0.1'><path d='M0 0' fill='none'/></g>\n"
      .. "<linearGradient id='pgfsh2'><stop offset='0' stop-color=' #fff '/></linearGradient>\n"
      .. "<path style='fill:url(#pgfsh2); stroke:#000' d='M0 0'/><g color='currentColor'/>\n"
      .. "<svg x='0' y='0' width='10' height='10'><image width='10' height='10' fill='#fff' xlink:href='data:,'/></svg>\n"
      .. "</svg>"
    local red = darksvg.color(255, 0, 0, false)
    equal(darksvg.dark(svg), "<?xml version='1.0' encoding='UTF-8'?>\n"
      .. "<svg fill='#E3E3E3' color='#E3E3E3' version='1.1' width='100pt' height='100pt' viewBox='0 0 100 100'>\n"
      .. "<g fill='#E3E3E3' stroke='" .. red .. "' fill-opacity='0.1'><path d='M0 0' fill='none'/></g>\n"
      .. "<linearGradient id='pgfsh2'><stop offset='0' stop-color=' #201E1D '/></linearGradient>\n"
      .. "<path style='fill:url(#pgfsh2); stroke:#E3E3E3' d='M0 0'/><g color='currentColor'/>\n"
      .. "<svg x='0' y='0' width='10' height='10'><rect width='10' height='10' fill='#fff'/>"
      .. "<image width='10' height='10' fill='#fff' xlink:href='data:,'/></svg>\n"
      .. "</svg>")
  end,

  ["darksvg.dark: no copy of a picture drawn for a graphic"] = function()
    -- a 50 by 50 graphic at 10 10 in a picture of 100 by 100, at the page's
    -- matrix of 2, with a group's transform around it and a mark after it
    local picture = function(transform, mark)
      return "<svg width='100pt' height='100pt' viewBox='0 0 100 100'><g id='page1' transform='matrix(2 0 0 2 0 0)'>"
        .. "<g transform='" .. transform .. "'><svg x='5' y='5' width='25' height='25' viewBox='0 0 1 1'><image width='1' height='1'/></svg></g>"
        .. mark .. "</g></svg>"
    end
    check(darksvg.dark(picture("", "<path fill='#000' d='M0 0'/>")), "a graphic beside a path")
    equal(darksvg.dark(picture("scale(1.95)translate(-5,-5)", "")), nil)
    check(darksvg.dark(picture("scale(1.9)translate(-5,-5)", "")), "a graphic over 90% of the picture")
    equal(darksvg.dark(picture("", "<use x='10' y='20' xlink:href='#g1'/>")), nil)
    equal(darksvg.dark(picture("", "<rect x='10' y='10' width='5' height='5'/>")), nil)
    equal(darksvg.dark(picture("", "<path d='M 20,20 L 0 0'/>")), nil)
    equal(darksvg.dark(picture("", "<g transform='translate(0,40)'><path d='M20-20L0 0'/></g>")), nil)
    equal(darksvg.dark(picture("", "<g transform='translate(0,19.5)'><path d='M20.5.5L0 0'/></g>")), nil)
    check(darksvg.dark(picture("", "<clipPath id='c'><path d='M20 20H30V30Z'/></clipPath>")), "a clip path on the graphic")
    check(darksvg.dark("<svg width='100pt' height='100pt' viewBox='0 0 100 100'><g id='page1' transform='matrix(2 0 0 2 0 0)'>"
      .. "<use x='10' y='20' xlink:href='#g1'/><svg x='5' y='5' width='25' height='25' viewBox='0 0 1 1'><image width='1' height='1'/></svg>"
      .. "</g></svg>"), "a glyph drawn before the graphic")
    check(darksvg.dark(picture("", "<rect x='5' y='4.8' width='25' height='0.4'/>")), "a rule along the graphic's edge")
    -- rotated by 90 degrees about 0 0, the graphic lies at -30..-5 and 5..30
    equal(darksvg.dark(picture("rotate(90)", "<use x='-20' y='20' xlink:href='#g1'/>")), nil)
    check(darksvg.dark(picture("rotate(90)", "<use x='20' y='20' xlink:href='#g1'/>")), "a glyph away from the rotated graphic")
    -- rotated by 45 degrees, the graphic is a square on its corner, about 0
    -- 24.7, in a box of -17.7..17.7 by 7.1..42.4
    equal(darksvg.dark(picture("rotate(45)", "<use x='5' y='24' xlink:href='#g1'/>")), nil)
    check(darksvg.dark(picture("rotate(45)", "<use x='10' y='12' xlink:href='#g1'/>")), "a glyph in a corner of the turned graphic's box")
  end,
}
