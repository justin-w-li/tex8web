// Builds of the test documents and examples with make4ht and latexmk, for
// the tests, npm run examples, and npm run regress. Reuse of builds is
// described in CONTRIBUTING.md, "Reused builds".
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, constants, homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inSlots, lock, noLockf, slotCount } from './slots.mjs';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// biber in TeX Live for macOS is a universal binary packed with PAR. In each
// run, PAR's loader has lipo write the binary for this machine's
// architecture in place, to thin/biber in its cache in $TMPDIR, and then
// runs that file. A biber that starts while another rewrites the file fails
// with "cannot execute thin binary ... (errno=8)" (PAR::Packer's
// myldr/boot.c). So the commands of these tools find a thin copy of biber
// first on their PATH. The copy is made once for each biber, under another
// name and then renamed, so that a run never finds it half written
function thinBiber() {
  const found = spawnSync('sh', ['-c', 'command -v biber'], { encoding: 'utf8' }).stdout.trim();
  if (!found) return;
  const fat = realpathSync(found), magic = Buffer.alloc(4), fd = openSync(fat, 'r');
  readSync(fd, magic, 0, 4, 0);
  closeSync(fd);
  if (magic.readUInt32BE() !== 0xcafebabe) return;
  const { size, mtimeMs } = statSync(fat);
  const dir = join(tmpdir(), 'tex8web-biber', createHash('sha256').update(`${fat}\n${size}\n${mtimeMs}`).digest('hex').slice(0, 16));
  if (!existsSync(join(dir, 'biber'))) {
    mkdirSync(dir, { recursive: true });
    const part = join(dir, `biber.${process.pid}`), arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    const lipo = spawnSync('/usr/bin/lipo', ['-thin', arch, '-output', part, fat], { encoding: 'utf8' });
    if (lipo.status !== 0) {
      rmSync(part, { force: true });
      throw new Error(`lipo could not extract the ${arch} binary of ${fat}: ${lipo.stderr}`);
    }
    renameSync(part, join(dir, 'biber'));
  }
  process.env.PATH = `${dir}:${process.env.PATH}`;
}

// PAR extracts biber's modules to a cache in $TMPDIR. On macOS, dirhelper
// deletes files there not read for three days, every day at 03:35. PAR's
// _CANARY_.txt, dated a day back, is deleted first, and the next biber
// extracts the modules again, except the read-only ones (_extract_inc in
// PAR::SetupTemp), which keep their old times. A day later those are
// deleted and the new canary is kept, so every biber fails with status 25
// or hangs. So the commands of these tools keep the cache in
// ~/Library/Caches, which is not cleaned. A biber run outside these tools
// still uses $TMPDIR. Only the parent folder is made: PAR makes
// par-<user> inside it, and refuses one that is not mode 0700
function parCache() {
  if (process.env.PAR_GLOBAL_TMPDIR) return;
  const dir = join(homedir(), 'Library/Caches/tex8web-par');
  mkdirSync(dir, { recursive: true });
  process.env.PAR_GLOBAL_TMPDIR = dir;
}
if (process.platform === 'darwin') {
  thinBiber();
  parCache();
}

// the problems a document is known to have (test/expected.json)
export const expected = JSON.parse(readFileSync(join(root, 'test/expected.json'), 'utf8'));

// a document's build directory, build/<base>/<name>: base test for npm
// test, visual for visual.mjs
export const testDir = (doc, base = 'test') => join(root, 'build', base, doc.name.replace(/[^A-Za-z0-9]/g, '_'));

// the date of \today and \year in the test fixtures, January 1, 2000
// (web2c's SOURCE_DATE_EPOCH, with FORCE_SOURCE_DATE), so that a build
// reused from another day matches a build made today
const fixedDate = { SOURCE_DATE_EPOCH: '946684800', FORCE_SOURCE_DATE: '1' };

// the fixtures built as a page beside its PDF on a site: the PDF, which
// latexmk builds first, given with --pdf, and the page above with --up
const linked = { 'test-photo': { pdf: 'build/pdf/test-photo.pdf', up: '../index.html' } };

