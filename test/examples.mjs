// npm run examples: builds each example's page and PDF into
// examples/<name>/build/{html,pdf}, then the site CI publishes into
// build/site: the index (examples/index.tex), with each example's page in
// a folder named after the example. The examples are not test documents:
// this is their one check, as a merge to main publishes them. It fails if
// a build fails, if an example's page has no <title>, no link to its PDF,
// or no up link to the index, or if the index or a page links to a file
// missing from the site.
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { build, examples, latexmk, pool, root, workers } from './lib/build.mjs';

const docs = examples();
let failed = false;
await pool(docs, workers, async doc => {
  // (the PDF first, as the page build copies it)
  const pdf = (await latexmk(doc, 'build/pdf')).code;
  const html = (await build(doc, join(doc.dir, 'build/html'), join(doc.dir, 'build/tex4ht'))).code;
  const missing = ['build/html/index.html', 'build/pdf/main.pdf'].filter(file => !existsSync(join(doc.dir, file)));
  const wrong = [...missing.map(file => `no ${file}`), ...pdf ? [`latexmk exited with ${pdf}`] : [],
    ...html ? [`make4ht exited with ${html}`] : []];
  failed ||= wrong.length > 0;
  console.log(`${doc.name}: ${wrong.join(', ') || 'built'} (${join(doc.dir, 'build')})`);
});

// (the index is built apart and copied into a new build/site, as an older
// site may hold a removed example)
const site = join(root, 'build/site');
const index = { name: 'examples/index', dir: join(root, 'examples'), tex: 'index.tex', cfg: join(root, 'tex8web.cfg') };
const indexOut = join(root, 'build/siteindex');
const { code } = await build(index, indexOut, join(root, 'build/siteaux'));
rmSync(site, { recursive: true, force: true });
if (existsSync(indexOut)) cpSync(indexOut, site, { recursive: true });
for (const doc of docs) {
  if (existsSync(join(doc.dir, 'build/html'))) cpSync(join(doc.dir, 'build/html'), join(site, basename(doc.dir)), { recursive: true });
}

// the relative links of a page in the site, to a file, that name none
const read = page => existsSync(page) ? readFileSync(page, 'utf8') : '';
const unresolved = (page, html) => [...html.matchAll(/ (?:href|src)='([^':#?]+)['#?]/g)]
  .map(m => join(dirname(page), decodeURIComponent(m[1]))).filter(file => !existsSync(file))
  .map(file => `no ${file.slice(site.length + 1)}`);

const page = join(site, 'index.html');
const html = read(page);
const wrong = [...!html ? ['no index.html'] : [], ...code ? [`make4ht exited with ${code}`] : [], ...unresolved(page, html)];
failed ||= wrong.length > 0;
console.log(`site: ${wrong.join(', ') || 'built'} (${site})`);

// (the title is shown in tabs and link previews)
for (const doc of docs) {
  const file = join(site, basename(doc.dir), 'index.html');
  const html = read(file);
  if (!html) continue;
  const wrong = [...!/<title>\s*\S/.test(html) ? ['no <title>'] : [],
    ...!html.includes("href='main.pdf'") ? ['no link to its PDF'] : [],
    ...!html.includes(`class='tex8web-control tex8web-up' href='${doc.up}'`) ? ['no up link to the index'] : [],
    ...unresolved(file, html)];
  failed ||= wrong.length > 0;
  console.log(`${doc.name}: ${wrong.join(', ') || 'linked'}`);
}
process.exitCode = failed ? 1 : 0;
