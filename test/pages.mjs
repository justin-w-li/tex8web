// The check of .github/pages/build.sh, the build step of the reusable
// workflow .github/workflows/pages.yml that writers' repositories call.
//   node test/pages.mjs [image]
// Each case writes a writer's repository in a scratch directory and runs
// the script there with a stand-in docker on PATH, which records its
// arguments and writes a fake PDF, log, and page, so the rules for the
// source, the document, the options, and the annotations run without
// TeX. With an image's name, three more cases build in that image: the
// sample's PDF, page, and picture for link previews, a LaTeX error, and
// a XeLaTeX document. CI runs both on x86_64, after
// test/image.mjs (.github/workflows/image.yml). Needs bash 4, git, zip,
// unzip, and python3, on Linux: macOS's unzip garbles accented names.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, '.github/pages/build.sh');
const image = process.argv[2];
const failures = [];
let count = 0;

// (the stand-in docker: run [options] image command args, with /doc and
// /site mounted and the working directory under /doc. tex8web --site
// copies /html to /site, with an index.html that lists the pages)
const stub = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(args) + '\\n');
const mounts = {}, env = {}; let cwd = '/doc', i = 1;
for (; args[i].startsWith('-'); i++) {
  if (args[i] === '-v') { const [host, inside] = args[++i].split(':'); mounts[inside] = host; }
  else if (args[i] === '-e') { const [name, ...value] = args[++i].split('='); env[name] = value.join('='); }
  else if (args[i] === '-w') cwd = args[++i];
  else if (!['--rm', '--init'].includes(args[i])) i++;
}
const host = (p) => mounts['/doc'] + p.slice(4);
const [command, ...rest] = args.slice(i + 1);
if (rest[0] === '--site') {
  fs.cpSync(mounts['/html'], mounts['/site'], { recursive: true });
  fs.writeFileSync(path.join(mounts['/site'], 'index.html'), 'site ' + env.TEX8WEB_SITE_NAME + ': ' + env.TEX8WEB_SITE_PAGES.trim().split('\\n').join(' '));
  process.exit(0);
}
const file = rest[rest.length - 1], dir = host(cwd), name = file.replace(/\\.tex$/, '');
const tex = fs.readFileSync(path.join(dir, file), 'utf8');
console.log(tex.split('\\n')[0]);
if (command === 'tex8web') {
  if (!rest.includes('--no-pdf')) {
    fs.mkdirSync(path.join(dir, 'build/pdf'), { recursive: true });
    if (tex.includes('% stub: latexmk fails')) {
      if (fs.existsSync(path.join(dir, 'stub.log'))) fs.copyFileSync(path.join(dir, 'stub.log'), path.join(dir, 'build/pdf', name + '.log'));
      console.error('tex8web: the PDF of ' + file + ' did not build, so neither did its page. To build the page alone, pass --no-pdf.');
      process.exit(1);
    }
    fs.writeFileSync(path.join(mounts['/site'], name + '.pdf'), '%PDF');
  }
  if (tex.includes('% stub: tex8web fails')) {
    console.log('! Package tex8web Error: LuaLaTeX and XeLaTeX documents are not supported yet.');
    process.exit(1);
  }
  fs.writeFileSync(path.join(mounts['/site'], 'index.html'), 'page of ' + file + ': ' + tex.split('\\n')[0]);
  if (tex.includes('% stub: link')) fs.symlinkSync('/etc/hosts', path.join(mounts['/site'], 'hosts'));
}
`;

const base = mkdtempSync(join(realpathSync(tmpdir()), 'tex8web-pages-'));
const bin = join(base, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'docker'), stub);
chmodSync(join(bin, 'docker'), 0o755);

const article = (first = '% a document') => `${first}\n\\documentclass{article}\n\\begin{document}\nText.\n\\end{document}\n`;

// writes files, { 'path': text }, into dir
function write(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}
// writes a zip of files and of symbolic links, { 'path': target }, into
// dir, in a folder named wrap when given
function zip(dir, name, files, wrap = '', links = {}) {
  const tmp = mkdtempSync(join(base, 'zip-'));
  write(join(tmp, wrap), files);
  for (const [link, target] of Object.entries(links)) symlinkSync(target, join(tmp, link));
  const result = spawnSync('zip', ['-qry', join(dir, name), '.'], { cwd: tmp });
  if (result.status !== 0) throw new Error(`zip failed for ${name}`);
}

function git(dir, args, date) {
  const time = `@${date} +0000`;
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: time, GIT_COMMITTER_DATE: time },
  });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr}`);
}