// test/fixtures/*.tex, the documents the tests build, each with the fixed
// date, and with the <name>.cfg beside it as its config (doc.cfg, given
// with -c) if there is one
export function documents() {
  const fixtures = join(root, 'test/fixtures');
  return readdirSync(fixtures).filter(f => f.endsWith('.tex')).sort().map(file => {
    const name = file.replace(/\.tex$/, ''), own = join(fixtures, `${name}.cfg`);
    return { name, dir: fixtures, tex: file, ...existsSync(own) && { cfg: own }, env: fixedDate, ...linked[name] };
  });
}

// examples/*/main.tex, the published examples, which npm run examples
// builds with the tex8web.cfg beside one as its config. An example
// keeps the real date, as it is published beside its PDF, links that PDF,
// and links the index of the site as its up link
export function examples() {
  const dir = join(root, 'examples');
  return readdirSync(dir).sort().filter(name => existsSync(join(dir, name, 'main.tex'))).map(name => {
    return { name: `examples/${name}`, dir: join(dir, name), tex: 'main.tex',
      pdf: 'build/pdf/main.pdf', up: '../index.html' };
  });
}

// the documents named on the command line, or all of them. A name that
// matches none is an error: it would otherwise pass having checked nothing
export function select(names) {
  const all = documents();
  const unknown = names.filter(name => !all.some(doc => doc.name === name));
  if (unknown.length) {
    console.error(`no document named ${unknown.join(', ')}; the documents are ${all.map(doc => doc.name).join(', ')}`);
    process.exit(2);
  }
  return names.length ? all.filter(doc => names.includes(doc.name)) : all;
}

// the keys of per-document check tables that match no document, and so
// check nothing. A key may end in a parenthesis, as for run.mjs's second
// build of a document
export function strayKeys(...tables) {
  const names = new Set(documents().map(doc => doc.name));
  return tables.flatMap(table => Object.keys(table)).filter(key => !names.has(key.replace(/ \(.*\)$/, '')));
}

// the documents largest first, so that the longest build does not start
// last
export const largestFirst = docs => docs.map(doc => [doc, statSync(join(doc.dir, doc.tex)).size])
  .sort((a, b) => b[1] - a[1]).map(([doc]) => doc);

// n of the items, which are in order largest first: the largest half, and
// the rest spread evenly over the others, so that small pages are in it too
export function sample(items, n) {
  if (items.length <= n) return items;
  const top = Math.ceil(n / 2), rest = items.slice(top), m = n - top;
  return [...items.slice(0, top), ...Array.from({ length: m }, (_, i) => rest[Math.floor((i + 0.5) * rest.length / m)])];
}

// builds at once from one tool: at most one per build slot, as the slots
// limit all tools together, and at most one per core beyond four, or two
// on six cores or fewer. A build runs mostly on one core, and four cores
// are left to other work. CI's runner runs only the tests, so it builds
// on every core (with two builds at once on its four cores, its CPU was
// idle a third of the time)
export const workers = process.env.CI ? availableParallelism() : Math.min(slotCount(), Math.max(2, availableParallelism() - 4));

// the running commands, each in a separate process group, so that a hung
// command is killed with what it started (LaTeX, Node, dvisvgm). Ctrl-C does
// not reach these groups, so they are killed when this process exits, unless
// this process is killed outright
const running = new Set();
const kill = pid => { try { process.kill(-pid, 'SIGKILL'); } catch {} };
process.on('exit', () => running.forEach(kill));
// (128 plus the signal, as a shell reports it)
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(128 + constants.signals[signal]));

// what a slotted command prints when it holds its slot (see execute)
const held = 'tex8web-slot-held';

// Runs a command, and kills its process group as hung if the command prints
// nothing for idle seconds or runs for total. A loaded machine slows
// a build without silencing it for long, so the idle limit is the tight
// one. The total limit stops a command that loops while printing. With
// slot, the command holds a build slot (slots.mjs) from its start, and the
// wait for the slot is not timed. TEX8WEB_SLOTS_HELD tells the command that
// it holds the slot, so its first takeSlot() does not wait for another.
// Resolves to { code, log }, the log being stdout and stderr in order
export const run = (command, args, { slot = false, ...options } = {}) => slot && !noLockf()
  ? inSlots(slotFile => execute(command, args, { ...options, env: { ...options.env ?? process.env, TEX8WEB_SLOTS_HELD: '1' }, slotFile }))
  : execute(command, args, options);

