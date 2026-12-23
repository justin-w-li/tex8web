// Writes a site of the pages built by tex8web in a folder:
//   node site.mjs <folder> <site>
// Run by `tex8web --site`; see CONTRIBUTING.md, "Sites". The folder is
// copied to the site, which is emptied first, and the folder is left as it
// is. Without an index.html at the site's top, the root page is built
// there: index.tex in the directory tex8web runs from, or else
// tex/tex8web-index.tex, with \WebSiteName and \WebDocumentList
// (tex8web-page.tex) defined from the pages. Then each page built by
// tex8web in the site loses its scripts, the part of its stylesheet that
// comes from css/tex8web.css, and its fonts, which are put once in
// tex8web-shared/ at the site's top, under names with a hash of their
// content. Each font is cut to the characters of every page's copy of it.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, relative, resolve, sep } from 'node:path';
import { characters, cut } from './subset.mjs';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const scripts = ['tex8web-head.js', 'tex8web-page.js'];
const license = '/*! tex8web | (c) 2026 Justin Li | MIT License */';
const fail = message => {
  console.error(`tex8web: ${message}`);
  process.exit(1);
};

if (process.argv.length !== 4) fail('usage: tex8web --site [-d site] [folder]');
const input = resolve(process.argv[2]), site = resolve(process.argv[3]);
const shared = join(site, 'tex8web-shared');
const inside = (dir, parent) => !relative(parent, dir).startsWith('..') && !relative(parent, dir).startsWith(sep);
if (!existsSync(input) || !statSync(input).isDirectory()) fail(`no folder ${input}`);
if (existsSync(join(input, 'tex8web-shared'))) fail(`${input} holds tex8web-shared/: it is a site, and not a folder of pages`);
if (inside(site, input) || inside(input, site)) fail(`the site ${site} and the folder ${input} must not hold each other`);
// (a site is emptied, so a folder that is not one is kept)
if (existsSync(join(site, '.git'))) fail(`${site} holds .git/, which tex8web --site would delete: name another folder with -d`);
if (existsSync(site) && readdirSync(site).length && !existsSync(shared)) {
  fail(`${site} is not a site written by tex8web --site: remove it, or name another folder with -d`);
}

// the folders of tex8web's pages, with their pages, each found by its
// script tags (page.lua)
const pageFolders = top => {
  const found = [];
  const walk = dir => {
    const names = readdirSync(dir, { withFileTypes: true });
    const pages = names.filter(entry => entry.isFile() && entry.name.endsWith('.html'))
      .map(entry => join(dir, entry.name))
      .filter(page => scripts.every(script => readFileSync(page, 'utf8').includes(` src='${script}'`)));
    if (pages.length) found.push({ dir, pages, prefix: relative(dir, shared).split(sep).join('/') + '/' });
    for (const entry of names) if (entry.isDirectory()) walk(join(dir, entry.name));
  };
  walk(top);
  return found;
};
if (!pageFolders(input).length) fail(`no page built by tex8web in ${input}`);
// (the site's folder is emptied and kept, as it may be a container's mount)
if (existsSync(site)) for (const name of readdirSync(site)) rmSync(join(site, name), { recursive: true, force: true });
// (tex8web-shared/ first marks the folder as a site, also for a run that fails)
mkdirSync(shared, { recursive: true });
// (without .git/, which would stop the next run)
cpSync(input, site, { recursive: true, filter: path => basename(path) !== '.git' });
// (a page's path in the folder given, for messages)
const given = path => join(input, relative(site, path));