// runs build.sh on a repository of files and zips, or of commits, each
// { files, zips }, made one minute apart, and links, { 'path': target };
// returns { status, out, site, calls }
function build({ files = {}, zips = {}, links = {}, commits, env = {}, real }) {
  const dir = mkdtempSync(join(base, 'repo-'));
  const temp = mkdtempSync(join(base, 'temp-'));
  const site = join(temp, 'site');
  mkdirSync(site);
  if (commits) {
    git(dir, ['init', '-q'], 0);
    commits.forEach((commit, i) => {
      write(dir, commit.files ?? {});
      for (const [name, z] of Object.entries(commit.zips ?? {})) zip(dir, name, z.files, z.wrap, z.links);
      for (const name of commit.remove ?? []) rmSync(join(dir, name));
      git(dir, ['add', '-A'], 1_800_000_000 + 60 * i);
      git(dir, ['commit', '-q', '-m', `commit ${i}`], 1_800_000_000 + 60 * i);
    });
  }
  write(dir, files);
  for (const [link, target] of Object.entries(links)) symlinkSync(target, join(dir, link));
  for (const [name, z] of Object.entries(zips)) zip(dir, name, z.files, z.wrap, z.links);
  const log = join(temp, 'docker.log');
  writeFileSync(log, '');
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
      CALLER_WORKFLOW: 'writer/paper/.github/workflows/publish.yml@refs/heads/main',
      DOCUMENT: '',
      PDF: 'true',
      OPTIONS: '',
      PAGE_URL: '',
      ...env,
    },
  });
  // (a killed build leaves its container running)
  if (real && result.error) {
    const left = spawnSync('docker', ['ps', '-q', '--filter', `ancestor=${real}`], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean);
    if (left.length) spawnSync('docker', ['rm', '-f', ...left], { stdio: 'ignore', timeout: 60_000 });
  }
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
  const tex = command(r, 'tex8web');
  check(tex && tex.includes('/doc/.') && tex.includes('--network'), 'tex8web not run in /doc without network');
  check(tex?.join(' ').endsWith(' tex8web -d /site main.tex'), `tex8web called as ${tex?.join(' ')}`);
  check(sitefiles(r).includes('main.pdf'), 'no PDF in the site');
  check(r.calls.length === 1, `docker ran ${r.calls.length} times`);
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
  check(command(r, 'tex8web')?.includes('--no-pdf'), 'tex8web without --no-pdf');
  check(!sitefiles(r).includes('main.pdf'), 'a PDF in the site');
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
  check(/No main \.tex file found at the top of the repository\. Files with \\documentclass: src\/fig\.tex src\/paper\.tex\. Set document in \.github\/workflows\/publish\.yml/.test(errors(r)[0] ?? ''), 'no annotation listing src/');
});

test('an Overleaf zip uploaded beside the sample', {
  commits: [
    { files: { 'main.tex': article('% the sample') } },
    { zips: { 'My_Project.zip': { files: { 'main.tex': article('% from the zip'), 'ppp.png': 'x' } } } },
  ],
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of main.tex: % from the zip', `page is "${page(r)}"`);
  check(/Building main\.tex from My_Project\.zip/.test(r.out), 'no line naming the zip');
});

