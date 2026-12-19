// The states a reader makes on a page, shot with test/shots.mjs and shown
// in one HTML page: open preview cards, a copied # link, a filter, a
// followed search result, the picture viewer, a theme switch part way,
// hovers, and forced colors. The states are listed in test/states.json.
//   node test/states.mjs <out> <html dir> [<new html dir>]
//     [--page <page.html> [--page <new page.html>]]
//   node test/states.mjs --documents
//     prints the documents the states use, on one line, for building them
//     (node test/run.mjs $(node test/states.mjs --documents))
// An html dir is laid out as build/test is. Each state runs on its fixture
// and on the --page, if given, at its widths, light and dark, into
// <out>/<state>/<subject>-<build>-<width>, and <out>/index.html shows
// them. With two builds, the page shows old above new, and it and the last
// line of output list the states whose pictures differ. A state that
// matches nothing on the --page, or whose fixture the old build lacks,
// shows "none" there; on its fixture, that is a failure. Exits 1 if a
// state differs, 2 on a failure, after writing the page if it got that far.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { documents, pool, testDir } from './lib/build.mjs';

// exit 2, since exit 1 means a difference
process.on('uncaughtException', error => { console.error(error); process.exit(2); });
const states = JSON.parse(readFileSync(new URL('./states.json', import.meta.url), 'utf8'));
const names = [...new Set(states.map(state => state.page))];
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--documents') {
  console.log(names.join(' '));
  process.exit(0);
}
const pages = [];
for (let i; (i = args.indexOf('--page')) >= 0;) pages.push(resolve(args.splice(i, 2)[1]));
const [out, ...dirs] = args;
if (!out || !dirs.length || dirs.length > 2 || (pages.length && pages.length !== dirs.length)) {
  console.error('usage: node test/states.mjs <out> <html dir> [<new html dir>] [--page <page.html> [--page <new page.html>]]\n'
    + '       node test/states.mjs --documents');
  process.exit(2);
}
// a document's page in an html dir, in the directory testDir names in
// build/test
const fixture = (dir, name) => {
  const doc = documents().find(doc => doc.name === name);
  if (!doc) throw new Error(`test/states.json: no document named ${name}`);
  return join(resolve(dir), basename(testDir(doc)), 'html', doc.tex.replace(/\.tex$/, '.html'));
};
// (an old build may lack a fixture added since: its states show none there)
const missing = names.filter(name => !existsSync(fixture(dirs.at(-1), name)));
if (missing.length) {
  console.error(`no page of ${missing.join(', ')} in ${dirs.at(-1)}; build them with node test/run.mjs ${missing.join(' ')}`);
  process.exit(2);
}

// shots.mjs on one state, subject, build, and width: a picture of each
// scheme, "none" if the state matches nothing on the page, or a failure.
// (Three at once: the fixtures' 24 runs took 16 s, against 37 s one at a
// time and 13 s five at a time)
const builds = dirs.length === 2 ? ['old', 'new'] : ['build'];
const jobs = states.flatMap(state => ['fixture', ...pages.length ? ['page'] : []].flatMap(subject => builds.flatMap((build, b) =>
  state.widths.map(width => ({ state, subject, build, width, file: subject === 'page' ? pages[b] : fixture(dirs[b], state.page),
    dir: join(out, state.name, `${subject}-${build}-${width}`) })))));
