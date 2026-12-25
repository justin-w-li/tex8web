-- The files a page needs next to it: fonts, the document's pictures and
-- PDF, and tex8web.js; and the stylesheet, with css/tex8web.css, the font
-- rules, and tex4ht's colors adjusted for dark mode. Each file is listed
-- with tex4ht's output files, so make4ht -d copies it too.
local darksvg = require "tex8web.darksvg"
local dom = require "tex8web.dom"
local files = require "tex8web.files"
local mime = require "mime"
local prerender = require "tex8web.prerender"

local log = logging.new("tex8web")

local M = {}

local fonts = {
  "lmroman10-regular.woff2",
  "lmroman10-bold.woff2",
  "lmroman10-italic.woff2",
  "lmroman10-bolditalic.woff2",
  "lmmono10-regular.woff2",
}

-- Latin Modern Sans, copied only for a page with sans-serif text
local sans_fonts = {
  "lmsans10-regular.woff2",
  "lmsans10-bold.woff2",
  "lmsans10-oblique.woff2",
  "lmsans10-boldoblique.woff2",
}

-- Latin Modern's math glyphs at the code points of MathJax's TeX font, and
-- those of its fonts of scripts at the code points of mathjax-modern
local math_fonts = {
  "mjx-lm-c.woff2", "mjx-lm-cb.woff2", "mjx-lm-so.woff2", "mjx-lm-lo.woff2", "mjx-lm-s3.woff2", "mjx-lm-s4.woff2",
}
for _, family in ipairs({"mi", "r", "sy"}) do
  for size = 5, 8 do table.insert(math_fonts, "mjx-lm-" .. family .. size .. ".woff2") end
end

local shapes = {"regular", "bold", "italic", "bolditalic"}

local function gyre(name, families, classes)
  local files = {}
  for _, shape in ipairs(shapes) do files[shape] = "texgyre" .. name .. "-" .. shape end
  return {name = "TeX Gyre " .. name:gsub("^%l", string.upper), families = families,
    classes = classes or families, files = files}
end

-- the TeX Live fonts a page shows for the fonts a document may set its
-- text in: TeX Gyre's equivalents of Times (times, mathptmx, txfonts,
-- newtx), Palatino (palatino, mathpazo, pxfonts, newpx), Helvetica
-- (helvet), Courier, and the other standard PostScript fonts (also
-- fouriernc's fnc), with TeX Gyre's packages; and XCharter for Charter
-- (charter, XCharter). Each has its name, the font families it is shown
-- for, how tex4ht's classes for it start or continue (ptmri7t-, ec-qtmr-10,
-- ntx-Italic-tlf-t1-), from the fonts' file names, and its files.
local known = {
  gyre("termes", {"ptm", "qtm", "txr", "ntxtlf", "ntxlf", "ntxosf", "ntxtosf"},
    {"ptm", "qtm", "txr", "txb", "txi", "ntx-"}),
  gyre("pagella", {"ppl", "pplx", "pplj", "qpl", "pxr", "zpltlf", "zpllf", "zplosf", "zpltosf"},
    {"ppl", "qpl", "pxr", "pxb", "pxi", "zpl-"}),
  gyre("heros", {"phv", "qhv"}),
  gyre("cursor", {"pcr", "qcr"}),
  gyre("bonum", {"pbk", "qbk"}),
  gyre("schola", {"pnc", "qcs", "fnc"}, {"pnc", "qcs"}),
  gyre("adventor", {"pag", "qag"}),
  {name = "XCharter", families = {"bch", "XCharter-TLF", "XCharter-LF", "XCharter-OsF", "XCharter-TOsF"},
    classes = {"bch", "XCharter"}, files = {regular = "XCharter-Roman", bold = "XCharter-Bold",
    italic = "XCharter-Italic", bolditalic = "XCharter-BoldItalic"}},
}
local by_family = {}
for _, font in ipairs(known) do
  for _, family in ipairs(font.families) do by_family[family] = font end
end
-- (the classes of Latin Modern's and Computer Modern's roman, for \textrm
-- and \textbf in a document whose text is in another role)
local roman_classes = {"-lmr", "-lmb", "-lmcsc", "cmr", "cmbx", "cmti", "cmsl", "cmcsc", "ecrm", "ecbx",
  "ecti", "ecsl", "eccc"}

local function installed(font)
  local file = font.files.regular .. ".otf"
  if kpse.find_file(file, "opentype fonts") then return true end
  log:warning(file .. " not found in TeX Live: the page shows Latin Modern for " .. font.name)
end

-- whether class starts with one of starts or has it after a hyphen, as in
-- selector
local function matches(class, starts)
  for _, start in ipairs(starts) do
    start = start:gsub("^%-", ""):gsub("%-", "%%-")
    if class:find("^" .. start) or class:find("%-" .. start) then return true end
  end
end