test('a zip committed with the .tex files', {
  commits: [{ files: { 'main.tex': article('% the paper') }, zips: { 'submission.zip': { files: { 'main.tex': article('% old') } } } }],
}, (r, check) => {
  check(page(r) === 'page of main.tex: % the paper', `page is "${page(r)}"`);
});

test('the sample deleted after the zip', {
  commits: [
    { files: { 'main.tex': article('% the sample') } },
    { zips: { 'project.zip': { files: { 'main.tex': article('% zip') } } } },
    { remove: ['main.tex'] },
  ],
}, (r, check) => {
  check(page(r) === 'page of main.tex: % zip', `page is "${page(r)}"`);
});

test('a zip of 2000 files', {
  commits: [
    { files: { 'main.tex': article('% the sample') } },
    { zips: { 'big.zip': { files: { 'main.tex': article('% big'), ...Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`figures/figure-with-a-long-name-${i}.png`, 'x'])) } } } },
  ],
}, (r, check) => {
  check(page(r) === 'page of main.tex: % big', `page is "${page(r)}"`);
});

test('document in a zip', {
  commits: [
    { files: { 'main.tex': article('% the sample') } },
    { zips: { 'P.zip': { files: { 'thesis.tex': article('% thesis'), 'cover.tex': article('% cover') } } } },
  ],
  env: { DOCUMENT: 'thesis.tex' },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of thesis.tex: % thesis', `page is "${page(r)}"`);
});

test('a zip with .tex files in several folders', {
  commits: [
    { files: { 'main.tex': article('% the sample') } },
    { zips: { 'extras.zip': { files: { 'figures/plot.tex': article(), 'code/run.py': 'x' } } } },
  ],
}, (r, check) => {
  check(page(r) === 'page of main.tex: % the sample', `page is "${page(r)}"`);
});

test('a zip that holds a link', {
  zips: { 'link.zip': { files: { 'main.tex': article('% zip') }, links: { up: '/' } } },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(!existsSync(join(r.site, '..', 'source', 'up')), 'the link was kept');
});

// (a folder outside the repository, which a zip's link names)
const outside = join(base, 'outside');
write(outside, { 'main.tex': article('% outside') });
test('a zip that is a link alone', { zips: { 'only.zip': { files: {}, links: { 'only.tex': outside } } } }, (r, check) => {
  check(r.status === 1 && /No main \.tex file found at the top of only\.zip/.test(errors(r)[0] ?? ''), `exit ${r.status}, annotation ${errors(r)[0]}`);
  check(!r.calls.length, 'docker ran');
});

test('a link in the page folder', { files: { 'main.tex': article('% stub: link') } }, (r, check) => {
  check(r.status === 1 && /holds a link/.test(errors(r)[0] ?? ''), `exit ${r.status}, annotation ${errors(r)[0]}`);
});

test('workflow commands in the output', { files: { 'main.tex': article('::error::forged') } }, (r, check) => {
  // (each line the document printed between a ::stop-commands:: and its
  // token)
  let off = null, printed = 0;
  for (const line of r.out.split('\n')) {
    const stop = line.match(/^::stop-commands::([0-9a-f]{32})$/);
    if (stop) off = stop[1];
    else if (off && line === `::${off}::`) off = null;
    else if (line === '::error::forged') printed += off ? 1 : 100;
  }
  check(printed === 1, `the document's lines are not all between ::stop-commands:: and its token (${printed})`);
});

test('zips committed with the .tex files', {
  commits: [{ files: { 'main.tex': article('% the paper') }, zips: { 'a.zip': { files: { 'main.tex': article() } }, 'b.zip': { files: { 'main.tex': article() } } } }],
}, (r, check) => {
  check(page(r) === 'page of main.tex: % the paper', `page is "${page(r)}"`);
});