// a watchdog that runs the command and kills its process group after the
// total limit plus two seconds, or when this process is gone, so that a
// build with no one timing it does not keep holding a slot
const watchdog = `
  use POSIX ':sys_wait_h';
  my $end = time + shift;
  my $parent = getppid;
  my $pid = fork // die "fork: $!";
  if (!$pid) { exec @ARGV or die "exec: $!" }
  while (waitpid($pid, WNOHANG) == 0) {
    kill KILL => -getpgrp(0) if time >= $end || getppid != $parent;
    select undef, undef, undef, 0.1;
  }
  exit($? & 127 ? 128 + ($? & 127) : $? >> 8);`;

// With slotFile, runs the command under the watchdog and lockf, which holds
// the lock on slotFile until the command ends. The timers start at the
// first line, held, printed once the lock is taken. Resolves to null if the
// lock is busy (lockf exits with 75, EX_TEMPFAIL)
function execute(command, args, { idle = 180, total = 900, slotFile, ...options }) {
  return new Promise(done => {
    // (stderr into stdout, so that the log keeps the order in which the
    // command wrote them, which reading two pipes would lose)
    const child = slotFile
      ? spawn('perl', ['-e', watchdog, total + 2, 'lockf', '-k', '-t', '0', slotFile, 'sh', '-c', `echo ${held}; exec "$@" 2>&1`,
        'sh', command, ...args], { ...options, detached: true })
      : spawn('sh', ['-c', 'exec "$@" 2>&1', 'sh', command, ...args], { ...options, detached: true });
    running.add(child.pid);
    let log = '', timer, limit, started = !slotFile;
    const stop = why => {
      log += `\n[FATAL] ${command} ${why}, at: ${log.trim().split('\n').pop()}\n`;
      kill(child.pid);
    };
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stop(`printed nothing for ${idle}s`), idle * 1000);
    };
    const start = () => {
      started = true;
      limit = setTimeout(() => stop(`ran over ${total}s`), total * 1000);
      watch();
    };
    if (started) start();
    // (what lockf prints before the command's first line is dropped)
    let before = '';
    child.stdout.on('data', d => {
      if (started) {
        log += d;
        return watch();
      }
      before += d;
      const at = before.indexOf(`${held}\n`);
      if (at < 0) return;
      log += before.slice(at + held.length + 1);
      start();
    });
    child.stderr.on('data', d => {
      log += d;
      if (started) watch();
    });
    child.on('close', code => {
      clearTimeout(timer);
      clearTimeout(limit);
      running.delete(child.pid);
      done(!started && code === 75 ? null : { code, log: log.replace(/\x1b\[[0-9;]*m/g, '') });
    });
  });
}

// a hash of the names, sizes, and contents of the files under paths
// (relative to base), without dotfiles, and without build directories,
// which hold outputs, unless outputs is set
export function hashFiles(base, paths, { outputs = false } = {}) {
  const hash = createHash('sha256');
  const add = file => hash.update(`${relative(base, file)}\0${statSync(file).size}\0`).update(readFileSync(file));
  const walk = path => {
    if (!statSync(path).isDirectory()) return add(path);
    for (const name of readdirSync(path).sort()) if ((outputs || name !== 'build') && !name.startsWith('.')) walk(join(path, name));
  };
  for (const path of paths) if (existsSync(join(base, path))) walk(join(base, path));
  return hash.digest('hex');
}

// removes what dir holds, or dir itself if it is not a directory. (A
// directory is kept: Docker Desktop on macOS can refuse for a moment to
// remove a directory that a container mounted, and fail for a minute or so
// to mount one whose parent was removed and made again)
export function empty(dir) {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return rmSync(dir, { force: true });
  for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true, force: true });
}

// the first entry under dir, its build directories included unless outputs
// is false, that is not a file or a directory that can be read, such as a
// link, a FIFO, or a path too long, or null
export function special(dir, { outputs = true } = {}) {
  // (a directory that cannot be read, or holds an entry that cannot be, is
  // returned itself)
  try {
    for (const name of readdirSync(dir)) {
      if (!outputs && name === 'build') continue;
      const path = join(dir, name), stat = lstatSync(path);
      const found = stat.isDirectory() ? special(path, { outputs }) : !stat.isFile() && path;
      if (found) return found;
    }
    return null;
  } catch {
    return dir;
  }
}

