// Shares the files that the pages of a site have in common, in place:
//   node site.mjs <folder>
// Run by `tex8web --site`; see CONTRIBUTING.md, "Sites". Each page built by
// tex8web under the folder loses its scripts, the part of its stylesheet
// that comes from css/tex8web.css, and its fonts, which are put once in
// tex8web-shared/ at the folder's top, under names with a hash of their
// content. Each font is cut to the characters of every page's copy of it.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { characters, cut } from './subset.mjs';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const scripts = ['tex8web-head.js', 'tex8web-page.js'];
const license = '/*! tex8web | (c) 2026 Justin Li | MIT License */';
const fail = message => {
  console.error(`tex8web: ${message}`);
  process.exit(1);
};

const site = resolve(process.argv[2] ?? fail('usage: tex8web --site <folder>'));
const shared = join(site, 'tex8web-shared');
if (existsSync(shared)) fail(`${shared} exists: the folder's files are already shared`);

// the folders of tex8web's pages, with their pages, each found by its
// script tags (page.lua)
const folders = [];
const walk = dir => {
  const names = readdirSync(dir, { withFileTypes: true });
  const pages = names.filter(entry => entry.isFile() && entry.name.endsWith('.html'))
    .map(entry => join(dir, entry.name))
    .filter(page => scripts.every(script => readFileSync(page, 'utf8').includes(` src='${script}'`)));
  if (pages.length) folders.push({ dir, pages, prefix: relative(dir, shared).split(sep).join('/') + '/' });
  for (const entry of names) if (entry.isDirectory()) walk(join(dir, entry.name));
};
walk(site);
if (!folders.length) fail(`no page built by tex8web in ${site}`);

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
    if (!source) fail(`${join(folder.dir, path)} is not a font of this tex8web: build the page again`);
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
    if (start < 0) fail(`${page} has no stylesheet by this tex8web: build the page again`);
    const end = [...ends(css, start + license.length)][rules - 1];
    if (!end) fail(`${path} has fewer rules than css/tex8web.css: build the page again`);
    const ours = css.slice(start, end);
    if (/url\((?!["']?data:)/.test(ours.replace(faces, ''))) fail(`${path}: a url() in tex8web.css's rules`);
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
console.log(`${folders.length} page folder(s): ${files.size} file(s) in ${shared}`);