const runner = join(base, 'runner');
write(runner, { 'pdf/main.log': './secret.txt:1: the runner\'s file' });
test('a build folder that is a link', {
  files: { 'main.tex': article('% stub: latexmk fails') }, links: { build: runner },
}, (r, check) => {
  check(r.status === 1 && /failed before LaTeX ran/.test(errors(r)[0] ?? ''), `exit ${r.status}, annotation ${errors(r)[0]}`);
});

test('a zip of a folder, with __MACOSX', {
  zips: { 'Paper.ZIP': { files: { 'Paper/thesis.tex': article('% wrapped'), '__MACOSX/Paper/._thesis.tex': 'x' } } },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of thesis.tex: % wrapped', `page is "${page(r)}"`);
});

// (é as the Finder writes it, e and a combining accent, and composed)
test('a zip from the Finder, with an accented name', {
  zips: { 'Thèse.zip': { files: { 'Th\u0065\u0300se/main.tex': article('% accented'), 'Th\u0065\u0300se/figures/\u0065\u0301t\u0065\u0301.png': 'x' } } },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of main.tex: % accented', `page is "${page(r)}"`);
  const source = join(r.site, '../source');
  const folder = readdirSync(source);
  check(folder.length === 1 && folder[0] === 'Th\u00e8se', `the source holds ${JSON.stringify(folder)}`);
  const pictures = existsSync(join(source, 'Th\u00e8se/figures')) ? readdirSync(join(source, 'Th\u00e8se/figures')) : [];
  check(pictures.length === 1 && pictures[0] === '\u00e9t\u00e9.png', `the picture is named ${JSON.stringify(pictures)}`);
});

test('two zips, the one committed last', {
  commits: [
    { files: { 'main.tex': article('% the sample') } },
    { zips: { 'Old_Name.zip': { files: { 'main.tex': article('% old') } } } },
    { zips: { 'New_Name.zip': { files: { 'main.tex': article('% new') } } } },
    { files: { 'README.md': 'edited' } },
  ],
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of main.tex: % new', `page is "${page(r)}"`);
});

test('the .tex files changed after the zip', {
  commits: [
    { zips: { 'project.zip': { files: { 'main.tex': article('% zip') } } } },
    { files: { 'main.tex': article('% edited') } },
  ],
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of main.tex: % edited', `page is "${page(r)}"`);
});

test('two zips in one commit', {
  commits: [{ zips: { 'a.zip': { files: { 'main.tex': article() } }, 'b.zip': { files: { 'main.tex': article() } } } }],
  env: { CALLER_WORKFLOW: 'writer/paper/.github/workflows/site.yml@refs/heads/main' },
}, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(/committed at the same time: a\.zip b\.zip\. Delete all but the one to publish\./.test(errors(r)[0] ?? ''), 'no annotation listing the zips');
});

test('a zip without LaTeX', {
  files: { 'main.tex': article('% the sample') },
  zips: { 'data.zip': { files: { 'data.csv': '1,2', 'deep/deeper/x.tex': article() } } },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(page(r) === 'page of main.tex: % the sample', `page is "${page(r)}"`);
});

test('options with a config and shell escape', {
  files: { 'main.tex': article(), 'web.cfg': '' }, env: { OPTIONS: '-c web.cfg --shell-escape' },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(command(r, 'tex8web')?.join(' ').endsWith(' tex8web -c web.cfg --shell-escape -d /site main.tex'), 'tex8web without the options');
});

test('the address of the published page, before the options', {
  files: { 'main.tex': article(), 'web.cfg': '' }, env: { OPTIONS: '-c web.cfg', PAGE_URL: 'https://writer.github.io/paper/' },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  check(command(r, 'tex8web')?.join(' ').endsWith(' tex8web --page-url https://writer.github.io/paper/ -c web.cfg -d /site main.tex'), 'tex8web without the address');
});

const errorLog = [
  'This is pdfTeX',
  './main.tex:25: Undefined control sequence.',
  './main.tex:25: Undefined control sequence.',
  './chapters/a.tex:3: Missing $ inserted: 50% of it',
  './main.tex:30: ==> Fatal error occurred, no output PDF file produced!',
].join('\n');

