// The check of .github/pages/build.sh, the build step of the reusable
// workflow .github/workflows/pages.yml that writers' repositories call.
//   node test/pages.mjs [image]
// Each case writes a writer's repository in a scratch directory and runs
// the script there with a stand-in docker on PATH, which records its
// arguments and writes a fake PDF, log, and page, so the rules for the
// source, the document, the options, and the annotations run without
// TeX. With an image's name, two more cases build in that image: the
// sample's PDF and page, and a LaTeX error. CI runs both on x86_64, after
// test/image.mjs (.github/workflows/image.yml). Needs bash 4, jq, zip, and
// unzip.
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, '.github/pages/build.sh');
const image = process.argv[2];
const failures = [];
let count = 0;

// (the stand-in docker: run [options] image command args, with /doc and
// /site mounted and the working directory under /doc)
const stub = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(args) + '\\n');
const mounts = {}; let cwd = '/doc', i = 1;
for (; args[i].startsWith('-'); i++) {
  if (args[i] === '-v') { const [host, inside] = args[++i].split(':'); mounts[inside] = host; }
  else if (args[i] === '-w') cwd = args[++i];
  else if (args[i] !== '--rm') i++;
}
const host = (p) => mounts['/doc'] + p.slice(4);
const [command, ...rest] = args.slice(i + 1);
const file = rest[rest.length - 1], dir = host(cwd), name = file.replace(/\\.tex$/, '');
const tex = fs.readFileSync(path.join(dir, file), 'utf8');
if (command === 'latexmk') {
  fs.mkdirSync(path.join(dir, 'build/pdf'), { recursive: true });
  if (tex.includes('% stub: latexmk fails')) {
    if (fs.existsSync(path.join(dir, 'stub.log'))) fs.copyFileSync(path.join(dir, 'stub.log'), path.join(dir, 'build/pdf', name + '.log'));
    process.exit(12);
  }
  fs.writeFileSync(path.join(dir, 'build/pdf', name + '.pdf'), '%PDF');
} else if (command === 'tex8web') {
  if (tex.includes('% stub: tex8web fails')) {
    console.log('! Package tex8web Error: LuaLaTeX and XeLaTeX documents are not supported yet.');
    process.exit(1);
  }
  fs.writeFileSync(path.join(mounts['/site'], name + '.html'), 'page of ' + file + ': ' + tex.split('\\n')[0]);
}
`;

const base = mkdtempSync(join(realpathSync(tmpdir()), 'tex8web-pages-'));
const bin = join(base, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'docker'), stub);
chmodSync(join(bin, 'docker'), 0o755);

const article = (first = '% a document') => `${first}\n\\documentclass{article}\n\\begin{document}\nText.\n\\end{document}\n`;

// writes files into dir: { 'path': text }, and zips: { 'a.zip': { files, wrap } }
function write(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}
function zip(dir, name, files, wrap = '') {
  const tmp = mkdtempSync(join(base, 'zip-'));
  write(join(tmp, wrap), files);
  const result = spawnSync('zip', ['-qr', join(dir, name), '.'], { cwd: tmp });
  if (result.status !== 0) throw new Error(`zip failed for ${name}`);
}

// runs build.sh on a repository; returns { status, out, site, calls }
function build({ files = {}, zips = {}, env = {}, event, real }) {
  const dir = mkdtempSync(join(base, 'repo-'));
  const temp = mkdtempSync(join(base, 'temp-'));
  const site = join(temp, 'site');
  mkdirSync(site);
  write(dir, files);
  for (const [name, z] of Object.entries(zips)) zip(dir, name, z.files, z.wrap);
  const log = join(temp, 'docker.log');
  writeFileSync(log, '');
  let eventPath = '';
  if (event) {
    eventPath = join(temp, 'event.json');
    writeFileSync(eventPath, JSON.stringify(event));
  }
  const result = spawnSync('bash', [script], {
    cwd: dir,
    encoding: 'utf8',
    timeout: real ? 900_000 : 60_000,
    env: {
      ...process.env,
      PATH: real ? process.env.PATH : `${bin}:${process.env.PATH}`,
      STUB_LOG: log,
      IMAGE: real ?? 'stub',
      SITE: site,
      RUNNER_TEMP: temp,
      GITHUB_EVENT_PATH: eventPath,
      DOCUMENT: '',
      PDF: 'true',
      OPTIONS: '',
      ...env,
    },
  });
  const calls = readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return { status: result.status, out: (result.stdout ?? '') + (result.stderr ?? ''), site, calls };
}

function test(title, options, expect) {
  count++;
  let result;
  try {
    result = build(options);
    const problems = [];
    expect(result, (ok, message) => { if (!ok) problems.push(message); });
    if (problems.length) failures.push(`${title}: ${problems.join('; ')}\n${result.out.trim()}`);
  } catch (error) {
    failures.push(`${title}: ${error.message}`);
  }
}

const page = (r) => (existsSync(join(r.site, 'index.html')) ? readFileSync(join(r.site, 'index.html'), 'utf8') : '');
const sitefiles = (r) => readdirSync(r.site);
const command = (r, name) => r.calls.find((call) => call.includes(name));
const errors = (r) => r.out.split('\n').filter((line) => line.startsWith('::error'));

test('the sample, main.tex', { files: { 'main.tex': article(), 'references.bib': '' } }, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r).startsWith('page of main.tex'), 'no index.html from main.tex');
  check(!sitefiles(r).includes('main.html'), 'main.html left beside index.html');
  const latexmk = command(r, 'latexmk');
  check(latexmk && latexmk.includes('/doc/.') && latexmk.includes('--network') && !latexmk.includes('-shell-escape'), 'latexmk not run in /doc without network');
  const tex = command(r, 'tex8web');
  check(tex && tex.join(' ').endsWith('-p build/pdf/main.pdf -d /site main.tex'), `tex8web called as ${tex?.join(' ')}`);
});

test('document in a folder, beside a zip', {
  files: { 'main.tex': article(), 'paper/article.tex': article('% the article') },
  zips: { 'old.zip': { files: { 'main.tex': article('% from the zip') } } },
  env: { DOCUMENT: 'paper/article.tex' },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of article.tex: % the article', `page is "${page(r)}"`);
  check(command(r, 'tex8web')?.includes('/doc/paper'), 'not run in the document folder');
});

test('pdf false', { files: { 'main.tex': article() }, env: { PDF: 'false' } }, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(!command(r, 'latexmk'), 'latexmk ran');
  check(!command(r, 'tex8web')?.includes('-p'), 'tex8web given a PDF');
  check(page(r).startsWith('page of main.tex'), 'no page');
});

test('index.tex', { files: { 'index.tex': article() }, env: { DOCUMENT: 'index.tex' } }, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r).startsWith('page of index.tex'), 'no index.html');
});

test('one main file among parts, figures, and subfiles', {
  files: {
    'paper.tex': article(),
    'chapter.tex': '\\section{A part}\n',
    'figure.tex': '\\documentclass[tikz]{standalone}\n',
    'part.tex': '\\documentclass[paper.tex]{subfiles}\n',
    'old.tex': '% \\documentclass{article}\n',
  },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r).startsWith('page of paper.tex'), `page is "${page(r)}"`);
});

test('a class on a later line', { files: { 'paper.tex': '\\documentclass[\n  a4paper]{article}\n' } }, (r, check) => {
  check(r.status === 0 && page(r).startsWith('page of paper.tex'), `exit ${r.status}, page "${page(r)}"`);
});

test('two main files', { files: { 'a.tex': article(), 'b.tex': article() } }, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(errors(r).length === 1 && /Several main \.tex files at the top of the repository: a\.tex b\.tex\. Set document/.test(errors(r)[0]), 'no annotation listing a.tex and b.tex');
  check(!r.calls.length, 'docker ran');
});

test('no main file', { files: { 'notes.txt': '', 'src/paper.tex': article(), 'src/fig.tex': '\\documentclass{standalone}\n' } }, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(/No main \.tex file found at the top of the repository\. Files with \\documentclass: src\/fig\.tex src\/paper\.tex \. Set document/.test(errors(r)[0] ?? ''), 'no annotation listing src/');
});

test('an Overleaf zip beside the sample', {
  files: { 'main.tex': article('% the sample') },
  zips: { 'My_Project.zip': { files: { 'main.tex': article('% from the zip'), 'ppp.png': 'x' } } },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of main.tex: % from the zip', `page is "${page(r)}"`);
  check(/Building main\.tex from My_Project\.zip/.test(r.out), 'no line naming the zip');
});

test('a zip of a folder, with __MACOSX', {
  zips: { 'Paper.ZIP': { files: { 'Paper/thesis.tex': article('% wrapped'), '__MACOSX/Paper/._thesis.tex': 'x' } } },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of thesis.tex: % wrapped', `page is "${page(r)}"`);
});

test('two zips, one pushed', {
  zips: { 'old.zip': { files: { 'main.tex': article('% old') } }, 'new.zip': { files: { 'main.tex': article('% new') } } },
  event: { commits: [{ added: ['new.zip'], modified: [] }, { added: [], modified: ['README.md'] }] },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of main.tex: % new', `page is "${page(r)}"`);
});

test('two zips, none pushed', {
  zips: { 'a.zip': { files: { 'main.tex': article() } }, 'b.zip': { files: { 'main.tex': article() } } },
}, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(/several zip files: a\.zip b\.zip\. Delete/.test(errors(r)[0] ?? ''), 'no annotation listing the zips');
});

test('a zip without LaTeX', {
  files: { 'main.tex': article('% the sample') },
  zips: { 'data.zip': { files: { 'data.csv': '1,2' } } },
}, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(/No main \.tex file found at the top of data\.zip\. Set document/.test(errors(r)[0] ?? ''), 'no annotation naming data.zip');
  check(!sitefiles(r).length, 'the sample was published');
});

test('options with a config and shell escape', {
  files: { 'main.tex': article(), 'web.cfg': '' }, env: { OPTIONS: '-c web.cfg --shell-escape' },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(command(r, 'latexmk')?.includes('-shell-escape'), 'latexmk without -shell-escape');
  check(command(r, 'tex8web')?.join(' ').includes('-p build/pdf/main.pdf -c web.cfg --shell-escape -d /site main.tex'), 'tex8web without the options');
});

const errorLog = [
  'This is pdfTeX',
  './main.tex:25: Undefined control sequence.',
  './main.tex:25: Undefined control sequence.',
  './chapters/a.tex:3: Missing $ inserted: 50% of it',
  './main.tex:30: ==> Fatal error occurred, no output PDF file produced!',
].join('\n');

test('a LaTeX error, in a folder', {
  files: { 'paper/main.tex': article('% stub: latexmk fails'), 'paper/stub.log': errorLog }, env: { DOCUMENT: 'paper/main.tex' },
}, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  const e = errors(r);
  check(e.length === 2, `${e.length} annotations`);
  check(e[0] === '::error file=paper/main.tex,line=25::Undefined control sequence.', `first is ${e[0]}`);
  check(e[1] === '::error file=paper/chapters/a.tex,line=3::Missing $ inserted: 50%25 of it', `second is ${e[1]}`);
  check(!command(r, 'tex8web') && !sitefiles(r).length, 'the page was built');
});

test('a LaTeX error in a zip', {
  zips: { 'proj.zip': { files: { 'main.tex': article('% stub: latexmk fails'), 'stub.log': errorLog } } },
}, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(errors(r)[0] === '::error title=proj.zip::main.tex:25: Undefined control sequence.', `first is ${errors(r)[0]}`);
});

test('a XeLaTeX document', {
  files: {
    'main.tex': article('% stub: latexmk fails'),
    'stub.log': "! Fatal Package fontspec Error: The fontspec package requires either XeTeX or LuaTeX.\n./main.tex:2: Emergency stop.",
  },
}, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(errors(r).length === 1 && /main\.tex needs XeLaTeX or LuaLaTeX/.test(errors(r)[0]), 'no XeLaTeX annotation');
});

test('latexmk fails before LaTeX', { files: { 'main.tex': article('% stub: latexmk fails') } }, (r, check) => {
  check(r.status === 1 && /failed before LaTeX ran/.test(errors(r)[0] ?? ''), `exit ${r.status}, no annotation`);
});

test('tex8web fails', { files: { 'main.tex': article('% stub: tex8web fails') }, env: { PDF: 'false' } }, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(/could not build the page of main\.tex: LuaLaTeX and XeLaTeX documents are not supported yet/.test(errors(r)[0] ?? ''), `annotation is ${errors(r)[0]}`);
});

test('document missing', { files: { 'main.tex': article() }, env: { DOCUMENT: 'paper.tex' } }, (r, check) => {
  check(r.status === 1 && /^::error::paper\.tex not found: set document/.test(errors(r)[0] ?? ''), `exit ${r.status}, annotation ${errors(r)[0]}`);
});

if (image) {
  const photo = (name) => readFileSync(join(root, 'test/fixtures', name));
  const sample = { 'main.tex': photo('test-photo.tex'), 'test-photo.jpg': photo('test-photo.jpg'), 'test-photo.bib': photo('test-photo.bib') };
  test('the sample in the image', { files: sample, real: image }, (r, check) => {
    check(r.status === 0, `exit ${r.status}`);
    check(page(r).includes('<mjx-container'), 'the page has no typeset math');
    check(sitefiles(r).includes('main.pdf') && !sitefiles(r).includes('main.html'), `the site holds ${sitefiles(r).join(' ')}`);
  });
  test('a LaTeX error in the image', { files: { 'main.tex': article().replace('Text.', 'Text \\undefinedmacro.') }, real: image }, (r, check) => {
    check(r.status === 1, `exit ${r.status}`);
    check(errors(r)[0] === '::error file=main.tex,line=4::Undefined control sequence.', `annotation is ${errors(r)[0]}`);
    check(!sitefiles(r).length, 'the site is not empty');
  });
}

rmSync(base, { recursive: true, force: true });
for (const failure of failures) console.log(`not ok: ${failure}`);
console.log(failures.length ? `${failures.length} of ${count} failed` : `ok: ${count} cases of the Pages build`);
process.exit(failures.length ? 1 : 0);