// The root page. Its list is of the page folders, in the order of
// TEX8WEB_SITE_PAGES (their paths, a line each, which the GitHub Pages
// workflow gives as the order of its documents), then by path, with each
// folder's index.html, or else its first page, and the page's title. The
// default root page is in the documents' fonts when they all have the
// same (assets.lua, font_css), given by their NFSS families.
if (!existsSync(join(site, 'index.html'))) {
  const order = (process.env.TEX8WEB_SITE_PAGES ?? '').split('\n').filter(Boolean);
  const rank = path => order.includes(path) ? order.indexOf(path) : order.length;
  const listed = pageFolders(site).map(folder => ({ ...folder, path: relative(site, folder.dir).split(sep).join('/') }))
    .sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path, 'en', { numeric: true }));
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
  const decode = text => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, name) => name[0] === '#'
    ? String.fromCodePoint(Number(name.replace(/^#x/i, '0x').replace(/^#/, ''))) : entities[name] ?? all);
  // (text for TeX, with its special characters printed)
  const tex = text => text.replace(/[\\{}$&#^_%~<>|]/g, c => ({ '\\': '\\textbackslash{}', '^': '\\textasciicircum{}',
    '~': '\\textasciitilde{}', '<': '\\textless{}', '>': '\\textgreater{}', '|': '\\textbar{}' })[c] ?? `\\${c}`);
  // (The titles are HTML, written by \HCode, as a title may have any
  // character and the root page's fonts have few. The addresses are for
  // tex4ht's \Link, which expands them. Both are read with #, %, &, and _
  // as other characters, and keep only characters that TeX does not
  // change.)
  const html = text => text.replace(/[ \t\r\n]+/g, ' ').replace(/[^\w ,.:;!?'()*+=/-]/gu, c => `&#x${c.codePointAt(0).toString(16).toUpperCase()};`);
  const address = path => [...Buffer.from(path)].map(byte => /[\w/.-]/.test(String.fromCharCode(byte)) && byte < 128
    ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join('');
  const items = listed.map(folder => {
    const page = folder.pages.find(page => basename(page) === 'index.html') ?? folder.pages[0];
    const title = decode(readFileSync(page, 'utf8').match(/<title>([^]*?)<\/title>/)?.[1].trim() || folder.path);
    return `\\item \\Link[${address(`${folder.path}/${basename(page)}`)}]{}{}\\HCode{${html(title)}}\\EndLink`;
  });
  const name = process.env.TEX8WEB_SITE_NAME || basename(process.cwd());
  const work = mkdtempSync(join(tmpdir(), 'tex8web-site-'));
  process.on('exit', () => rmSync(work, { recursive: true, force: true }));
  writeFileSync(join(work, 'tex8web-site.tex'), ['% the site\'s name and its pages, for tex8web-page.tex',
    `\\def\\WebSiteName{${tex(name)}}`, '\\begingroup\\catcode`\\#=12 \\catcode`\\%=12 \\catcode`\\&=12 \\catcode`\\_=12',
    `\\gdef\\WebDocumentList{\\begin{itemize}`, ...items, '\\end{itemize}}\\endgroup', ''].join('\n'));
  let source = resolve('index.tex');
  if (!existsSync(source)) {
    const families = { 'TeX Gyre Termes': 'ptm', 'TeX Gyre Pagella': 'ppl', 'TeX Gyre Heros': 'phv', 'TeX Gyre Cursor': 'pcr',
      'TeX Gyre Bonum': 'pbk', 'TeX Gyre Schola': 'pnc', 'TeX Gyre Adventor': 'pag', XCharter: 'bch' };
    const fonts = new Set(listed.map(folder => {
      const css = readdirSync(folder.dir).filter(name => name.endsWith('.css')).map(name => readFileSync(join(folder.dir, name), 'utf8')).join('\n');
      const lines = [['rm', 'roman'], ['sf', 'sans'], ['tt', 'mono']].map(([command, role]) => {
        // (the last, the document's, after css/tex8web.css's Latin Modern)
        const font = [...css.matchAll(new RegExp(`--tex8web-${role}: "([^"]+)"`, 'g'))].pop()?.[1];
        return families[font] ? `\\renewcommand\\${command}default{${families[font]}}` : '';
      });
      const body = css.match(/html body \{ font-family: var\(--tex8web-(sans|mono)\); \}/)?.[1];
      if (body) lines.push(`\\renewcommand\\familydefault{\\${body === 'sans' ? 'sf' : 'tt'}default}`);
      return lines.filter(Boolean).join('\n');
    }));
    source = join(work, 'index.tex');
    const text = readFileSync(join(root, 'tex/tex8web-index.tex'), 'utf8');
    writeFileSync(source, fonts.size === 1 ? text.replace(/^\\begin\{document\}$/m, `${[...fonts][0]}\n$&`) : text);
  }
  const out = join(work, 'root');
  const built = spawnSync(join(root, 'bin/tex8web'), ['--no-pdf', '-d', out, '-B', join(work, 'aux'), source], {
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 28,
    env: { ...process.env, TEXINPUTS: `${work}${delimiter}${process.env.TEXINPUTS ?? ''}` } });
  if (built.status !== 0) {
    process.stderr.write(built.stdout.split('\n').slice(-40).join('\n') + built.stderr);
    fail(`the root page, ${relative(process.cwd(), source) || source}, did not build`);
  }
  // (names that differ only in case are one file on macOS and Windows)
  const taken = new Set(readdirSync(site).map(name => name.toLowerCase()));
  const clashes = readdirSync(out).filter(name => taken.has(name.toLowerCase()));
  if (clashes.length) fail(`the root page's files ${clashes.join(', ')} have the names of folders in ${input}: rename the documents published there`);
  cpSync(out, site, { recursive: true });
}

const folders = pageFolders(site);
const files = new Map();
const hashed = (path, content) => {
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 10);
  const name = path.replace(/(\.[^./]+)$/, `.${hash}$1`);
  files.set(name, content);
  return name;
};

// The fonts. A page's font is either whole or cut by prerender.mjs from
// its source. The source is found among tex8web's, MathJax's, and TeX
// Live's fonts: the same file, or the one whose cut to the characters the
// font has gives the font back, as two MathJax packages have fonts of one
// name. A font that no candidate gives back is from another tex8web, and
// the pages must be built again. The characters are the font's own, as
// make4ht's passes after prerendering can add characters to the page. The
// fonts are read and cut one at a time: run for every folder at once, the
// cut of a long document's lmmono10-regular.woff2 gave other bytes than the
// same cut run alone.
const mathjax = Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies)
  .filter(name => name.startsWith('@mathjax/'));
const candidates = name => {
  const found = [join(root, 'fonts', name)];
  for (const pkg of mathjax) {
    try { found.push(require.resolve(`${pkg}/chtml/woff2/${name}`)); } catch {}
  }
  const otf = spawnSync('kpsewhich', [name.replace(/\.woff2$/, '.otf')], { encoding: 'utf8' }).stdout?.trim();
  if (otf) found.push(otf);
  return found.filter(existsSync);
};
const groups = new Map();
const fontsOf = dir => {
  const all = [];
  const list = sub => {
    // (not hidden files, such as the .DS_Store that Finder writes)
    for (const entry of readdirSync(join(dir, sub), { withFileTypes: true }).filter(entry => !entry.name.startsWith('.'))) {
      const path = `${sub}/${entry.name}`;
      if (entry.isDirectory()) list(path); else all.push(path);
    }
  };
  if (existsSync(join(dir, 'fonts'))) list('fonts');
  return all;
};
for (const folder of folders) {
  for (const path of fontsOf(folder.dir)) {
    const bytes = readFileSync(join(folder.dir, path));
    // (no characters for a file that is not a WOFF2 font)
    const chars = path.endsWith('.woff2') && await characters(bytes).catch(() => null);
    let source, whole;
    for (const candidate of candidates(basename(path))) {
      const original = readFileSync(candidate);
      if (original.equals(bytes)) [source, whole] = [candidate, true];
      else if (chars && Buffer.from(await cut(original, chars.join(''))).equals(bytes)) source = candidate;
      if (source) break;
    }
    if (!source) fail(`${given(join(folder.dir, path))} is not a font of this tex8web: build the page again`);
    const key = `${path}\n${source}`;
    const group = groups.get(key) ?? { path, source, whole: false, chars: new Set(), folders: [] };
    group.whole ||= whole;
    if (chars) chars.forEach(c => group.chars.add(c));
    group.folders.push(folder);
    groups.set(key, group);
  }
}
// (the fonts' license, which is copied with every font, keeps its name)
for (const group of groups.values()) {
  const content = group.whole ? readFileSync(group.source) : Buffer.from(await cut(readFileSync(group.source), [...group.chars].join('')));
  const name = basename(group.path) === 'LICENSE.txt' ? group.path : hashed(group.path, content);
  if (name === group.path) files.set(name, content);
  for (const folder of group.folders) (folder.renamed ??= new Map()).set(group.path, name);
}

// the ends of the top-level rules of css, from i on: a block's closing
// brace, or a semicolon outside any block
function* ends(css, i = 0) {
  let depth = 0;
  for (; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") {
      for (i++; i < css.length && css[i] !== c; i++) if (css[i] === '\\') i++;
    } else if (css.startsWith('/*', i)) {
      i = css.indexOf('*/', i + 2) + 1 || css.length;
    } else if (c === '{') {
      depth++;
    } else if (c === '}' && --depth === 0 || c === ';' && depth === 0) {
      yield i + 1;
    }
  }
}
const rules = [...ends(readFileSync(join(root, 'css/tex8web.css'), 'utf8'))].length;

// The pages. The page's stylesheet is tex4ht's rules, tex8web's license
// line, css/tex8web.css's rules, and the document's rules (assets.lua,
// M.stylesheet). Its tex4ht rules go into a <style> before the link to
// tex8web.css's rules, and the document's after it, so the cascade keeps
// its order. css/tex8web.css's rules hold the text's width in the media
// queries of wide screens, so documents of other widths get other copies.
// Their faces go to the document's part, as they name fonts cut for these
// pages.
const faces = /@font-face\s*\{[^}]*\}\n?/g;
const fonts = (folder, text) => text
  .replace(/url\((["']?)(fonts\/[^"')]+)\1\)/g, (all, quote, path) =>
    folder.renamed?.has(path) ? `url(${quote}${folder.prefix}${folder.renamed.get(path)}${quote})` : all);
const changed = new Map();
for (const folder of folders) {
  for (const name of readdirSync(folder.dir).filter(name => name.endsWith('.css'))) {
    changed.set(join(folder.dir, name), fonts(folder, readFileSync(join(folder.dir, name), 'utf8')));
  }
  for (const page of folder.pages) {
    let html = readFileSync(page, 'utf8');
    for (const script of scripts) {
      const name = hashed(script, readFileSync(join(folder.dir, script)));
      html = html.replace(` src='${script}'`, ` src='${folder.prefix}${name}'`);
    }
    html = html.replace(/ data-fonts='([^']*)'/, (_, list) => ` data-fonts='${list.replace(/\S+/g,
      path => folder.renamed?.has(path) ? folder.prefix + folder.renamed.get(path) : path)}'`);
    const link = html.match(/<link href='([^']+)' rel='stylesheet' type='text\/css' \/>/);
    const path = link && join(folder.dir, link[1]);
    const css = path && changed.get(path);
    const start = css?.indexOf(`${license}\n`) ?? -1;
    if (start < 0) fail(`${given(page)} has no stylesheet by this tex8web: build the page again`);
    const end = [...ends(css, start + license.length)][rules - 1];
    if (!end) fail(`${given(path)} has fewer rules than css/tex8web.css: build the page again`);
    const ours = css.slice(start, end);
    if (/url\((?!["']?data:)/.test(ours.replace(faces, ''))) fail(`${given(path)}: a url() in tex8web.css's rules`);
    const before = css.slice(0, start);
    const name = hashed('tex8web.css', ours.replace(faces, ''));
    changed.set(path, (ours.match(faces) ?? []).join('') + css.slice(end).replace(/^\n/, ''));
    html = html.replace(link[0], () => (before.trim() ? `<style>${before}</style>` : '')
      + `<link href='${folder.prefix}${name}' rel='stylesheet' type='text/css' />${link[0]}`);
    changed.set(page, html);
  }
}

for (const [name, content] of files) {
  mkdirSync(dirname(join(shared, name)), { recursive: true });
  writeFileSync(join(shared, name), content);
}
for (const [path, content] of changed) writeFileSync(path, content);
for (const folder of folders) {
  rmSync(join(folder.dir, 'fonts'), { recursive: true, force: true });
  for (const script of scripts) rmSync(join(folder.dir, script));
}
console.log(`${site}: ${folders.length} page folder(s), with ${files.size} file(s) in tex8web-shared/:\n${folders.map(folder => `  ${relative(site, folder.dir) || '.'}`).join('\n')}`);