test('a LaTeX error, in a folder', {
  files: { 'paper/main.tex': article('% stub: latexmk fails'), 'paper/stub.log': errorLog }, env: { DOCUMENT: './paper/main.tex' },
}, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  const e = errors(r);
  check(e.length === 2, `${e.length} annotations`);
  check(e[0] === '::error file=paper/main.tex,line=25::Undefined control sequence.', `first is ${e[0]}`);
  check(e[1] === '::error file=paper/chapters/a.tex,line=3::Missing $ inserted: 50%25 of it', `second is ${e[1]}`);
  check(!sitefiles(r).length, 'the page was built');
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
    'stub.log': [
      '/usr/local/texlive/2026/texmf-dist/tex/latex/fontspec/fontspec.sty:100: Fatal Package fontspec Error: The fontspec package requires either XeTeX or',
      '(fontspec)                      LuaTeX.',
    ].join('\n'),
  },
}, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(errors(r).length === 1 && /main\.tex loads fontspec, which needs XeLaTeX or LuaLaTeX/.test(errors(r)[0]), 'no XeLaTeX annotation');
});

test('an error in a file of TeX Live', {
  files: {
    'main.tex': article('% stub: latexmk fails'),
    'stub.log': '/usr/local/texlive/2026/texmf-dist/tex/latex/base/article.cls:12: LaTeX Error: Option clash.',
  },
}, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(errors(r)[0] === '::error::article.cls:12: LaTeX Error: Option clash.', `annotation is ${errors(r)[0]}`);
});

test('latexmk fails before LaTeX', { files: { 'main.tex': article('% stub: latexmk fails') } }, (r, check) => {
  check(r.status === 1 && /failed before LaTeX ran/.test(errors(r)[0] ?? ''), `exit ${r.status}, no annotation`);
});

test('tex8web fails', { files: { 'main.tex': article('% stub: tex8web fails') }, env: { PDF: 'false' } }, (r, check) => {
  check(r.status === 1, `exit ${r.status}`);
  check(/could not build the page of main\.tex: LuaLaTeX and XeLaTeX documents are not supported yet/.test(errors(r)[0] ?? ''), `annotation is ${errors(r)[0]}`);
});

test('document missing', { files: { 'main.tex': article() }, env: { DOCUMENT: 'paper.tex' } }, (r, check) => {
  check(r.status === 1 && /^::error::paper\.tex not found in the repository: set document/.test(errors(r)[0] ?? ''), `exit ${r.status}, annotation ${errors(r)[0]}`);
});

// several documents, a line each: their pages in folders that follow the
// repository's layout, each with an up link to the root page, and then
// the site, in the order of the lines
const course = {
  'lectures/lecture1.tex': article('% lecture 1'), 'lectures/lecture2.tex': article('% lecture 2'),
  'week1/main.tex': article('% week 1'),
};
test('several documents', {
  files: course,
  zips: { 'old.zip': { files: { 'main.tex': article('% from the zip') } } },
  env: { DOCUMENT: 'lectures/lecture2.tex\r\n  ./lectures/lecture1.tex \n\nweek1/main.tex\n', GITHUB_REPOSITORY: 'writer/course' },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  const pages = r.calls.filter((call) => !call.includes('--site'));
  const called = pages.map((call) => call.slice(call.indexOf('tex8web') + 1).join(' '));
  check(JSON.stringify(called) === JSON.stringify(['--up ../../index.html -d /site lecture2.tex', '--up ../../index.html -d /site lecture1.tex',
    '--up ../index.html -d /site main.tex']), `tex8web called as ${called.join(' | ')}`);
  const read = (file) => (existsSync(join(r.site, file)) ? readFileSync(join(r.site, file), 'utf8') : '');
  check(read('lectures/lecture1/index.html') === 'page of lecture1.tex: % lecture 1', 'no page of lecture 1 in lectures/lecture1/');
  check(read('week1/index.html') === 'page of main.tex: % week 1', 'no page of week1/main.tex in week1/');
  check(read('week1/main.pdf') === '%PDF', 'no PDF of week 1');
  check(page(r) === 'site course: lectures/lecture2 lectures/lecture1 week1', `the root page is "${page(r)}"`);
  const site = command(r, '--site')?.join(' ') ?? '';
  check(site.includes(' -w /doc ') && site.endsWith(' stub tex8web --site -d /site /html'), `tex8web --site called as ${site}`);
});