-- the page's fonts (from known) for roman, sans-serif, and typewriter text,
-- where the document's family (from tex8web-page.tex's build element) has
-- one; the role the text itself is in (\familydefault); and the other known
-- fonts whose classes the page has, from a family chosen in the text
-- (\fontfamily)
local function roles_of(context, document)
  local families = context.families or {}
  local roles = {body = "roman", others = {}}
  local chosen = {}
  for _, role in ipairs({"mono", "sans", "roman"}) do
    if families[role] and families[role] == families.body then roles.body = role end
    local font = by_family[families[role] or ""]
    if font and installed(font) then roles[role] = font end
    if font then chosen[font] = true end
  end
  local classes = {}
  document:traverse_elements(function(el)
    for class in (el:get_attribute("class") or ""):gmatch("%S+") do
      if dom.is_font_class(class) then classes[#classes + 1] = class end
    end
  end)
  for _, font in ipairs(known) do
    if not chosen[font] then
      for _, class in ipairs(classes) do
        if matches(class, font.classes) then
          if installed(font) then roles.others[#roles.others + 1] = font end
          break
        end
      end
    end
  end
  return roles, classes
end

-- the fonts in roles: roman, sans, and mono, then the others
local function fonts_of(roles)
  local list = {}
  for _, role in ipairs({"roman", "sans", "mono"}) do list[#list + 1] = roles[role] end
  for _, font in ipairs(roles.others) do list[#list + 1] = font end
  return list
end

-- a CSS selector of the classes that start with one of starts or have it
-- after a hyphen
local function selector(starts)
  local each = {}
  for _, start in ipairs(starts) do
    each[#each + 1] = ('[class^="%s"], [class*="-%s"]'):format(start:gsub("^%-", ""), start:gsub("^%-", ""))
  end
  return table.concat(each, ", ")
end

-- for each face of the fonts in known, by its file, a font of U+2009 and
-- U+202F, blank and a sixth of an em wide, with the face's heights: TeX's
-- thin space in a font whose quad is an em, as in TeX Gyre and XCharter
-- (TeX Gyre Cursor's own TFM files have a quad of 1.2em)
-- (fonts/make-thin-spaces.py)
local thin_spaces = {
  ["texgyretermes-regular"] = "data:font/woff2;base64,d09GMgABAAAAAAFYAAoAAAAAAqAAAAERAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgPgxwh2rCLxSOzqRmLzmhXqQdBvNHAiNrief57s37ZmZ7wcVQsHSQGOZ4xZwgLEo+aCiX2zanERr3ISJWskcRbx5fdXxFaFmQsPkCV9//AFoSG+C7TH8RTOvk+IYZZlpLJA7IIgwTzjIJBHIbU3B4o04zOjVFq13oaczfwHND6DQC+/N47gcYfy/gBKGgYotKSpkLSN+jNAngeV0BQAV9BA09QAOBlkxIAgTh/ucrzVRW6CGIX8s3PCGCqoBwPP+NUO34JwIAKFA7EFRNQAEAQHMFgzhAAoqBAyptJC5pZV7Mvbw2v/+thBMU3eVkLNo/qUJ0a/x8n0YJ3HqDFbjsCpUGMOhhfaDRecwKJ0o=",
  ["texgyretermes-bold"] = "data:font/woff2;base64,d09GMgABAAAAAAFYAAoAAAAAAqAAAAEPAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgt4Q7S8GyJt9WqHlXABfTEpAyIR//x9Oue9m6TLsmFpWbUgBS8VbNMCF7AIBQ32A8bi/86evmXWH0Y2y2zY0Asl6c51EgTWv3l8p/8VJHa+wNUn4OC+To5vmGGmtUTigCzCMOEsk0AgtzEFhzfqNKNTU1Qfwkgx/wbPDXCxyNbvd9XRw2SApb/1uAA0dOwQSal1CcYerUnMh+dNZ9MEAB2MERRGgAKBSpZJAgTh4afz13Ve6PsB//fCEyLoGghHD7NGH5gvAgBo0AcQdCWgAQCgPDEg9kFAM7FPpBbFFVfmzZqXd9749Vb0BEV3ORmL9k+qEAdd0Y8KdXTDol5bVpEKfFifUPOZsocQAAA=",
  ["texgyretermes-italic"] = "data:font/woff2;base64,d09GMgABAAAAAAFQAAoAAAAAAqAAAAEGAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgrg54E+sph7So2HEU34TeyWUg4qF7c97uXkrpGKodJBTSqo0sHPTDHGBCX902kG6oL/GtyS9DBRERxTeIExWshPSd7ocXuHp5Brivk+MD4E3fIgvIIgws8CyTQCC3MYfDK3aa0akpWh2Enkb8Du5bsDOKc98ftVcXhgJgbAfBDiioWFAFC5pdDGmiNImuI57X/+svAKhgCEFDD9BAoCXjJAGCcH31peSbR+pyAL/HhSdEUBUQVhf+f6gDuk4EAFCgDkBQNQEFAADNmYBYRkAxbFmVNir2bJV5MeXhmaGfLicotstpLPo/qUJcFNQbcuJZNyziyWYqEocObP0jap7JHAkBAAAA",
  ["texgyretermes-bolditalic"] = "data:font/woff2;base64,d09GMgABAAAAAAFYAAoAAAAAAqAAAAEQAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgPgxvDOiaDCunCDqvWGPIQfhSUbF8xaeTjnjqvuw3M3tftri0mGBAAhi6wFKeG0jzAWO5urZxwjcL+FHCz1Gp+InAg9mQrtP48gWuvv8BRCXmw6RvAe4XwLdOjm+YYaa1ROKALMIw4SyTQCC3MQWHN+o0o1NTtNoFPY35G7hrCM4jsbfUf4oGA4x/FuIMUFCxxZJS5QL0PUqTAJ73CQAq6CNo6AEaCLRkQhIgCLePX6UaHwL82sMTIqgKCKeHvw7Ujn8iAIACtQNB1QQUAAA0NxDEAQgoBg5Y2khc6TIv5u5f6y94Xwo5QdFdTsai/ZMqhEvtE3jVCuLS6S3EaZMr1YTJCOtDtdZtkjswAQA=",
  ["texgyrepagella-regular"] = "data:font/woff2;base64,d09GMgABAAAAAAFIAAoAAAAAAqAAAAD/AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwJALgps9xQNk5e/4dEYmr2l23ieb79238wsIp44JNFKKHhJRLH6Q2ob2VCofGvnl8nEZv1l/G0TuiBJIiYFkl880g3pO41PJ8cBYKZ9kR3IAj1YYIFnmaQ33LHDq0iURx62aHUUDDTiO+xmhO5g0sli29DOiw4w9W8FB6CgYkUVrGiOMKaJUoN9j/Xe8GECgArGEDQMAA0EWjJNEiAID4ffeeNvoq6/EvF7YQdBBFUBoRexjuh7EQAA4oTcIU1AAQBAcy0g1hFQjFtXpU2KY3sqry7m3H7iyUXkCxSscjEV851UI23wiB8QsU9FNbAPU5AAO3Oq559BdnTBohAAAA==",
  ["texgyrepagella-bold"] = "data:font/woff2;base64,d09GMgABAAAAAAFIAAoAAAAAAqAAAAEBAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwJALgbshvqGhbkbh0UZCqZg/GIyiXhovzbv7yImkSRaCQUP3aJYvZDa0bgGHsG6+TQtt4y/bfnPqUiS0lPxUPUMpG++/MeffuN4ww03/RaZB7JBBxvnAbdN1htOObyKRHnkYYtaOlGXSmhLwEGDFvqwMfryN4vXfQnQ/zfyi1XQoGBSEQtXa+i2aGr4P+i99u0EAAV0I6joAlQQqMkASYAgnO3/tzzip7fM3BBeqYWECIoGhF6SpcM/EQCAxB1yJ1QBDQAAqn0BMYOARo8ZRWqfWLfsxY1hhw8MfReOCxRZ5Xgq6jupQjkoqGfk4EHTTXBvMQXBlk09f46qazBbwg==",
  ["texgyrepagella-italic"] = "data:font/woff2;base64,d09GMgABAAAAAAFMAAoAAAAAAqAAAAEDAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwJAnge2rWK9YWH+x8cyFgVTBhzE83z7tfv+zCLikSRaCQUPBSJRrHE2EkrbyIaCpa9uO5he2kp8q1eGCiIiimJI1eKR7hlI32lvHG+44abfIvNANuhg4zzgtsl6wymHV5EojzxsUUs/6qiEdgWcNuhCsTu98//J2r0GGLubMmyBBgVzili42saARVPD2xZ6r/fXWwBQwACCig6ggkBNRkkCBOHi4/3bSd9DZfFBhC/qIiGCogGhl2Tp07YiAACJO+ROqAIaAABUJwJiEQGNQYuK1GGxY8OLGxPOXnjtMOICRVY5nor6TqpQFrrMO4rgRVF18GxwCcG+PT1/g7KtcVPAAAA=",
  ["texgyrepagella-bolditalic"] = "data:font/woff2;base64,d09GMgABAAAAAAFIAAoAAAAAAqAAAAEBAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwJALgbshvqGac5xsYyxMVcExhdXlJOIqDHd+/8CgawCtBWmbFQlkI1TsTayGV9UUXauPFyOd8/p+4QWSpKInuGh2pM7kL75jz+tk+MAMNO+yA5kgR4ssMCzTNIb7tjhVSTKIw9btNpPhjTiO2AXI3Todg/m2n+XzQcXABNfMz/YBQUVi6pgUbOHYU2UGhzAeq93LwFABcMIGoYADQRaMkESIAi33UXvt60rjwCf3IEggqqA0ItY+wyIAAAQJ+QOaQIKAACacwGxgoBixIoqbUzs21Z5dTHt8lU/PGVeoGCVi6mY76QaccgXfJCMXjXdRC+WpBA6cqjn70l1DclmEA==",
  ["texgyreheros-regular"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAELAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgrgbshniHRLXZrjqDqSU0IIyvtYYuEs8/7dfOnTe7i4hFkmilaiJVrRsjMUHkl4b9zn+lLPMNm9W2CV0oSaIMhnVV/u8Ink1fBYna/wBgEhtr+hueTo5vmGGmtUTigCzCMOEsk0AgtzEFhzfqNKNTU/QawkhnPgX3DTmZhdn/+/feoAMsPLAVJ6ChsKEkpd0pxh6tSQDP+30pACgwRtAxAnQQ6Mk8SYAgXP+c3LJ3pra7CH/XT/GECEoDYW/4IDXwTwQA0KAGEJQuoAEAoLsTENsIaCa2lfRZceaozJslL+/c9osBJyi6y8lYtH9ShTLRZn2hAN5lRQNvOi8iuHQR1r+iZKm8QREAAA==",
  ["texgyreheros-bold"] = "data:font/woff2;base64,d09GMgABAAAAAAFMAAoAAAAAAqAAAAEEAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgngVO2XSivnSJ1OCCx+DiX6d4nlq693c3oZQqUaWqJgyK8QHhq42TSJTHE8kZd9bOLwPLeMNmta3oQkkSMcyLkvSD9C1neJ0c3zDDTGuJxAFZhGHCWSaBQG5jCg5v1GlGp6ZotUsGGvMxeGzgeAZ29fVvP7sjfSmA+e+VTRyDgop1VVLanGDoUZpE38PzJm/yKwCoYIigYQBoINCSOZIAQbj6U1+W7q6pW12E/6vHeEIEVQFhd/RQO/peBABQoHYgqJqAAgCA5lZAbCGgmLKlSpsRpw7LvFj09M7jNgNOUHSXk7Fo/6QKZaLD+UIBvMuKBt50XkRw4Tysf0bJUnmDIgA=",
  ["texgyreheros-italic"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAEKAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgpsY+rQDQtzV0ewxCjDQX6BpeEpnocu8/2ZuUspFUOlarRSgCpY1UMM2lmyYmu/818py3zDZrVtggslSZRhXpT/iwe1IyBHfTVW3zQ8nRzfMMNMa4nEAVmEYcJZJoFAbmMKDm/UaUanpmi1iwYa8xG4aeBwCmb5+b/9bicdYPaWdRyCgopVVVLaHGHoUZpE38Pzxm+cAKCCIYKGAaCBQEtmSAIE4fLP3II7WTeGCP8Xj/CECKoCwvb7B6kdfS8CAChQOxBUTUABAEBzLSA2EFBM2FClTYlj+2VezHv85LE/DDhB0V1OxqL9kyqUhQ7rBwXwqag6+DB4EcGZ07D+CWVb402KAAAAAA==",
  ["texgyreheros-bolditalic"] = "data:font/woff2;base64,d09GMgABAAAAAAFQAAoAAAAAAqAAAAEJAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgrgp4MjSeQ6LafKKGmoC3q391utiIomWr3tlPJJWiRIVoEQZ1SkG27yQS6zhhwDJ4bv1b4VtwZo9IOihHlQxP/vtCJsD0dznD6+T4hhlmWkskDsgiDBPOMgkEchtTcHijTjM6NUWvMYGJznwJHhqA04VzoXrX/q0NAoC1L2UbcAoaCptKUtqdYerRmsQPnvdxAoACUwQdE0AHgZ6skgQIws3frrvSX7F2ngDg5+YlnhBBaSDsDwdq5J8IAKBBjSAoXUADAEB3LyB2ENDM7CjpC3HuuMybDY9v8cbXOHBOUHSXk7Fo/6QKwSS24T7FAo43mVzD8arjC8UcVy7D+kEsNav4BpgA",
  ["texgyrecursor-regular"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAELAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgt4w2jyKzhyrQ2mwypIePo7J2eJ5/nWfvftDOqN8yNJtJLEEqHTxepv5EYpGtlQENdtCl7PntPvE41RQUREgcXD3SQzsL5KBjL/8acLgVQnxwfAm75FFpBFGFjgWSaBQG5jDodX7DSjU1PU0qYelbgLtlrQGcDS1PT32uxBT4CBuxHogAYF04pgWrWAXlU0TeIf8bznnxMAFNCLoKIHUEGgJkMkAYKwPXl772NelblTwot38YQIigaE2YMvKC3/RAAADZQWBEUV0AAAoNoUEHMIaPSZU6QOiEXzZd4YdXTJspuTxAmK7XIai/5PqlAeKuYGJbg0TBtcOEJDsGLZ1h+j7lvCpQgAAA==",
  ["texgyrecursor-bold"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAENAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgvsYDh+Q6TOpl06oQrHX2rD9xonjef57tP7Zib7SsFQMJiA1LDHN7KyFPtBS/n7cz/KBrZ7gIsSHkhUNwihKqzW4IH01Q0vcPXyD3C/p7/x/+nk+IYZZlpLJA7IIgwTzjIJBHIbU3B4o04zOjVFq13S05h/gGcDdBnh+meLfaIvwPhBuEAoqNiiklLmCul7lCbxGp73mwgAKugjaOgBGgi0ZEISIAiP/bdIc0UPIcSffXhCBFUB4XT+/6Ha8VoEAFCgdiComoACAIDmDoM4QAKKgQMqbSRu9DIv5t7eizu4ihROUHSXk7Fo/6QK0a5wC1wKKbCrNUZgM0tkCsBkhPWhQuXQS6woAQ==",
  ["texgyrecursor-italic"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAELAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgt4w2jyKzhyrQ2mwypIePo7J2eJ5/nWfvftDOqN8yNJtJLEEqHTxepv5EYpGtlQENdtCl7PntPvE41RQUREgcXD3SQzsL5KBjL/8acLgVQnxwfAm75FFpBFGFjgWSaBQG5jDodX7DSjU1PU0qYelbgLtlrQGcDS1PT32uxBT4CBuxHogAYF04pgWrWAXlU0TeIf8bznnxMAFNCLoKIHUEGgJkMkAYKwPXl772NelblTwot38YQIigaE2YMvKC3/RAAADZQWBEUV0AAAoNoUEHMIaPSZU6QOiEXzZd4YdXTJspuTxAmK7XIai/5PqlAeKuYGJbg0TBtcOEJDsGLZ1h+j7lvCpQgAAA==",
  ["texgyrecursor-bolditalic"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAELAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgrgbshnhDpE53Oh5tXiPQQA1aq8AWiShauerdyfsCLhKFxD3CoHQU8hXKRXLGMXXztwXaPVhjCgcyxsYuQG8niCps8RA2pO/0tf4HEJWok+MbZphpLZE4IIswTDjLJBDIbUzB4Y06zejUFNWHYKSY/4K3hsBlRtp/tX5oWID5qxAuABo6jrCklHgEjD1akwCed3tuCQA6GCMojAAFApUsSAIE4eV67G6cU3zXAcCf5o4nRNA1EB6u7yfQB/6JAAAa9AEEXQloAAAozyCIO0BAM3EHS83EE7HMm7X3j3iz1zjgJyi6y8lYtH9ShWAS29hWsQA3yeQa3KjjC8U4hRzWO2KpWcU3wAQAAA==",
  ["texgyrebonum-regular"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAENAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgrgZsYxj6IaLZKJ19P8ZS9NS0Y7LGTiP+a9n6zXxyclsoFDJkG4XGKMof1uHcSdajyBDa3H06o5cKOSCjJwwANw8krL18gatvBAdUfPk/7auT4xtmmGktkTggizBMOMskEMhtTMHhjTrN6NQU1cdoRjGfALcNGBYGm/tfVQfO3gFYel4bBqChY5tISi1HMOvRmsQ/eN706QQAHcwiKMwACgQqWSIJEITLw9ePbI2RvYB3vwmeEEHXQDhY/Xyjj/wTAQA06CMIuhLQAABQThgQexDQzNkjUgvimF3mzaqnl+ZPvqbUExTd5WQs2j+pQm6NX+LTKKlbb7BSl12h0lAuJ6xPNTqPWeEkBA==",
  ["texgyrebonum-bold"] = "data:font/woff2;base64,d09GMgABAAAAAAFQAAoAAAAAAqAAAAEGAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgngeZm5eWVxQ/W1kU8URQVkVEDd3e/1NakbVYxoNCqdIcEylRSBTCgY8kwqDj/85+CTbD+pbRtgm9UJJ01xnmUV3x/BekvU6Ob5hhprVE4oAswjDhLJNAILcxBYc36jSjU1O02gtaY94huG5gewTHs49/aR9rxh4AjH1PxTYoqJhXJaXNDgY9SpPoh+d1b/dHAFDBIIKGAUADgZaMkQQIwsXn+030/l1duhfh7/yrgydEUBUQ1gbvL7VHvwgAoEDtgaBqAgoAAJorAbGEgGLIkiptRBzZLPNi0u0zT/iYcYKiu5yMRfsnVSgPOoI3lMGzppvgyZIUBKdOwvo7VL2GZFMEAAAA",
  ["texgyrebonum-italic"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAEMAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgrgd4Qwv1w/LkqFHXURFd1fK03MJ+8Meio+N5vnvzvpnZ3mwpJxRsFJAYVgxSVckHDe39n7sS/u9oHCk8kIgGXgLy2OcDpG++wNU3wHfZ/vzHny4EO50c3zDDTGuJxAFZhGHCWSaBQG5jCg5v1GlGp6ZotUt6GvMP8NgAziO1fj/5Pln9H2DyuxhngIKKLZaUimug71GaxAU8r0sAUEEfQUMP0ECgJROSAEF4+FSq8SHAnzc8IYKqgHC6+g9qx4UIAKBA7UBQNQEFAADNLQRxAAKKgQOWNhI3TJkXc0/P9Re/K/QERXc5GYv2T6oQLrVP7FUrqEunt1CnTa5UUw47rE/UWrdJ7sAEAA==",
  ["texgyrebonum-bolditalic"] = "data:font/woff2;base64,d09GMgABAAAAAAFMAAoAAAAAAqAAAAEFAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgacshtFXZ6JvGhDvuX6XUg4jSh+r5t99xJKqRJVqgRhUCjZJUgZoVA2km9c7L3920RBqBeaKkjdsBs2MzM2IRe//IL0TXzAg/yfhtLJ8Q0zzLSWSByQRRgmnGUSCOQ2puDwRp1mdGqKXkMY6cx/wXMD5wuwm29/65PDTQCWr82Hc9BQ2FaS0u4CY4/WJGbgeVPTBQAFxgg6RoAOAj1ZIgkQhPunHx2Mf/O1N0X4vzueEEFpIBz+idTAjAgAoEENIChdQAMAQPcoIPYQ0MzZU9IXxKXTMm9WvXzwum8mnKDoLidj0f5JFcpGl/ONEvhQNQO8m6KM4MZ1WP+KiqOLFkU=",
  ["texgyreschola-regular"] = "data:font/woff2;base64,d09GMgABAAAAAAFQAAoAAAAAAqAAAAEIAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgd4MoyeQ6JTtUdJiHTq9wVm1bCLRPT8Yc7+/y6ldAyVqgEJhbRqInrC4ZCepYOfuu3wVFbi6ZYuvwwVREQULR7Y/EeGzBe4+j4AxN+XM4fTOjm+YYaZ1hKJA7IIw4SzTAKB3MYUHN6o04xOTVH9Oxko5q/gtoGjaVh5P9WdIQPM/C/94wg0dKzpktJyjAmP1iTG4HmjRgsAOphAUBgACgQqmSUJEITzz7fyoqd0MxG+fIgnRNA1EHaGGf2bMREAQIP+DYKuBDQAAJQbAbGJgGbSpi41LU4clHmz4O6R3x4DJyi6y8lYtH9ShXLQZ15QgEdNN8GDxRUE587C+ntUXYPblAAA",
  ["texgyreschola-bold"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAEKAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgpsY+rQRViYMwdgEZsXGN8m1k3i+f/G2n0zf8VQj6SNRDgdWiRb7LS+EQ1N//7m32UF1D2wxhQOZIwNLCt5YHHz3xcyiZCmdXJ8wwwzrSUSB2QRhglnmQQCuY0pOLxRpxmdmqL6WzJQzJ/ATQN0MQF96+VbdfwgDzDbU79wAaGhYweVlDKXkKFHaxL/4Hmrf7UAoIMhgsIAUCBQyYwkQBCW18+3keKR6f6MEK/2T3hCBF0D4fjhC+pv/BMBADTobyDoSkADAEC5gkHsQwKakX1UaiKWtDJv1tzdF3dwFSmcoOguJ2PR/kkVol3hFrgUUmBXa4zAZpbIFIDJCOtDhcqhl1hRAgAAAA==",
  ["texgyreschola-italic"] = "data:font/woff2;base64,d09GMgABAAAAAAFYAAoAAAAAAqAAAAEQAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgvgzYxlSuuw2ROKWy5gaYsfInfAi07fKNSDz///fmPu/eaamNBkOlakBiGKzIWUHPFxtrmydvyXIharNkQ1M5dDDG2BwzAXlge+YLclq/wLHX64c7Pl8NcFCGLwED9/OfCKEAvnVyfAC86VtkAVmEgQWeZRII5DbmcHjFTjM6NUXXlMw08Q94bQHrFTn6+/4qAWz3QVgDBgonTHDCuwZzLUaT2CCe9wsACswRNGaABoFOtkkCBOHht5KuzgX8MzwhgjJAuPoYNbEhAgAYUBMISgsYAABoLxyIcxAwLJwz6ZW4Ecp82PP2rp2t8QTFdjmNRf8nVYhFtuwnDS3T4UKvW9UJJdHWFzJ8TtXDEAA=",
  ["texgyreschola-bolditalic"] = "data:font/woff2;base64,d09GMgABAAAAAAFYAAoAAAAAAqAAAAERAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgrgdsQ5SM9qPp1I0br3sHI8sHocPHjT8cG/FfQ7fv7iedXiQqklKFwUnGg/QYjbHdI/N/5+56NrC9D7gooQSJaOUVD2wT7UH6aogXuHoFuJ//+NMF8K2T4xtmmGktkTggizBMOMskEMhtTMHhjTrN6NQU1b+SgWL+Cp4aoPMJuPmeemT8A8xu+cM5hIaObVRSylxAhh6tSSzB8z4BQAdDBIUBoECgkhlJgCAsPt5MVSt0L4T4tIYnRNA1EI7u/wOof7EkAgBo0L9A0JWABgCAcgmD2IMENCN7qNRELGhl3qx6fqk//60LOEHRXU7Gov2TKkSX2sf3qhXApdNbgNMmV6oBgx7WJ2qt2yR3oAQ=",
  ["texgyreadventor-regular"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAEMAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwJALgfsxvEbYiJq1CV7VivTxSIYtgZ6u5GIqmHrudsPiZglColFZoXwqTzlkRolMYYXnrS1bVby30J88JIJRcQjMJHTQk/Evj0BIfHzBa4+/32lCuBbJ8cBYKZ9kR3IAj1YYIFnmaQ33LHDq0iURx62qL5MBor4d+xqhP9Mtf74jaPX2QHmn+sBZwANHVtYsEWcA0MlWg3+w3rvJwDoYIigMAAUCFQyIwkQhOuPYzddbXg3wJc3CCLoGgi9iH3JPxEAAOKE3CEloAEAoFxCELtAQDOyi6Um4oLBvLpZ8fBWf/H7VOgFCla5mIr5TqoRLrVP7FUrqEunt1CnTa5UUw6r5xO11m2SOzACAA==",
  ["texgyreadventor-bold"] = "data:font/woff2;base64,d09GMgABAAAAAAFMAAoAAAAAAqAAAAEDAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwJArgbshniHRK02xggVBvFQxRuasEbieb57876Z2ZLWqWGoVA03+uABqvpPQLDjLniablPoevacfl9ojApCIopsHkhfYfkCV18zqvmPP62T4wAw077IDmSBHiywwLNM0hvu2OFVJMojD1u0Oo0GGvG9sMsReszASved7ZfZAeZ/VjpiDxRUrKuCdc0+hpooNfgP672vvxIAVDBE0DAANBBoyRxJgCBcvcakLvG4bkWYqIcggqqA0ItYp/wTAQAgTsgd0gQUAAA0FwJiCwHFyJYqbUYc2FF5dbHo9oGp/85xgYJVLqZivpNqlIuSekYOHgxTgHubaQiOHen5DnXPYo6CAAA=",
  ["texgyreadventor-italic"] = "data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAEMAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwJALgfsxvEbYiJq1CV7VivTxSIYtgZ6u5GIqmHrudsPiZglColFZoXwqTzlkRolMYYXnrS1bVby30J88JIJRcQjMJHTQk/Evj0BIfHzBa4+/32lCuBbJ8cBYKZ9kR3IAj1YYIFnmaQ33LHDq0iURx62qL5MBor4d+xqhP9Mtf74jaPX2QHmn+sBZwANHVtYsEWcA0MlWg3+w3rvJwDoYIigMAAUCFQyIwkQhOuPYzddbXg3wJc3CCLoGgi9iH3JPxEAAOKE3CEloAEAoFxCELtAQDOyi6Um4oLBvLpZ8fBWf/H7VOgFCla5mIr5TqoRLrVP7FUrqEunt1CnTa5UUw6r5xO11m2SOzACAA==",
  ["texgyreadventor-bolditalic"] = "data:font/woff2;base64,d09GMgABAAAAAAFMAAoAAAAAAqAAAAEFAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwJArgZs1xqpk102zvMcSsOOL0WKiPGjEUH3vrN390tap4ahUjXc6IEHqOoTCFusYz54mm5T6Hr2nH5faIwKQiKK7Ace32H5LwyZL3D1OaOKr5PjADDTvsgOZIEeLLDAs0zSG+7Y4VUkyiMPW7Q6SQYa8b2w8xF6TMFS9x2bT9MDzP4sdcQOKKhYVQWrml0MNVFq8B/We59/PgsAKhgiaBgAGgi0ZIYkQBAuXuKKj+tGhC/1EERQFRB6EeuEfyIAAMQJuUOagAIAgOZMQGwgoBjZUKVNiT1bKq8u5l3fMfXfOC5QsMrFVMx3Uo1yUVKPyMGdYQpwazMNwaEDPd+h7lnMURA=",
  ["XCharter-Roman"] = "data:font/woff2;base64,d09GMgABAAAAAAFYAAoAAAAAAqAAAAEPAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgrgZsYxryRThnjMB6u+HZk8KV4Zcn8TzffXrfzGTdNRgKRrcuVMMeL3AIC1SzfrH8/c0/OQu7B9aYwoGMsTFQaScHjy5swGkxzzKOdP5PDyYA1LdOjm+YYaa1ROKALMIw4SyTQCC3MQWHN+o0o1NTtNplehrzHwTXBgd4lNd/f4T45AWYfArjCKGgYotKSpkTpO9RmsQLPO/nBQAV9BE09AANBFoyIQkQhPtv8YRO6KFHiH/9B54QQVVA2D+/naAdLyIAgAK1A0HVBBQAADQXGMQBElAMHFBpI3EmlXkx9/Wd7M6WhHCCorucjEX7J1WIZomdY5MIgVmu0AKTXiCSAColrHclMotaYEQJAAA=",
  ["XCharter-Bold"] = "data:font/woff2;base64,d09GMgABAAAAAAFYAAoAAAAAAqAAAAEOAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgds5wJhiT07oIbnhdAkfEqi8Ty1dO/vbhJqsSdR4LAMvhoBvlQZoaMkQqFcJCcMpVvbPHlLlg9RmyUbmsqhgsjYHDMuOXh06wsx7yB982FmMP/xp3VyfMMMM60lEgdkEYYJZ5kEArmNKTi8UacZnZqi1T4ZaMzH4KDB3812e2vP32fF1mQQYP7c6AAFFRtEUmrtgKFHaRL/4HnTpwkAKhgiaBgAGgi0ZJ4kQBAOn0avM3X7EnjpMZ4QQVVA2Jp8PRa1558IAKBA7UFQNQEFAADNPgNiGwQUI9tE2qzY5cq8WHJ0yxNdFD1B0V1OxqL9kyrERkf0oUJt3bCoxyWrSAU+rE+oeU3ZTQgAAAA=",
  ["XCharter-Italic"] = "data:font/woff2;base64,d09GMgABAAAAAAFQAAoAAAAAAqAAAAEJAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgLgbshvoiTGMJDNgwOaNN/eWmEU/um/uScN4WiUJiYTxOMh4tcar9Qrb339/8o0lZ2D2wxhQOZIyNXRSGlFrJwaPb0/j7/xIA6lsnxzfMMNNaInFAFmGYcJZJIJDbmILDG3Wa0akpWu3y6mnMnwiuDS4Qj+r6VYT80XsAJndpHCEUVGxRSSnjBOl7lCbxPzxvRwBQQR9BQw/QQKAlE5IAQbi93Usg9Q/pYUSId/O78IQIqgLC/uPrJGjH/yIAgAK1A0HVBBQAADQXGMQBElAMHFBpI3GmlHkxd39kp3dkMZyg6C4nY9H+SRWiVebkOWRiYFWq9MBiFElkgE4L632ZwqYVmVEC",
  ["XCharter-BoldItalic"] = "data:font/woff2;base64,d09GMgABAAAAAAFQAAoAAAAAAqAAAAEIAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgrgZsYyr0DdOc43gFhhhBGsdvFpOIqKHb+/9Qq2MiUaVaBk9XqlQZLZkoE0mEoXRr55dpuWX8bdO/LpQkEaMkB49uIUL2w8yir/zHn9bJ8Q0zzLSWSByQRRgmnGUSCOQ2puDwRp1mdGqKVoepozHvCRw26GG8u7nw/H1erPQ7ACYfGF1QULGkSkqbdYx4lCbxD543eJAAoIIRBA0dQAOBlkySBAjC0eUv0utYXb0S4cUfnhBBVUBY6X89FXXIPxEAQIE6BEHVBBQAADQHAmIVAcWoVVXauNiwVubFjOM7Xj10nKDoLidj0f5JFcpCl3pEDu4UVQe3BpMQbNsK6y9RtjVmCgQA",
}

-- each face of Latin Modern (css/tex8web.css) for U+2009 and U+202F, from
-- a font like those of thin_spaces, a sixth of the face's quad wide
-- (fonts/make-thin-spaces.py)
local latin_modern_thin_spaces = [[
@font-face { font-family: "Latin Modern Roman"; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAFMAAoAAAAAAqAAAAEEAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgrgrsNscrODKtHDeNieDegACLWuJ5aMy9f3cbIhpJopVQSITuVeuIlVjEQ4Q0a+eXabll/G3Tvy5IksgnDyxz/vtCNsQLXL2cmd7XyfENM8y0lkgckEUYJpxlEgjkNqbg8EadZnRqilZ/k47GvAdOGtgcgtOf37WWR3eA4WWKsAkKKmZVSWmzha5HaRJ98LyXv5cEABV0ETR0AA0EWjJCEiAIR89P8oQH60KEH/fwhAiqAsLyzf8h9Zc+EQBAgfoLgqoJKAAAaI4FxAICigELqrQhsW29zItxp3cM/eeOExTd5WQs2j+pQrkoqEfk4E7TLXBrMwXBnt2w/gxVz2SORAA=") format("woff2"); }
@font-face { font-family: "Latin Modern Roman"; font-weight: bold; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAFMAAoAAAAAAqAAAAEFAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIALgrshmOHRKdqoYQatzfGgUg8/P+h3vf/S8fYWBpTC1IqSGnhWJYToABQ1wCaFHXb4Cm4Et/qL0MFEREFkwcStn2n1f8V374bHAeAGUdaQDTa4Jstg8CeMpsiU2TlnyKzGWlI4hbYb8FKL9fH3l/nc+2uAPrORiawAgoqJlSBCWkVXVIoLe6MP+/p70kBgAq6EEg0AAkCMqKfiAACwfa9cjTsu8emz4GvbVp4QghUBQRz7f8psgmdhQAAFMgmIFClAAUAAGlPgDCNAEW3aVVkr7BmKdfFkINrfb87Tt6gaMxlc3N346HU9nHJ5+5IomvdsNCVLVRCmzbt2nBImmcKhyE=") format("woff2"); }
@font-face { font-family: "Latin Modern Roman"; font-style: italic; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAFQAAoAAAAAAqAAAAEIAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIArgpsIpMnLraviuV28ZdjeRnNUI2fQ4rWMHO3BQJZBWgrTFWVRVuhHKBx//7v7JeyMoxv2Ky2TeiFkiTKMC9Xd13ywDIn4ABkA3glaE7f6XU3OM4ww4wXmx+INlx4s2UQ2FNGE43y/PJPUX3IJhTpG7hr4Hhwqz//U7WbHmB21zbhGDR0rOuSuZxg0qNNiXGE572/7wkAOphEUJgAFAhUMkcSIAgXdzCe6bamCP9X4AkRdA2E3b5r+sA4igAAGvQBBF0JaAAAKLcCYgsBzZQtXWpGnDrsdbPo/onXvzLhBsWWubw4v7x8KLV92ejyXlECT6pmgEdTlBFcOHfp0gMqji5aFAMA") format("woff2"); }
@font-face { font-family: "Latin Modern Roman"; font-weight: bold; font-style: italic; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAFUAAoAAAAAAqAAAAELAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIALgpsY+LYMDYXMeHgii/msAjxcXUR1e9dPe8vISqyQqKQWITBCCTlrzxKfWuufIhGnv//17oT3jzngU2k8IBE5AaYLujybx5IWF+Jf7CfdM7fbnAcAGYcaQHRaINvtgwCe8psikyRlX+Kqj4aKOInuLYAjhMy1d+qw2cOAEwfsg44Aho6rAiCFdEJDJVoLWYMf96bXwUAHRgiKAwABQKVzEgCBOF8/34Tif9Y2K4Af+5PPCGCTgPh8Cmq55+JAAAaVA+CTgloAAAoFxyILQhoRrYEqYk4M3LdLN1eqlf0VDndoGjMxbYj56HU9nGqvEQelRw5tTozclhlChVis0UcsUrjMsrsBAQAAA==") format("woff2"); }
@font-face { font-family: "Latin Modern Mono"; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAFQAAoAAAAAAqAAAAEHAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIALgt4Qyv0014kCnuIOnkTWMbDR0dHFOz3m33vEJNIEk0WCumnBF5/iORoJRCSibptcLqhrsS3+stQQUREwUKDrS/oxPc9SARE5gTA/HaD4wAw40gLiEYbfLNlENhTZlNkiqz8U1Qt5l6PIu6C0xasD6xvTR59XecGgMHF0Q5YBw1aTGsF08oGepVoWvz/jz9vPwsAWtCLoNADKBCoZIgkQBCOv5pSjl7Z3DnAy95dPCGCVgPC3IOoRf7/RQAADdQiCFoloAEAQDkUEHMIaPSZ00oNiE2ruW6MOrvW9zslb1A05rKzfbD9UGr7uORzdyTRtW5Y6MoWKqEd2w5s65DmmcJhCAAA") format("woff2"); }
@font-face { font-family: "Latin Modern Sans"; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAFMAAoAAAAAAqAAAAECAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgngV2G3VC9d72hhY2g4Q1Imote243QCCjgF1YRsWoSCD7QviUBxaG3Fs7r6yKYfxl/G3Tvy6UJFGKB7YhfYX36eT4hhlmWkskDsgiDBPOMgkEchtTcHijTjM6NUUt30GHyrwFDhpY7lleG33/tp6LXfsAvRf5FLAMGhSMK5LSagWdHk2TaLfheU//T48CgAI6EVR0ACoI1KSPJEAQtjpbeyX56S5TlwBfW7bwhAiKBoS5/v8o37TbIgCABso3CIoqoAEAQLUrIKYQ0OgypUjtEasWy7wx6OyWXx/ocoKiu5yMRfsnVYiLPvWAnLjVDYu4sZmKxIb1sP4cNc9kjkAAAAA=") format("woff2"); }
@font-face { font-family: "Latin Modern Sans"; font-weight: bold; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAFQAAoAAAAAAqAAAAEHAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIAnoWpyJZLjfMyt4g/bhXeC9F9ivjn77U5792USsk2Ci6Vqh2/4WIViGHMF3hpDTr1MnxhNlj+LcIBGWOD2WpBW/3kgYRt32n8fW5wHABmHGkB0WiDb7YMAnvKbIpMkZV/iqohYaSIf8BjC2A3c1z1+1pr+/EfYH6Q3wA7QEPHhiDYEJ2DsRKtxYyBP+/qUgDQwRhBYQQoEKhkQRIgCLeHjyCQ/Kb9eAT4veUHT4igayCc7f/m1AD/DBEAQIMaAEFXAhoAAMoDDsQxCGgmjglSM3HBynWzNrxnp3dksXODojEXSgl5KLV9rDInzyETc6xKlZ5jMYokMg6KIghfprBpRWYCAgAA") format("woff2"); }
@font-face { font-family: "Latin Modern Sans"; font-style: italic; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAFMAAoAAAAAAqAAAAECAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIgngV2G3VC9d72hhY2g4Q1Imote243QCCjgF1YRsWoSCD7QviUBxaG3Fs7r6yKYfxl/G3Tvy6UJFGKB7YhfYX36eT4hhlmWkskDsgiDBPOMgkEchtTcHijTjM6NUUt30GHyrwFDhpY7lleG33/tp6LXfsAvRf5FLAMGhSMK5LSagWdHk2TaLfheU//T48CgAI6EVR0ACoI1KSPJEAQtjpbeyX56S5TlwBfW7bwhAiKBoS5/v8o37TbIgCABso3CIoqoAEAQLUrIKYQ0OgypUjtEasWy7wx6OyWXx/ocoKiu5yMRfsnVYiLPvWAnLjVDYu4sZmKxIb1sP4cNc9kjkAAAAA=") format("woff2"); }
@font-face { font-family: "Latin Modern Sans"; font-weight: bold; font-style: italic; unicode-range: U+2009, U+202F; src: url("data:font/woff2;base64,d09GMgABAAAAAAFQAAoAAAAAAqAAAAEHAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAoYOAE2AiQDCgsIAAQgBYEQByAbBwIAnoWpyJZLjfMyt4g/bhXeC9F9ivjn77U5792USsk2Ci6Vqh2/4WIViGHMF3hpDTr1MnxhNlj+LcIBGWOD2WpBW/3kgYRt32n8fW5wHABmHGkB0WiDb7YMAnvKbIpMkZV/iqohYaSIf8BjC2A3c1z1+1pr+/EfYH6Q3wA7QEPHhiDYEJ2DsRKtxYyBP+/qUgDQwRhBYQQoEKhkQRIgCLeHjyCQ/Kb9eAT4veUHT4igayCc7f/m1AD/DBEAQIMaAEFXAhoAAMoDDsQxCGgmjglSM3HBynWzNrxnp3dksXODojEXSgl5KLV9rDInzyETc6xKlZ5jMYokMg6KIghfprBpRWYCAgAA") format("woff2"); }
]]

-- a face's descriptors for a shape
local function descriptors(shape)
  return (shape:find("bold") and " font-weight: bold;" or "") .. (shape:find("italic") and " font-style: italic;" or "")
end

-- the stylesheet rules for those fonts: each font's faces (as WOFF2 cut
-- down by prerender.mjs, or else whole, M.originals), the roles' custom
-- properties (css/tex8web.css), the text's role, and tex4ht's classes for
-- each font, in its role (its htf files call Times monospace) or in its
-- own family. With the text in sans-serif, Latin Modern's roman classes are
-- set in roman.
local function font_css(roles)
  local css = {}
  local stacks = {roman = '"Latin Modern Roman", serif', sans = '"Latin Modern Sans", sans-serif',
    mono = '"Latin Modern Mono", monospace'}
  local function faces(font)
    for _, shape in ipairs(shapes) do
      local file = font.files[shape]
      css[#css + 1] = ('@font-face { font-family: "%s";%s src: url("fonts/%s.woff2") format("woff2"),'
        .. ' url("fonts/%s.otf") format("opentype"); }'):format(font.name, descriptors(shape), file, file)
    end
  end
  for _, role in ipairs({"roman", "sans", "mono"}) do
    local font = roles[role]
    if font then
      faces(font)
      css[#css + 1] = (':root { --tex8web-%s: "%s", %s; }'):format(role, font.name, stacks[role])
      css[#css + 1] = ("%s { font-family: var(--tex8web-%s); }"):format(selector(font.classes), role)
    end
  end
  for _, font in ipairs(roles.others) do
    faces(font)
    css[#css + 1] = ('%s { font-family: "%s"; }'):format(selector(font.classes), font.name)
  end
  -- (Latin Modern's normal line height at the reader's default 16px, its
  -- ascent and descent rounded to 18px and 5px)
  if roles[roles.body] then css[#css + 1] = ":root { --tex8web-body-leading: 1.4375; }" end
  if roles.body ~= "roman" then
    css[#css + 1] = ("html body { font-family: var(--tex8web-%s); }"):format(roles.body)
    css[#css + 1] = (".tex8web-listing-label { font-family: var(--tex8web-%s); }"):format(roles.body)
    css[#css + 1] = ("%s { font-family: var(--tex8web-roman); }"):format(selector(roman_classes))
  end
  return table.concat(css, "\n")
end

-- Each face of the page's fonts again for U+2009 and U+202F (\, in text),
-- which they have no glyph for or draw at another width than TeX's: in a
-- <noscript><style> after the stylesheet's link, as the later of two faces
-- is taken first where their unicode-ranges overlap (CSS Fonts 4), and in
-- data URIs, so the width is right before any font file arrives. With
-- scripts on, tex8web-head.js adds the same faces from their bytes. A face
-- in a stylesheet would load only at the first glyph lookup, and finish in
-- a later task, where each face's arrival restyles the whole page
-- (WebKit's CSSFontSelector::fontLoaded).
function M.thin_spaces(document, context)
  local css = {latin_modern_thin_spaces}
  for _, font in ipairs(fonts_of(context.roles)) do
    for _, shape in ipairs(shapes) do
      css[#css + 1] = ('@font-face { font-family: "%s";%s unicode-range: U+2009, U+202F; src: url("%s")'
        .. ' format("woff2"); }\n'):format(font.name, descriptors(shape),
        assert(thin_spaces[font.files[shape]], "no thin space font for " .. font.files[shape]))
    end
  end
  local head = document:query_selector("head")[1]
  local noscript = head:create_element("noscript", {id = "tex8web-thin-spaces"})
  local style = noscript:create_element("style")
  style:add_child_node(style:create_text_node(table.concat(css)))
  noscript:add_child_node(style)
  head:add_child_node(noscript, head:query_selector("link[rel='stylesheet']")[1]:find_element_pos() + 1)
end

local function exists(path)
  return lfs.attributes(path) ~= nil
end

-- copies source to path and lists path among the page's files
function M.add(source, path)
  copy(source, path)
  Make:add_file(path)
end

-- the first line of tex8web's scripts, and the line before its rules in
-- the stylesheet
local license = "/*! tex8web | (c) 2026 Justin Li | MIT License */"

-- css without its comments, except those that start with /*!, such as a
-- font's license. A /* in a quoted string is not a comment.
function M.without_comments(css)
  local kept, i = {}, 1
  while true do
    local j = css:find("[\"'/]", i)
    if not j then break end
    local c = css:sub(j, j)
    if c ~= "/" then
      -- (the string ends at the next quote of its kind after j that no \
      -- escapes)
      local k = j + 1
      repeat
        local e = css:find("[\\" .. c .. "]", k)
        local escape = e and css:sub(e, e) == "\\"
        k = e and e + (escape and 2 or 1) or #css + 1
      until not escape
      kept[#kept + 1], i = css:sub(i, k - 1), k
    elseif css:sub(j + 1, j + 1) == "*" then
      local e = (select(2, css:find("*/", j + 2, true)) or #css) + 1
      kept[#kept + 1] = css:sub(i, css:sub(j + 2, j + 2) == "!" and e - 1 or j - 1)
      i = e
    else
      kept[#kept + 1], i = css:sub(i, j), j + 1
    end
  end
  kept[#kept + 1] = css:sub(i)
  return table.concat(kept)
end

-- writes tex8web's script source to path without its comments, and lists
-- path among the page's files. Only lines that start with // are removed,
-- as tex8web's scripts have no other comments. Such a line inside a
-- template literal would be removed too. TEX8WEB_LABELS becomes the
-- object in labels.json, beside the source.
function M.add_script(source, path)
  local code = ("\n" .. assert(files.read(source))):gsub("\n[ \t]*//[^\n]*", "")
  code = code:gsub("TEX8WEB_LABELS", function()
    return (assert(files.read(source:gsub("[^/]+$", "labels.json"))):gsub("%s+$", ""))
  end)
  local f = assert(io.open(path, "w"))
  f:write(license, code)
  f:close()
  Make:add_file(path)
end

-- the last value the stylesheet gives --tex8web-<name>, or nil
local function custom(css, name)
  local value
  local declarations = css:gsub("/%*.-%*/", "")
  local pattern = "%-%-tex8web%-" .. name:gsub("%-", "%%-") .. "%s*:%s*([^;}]-)%s*[;}]"
  for v in declarations:gmatch(pattern) do value = v end
  return value
end

-- the set of font files the page's text uses, with the text's regular
-- face, which the page's controls use. Faces of Latin Modern are found
-- from the rules that set the font: tex4ht's for its font classes
-- (.ec-lmbx-10 bold, .ec-lmro-10 oblique, which is the italic),
-- css/tex8web.css's for their families, headings, table of contents
-- entries (in the fonts tex8web-page.tex gives them in css), and literals,
-- and the browser's for other elements. A role or class of another font
-- (roles_of) gives that font's face.
function M.faces(document, css, roles)
  roles = roles or {body = "roman", others = {}}
  -- (each rule a face: what it sets of bold, italic, and family, where the
  -- family is mono or sans in Latin Modern, or system for the browser's
  -- monospace)
  local rules = {
    h1 = {bold = true}, h2 = {bold = true}, h3 = {bold = true}, h4 = {bold = true},
    h5 = {bold = true}, h6 = {bold = true}, b = {bold = true}, strong = {bold = true},
    em = {italic = true}, i = {italic = true}, cite = {italic = true},
    pre = {family = "system"}, code = {family = "system"}, tt = {family = "system"},
    kbd = {family = "system"}, samp = {family = "system"},
  }
  -- (css/tex8web.css's literals, by element and class as its rules give
  -- them, which set the document's typewriter font in place of the
  -- element's rule above; an inline listing inherits the text's font)
  local literal = {family = "mono", bold = false, italic = false}
  local literals = {code = {verb = literal, lstinline = {}}, pre = {verbatim = literal, boxedverbatim = literal},
    div = {verbatiminput = literal, listing = literal, listinginput = literal, verbatimtabinput = literal}}
  local classes = {titleHead = {bold = false}, id = {bold = true}, ["tex8web-toc-title"] = {bold = true}}
  -- (the face the stylesheet sets from --tex8web-<prefix>-weight, -style,
  -- and -family)
  local function font_of(prefix, default_weight)
    local family = custom(css, prefix .. "-family") or ""
    return {bold = (custom(css, prefix .. "-weight") or default_weight) == "bold",
      italic = (custom(css, prefix .. "-style") or "normal") == "italic",
      family = family:find("sans") and "sans" or family:find("mono") and "mono" or nil}
  end
  for _, level in ipairs({"part", "chapter", "section", "subsection", "subsubsection", "paragraph",
      "subparagraph"}) do
    local font = font_of(level, "bold")
    classes[level .. "Head"], classes["like" .. level .. "Head"] = font, font
  end
  classes.appendixHead = classes.chapterHead
  -- (a part's or chapter's label in its own font, with memoir, inside the
  -- heading's titlemark)
  local labels = {}
  for _, level in ipairs({"part", "chapter"}) do
    if custom(css, level .. "-label-weight") then labels[level .. "Head"] = font_of(level .. "-label", "bold") end
  end
  labels.appendixHead = labels.chapterHead
  -- (entries are bold without tocloft only for parts and chapters, as in
  -- css/tex8web.css)
  for _, level in ipairs({"part", "chapter", "section", "subsection", "subsubsection", "paragraph", "subparagraph"}) do
    local font = font_of("toc-" .. level, (level == "part" or level == "chapter") and "bold" or "normal")
    classes[level .. "Toc"], classes["like" .. level .. "Toc"] = font, font
  end
  classes.appendixToc = classes.chapterToc
  -- (a class at its own size, ec-lmr-10 or ptmr7t-x-x-120, or at the
  -- text's, ptmri7t- or ntx-Italic-tlf-t1-)
  local function read(class, rule)
    local face = classes[class] or {}
    for property, value in rule:gmatch("([%w-]+)%s*:%s*([^;}]+)") do
      if property == "font-weight" then face.bold = value:find("bold") ~= nil end
      if property == "font-style" then face.italic = (value:find("italic") or value:find("oblique")) ~= nil end
      if property == "font-family" and value:find("monospace") then face.family = "system" end
    end
    classes[class] = face
  end
  for class, rule in css:gmatch("%.([%w-]+%-%d[%w-]*)%s*(%b{})") do read(class, rule) end
  for class, rule in css:gmatch("%.([%w-]+%-)%s*(%b{})") do read(class, rule) end
  -- (css/tex8web.css's family rules, which come after tex4ht's)
  for class, face in pairs(classes) do
    if class:find("%-lmtt") or class:find("^cmtt%-") or class:find("^ectt%-") then face.family = "mono"
    elseif class:find("%-lmss") or class:find("^cmss") or class:find("^ecss") then face.family = "sans"
    elseif class:find("^ptmr7t%-") then face.family = nil end
  end
  -- (the role of a class: a role's font, or another font set in roman, as
  -- in font_css)
  local function role_of(class)
    for _, role in ipairs({"roman", "sans", "mono"}) do
      if roles[role] and matches(class, roles[role].classes) then return role end
    end
    for _, font in ipairs(roles.others) do
      if matches(class, font.classes) then return "roman", font end
    end
    if roles.body ~= "roman" and matches(class, roman_classes) then return "roman" end
  end
  local function file(face)
    if face.family == "system" then return end
    local shape = face.bold and (face.italic and "bolditalic" or "bold") or face.italic and "italic" or "regular"
    local font = not face.family and face.font or roles[face.family or "roman"]
    if font then return font.files[shape] .. ".woff2" end
    if face.family == "mono" then return "lmmono10-regular.woff2" end
    if face.family == "sans" then return "lmsans10-" .. shape:gsub("italic", "oblique") .. ".woff2" end
    return "lmroman10-" .. shape .. ".woff2"
  end
  local body = {family = roles.body ~= "roman" and roles.body or nil}
  local used = {[file(body)] = true}
  -- (the text of each element except scripts, styles, and the math, which
  -- MathJax sets in its fonts)
  local function walk(el, inherited)
    local face = {}
    for key, value in pairs(inherited) do face[key] = value end
    local function apply(rule)
      for key, value in pairs(rule or {}) do face[key] = value end
    end
    local name = el:get_element_name()
    local own = rules[name]
    for class in (el:get_attribute("class") or ""):gmatch("%S+") do
      own = (literals[name] or {})[class] or own
    end
    apply(own)
    for class in (el:get_attribute("class") or ""):gmatch("%S+") do
      if class:find("^mathjax%-") then return end
      apply(classes[class])
      if class == "titlemark" and face.label then
        face.family, face.font = nil, nil
        apply(face.label)
      end
      face.label = labels[class] or face.label
      -- (moreverb's line numbers, in roman, and a document's labels, in
      -- the text's font: css/tex8web.css and font_css)
      if class == "tex8web-listing-number" then face.family, face.font = nil, nil end
      if class == "tex8web-listing-label" then face.family, face.font = body.family, nil end
      local role, font = role_of(class)
      if role then face.family, face.font = role ~= "roman" and role or nil, font end
    end
    for _, child in ipairs(el:get_children()) do
      if child:is_element() and not ({script = true, style = true})[child:get_element_name()] then
        walk(child, face)
      elseif child:is_text() and child:get_text():find("%S") and file(face) then
        used[file(face)] = true
      end
    end
  end
  walk(document:query_selector("body")[1], body)
  return used
end

-- copies the fonts, and the pictures the page references relative to the
-- document (\includegraphics), unless tex4ht made them. The faces the text
-- uses (M.faces) are listed for tex8web-fonts.js to preload (see "Preloaded
-- fonts" in CONTRIBUTING.md).
function M.copy(document, context)
  local function add_font(font)
    M.add(context.root .. "/fonts/" .. font, context.dir .. "/fonts/" .. font)
  end
  for _, font in ipairs(fonts) do add_font(font) end
  -- (the fonts' copyright, licenses, and changes, which the licenses
  -- require with each copy)
  add_font("LICENSE.txt")
  local roles, classes = roles_of(context, document)
  context.roles, context.font_classes = roles, classes
  local faces = M.faces(document, assert(files.read(context.dir .. "/" .. context.input .. ".css")), roles)
  local sans = false
  for font in pairs(faces) do sans = sans or font:find("^lmsans10%-") ~= nil end
  if sans then
    for _, font in ipairs(sans_fonts) do add_font(font) end
  end
  local preloaded = {}
  local function preload(font)
    if faces[font] then preloaded[#preloaded + 1] = "fonts/" .. font end
  end
  for _, font in ipairs(fonts) do preload(font) end
  if sans then
    for _, font in ipairs(sans_fonts) do preload(font) end
  end
  for _, font in ipairs(prerender.available(context) and fonts_of(roles) or {}) do
    for _, shape in ipairs(shapes) do preload(font.files[shape] .. ".woff2") end
  end
  if #preloaded > 0 then
    document:query_selector("script#tex8web-fonts")[1]
      :set_attribute("data-fonts", table.concat(preloaded, " "))
  end
  local converted = {}
  for _, img in ipairs(document:query_selector("img")) do
    local src = img:get_attribute("src") or ""
    local file, page = img:get_attribute("data-tex8web-file"), img:get_attribute("data-tex8web-page")
    if file then
      img:set_attribute("data-tex8web-file", nil)
      img:set_attribute("data-tex8web-page", nil)
      M.convert(file, page, img, context, converted)
    elseif src ~= "" and not src:match("^%a+:") and exists(src)
        and (M.leaves(src) or not exists(context.dir .. "/" .. src)) then
      local inside = M.inside(src)
      img:set_attribute("src", inside)
      M.add(src, context.dir .. "/" .. inside)
    end
  end
end

-- the picture's path without ./ and dir/.., as a list of its parts
local function parts_of(path)
  local parts = {}
  for part in path:gmatch("[^/]+") do
    if part == ".." and #parts > 0 and parts[#parts] ~= ".." then
      table.remove(parts)
    elseif part ~= "." then
      parts[#parts + 1] = part
    end
  end
  return parts
end

-- whether a picture named by path, relative to the document's folder,
-- lies outside that folder
function M.leaves(path)
  return path:find("^/") ~= nil or parts_of(path)[1] == ".."
end

-- whether an entry of the .lg names a picture outside the document's
-- folder, by the extensions of html4.4ht's pictures and of the conversions.
-- Other entries, such as \Configure{AddCss} and \AddFontFace files
-- (html4.4ht) and embedfile.4ht's files, stay with make4ht. make4ht joins
-- the entry's name to the build directory builddir ("" for none) when the
-- file is found there, and a ../ name joined so still leaves the folder.
local picture_extensions = {png = true, jpg = true, jpeg = true, gif = true, svg = true, pdf = true, eps = true}
function M.lg_leaves(filename, builddir)
  if not picture_extensions[(filename:match("%.([^./]+)$") or ""):lower()] then return false end
  local prefix = builddir ~= "" and builddir .. "/"
  if prefix and filename:sub(1, #prefix) == prefix then filename = filename:sub(#prefix + 1) end
  return M.leaves(filename)
end

-- the name inside the page's folder for a picture the page names by path,
-- relative to the document's folder. A picture outside that folder goes
-- in a folder of tex8web-pictures/ named by a hash of its path, so that two
-- pictures never share a name and no folder of the writer's shows in it.
function M.inside(path)
  local parts = parts_of(path)
  if not M.leaves(path) then return table.concat(parts, "/") end
  local hash = md5.sumhexa((path:find("^/") and "/" or "") .. table.concat(parts, "/")):sub(1, 8)
  return "tex8web-pictures/" .. hash .. "/" .. parts[#parts]
end

-- the width and height in pixels of the PNG at path, from its header
local function png_size(path)
  local f = assert(io.open(path, "rb"))
  local header = f:read(24)
  f:close()
  return string.unpack(">I4I4", header, 17)
end

-- Ghostscript's options that crop file to the part TeX places: for a PDF,
-- its CropBox; for an EPS shown as an <img> (M.convert, without bbox),
-- its BoundingBox, as html4.4ht crops it; and for PostScript in a picture,
-- a page the size of bbox ("llx lly urx ury", TeX's bounding box of it),
-- moved to its corner. -dEPSCrop works only on a file whose first line
-- names EPSF, which MetaPost's "%!PS" does not, and it reads no bounding
-- box given in TeX or at the file's end.
local function crop_options(file, bbox)
  if file:lower():find("%.pdf$") then return "-dUseCropBox" end
  if not bbox then return "-dEPSCrop" end
  local llx, lly, urx, ury = bbox:match("^(%-?[%d.]+) (%-?[%d.]+) (%-?[%d.]+) (%-?[%d.]+)$")
  llx, lly, urx, ury = tonumber(llx), tonumber(lly), tonumber(urx), tonumber(ury)
  if not (llx and urx > llx and ury > lly) then return "-dUseCropBox" end
  return ("-dDEVICEWIDTHPOINTS=%s -dDEVICEHEIGHTPOINTS=%s -dFIXEDMEDIA -c '<</Install {%s %s translate}>> setpagedevice' -f")
    :format(urx - llx, ury - lly, -llx, -lly)
end

-- converts page page of the PDF or EPS picture src into a PNG in the
-- build directory, at 300 dpi, with the crop options of html4.4ht's
-- PdfConvert and EpsConvert, and points img at it. html4.4ht spells the PDF
-- one -dusecropbox, which Ghostscript ignores: it is -dUseCropBox here.
-- Ghostscript runs from the document's folder, and the PNG is written in
-- the build directory (context.dir), never beside the picture: the source
-- may be read-only. A picture that is not found from the document's
-- folder, such as one in TeX Live, is looked up in kpathsea.
-- A picture whose bounding box TeX could not read carries the size asked
-- for (data-tex8web-size: a width and a height as shares of the text
-- width, - for none, a scale, and the factor of the \scalebox or
-- \resizebox around it if any, between commas), which is applied to the
-- PNG's size.
-- converted holds, for each PNG of the page already tried, whether its
-- conversion worked, so that a failed one is tried and reported once. A
-- PNG left by an earlier build, newer than its picture, is kept, as
-- html4.4ht kept it.
-- The PNG has a white background (png16m, where html4.4ht has pngalpha),
-- as the picture has on the PDF's page, so that its lines show in dark
-- mode too. A page that is not a whole number
-- (graphicx's page=, which goes into the command and the PNG's name) is
-- page 1, with a warning.
function M.convert(src, page, img, context, converted)
  local file = exists(src) and src or kpse.find_file(src, "graphic/figure") or src
  if not page:match("^%d+$") then
    log:warning("page " .. page .. " of " .. file .. " is not a whole number; page 1 is shown")
    page = "1"
  end
  -- (the name keeps the picture's extension: plot.pdf and plot.eps, or
  -- fig.pdf and the writer's own fig-1.png, never share a PNG)
  local png = M.inside(file) .. "-" .. page .. ".png"
  local path = context.dir .. "/" .. png
  img:set_attribute("src", png)
  local size = img:get_attribute("data-tex8web-size")
  img:set_attribute("data-tex8web-size", nil)
  if converted[path] == nil then
    converted[path] = M.convert_file(file, page, path, png, crop_options(file))
    -- (after the conversion: Make:add_file copies the file at once)
    if converted[path] then Make:add_file(path) end
  end
  if converted[path] and size then M.size(img, path, size, context) end
  -- (a picture that loads only near the screen, such as a later page of
  -- pdfpages: its height before it loads, from the PNG's aspect, so that
  -- the text below does not move when it loads. auto keeps the PNG's own
  -- aspect once loaded.)
  if converted[path] and img:get_attribute("loading") == "lazy" then
    local px, py = png_size(path)
    dom.add_style(img, ("aspect-ratio:auto %d / %d"):format(px, py))
  end
end

-- page page of the picture src as a data: URI, for an SVG that dvisvgm
-- draws, which is shown through an <img> and so loads no other file. A
-- PDF is converted as in M.convert. Other PostScript is cropped to bbox,
-- TeX's bounding box of it ("llx lly urx ury", in bp), which sizes its
-- <image> (tex8web-text.tex), and its PNG's name holds a hash of the
-- crop, so that a PNG cropped otherwise, by an earlier build or for
-- another bb=, is not reused.
local types = {png = "image/png", jpg = "image/jpeg", jpeg = "image/jpeg", gif = "image/gif", svg = "image/svg+xml"}
function M.data_uri(src, page, context, bbox)
  local file = exists(src) and src or kpse.find_file(src, "graphic/figure") or src
  local ext = (file:match("%.([^./]+)$") or ""):lower()
  if not types[ext] then
    local crop = crop_options(file, bbox)
    local png = M.inside(file) .. "-" .. page
      .. (ext == "pdf" and "" or "-" .. md5.sumhexa(crop):sub(1, 8)) .. ".png"
    if not M.convert_file(file, page, context.dir .. "/" .. png, png, crop) then return "" end
    file, ext = context.dir .. "/" .. png, "png"
  end
  local f = io.open(file, "rb")
  local data = f and f:read("*a")
  if f then f:close() end
  if not data then
    log:error(src .. " is missing: its picture is empty")
    return ""
  end
  return "data:" .. types[ext] .. ";base64," .. mime.b64(data)
end

-- runs Ghostscript on page page of file into path, with the options crop
-- (crop_options), unless the PNG there is newer than the picture; false
-- when the conversion failed
function M.convert_file(file, page, path, png, crop)
  local made, source = lfs.attributes(path), lfs.attributes(file)
  if not (made and made.size > 0 and source and made.modification >= source.modification) then
    -- (the crop last, just before the file, as -c runs its code at once,
    -- which sets up the device)
    local command = ("mkdir -p %s && rungs -q -dNOPAUSE -dBATCH -sDEVICE=png16m -r300 "
      .. "-dFirstPage=%s -dLastPage=%s -sOutputFile=%s %s %s"):format(files.quote(path:match("^(.*)/")),
      page, page, files.quote(path), crop, files.quote(file))
    -- (removed first, so that a failed run never leaves an earlier PNG.
    -- texlua's os.execute returns the exit status, not Lua 5.3's true.)
    os.remove(path)
    if os.execute(command) ~= 0 or not exists(path) then
      os.remove(path)
      log:error("Ghostscript could not convert " .. file .. " to " .. png)
      return false
    end
  end
  return true
end

-- sets img's width from size, the width and height shares and the scale
-- that TeX asked for and the factor of the boxes around the picture, and
-- from the natural size of the PNG at path, made at 300 dpi. Both shares
-- come only with keepaspectratio.
function M.size(img, path, size, context)
  local width, height, scale, factor = size:match("^([^,]+),([^,]+),([^,]+),?([^,]*)$")
  local px, py = png_size(path)
  local natural = px / 300 * 72.27 / context.textwidth
  local aspect = px / py
  width, height = tonumber(width), tonumber(height)
  local shown
  if width and height then shown = math.min(width, height * aspect)
  elseif height then shown = height * aspect
  elseif width then shown = width
  -- (in the PDF, a negative scale mirrors the picture at the size of its absolute value)
  else shown = natural * math.abs(tonumber(scale) or 1) end
  shown = shown * (tonumber(factor) or 1)
  dom.add_style(img, ("width:calc(var(--tex8web-textwidth) * %.4f)"):format(shown))
end

-- copies the fonts of context.roles (set in M.copy) whole from TeX Live,
-- and tex8web's math fonts (tex8web.js), for a page whose fonts
-- prerender.mjs did not cut down
function M.originals(context)
  for _, name in ipairs(math_fonts) do
    M.add(context.root .. "/fonts/" .. name, context.dir .. "/fonts/" .. name)
  end
  for _, font in ipairs(fonts_of(context.roles)) do
    for _, shape in ipairs(shapes) do
      local file = font.files[shape] .. ".otf"
      M.add(kpse.find_file(file, "opentype fonts"), context.dir .. "/fonts/" .. file)
    end
  end
end

-- removes the cut-down TeX Live faces, which M.copy lists for preloading
-- and prerender.mjs writes, from the list; without prerendering, the page
-- uses the whole fonts
function M.drop_preloads(filename, roles)
  local gone = {}
  for _, font in ipairs(fonts_of(roles)) do
    for _, shape in ipairs(shapes) do gone["fonts/" .. font.files[shape] .. ".woff2"] = true end
  end
  local html = assert(files.read(filename))
  html = html:gsub("<script data%-fonts='([^']*)'", function(list)
    local kept = {}
    for href in list:gmatch("%S+") do
      if not gone[href] then kept[#kept + 1] = href end
    end
    return "<script data-fonts='" .. table.concat(kept, " ") .. "'"
  end)
  local f = assert(io.open(filename, "w"))
  f:write(html)
  f:close()
end

-- tex4ht draws rules (\hline, \fbox, a table's | columns) in black. They
-- are set in the text's color instead, so they show in dark mode.
function M.rules_in_text_color(css)
  return (css:gsub("border[%w-]*%s*:[^;{}]*", function(declaration)
    return (declaration:gsub("%f[%w]black%f[%W]", "currentColor"))
  end))
end

-- tex4ht's colors, in its stylesheet (\colorbox, \fcolorbox, soul's
-- highlights) and in style attributes (\textcolor, listings), at another
-- lightness in dark mode (css/tex8web.css's --tex8web-dark-*); black text
-- in the text's color, or --tex8web-black, and black rules in the text's.
-- (Without xcolor, tex4ht writes rgb(r,g,b):
-- html4.4ht's \Configure{HColor:rgb} and its gray and cmyk ones.)
local kinds = {color = true, background = true, border = true}
local black = {color = "var(--tex8web-black, var(--tex8web-text))", border = "currentColor"}
local channels = {color = "var(--tex8web-dark-color-a) var(--tex8web-dark-color-b)", background = "a b", border = "a b"}
function M.colors_in_dark_mode(css)
  return (css:gsub("%f[%w-]([%a-]+)(%s*:%s*)([^;{}]*)", function(property, colon, value)
    local kind = property:match("^%a+")
    if not kinds[kind] or value:find("light-dark", 1, true) then return end
    value = value:gsub("rgb%((%d+),(%d+),(%d+)%)", function(r, g, b)
      return ("#%02X%02X%02X"):format(r, g, b)
    end)
    return property .. colon .. value:gsub("#%x%x%x%x%x%x%f[^%w]", function(hex)
      if hex == "#000000" and black[kind] then return black[kind] end
      return ("light-dark(%s, oklab(from %s var(--tex8web-dark-%s) %s))"):format(hex, hex, kind, channels[kind])
    end)
  end))
end

function M.inline_colors(document)
  for _, el in ipairs(document:query_selector("[style]")) do
    el:set_attribute("style", M.colors_in_dark_mode(el:get_attribute("style")))
  end
end

-- the last value the stylesheet gives --tex8web-<name>, in ems or rems,
-- and its unit, or nil with a warning
local function ems(css, name, without)
  local value = custom(css, name)
  local n, unit = (value or ""):match("^([%d.]+)(r?em)%f[^%w]")
  if not n then
    log:warning("--tex8web-" .. name .. " is " .. (value or "not set") .. ", not a length in em "
      .. "or rem: " .. (without or "every screen gets the narrow layout"))
  end
  return tonumber(n), unit
end

-- css/tex8web.css's @media (--tex8web-wide): a screen with room for the
-- text (--tex8web-textwidth, which tex8web-page.tex sets and a config may
-- set again) and, on each side, a column (--tex8web-margin) with a gap
-- from the text (--tex8web-gap) and from the screen's edge
-- (--tex8web-margin-edge). Media queries cannot read custom properties,
-- so the query is written here. A media query's em is the
-- browser's default font size, which equals a rem and an em of the text.
-- With \WebLikePDF, an em of the text is that times --tex8web-pdf-scale.
-- Without the lengths, no screen is wide (the query is 10000em), and the
-- narrow layout is used at any width. @media (--tex8web-phone): a screen
-- narrower than the text, the body's side padding (twice --tex8web-gutter),
-- and a classic scrollbar (up to 1.25em), where a multicols block is one
-- column. The query's width counts such a scrollbar, and the body's does
-- not, so without it a block would lose a column beside the scrollbar.
-- Without the text width or the padding, no screen is a phone's.
function M.wide_screens(css)
  local width, unit = ems(css, "textwidth")
  local margin, gap, edge = ems(css, "margin"), ems(css, "gap"), ems(css, "margin-edge")
  local gutter, gutter_unit = ems(css, "gutter", "no screen gets a phone's layout")
  local scale = tonumber((custom(css, "pdf-scale") or ""):match("^([%d.]+)%f[^%w.]"))
  if width and unit == "em" and scale then width = width * scale end
  if gutter and gutter_unit == "em" and scale then gutter = gutter * scale end
  local query = string.format("(min-width: %.2fem)",
    width and margin and gap and edge and width + 2 * (margin + gap + edge) or 10000)
  local phone = string.format("(width < %.2fem)", width and gutter and width + 2 * gutter + 1.25 or 0)
  return (css:gsub("%(%-%-tex8web%-wide%)", query):gsub("%(%-%-tex8web%-phone%)", phone))
end

-- html4.4ht's rules for paragraphs and blocks in an <li>, which space and
-- indent them unlike LaTeX, limited to lists other than tex8web's
-- (tex8web-text.tex), such as paralist's
function M.other_lists(css)
  return (css:gsub("[^\n]+", function(line)
    local selectors, rule = line:match("^(li [^{]-)%s*({.*)$")
    if not selectors then return end
    return selectors:gsub("[^,]+", function(selector)
      return (selector:gsub("%s+$", "")) .. ":not(.tex8web-list *)"
    end) .. " " .. rule
  end))
end

-- the htfcss lines of the .lg, by the name they give a rule for, and the
-- fonts of the DVI file: each font's name, its size if t4ht splits it off,
-- and its class
local function lg_fonts(context)
  local log = assert(files.read(context.dir .. "/" .. context.input .. ".lg"))
  local given, fonts = {}, {}
  for name, rule in log:gmatch("htfcss:%s*(%S+)%s+([^\n]-)%s*\n") do given[name] = rule end
  for name, size, mag in log:gmatch('Font%("([^"]-)","([^"]*)","[^"]*","(%d+)"%)') do
    fonts[#fonts + 1] = {name = name, size = size,
      class = name .. "-" .. size .. (mag == "100" and "" or "x-x-" .. mag)}
  end
  return given, fonts, log
end

-- writes rules into the page's CSS before the mark of css/tex8web.css,
-- with tex4ht's, where M.faces reads them
local function insert_rules(context, rules)
  if #rules == 0 then return end
  local path = context.dir .. "/" .. context.input .. ".css"
  local css = assert(files.read(path))
  local i = assert(css:find("/* tex8web.css */", 1, true))
  local f = assert(io.open(path, "w"))
  f:write(css:sub(1, i - 1), table.concat(rules), css:sub(i))
  f:close()
end

-- adds tex4ht's rules for the fonts whose class keeps the size in the
-- name, such as ts1-lmbx10- for the bold Latin Modern TS1 font. Their
-- file, ts1-.htf, gives the face for the name without the size,
-- ts1-lmbx, and t4ht matches that only to a class it splits into name and
-- size, such as ec-lmbx-10. Without the rule, a TS1 symbol in bold or
-- italic text is regular and upright. A magnified font's class ends in
-- its magnification, as ts1-lmbx10-x-x-109 in an 11pt document.
function M.unsized_fonts(context)
  local given, fonts = lg_fonts(context)
  local rules, seen = {}, {}
  for _, font in ipairs(fonts) do
    local name = font.name
    local rule = font.size == "" and name:find("%d$") and not given[name] and given[(name:gsub("%d+$", ""))]
    if rule and not seen[font.class] then
      seen[font.class] = true
      rules[#rules + 1] = (".%s{%s}\n"):format(font.class, rule)
    end
  end
  insert_rules(context, rules)
end

-- the face that NFSS's series and shape give a font: bold for a weight
-- of semibold or more (sb, b, bx, eb, ub, with or without a width, or a
-- series named for the weight, as heavy or semibold), italic for it,
-- scit, si, and sw, oblique for sl and scsl, and small caps for sc, scit,
-- scsl, si, and ssc. Light and Medium stay regular, and so does ui, an
-- upright italic.
function M.nfss_face(series, shape)
  local bold = (series:find("^[sedu]?b") and not series:find("^book")) or series:find("bold")
    or series:find("heavy") or series:find("black")
  local slope = (shape:find("it") or shape == "si" or shape == "sw") and "italic"
    or shape:find("sl") and "oblique" or nil
  return {bold = bold and true or nil, slope = slope, caps = (shape:find("sc") or shape == "si") and true or nil}
end

-- the encodings of math fonts, whose glyphs NFSS also sets in text, as
-- OT1's \textless and \textgreater from OML. An .fd file gives such a
-- font for every shape, as omlcmr.fd gives cmmi10, and its symbols are
-- upright in the PDF, so only the weight is read from its series.
local math_encodings = {OML = true, OMS = true, OMX = true}

-- the face of each font that NFSS loaded, by the font's name, from the
-- lines that tex8web-hooks.sty writes to the log: "tex8web face
-- <encoding> <series> <shape> <external font>;", where the log may wrap
-- the font's name. A font that NFSS loads for several shapes, as a
-- regular font that an .fd file also gives for small caps, is bold or in
-- small caps only if every shape is, and sloped only if every shape is:
-- italic if one of them is italic, otherwise oblique.
function M.nfss_faces(log)
  local faces = {}
  for record in log:gmatch("\ntex8web face ([^;]*);") do
    local encoding, series, shape, name = record:gsub("\n", ""):match("^(%S+) (%S+) (%S+) (%S+)")
    if name then
      local face, old = M.nfss_face(series, shape), faces[name]
      if math_encodings[encoding] then face.slope, face.caps = nil, nil end
      if old then
        face.bold, face.caps = old.bold and face.bold, old.caps and face.caps
        face.slope = old.slope and face.slope and (old.slope == "italic" and old.slope or face.slope)
      end
      faces[name] = face
    end
  end
  return faces
end

-- the class that an htf file gives each of the lower-case letters a to
-- z, or nil if the letters' classes differ or a letter is outside the
-- file. The file's first line names the font and its first and last
-- codes, and each line after it gives a code's character and class, each
-- between two of the line's first character, as "'a' '4'" in ptmrc7t.htf.
function M.htf_lower_class(htf)
  local lines = {}
  for line in (htf .. "\n"):gmatch("([^\n]*)\n") do lines[#lines + 1] = line end
  local first, last = (lines[1] or ""):match("^%S+%s+(%d+)%s+(%d+)")
  first, last = tonumber(first), tonumber(last)
  if not first or first > 97 or last < 122 then return nil end
  local class
  for code = 97, 122 do
    local line = lines[code - first + 2] or ""
    local quote = line:sub(1, 1)
    local after = quote ~= "" and line:find(quote, 2, true)
    local open = after and line:find("%S", after + 1)
    local mark = open and line:sub(open, open)
    local shut = mark and line:find(mark, open + 1, true)
    local this = shut and line:sub(open + 1, shut - 1)
    if not this or (class and this ~= class) then return nil end
    class = this
  end
  return class
end

-- the text of the htf file that tex4ht reads for a font. tex4ht drops
-- the last character of the font's name and size until a file exists, as
-- cmr.htf for cmr10, ec.htf for ecrm1095, and cs-lmcs.htf for
-- cs-lmcsc10, then reads the file that an alias file names on its first
-- line, as .lm-ec in Baskervaldx-Bol-tlf-t1.htf.
local htf_finder
local function htf_path(name)
  for length = #name, 1, -1 do
    local path = htf_finder:find_file(name:sub(1, length) .. ".htf", "other text files")
    if path then return path end
  end
end
local function htf_text(name)
  htf_finder = htf_finder or kpse.new("luatex", "tex4ht")
  for _ = 1, 5 do
    local path = htf_path(name)
    local text = path and files.read(path)
    local alias = text and text:match("^%.(%S+)")
    if not alias then return text end
    name = alias
  end
end

-- the fonts whose htf sets their lower-case letters in tex4ht's
-- small-caps class (one whose Font_Css line in the .lg has font-variant:
-- small-caps), by name and size, as ptmrc7t.htf does for mathptmx's
-- \textsc. The page shows such a font's lower case in small caps
-- already, and font-variant on the font's span would also set its
-- capitals, spaces, and periods in the face's small-caps forms, which
-- are narrower than the PDF's: the span of "Const. " is 1.2px narrower
-- in Chrome at 12pt. htf is the function that gives a font's htf text.
function M.drawn_caps(lg, fonts, htf)
  local caps, drawn = {}, {}
  for key, rule in lg:gmatch('Font_Css%("([^"]*)"%):%s*([^\n]*)') do
    if rule:find("font%-variant:%s*small%-caps") then caps[key] = true end
  end
  if not next(caps) then return drawn end
  for _, font in ipairs(fonts) do
    local name = font.name .. font.size
    if drawn[name] == nil then
      local text = htf(name)
      local class = text and M.htf_lower_class(text)
      drawn[name] = class and caps[class] or false
    end
  end
  return drawn
end

-- adds rules for the fonts whose tex4ht CSS gives no weight, slope, or
-- small caps where NFSS loaded the font for one (M.nfss_faces). Many of
-- tex4ht's alias htf files give only a family or font-name, which is not
-- CSS, as Baskervaldx-Bol-tlf-t1.htf, and a font without an htf, as
-- ntx-Regular-tlf-sc-ot1 or fvmb8t, has no rule. The text of a
-- small-caps font without an htf is in lower case, as its glyphs' codes.
function M.font_faces(context)
  local log = files.read(context.dir .. "/" .. context.input .. ".log") or ""
  local faces = M.nfss_faces(log)
  local given, fonts, lg = lg_fonts(context)
  local drawn = M.drawn_caps(lg, fonts, htf_text)
  local rules, seen = {}, {}
  for _, font in ipairs(fonts) do
    local name = font.name .. font.size
    local face = faces[name] or {}
    local rule = given[name] or given[font.name] or font.size == "" and given[(name:gsub("%d+$", ""))] or ""
    local declarations = {}
    if face.bold and not rule:find("font%-weight") then declarations[#declarations + 1] = "font-weight: bold;" end
    if face.slope and not rule:find("font%-style") then
      declarations[#declarations + 1] = "font-style: " .. face.slope .. ";"
    end
    if face.caps and not rule:find("font%-variant") and not drawn[name] then
      declarations[#declarations + 1] = "font-variant: small-caps;"
    end
    if #declarations > 0 and not seen[font.class] then
      seen[font.class] = true
      rules[#rules + 1] = (".%s{%s}\n"):format(font.class, table.concat(declarations, " "))
    end
  end
  insert_rules(context, rules)
end

-- the rule that gives the font spans no larger than the text, and inline
-- math set smaller (tex8web-math.tex), a line height of 0 in a paragraph,
-- a table cell, or a caption, so that each line is as high as its
-- block's line height in the block's font. A font with a larger ascent less descent than the text's would
-- make its line taller, and so would a smaller span in Chrome, which
-- rounds the leading above it down to whole pixels. tex4ht's font spans
-- hold only text. A larger span keeps its line height, and so does a
-- span in a listing, whose lines have their own font
local function span_line_height(classes, css)
  local sizes, seen = dom.font_sizes(css), {}
  local each, larger = {'.mathjax-inline[style*="--tex8web-math-size: 0."]'}, {}
  for _, class in ipairs(classes) do
    if not seen[class] then
      if (sizes[class] or 100) <= 100 then each[#each + 1] = "." .. class else larger[#larger + 1] = "." .. class end
    end
    seen[class] = true
  end
  -- (a larger span in a table row whose rule ends the row, which gives
  -- spans the line height 0, has the body's again: css/tex8web.css,
  -- --tex8web-cell-leading, which no other cell sets, so that the span
  -- inherits there)
  return (":is(p, li, dd, dt, td, th, figcaption, .caption) span:is(%s):not(pre *) { line-height: 0; }\n"):format(table.concat(each, ", "))
    .. (#larger > 0 and (":where(td) span:is(%s):not(pre *) { line-height: var(--tex8web-cell-leading); }\n"):format(table.concat(larger, ", ")) or "")
end

-- the luma of the oklab color l, a, b: its sRGB channels, clipped, weighed
-- as hue-rotate() keeps them (Filter Effects)
local function luma(l, a, b)
  local sum, weights = 0, {0.213, 0.715, 0.072}
  for i, v in ipairs({darksvg.linear(l, a, b)}) do
    v = math.min(1, math.max(0, v))
    sum = sum + weights[i] * (v <= 0.0031308 and 12.92 * v or 1.055 * v ^ (1 / 2.4) - 0.055)
  end
  return sum
end

-- the filters of a theme switch's cover on a page with a page color
-- (css/tex8web.css, .tex8web-cover), from light mode and from dark mode,
-- and their inverses for the pictures under it. invert(1) and
-- hue-rotate(180deg) turn a color's luma over and keep it, and contrast()
-- and brightness() then take the new mode's background and text to the
-- old mode's, as css/tex8web.css's rules give them for each mode. Each
-- step clips the channels to 0 to 1, so the one that shrinks them comes
-- first
local function cover_filters(context)
  local page = context.page
  local pl, pa, pb = darksvg.oklab(darksvg.rgb(page.color))
  local tl, ta, tb = darksvg.oklab(darksvg.rgb(page.text))
  local light, dark
  if page.dark then
    dark = {luma(pl, pa, pb), luma(tl, ta, tb)}
    light = {luma(page.other, pa, pb), luma(math.min(tl, 1 - tl), ta, tb)}
  else
    light = {luma(pl, pa, pb), luma(tl, ta, tb)}
    local k = math.min(1, 0.14 / math.max(math.sqrt(ta * ta + tb * tb), 1e-9))
    dark = {luma(page.other, pa, pb), context.text_color and luma(math.max(tl, 1 - tl, 0.75), ta * k, tb * k)
      or luma(darksvg.oklab(0xE3, 0xE3, 0xE3))}
  end
  local properties = {}
  for _, switch in ipairs({{"light", dark, light}, {"dark", light, dark}}) do
    local from, new, old = switch[1], switch[2], switch[3]
    -- (the luma u turned over goes to slope * u + offset)
    local slope = (old[1] - old[2]) / (new[2] - new[1])
    local offset = old[1] - slope * (1 - new[1])
    local steps = {("contrast(%.3f)"):format(slope / (2 * offset + slope)), ("brightness(%.3f)"):format(2 * offset + slope)}
    local inverse = {("contrast(%.3f)"):format((2 * offset + slope) / slope), ("brightness(%.3f)"):format(1 / (2 * offset + slope))}
    if slope / (2 * offset + slope) > 1 then
      steps = {("brightness(%.3f)"):format(slope / (1 - 2 * offset)), ("contrast(%.3f)"):format(1 - 2 * offset)}
      inverse = {("brightness(%.3f)"):format((1 - 2 * offset) / slope), ("contrast(%.3f)"):format(1 / (1 - 2 * offset))}
    end
    properties[#properties + 1] = ("--tex8web-cover-from-%s: %s %s;"):format(from, steps[1], steps[2])
    properties[#properties + 1] = ("--tex8web-uncover-from-%s: %s %s;"):format(from, inverse[2], inverse[1])
  end
  return table.concat(properties, " ")
end

-- the document's page and text colors (page.build_data), which
-- css/tex8web.css's rules for them read
local function document_colors(context)
  local properties = {}
  if context.page then
    properties[#properties + 1] = ("--tex8web-page-color: %s; --tex8web-page-l: %.4f;"):format(context.page.color, context.page.l)
    properties[#properties + 1] = cover_filters(context)
  end
  if context.text_color then properties[#properties + 1] = ("--tex8web-text-color: %s;"):format(context.text_color) end
  return #properties > 0 and (":root { %s }\n"):format(table.concat(properties, " ")) or ""
end

-- inserts css/tex8web.css, the document's colors, and the font rules where
-- tex8web-core.tex marks their place in the document's stylesheet, then
-- adjusts the colors and the wide-screen query, and removes the comments
-- but tex8web's license line
function M.stylesheet(context)
  local path = context.dir .. "/" .. context.input .. ".css"
  local css = assert(files.read(path))
  local i, j = assert(css:find("/* tex8web.css */", 1, true))
  css = M.other_lists(css:sub(1, i - 1)) .. license .. "\n"
    .. assert(files.read(context.root .. "/css/tex8web.css")) .. document_colors(context)
    .. span_line_height(context.font_classes, css:sub(1, i - 1))
    .. font_css(context.roles) .. css:sub(j + 1)
  local f = assert(io.open(path, "w"))
  f:write(M.without_comments(M.wide_screens(M.colors_in_dark_mode(M.rules_in_text_color(css)))))
  f:close()
end

return M
