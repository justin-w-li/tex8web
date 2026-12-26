# tex8web documentation

To change tex8web, see [CONTRIBUTING.md](CONTRIBUTING.md).

1. [Supported documents](#supported-documents)
2. [Building a page](#building-a-page)
3. [Publishing](#publishing)
4. [Your own config](#your-own-config)
5. [On the page](#on-the-page)
6. [Differences from the PDF](#differences-from-the-pdf)
7. [Checking your documents after an upgrade](#checking-your-documents-after-an-upgrade)
8. [Known limitations](#known-limitations)

## Supported documents

tex8web builds documents that pdfLaTeX builds, running LaTeX in DVI mode through tex4ht.

- **Supported:** the classes article, report, and book, the AMS classes, memoir, KOMA-Script, and classes of your own built on these.
- **Partly supported:** the classes revtex4, revtex4-1, revtex4-2, IEEEtran, acmart, tufte-handout, tufte-book, and exam, and any other class set in two columns, such as with the `twocolumn` option. tex8web builds the page and warns that it may differ from the PDF. A two-column document is shown in one column. Some of these documents give LaTeX errors, such as an acmart document or a tufte document with `\sidenote`.
- **Not supported:** beamer slides, documents for LuaLaTeX or XeLaTeX, and documents split into several pages. tex8web stops with an error and writes no page. tex8web does not run on Windows ([Platform](#platform)).

tex8web stops a document of the beamer class, or of a class built on it, with the error "beamer slides are not supported". To make a page of the frames, print them in an article with beamerarticle.

tex8web stops a document that loads fontspec, unicode-math, or luacode, or a package that loads fontspec, such as polyglossia, with the error "LuaLaTeX and XeLaTeX documents are not supported yet". To build the page, load these packages only under LuaLaTeX or XeLaTeX, for example in the `\else` branch of `\ifPDFTeX` from the iftex package. The page then uses the fonts of your pdfLaTeX build.

For a document split into several pages, see "One page per document" in [Building](#building), under Known limitations.

## Building a page

```sh
path/to/tex8web/bin/tex8web document.tex
```

tex8web builds the PDF with latexmk in `build/pdf/`, then writes the page to `build/html/document/index.html`, both next to your document. The page has a PDF button that links to a copy of the PDF. latexmk reads your `.latexmkrc`, and builds with pdfLaTeX whatever engine your `.latexmkrc` sets. If the PDF does not build, tex8web prints LaTeX's errors and builds no page. If the page does not build, see tex4ht's working files and logs in `build/tex4ht/document/`. To run tex8web as `tex8web` from any directory, run `npm link` in the tex8web directory, or add its `bin/` directory to your `PATH`.

The options:

- **`-c config`**: Read `config`, a config kept in another place, before the `tex8web.cfg` beside your document. See [Your own config](#your-own-config).
- **`-d out`**: Write the page to `out/` instead of `build/html/document/`. The path is relative to the directory you run tex8web from.
- **`-B aux`**: Write tex4ht's working files to `aux/` instead of `build/tex4ht/document/`. The path is relative to the directory you run tex8web from.
- **`--pdf file`**: Link the page to `file`, a PDF you built, instead of building the PDF. `file` is copied next to the page. The path is relative to the directory you run tex8web from. With both `--pdf` and `\WebPDF`, the page links to the PDF given with `--pdf`.
- **`--no-pdf`**: Build no PDF. The page has no PDF button, unless your config adds one with `\WebPDF`.
- **`--up url`**: Add an up button that links to the page above this one on your site, such as a list of your documents. The URL is relative to the page, for example `../index.html`. With both `--up` and `\WebUp`, the up button links to the URL given with `--up`.
- **`--page-url url`**: Give the page's published address, such as `https://you.github.io/notes/`, so that a shared link shows a picture of your PDF ([Shared links](#shared-links)). Give the full address, starting with `https://`. With both `--page-url` and `\WebPageURL`, the page uses the address given with `--page-url`.
- **`--icon file`**: Use `file`, an SVG, PNG, or ICO file, as the page's tab icon. `file` is copied next to the page. The path is relative to the directory you run tex8web from. With both `--icon` and `\WebIcon`, the page uses the file given with `--icon`.
- **`-m draft`**: Run LaTeX once, and skip the PDF, the bibliography, the index, and the glossaries. Draft builds are quicker, but references and citations can show as ??. The first draft build has no title, so the browser tab, the link preview, and the link to the top of the table of contents are empty until a later build. Its table of contents and its lists, such as the list of figures or one from KOMA-Script's `\DeclareNewTOC` or thmtools' `\listoftheorems`, are empty until a later build too. A list that a PDF build left beside your document can show that build's entries instead.
- **`--version`**: Print the tex8web version, and in a git clone the commit, for example `tex8web 0.1.0 (a1b2c3d)`. With uncommitted changes, `-dirty` follows the commit.
- **`-h`, `--help`**: Print the options, one line each.
- **`--shell-escape`**: Run LaTeX with full shell escape, for a document that runs commands TeX Live does not allow by default, as pythontex and the svg package do. The document can then run any command as you, with access to your files, so use this option only on a document you trust. The PDF is built with full shell escape too. The commands that TeX Live allows, such as minted's `latexminted` and `extractbb`, run without this option.
- **`--no-contents`**: Leave out the table of contents that tex8web makes for a document that prints none. See [Table of contents](#table-of-contents).
- **`--site [folder]`**: Build no page, and write a site of the pages in `folder`, by default `build/html`, to `build/site/`, or to the directory given with `-d`. See [Several documents on one site](#several-documents-on-one-site).
- Any other option is passed to make4ht. Put your document last.

The output directory contains:

- `index.html`, the page, and its stylesheets
- the pictures, as PNG files for PDF and EPS pictures, and the PDF
- the tab icon, as `favicon.svg`, `favicon.png`, or `favicon.ico`
- `tex8web-pictures/`, with a copy of each picture from outside the document's directory, such as one named with `../` or an absolute path
- `fonts/`, with Latin Modern, TeX Gyre or XCharter, the MathJax fonts, and `LICENSE.txt` with their licenses
- `tex8web-head.js` and `tex8web-page.js`, for the controls
- in a page built [without Node](#without-node), `tex8web.js` in place of the MathJax fonts

All paths in the page are relative, so you can publish the output directory as it is. The page is served at the directory's address, for example `https://you.github.io/repo/` on GitHub Pages. When you pass `-d`, give each document a separate output directory. The page of a second document replaces the first, and with Node, the fonts contain only the characters of the last document built. To link to a page from a file on your computer, name `index.html` in the link, as a browser opens no `index.html` for a link to a directory there.

### Several documents on one site

To publish several documents together, with a root page that links to each:

1. Build each document, with an up button to the root page:

   ```sh
   tex8web --up ../index.html lecture1.tex
   tex8web --up ../index.html lecture2.tex
   ```

2. In the same directory, run:

   ```sh
   tex8web --site
   ```

3. Publish `build/site/`.

`tex8web --site` copies each page folder of `build/html/` into `build/site/`, and lists the folders it copied. To leave out the page of a document you deleted or renamed, delete its folder from `build/html/`. To make a site of the pages in another directory, laid out as your site is, name that directory after `--site`, and give the output directory with `-d`. The output directory is emptied first, so it must be a site that `tex8web --site` wrote, or a new or empty directory, and must not hold `.git`.

The root page is built from a LaTeX file, so it looks like your pages. It has a heading with the name of the directory you run the command in, and the list of your documents, each title a link to its page. When all your documents are in one font, the root page is in that font too. To change the root page, copy [`tex/tex8web-index.tex`](tex/tex8web-index.tex) to `index.tex` in that directory, and edit it. `\WebSiteName` prints the name, and `\WebDocumentList` prints the list, so keep `\WebDocumentList` to see a new document without editing `index.tex`. A folder of pages with an `index.html` at its top keeps that file as its root page.

The fonts, scripts, and stylesheets that the pages have in common are put once in `tex8web-shared/`, so readers fetch them once for the whole site. Build every page with the same tex8web: a page built by another tex8web stops the command with a message that names it. After you rebuild a document, run `tex8web --site` again.

### Bibliographies, indexes, and glossaries

tex8web runs bibtex or biber when your document has a bibliography. If a `.bib` file that your document names is missing and a `.bbl` sits next to your document, tex8web uses that `.bbl`, as latexmk does, and the build prints the name of the missing file. For each makeidx or imakeidx index, tex8web runs makeindex with the style file given in its `\makeindex` options. Style files are looked up next to your document and in the `INDEXSTYLE` directories. For glossaries with `\makeglossaries`, tex8web runs makeglossaries. A style file set with `\noist` and `\setStyleFile` is looked up next to your document.

### Without Node

tex8web typesets the math with Node. tex8web warns and builds without Node when:

- `npm ci` has not been run in the tex8web directory
- `node_modules` has a different MathJax version from the one in `package.json`
- typesetting the math with Node fails

In a page built without Node, the math is typeset in the browser with MathJax from jsDelivr, so readers need a network connection to see it. The fonts are not cut down to the characters your document uses. The tab has no icon, unless you set one with `--icon` or `\WebIcon`. To build without Node on purpose, set `TEX8WEB_NO_PRERENDER` to any value.

### Building with Docker

tex8web's image holds TeX Live, Node, and tex8web, so you need only Docker. Build the image once, in the tex8web directory:

```sh
docker build -t tex8web .
```

The first build downloads TeX Live's image, of about 3 GB, and the image takes about 9.6 GB on disk. Build the image again after you update tex8web. Then, in your document's directory, build the PDF and the page:

```sh
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/doc" tex8web tex8web document.tex
```

- With `-u`, the files written are yours. Without it, they belong to root on Linux.
- The build needs no network, so `--network none` may be added. It does not make a document you do not trust safe to build: its `.latexmkrc` and its TeX can still write to its directory. Build such a document with [`regress --contain`](#checking-your-documents-after-an-upgrade).
- The image has the whole of TeX Live, from the release that tex8web is tested with. A package newer than that release is missing until tex8web updates it.
- Only your document's directory is in the container. A document that reads files above its directory needs that directory mounted instead, with `-v` and `-w`, for example `-v "$PWD/..:/doc" -w "/doc/$(basename "$PWD")"`.

### Platform

tex8web runs Node, bibtex, makeindex, and makeglossaries through a POSIX shell, so it works on macOS and Linux, not Windows. On Windows, make4ht with `tex8web.mk4` stops with an error.

## Publishing

A workflow of tex8web, a set of steps that GitHub runs for you, builds your document's PDF and page each time you put new files in its GitHub repository. You need a GitHub account, and no install.

The published page and PDF are public. On GitHub's free plan, Pages publishes only from a public repository, so your source files and their history are public too. Each run also offers the page's folder as a zip on its page in the **Actions** tab. With Pages off, a run publishes nothing, so a private repository keeps your source private and still gives you the page ([Keeping the source private](#keeping-the-source-private)).

### Setting up

1. Make the repository:
   - For a new document, a folder on your computer, or a project on Overleaf's free plan, open [the template](https://github.com/justin-w-li/tex8web-template), select **Use this template**, then **Create a new repository**. The repository holds the workflow file and a sample document.
   - For a project on Overleaf with GitHub sync, open the project, select **Integrations** in the left sidebar, then **GitHub**, and create a repository. Overleaf asks you to link your GitHub account the first time. Then add the workflow file, as for a repository you have.
   - For a repository you have, add the workflow file. On [the setup page](https://justin-w-li.github.io/tex8web/publish.html), enter the repository's address and follow its link, which opens the file on GitHub ready to commit. Or commit this file as `.github/workflows/publish.yml` yourself:

     ```yaml
     name: Publish
     on: [push, workflow_dispatch]
     permissions:
       contents: read
       pages: write
       id-token: write
     jobs:
       publish:
         uses: justin-w-li/tex8web/.github/workflows/pages.yml@v0.1.0
     ```

2. Turn on Pages. In the repository on GitHub, open the **Settings** tab, then **Pages** in the left sidebar. Under **Build and deployment**, set **Source** to **GitHub Actions**. If the repository already published a site with Pages, your document's page replaces it. Skip this step to get the page as a zip only.
3. Put your files in. Each time you do, the document is built and published again:
   - From Overleaf with GitHub sync, select **Integrations**, **GitHub**, then **Push Overleaf changes to GitHub**. If you added the workflow file on GitHub, first select **Pull GitHub changes into Overleaf** in the same place.
   - From Overleaf's free plan, or a folder on your computer, upload a zip. On Overleaf, open **File**, then **Download**, and select **Download as source (.zip)**. On a Mac, Control-click the folder in the Finder and select **Compress**. On Windows, right-click the folder and select **Send to**, then **Compressed (zipped) folder**. In the repository on GitHub, select **Add file**, then **Upload files**, drop the zip there as it is, and select **Commit changes**. Read [Uploading a zip](#uploading-a-zip) before the first upload.
   - With git or GitHub Desktop, clone the repository, put your files in its folder, then commit and push. In a repository made from the template, delete the sample's `main.tex` and `references.bib`, or replace them with your files of the same names. Otherwise the sample is published.

If your main file is not `main.tex`, or the one `.tex` file at the top of the repository or the zip, set `document` ([The settings](#the-settings)).

Each commit to the default branch starts a run, which you can follow in the repository's **Actions** tab. A run takes a few minutes. Its page shows the published address, `https://<user>.github.io/<repository>/`, and the link to the zip. The run of a repository made from the template starts before Pages is on, so it publishes nothing and offers the sample's page as a zip.

### Uploading a zip

Before you make the zip, leave out the files the build does not need: `build/`, `.git`, the PDF, LaTeX's working files such as `.aux`, `.log`, and `.synctex.gz`, and pictures your document does not use. GitHub takes an upload of up to 25 MB.

The zip is public in a public repository, and stays in the repository's history. Each upload adds its size to that history. To publish changes, upload a new zip of the same name, which replaces the old one.

A `.tex` file at the top of the repository that you change on GitHub after an upload is newer than the zip, so that file is published, and not the zip ([Which document is published](#which-document-is-published)). Delete the `.tex` files at the top of the repository to publish the zip again.

### Pushing from your computer

In a clone of a repository that has no workflow file, add the file with the setup page's link, which commits it on GitHub, then run `git pull`. A push of the file from your computer is refused when git signs in to GitHub with the token of GitHub's command-line tool, `gh`, as that token lacks the `workflow` scope. `gh auth refresh -s workflow` adds the scope.

With `gh`, you can also turn on Pages without the settings page:

```sh
gh api -X POST repos/<user>/<repository>/pages -f build_type=workflow
```

When the repository already publishes from a branch, use `-X PUT` in place of `-X POST`. Both need admin rights on the repository.

### Keeping the source private

Make the repository private, and leave Pages off. Each run then builds the page without publishing it. The summary on the run's page, in the **Actions** tab, links to the zip of the page's folder, which is kept 30 days. Unzip it, then open `index.html`, or put the folder on [another host](#publishing-on-another-host).

### A document in a larger repository

Set `document` to the document's path, such as `thesis/main.tex`. Each push to the repository then builds the document, also a push that changes only other files. To build it only when its files change, replace the `on:` line of the workflow file with a filter:

```yaml
on:
  push:
    paths:
      - thesis/**
      - .github/workflows/publish.yml
  workflow_dispatch:
```

List the document's folder, the workflow file, and every other file the document reads, such as a `.bib` file above its folder. A push that changes only a file outside the list publishes nothing, and no message says so. A run that you start with **Run workflow** in the **Actions** tab is not filtered.

### Several documents

To publish several documents from one repository, give `document` one path per line:

```yaml
    with:
      document: |
        lectures/lecture1.tex
        lectures/lecture2.tex
        problems/main.tex
```

Each page is published in a folder that follows the path of its file: `lectures/lecture1.tex` at `https://<user>.github.io/<repository>/lectures/lecture1/`, and `problems/main.tex` at `https://<user>.github.io/<repository>/problems/`. The address of the repository shows a root page, titled with the repository's name, which links to each document in the order of the lines. Each page has an up button to it. To change the root page, add an `index.tex` at the top of the repository, as in [Several documents on one site](#several-documents-on-one-site).

- `pdf` and `options` apply to every document. A path in `options` is relative to each document's folder, so a config given with `-c` must be in each folder.
- Paths may hold letters, digits, `-`, `_`, `.`, and `/`, and are written from the top of the repository, without `.` or `..` folders.
- A top folder named `fonts` or starting with `tex8web-` holds tex8web's files on the site, so a document may not be published there.
- The build stops when two pages would be published in one folder, or one inside the other, as `notes.tex` and `notes/homework.tex` would. Rename or move one of the files.
- When one document fails, nothing is published, and the site keeps the last version of every page.

### Publishing on another host

The page's folder works as it is at any address ([Building a page](#building-a-page)). The folder is `build/html/<document>/` after a build on your computer, `build/site/` for [several documents](#several-documents-on-one-site), or the unzipped zip of a run. Copy the folder to the host:

- **University web space**: copy the folder into `public_html` in your home directory, with an SFTP app such as Cyberduck, FileZilla, or WinSCP, or with `scp` or `rsync`. On the server, run `chmod -R a+rX ~/public_html` and `chmod a+x ~` so that the files can be read. The page is then at `https://<host>/~<user>/<folder>/` at most universities, where `<host>` is the server's name.
- **Netlify Drop**: sign in to Netlify, open [Netlify Drop](https://app.netlify.com/drop), and drag the folder onto it. A folder dropped without signing in is behind a password until you claim it by signing in. If the new project is private, select **Make public**.
- **A server with Apache or nginx**: copy the folder into a folder that the server publishes. Their default settings serve every file of the page.

The host should compress the page as it sends it, which makes it arrive many times faster on a slow connection. GitHub Pages and Netlify compress every page. On your own server, turn compression on for `.html`, `.css`, `.js`, and `.svg` files: with Apache, the `mod_deflate` module; with nginx, `gzip on;` and `gzip_types text/css application/javascript text/javascript image/svg+xml;`, as nginx compresses only HTML by default. To check a page, run `curl -sI -H 'Accept-Encoding: gzip' <address>` and look for `content-encoding: gzip`.

### Previewing before publishing

- Build the page on your computer ([Building a page](#building-a-page)), and open `build/html/<document>/index.html`.
- In VS Code with LaTeX Workshop, build the page and the PDF each time you save, with this recipe in your `settings.json`. `tex8web` must be on your `PATH`:

  ```json
  "latex-workshop.latex.tools": [
    { "name": "tex8web", "command": "tex8web", "args": ["%DOC_EXT%"] }
  ],
  "latex-workshop.latex.recipes": [
    { "name": "tex8web", "tools": ["tex8web"] }
  ],
  "latex-workshop.latex.outDir": "%DIR%/build/pdf"
  ```

  To build with [Docker](#building-with-docker) instead, use this tool:

  ```json
  { "name": "tex8web", "command": "sh", "args": ["-c", "docker run --rm -u \"$(id -u):$(id -g)\" -v \"$PWD:/doc\" tex8web tex8web \"$1\"", "sh", "%DOCFILE_EXT%"] }
  ```

- Push to a branch other than the default branch. Its run builds the page and offers the zip, and publishes nothing.

### Windows

tex8web does not run on Windows ([Platform](#platform)), and the Docker commands of this documentation are for macOS and Linux. On Windows, publish with the workflow, which builds on GitHub. To see a change before you publish it, push it to another branch and open the zip of its run.

### The settings

Settings go under `with:` in the workflow file, below `uses:`:

```yaml
    with:
      document: paper/article.tex
      pdf: false
      options: --no-contents
```

- **`document`**: your main `.tex` file, relative to the top folder of the repository, or of the zip for a project uploaded as a zip. Without it, the document is found as described below. To publish several documents of the repository, see [Several documents](#several-documents).
- **`pdf`**: `false` to publish the page without the PDF. By default the PDF is built with latexmk, published beside the page, and linked from it.
- **`options`**: more options for tex8web, separated by spaces, from [Building a page](#building-a-page). A path is relative to your document's folder, inside the zip for a project uploaded as a zip. A `tex8web.cfg` beside your document is read without an option. Leave out `-d`, which the workflow sets.

### Which document is published

Without `document`, the workflow finds the document:

- A `.zip` file at the top of the repository with a `.tex` file at its top, or in its one folder, is a project downloaded from Overleaf. The document is taken from such a zip when it was committed after the `.tex` files at the top of the repository, or when there are none. Among several such zips, the one committed last is used, so a renamed project needs no cleanup.
- In the zip, or else at the top of the repository, the document is `main.tex`, or else the one `.tex` file with a `\documentclass` line, other than a standalone figure or a subfiles part.

When this gives no document, or several, the build stops and lists them. Set `document` to the one to publish.

### When a build fails

A failed build publishes nothing, and the site keeps the last page. The run's page in the **Actions** tab shows the reason, such as LaTeX's error with its file and line, a setting of GitHub Pages to change, or a document for XeLaTeX or LuaLaTeX ([Supported documents](#supported-documents)). The log of the step **Build the PDF and the page** holds the whole output.

A push to a branch other than the default branch builds the page and publishes nothing. Overleaf pushes to such a branch when its changes conflict with GitHub's. Its run offers the zip as usual. Merge that branch into the default branch to publish it.

### Updating tex8web

The version of tex8web is the one after `@` in the workflow file, and your page changes only when you change it. To update, replace it with the version of a newer [release](https://github.com/justin-w-li/tex8web/releases). In a repository made from the template, a pull request proposes the change within a month of each release.

## Your own config

tex8web reads a document's macros, colors, theorem styles, and lists, and the settings of these packages:

- titlesec, for headings
- tocloft, for the table of contents
- tcolorbox and mdframed, for boxes
- float, for its `ruled` style, as used by algorithm
- algorithm2e, for algorithms

Put your additions in `tex8web.cfg` beside your document, with no `\Preamble` or `\EndPreamble`. tex8web reads this file after its own config, with no option, for each document in that folder. For worked examples, see `examples/custom/tex8web.cfg` and `examples/complex/tex8web.cfg`.

```latex
% a macro that tex8web cannot translate for MathJax, here one with \mathpalette
\WebMathMacros{
    \newcommand{\bigtimes}{\mathop{\Large\times}}
}

% the \hl{...} of soul as a span, with a color for light mode and a color
% for dark mode: var(--highlight)
\renewcommand{\hl}[1]{\HCode{<span class="highlight">}#1\HCode{</span>}}
\definecolor{highlight-dark}{RGB}{90, 80, 30}
\WebColor{highlight}{yellow!20}{highlight-dark}
\Css{.highlight { background-color: var(--highlight); }}

% the terms marked with \term{...}, for the search
\WebTerm\term
```

Pass a config kept in another place, such as one that documents in several folders share, with `-c`. tex8web reads it before the `tex8web.cfg` beside your document. tex8web adds the config's folder to the end of `TEXINPUTS`, so your config can input a file beside it. A file of that name beside your document or in TeX's tree is read instead. Your document's own `\input` and `\usepackage` also find a file in that folder, when neither its folder nor TeX's tree has one. A file of yours found there can get tex4ht's configuration, as in [Known limitations](#known-limitations).

| Command | Use it when |
| --- | --- |
| `\WebMathMacros{definitions}` | tex8web warns of "macro(s) left undefined for MathJax" or "macro(s) MathJax doesn't know", or math shows in red |
| `\WebColor{name}{light}{dark}` | you add HTML or CSS in your config with different colors in light and dark mode |
| `\WebTerm\cs` | you mark defined terms with a one-argument command, and want readers to find them with the search |
| `\WebPDF{path}` | you pass `--no-pdf` and want a PDF button |
| `\WebUp{url}` | you want an up button without passing `--up` |
| `\WebPageURL{url}` | you want a picture in a shared link's preview without passing `--page-url` |
| `\WebIcon{file}` | you want a tab icon of your own without passing `--icon` |
| `\WebNoContents` | your document prints no table of contents, and you want none on the page |
| `\WebLikePDF` | you want the text set as in the PDF: its size and line spacing, indented paragraphs, and justified text |
| `\Css{...}` | you want to add a style or change a tex8web style |

The commands:

- **`\WebMathMacros{definitions}`**: Define macros for MathJax, in MathJax's TeX, in place of your document's definitions of the same macros. Use it for:
  - the macros named in the warning, such as macros built with `\mathpalette` or `\resizebox`, or internal `@` macros
  - xparse commands with argument types other than `m` and a leading `O{}`
  - macros that tex8web does not find. tex8web collects definitions from your document, the local packages it loads, and the files these `\input` or `\include` by a path relative to your document's directory. Macros defined in loops or by other macros are not found.
- **`\WebColor{name}{light}{dark}`**: Define the CSS variable `--name` as `light` in light mode and `dark` in dark mode.
- **`\WebTerm\cs`**: Make the text of each `\cs{...}` a term in the search. A term in a heading or a theorem note is found as that heading or theorem. Pass each command to `\WebTerm` once. A term's id, for links, is `term-` and the term's text in lower case, with a hyphen for each run of spaces or punctuation, and without math: `\term{Convex set}` has the id `term-convex-set`. Terms with the same text have `-2`, `-3`, and so on added to their ids.
- **`\WebLikePDF`**: Set the text as in the PDF instead of with the [reading defaults](#reading-defaults). The text is at the PDF's size when the reader's default font size is 12pt, and scales with that default. The column width scales with the text size. The controls and the table of contents stay at the reader's default font size. Paragraphs are spaced as in the PDF, usually with no space between them. The text is justified and hyphenated only on a wide screen, because formulas that cannot break would leave wide gaps on a narrow screen.
- **`\WebPDF{path}`**: Add a PDF button, as with [`--pdf`](#building-a-page). The path is relative to your document. The PDF that tex8web builds, or the one given with `--pdf`, is linked instead.
- **`\WebUp{url}`**: Add an up button, as with [`--up`](#building-a-page).
- **`\WebPageURL{url}`**: Give the page's published address, as with [`--page-url`](#building-a-page).
- **`\WebIcon{file}`**: Use `file`, an SVG, PNG, or ICO file, as the page's tab icon, as with [`--icon`](#building-a-page). The path is relative to your document.
- **`\WebNoContents`**: Leave out the table of contents that tex8web makes for a document that prints none, as with [`--no-contents`](#building-a-page).
- **`\Css{...}`**: Add a CSS style after the tex8web styles in `css/tex8web.css`. Inside `\Css`, write `#` as `\#` and `%` as `\%`.

Your document's measurements are CSS custom properties. To change them, set them again with `\Css`:

| Property | What it sets |
| --- | --- |
| `--tex8web-textwidth` | the text column width |
| `--tex8web-margin`, `--tex8web-gap`, `--tex8web-margin-edge` | the side column width, the gap between the text and a side column, and the room kept between a side column and the screen's edge for a screen to count as wide, in `em` or `rem`. `--tex8web-margin-edge` moves nothing on the page |
| `--tex8web-title-size`, `--tex8web-section-size`, … `--tex8web-subparagraph-size` | the heading sizes. With chapters, also `--tex8web-part-size` and `--tex8web-chapter-size`, and in the article class `--tex8web-part-size`. `--tex8web-part-label-size` and `--tex8web-chapter-label-size` are the label's size, in ems of the title's |
| `--tex8web-<heading>-labelsep` | the space after a heading's number |
| `--tex8web-<heading>-family`, `-weight`, `-style`, `-variant`, `-align` | a heading's font and alignment, from titlesec or the class. With memoir, also `--tex8web-part-label-family`, `--tex8web-chapter-label-family`, and the other `-label-` font properties for the label's font |
| `--tex8web-<heading>-before`, `-after` | the space above and below a heading, from titlesec or the class. For a part or chapter, also `--tex8web-part-label-after` or `--tex8web-chapter-label-after`, the space between label and title |
| `--tex8web-list-sep`, `--tex8web-item-sep`, `--tex8web-leftmargin` | the spacing and indent of a description list. The space after a description's label, and the spacing of other lists, are `--tex8web-list-*` properties on each list's element |
| `--tex8web-intextsep`, `--tex8web-floatsep` | the space around a float, and between two floats in a row |
| `--tex8web-caption-before`, `--tex8web-caption-after` | the space above and below a caption. Each caption also has them on its element, swapped for a caption at the top with the caption package |
| `--tex8web-display-above`, `--tex8web-display-below` | the space above and below display math |
| `--tex8web-bibitem-sep`, `--tex8web-biblabelsep` | the space between bibliography entries, and after their labels, on each bibliography's list element. To change them, set `\bibsep` (natbib), `\bibitemsep`, or `\biblabelsep` (biblatex) in your document, before the bibliography |
| `--tex8web-bibhang`, `--tex8web-bibitemindent` | in place of `--tex8web-biblabelsep`, for an author-year bibliography without labels: the indent of each entry after its first line, and the negative indent of its first line from the later ones. To change them, set `\bibhang` (natbib or biblatex) before the bibliography |
| `--tex8web-footnote-leading`, `--tex8web-abstract-leading` | the line spacing of footnotes and the abstract, as a multiple of the text line spacing |
| `--tex8web-abstract-left`, `--tex8web-abstract-right` | the abstract margins while the column is as wide as the text |
| `--tex8web-abstract-left-share`, `--tex8web-abstract-right-share` | the abstract margins in a narrower column, as shares of the column |
| `--tex8web-abstract-title-after` | the space below the abstract's heading, beyond the abstract's line spacing. Set on `:root`, it changes the headings that have the first abstract's space |
| `--tex8web-framed-sep` | the space above and below a box of the framed package |
| `--tex8web-toc-<level>-indent`, `--tex8web-toc-<level>-number` | the indent and number width of each table of contents level |
| `--tex8web-toc-<level>-family`, `-weight`, `-style`, `-variant`, `-size` | the font of each table of contents level, with tocloft. The size is a multiple of the text size |
| `--tex8web-bg`, `--tex8web-text`, `--tex8web-link`, `--tex8web-cite`, `--tex8web-url` | the page colors |
| `--tex8web-roman`, `--tex8web-sans`, `--tex8web-mono` | the roman, sans-serif, and typewriter fonts |
| `--tcb-*` | the frame, colors, and spacing of a tcolorbox, on the box element |
| `--tex8web-mdf-rules`, `-padding`, `-margin` | the lines of an mdframed box, and the space inside and around it, on the box element |
| `--tex8web-float-rule`, `-midrule`, `-endrule`, `-sep`, `-bodysep` | the rules of a float with the `ruled` style, as used by algorithm, and their space from the caption and the body. algorithm2e algorithms have these properties on their element |
| `--tex8web-a2e-*` | the margins, indents, and lines of an algorithm2e algorithm, on its element |
| `--tex8web-multicols-count`, `-gap`, `-share`, `-less`, `-descs` | the number of columns of a multicols block, the space between them, and the room of its columns in the PDF, as a share of the text width less a length that does not change with the text width, such as a list's indent, and less a number of description indents (`--tex8web-leftmargin`), on the block |

Inside `\Css`, use `@media (--tex8web-wide)` for a wide screen, and `@media not (--tex8web-wide)` for a narrow screen.

## On the page

A screen is wide when the text column fits on it with a side column and its gaps on each side, and narrow otherwise. To change the widths, set `--tex8web-textwidth`, `--tex8web-margin`, `--tex8web-gap`, and `--tex8web-margin-edge` with [`\Css`](#your-own-config).

The tab icon is the first letter or digit of the title, in the text's font, unless you set an icon with [`--icon`](#building-a-page) or [`\WebIcon`](#your-own-config). A page has no tab icon when its title has no letter or digit, such as a page without a title, or when the text's font has no glyph for the first one, such as a Greek or Chinese letter in Latin Modern.

### Controls

The controls are small buttons at the top left of the page, in this order:

1. the up button, with `--up` or `\WebUp`
2. the table of contents button
3. the PDF button, unless you pass `--no-pdf`
4. the theme button
5. a link to tex8web

On a narrow screen, the controls are in a bar across the top, with the name of the section being read. Readers click the name to open the table of contents. The bar is hidden while readers scroll down, and shown when they scroll up. After a link, Back, or Forward takes readers to another place on the page, the bar stays hidden until they scroll. Away from the top of the page, the bar has a line under it.

### Between pages

With the up button, readers who came from the page above return to their place on it.

Between tex8web pages on the same origin (the same scheme, host, and port), the old page moves a little left as it fades out, and the new page then fades in from the right. The pages move right when readers go up or back. The controls do not fade with the page. A control on both pages stays still or moves to its place on the new page, and a control on one page only fades in or out where it is. The table of contents fades out and in. In browsers without this transition, the new page fades in or appears at once. With reduced motion on, the new page appears at once.

To fade between the other pages of your site too, add `@view-transition { navigation: auto; }` to their CSS.

### Theme

The page uses the system setting for light or dark mode until the reader picks a theme with the theme button. This choice is saved in the browser for every tex8web page on the same origin. To set a default for your site, put `data-theme="light"` or `data-theme="dark"` on the `<html>` element. A choice made by the reader takes precedence over this default. The theme button shows a sun in light mode and a moon in dark mode.

In light mode, colors are as in the PDF. In dark mode, dark text becomes light and light backgrounds become dark, with the same hues. Colored text and colored links keep their hue, and are made light enough and muted enough to read on the dark page. Pictures drawn as SVG, such as TikZ pictures, LaTeX pictures, and xy-pic diagrams, take dark colors with the same hues: black lines become light, white becomes the page's background, and pale fills, mixed with white, become dark. A light fill large enough to hold text, such as a node with `fill=yellow`, becomes dark enough for its text, now light, and keeps as much of its color as that allows. A small fill or a line in a light color, such as a yellow dot, stays light. The dark-mode colors of a picture are those of tex8web's own dark page, and do not follow `--tex8web-bg` or `--tex8web-text` set in your CSS. Graphics and EPS pictures are shown as they are, and a PDF or EPS picture keeps the white background it has on the PDF's page. An `\includegraphics` in a picture drawn as SVG is shown as it is too, on white, so that black lines on a transparent background stay visible. A picture drawn as SVG with labels or lines on a graphic, such as an overpic, or that a graphic almost covers, is shown as it is, on a white background, as its labels were drawn for the graphic.

A page color set with `\pagecolor` in the preamble, or in the body before the first paragraph, is the page's background. A text color set with `\color` in the preamble is the color of the text. A text color set elsewhere is not read, and a dark page color then gets white text. The page has one color, so a document that changes its page color later, as after a colored title page, gets no page color. In dark mode, a light page color becomes a dark page of the same hue, and boxes, pictures, and the page's grays are made from the page's colors. A page color darker than the text is shown as in the PDF in dark mode. In light mode, that page is made light, with dark text, and its colored text, boxes, and pictures are made to match. The controls and the table of contents stay in the reader's mode. To show another background, set `--tex8web-bg` in your [config](#your-own-config).

In a high-contrast mode, such as Windows' contrast themes, the reader's colors replace the page's, and the theme button is hidden. Pictures follow the light or dark of the reader's colors. The entry of the section being read is in the reader's highlight colors. A link's target, and a footnote tinted in place of a preview card, are outlined in the highlight's color. Colored text, `\colorbox` backgrounds, and the colors of boxes such as tcolorbox take the reader's colors, as their colors are not kept.

When the reader asks for more contrast, as with the "Increase contrast" setting of macOS and iOS, the gray icons and `#` links are darker.

### Table of contents

`\tableofcontents` is moved out of the text, into a column beside the text on a wide screen, and into a drawer on a narrow screen. Readers show or hide the column, and open the drawer, with the table of contents button. This choice is saved in the browser for every tex8web page on the same origin.

For a document that prints no table of contents, tex8web makes the list that `\tableofcontents` would print, with the `tocdepth` that your preamble sets, short titles, and `\addcontentsline` entries. The list is put in the column and the drawer when it has three entries or more. To leave it out, build with [`--no-contents`](#building-a-page), or add [`\WebNoContents`](#your-own-config) to your config. A table of contents that your document prints is always shown.

The entry of the section being read is marked. Above the first heading, no entry is marked, any subsections listed before the first section stay listed, and every section is closed except those the reader opened. Near the end of the page, each remaining heading is marked in turn as the page scrolls. While a link scrolls the page to a heading, the entries passed are marked in turn, and only the heading's section opens. The heading's entry is then marked until the reader scrolls. Links in the table of contents and in the search's results add no entry to the browser's history, so Back leaves the page. The column is scrolled as the page scrolls and when the column is shown, and the drawer when it opens, to keep the marked entry near a third of the way down. Its section's entry and open subsections are shown with it when they fit. At the top of the page, the column is scrolled to its top. After readers scroll the column or follow a link in it, the column moves only as far as shows the marked entry's section, until the marked entry moves to another section or out of view. With the pointer over the column, the wheel scrolls only the column while its entries do not fit, and the page while they fit. Sections and the levels above them are always listed, and subsections too when every entry fits in the column or the drawer without scrolling. Otherwise, subsections are listed only for the section being read and the sections the reader opens. Readers open or close a section with the chevron after it, and a section opened with its chevron stays open until the reader closes it. With a mouse, a chevron is faint while the pointer is over its section or the section is open, and clear while the pointer is over the chevron. Every chevron is faint on a touch screen.

Entry indents, number widths, and fonts are as set by tocloft or the class. With tocloft, each level is in the font of its `\cft<level>font`, such as `\cftsecfont`, without its color. `\listoffigures` and `\listoftables` stay in the text.

### Search

The search button is at the top right of a wide screen, and at the right end of the bar at the top of a narrow screen. It opens the search over the page: at the window's right edge on a wide screen, and over the whole window on a narrow screen. As the reader types in its field, these are listed:

1. terms: the words emphasized in a definition, the entries of an index or a glossary, and terms marked with [`\WebTerm`](#your-own-config), each with the number of times it is used
2. headings, numbered theorems and boxes, and numbered equations
3. matches in the text and the math, each on one line with the words around it, and under it the place it is in: its section, theorem, or footnote, or what its proof proves

A theorem or definition is listed on two lines: its terms, its name, or its first words, and under them its head. An abbreviation in parentheses right after a `\WebTerm` term, as in `\WebTerm{positive semi-definite} (PSD)`, counts as a use of the term. With the field empty, the search lists the page's kinds of results with their counts, and a click on one puts it in the field, to search that kind only.

Each word of a search matches the start of a word, and a number matches only as a whole: `3.2` does not find 13.2 or 3.21. One letter finds that letter where it stands alone, as a variable. The words are found in one paragraph, in any order, and the closest come first. Words in quotes are found as one phrase. A word also finds its plural, as `space` finds spaces. When no word starts with a search, the words that hold it are listed. When nothing holds it, a word of four letters or more is read with one letter wrong, missing, added, or swapped after the first, as `eigenvlaues` finds eigenvalues, and a line over the results names the word found. Statements are listed before proofs.

A kind of theorem or box before the words lists only that kind, as `thm 4.2`, `def: independence`, or `def:` alone. When no theorem 4.2 exists, `thm 4.2` lists what has 4.2, and a line over the results says so. A kind is written as its name, the start of its name, or some of its letters in order. A term counts as the kind of the theorem it is defined in.

Accents are ignored. Letter case is ignored in the text. In math, a capital finds only a capital, unless no capital matches, which a line over the results says. A search between dollar signs, as `$X$`, matches the math's letter case. A Greek letter is found by its TeX name, as σ by `sigma` and Σ by `Sigma`, and any symbol or operator by its TeX command, as ∈ by `\in` and max by `\max`. Math is also found in the form it is [copied](#copying-text-with-math) in, as x² by `x^2`, ½ by `1/2`, and σ² by `sigma^2` or `\sigma^2`, and as TeX, as `\frac{1}{2}`, `\hat\theta`, and `X^\top X`. Two spellings that draw the same sign find each other, as `|` and `\mid`, `\hat` and `\widehat`, and `X^T` and `X^\top`. A math font typed, as in `\mathbf{Y}`, or a letter in its font, as ℝ, finds only letters in that font, unless none matches. Macros of your own are not read in a search: a formula that uses one is found by what the macro stands for. Readers choose a result with the arrow keys or the pointer, and go to it with Enter or a click. Enter with no result chosen goes to the first. Escape, the close button, or a result followed closes the search. The query stays, and is selected when the search opens again. Text selected on the page, up to 64 characters on one line, is searched for when the search opens. A match in the text, and a word in a definition, stay marked on the page until the field changes or until readers click on the page once it has stopped moving.

The page beside the search can be read, scrolled, and clicked while the search is open, so that readers can copy text from it into the field. On a phone, the page shows below the field while the query is empty, and scrolling it puts the keyboard away. Opening the search closes the table of contents drawer. The drawer opens over an open search, which stays open under it.

### Keys

- **`/`**: Open the search, or go to its field.
- **Command-K or Control-K**: Open or close the search.
- **`[` and `]`**: Go to the entry before or after the one being read in the table of contents, as a click on it does. In the middle of a section, `[` goes to the section's start, and at the first heading or above it, to the top of the page.

`/`, `[`, and `]` do nothing while a text field has focus, or with Command or Control held.

### Fonts

The text is in the PDF font when it is one of these:

- Latin Modern (the LaTeX default)
- Charter
- the standard PostScript fonts: Times, Palatino, Helvetica, Courier, Bookman, New Century Schoolbook, and Avant Garde

These fonts come from packages such as `mathptmx`, `txfonts`, `newtxtext`, `mathpazo`, `pxfonts`, `newpxtext`, `helvet`, `charter`, `XCharter`, and the TeX Gyre packages. The standard PostScript fonts are shown in their TeX Gyre versions, and Charter in XCharter, copied from your TeX Live installation.

A font chosen in the text, for example with `\fontfamily{bch}`, is shown the same way. Other fonts are shown in Latin Modern. If your document's text is in its sans-serif font, set with `\familydefault`, the page is in a sans-serif font too.

The math is in MathJax's Latin Modern Math, which matches the Latin Modern text. Its `\mathbb` and `\mathcal` capitals, accents, braces, dots such as `\ldots` and `\vdots`, large operators, and the sizes of its delimiters are as in the PDF. An arrow or `\lgroup` taller than its glyph, as `\big\uparrow`, is built from Latin Modern Math's pieces, narrower than in the PDF. With `mathptmx`, `newtxmath`, `txfonts`, `mathpazo`, `newpxmath`, `pxfonts`, or `fouriernc`, the math is in the matching MathJax TeX Gyre font: Termes for Times, Pagella for Palatino, or Schola for New Century Schoolbook. With a `newtxmath` option for another font, the math stays in Latin Modern Math, except with `nc`, which is New Century Schoolbook.

### Headings

Heading sizes, the space above and below headings, and the space after their numbers are as in the PDF. If `\maketitle` is defined in your document or its class, the title has the font and size set there, and `--tex8web-title-size` is not used. With titlesec, each heading has the font, alignment, and label of its `\titleformat`, and the spacing of its `\titlespacing`. Without titlesec, a heading defined with `\@startsection`, as in the standard classes, amsart, and memoir, has the font of the style in it. In memoir, this style is set with `\setsecheadstyle` and similar commands. In memoir, a part or chapter title is in `\parttitlefont` or `\chaptitlefont`, and its label in `\partnamefont` or `\chapnamefont`, as they are set by `\chapterstyle` or in your document.

### Lists

List labels, indents, and spacing are as in the PDF.

### `\hfill`

After `\hfill` in a paragraph, a heading, or a caption, the rest of the line is at the right, as in the PDF. So is the rest after `\hspace{\fill}`, `\hspace*{\fill}`, or another `\hspace` with fill stretch, such as `\hspace{\stretch{1}}`. If the rest does not fit, it is at the right of the next line. In a `\makebox` or `\framebox` of fixed width, `\hfill` is shown as a space, where the PDF spreads the box's text to its width. In such a box that holds `\hrulefill`, `\hfill` is a gap of its share of the box, as in the PDF. In such a box that holds nothing but `\leaders`, `\cleaders`, or `\xleaders` before `\hfill`, such as titlesec's `\titlerule` and `\titlerule*`, the leaders are drawn across the box, as in the PDF. Leaders whose copies are closer than a word space keep their natural width.

### Line breaks

`\break`, `\linebreak`, and `\linebreak[4]` end the line, as in the PDF. `\linebreak[n]` with n below 4 does not.

The last two words of each paragraph, list item, and caption are kept on one line at every screen width, as a `~` before the last word keeps them in TeX. So are the last two words before and after a displayed formula or a `\\`. A formula counts as one word, and as one more for each place where TeX may break it, after a relation such as `=` or an operator such as `+`. A paragraph of fewer than three words is left as it is. So are a verbatim block, a paragraph with an `\hspace`, a fill such as `\hrulefill`, or a picture, and two words too wide to fit on a phone's line together. Text in a table cell, a minipage, a `\parbox`, a `varwidth`, a `multicols`, a subfigure, or a margin note is also left as it is. A hyphen in the last word does not start a new line.

### Tables

Each cell has `\tabcolsep` at its sides, as in the PDF, unless `@{}` removes it.

Each cell of an `l`, `c`, or `r` column is on one line, as in the PDF, at every screen width, and a table wider than the column scrolls sideways. A cell of a paragraph column, such as `p{3cm}` or tabularx's `X`, has its share of the text width, as in the PDF, and its lines wrap inside it. So does a `\multicolumn` with a paragraph column, a `\multirow` with a width, such as `\multirow{2}{3cm}{...}`, and a `\parbox` or a minipage in a cell. A varwidth environment in a cell, or varwidth's `V` column, has the width of its text, at most its width, and its lines wrap inside it, as in the PDF. A tabulary's `L`, `C`, `R`, and `J` columns have the widths that tabulary gives them in the PDF: a column at the width of its widest cell is on one line, and a narrower one has its share of the text width. A tabulary with short cells is narrower than its width, as in the PDF.

A `D` column of dcolumn sets each number as in the PDF, with its output separator, and the separators of a column line up.

In a paragraph column, such as `p{3cm}`, `\centering` or `\raggedleft`, or ragged2e's `\Centering` or `\RaggedLeft`, centers a cell's lines or sets them flush right, as in the PDF. Put it at the start of the cell, or in the column's `>{}`.

A table sits where it sits in the PDF. A tabular is at the left, at the paragraph's indent, unless `center`, `flushright`, `\centering`, or `\raggedleft` puts it elsewhere. A tabular in a table cell is placed by the cell's alignment. A longtable is centered, or placed by its `[l]` or `[r]` option, or by `\LTleft` and `\LTright` set to `\fill` or `0pt`. A tabularx is centered.

The space that `\\[len]` adds below a row is kept, as in the PDF. This includes the lines of `\author` in the article, report, and book classes. A table's empty row, a `\\` with no cells, keeps a row's height, as in the PDF. A negative `\\[len]` that ends it takes len off that height, as in the PDF, where a regression table's `\\[-1.8ex]` makes its empty rows thin.

### Boxes

In text, `\fbox`, `\framebox`, `\colorbox`, and `\fcolorbox` have the `\fboxsep` and `\fboxrule` in force at each box, as in the PDF.

A box around a table is no wider than the column. A table wider than the box scrolls sideways inside it, so the box's color and frame stay in place. In the PDF, such a box runs into the margin. In print, the box holds its whole table.

### Footnotes

On a wide screen, a footnote is beside the paragraph, list, or theorem that has its mark, and on a narrow screen below it. On a wide screen, while a reader points at a footnote mark or reaches it with Tab, the footnote beside the text is tinted, in place of a [preview card](#preview-cards). A footnote that is wholly off the screen is shown in a card. A `\thanks` note is a footnote of the title block. A `\thanks` mark and its note's mark are in the text's color, as in the PDF. Where the PDF sets a `\thanks` mark in the link color, as with titling loaded after hyperref, the page does too. A footnote in a table, figure, box, or formula is at the end of the page.

On a wide screen, a footnote can sit a few lines below its mark, below the footnote above it. Where long footnotes crowd, so that one would sit further down, each footnote of that run is cut short after a whole line, which ends in an ellipsis above a dotted edge. On a narrow screen, a long footnote is cut short after its first few lines, which end in an ellipsis, and the bar beside it ends in dots. Readers open a cut footnote in place with a click or a tap on it or on its mark, or with Tab and then Enter or Space, and close it the same way. A click on a link or a picture in the footnote follows the link or opens the picture, and a double click selects a word. A link in the hidden part opens the footnote when reached with Tab, and so do a link to the footnote and a search result in its hidden part. A cut footnote beside the text is tinted while a reader points at its mark, as a whole one is. In print, every footnote is whole.

The footer of the PDF's first page is a note beside the title block on a wide screen, and under it on a narrow screen. On a page without a title block, the note is at the top of the text. Each part of the footer is a line, in the order left, center, and right. The page shows the footer in these cases:

- exam's first-page footer, set with `\firstpagefooter`, `\lfoot`, `\cfoot`, and `\rfoot`, when the first page has the page style `foot` or `headandfoot`
- the footer of a page style that you define with fancyhdr's `\fancypagestyle` and set on the first page, as `\maketitle` sets `plain`

A part that changes from page to page, such as "Page 1 of 3" or the running section title, is left out, and so is a part with a rule, a picture, or a box. The running footer and the headers are not shown. To leave the footer off the page, add `\Css{.tex8web-footer { display: none; }}` to your config.

### Preview cards

When a reader points at a reference, a citation, a footnote mark, or a link to a section, or reaches it with Tab, its target is shown in a card, no wider than the text. A link that runs over two lines has its card by the line under the pointer. On a touch screen, the card is shown on the first tap, and the link is followed on a second tap or on a tap on the card. With a mouse, readers can select and copy text in the card. In a footnote's card, the footnote's mark is not a link, as it would lead back to the mark in the text.

### Following a link

A link's target is highlighted when readers follow the link: a heading, a theorem, a box, an equation, a term, a footnote, a `\thanks` note, a bibliography entry, or the mark in the text on the way back from a note. The highlight stays until readers click on the page once it has stopped moving. After a reload, no target is highlighted.

When readers scroll while the page moves to a link's target, with the wheel, a finger, or a key, the page stops where it is, and the target leaves the address after the `#`.

When a link in the text, an entry of the table of contents, a search result, or `[` and `]` move the page far, an arrow appears beside the search button once the page stops. The arrow takes readers back to where they were, and goes once they are there again. Several such moves in quick succession count as one, so the arrow goes back to where the first one started. Going back with the arrow takes the target out of the address.

When readers open a page again, from a link, the browser's bookmarks, or the address bar, a bookmark icon beside the search button takes them back to where they left off. It appears once, when that place is far from where the page opened, and goes once they are there or follow a link far away. The place is saved in the browser, for each page, and is never sent.

A link to a footnote, a `\thanks` note, a mark on the way back, or a bibliography entry scrolls the page only as far as it takes to show the whole target, clear of the window's edge. A target already on the screen is highlighted without a scroll.

Back and Forward return readers to the place they left, also after they read on from a link's target. A reload keeps the place too. After the window's width or the text size changed, Back and Forward may lead to the link's target instead, depending on the browser.

### Opening a picture

Readers click a picture in a figure or in display math, or any picture much taller than a line, to open it over the page. A picture that is a link opens the link. Readers zoom the opened picture with the mouse wheel, a pinch, or a double-click, move it by dragging, and close it with Escape or a click beside it. A picture can also be reached with Tab and opened with Enter or Space. When the picture is closed, the focus returns to it.

### Links to headings

Headings and numbered theorems have a `#` link in the margin, shown when the pointer is over them, and always on a touch screen. So does a tcolorbox with a title and a number or a label. On a narrow screen, the heading or the theorem head is the link.

The end of a link's address, after the `#`, stays the same when you add text before its target. A heading's is made from its title as your PDF's bookmarks show it, in lower case and without accents, as `#linear-models`. Each run of spaces, punctuation, and symbols becomes a hyphen, and the letters and digits of any script are kept. Math gives its characters without its commands, so `$L^2$` gives `l2`. A reference gives its label's key, which stays the same when numbers change: `Proof of \ref{lem:a}` gives `#proof-of-lem-a`. To choose the text, give it as the second argument of `\texorpdfstring`, which also sets the bookmark. A figure's or a table's address is made from its caption. Anything else with a `\label`, such as a theorem, an equation, or a box, takes the label's key, with a hyphen for each run of characters other than letters, digits, dots, and underscores: `\label{thm:schur}` gives `#thm-schur`. The key is in the address that readers see and share, so keep in a label nothing you would not publish. A reference's or citation's key in a heading is in the heading's address too. A theorem or box without a label takes its kind and its name, made as a heading's title is: `\begin{theorem}[Rank--nullity]` gives `#theorem-rank-nullity`. One without a name takes its section's address, its kind, and its count among the unnamed ones of that kind in the section, as `#linear-models-proposition-3`. A theorem of that kind added before it in the section changes that count, so give a theorem a label or a name when its address must not change. Addresses that would be the same get `-2`, `-3`, and so on.

A click on a `#` link, or a tap on a heading that is the link, copies the link's address and puts it in the address bar. The page does not move, and no step is added to the browser's history. The heading is tinted for a moment. On a wide screen, the `#` turns into a check, and on a narrow screen "Link copied" shows above or below the heading. Screen readers say "Link copied" on every screen. Where the browser refuses the clipboard, as for some pages opened from a file, only the address changes. A highlighted target stays highlighted. To open the link in a new tab, Ctrl-click or Cmd-click it.

### Copying text with math

A copy of text with math holds each formula in one line, in the line of the text around it. Each formula is copied as you would type it: x² as `x^2`, x with subscript i as `x_i`, ½ as `1/2`, and a sum with limits as `∑_{i=1}^n`. Parentheses are added where a part could be read another way, as in `(a+b)/(c+d)`, `√(x+1)`, and `(ab)^2`. A matrix is copied in its brackets, with a space between its entries and `; ` between its rows, as `(1 2; 3 4)`, and so are cases and arrays. A letter in math is copied as a plain letter, as `x`, while bold, sans-serif, and double-struck letters keep their forms, as `𝐀` and `ℝ`. An accent is copied as a combining mark, as `x̂`. A display is copied on lines of its own, with its equation number after a space. A display made of rows, as an alignment, is copied with a line for each row. In apps that paste formatted text, the copy keeps its links, bold, and italic, and each formula is pasted in the same line form.

### Printing

A printed page contains the document alone, in light mode colors, without the controls or the table of contents. Footnotes are printed after their paragraphs. In Chrome, a heading is printed on the same page as the text after it. In Safari, a heading can be printed alone at the foot of a page. For a printed copy, use the PDF, with TeX's page breaks and page numbers.

### Without JavaScript

With JavaScript off, the page is still readable. These controls work for the page being read:

- the table of contents, as a column on a wide screen and a drawer on a narrow one, with every entry shown
- the theme button
- on a wide screen, the table of contents button, which hides or shows the column

These do not work:

- the search
- the keys
- preview cards
- copying a heading's address with its `#` link, which goes to the heading instead
- copying a formula in one line, as `x^2` and `1/2`: the browser copies the characters shown, and a fraction and an equation number start new lines
- opening a picture over the page
- the mark on the section being read
- saving the theme or the column's state for other pages
- the fades at the edges of a part that scrolls
- closing the drawer when readers follow one of its entries
- lining up each footnote with its mark on a wide screen, and cutting long footnotes short where they crowd, or on a narrow screen

The drawer and long footnotes are described in [Reading in a browser](#reading-in-a-browser).

### Screen readers

Screen readers are given each formula in spoken English from MathJax, for example "the fraction with numerator 1 and denominator 1 minus gamma". In a page built [without Node](#without-node), they are given MathML instead. In that MathML, amsmath's `\iint`, `\iiint`, `\iiiint`, and `\idotsint` are separate integral signs, as on the page, so a screen reader may say each sign. A picture's alt text is the `alt` key of graphicx, or empty.

A vertical bar (`|`, `\mid`, or `\vert`) is spoken as "given" where it is the bar of a conditional:

- the one bar inside the parentheses or brackets after a letter or a name, as in `P(A | B)`, `p_\theta(x | y)`, `E[X | Y]`, and `\operatorname{Var}(X | Y)`
- the one bar before a `\sim`, as in `Y | \theta \sim N(\theta, 1)`
- on a page with a conditional of these two kinds, the one bar of a formula or of a row of an alignment, cases, or matrix, between two terms that are not both numbers, as in `\theta | y`

Among several bars in these places, a `\mid` is spoken as "given", as in `P(|X| > 1 \mid Y)`. Other bars are spoken as "divides", as in `a | b`, as an absolute value, as in `|x|`, or as "such that" in a set, as in `\{x \mid x > 0\}`.

### Shared links

A link to the page shared in a chat app or on a social site has a preview with the document title, and the abstract if there is one. When the page's address is given with [`--page-url`](#building-a-page) or [`\WebPageURL`](#your-own-config), the preview also shows a picture of the top of your PDF's first page. The [workflow](#publishing) gives the address of the page it publishes.

The picture is made with `pdftoppm`, from Poppler, which tex8web's image has. Without `pdftoppm` or a PDF, the preview has no picture. Apps keep a preview for some time, so to see a new one, share the address with a query string added, such as `?2`.

### Citation managers

The title, authors, date, and PDF are written in the page's head as Google Scholar's citation tags. A page saved to Zotero or another reference manager is saved with them. The authors are the names in `\author`, separated by `\and`, commas, semicolons, or "and", without `\thanks`, footnotes, marks, and the lines after `\\`, such as an affiliation or an email address. The names are read in the standard classes, KOMA-Script, memoir, revtex, and the AMS classes, and with authblk. If you set hyperref's `pdfauthor`, its names are used instead. Set `pdfauthor` when the names in the head are wrong. The date is the date that `\maketitle` prints, when it is in English or in numbers, such as March 3, 2024, or 2024-03-03. A date such as "Fall 2025" is left out. The PDF is the one given with `--pdf` or `\WebPDF`.

## Differences from the PDF

### Reading defaults

To set the text as in the PDF instead, use [`\WebLikePDF`](#your-own-config) in your config.

- The text is at the reader's default font size, set in the browser. This size is 12pt unless the reader changes it, larger than in most PDFs. Everything else is scaled with the text. The column is as wide as the PDF column, in ems.
- The line spacing is the browser default for Latin Modern, about 1.44 times the text size, in every font. This is looser than in TeX.
- Paragraphs are separated by space instead of indented.
- A center, flushleft, flushright, or verbatim block has the space of a list above and below it, without the paragraph space.
- The text is ragged right and not hyphenated.

### Choices for the web

These differences cannot be turned off.

- On a wide screen, the table of contents and the footnotes are beside the text. See [On the page](#on-the-page).
- Without the `colorlinks` option of hyperref, a link is in the text color with a faint underline, where the PDF has a box around it. With `hidelinks`, links are unmarked, as in the PDF.
- A URL set with `\url`, `\path`, or `\nolinkurl` breaks after the characters where url.sty breaks it, such as a slash or a period, but more often than in the PDF, where a URL is often moved to the next line whole.
- A picture given a `width` and a `height` without `keepaspectratio` has its original proportions, not stretched as in the PDF.
- Dark mode has separate background, text, and link colors.

### Screen width and page numbers

- Lines break to fit the screen, so they end at other words than in the PDF. A paragraph ends with two words or more on its last line, as described in [Line breaks](#line-breaks). A heading or a table of contents entry that wraps has lines of about equal length.
- A picture is at its PDF size until the column is narrower than the picture, and then scaled down to the column width.
- Minipages and subfigures, subfig's subfloats among them, that share a line in the PDF are side by side at their PDF widths, and wrap on a narrow screen.
- Display math, tables, verbatim blocks, and listings wider than the column scroll sideways. With JavaScript on, these blocks fade out at an edge where more of the block is hidden.
- A listing with `breaklines` wraps its long lines at the column's width, and each wrapped part starts at the listing's left edge.
- A `multicols` block has the PDF's columns while each column fits at its share of the text width in the PDF. On a screen narrower than the text and a scrollbar beside it, such as a phone's, the columns are read one after another as one column. In print, the block keeps the PDF's columns.
- Long inline literals can wrap between any characters on narrow screens and in margin notes, except in a table cell of one line.
- An mhchem `\ce` formula in a line breaks after its + signs, arrows, and dots, also inside other math. Inline math that has no place to break and is wider than a phone's column scrolls sideways within its line. A part of a formula that breaks, as a long molecule, scrolls the same way when it is wider than the column. With JavaScript on, a cut edge fades out, and the arrow keys scroll the parts of a focused formula, or of a formula in a focused link. With speech turned on in MathJax's menu, the arrow keys select the pieces of a formula, and its parts scroll to show the selected piece.
- The table of contents has no page numbers or dot leaders.
- An index is in one column. In place of page numbers, each entry has numbers that count the `\index` commands in order, and each number links to its `\index`.

## Checking your documents after an upgrade

A new tex8web version can change how your pages look. Build your documents and accept the pages before the upgrade, and build them again after it. Run the command from the directory that contains your documents, so the builds and baselines are stored there:

```sh
cd ~/papers
npm --prefix path/to/tex8web run regress -- --accept thesis talk/talk.tex   # before
npm --prefix path/to/tex8web run regress -- thesis talk/talk.tex            # after
```

Each argument is a document directory, meaning its `main.tex` or its only `.tex` file, or a `.tex` file. Documents are named after their directories, so two documents in directories with the same name cannot be checked together.

The documents are built in parallel, and each page is checked as in `npm test` and compared with its baseline. One line is printed for each document:

- `unchanged`: the page is the same as its baseline
- `changed: <files>`: the HTML or other files differ, but every screen looks the same. For a page whose formulas changed, their number is given, with the speech of the first three.
- `looks different: <screens>`: these screens differ in a browser. The number of changed formulas follows, as for `changed`.
- `no baseline to compare with`: no page accepted for this document yet
- `failed to build`, or `problem:` lines under the document's line: see `logs/<name>.html.log`

The exit code is 0 when no page looks different, 3 when a page looks different, 1 when a build or a check failed, and 2 for a mistake in the command. For a page that looks different, the first differing screens for each width and color scheme are saved, old and new, in `compare/<name>`. Look at them before you accept.

The options:

- **`-c config`**: Read `config` for every document, before the `tex8web.cfg` beside it.
- **`--accept`**: Make this run's pages the baselines. Screens are not compared, so a changed page is reported as `changed`. Nothing is accepted when any document failed. `--accept` cannot be used with `--draft`.
- **`--baseline dir`**: Compare with the pages in `dir/<name>` instead, for example the `html` directory of another tex8web checkout.
- **`--out dir`**: Write everything to `dir`, by default `build/regress` in the directory you run the command from. `dir` contains `html/<name>` for the pages, `compare/<name>`, `logs/`, `tex4ht/`, and `accepted/<name>`.
- **`--draft`**: Build in draft mode, as with `-m draft`. Draft builds are quicker, but their pages are not reliable.
- **`--shots-cache dir`**: Cache the baselines' screenshots in `dir`, so each baseline is shot once for all runs that use `dir`. The default is `shots-cache` in the `--out` directory.
- **`--latexmk`**: Build each document's PDF first, with `latexmk` in the document's directory. A document whose PDF fails to build is not built.
- **`--contain`**: Build each page, and with `--latexmk` each PDF, in a Docker container without network access, for documents whose source you do not trust. Only the commands that TeX Live's restricted shell escape allows can run, such as minted's `latexminted`, `extractbb`, and `bibtex`. Docker must be running. The first run pulls TeX Live's image and builds tex8web's from its `Dockerfile`, which takes minutes. With `--latexmk`, the PDF is written to `build/pdf` in the document's directory, and the document's `.latexmkrc` is not read, so link `build/pdf/<name>.pdf` in your config. A document whose directory holds a symbolic link or another special file, such as a FIFO, is refused, and so is a document argument that is a symbolic link.
- **`--shell-escape`**: Build each page, and with `--latexmk` each PDF, with full shell escape, as [`--shell-escape`](#building-a-page) does. Use it only on documents you trust. `--shell-escape` cannot be used with `--contain`.
- **`--root dir`**: With `--contain`, also let each build read `dir`, for a document that reads files above its directory, such as a chapter in a subdirectory of its project. `dir` must contain every document given, and must not contain the `--out`, `--baseline`, or `--shots-cache` directory. Like a document's directory, `dir` is refused if it holds a symbolic link or another special file.
- **`--texinputs dir`**: With `--contain`, search `dir` for the files LaTeX reads before TeX's own folders, as `TEXINPUTS` does. Use it for a document whose `.latexmkrc` adds a folder to `TEXINPUTS`, such as a `lib` folder of packages. `dir` must be in a document's directory or in the `--root` directory. Give the option once for each folder. The `TEXINPUTS` of your shell is not used in the container.
- **`--pdf`**: Give each page a PDF button, as tex8web's [`--pdf`](#building-a-page) does. The button links to the PDF in `build/pdf` in the document's directory, named after its `.tex` file, where the PDF is written with `--contain` and `--latexmk`. A `\WebPDF` in your config is used instead.
- **`--up url`**: Give each page an up button that links to `url`, as tex8web's [`--up`](#building-a-page) does. The URL is relative to the page, which is in `html/<name>` in the `--out` directory.
- **`--no-contents`**: Leave out the table of contents made for a document that prints none, as [`--no-contents`](#building-a-page) does.

Without `--latexmk`, no PDFs are built, and if the PDF linked with `\WebPDF` in your config is missing, the page has no PDF button. A document is built again only when one of its inputs has changed: tex8web, the document's directory or the `--root` directory, the config or a file beside it that a config can input or load, the linked PDF, or the build tools. The files beside the config that count are those named `.tex`, `.sty`, `.cls`, `.cfg`, `.def`, `.fd`, `.clo`, `.ldf`, or `.4ht`, so that the other files of a synced folder, such as a PDF kept online only, are not downloaded. A file beside the config with another name, such as one without an extension, a file whose name starts with `.`, and a file in a folder inside the config's folder, which your config inputs by a path such as `\input{web/macros}`, are not among them, and with `--contain` they are not in the container.

## Known limitations

### Building

- **One page per document.** A document is split into several pages by tex4ht's option `2` or another number, by `splitat=`, or by `\CutAt` in a config. With any of these, tex8web stops with an error. Remove the option.
- **A file of your own named like a tex4ht configuration file.** At `\begin{document}`, tex4ht reads `name.4ht` for each name in LaTeX's list of the files read, such as `glossary.4ht` for your `glossary.tex`. `\ProvidesFile{glossary.tex}` in one of your files adds that name to the list too. tex8web skips that configuration when no file of that name that LaTeX reads is in TeX's trees, unless your file is one that packages and classes read: a `.sty`, `.cls`, `.def`, `.clo`, `.cfg`, `.ldf`, `.fd`, `.bbx`, `.cbx`, or `.lbx`. A `.sty` or `.cls` beside your document is skipped too when TeX's tree has a package or class of that name and yours does not look like a copy of it, such as a `slides.sty` of your own. A copy that you edited, or an older one, such as an older `url.sty`, usually keeps the configuration. When TeX's tree has no package or class of that name, as for a journal's `aa.cls`, your file keeps the configuration. A name given in `\ProvidesFile` is skipped when no file has that name, or when the file of that name is outside TeX's trees. When TeX's tree has a file of that name that loads too, before or after yours, such as the glossaries package beside your `glossaries.tex`, tex4ht's configuration for that file is kept. It is kept too when your file can be a copy of a plain TeX macro file that tex4ht configures: when TeX's tree has a `.tex` file of that name, such as `epsf.tex`, and for `psfig`, `diagrams`, `fig4tex`, `dratex`, and `DraTex`, which documents ship beside them. These files of your own still get tex4ht's configuration, and the build can fail: a `.def`, `.clo`, `.cfg`, `.ldf`, `.fd`, `.bbx`, `.cbx`, or `.lbx` file, also a biblatex style that your document reads itself, a `.sty` or `.cls` that is taken as a copy, such as a `caption.sty` of your own, a file with one of the plain TeX names, such as `syntax.tex`, and a file in TeX's trees, such as your `TEXMFHOME`. Rename the file.
- **Other document classes** lose their layout, or do not build, when tex4ht has no configuration for them. Configure the class for tex4ht in your config. The classes that tex8web supports are listed in [Supported documents](#supported-documents).
- **The `program` option of imakeidx** is ignored: makeindex is always run. The `splitindex` option is not supported.
- **The `record` option of glossaries-extra.** bib2gls is not run, so the glossaries are missing. Use `\makeglossaries` or `\makenoidxglossaries`.
- **An old `.ind` or `.gls` file with `-B .`.** With `-B .`, the build stops with an error at a line of an old `.ind` or `.gls` file in your document's folder. This happens in a draft build (`-m draft`), and when the document reads such a file without `\makeindex` or `\makeglossaries`. Delete the old file, or build into a separate folder.

### Math

- **Macros that tex8web cannot translate for MathJax** are shown in red and listed in a warning. Among them are macros with arguments in a custom format, such as comma-separated lists. Define a version for MathJax with [`\WebMathMacros`](#your-own-config).
- **Lengths in math.** A box or space of a set width in math, such as `\hbox to\mylength{}`, `\makebox[\mylength]{...}`, or `\hspace{\mylength}`, takes the value the length has at that formula, also for LaTeX's lengths such as `\parindent` and `\baselineskip`. So does a macro whose body is a length, such as `\newcommand{\gap}{2em}`, also with a factor, as in `0.5\gap`. A package's option of a length, as kvoptions keeps one in a macro, works too. Lengths also work in `\rule`, `\raisebox`, and `\framebox`, and such macros also in `\mspace`, `\mkern`, and `\mskip`. These are shown as written, with the length's name in red: in a macro's definition, a length whose value differs between the formulas that use the macro; a macro whose body is more than a length, such as `\dimexpr` or `\the`; a box's width such as `\wd0`; `\textwidth` or another length of the line outside `\makebox` and `\framebox`, which take the page's line (below); a width that a macro gets as its argument; and a box with `\hfil`, or a length that stretches without end as `\fill` does, between parts of its text. Set a length that a macro uses once, or define the macro for MathJax with [`\WebMathMacros`](#your-own-config).
- **Colors in math.** A color defined inside a group is not passed to MathJax. The color models `hsb`, `Hsb`, `tHsb`, and `wave` are not supported. A color redefined later in the document has its last value everywhere in math.
- **The QED box** of an amsthm proof is at the right, as in the PDF. After `\qedhere` in a display, the box is in the display's tag, but below the display when the display has a `\tag`, and in `$$ $$`, `displaymath`, `eqnarray`, and `eqnarray*`. With amsmath, in a display drawn whole as one picture, with a picture beside its math (below), the box is at the display's right, also in `$$ $$` and `displaymath`. In a display that holds only a picture, the box is at the picture's right, and under the number in a numbered equation. In `multline`, the box is under the equation number, not at the end of the last line. A `\qedsymbol` that cannot be typeset by MathJax as math or text is shown in red in a display.
- **siunitx in math.** Numbers, units, quantities, angles, ranges, lists, products, and complex numbers are set as in the PDF, in math. In text, each number of a range, list, or product is a formula of its own. In math, a phrase with a text command other than `\textendash` or `\textemdash` is shown in red: write the phrase in plain words. If your document loads siunitx without xcolor, the page has no colors, and the build warns. Load xcolor to keep them.
- **The separator of xfrac's `\sfrac`.** A fraction with a separator in brackets, such as `$\sfrac{1}[/]{2}$`, is set wrongly, as a fraction over the bracket. Leave the separator out.
- **A `tikzcd` diagram beside other math in a `\[ \]`** is drawn as one picture with the rest of the math in that display.
- **Other pictures in display math.** A display that holds only one picture (a `tikzpicture`, `\tikz`, `tikzcd`, `quantikz`, `\includegraphics`, or `picture`, maybe in a `\resizebox` or `\scalebox`) is shown as in the PDF. It may have a `\label`, `\notag`, or `\nonumber` before or after the picture, and a `\qedhere` and a period or a comma after it, maybe after one spacing command such as `\,` or `\quad`. In an amsmath display, such as `equation` or `align`, and in `\[ \]` with amsmath, it may also have a `\tag` after it. A picture beside math, such as `\[ x = \includegraphics{a} \]`, and a display with two pictures, such as an `align` with one in each row, are drawn whole as one picture, with their math and numbers. The math of such a display cannot be selected or read aloud. On a phone, such a display shrinks to the column when it is numbered, is an amsmath environment, has a `\eqno` or `\leqno`, has a `\tag` or `\qedhere` with amsmath, has more than one line, as with `\displaylines`, or is wider than the column. Such a display is shown in red in an `eqnarray` or `eqnarray*`. The number of a picture is at its right, so a picture as wide as the text is narrowed to keep room for the number, and is set left of center when the number is wide.
- **The space above display math** is `\abovedisplayskip`, also after a short line, where the PDF has the smaller `\abovedisplayshortskip`.
- **Space between array columns.** `\arraycolsep`, `\arrayrulewidth`, and `\doublerulesep` are taken at `\begin{document}`, so a change to one of them for one formula is ignored. A rule `|` next to a `!{}` column has half an em of space beside it, where the PDF has `\arraycolsep`.
- **`\hidewidth` in math.** A cell with `\hidewidth` that is wider than its column widens the column. In the PDF, the cell's text sticks out of the column on the side of `\hidewidth`, and the column keeps the width of its other cells. A narrower cell is placed as in the PDF, at the side away from `\hidewidth`.
- **`\hfil` and `\hfill` in math** outside a table cell are left out, as in the PDF where the formula's box has its natural width. A fraction's numerator or denominator, or an operator's limit, that starts or ends with `\hfill` is set flush right or flush left, as in the PDF. A part with `\hfill` in its middle is set as if the glue were at its start or end, or centered. In the PDF, such a part is spread across the width, as `F` at the left and `G` at the right of `\frac{F\hfill G}{IIIIII}`. A part with `\hfil` is centered. In the PDF, the part is moved a little toward the side away from `\hfil`. At the outer level of an inline formula, the glue is left out too. In the PDF, the line is stretched by the glue, for example to put a `$\hfill\square$` at the right margin.
- **Boxes in math.** `\fbox`, `\framebox`, `\colorbox`, and `\fcolorbox` in math, also inside `\text`, have MathJax's space and frame, not `\fboxsep` and `\fboxrule`. A `\makebox` or `\framebox` inside `\text` with the position `[s]` sets its text at the left, without stretching its spaces. One whose width is written with `\totalheight`, or with a length shown in red in math (above), has the width of its text. A width that is a share of `\linewidth`, `\textwidth`, `\columnwidth`, or `\hsize`, such as `.5\linewidth`, is that share of the document's text width, also in a script, a footnote, or a heading. In a document set in two columns, which the page shows in one, a share of `\linewidth`, `\columnwidth`, or `\hsize` is that share of the column's width, as in the PDF and as for an image. In a list, `\linewidth` is narrower by the list's indent, in a trivlist by the page's indent of its items, where the PDF has none, so that a box of `\linewidth` ends at the right margin, in a description by the document's `\leftmargin`, and in a quote or a quotation by its margins on both sides. In a minipage, all four lengths are its width, and in a `\parbox` in a table cell, a `p` cell, or a column of multicols, `\linewidth` and `\hsize` are the box's width, and in the column also `\columnwidth`. In a `\parbox` outside a table cell, the four lengths keep the width they have around the box, where the PDF has the box's width for `\linewidth` and `\hsize`. In a verse, `\linewidth` is narrower only by the left indent, where the PDF also takes out the right one. In a margin note it is the text width, where the PDF has the note's width, and in a heading's line of the table of contents it is the width that the heading has, so that the box can run past the narrower table. On a screen narrower than the text, such as a phone's, the box keeps its width, and its formula scrolls sideways as other wide formulas do. A config that sets `--tex8web-textwidth` or `--tex8web-leftmargin` does not change these widths. In MathJax's SVG output, which a reader can choose in its menu, a share of the line is a share of the text width in the size of the formula's own text, and in a list it is not narrower.
- **Styles for `.mathjax-inline`** in a config apply only to a page built without Node, and to math in text of another size, such as a footnote.

### Text and layout

- **`\hfill`.** With several `\hfill` or `\hspace{\fill}` on a line, only the text after the last one is at the right, and the parts before it stay together at the left. So `\hspace*{\fill}Title\hspace*{\fill}` leaves the title at the left, where the PDF centers it. Text after `\hfill` that is longer than a line starts at the left of the next line, where in the PDF it fills the rest of the line first. In a centered paragraph with an `\hfill` inside a link or a color, the paragraph's other lines are at the left too.
- **`\hspace` at a line break.** When a line breaks at an `\hspace` without the star in text, the space stays at the end of the line, so a justified line ends short of the right margin by its width. In the PDF, TeX drops the space at the break, and the line reaches the margin. An `\hspace` at the end of an `\mbox` that ends a tabular cell is left out, where the PDF keeps it.
- **Line breaks.** A line ended by `\break` or `\linebreak` is not stretched to the full width in a justified paragraph, as it is in the PDF. `\hfil\break` does not end the line: use `\\`, `\break`, or `\hfill\break`.
- **Paragraph cells.** All of a cell's paragraphs are aligned as its last one, for example all centered after a `\centering` between them.
- **Tables in a line.** A paragraph with a tabular inside its text is broken around the tabular.
- **Negative row space.** `\\[len]` with a negative length, such as `\\[-4pt]`, has no effect. In the PDF, the next row is set higher.
- **dcolumn.** A `D` column in a math `array` is shown as MathJax's error "Illegal pream-token (D)". Stars from a command defined in the preamble, such as esttab's `\sym` with its `fragment` option, are on the baseline in a `D` cell, where the PDF raises them. Define the command after `\begin{document}`, or write the stars as `^{**}`.
- **Table widths.** A tabularx is a little narrower or wider than its width in the PDF: its columns other than `X` have the width of their contents. In a tabulary, a `\multicolumn` cell does not count toward the widths of its `L`, `C`, `R`, and `J` columns. A longtable with a fixed `\LTleft`, such as `\parindent`, is at the left margin.
- **Minipages.** A paragraph with a minipage inside its text is broken around the minipage. `\centering` in a minipage applies only in a figure. Two minipages, each inside an `\fbox`, are one above the other instead of side by side.
- **A list item that starts with a box.** Beside a minipage or tabular aligned at its center or bottom, the item's label is at the box's first line. In the PDF, the label is at the middle of the box, or at its last line.
- **Boxes in headings.** An `\fbox`, `\framebox`, `\colorbox`, or `\fcolorbox` in a heading has more space inside and a thicker frame than in the PDF, in proportion to the heading's size.
- **Colors in text.** `\color` for the whole document, in the preamble or in `\AtBeginDocument`, is ignored. Inside a colored group, the text color is not restored by `\normalcolor`.
- **Chapters and parts.** A chapter label, such as "Chapter 1", is tex4ht's default label. Outside memoir, part and chapter headings have the fonts of the report and book classes, unless they are formatted with titlesec. In the article class, parts have the article's sizes. A chapter is spaced as in the PDF in the report, book, and memoir classes, and in chapter styles that set the label and the title on lines of their own. Other chapter styles, such as fncychap's, have a default spacing. The space above a chapter follows the text before it, where in the PDF the chapter starts a new page. A space above a chapter from `\titlespacing` that is less than the default spacing, such as zero or a negative space, is replaced with the default spacing. In the PDF, this space is measured from the top of the page. Parts are spaced as in the PDF in the article, report, book, and memoir classes. A part that has a page of its own in the PDF has the space above and below of a chapter, scaled to the part's size.
- **minitoc's mini tables** are empty: `\minitoc`, `\minilof`, `\minilot`, `\parttoc`, `\secttoc`, and the others show nothing. The files of minitoc's mini tables from an earlier build beside your document, such as `.mtc1`, are not read, and the build's log names them.
- **titlesec's rules in headings.** `\titlerule` and `\titlerule*` in a `\titleformat`'s format or label draw no rule in the heading. `\titleline` in a format is not shown, its text included. In a label, the text of `\titleline` is on the heading's line, without its alignment.
- **Heading alignment.** A heading is centered or set flush right only if the command, such as `\centering`, is in its titlesec format, its `\@startsection` style, the class's `\part`, or memoir's `\chaptitlefont` or `\parttitlefont`. A command inside another macro, as in memoir's `\setsecheadstyle{\centering}`, is not found.
- **KOMA-Script headings** are bold, in the text's family and the standard classes' sizes. In the PDF, they are in a bold sans-serif font. To change them, set `--tex8web-section-family` and the other heading properties with `\Css`.
- **mwcls classes.** In mwart, mwrep, and mwbk, headings have the sizes and spacing of the standard classes. A chapter's number is on a line of its own, where in the PDF it is beside the title. The bibliography's entries are farther apart than in the PDF. The table of contents has the class's indents and number widths, but no space above the entries of the top level. The page's title, shown in the browser tab, is not the document's title.
- **Text in `\scalebox`, `\resizebox`, or `\reflectbox`** outside math is shown at its natural size, and is not mirrored or turned over. Only pictures and tables in these boxes are scaled, a table by the box's width factor, and only pictures are mirrored or turned over. Safari sets text no smaller than 9px, so in Safari a table scaled to less than about half its size is wider than in the PDF, and may scroll sideways. Several pictures in one mirrored box keep their order, each mirrored in its place. In the PDF, their order is reversed. A `\rotatebox` with a picture inside a mirrored box is mirrored or turned over whole, its text and the order of its pictures included, as in the PDF.
- **`\hrule`, `\vrule`, and `\hrulefill`.** `\hrule` and `\vrule` are shown as a line of underscores. `\hrulefill` is drawn only in a `\makebox` or `\framebox` of fixed width, as in a blank to fill in, where its rule fills its share of the box, as in the PDF, and the box stays on one line while it fits the column. The rule's length is measured on a second setting of the box's text. That setting sees the first use of an acronym of the acronym package or of a glossaries entry as before the box, but not other marks that text sets for later text, so such text set differently after its first use gives a rule as long as for the later text. Elsewhere, `\hrulefill` is not shown, or, in a `\parbox`, shown as underscores. A box that holds a `tabular` is not drawn this way, as the page sets the table after the paragraph: an `\hrulefill` before the table is a rule 3em long, and one after it is not shown. Use `\rule`, as in `\noindent\rule{\linewidth}{0.4pt}`, which is drawn as in the PDF.
- **`\makebox`.** A `\makebox` of zero width, as in `\makebox[0pt][l]{...}`, sets its text over the text beside it, as in the PDF, and one set right at a line's start, in the margin. In the columns of `multicols`, and in print, such text taller than the line's text, as a `\Large` bullet, is set lower than in the PDF. On a screen narrower than the text, such as a phone's, the margin is narrower, and such text that reaches past the screen's edge, as a box's text at a line's end or a rule as wide as the line in a list, is cut at the edge, so that the page does not scroll sideways. On a wider screen, such text is shown whole, and the page scrolls sideways where the text reaches past the window. Such a box whose text starts with a box register, through `\box`, `\copy`, or `\usebox`, or holds a `\parbox` or a `minipage`, has its text's width. A `\makebox` of another width with no `\hrulefill` has no width of its own on the page: its text is set at its natural width.

### Packages

- **tcolorbox.** Boxes have their colors, rules, corners, shadow, spacing, and title. Anything drawn with TikZ in a skin, such as overlays and shadings, is shown as a plain frame. Pictures in side-by-side listing boxes are not converted. The line before the lower part of a box stops at the box's padding, where in the PDF it reaches the frame.
- **enumitem.** `align=left`, `wide`, and `itemindent` are ignored. Labels are right-aligned and hang into the margin, as in standard LaTeX lists.
- **Table colors.** With colortbl and without xcolor, `\textcolor` with colors defined in your document has no effect, because xcolor is loaded by tex4ht after these colors are defined. Load xcolor yourself, before you define the colors. In a table with `\hline`, the row colors of `\rowcolors` alternate wrongly.
- **algorithm2e.** The `ruled` and `algoruled` styles have their rules, and every style has its caption in its place. `boxed`, `boxruled`, `tworuled`, and `plainruled` have no frame or rules. Block markers (`\AlgoDisplayBlockMarkers`) are not shown. A line wraps at the window width, not the PDF width, so a `\tcp*` comment can move to the next line.
- **float styles.** Only `ruled` is drawn. A `boxed` float has no frame, and the caption of a `plaintop` float stays where `\caption` is.
- **mdframed.** A box has its middle line (`linewidth`), its colors, and its space inside and around it. Inner and outer lines, rounded corners, shadows, and anything drawn with TikZ or PSTricks are missing. A `frametitle` is inside the box padding, without a separate title bar.
- **URL breaks.** A URL breaks only after url.sty's default characters. Characters added to `\UrlBreaks` or `\UrlBigBreaks`, the `hyphens` option of url, and xurl are ignored.
- **listings frames.** A displayed listing's `frame=` is drawn as a border around the listing, with its `framerule`, `framesep`, `rulecolor`, and the shadow of `frame=shadowbox`. Line numbers are inside the frame, where in the PDF they are outside it. Corners of `frameround` are square, and a frame of `frameshape=` is not drawn.
- **`\FrameSep` of framed.** A framed box has no padding between its rule and its text.
- **xr and xr-hyper.** A reference to a label of another document, read from an `.aux` that LaTeX wrote, shows its number, page, or name with no link. `\autoref` shows its name before the number, and `\hyperref` its text, also with no link. A label read from an `.aux` that tex4ht wrote, with its `.xref` file beside it, links to that document's page. When tex8web built that document, keep the `.ids` file that tex8web writes beside its `.aux` there too. The URL of the other document's PDF, as in `\externaldocument[prefix]{file}[url]`, is ignored. xr's old release, which `\usepackage{xr}[=v5]` loads, works the same way. So does a document that loads both xr and xr-hyper, in any order.
- **tocloft fonts for lists of figures and tables.** `\cftfigfont` and `\cfttabfont` are ignored, and these lists are in the text font.

### Pictures

- **A picture without its `.xbb` file.** The size of a bitmap picture is taken from a `.xbb` file next to it. Without this file, outside a picture drawn as an image, a bitmap is not at its PDF size when it is sized with `scale` or `height`, or with `width`, `height`, and `keepaspectratio`. Such a bitmap turned over by `\scalebox` with a negative height factor stays on the baseline, where in the PDF it hangs below. Without shell escape or with a space in its file name, a PDF picture turned over in this way does the same, and a PDF picture in a `\resizebox` with other content is not at its PDF size. Inside a picture drawn as an image, such as an `overpic`, a LaTeX `picture`, a TikZ picture, or a `tikzcd` diagram, the size is read with `extractbb` instead. Without shell escape or with a space in the file name, a picture there is square: 72bp wide, at its requested size or scale. Make the file with `extractbb -x picture.png`.
- **A size after `angle`**, as in `[angle=90,width=5cm]`, and **`scale` with `width` or `height`** are ignored, and the picture is at its natural size. Put the size before `angle`, or leave out `scale`.
- **`trim` and `viewport`.** The whole picture is shown, at the width of the part that is kept.
- **pdfTeX's primitives that write into the PDF.** An image placed with `\pdfximage` and `\pdfrefximage`, and a form placed with `\pdfxform` and `\pdfrefxform`, are missing. `\pdflastxform` gives the form's number (1 for the first form), and `\pdfxformname` gives the form's place among the document's own forms. In the PDF, forms that packages make count in this place too, such as a picture clipped with `trim` or `viewport`, a TikZ shading or fading, and a hyperref form field. The page leaves these forms out, so after one of them the name is smaller than in the PDF, and a test such as `\ifnum\pdfxformname\pdflastxform=1` can take the other branch. A printed `\the\pdflastxform` differs from the PDF whenever anything before the form writes an object into the PDF. Pages, images, forms made with `\immediate`, and packages such as hyperref and TikZ write objects. An image's bounding box read with `\pdfximagebbox` is `0.0pt`. A color set with `\pdfliteral` or `\pdfcolorstack`, and a rotation set with `\pdfsetmatrix`, are ignored. Use `\includegraphics`, xcolor, and `\rotatebox` in their place.
- **The number of pages of a PDF included with pdfpages.** `\includepdf` and `\includepdfmerge` show each page of the range as a picture. Without shell escape or with a space in the file name, the number of pages of an included PDF is not read, and `last` is page 1. So `pages=-` shows page 1 alone, and an open end, as in `pages={3-}`, shows pages 3, 2, and 1 in that order. A closed range, as in `pages={1-12}`, shows every page of the range. pdfpages' warning in the TeX log names the hint. Give the number of pages with `lastpage=12`, as in `\includepdf[pages=-,lastpage=12]{x}`.

### Reading in a browser

- **The controls are in English**, whatever the document language, and so is the speech for math. A bar is spoken as "divides" in a conditional in braces, as in `P\{A | B\}`, or in a subscript, as in `p_{X|Y}`, and in `\theta | y` on a page with no other conditional. On a page with conditionals, the bar of `a | b` is spoken as "given". In a page built [without Node](#without-node), every bar is spoken as "divides" when readers turn speech on in MathJax's menu. Two bars in one formula that are not a conditional, as in `a \mid b, b \mid c`, are spoken as an absolute value.
- **Find in page.** Readers can find single characters of a formula with the browser's find-in-page command, but not a run of characters such as `Δ(S)`.
- **The drawer, with JavaScript off.** On a narrow screen, the table of contents stays open after readers follow one of its entries. Readers close it with Escape or the table of contents button. A tap beside it also closes it, and follows a link under the tap.
- **Long footnotes, with JavaScript off.** On a wide screen, after long footnotes, the labels of a description list can be below their text. So can the text after an `\hfill` and a proof's QED box.
- **A page opened from disk, or read with JavaScript off.** Fonts are not preloaded. On a phone, the layout of a long page can take a moment longer to settle.
- **Safari after a swipe back.** After a swipe back to a page in Safari, the pages no longer move when the reader returns to that page from history with the up or back button. The reader still returns to the same place.

### Small differences

- **Math in a page built with Node is laid out from estimates**, not browser measurements, for example text in math without MathJax glyphs. A box can be a pixel or so off.
- **Radicals, and delimiters in a math font other than Latin Modern Math,** can differ slightly in size from the PDF, as they come from the MathJax font.
- **The space before inline math after a word in another font**, for example an algorithm2e keyword before its argument. It can be in the word's font without Node, and is in the text font with Node. The two pages can be a pixel apart, and neither always matches the PDF.
- **An `\fbox` or `\colorbox` in a line** is a few points taller than in the PDF. Its text is as tall as a line of the font, where TeX's box is as tall as its letters.
- **Text commands in math.** `\emph` in math is always italic, also in italic text such as a theorem, where the PDF sets it upright. `\textsc` in math is upright, without small capitals.
- **Two [H] algorithms of algorithm2e in a row** are 2em apart, the margins of both. In the PDF, they are about 1em apart.
- **A long caption of algorithm2e's plain, boxed, or plainruled style** ends short of the right edge where the PDF's caption reaches it.
- **A row taller than its strut** in an alignment or in mathtools' cases environments is `\lineskip`, usually 1pt, closer to the next row than in the PDF. In the PDF, `\openup\jot` raises `\lineskip` as well as `\baselineskip`, so such rows are `\lineskip` plus `\jot` apart.
- **A space at the end of the text in a starred cases environment**, as in `otherwise \end{rcases*}`, is dropped. In the PDF, the space is kept, so the column is an interword space wider.
- **Text in another size**, such as a footnote, is set by tex4ht at a whole percent of the body size, rounded down: 81% for 9pt text in an 11pt document, where the PDF has 82.2%. Its math is at the PDF's size, so the math can be up to 2% larger than the words around it.