// the tex8web files a build reads
const sources = ['bin', 'css', 'fonts', 'js', 'lua', 'tex', 'tex8web.mk4', 'package.json', 'package-lock.json'];
export const sourceHash = base => hashFiles(base, sources);
// the tex8web files the LaTeX runs read, with the Lua run between them,
// which makes the bibliography and index for LaTeX and the names that
// tex4ht skips (tex8web.mk4)
export const latexSources = ['bin', 'tex', 'tex8web.mk4', 'lua/tex8web/bibliography.lua',
  'lua/tex8web/files.lua', 'lua/tex8web/index.lua', 'lua/tex8web/ownfiles.lua'];
export const latexSourceHash = base => hashFiles(base, latexSources);

// the inputs of a build other than the document: tex8web's sources, the
// versions of MathJax and subset-font if installed for prerendering
// (lua/tex8web/prerender.lua), and TeX Live. make4ht and tex4ht change
// within a TeX Live year, so the TeX and make4ht versions, the date of
// tex4ht.sty, and the date of texlive.tlpdb, which tlmgr changes on every
// update, are included: tlmgr keeps each installed file's original date.
// The stamp of the LaTeX runs (latex) is narrower: only latexSources and
// the TeX tools
let toolchain;
function tools() {
  if (toolchain) return toolchain;
  const version = name => {
    try { return JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')).version; } catch { return null; }
  };
  const first = (command, ...args) => spawnSync(command, args, { encoding: 'utf8' }).stdout?.split('\n')[0] ?? null;
  const sty = first('kpsewhich', 'tex4ht.sty');
  const installed = sty && statSync(sty, { throwIfNoEntry: false })?.mtimeMs;
  const texmfroot = first('kpsewhich', '-var-value', 'TEXMFROOT');
  const tlpdb = texmfroot ? statSync(join(texmfroot, 'tlpkg/texlive.tlpdb'), { throwIfNoEntry: false }) : null;
  const tex = [first('tex', '--version'), first('make4ht', '--version'), installed ?? null, tlpdb?.mtimeMs ?? null];
  return toolchain = { page: JSON.stringify([sourceHash(root), version('mathjax'), version('subset-font'), ...tex]),
    latex: JSON.stringify([latexSourceHash(root), ...tex]) };
}

// the files directly in the folder of the config given with -c, which
// bin/tex8web puts on TEXINPUTS so that the config can input a file beside
// it, when they are not hashed already: those in the document's directory,
// or in doc.sourceRoot, are hashed with the document. Only the types a
// config inputs or loads (configTypes), so that a synced folder's other
// files, which may be online only, are not read, and a contained build
// does not see them. This
// leaves out the stamps, logs, and locks that build() writes beside its
// output, which may be the config's folder. Without dotfiles and folders: a
// file that the config reads from a folder in its own, as \input{sub/file}
// can, is not followed, and a contained build does not mount it. With
// links, which the host follows, for the stamp. For a contained build's
// mounts (mount: true), without links, without the files of tex8web's
// folder, which is mounted whole, and without a name that holds a comma, a
// quote, or a line break, which Docker's --mount cannot take
const configTypes = /\.(tex|sty|cls|cfg|def|fd|clo|ldf|4ht)$/i;
function besideConfig(doc, { mount = false } = {}) {
  if (!doc.cfg) return [];
  const folder = dirname(resolve(doc.cfg)), above = relative(doc.sourceRoot ?? doc.dir, folder);
  if (!/^\.\.(\/|$)/.test(above) || mount && folder === root) return [];
  const status = mount ? lstatSync : statSync;
  return readdirSync(folder).filter(name => !name.startsWith('.') && configTypes.test(name) && !(mount && /[,"\n\r]/.test(name))
    && status(join(folder, name), { throwIfNoEntry: false })?.isFile()).sort();
}

// the stamps of a build. page: the tools above, the files in the document's
// directory, or in doc.sourceRoot if set, the config given with -c (which
// may be elsewhere) and the files beside it, the arguments, the environment variables the build reads,
// and the size and time of the linked PDF, as a page built before the PDF
// existed lacks the link, and the day, for \today, unless the date is
// fixed. The files are hashed, so uncommitted edits and files unknown to
// git count. latex: the LaTeX tools, the same document inputs, and the day
function stamps(doc, args, env, pdf) {
  const all = { ...process.env, ...env };
  // (TEX8WEB_SLOTS* and TEX8WEB_SPEECH_CACHE change no page)
  const vars = Object.entries(all)
    .filter(([name]) => /^(TEX8WEB_(?!SLOTS|SPEECH_CACHE)|TEXINPUTS$|TEXMF|SOURCE_DATE_EPOCH$|FORCE_SOURCE_DATE$)/.test(name)).sort();
  const day = all.FORCE_SOURCE_DATE === '1' && all.SOURCE_DATE_EPOCH ? null : new Date().toDateString();
  const files = [hashFiles(doc.sourceRoot ?? doc.dir, ['']), ...doc.cfg ? [readFileSync(doc.cfg, 'utf8'), hashFiles(dirname(resolve(doc.cfg)), besideConfig(doc))] : []];
  // (a build through a runner, whose tools are the image's, is never reused
  // as a host build, nor the reverse)
  const runner = doc.runner ? [[doc.runner, ...[doc.runner[0], join(root, 'Dockerfile')].map(file => readFileSync(file, 'utf8'))]] : [];
  // (LaTeX's output depends neither on where the page and tex4ht's files
  // go, nor on whether the math is prerendered, which only the passes
  // after LaTeX read. So a build for MathJax in the browser can start from
  // a prerendered build's LaTeX run)
  const latexArgs = args.filter((arg, i) => !['-B', '-d'].includes(arg) && !['-B', '-d'].includes(args[i - 1]));
  const latexVars = vars.filter(([name]) => !['TEX8WEB_NO_PRERENDER', 'TEX8WEB_MATHML'].includes(name));
  const hash = (head, args, vars) => createHash('sha256').update(JSON.stringify([head, day, ...files, args, vars, pdf, ...runner])).digest('hex');
  return { page: hash(tools().page, args, vars), latex: hash(tools().latex, latexArgs, latexVars) };
}

// Runs bin/tex8web on a document, with the page in out and tex4ht's files
// in aux (both absolute), each passed relative to the document.
// A successful build is saved with its stamp (out.stamp) and log (out.log).
// A later build with the same stamp is not run, and resolves to
// { code: 0, log, reused: true }. One build at a time for each out, so that
// tools running at once share it. LaTeX's output is saved in aux.latex,
// with its stamp and its part of the log. A build with the same LaTeX stamp
// starts from it instead of running LaTeX (tex8web.mk4), and resolves with
// latexReused: true.
// Variables in env replace those in doc.env. A draft document (doc.draft)
// is built in make4ht's draft mode, which needs tex4ht's files from the
// previous build in aux. For a document with noLatexmk, the PDF is built
// elsewhere, and a missing PDF is not built here. With doc.runner, the argv
// of a runner such as test/lib/contain.mjs, make4ht and latexmk run
// through that runner. doc.sourceRoot, a directory that holds the
// document's, is then mounted read-only too, for a document that reads
// files above its directory, and the files directly in the config's
// folder, but not its links, as the config can input a file beside it. A
// document with shellEscape is built with full shell escape. With from,
// { out, aux } of another build of the document, the build starts from
// that build's LaTeX run when its stamp matches, and holds that build's
// lock meanwhile, as another tool may be building it again
export async function build(doc, out, aux, env = {}, from) {
  mkdirSync(dirname(out), { recursive: true });
  const release = await lock(`${out}.lock`);
  let releaseFrom = () => {};
  try {
    if (from) releaseFrom = await lock(`${from.out}.lock`);
    if (doc.runner) {
      // (what a runner killed with an earlier build, or by run(), left
      // uncleaned, in the directories the host reads next. Then a source
      // through a runner is not trusted, and the host reads it before the
      // runner does: hashFiles would follow a link)
      const left = await clean(doc, [join(doc.dir, 'build'), out, aux, `${aux}.latex`]
        .filter(dir => lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()));
      if (left) return { ...left, log: `${left.log}the cleaning before the build failed, or removed what is listed above\n` };
      // (the root without its build directories, which other builds may be
      // writing, and which the stamps leave out. regress.mjs checks the
      // whole root before any build)
      const odd = special(doc.dir) || doc.sourceRoot && special(doc.sourceRoot, { outputs: false });
      if (odd) return { code: 2, log: `refusing to build ${doc.name}: ${odd} is not a file or a directory that can be read\n` };
    }
    return await buildHere(doc, out, aux, env, from);
  } finally {
    releaseFrom();
    release();
  }
}

async function buildHere(doc, out, aux, env, from) {
  env = { ...doc.env, ...env };
  // the PDF the page links, which may not be built yet: passed with --pdf,
  // unless the config given with -c, or the tex8web.cfg beside the
  // document, links it with \WebPDF, so that \WebPDF stays tested. Without
  // --pdf, tex8web gets --no-pdf, as a PDF is built here (latexmk below) or
  // not at all
  const beside = join(doc.dir, 'tex8web.cfg');
  const own = [doc.cfg, beside].filter(file => file && existsSync(file)).map(file => readFileSync(file, 'utf8'))
    .join('\n').match(/^\\WebPDF\{([^}]+)\}/m)?.[1];
  const pdf = own ?? doc.pdf;
  // (-a info makes make4ht print each step. By default make4ht is silent
  // between its first and last lines, so run()'s idle limit would time the
  // whole build, and a stalled build would not show where)
  const args = [...doc.cfg ? ['-c', relative(doc.dir, doc.cfg)] : [], '-B', relative(doc.dir, aux), '-d', relative(doc.dir, out),
    ...!own && doc.pdf ? ['--pdf', join(doc.dir, doc.pdf)] : ['--no-pdf'], ...doc.up ? ['--up', doc.up] : [], ...doc.draft ? ['-m', 'draft'] : [],
    ...doc.noContents ? ['--no-contents'] : [],
    ...doc.shellEscape ? ['--shell-escape'] : [], '-a', 'info', doc.tex];
  const stampNow = () => {
    const made = pdf && statSync(join(doc.dir, pdf), { throwIfNoEntry: false });
    return stamps(doc, args, env, made ? [made.size, made.mtimeMs] : null);
  };
  let wanted = stampNow();
  const kept = { stamp: `${out}.stamp`, log: `${out}.log` };
  if (existsSync(kept.stamp) && readFileSync(kept.stamp, 'utf8') === wanted.page && existsSync(out) && existsSync(aux)) {
    console.log(`reusing ${doc.name}'s ${basename(out)} build: nothing it is made from has changed`);
    return { code: 0, log: readFileSync(kept.log, 'utf8'), reused: true };
  }
  rmSync(kept.stamp, { force: true });
  if (pdf && !doc.noLatexmk && !existsSync(join(doc.dir, pdf))) {
    const { code, log } = await latexmk(doc, dirname(pdf));
    if (code !== 0) return { code, log: `latexmk exited with ${code}\n${log}` };
    // (the stamp again, with the new PDF, as the next build will see it)
    wanted = stampNow();
  }
  // (the LaTeX run of from's build if it matches, which this build reads
  // and never writes, else this build's. Never in draft mode, which runs
  // LaTeX once on the previous build's files)
  const stageOf = dir => ({ dir: `${dir}.latex`, stamp: `${dir}.latex.stamp`, log: `${dir}.latex.log` });
  const matches = stage => existsSync(stage.stamp) && readFileSync(stage.stamp, 'utf8') === wanted.latex
    && existsSync(stage.dir) && existsSync(stage.log);
  const stage = from && !doc.draft && matches(stageOf(from.aux)) ? stageOf(from.aux) : stageOf(aux);
  const reuse = !doc.draft && matches(stage);
  empty(out);
  if (!doc.draft) empty(aux);
  if (reuse) {
    console.log(`reusing ${doc.name}'s LaTeX run in ${basename(out)}: nothing LaTeX reads has changed`);
  } else if (!doc.draft) {
    rmSync(stage.stamp, { force: true });
    empty(stage.dir);
    // (tex8web.mk4 copies LaTeX's run only into an empty directory, so that
    // a runner can mount exactly that directory)
    mkdirSync(stage.dir, { recursive: true });
  }
  // (make4ht's own mkdir fails when two builds make the same parent at once)
  mkdirSync(aux, { recursive: true });
  // (the speech cache is kept beside the document, so that every checkout
  // shares it for a document outside tex8web. The cache is keyed by formula,
  // and most formulas stay the same in another version of tex8web)
  mkdirSync(join(doc.dir, 'build'), { recursive: true });
  const speech = join(doc.dir, 'build', doc.tex.replace(/\.tex$/, '.speech.json'));
  // (a runner's writable directories must exist. The stamps and logs stay
  // outside them)
  mkdirSync(out, { recursive: true });
  const linked = pdf && join(doc.dir, pdf);
  const result = await runOn(doc, [...doc.cfg ? [doc.cfg] : [], ...besideConfig(doc, { mount: true }).map(name => join(dirname(resolve(doc.cfg)), name)), ...linked && existsSync(linked) ? [linked] : [], ...reuse ? [stage.dir] : []],
    [out, aux, ...doc.draft || reuse ? [] : [stage.dir], join(doc.dir, 'build')], join(root, 'bin/tex8web'), args, { cwd: doc.dir, slot: true, env: { ...process.env, ...env,
    TEX8WEB_SPEECH_CACHE: speech, TEX8WEB_LATEX_REUSE: reuse ? stage.dir : undefined,
    TEX8WEB_LATEX_SAVE: doc.draft || reuse ? undefined : stage.dir } });
  // (the marks around LaTeX's part of the log, which a reused run takes from
  // the saved run. A run that stopped in LaTeX has only the first mark. A
  // run that ran LaTeX because the saved run had no DVI has neither)
  const parts = result.log.split(/^tex8web-latex-(?:begin|end)\n/m);
  const latexLog = parts.length === 3 ? parts[1] : undefined;
  if (reuse && latexLog !== undefined) parts[1] = readFileSync(stage.log, 'utf8');
  result.log = parts.join('');
  if (result.code === 0) {
    writeFileSync(kept.log, result.log);
    writeFileSync(kept.stamp, wanted.page);
    if (!reuse && latexLog !== undefined) {
      writeFileSync(stage.log, latexLog);
      writeFileSync(stage.stamp, wanted.latex);
    }
  }
  return reuse && latexLog !== undefined ? { ...result, latexReused: true } : result;
}

// runs command on a document with run() and options: through doc.runner if
// set, with -r for doc.sourceRoot if set, and for each path in read outside
// it or the document's directory, and -w for each directory in write. The
// total limit is then longer than the runner's default of 900 s, so that
// the runner, started later, stops the command first, with its own line.
// However the runner ended, even killed by run(), its --clean then cleans
// the directories in write, and the run fails if that removed anything or
// failed
export async function runOn(doc, read, write, command, args, options) {
  if (!doc.runner) return run(command, args, options);
  const top = doc.sourceRoot ?? doc.dir;
  const mounts = [...doc.sourceRoot ? [doc.sourceRoot] : [], ...read.filter(file => /^\.\.(\/|$)/.test(relative(top, file)))];
  const result = await run(doc.runner[0], [...doc.runner.slice(1), ...mounts.flatMap(file => ['-r', file]),
    ...write.flatMap(dir => ['-w', dir]), '--', command, ...args], { ...options, total: 930 });
  const left = await clean(doc, write);
  return left ? { ...result, code: result.code || 1, log: result.log + left.log } : result;
}

// runs the runner's --clean on the directories in write; resolves to null,
// or to its result if it removed anything or failed. (--clean prints
// nothing until it ends, within the runner's time limit plus 30 s, by
// default 930 s)
async function clean(doc, write) {
  const result = write.length && await run(doc.runner[0], [...doc.runner.slice(1), '--clean', ...write.flatMap(dir => ['-w', dir])],
    { idle: 960, total: 960 });
  return result && result.code !== 0 ? result : null;
}

// builds a document's PDF with latexmk in outdir (relative to the
// document); resolves to { code, log }. Once for each PDF, as both test
// builds of a document may need it at once. Through a runner, a
// .latexmkrc is not read, as it is Perl
const pdfs = new Map();
export function latexmk(doc, outdir) {
  const key = join(doc.dir, outdir, doc.tex);
  if (!pdfs.has(key)) {
    mkdirSync(join(doc.dir, outdir), { recursive: true });
    // (the document's build directory when outdir is in it, so that the
    // cleaning before a build, which has build's label, finds a container
    // left by a killed latexmk)
    pdfs.set(key, runOn(doc, [], [join(doc.dir, /^build(\/|$)/.test(outdir) ? 'build' : outdir)], 'latexmk',
      [...doc.runner ? ['-norc'] : [], '-pdf', '-interaction=nonstopmode', `-outdir=${outdir}`, doc.tex], { cwd: doc.dir, slot: true }));
  }
  return pdfs.get(key);
}

// runs f on each item, at most n at a time
export async function pool(items, n, f) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await f(items[i]);
    }
  }));
  return results;
}