// (each page's address: the address of Pages and the page's folder)
test('the addresses of several published documents', {
  files: course, env: { DOCUMENT: 'lectures/lecture1.tex\nweek1/main.tex', PAGE_URL: 'https://writer.github.io/course/', GITHUB_REPOSITORY: 'writer/course' },
}, (r, check) => {
  check(r.status === 0, `exit ${r.status}`);
  const called = r.calls.filter((call) => !call.includes('--site')).map((call) => call.slice(call.indexOf('tex8web') + 1).join(' '));
  check(JSON.stringify(called) === JSON.stringify(['--page-url https://writer.github.io/course/lectures/lecture1/ --up ../../index.html -d /site lecture1.tex',
    '--page-url https://writer.github.io/course/week1/ --up ../index.html -d /site main.tex']), `tex8web called as ${called.join(' | ')}`);
});

for (const [title, files, lines, message] of [
  ['two documents in one folder', { 'Week1.tex': article(), 'week1/main.tex': article() }, 'Week1.tex\nweek1/main.tex',
    /The pages of Week1\.tex and week1\/main\.tex would both be published in week1\/\. Rename/],
  ['a document in the folder of another', { 'notes.tex': article(), 'notes/hw.tex': article() }, 'notes.tex\nnotes/hw.tex',
    /The pages of notes\.tex and notes\/hw\.tex would be published in notes\/ and notes\/hw\/, one inside the other/],
  ['index.tex among several documents', { 'index.tex': article(), 'a.tex': article() }, 'a.tex\nindex.tex',
    /index\.tex at the top of the repository is the root page of the site/],
  ['a document missing among several', { 'a.tex': article() }, 'a.tex\nb.tex', /^::error::b\.tex not found in the repository/],
  ['a space in the path of one of several documents', { 'a.tex': article(), 'my notes.tex': article() }, 'a.tex\nmy notes.tex',
    /The path my notes\.tex has a character other than a letter/],
  ['a .. in the path of one of several documents', { 'a.tex': article(), 'b/c.tex': article() }, 'a.tex\nb/../b/c.tex',
    /The path b\/\.\.\/b\/c\.tex has an empty folder name, \., or \.\./],
  ['one of several documents in a folder for tex8web\'s files', { 'a.tex': article(), 'fonts/b.tex': article() }, 'a.tex\nfonts/b.tex',
    /the site's top folder fonts\/ is for tex8web's files/],
]) {
  test(title, { files, env: { DOCUMENT: lines } }, (r, check) => {
    check(r.status === 1 && message.test(errors(r)[0] ?? ''), `exit ${r.status}, annotation ${errors(r)[0]}`);
    check(!r.calls.length, `docker ran ${r.calls.length} times`);
  });
}

test('one of several documents fails', {
  files: { 'a.tex': article(), 'b.tex': article('% stub: tex8web fails'), 'c.tex': article() }, env: { DOCUMENT: 'a.tex\nb.tex\nc.tex', PDF: 'false' },
}, (r, check) => {
  check(r.status === 1 && /could not build the page of b\.tex/.test(errors(r)[0] ?? ''), `exit ${r.status}, annotation ${errors(r)[0]}`);
  check(r.calls.length === 2 && !command(r, '--site'), `docker ran ${r.calls.length} times`);
  check(!sitefiles(r).length, 'the site is not empty');
});