const shots = new URL('./shots.mjs', import.meta.url).pathname;
const heights = { 1400: 900, 390: 844 };
// (a signal to this script ends the shots and their Chromes too)
const children = new Set();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  for (const child of children) child.kill();
  process.exit(2);
});
const shoot = job => new Promise(done => {
  rmSync(job.dir, { recursive: true, force: true });
  if (!existsSync(job.file)) {
    job.light = job.dark = 'none';
    return done();
  }
  const child = spawn(process.execPath, [shots, '--window', `${job.width}x${heights[job.width]}`, ...job.state.then ? ['--then', job.state.then] : [],
    '--clip', job.state.clip, ...job.state.options ?? [], job.dir, job.file], { stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  let log = '';
  child.stdout.on('data', data => { log += data; });
  createInterface({ input: child.stderr }).on('line', line => {
    log += `${line}\n`;
    console.error(`${job.state.name}: ${line}`);
  });
  // (a --then whose promise never settles)
  const timer = setTimeout(() => child.kill(), 300000);
  child.on('close', code => {
    clearTimeout(timer);
    children.delete(child);
    // (a fixture has each of its states, so nothing there is a failure)
    const none = code !== 0 && job.subject === 'page' && /nothing matches/.test(log);
    if (code !== 0 && !none) console.error(`${job.state.name}: ${job.subject} ${job.build} ${job.width}px failed (exit ${code}):\n${log}`);
    for (const scheme of ['light', 'dark']) {
      const png = existsSync(job.dir) && readdirSync(job.dir).find(file => file.endsWith(`-${job.width}-${scheme}-000.png`));
      job[scheme] = png ? join(job.dir, png) : none ? 'none' : 'failed';
    }
    done();
  });
});
const started = Date.now();
mkdirSync(out, { recursive: true });
await pool(jobs, 3, shoot);

const html = text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const same = (a, b) => a === b || (![a, b].some(x => ['none', 'failed'].includes(x)) && readFileSync(a).equals(readFileSync(b)));
const picture = file => ['none', 'failed'].includes(file) ? `<span class="none">${file}</span>`
  : `<a href="${html(relative(out, file))}"><img src="${html(relative(out, file))}" alt=""></a>`;
let failed = 0, differ = [];
const sections = states.map(state => {
  let differs = false;
  const rows = ['fixture', ...pages.length ? ['page'] : []].map(subject => {
    const cells = state.widths.flatMap(width => ['light', 'dark'].map(scheme => {
      const views = builds.map(build => jobs.find(job => job.state === state && job.subject === subject && job.build === build && job.width === width)[scheme]);
      failed += views.filter(view => view === 'failed').length;
      const unlike = views.length === 2 && !same(...views);
      differs ||= unlike;
      return `<figure style="flex: ${width}"${unlike ? ' class="differs"' : ''}><figcaption>${width} ${scheme}${unlike ? ', differs' : ''}</figcaption><div>${views.map(picture).join('')}</div></figure>`;
    }));
    const name = subject === 'page' ? basename(pages[0]) : state.page;
    return `<h3>${html(name)}</h3><div class="row">${cells.join('')}</div>`;
  });
  if (differs) differ.push(state.name);
  const options = (state.options ?? []).map(option => /^--/.test(option) ? option : JSON.stringify(option)).join(' ');
  return `<section id="${state.name}"${differs ? ' class="differs"' : ''}><h2>${state.name}${differs ? ' (differs)' : ''}</h2>
<pre>${html(state.then)}\n--clip ${html(JSON.stringify(state.clip))} ${html(options)}</pre>${rows.join('\n')}</section>`;
});
writeFileSync(join(out, 'index.html'), `<!DOCTYPE html><meta charset="utf-8"><title>States</title>
<style>
  :root { color-scheme: light dark; font: 14px sans-serif; } body { margin: 1rem; }
  pre { white-space: pre-wrap; font-size: 12px; } h3 { font-size: 1em; font-weight: normal; margin: 0.5rem 0; }
  .row { display: flex; gap: 0.5rem; align-items: start; }
  figure { margin: 0; min-width: 0; } figcaption { font-size: 12px; } figure > div { display: grid; gap: 2px; }
  img { width: 100%; border: 1px solid GrayText; }
  .none { display: block; padding: 1rem; text-align: center; color: GrayText; border: 1px dashed GrayText; }
  .differs > h2, figure.differs figcaption { color: #d00; } figure.differs > div { outline: 3px solid #d00; }
</style>
<h1>States</h1>
<p>${builds.length === 2 ? `Old (above in each cell): ${html(dirs[0])}${pages.length ? `, ${html(pages[0])}` : ''}. New (below): ${html(dirs[1])}${pages.length ? `, ${html(pages[1])}` : ''}.`
    : `${html(dirs[0])}${pages.length ? `, ${html(pages[0])}` : ''}`}</p>
${builds.length === 2 ? `<p>${differ.length ? `Differing states: ${differ.map(name => `<a href="#${name}">${name}</a>`).join(', ')}` : 'No state differs.'}</p>` : ''}
${sections.join('\n')}
`);
console.log(`${resolve(out, 'index.html')}: ${states.length} states, ${jobs.length} runs in ${Math.round((Date.now() - started) / 1000)}s, `
  + `${jobs.reduce((n, job) => n + ['light', 'dark'].filter(s => job[s] === 'none').length, 0)} pictures none, ${failed} failed`
  + `${builds.length === 2 ? `, ${differ.length} states differ${differ.length ? `: ${differ.join(', ')}` : ''}` : ''}`);
process.exitCode = failed ? 2 : differ.length ? 1 : 0;
