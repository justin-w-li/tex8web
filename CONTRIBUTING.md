# Contributing to tex8web

1. [Setup](#setup)
2. [Proposing a feature](#proposing-a-feature)
3. [How it works](#how-it-works)
4. [Testing](#testing)
5. [Updating MathJax or TeX Live](#updating-mathjax-or-tex-live)
6. [Releasing](#releasing)
7. [Reporting a problem](#reporting-a-problem)
8. [Files](#files)

## Setup

You need TeX Live 2026, Node 22 or later, and, for `npm run test:visual`, Chrome or Chromium.

```sh
git clone https://github.com/justin-w-li/tex8web.git
cd tex8web
npm ci
npm test
```

If you work with a coding agent, [CLAUDE.md](CLAUDE.md) is its instruction file.

## Proposing a feature

Before you build a feature, including a new `\Web*` command or page control, propose it to a maintainer, for example in an issue, with a sentence on how it improves reading. Build it once a maintainer agrees. Fixes that bring the page closer to the PDF need no proposal.

## How it works

### 1. tex4ht

tex4ht is configured by `tex8web.cfg` and the files in `tex/`.

- With tex4ht's `mathjax` option, the text is written as HTML, and the formula source stays in the page as LaTeX.
- Equations are numbered as in TeX, so the numbers agree with `\eqref`.
- Alignments are split at `\intertext`, and the parts are given the same columns in `js/tex8web.js`, so they line up as one alignment.
- The document is measured in TeX: the text width, heading sizes, link colors, and the space around theorems, lists, floats, captions, and display math. The measurements are passed to the stylesheet as `--tex8web-*` custom properties, with the text width in ems, so the column scales with the text size. Every static rule is in `css/tex8web.css`.
- A length that a document can change for one element is written on that element: `\tabcolsep` on each table, `\fboxsep` and `\fboxrule` on each `\fbox`, `\framebox`, `\colorbox`, and `\fcolorbox`, and `\labelsep` on each list.
- A size change within the text, such as `\small` or a footnote, is written by tex4ht as spans around the words, and the blocks around them stay at the body size. So the spacing of a list, theorem, algorithm, or box is given in ems of the body size, and each formula in that text is given its size as `--tex8web-math-size`, a multiple of the body size.
- Font spans are kept inside inline and block verbatim text, so the selected typewriter family and size are preserved. A verbatim block whose spans share one size, such as one after `\small`, holds its text in a box of that size, so its lines are as far apart as in the PDF, and the block keeps the text's size for its margins. Inline literals stay on one line on wide screens and in print, as in TeX, except in a margin note. On narrow screens and in margin notes, longer literals are boxes at their text width, limited to the column or note width, and can wrap between any characters. Short literals stay inline with their opening punctuation.
- List labels are typeset by TeX, so they match the PDF.
- A `\rule` in text is written as a box of its width, as a share of the text width, and its height, in ems of the body size. tex4ht writes a rule as underscores, which are left out by putting the rule between the specials `t4ht@[` and `t4ht@]`.
- `\,` and `\thinspace` in text are written as U+202F, the narrow no-break space. TeX does not break a line at their kern, which tex4ht writes as a space where a line can break, or as nothing in italic.
- A `~` is written as a space in a `tex8web-nbsp` span with `white-space: pre`, so it is as wide as a space in its font, as in TeX. tex4ht writes it as U+00A0, which is drawn at the font's U+00A0 width in Chrome and Firefox. `pre` keeps the space from collapsing. As `pre` is set on the box that holds the space, a line does not break after the space (CSS Text 3, section 5.1).
- A `~` or `\,` next to inline math is wrapped with the math in a `tex8web-nowrap` span by `text.no_break_spaces`. So are the characters right before inline math and the text and inline elements right after it, where a line may break in a browser but not in TeX: `($x$)`, `$i$th`, and `$n$\textsuperscript{th}`. The span reaches whitespace, a line end, an `\hfill`, or a qed box. Text, or a span of tex4ht's font, that holds the whitespace is split there. Safari breaks a line between inline math and a no-break space after it, even inside a `white-space: nowrap` span, unless the span reaches the next place where the line may break.
- The title is passed from one LaTeX run to the next by tex4ht, so the first draft build, with one LaTeX run, has no title.
- A heading's font is read in `\web@headsize` from its titlesec `\titleformat`, the style in its class's `\@startsection`, or memoir's part and chapter fonts. The font is tried in a box that is thrown away, and its size, family, weight, style, variant, and alignment are written as custom properties. A `\paragraph` or `\subparagraph` head is then configured without html4.4ht's `\bf`.
- With tocloft, the font of each table of contents level is read from `\cft<level>font` by `\web@tocfont`, as heading fonts are. The faces these fonts need are predicted in `lua/tex8web/assets.lua`, to be copied next to the page and listed for preloading.
- XCharter's T1 fonts put the f-ligatures in other slots than T1's, while tex4ht's font files for them use T1's slots or are missing. After LaTeX, `lua/tex8web/htf.lua` reads the fonts the DVI file uses and writes font files for these fonts, which tex4ht reads before its own. A family with another order is one more entry in its table.
- Settings lost under tex4ht, for example titlesec formats and tcolorbox options, are recorded in `tex/tex8web-hooks.sty`, which is loaded before the preamble.
- tex4ht redefines `\thechapter` at `\begin{document}` for book, scrbook, and memoir, which drops a form the preamble or a class built on these set, such as `\Alph` or a memoir chapter style. `tex8web-hooks.sty` keeps the form as the preamble ends, and puts it back inside tex4ht's `\if@mainmatter` test before the document's `\AtBeginDocument` code runs. It does so only where `\thechapter` still holds tex4ht's definition, so a form that the document sets in its own `env/document/before` hook stays. These classes' own form, `\@arabic\c@chapter`, expands as tex4ht's does.
- tex4ht runs LaTeX in DVI mode, where pdfTeX's driver option fails. `tex8web-hooks.sty` drops a `pdftex` option given to hyperref, graphics, graphicx, color, xcolor, pict2e, lscape, or changebar before each of these packages loads. For changebar, the option's second spelling, `PDFTeX`, is dropped too. The option is put back in the package's options after it loads, so that a second load with the option is no clash. A `pdftex` or `PDFTeX` option given to the class is dropped before the class loads from the global lists that packages read, `\@classoptionslist` and `\@raw@classoptionslist`. The class still receives the option and leaves it unused, so after the class it is dropped from `\@unusedoptionlist`, and LaTeX does not warn of it. trimclip, given the option by a document or by adjustbox, reads its dvips driver, `tc-dvips.def`, in place of `tc-pdftex.def`, through LaTeX's file substitution.
- A document may set `\pdfoutput=1`, which makes pdfTeX write a PDF and no DVI, and which packages read as they load to choose their driver. `tex8web-hooks.sty` sets `\pdfoutput` back to 0 before each file that LaTeX reads with its file hooks, at `\begin{document}`, and before each page is shipped out. A file read with the primitive `\input file` resets nothing.
- pdfTeX's primitives that write into the PDF, such as `\pdfliteral`, `\pdfximage`, and `\pdfstartlink`, stop LaTeX in DVI mode. `tex8web-hooks.sty` defines each one, before the document's first line, to read its keywords and arguments as pdfTeX does and to do nothing. The primitives that only warn in DVI mode, such as `\pdfinfo`, stay. `macros.lua` removes the same primitives, with their arguments, from the math and from the definitions that MathJax gets. `\pdfxformname` and `\pdfximagebbox` would stop at the missing form or image. Each `\pdfxform` globally steps a count register after it reads its box number, `\pdflastxform` is that register, and `\pdfxformname` is `\number`. pdfTeX gives the form's object number in `\pdflastxform`. Every object written into the PDF before the form takes an object number too. Such objects are a page shipped out, with its fonts and links, a form made with `\immediate`, an image, and the objects that packages such as hyperref and TikZ write. So the register differs from the PDF's number whenever any object comes before the form. pdfTeX's `\pdfxformname` is the count of every `\pdfxform` in the run (`pdf_xform_count` in `pdftex.web`), and pdfTeX-mode drivers run `\pdfxform` too: graphics' `pdftex.def` for a picture clipped with `trim` or `viewport`, `pgfsys-pdftex.def` for shadings and fadings, and hyperref's `hpdftex.def` for form fields. These drivers do not load in DVI mode, so the register does not count their forms, and after one of them the name is smaller than the PDF's. `\pdfximagebbox` expands to a zero length. `macros.lua` leaves `\pdfxformname` and `\pdfximagebbox` alone. In `tex8web-hooks.sty`, expl3's copies of these primitives, such as `\tex_pdfxform:D` and `\tex_pdfxformname:D`, get the same definitions, and the copies of the primitives that only warn stay. `macros.lua` leaves the copies. `\pdfprimitive` runs a primitive's own meaning, past these definitions. In `tex8web-hooks.sty`, `\pdfprimitive` is an expandable macro that runs these definitions for their names, and the primitive `\pdfprimitive` for any other name. expl3's copy, `\tex_primitive:D`, is the same macro, and pdftexcmds' copy, `\pdf@primitive`, is made the same after pdftexcmds loads. pdftexcmds makes no copy when `\pdfprimitive` is not the primitive. In a write with LaTeX's `\protect`, such as a line of the table of contents or an index entry, the macro stays with the name after it, as pdfTeX's `\pdfprimitive` does. `macros.lua` removes `\pdfprimitive` and `\pdf@primitive` from the math and leaves the name after them.
- At `\begin{document}`, tex4ht reads `<name>.4ht` for each name in LaTeX's file list, `\@filelist`, at the first file of that name. A file of the document's own, read from its folder and not a file of a package or class (a `.sty`, `.cls`, `.def`, `.clo`, `.cfg`, `.ldf`, or `.fd`), marks its name as done for tex4ht in `tex8web-hooks.sty`, unless a file of that name was read before from outside the document's folder, or as a package's or class's file. A name is never marked when the document's file can be a copy of a plain TeX macro file that a `.4ht` configures: when TeX's tree has a `.tex` file of that name, such as `epsf.tex`, and for the macro files that TeX Live does not ship as `.tex`, such as `psfig.tex` and `diagrams.tex`. These names are listed in `tex8web-hooks.sty`. A file of that name read later from outside the document's folder, or as a package's or class's file, such as the package, or a `.def` file that a package reads, clears the mark and moves the document's file to the end of `\@filelist`, so that the `.4ht` file is read after the ones it needs. Files that skip the file hooks, such as the style files biblatex reads with `\@@input` and lists with `\@addtofilelist`, clear the mark at `\begin{document}`, before tex4ht reads the `.4ht` files: a name still marked is cleared when `\@filelist` holds a file of that name that the document's files did not mark. The file hook neither marks nor clears for a file read with a folder in its name, or through `\input@path`, which is listed with its folder. A `.sty` or `.cls` beside the document is marked too when `tex8web.mk4` finds it is not a copy of the tree's file of that name: when it does not name every macro that the `.4ht` file patches with `\pend:def` or `\append:def` (or `\pend:defI`, `\pend:defII`, and so on), or the environment of an `\end<env>` target, among those the tree's file names. When there is none, it is marked only when the tree's file names `\@obsoletefile`, as `slides.sty`, which loads the slides class, and the document's file does not name every control sequence that the tree's file names outside comments. A file whose name the tree lacks is marked only when the tree has a file of that name with the other extension, as `exam.cls` for an `exam.sty` beside the document. tex4ht configures publishers' classes that TeX Live lacks, such as `aa.cls`, and authors put them beside their documents. `tex8web.mk4` lists the marked `.sty` and `.cls` files in `<jobname>.ownpkgs` in the build directory. A file in a folder on `TEXINPUTS` outside TeX's trees and tex8web's folder counts as one from the document's folder, in the file hook and in `\@providesfile` below. `tex8web.mk4` lists those folders, as kpathsea expands them, in `<jobname>.texinputs` in the build directory, which `tex8web-hooks.sty` reads as strings. A folder name with `%`, `#`, or `'` would stop LaTeX on its command line. tex4ht's `\@providesfile` also lists the name a file gives in `\ProvidesFile`, such as `glossary.tex`. `tex8web-hooks.sty` wraps `\@providesfile` to mark that name when a file of that name is beside the document or in a folder of `<jobname>.texinputs`, or when no file has the name, as for a file in a subfolder of the document or a file that gives another file's name. The current file does not count. The primitive `\input` runs no file hook and leaves the reading file current, so a file that a package in TeX's trees, such as one in `TEXMFHOME`, reads that way is marked too. A name with a package's or class's extension, and a name listed as a plain TeX macro file, stay unmarked. `biblatex.sty` reads the styles and localization files (`.bbx`, `.cbx`, and `.lbx`) with the primitive `\input`, wherever its copy is, and tex4ht configures some of them. The name of such a file is marked only when the document reads the file: with the primitive `\input` from the main document, from a file the main document reads that way, or from a marked file, or with LaTeX's `\input` by a path to a folder of the document or by an absolute path. So a biblatex style beside the document that biblatex reads stays unmarked. A name with a comma stays in braces in `\@filelist`, as LaTeX writes it.
- Without titlesec, a chapter's spacing is read from the class's `\@makechapterhead`, which is kept in `tex8web-hooks.sty` before tex4ht empties it at `\begin{document}`. The command is run in a box that is thrown away, and its `\vskip`s are counted, with each `\vspace` taken as one. Three are taken as the space above, between label and title, and below, as in report, book, and memoir. Any other count, or a negative space, leaves the stylesheet's spacing, as does a class without `\@makechapterhead`, such as mwrep.
- A part's spacing is read the same way from the class's `\part`, with the class's `\@part`, which the .4ht files replace. The part's page breaks, counter, and table of contents line are turned off, and each `\vfil` is counted as a fill. Two skips are taken as the space above and below, as in article. A fill above or below is not written, and the stylesheet gives the part a chapter's space there.
- A heading right after a part, a chapter, a section, a subsection, or a subsubsection has no space above in the PDF, as `\@startsection` and titlesec add none while `\if@nobreak` holds. The stylesheet gives such a heading no margin above. Under titlesec's option `largestsep`, titlesec adds that space with `\addvspace`, and the two margins collapse instead. `<html>` then has the class `tex8web-largestsep`. After a heading from titlesec, whose space ends with `\vskip\z@skip`, the PDF has the sum of the two spaces there, which the page does not reproduce.
- hyperref loads nameref, and these commands are wrapped by nameref: the class's `\@sect`, `\@ssect`, `\@part`, `\@spart`, `\@chapter`, and `\@schapter`, and `\@opargbegintheorem`, `\@begintheorem`, `\descriptionlabel`, and longtable's `\LT@c@ption`. Of these, tex8web reads only `\@part`. The class's `\@part` is taken from `\NR@part`, where nameref keeps it. ntheorem's `\@begintheorem` is read too, but each ntheorem style defines it again, which removes the wrapper. Under tex4ht, `hyperref.sty` is read only up to `\MaybeStopEarly`, so hyperref's own patches after that line do not apply, and only nameref's wrappers remain. Load hyperref in a fixture for code that reads a command that nameref wraps, as `test-part` does.
- A warning from `\web@needs` is given when a command that tex8web patches is no longer defined in tex4ht or in a package. In the tests, this warning is a failure.

### 2. HTML passes

tex8web runs bibtex or biber, makeindex, makeglossaries, and the passes in `lua/tex8web/`. The steps, and the TeX search paths for the files loaded by `tex8web.cfg`, are set in `tex8web.mk4`, so a build without `-e tex8web.mk4` fails.

make4ht reads a page that is not well-formed XML, as after a stray end tag, with LuaXML's HTML reader. That reader puts a character reference that follows a start tag into the tag's last attribute, and drops the character after a numeric reference. So `tex8web.mk4` replaces the reader's functions for character references, and `test-htmlread` checks the text of such a page.

Before LaTeX's first run, each directory of the document is made in tex4ht's build directory (`-B`). LaTeX writes the `.aux` of `\include{dir/file}` to `dir` there, and cannot make that directory. Hidden directories, `build`, links, and the build directory itself are skipped. LaTeX reads a file that is missing from the build directory from the document's directory. So, for each `.aux`, `.xref`, and `.4tc` of the document beside it that the build directory lacks, an empty file of that name is made there too. Then the first run does not read the files of an earlier build beside the document, written by other package versions or packages. The same holds for each list beside the document: a file named for the document whose extension is a list's. The document's TeX sources, such as its `.tex`, `.sty`, `.cls`, `.clo`, `.def`, `.4ht`, and `.cfg` files, and its `.txt` files are never hidden, nor are the `.aux`, `.bbl`, `.ind`, and `.gls`, which the other steps handle, or backref's `.brf`, whose current back references a draft build shows from its one run, as pdflatex does. The lists of LaTeX, titletoc, listings, and algorithm are lists: `.toc`, `.lof`, `.lot`, `.ptc`, `.plf`, `.plt`, `.lol`, and `.loa`. So is an extension that the `.aux` beside the document, or the `.aux` of an `\include` that it reads with `\@input`, names in `\@writefile`. So is a file under a name of minitoc's numbered lists, such as `.mtc1`, `.stc2`, or `.M1` under its `shortext` option, when a line holds `\mtc@string`, which minitoc writes in each entry and coffee line. Such lines need not hold `\contentsline`, and no `.aux` names these lists. A file of the document under such a name, such as a `.F90` source, holds no `\mtc@string`, and the build reads it. Under tex4ht, minitoc writes no numbered list of its own: minitoc splits the `.toc`, and tex4ht sends the table of contents through the `.4ct`. So minitoc's mini tables are empty, also when such a file beside the document is current, and a status line names each file under such a name that is not read. A file also counts as a list when a line starts with `\contentsline {`, with the space that `\addcontentsline` writes after the command, or when every line starts with a command and a space, as `\write` gives them. The last case covers a list under an extension the document chose, with only `\addtocontents` writes such as babel's `\babel@toc`, and no `.aux` beside. tex4ht sends the table of contents and the standard lists through the `.4ct`. The `\@starttoc` of article.4ht reads every other list, as one under an extension the document chose with tocloft's `\newlistof`, amsart's `\@starttoc` reads every list, and titletoc reads its partial lists with `\@input`. A file the document reads, such as a package of its own, usually has no such space when written by hand, and the build reads it. A line copied by hand from a list file keeps the space, so a file made only of such lines is hidden as a list is. Only such files are made: tex4ht.sty builds the table of contents from an empty `.4tc`, and warns on an empty `.xref`. Draft mode makes no empty `.aux`, `.xref`, or `.4tc`, so its one run takes its references from a current `.aux` beside the document, as pdflatex does. Draft mode still hides the lists, as a list from a build with other packages may stop its one run. No empty `.tmp` is needed: tex4ht.sty writes the `.tmp` in the build directory before reading it.

PDF and EPS pictures are converted by `assets.copy`, not by t4ht. html4.4ht's conversion names the picture relative to the document's directory. t4ht runs it in the build directory, where Ghostscript does not find the file, and the conversion writes the PNG beside the picture, in the source. So `tex8web-text.tex` writes each such picture's file and page in its `<img>`, and `assets.copy` runs Ghostscript from the document's directory, with the PNG written in the build directory at 300 dpi. A PDF picture's bounding box comes from extractbb when no `.xbb` file is beside it, so a picture with no size, or with only a height or a scale, is as large as in the PDF. When extractbb cannot read it, without shell escape or with a space in the file name, `tex8web-text.tex` writes the size asked for in the `<img>`, and `assets.convert` applies it to the PNG's size. The PNG keeps the picture's extension in its name, as `fig.pdf-1.png` for page 1, so `fig.pdf` and `fig.eps` never share one. A PNG left there by an earlier build is kept if it is newer than its picture. A failed conversion leaves no PNG, and the build reports it. An EPS picture with a PNG of its name beside it shows that PNG instead, as in html4.4ht. pdfpages' `\includepdf` and `\includepdfmerge` give one such picture for each entry of pdfpages' list of pages, which expands its ranges. Every such picture after the first on the page has `loading="lazy"`, since each is a whole page at 300 dpi. `assets.convert` gives each picture with `loading="lazy"` the PNG's aspect ratio as `aspect-ratio:auto`, so the picture has its height before it loads, and the text below it does not move when it loads. pdfpages.4ht passes the raw `pages=` value instead, and in DVI mode pdfpages does not read a PDF's number of pages, so `tex8web-text.tex` replaces both, with the number read from extractbb. When extractbb cannot read it, the number is pdfpages' `lastpage` hint, or 1.

A picture named with `../` or an absolute path is copied to `tex8web-pictures/<hash>/`, with the hash of its path. make4ht is kept from copying the `.lg`'s entry for such a picture. make4ht appends the entry's path to the output directory, so a `../` path would go outside the output directory, and an absolute path would put the writer's folders inside it. Only entries with the extension of a picture or a conversion are kept from make4ht (`assets.lg_leaves`). Other entries, such as the files of `\Configure{AddCss}` and `\AddFontFace`, are copied by make4ht.

A box that holds a picture that dvisvgm draws, such as a TikZ picture saved with `\sbox`, can be placed inside another such picture. tex4ht does not nest pictures. It ends the outer picture at the inner one's end, and dvisvgm fails on the outer picture, whose SVG groups are not closed. So after LaTeX, `dvi.nested_pictures` overwrites with spaces every tex4ht special inside a picture that holds another, which keeps the DVI's offsets. tex4ht then cuts one picture, and dvisvgm draws the inner pictures in it, as in the PDF. dvisvgm does not nest locks of the bounding box, so an inner lock made while another is on is overwritten, and so is its unlock. Otherwise the inner unlock would end the outer lock and let what follows widen the outer picture. These locks are overwritten in every picture, as a rotation or scale in a picture whose bounding box is locked, such as a TikZ picture, also locks the bounding box. The inner pictures' baseline marks are overwritten too, as `text.pictures` reads the first mark in the SVG.

Math in a box saved with `\sbox`, `\savebox`, or `lrbox` is set twice in `tex8web-math.tex`. Its source is written for MathJax, as elsewhere, and its glyphs are typeset as in a picture, between the specials `t4ht@[` and `t4ht@]`. Where the box is placed in the text, tex4ht skips the glyphs, and the page holds the MathJax formula. Where the box is placed in a picture, tex4ht drops the source, and dvisvgm draws the glyphs, so the picture shows the math and the box's lines break as in the PDF. In such a box, a `$$` display is set as one display, without the empty display that tex4ht's `\everydisplay` puts before it, and the text after an amsmath or LaTeX display environment starts without a space. LaTeX measures a list label with `\sbox`, so a label's math is set twice too, with no change to the page. A siunitx quantity in such a box is set by siunitx's own math commands, which tex4ht replaces with source for MathJax elsewhere.

An `\includegraphics` in a picture that dvisvgm draws is written by `tex8web-text.tex` as an empty `<image>` of the file's size, in a `dvisvgm:raw` special that names the graphic's file and page. tex4ht's graphics driver, dvips.def, writes `em: graph` and `PSfile=` specials, which dvisvgm does not draw. dvisvgm's `dvisvgm:img` special looks for its file only in the build directory, and embeds no PDF or EPS. The `<image>` sits in an `<svg>` of the graphic's size, whose `viewBox` is the part kept by `trim` or `viewport`, and which hides the rest only with `clip`, as dvisvgm.def does. `\rotatebox` and `\scalebox` in such a picture write dvisvgm.def's `<g transform>` in place of dvips.def's `ps:` specials, which dvisvgm draws only with Ghostscript's library. They give dvisvgm the bounding box of the turned or scaled box, and lock the bounding box while the box inside is drawn. `text.pictures` fills the `<image>` with the graphic as a `data:` URI, because the SVG is shown through an `<img>`, which loads no other file. So each picture embeds its own copy of the graphic, and a large PDF, converted at 300 dpi, makes a large SVG. A PDF or EPS graphic is converted to a PNG first, as for an `<img>`, and the PNG is not copied next to the page. Such a picture's `<img>` has the class `tex8web-graphic`, which keeps it uninverted, on white, in dark mode. In a picture that dvipng draws, in a document without TikZ, dvips.def's specials stay, and dvipng draws an EPS. In a saved box, tex4ht writes only the graphic's `<img>`, in a box of no size, and drops that `<img>` in a picture. So such a box also holds the graphic as a picture would, between `t4ht@[` and `t4ht@]`. Where the box is placed in a picture, dvisvgm draws the graphic, and the box is as large as in the PDF.

A TikZ node draws a saved box as TeX set it, outside a picture, so `\__web_saved_start:` in `tex8web-math.tex` sets some commands as LaTeX does while the box is set. latex.4ht's `\centering` sets `\leftskip` to zero. In a saved box, `\centering` keeps LaTeX's `\leftskip`, and the `\rightskip` and `\linepenalty` it sets, which tex4ht's `\HtmlEnv` resets at the start and end of each environment. latex.4ht's `\fbox` and `\framebox` drop their frames. In a saved box they set LaTeX's frame, with its rules and kerns between `t4ht@(` and `t4ht@)` and between `t4ht@[` and `t4ht@]`, where tex4ht writes no rule or space. So the box's HTML keeps its `span.fbox`, and dvisvgm draws the frame. html4.4ht's `center` leaves two empty lines above its text. In a saved box, the first line is kept with no height, and the text starts the second as far below the line above as in the PDF. A `center` that the document renews with a copy of the one before, as with `\let\oldcenter\center`, is patched in the same way. In the new `center`'s text, the first macro that has no parameters and holds `\item` is replaced by its text, and that text is patched. The macro may sit inside an argument's braces, as in `\@firstofone{\oldcenter}`. `\item` may be in the macro's own text, or in the text of a macro it calls, in a chain of up to three macros. Such a chain comes from a document that renews `center` twice, each time through a `\let` copy of the one before. So a copy after other commands, as in `\oldcenter\small` or `\setlength{\topsep}{0pt}\oldcenter`, is patched, also where the document renews `center` after `\begin{document}`. A `center` of another form is left as it is. `\sbox` and `\savebox` keep the end of the paragraph before them out of the box, with `\SaveEndP`, as html4.4ht does for `lrbox`.

bibtex runs in the build directory, with `BIBINPUTS` and `BSTINPUTS` set to the document's directory. kpathsea looks up a name that begins with `./` or `../` only from the current directory. So for bibtex's run, such names in the `\bibdata` and `\bibstyle` lines of the `.aux` are made absolute from the document's directory. The `.aux` that LaTeX wrote is put back after bibtex, as make4ht would count a changed `.aux` as a reason for one more LaTeX run. LaTeX writes the `\bibdata`, `\bibstyle`, and `\bibcite` lines of a file read by `\include` to that file's `.aux`, which the main `.aux` names with `\@input`. So these names are made absolute in that `.aux` too, and it is put back in the same way. For bibtex's run, an empty `.aux` stands in for a file that `\includeonly` leaves out, which has no `.aux` until a build includes it, as bibtex reports an error for a missing one. After bibtex, biber, makeindex, and makeglossaries, LaTeX runs again until the main `.aux`, `.4tc`, and `.xref` and the `.aux` of each included file stop changing. make4ht's `autohtlatex` checks only the first three, so a changed entry of a bibliography in an included file would leave the old label in the text. When `kpsewhich` does not find a `.bib` named in `\bibdata` or in biber's `.bcf`, and a `.bbl` sits beside the document, bibtex and biber are skipped. The `.bbl` in the build directory is then removed, so LaTeX reads the one beside. The same holds when neither bibtex nor biber runs, as for a document that reads its `.bbl` with `\input{\jobname.bbl}`. As in latexmk, only biber's names that end in `.bib` and are neither glob patterns nor URLs are checked, and a name found in the build directory, where `filecontents` writes, counts as found. When the build directory is the document's directory, its `.bbl` is the one beside and stays. The first LaTeX run reads the `.bbl` beside the document, as the build directory has none. That `.bbl` may come from an earlier build with another backend or style. When the run then gives LaTeX errors, it is made again with an empty `.bbl` in the build directory, and only the errors of the second run are shown. Any error counts, as make4ht's log parser names the `.aux` or the config for biblatex's and natbib's errors in a `.bbl`. The `.bbl` is not hidden from the start: a current one, which latexmk leaves after a PDF build, writes its `\bibcite` lines in the first run, and saves a LaTeX run. The build directory keeps the `.aux`, `.bbl`, and `.bcf` of the last build. When that build used biblatex and this one does not, or the other way, and the first run gives errors, the run is made again with that `.aux` or `.bbl` empty. biblatex writes `\abx@aux@` lines to the `.aux` with any backend, and a first line of `% $ biblatex auxiliary file $` to its `.bbl`, which tell the two kinds apart. natbib writes `\NAT@force@numbers` to the `.aux` when the `.bbl` has an entry without author-year data, and the next run gives an error for an author-year style. A `.bbl` that bibtex made with another style gives that line even when only some of its entries lack such data. So when the first run writes that line and the `\bibstyle` differs from the style that the build directory's `.blg` names, the run is made again with an empty `.bbl`. The line is removed from the earlier `.aux`, and from the `.aux` of each included file, first. The `\bibstyle` is read from these files too. The run is made again with or without errors, as the error comes only in the run after bibtex. A draft build writes the new style to the `.aux` but runs no bibtex, so the `.blg` still names the earlier style. When the build directory is the document's directory and a `.bib` that `\bibdata` names is missing, the `.bbl` there is the one beside the document, which bibtex will not write again, so it is kept. The `.aux` of an `\include`d file is read only through the main `.aux`. biber runs when the build directory has a `.bcf`, so the `.bcf` of an earlier build is removed before the first run. biblatex writes it again in each run when it uses biber. biber writes its `.bbl` only at the end of its run, so the empty `.bbl` is removed before bibtex or biber runs. When biber fails or is missing, LaTeX then reads the `.bbl` beside the document.

The first LaTeX run also reads a sorted index or glossary file beside the document, as makeindex and makeglossaries write the build directory's file only after that run. When the run gives errors and such a file is beside the document, the run is made again with an empty file of that name in the build directory, which makeindex or makeglossaries then replace. Those names are known only from the first run: the indexes that `tex8web-hooks.sty` records in the `.aux`, the document's index (`jobname.idx`) when the run wrote one, and, when the document has `\makeglossaries`, each glossary's output file, named in the `\@newglossary` lines of the `.aux`. glossaries writes those lines without `\makeglossaries` too, and `\@istfilename` only with it, which `index.lua` also tests before it runs makeglossaries. A `.idx` that an earlier build left in the build directory is removed before the first run. A current file beside a document without other errors gives no extra run. With other errors, the run is made again with that file empty too, as for a `.bbl`. When makeindex or makeglossaries then fails, each empty file that it did not write is removed before the next LaTeX run, so that run and later builds read the file beside the document, as the PDF build does, whether it is current or stale. The empty file is dated 1970, so a file that makeindex wrote empty, for an index without entries, stays. A file beside a document that sorts none is read, as in the PDF, also when the document has errors.

#### Macros in math (`macros.lua`, `preamble.lua`)

MathJax is not given the preamble, so tex8web translates the macros defined there for it. Definitions are collected from the document, from the local packages it loads, and from the files that the document and these packages `\input` or `\include`. Files are read in the same order as in TeX. Later definitions replace earlier ones, except that `\providecommand` keeps an existing definition. Only macros used in the math are added to the page, so the rest of the source is not published.

The math and the definitions it uses are rewritten where MathJax reads LaTeX differently:

- `\hspace*` becomes `\hspace`. MathJax reads the `*` of `\hspace*` as its dimension. The page has no line break for the star to keep the space at.
- `\protect` is dropped. A class writes `\thanks` text with `\protected@xdef`, which puts `\protect` before each robust command in its math.
- tex4ht's `\mathrm@@`, which `\protected@xdef` leaves for `\mathrm` (`fontmath.4ht`), becomes `\mathrm`, and the same for `\mathbf`, `\mathit`, `\mathsf`, and `\mathtt`.
- `\m@th` is dropped. It sets `\mathsurround`, the space around a formula, to zero, and MathJax adds no such space. MathJax does not know `\m@th`. After a control word, `\m@th` becomes a space, which ends the word. Any other space would show in the text of `\text` or `\hbox`.
- `\mathsurround\z@`, which `\m@th` expands to in the table of contents, is dropped in the same way. A name `\let` to `\m@th` is defined as nothing.
- An empty inline formula, such as hologo's `$\m@th$` in its BibTeX logo, is removed, as it sets nothing in the PDF. A formula between two spaces stays, as in `a $ $ b`: the PDF sets both spaces, and without the formula the page would join them. A space that `text.sized_math_spaces` moved into a removed formula stays at the formula's size, in a `tex8web-math-space` span.

amsmath's matrices can be written as the macro pairs that `\begin` and `\end` run, such as `\bmatrix ... \endbmatrix`. LaTeX accepts these pairs, and MathJax has only the environments. `macros.lua` defines `\bmatrix` for MathJax as `\begin{bmatrix}` and `\endbmatrix` as `\end{bmatrix}`, and the same for `Bmatrix`, `vmatrix`, `Vmatrix`, and `smallmatrix`. A document's own definition replaces these. Under amsmath, the code in `tex8web-math.tex` that numbers the rows of a display treats each pair as an environment, so a `\\` inside the matrix ends no row. It does so only for the names whose two macros still have amsmath's meanings at `\begin{document}`, which `tex8web-hooks.sty` lists in `\web@envpairs` before tex4ht redefines them. A document that defines `\bmatrix` again, with an argument for example, keeps its rows numbered as before.

In the text of MathJax's textmacros extension, `js/tex8web.js` defines `\text`, `\mbox`, and `\hbox` as groups. These commands appear in MathJax's text in `\text{\text{E}}`, `\textbf{\text{E}}`, `\text{a \mbox{b}}`, and a macro whose body is one of them used inside `\text`. LaTeX sets the inner argument in the font around it. Without the definitions, MathJax shows an error such as "\text is only supported in math mode" in place of the formula.

In math, `js/tex8web.js` defines `\hidewidth`, which MathJax lacks. A cell that starts with it is set at the right of its column, one that ends with it at the left, and one with it on both sides centered, as MathJax does for `\hfill` at a cell's start or end. Outside a table, `\hidewidth` is nothing, where `\hfill` is an error.

Only the CSS and dvips color names are defined in MathJax. tex8web adds these colors as `\definecolor` lines:

- colors defined in the document with `\definecolor` and `\colorlet`
- colors from the `dvipsnames`, `svgnames`, and `x11names` options of xcolor
- xcolor names that have other values in CSS, for example `green` and `orange`
- mixes and complements, for example `red!50!black` and `-ink`

Color names are looked for in every word in braces in the math, so a color named in a macro argument is found too.

The color lines are placed before the macros, because the MathJax run is restarted by a `\definecolor`, and in the restarted run a repeated `\DeclarePairedDelimiter` is an error. Such errors are logged in `tex8web.js` as lines that start with `tex8web:`, and the checks fail on these lines.

Each color is recorded in `tex8web-hooks.sty` as defined by xcolor. The values are written at the end of the document, in the color's model: gray, CMYK, or RGB. In `macros.lua`, mixes are computed in xcolor's model, converted as in xcolor, and rounded once. The color models missing from MathJax are added in `tex8web.js`: `HTML`, `Gray`, `cmy`, and `cmyk`.

#### Indexes (`index.lua`)

In place of page numbers, makeindex is given a count of the `\index` commands. The counts start at 1000001, so that no number in an entry's text is mistaken for a count. Each count becomes a link back to its `\index` command, shown counted from 1. makeindex is run with `-r`, so consecutive counts are not joined into ranges. Under tex4ht, no command is run by imakeidx, so the makeindex command of imakeidx is recorded in the `.aux` by `tex8web-hooks.sty`. The ids of the `\index` commands can change after the first LaTeX run. minted, for example, writes no ids for the lines of a listing that is not in its cache until the second run. So before each later LaTeX run, makeindex runs again on each index whose `.idx` changed since it was sorted, and LaTeX runs again while one did. An index whose `.idx` does not change costs no extra run. A warning names an index whose `.idx` still changes after the last of these runs, as its links may name missing ids.

#### Other passes

The other passes are for:

- the color of text after a `\color` declaration
- spacing
- the space around theorems and captions, which TeX knows only inside them, moved from a mark onto the block. With the caption package's `position=auto`, a caption's place at the top or bottom of its float is told from the page: caption reads it from `\prevdepth`, which is changed by the anchor that tex4ht puts at the start of a float.
- text after `\hfill`, which is set at the right, and line ends at `\break` and `\linebreak`
- the alignment of a paragraph cell from its `\centering` or `\raggedleft`
- a `<wbr>` where url.sty may break a URL, in a `\url`, a `\path`, and a `\nolinkurl`. The text of a `\nolinkurl` is put in a span by `tex8web-text.tex`.
- the width of each picture drawn by dvisvgm, such as a TikZ picture, as a share of the text width, read from the SVG file and multiplied by the factors of each `\scalebox` or `\resizebox` around the picture (from marks that `tex8web-text.tex` writes around the scaled box, since dvisvgm draws the picture at its natural size), and its `vertical-align`, from the position of its TikZ `baseline`, written into the SVG. An `\includegraphics` with a size in these boxes is scaled too. A converted PDF picture whose bounding box TeX could not read is a 72bp square in the DVI, so a `\resizebox` that holds only this picture gives it the width or height asked for, written on its mark, in place of the factor. A negative factor mirrors or turns over either kind of picture with a `transform`. A mirror around a `\rotatebox` goes on its `span.rotatebox`, before the rotation. A picture turned over is lowered by the height it is shown at, as graphics.sty swaps the box's height and depth. Each lowering is a share of the picture's width, with the width capped at the column's width (`--tex8web-column`), so a picture that `max-width` shrinks to the column keeps its share below the baseline. A picture shrunk to a narrower box, such as a list item, is lowered by too much. An opened picture keeps these mirrors, without the rotations.
- [links to headings](DOCUMENTATION.md#links-to-headings) and theorems
- the removal of tex4ht's source-line comments
- meta tags and the page controls
- the `<main>` element around the text. tex8web runs make4ht's `fixinlines` filter immediately before this pass, because the filter is applied only to the top level of the body.
- the files the page needs, copied next to the page
- the font faces used in the text, listed for preloading by the inline script: those of Latin Modern, or of TeX Live for a document in Times, Charter, or similar fonts. The faces are found from the font families named in the build element and from the font classes in the page.

### 3. MathJax sizes

These sizes differ between TeX and MathJax's TeX input, and are set as in TeX in `js/tex8web.js`:

- `\big` and its relatives
- scripts and scripts in scripts, at the document's script sizes, as 8pt and 6pt in an 11pt document, where MathJax sets them at 70.7 and 50 percent
- the glyphs of the math extension font in an 11pt or 12pt document, which stay 10pt, as described below
- the rows of arrays and alignments
- a fraction's bar, as wide as the wider of the numerator and denominator, and the null delimiter space on each side, where MathJax's bar reaches 0.1em past each end and the fraction is 0.2em wider
- a radical's rule, the space above it, and the clearance below it, where MathJax's Latin Modern Math font has a rule 0.075em thick and a clearance about 0.045em larger, so that a radical can come out a size larger
- the space between the columns of arrays and matrices, and at the edges of an array, from `\arraycolsep` at the start of the document
- line breaks in inline math, after relations and never at a space
- the columns of an alignment split at `\intertext`
- amsmath's thin space after `\cdots` and `\dots` before a closing delimiter or at the end of an inline formula, and after `\cdots` before a comma, a semicolon, or a period, which MathJax's TeX input leaves out
- a period or colon in an operator name, which amsopn sets as punctuation, also in the operators of `\DeclareMathOperator`, which `preamble.lua` starts with `\webmcodes` for this
- mleftright's `\left` and `\right`, after a document calls `\mleftright`: an empty opening atom and a closing atom, where MathJax makes an inner atom, which has more space around it

In an 11pt or 12pt document, the math extension font, cmex or lmex, stays 10pt unless a package such as fixcmex scales it. Every glyph TeX takes from this font is drawn at 10pt: the sizes of a delimiter, a radical, or a wide accent above its first, the pieces of a delimiter and of `\overbrace` and `\underbrace`, and large operators. A size is chosen by the sizes of these 10pt glyphs. `tex8web-page.tex` reads the font's size from `\fontdimen6\textfont3`, as `exscale` in tex8web-config, in ems of the body. When `exscale` is not 1, `scaleExtensionGlyphs()` in `js/tex8web.js` sets each such mo's scale in MathJax's layout to `exscale`. The mo's size is chosen again at this scale, and the mo stays centered on the axis of the text. Horizontal arrows keep the size of the text, since TeX takes them from other fonts. The check is `test-math-exscale` in `npm run test:visual`.

`tex8web-page.tex` reads the script sizes from `\sf@size` and `\ssf@size` in math, as `script` and `scriptscript` in tex8web-config, in ems of the body. `sizeScripts()` in `js/tex8web.js` scales scripts by these sizes. The scales of a script, a scriptscript, and a scriptscript in a script are named as MathJax names its sizes, in `size` attributes styled by MathJax's CSS, which `prerender.mjs` reads. The check is `test-math-script-size` in `npm run test:visual`, which measures a bracket's height, 1em in the TFM files of lmr6, lmr8, and lmr10.

`tex8web-page.tex` reads the extension font's default rule thickness from `\fontdimen8\textfont3`, and the symbol font's x-height from `\fontdimen5\textfont2`, as `rulethickness` and `xheight` in tex8web-config. `fitRadicals()` in `js/tex8web.js` gives a radical these parameters, which TeX uses for its rule, the kern above the rule, and the clearance below it (the TeXbook, appendix G, rule 11). The check is `test-math-radical` in `npm run test:visual`.

A `\mathclap` or `\clap` around a whole display has its content's width in `js/tex8web.js`, so that a display wider than the column can be scrolled to its left end.

Latin Modern Math, MathJax's `mathjax-modern`, is the math font of a document in Computer Modern. In version 4.1.3, it differs from the PDF in 13 ways, which `matchModernFont()` in `js/tex8web.js` changes before the font is made:

- `\mathbb` has capitals of another design. New Computer Modern's double-struck capitals are used, which are AMS's msbm. Other double-struck characters, such as `\Bbbk` and `\mathbb{1}`, keep Latin Modern Math's design.
- `\mathcal` and its bold have capitals of another design. cmsy's calligraphic capitals are used.
- The skews and combining offsets set accents off center, as a skew of 0.303em on the italic a, where TeX has 0.022em. New Computer Modern's are used for each character that is as wide in both fonts: those of its data in `tex-chtml.js` for the characters loaded with the font, and a table of those of its dynamic files for the characters of mathjax-modern's dynamic files, loaded when one is first used.
- The italic corrections of the math italic letters are shorter than cmmi's, as 0.062em for the italic f, where cmmi's is 0.108em. TeX adds a letter's italic correction after it, so the letter sits closer to a parenthesis, an operator, or a relation than in the PDF. cmmi's are used, which lmmi shares.
- Scripts start 0.033em further right than in TeX, and a superscript after a letter with an italic correction a further 0.05em and 5 percent of the correction, which make up for the short italic corrections of MathJax's fonts. Scripts start where TeX starts them: a subscript at the base's width, and a superscript at its italic correction.
- A letter inside a word of `\text` or an operator name keeps its italic correction, as 0.051em after the f of "for". MathJax marks such a letter with a `noic` attribute, but styles the attribute only for a letter with an optical correction, which mathjax-modern's letters have not. A style is added for each letter with an italic correction.
- MathJax's CHTML output does not kern. cmmi's kerns are added as spaces after a character by `adjust()`, as -0.111em in `P,`. They are between a math italic letter and a comma, a period, or a slash, between a slash and some capitals, and between d and some letters. The letters of a word in an operator name, `\mathrm`, or `\text` are kerned by a margin after a letter, as -0.083em between V and a. The kerns are lmr's when the letters kern as Latin Modern's, and cmr's otherwise. `tex8web-page.tex` reads which: for math from `\textfont0`, as `mathrm` in tex8web-config, and for `\text` from the text's encoding and family, as `textrm`. cm-super's T1 fonts kern as lmr does. The tables are those of the 10pt fonts, which differ from the 12pt fonts' by about 0.002em.
- `\widehat` and `\widetilde` have seven sizes, where cmex has three, so a wide accent can be wider than in the PDF, as 0.919em over ab, where TeX has 0.556em. cmex's three sizes are used, the widest also over anything wider, as in TeX.
- The larger sizes of the delimiters and large operators are another design, wider than cmex's: 0.667em for a 3em `[`, where cmex's is 0.583em, and 0.999em for a display integral with its italic correction, where cmex's is 0.944em. cmex's glyphs are used for the sizes above a delimiter's first, and for the text and display sizes of the large operators that cmex has, such as `∑`, `∫`, and `⋃`. MathJax's TeX font boxes the display operators other than the integrals 1.4em tall, as tall as their glyphs, where cmex boxes them 1.6em tall, with 0.1em above and below the glyph. TeX places the limits from these boxes.
- Delimiters have more sizes than in cmex: eight of `(`, where cmex has five of `(`, `[`, `{`, `⟨`, `⌊`, `⌈`, and `/`, and two of an arrow, where cmex has one size of an arrow, a bar, or `\lgroup`. So a delimiter can be shorter or taller than in the PDF, as 1.095em around an inline fraction or 1.349em for `\big\uparrow`, where TeX has 1.2em. A delimiter with five sizes in cmex has cmex's, and another has its first size only. Each is built from pieces past its sizes. An arrow or `\lgroup` is built from mathjax-modern's pieces, narrower than cmex's: 0.5em for `↑`, where TeX's is 0.667em. A radical taller than 3em is built from mathjax-modern's pieces, 0.64em each where cmex's are 0.6em, so it can be up to 0.12em taller than in the PDF. Of `|` and `‖`, cmex has only a piece to repeat, so the bars are built to the height asked, from cmex's pieces: mathjax-modern's pieces of `‖` are 0.057em from its sides, where cmex's are 0.145em. Latin Modern Math's `‖` is 0.398em wide, so it is drawn as its `∥`, which is cmsy's `‖`, 0.5em wide. Text copied from a page without MathML has `∥`.
- `\overbrace` and `\underbrace` have braces thinner than cmex's. They are built from cmex's pieces, as TeX builds them.
- `√` in `\text` hangs below the baseline, as the radical of `\sqrt` does. It is raised to the baseline: its box in MathJax's layout, from which scripts are placed and rows sized, by `getVariantChar()` of MathJax's text node, and the glyph and its box on the page by a style. The font's data and style are shared with `\sqrt` and `\surd`, which hang.
- The dots of `\ldots`, `\cdots`, `\vdots`, and `\ddots` are closer together than in TeX. Each stays one character in the MathML, for speech, and is drawn as the font's dots with six-per-em spaces between them, or with text shadows for the dots that go up. Text copied from a page without MathML has these dots and spaces, or one dot for `\vdots` and `\ddots`.

The tables are checked by `test/unit/modern-font.test.mjs` against MathJax's fonts, and the italic corrections and kerns against the TFM files of cmmi10, cmr10, and lmr10. The test prints the new tables when they differ. The page is checked by `test-mathfont` in `npm test` and `npm run test:visual`, the italic corrections and the starts of scripts by `test-math-italic-correction`, the words and kerns by `test-math-font-kerns` and `test-math-word-kerns`, and the boxes of the display operators by `test-math-display-op`, all in `npm run test:visual`.

#### Math fonts

The glyphs that `matchModernFont()` takes from cmsy and cmex are in `fonts/mjx-lm-*.woff2`, with the data of MathJax's TeX font. The TeX font has glyphs of the same boxes at the same code points, but with thicker strokes: its calligraphic S has 1.18 times the ink of cmsy's, and its widest tilde 1.57 times. `fonts/make-math-fonts.py` copies the outlines of Latin Modern's lmsy10, lmbsy10, and lmex10, which are those of cmsy10, cmbsy10, and cmex10, to the TeX font's code points. Each glyph is raised as the TeX font raises it onto the math axis. The same fonts make the same files. `js/prerender.mjs` loads these files from `fonts/` and cuts them down with MathJax's fonts. On a page that is not prerendered, `assets.lua` copies them next to the page. The check is `test-math-glyph-weight` in `npm run test:visual`, which measures the ink of each glyph on a canvas against the area of the PDF's glyph.

### 4. Prerendering

tex8web runs MathJax in Node with `js/prerender.mjs`, configured as in the browser, and saves the typeset math in the page. The prerendered page is also lighter.

Prerendering is skipped without `node_modules/`, when `node_modules/` holds a MathJax other than the version pinned in `package.json`, or with `TEX8WEB_NO_PRERENDER` set to any value. The result is [a page built without Node](DOCUMENTATION.md#without-node).

The code in `tex8web.js` depends on MathJax internals, so the MathJax version is pinned in `package.json`.

#### No assistive MathML

By default, hidden MathML copies of the formulas are added by MathJax: a quarter of a long page's markup, and most of its layout time on a phone. The copies are removed in prerendering, or kept with `TEX8WEB_MATHML=1`. This variable is set in the tests, and the math is checked through the MathML.

#### Speech

Each formula has `role="math"` and its speech as an `aria-label`. The speech is made by MathJax's semantic enrichment, and the math is changed by it. So the page is typeset a second time only for the speech, with the math adjusted for the speech rule engine. Without this adjustment, Γ would be spoken as "normal Gamma", `^\top` as "raised to the down tack power", and the degree sign `{}^\circ` as "composed with".

Most of the prerendering time is spent in the speech rule engine, so each formula's speech is saved in a speech cache for the next build. The cache key is made of:

- the input to the speech rule engine: the enriched MathML and the speech options
- the MathJax version
- the text of `prerender.mjs` and `prerender-rules.mjs`

The speech cache is the file named in `TEX8WEB_SPEECH_CACHE`, or else `<page>-speech.json` among tex4ht's files. For builds by the test tools, the variable is set in `test/lib/build.mjs` to `build/<document>.speech.json` in the document's directory, so all builds of a document outside tex8web share one speech cache, for example several runs of `npm run regress`.

#### Fewer elements

Wrappers that add nothing to their children's box are removed, for example one-character tokens and `mjx-mrow` in left-aligned math. A long document goes from 67,000 elements to 40,000. On a phone, the page is restyled during scrolling, in time that grows with the number of elements. The math is checked by `npm run test:visual` against the math typeset by MathJax in the browser.

#### Preloaded fonts

Without preloads, each font is fetched when first used, and the page is laid out again after it arrives. The fonts are listed by `assets.lua` and `prerender.mjs` in `data-fonts` on the inline script `js/tex8web-fonts.js`, and the preload links are inserted by this script. No links are inserted when the page is opened from disk: a preload from disk is refused in Safari, and then none of the page's fonts are loaded. The links have `crossorigin`, because `@font-face` fonts are fetched in CORS mode: without it, each font is fetched twice.

#### Subset fonts

The fonts of MathJax, Latin Modern, TeX Gyre, and XCharter are cut down to the document's characters with [subset-font](https://github.com/papandreou/subset-font). A long page's fonts go from about 380 KB to 140 KB.

#### No clipping

Each character is clipped to its box by MathJax. In Safari, each clipped character is put in a separate layer, which slows scrolling, so the clip is removed in the stylesheet.

#### Unknown macros

An unknown macro is drawn by MathJax as its name, in red. During prerendering, these macros are listed in a warning that starts with `tex8web:`.

### One page for each document

A build with a tex4ht split option, a number or `splitat=` in `\Preamble`, is stopped in `tex/tex8web-core.tex`. A build with `\CutAt` in the config is stopped in `page.build_data`, where the page is found without tex8web's build elements. Both cases are checked with `test-split.tex` and `test-cutat.tex`.

## Testing

The checks of each test script are listed in its header comment.

### Which checks to run

- Run `npm test` before every commit.
- Run `npm run test:visual` before a commit that touches the math path, where MathJax in Node and in the browser can differ:
  - `js/tex8web.js`, `js/prerender.mjs`, and `tex/tex8web-math.tex`
  - the MathJax configuration in `tex/tex8web-page.tex`
  - `lua/tex8web/macros.lua`, `preamble.lua`, and `source.lua`
  - the scripts in `page.lua`
  - the MathJax version in `package.json`
- Run `npm run test:visual` before a commit that touches `js/tex8web-page.js`, the styles of an [opened picture](DOCUMENTATION.md#opening-a-picture), or the space in tables, boxes, arrays, description lists, cases environments, or an author-year bibliography. The checks of these run only in `test/page.mjs`, listed in its `checks` table.
- Run `npm run test:visual` before a commit that touches `test/lib/chrome.mjs`, `test/shots.mjs`, or `test/visual.mjs`, as their tests run only in `npm run test:visual`.
- For other changes, run `npm run test:visual` at the end of a batch and before opening a pull request.
- Give a bug fix a test where practical: a Lua unit test in `test/unit/`, or a fixture check in `test/run.mjs`.
- Check a visual change with screenshots from `node test/shots.mjs`, wide and narrow, light and dark, next to the PDF.
- Compare your documents before and after your change with `npm run regress`.
- Before opening a pull request, check that your branch changed only the test pages it meant to with `npm run test:compare`.

### Commands

- **`npm test`**: the Lua unit tests in `test/unit/`, then `test/run.mjs`. Every document in `test/fixtures/` and `examples/` is built by `run.mjs` into `build/test/<document>/` and checked. Build one document with `node test/run.mjs <name>`. The build log is in `build/test/<document>/make4ht.log`.
  - The tests of the test tools run beside the builds: `test/unit/prerender.test.mjs`, `modern-font.test.mjs`, `slots.test.mjs`, `builds.test.mjs`, `realbuild.test.mjs`, `regress.test.mjs`, and `tools.test.mjs`. Most use stand-ins for make4ht and docker, set up in `test/lib/stubs.mjs`. The real make4ht is run in `realbuild.test.mjs`, and a real Chrome in `regress.test.mjs`.
  - `test-mathescape.tex` holds the formulas where tex8web's escaping of formula source (`\alteqtoks`) could differ from tex4ht's. It is built a second time by `run.mjs` with `test-mathescape-stock.cfg`, in which tex4ht's escaping is restored, and the two pages must be the same.
- **`npm run test:visual`**: `test/visual.mjs`, then `test/page.mjs`, with Chrome and the network. `test/chrome.test.mjs` and `test/shots.test.mjs` run beside them, so their output is mixed in.
  - `visual.mjs`: each page, prerendered and typeset by MathJax in the browser, compared screen by screen
  - `page.mjs`: the page script, the reader's place kept as a window crosses the width of a wide screen, with and without scroll anchoring, and on a reload, the tint of a linked equation, the text and controls at another default font size, the space in tables, boxes, arrays, and description lists, the rows and columns of cases environments, the indents of an author-year bibliography, and the mirror of an opened picture, tested on the fixtures that have each feature. Run it alone with `npm run test:page`, or some of its checks with `node test/page.mjs <check>...`.
  - `chrome.test.mjs`: tests of `test/lib/chrome.mjs`, among them its offline mode: a page tries to reach a local server over TCP and UDP, to make a DNS lookup, to read a file outside its directory, and to download a file, and none of these must happen. The same page is also loaded without the mode, so that each way out but the download is shown to work when nothing blocks it.
  - `shots.test.mjs`: tests of the comparison of two builds in `shots.mjs`, and of `--review`
- **`npm run examples`**: the PDF and page of each example, built into `examples/<name>/build/`, and the published site, built into `build/site/`.
- **`node test/shots.mjs`**: screenshots of a page, a comparison of two builds, the band of one element (`--clip`, with `--pad` px of what is around it), a measurement (`--eval`), or the screens of a first review (`--review`): the top, the table of contents, the middle, and the bibliography, wide and narrow, with the text each starts with, to find the PDF's page. Other options: a script run on the page first (`--then`), an emulated touch screen (`--touch`), one window of another size (`--window`), another default font size in px (`--font-size`), and a page kept from the network (`--offline`). Use `--offline` for a page built from a source you do not trust, as its script may send what it reads. Offline, every host name and IP address fails to resolve, WebRTC sends no UDP, and downloads are refused. A request of the page or its frames is also aborted unless it is for a `data:` URL or a file of the builds given to `shots.mjs`. Requests of workers and sandboxed frames are not checked so, and only the host rules stop them. Progress is printed on stderr, as a long page takes minutes. Compare the screenshots with the PDF page, rendered with `pdftoppm -png -r 100 -f <n> -l <n> -singlefile <pdf> <out>/pdf`.
  - In a comparison, a page is shot in strips of several screens, because a Chrome capture costs the same at any height. Only differing strips are decoded (`test/lib/png.mjs`) and compared screen by screen, so each screen matches a separate shot of it. The first eight differing screens for each width and color scheme are written (`--keep <n | all>`), and all are listed.
  - With `--expect look`, the comparison of each width and color scheme ends at the first strip that differs.
  - With `--cache <dir>`, the comparison results for the old build's strips are saved as JSON, keyed by a hash of the old build's files, the `shots.mjs` options and sources, and the Chrome version. Checkouts can share the directory, which is never pruned: delete it when it grows.
- **`npm run regress -- <documents>`**: builds of your documents, checked and compared with their baselines, as described in [DOCUMENTATION.md](DOCUMENTATION.md). `regress` is made of the tools above: builds with `test/lib/build.mjs`, the checks of `test/lib/check.mjs`, `diff.mjs`, and `shots.mjs` only if the HTML changed.
  - The script is run by npm in the tex8web directory, so relative paths are taken from `INIT_CWD`.
  - With `--latexmk`, `build/pdf.lock` in the document's directory is held during the PDF build, so two latexmk runs never write to the same `build/pdf` at once. Without `--latexmk`, build the PDFs linked in the config before you run `regress`. With `--contain`, latexmk runs with `-outdir=build/pdf`. With `--shell-escape`, latexmk runs with `-shell-escape`, and make4ht with `--shell-escape`. Before it runs, each directory of the document is made in `build/pdf`, as LaTeX writes the `.aux` of `\include{dir/file}` to `build/pdf/dir` and cannot make that directory. latexmk makes one such directory per run, up to its limit of five runs. `-bibfudge-` runs bibtex in the document's directory, so a `.bib` or `.bst` named by a path that begins with `../` is found.
  - With `--contain`, make4ht and latexmk run through `test/lib/contain.mjs`, in the image of the `Dockerfile`, with the limits listed in its header comment. LaTeX runs with TeX Live's restricted shell escape, its default. latexminted, which minted runs, fails every minted document when the document's directory is read-only, so the `Dockerfile` patches it. tex8web, its `node_modules`, the document's directory, the config and the files directly in its folder that a config can input or load (`.tex`, `.sty`, `.cls`, `.cfg`, `.def`, `.fd`, `.clo`, `.ldf`, and `.4ht`), but not its dotfiles, its links, the folders in it, the other files, or a file whose name holds a comma, a quote, or a line break, which Docker's `--mount` cannot take, and the `--root` directory, if given, are mounted read-only, at the same paths. The page, tex4ht's directory, the directory that LaTeX's run is saved in, and the document's `build` are mounted writable, and the stamps and logs are not. A source that holds anything but files and directories, such as a symbolic link or a FIFO, is refused before the host reads it, and so is a mount whose path holds a symbolic link. With `--root`, the source is the whole `--root` directory, and the stamp covers its files in place of the document's directory. `regress.mjs` checks the whole root once, after it cleans each document's `build`. Each build checks the root again without its `build` directories, which other builds may be writing, and which the stamp leaves out. `regress.mjs` refuses an `--out`, `--baseline`, or `--shots-cache` in the root, as the stamps or the check of the root would read what a container writes there. After each command, even one that `run()` killed, `build.mjs` runs `contain.mjs --clean` on the directories the command wrote. Each command's container is labeled with each of its writable directories, and `--clean` removes every container labeled with any of the directories it is given. Then it starts another container, with the same limits and with a name and a watcher like a command's. That container gives the owner back read and write on everything in the directories, and removes all but files and directories, and every path of 1000 bytes or more. Anything removed fails the build. A killed build may have left such entries, so a contained build runs `--clean` before it reads the source. That run covers the document's `build` and the build's page, tex4ht, and LaTeX directories. `regress.mjs --contain` runs `--clean` on the document's `build` before it reads the source. A build empties the directories it mounts rather than removing them, as Docker Desktop on macOS can fail to remove or mount a directory again right after a container used it. With `--contain`, `regress.mjs` resolves the symbolic links in the paths it is given, and refuses a document argument that is itself a link. The PDF's lock is kept in `$TMPDIR`, out of the source's reach. Only `TEX8WEB_*`, `SOURCE_DATE_EPOCH`, and `FORCE_SOURCE_DATE` reach the container from the environment. `regress.mjs --texinputs dir` passes `--texinputs dir` to the runner, which sets `TEXINPUTS` in the container to those directories and TeX's own folders. The runner refuses a directory that is not in one of its mounts, or whose path holds a symbolic link. The stamp of a contained build also covers the runner with its arguments, and the `Dockerfile`, so a host build is never reused as a contained build, or the reverse.
  - The screens of a changed page are compared as soon as the page is built, with `--shots-cache <dir>` passed to `shots.mjs` (`<out>/shots-cache` by default).
- **`npm run test:compare -- [names]`**: every document in `test/fixtures/` and `examples/`, or the named ones, built on your checkout and at the commit where your branch left main (`git merge-base main HEAD`), and each pair compared as `regress` compares a page with its baseline. It lists each document as unchanged, changed, looking different, new, removed, or failed, in the output and in `build/compare/compare.json`. Differing screens are in `build/compare/compare/<name>`. It exits 3 if a page changed, looks different, is new, or was removed, 1 if a build or comparison failed, and 2 on a usage error, without a merge base, or when the merge base has another `package-lock.json`. A document that fails to build on both sides is unchanged, as some fixtures are refused by design.
  - Your side is built as `npm test` builds it, into `build/test/<document>/html`, so the builds of an earlier `npm test` are reused.
  - The merge base is extracted with `git archive` into `<bases>/<commit>/tex8web`, which uses your `node_modules`, and is built with its own `test/lib/build.mjs`, documents, and configs. A merge base with another `package-lock.json` is refused. `<bases>` is `build/base` by default, or `--bases <dir>`. Several checkouts can share one directory, so that each merge base is built once.
  - A run holds `<bases>/<commit>.lock` from start to end, so no other run extracts or removes that base meanwhile, and two runs with one merge base run one after the other. Each run removes the bases that no worktree's branch left main at, unless another run holds their lock. Without `lockf`, as on Linux, no lock is taken, so share no `<bases>` there.
  - The examples keep the real date, so their pages at the merge base are built again on another day, and a run across midnight shows them as changed.
- **`npm run test:contain -- [cases]`**: the documents in `test/contain/`, each an attack on the host, built through `test/lib/contain.mjs`. Each build must fail or leave the attack without effect, with the expected line in its log, and leave no file outside its writable mounts and no container. The case `bibindex` builds a test fixture through the runner instead, which must match its build on the host. The case `root` builds a document that inputs a file two directories above it, which must fail without the source's root mounted and build with it. The cases `bibpath` and `includes` build a PDF with `regress.mjs --contain --latexmk`, which must build it: `bibpath` names its `.bib` and `.bst` by a path above its directory, and `includes` uses `\include` from six directories. The case `shellescape` builds a PDF and a page the same way, with minted and pdfpages, which run `latexminted` and `extractbb` under restricted shell escape. Its page must have minted's colors and the four pages of its PDF. The case `texinputs` builds a PDF and a page the same way, with a package from a folder given by `--texinputs`, and checks that the runner refuses a folder outside its mounts. The case `picparent` builds a PDF and a page the same way, with the source's root mounted. Its PNG and PDF pictures lie in `../graphics`, named by `\graphicspath` and by an import.sty chapter, and each `<img>` must name a copy inside the page's folder, with the source left as it was. It needs Docker, so `npm test` and CI do not run it.
- **`node test/diff.mjs <old> <new>`**: what changed in the HTML between two builds
- **`test/checklist.md`**: the checklist for comparing the page of `test.tex` with its PDF by eye

### Build slots

A build slot is a lock file in `$TMPDIR/tex8web-slots`, taken with `lockf` (`test/lib/slots.mjs`). One is held during every make4ht or latexmk build, and while every Chrome launched by the tests runs. The slots are shared by all test runs on the machine, so the machine does not swap during several test runs at once.

- One build slot for each 2 GB of memory beyond 4 GB, or as many as `TEX8WEB_SLOTS`, a whole number of 1 or more
- A message after 10 seconds of waiting for a build slot, and every minute after that
- No build slots without `lockf`, as on Linux
- A separate pool of two build slots for the tests of the test tools, set up in `test/lib/stubs.mjs`

### Reused builds

A build is not run again when its inputs match its stamp, in `build/test/<document>/html.stamp`. The stamp covers:

- the files in the `bin`, `css`, `fonts`, `js`, `lua`, and `tex` directories of tex8web, `tex8web.cfg`, `tex8web.mk4`, `package.json`, and `package-lock.json`
- the files in the document's directory, and the config
- the size and modification time of the PDF linked from the page
- the command arguments, and the `TEX8WEB_*`, `TEXINPUTS`, `TEXMF*`, `SOURCE_DATE_EPOCH`, and `FORCE_SOURCE_DATE` environment variables, except `TEX8WEB_SPEECH_CACHE` and `TEX8WEB_SLOTS*`
- the versions of MathJax and subset-font
- the versions of TeX and make4ht, and the last change to TeX Live

Each document is built with the same environment into `build/test/<document>/html` by `npm test`, `npm run test:visual`, `npm run test:page`, and `npm run test:compare`, so a build by one is reused by the others, with a message in the output. A failed build is never reused.

The LaTeX runs have a separate stamp: only the tex8web files that LaTeX reads, plus the day, for `\today`. After a change to other files, for example in `css/`, `js/`, `fonts/`, or the HTML passes, only tex4ht, t4ht, and the HTML passes run again. Reused LaTeX runs are noted in the build log.

The LaTeX stamp also leaves out `-B` and `-d`, which change only where the files go, and `TEX8WEB_NO_PRERENDER` and `TEX8WEB_MATHML`, which only the steps after LaTeX read. So `visual.mjs` builds each page typeset by MathJax in the browser from the LaTeX runs of the document's prerendered build, when their stamps match.

The build stamp has the day too, so a build from another day is not reused, as its `\today` would differ. With `FORCE_SOURCE_DATE`, the date is fixed by `SOURCE_DATE_EPOCH`, and the day is left out of both stamps. The test fixtures are built with the fixed date January 1, 2000, so their pages do not depend on the day.

To force a build in the tests, remove `build/test/<document>`, and for `visual.mjs` also `build/visual/<document>`, which holds the page typeset by MathJax in the browser. In `npm run regress`, remove `<out>/html/<name>.stamp`, and to run LaTeX again, `<out>/tex4ht/<name>.latex.stamp` too.

### A change that should not show

Build the pages before and after the change, then run `diff.mjs` on the two builds. If the HTML changed, run `shots.mjs` on them too, and look at every saved screen.

### Known gaps

The problems a document is allowed to have are listed in `test/expected.json`, each with its reason. Make each entry as specific as the message it matches. An entry that no longer matches anything is a failure until it is removed.

### Small known differences

Differences from the PDF too small for the [known limitations](DOCUMENTATION.md#known-limitations):

- **Math in a page built with Node is laid out from estimates**, not browser measurements, for example text in math without MathJax glyphs. A box can be a pixel or so off.
- **Radicals, and delimiters in a math font other than Latin Modern Math,** can differ slightly in size from the PDF, as they come from the MathJax font.
- **Dots in a subscript or superscript**, as in `x_{1,\ldots,n}`, are as far apart as outside it. In the PDF, the thin spaces between them are dropped there, so the dots take 0.83em where the page has 1.17em.
- **The space before inline math after a word in another font**, for example an algorithm2e keyword before its argument. It can be in the word's font without Node, and is in the text font with Node. The two pages can be a pixel apart, and neither always matches the PDF.
- **An `\fbox` or `\colorbox` in a line** is a few points taller than in the PDF. Its text is as tall as a line of the font, where TeX's box is as tall as its letters.
- **Text commands in math.** `\emph` in math is always italic, also in italic text such as a theorem, where the PDF sets it upright. `\textsc` in math is upright, without small capitals.
- **Two [H] algorithms of algorithm2e in a row** are 2em apart, the margins of both. In the PDF, they are about 1em apart.
- **A long caption of algorithm2e's plain, boxed, or plainruled style** ends short of the right edge where the PDF's caption reaches it.
- **A row taller than its strut** in an alignment or in mathtools' cases environments is `\lineskip`, usually 1pt, closer to the next row than in the PDF. In the PDF, `\openup\jot` raises `\lineskip` as well as `\baselineskip`, so such rows are `\lineskip` plus `\jot` apart.
- **A space at the end of the text in a starred cases environment**, as in `otherwise \end{rcases*}`, is dropped. In the PDF, the space is kept, so the column is an interword space wider.
- **Text in another size**, such as a footnote, is set by tex4ht at a whole percent of the body size, rounded down: 81% for 9pt text in an 11pt document, where the PDF has 82.2%. Its math is at the PDF's size, so the math can be up to 2% larger than the words around it.

### CI

On every push to main and every pull request, `npm test` and `npm run test:visual` run in CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)). CI runs in the TeX Live Docker image, pinned by digest. The parts of `npm run test:visual` run in parallel jobs: `visual.mjs` in shards (`--shard k/n`), each with every n-th document, and `page.mjs` with the tests of the test tools. A last job sums the subjects that each check of `visual.mjs` found in every shard (`--sum`), and fails a check that found none. The published site is also built in CI and published to GitHub Pages from main.

### The README screenshot

To make a new `.github/screenshot.png`:

1. Build the `custom` example and its PDF with `npm run examples`.
2. Render the first page of the PDF with `pdftoppm`, and take a wide, light screenshot of the page with `shots.mjs`.
3. Put the two images side by side, and keep the file under 300 KB.

## Updating MathJax or TeX Live

### MathJax

Move `mathjax` and every `@mathjax/*` package to the new version in one commit, and run:

- the `typeset` checks of `npm test`, for the internals that `tex8web.js` depends on
- `test/unit/modern-font.test.mjs`, for the tables of Latin Modern Math's letters, skews, wide accents, delimiters, large operators, bars, and braces in `tex8web.js`
- `npm run test:visual`, for the comparison of MathJax in Node with MathJax in the browser
- `npm run regress` on your documents, compared with their baselines

When the TeX font's files changed, run `python3 fonts/make-math-fonts.py` again ([Math fonts](#math-fonts)). It needs fontTools and brotli (`pip install fonttools brotli`) and TeX Live's lm fonts.

`js/prerender.mjs` also depends on these parts of MathJax:

- `TEXCLASS`, `postFilters`, and `walkTree` of `MmlTree`. The `postFilters` are the adjustment of the math for speech.
- `outputData.speech` of each formula in the second typesetting, and its words for a table of one row ("1 lines Line 1: ")
- the rendering of an unknown macro by the noundefined extension: an `mtext` with a `mathcolor`, holding the macro name
- `WorkerHandler.Speech` of `a11y/speech`, through which the speech is saved: its arguments, and that the label is left in `outputData.speech`
- the same formulas found in the second typesetting as in the first, in the same order. The formulas are paired by position, and an error is thrown when the counts differ.
- the CSS values read in `js/prerender-rules.mjs`: the rule of each removed tag, the rules of `mjx-math` and `mjx-script`, and the sizes of `[size]`. When one of these values differs, the pass that removes elements is skipped, and `npm test` fails with a line that starts with `MathJax:`.

### TeX Live

Take the new digest of `texlive/texlive:latest` for the CI image, and confirm that every test job passes. A warning from `\web@needs` means that a command that tex8web patches was changed in tex4ht or in a package.

## Releasing

Versions are `0.x`: a minor version for features and new `\Web*` commands, and a patch version for fixes.

1. Check that main is green on CI.
2. Update `version` in `package.json` and commit.
3. Tag the commit with `git tag -a vX.Y.Z -m "tex8web X.Y.Z"`, then run `git push origin vX.Y.Z`.
4. Run `gh release create vX.Y.Z`, with a few lines on what changed for users.

## Reporting a problem

Open an issue with the bug report template in [`.github/ISSUE_TEMPLATE`](.github/ISSUE_TEMPLATE). Include:

- the output of `tex8web --version`
- your TeX Live year, and the output of `make4ht -v` and `node -v`
- the smallest `.tex` file with the problem
- the make4ht output, and what you expected to see

## Files

| Path | Contents |
| --- | --- |
| `bin/tex8web` | the command to build a page |
| `tex8web.cfg` | the config for documents without a config |
| `tex8web.mk4` | the build file: search paths, build steps, HTML passes, and prerendering |
| `tex/tex8web-core.tex` | the entry point, with the four modules below |
| `tex/tex8web-math.tex` | the MathJax configuration, `\WebMathMacros`, the escaping of formula source, siunitx, equation numbers, `\intertext`, TikZ in display math, and the space around display math |
| `tex/tex8web-text.tex` | links, cross-references, theorems, `\hfill` and line breaks, `\rule` in text, the space in table cells, the alignment of paragraph cells, dcolumn's D cells, array's `\endtabular` in LaTeX pictures, the table of contents, lists, `\fbox` and `\colorbox`, bibliographies, boxes of framed and mdframed, algorithms (the ruled style of float, algorithmicx, algorithm2e), figures, the pages of pdfpages, `\WebTerm`, and TS1 symbols |
| `tex/tex8web-page.tex` | `<head>`, `\WebPDF`, `\WebUp`, `\WebColor`, `\color` as a declaration, colortbl's cell and row colors and `\rowcolors`, also in LaTeX pictures, and the measurements and heading fonts of the document |
| `tex/tex8web-boxes.tex` | tcolorbox boxes |
| `tex/revtex4.4ht` | the class revtex4: tex4ht's `revtex4.4ht`, read by its folder's name, with the sections after `\appendix*` |
| `tex/revtex4-2.4ht`, `revtex4-1.4ht` | the classes revtex4-2 and revtex4-1, for which tex4ht has no `.4ht` file: tex8web's `revtex4.4ht`, with the changes these classes need |
| `tex/tex8web-hooks.sty` | loaded before the preamble: settings lost under tex4ht, dcolumn's old names for `dcolumn.4ht`, `!` made ordinary while tex4ht reads its `.4ht` files, and `\web@needs` |
| `css/tex8web.css` | the page styles |
| `lua/tex8web/macros.lua`, `preamble.lua` | macros in math, and their colors |
| `lua/tex8web/source.lua`, `text.lua`, `page.lua` | HTML passes: formula source, colors, spacing, theorems in boxes, footnotes, links, page controls, the table of contents, meta tags, and scripts |
| `lua/tex8web/assets.lua`, `bibliography.lua`, `index.lua`, `prerender.lua` | the files next to the page and font rules, bibtex and biber, makeindex and makeglossaries, and prerendering |
| `lua/tex8web/htf.lua` | tex4ht's font files for fonts whose f-ligatures are in other slots than their encoding's |
| `lua/tex8web/dvi.lua` | the DVI file changed before tex4ht reads it: a picture inside another picture made part of it |
| `lua/tex8web/files.lua`, `dom.lua` | file and DOM helpers |
| `js/tex8web.js` | MathJax sizes set as in TeX |
| `js/tex8web-fonts.js` | the font preload links, written inline in the head of each page, before the stylesheet link |
| `js/tex8web-head.js` | the reader's theme and table of contents settings, applied before the page is drawn, and the direction of the transition to the next page. The settings are saved in `localStorage` as `tex8web-theme` and `tex8web-contents`. |
| `js/tex8web-page.js` | the page controls (the up button is a step back in history), footnotes, table of contents, [search field](DOCUMENTATION.md#search-field), [preview cards](DOCUMENTATION.md#preview-cards), and [opened pictures](DOCUMENTATION.md#opening-a-picture) |
| `js/prerender.mjs`, `prerender-rules.mjs` | MathJax in Node, and the MathJax CSS rules that the removal of elements depends on |
| `fonts/` | Latin Modern as WOFF2, the math glyphs of lmsy10, lmbsy10, and lmex10 with `make-math-fonts.py`, which makes them, and `LICENSE.txt`, which is copied with every page |
| `examples/` | the examples, and `index.tex`, the index of the published site |
| `test/` | `run.mjs`, `visual.mjs`, `page.mjs`, `examples.mjs`, `diff.mjs`, `shots.mjs`, `regress.mjs`, `compare.mjs`, `contain.mjs`, the `*.test.mjs` tests of the test tools, `unit/`, `fixtures/`, `contain/`, `expected.json`, `checklist.md`, and `lib/` |
| `Dockerfile` | the image of CI's TeX Live with Node, Poppler, and a patched latexminted, in which `test/lib/contain.mjs` runs a build whose source is not trusted |
| `.github/workflows/ci.yml` | CI and the published examples |