test('a config given with -c missing beside one of several documents', {
  files: { 'a/x.tex': article(), 'a/web.cfg': '', 'b/y.tex': article() }, env: { DOCUMENT: 'a/x.tex\nb/y.tex', OPTIONS: '-c web.cfg' },
}, (r, check) => {
  check(r.status === 1 && /The config web\.cfg given with -c in options is not in b\/, the folder of b\/y\.tex/.test(errors(r)[0] ?? ''),
    `exit ${r.status}, annotation ${errors(r)[0]}`);
});

if (image) {
  const photo = (name) => readFileSync(join(root, 'test/fixtures', name));
  const sample = { 'main.tex': photo('test-photo.tex'), 'test-photo.jpg': photo('test-photo.jpg'), 'test-photo.bib': photo('test-photo.bib') };
  // (with the address, the picture of a link's preview card, which needs
  // the image's pdftoppm)
  test('the sample in the image', { files: sample, real: image, env: { PAGE_URL: 'https://writer.github.io/paper/' } }, (r, check) => {
    check(r.status === 0, `exit ${r.status}`);
    check(page(r).includes('<mjx-container'), 'the page has no typeset math');
    check(sitefiles(r).includes('main.pdf') && !sitefiles(r).includes('main.html'), `the site holds ${sitefiles(r).join(' ')}`);
    check(sitefiles(r).includes('tex8web-preview.png') && page(r).includes("<meta content='https://writer.github.io/paper/tex8web-preview.png' property='og:image' />"),
      'the page has no picture for link previews');
  });
  test('a LaTeX error in the image', { files: { 'main.tex': article().replace('Text.', 'Text \\undefinedmacro.') }, real: image }, (r, check) => {
    check(r.status === 1, `exit ${r.status}`);
    check(errors(r)[0] === '::error file=main.tex,line=4::Undefined control sequence.', `annotation is ${errors(r)[0]}`);
    check(!sitefiles(r).length, 'the site is not empty');
  });
  test('several documents in the image', {
    files: { 'a.tex': article().replace('\\begin', '\\title{First \\& one}\n\\begin'), 'b/main.tex': article().replace('\\begin', '\\title{Second}\n\\begin') },
    env: { DOCUMENT: 'a.tex\nb/main.tex', PDF: 'false', GITHUB_REPOSITORY: 'writer/my_course' }, real: image,
  }, (r, check) => {
    check(r.status === 0, `exit ${r.status}`);
    check(/<title>my_course<\/title>/.test(page(r)), 'the root page is not titled my_course');
    // (with the tie that text.last_words puts between a list item's last two words)
    check(/<a href='a\/index\.html'>First &amp;<span class='tex8web-nbsp tex8web-last'> <\/span>one<\/a>[^]*<a href='b\/index\.html'>Second<\/a>/.test(page(r)), 'the root page does not link to the pages in order');
    check(existsSync(join(r.site, 'tex8web-shared')) && !existsSync(join(r.site, 'b/fonts')), 'the pages share no files');
    check(readFileSync(join(r.site, 'b/index.html'), 'utf8').includes("tex8web-up' href='../index.html'"), 'no up link to the root page');
  });
  test('a XeLaTeX document in the image', { files: { 'main.tex': article().replace('\\begin{document}', '\\usepackage{fontspec}\n\\begin{document}') }, real: image }, (r, check) => {
    check(r.status === 1, `exit ${r.status}`);
    check(errors(r).length === 1 && /main\.tex loads fontspec, which needs XeLaTeX or LuaLaTeX/.test(errors(r)[0]), `annotations are ${errors(r).join(' | ')}`);
  });
}

rmSync(base, { recursive: true, force: true });
for (const failure of failures) console.log(`not ok: ${failure}`);
console.log(failures.length ? `${failures.length} of ${count} failed` : `ok: ${count} cases of the Pages build`);
process.exit(failures.length ? 1 : 0);
