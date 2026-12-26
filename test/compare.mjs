// What a branch changes in the pages of the test documents. Every document
// in test/fixtures/ is built on this checkout and at the commit where the
// branch left main (git merge-base main HEAD), and each pair is compared
// as regress.mjs compares a page with its baseline: the HTML with
// test/diff.mjs, then, if the HTML changed, the screens with
// test/shots.mjs, while other documents build.
//   node test/compare.mjs [--base <commit>] [--shard k/n] [--bases <dir>]
//     [--out <dir>] [document names...]
//   node test/compare.mjs --base-only [--base <commit>] [--shard k/n]
//     [--bases <dir>] [document names...]
//   node test/compare.mjs --sum <directory> [--out <dir>]
// Names restrict the run to those documents. --base compares with that
// commit in place of the merge base: CI's checks of a branch take the
// merge base from the checkout that pushed it, and main is compared with
// an older main. With --shard, only every n-th document, the largest
// first, from the k-th, for CI's parallel jobs; compare.json then has
// shard: "k/n". --sum merges the compare.json and differing screens of
// every shard, each in a directory of its own in <directory>, into <out>,
// prints the lists as Markdown, and exits 1 if a shard is missing.
// --base-only builds the documents at the base and compares nothing, so
// that CI keeps the base pages of each commit of main for the branches
// that leave main there.
// A document on one side only is new or removed, and is not built. The
// merge base, or the --base commit, is extracted with git
// archive into <bases>/<commit>/tex8web, with this checkout's node_modules,
// and built with its own test/lib/build.mjs, so with its own documents,
// configs, and tex8web. A run holds <bases>/<commit>.lock, and
// first removes each other base that no worktree's branch left main at,
// unless another run holds its lock. Each page that looks different or
// failed is compared once more after the other documents, one page at a
// time (on CI, as many as builds), and its outcome is the second one. When
// more than AGAIN_ALL pages look different, only a SAMPLE of them is
// compared again, and the others keep their first outcome. The base page
// of a page compared again is first compared
// with itself, so that the base's cached strip hashes are from a shot taken
// then. A page that still looks different is unstable if its base page differs from itself in every screen that
// differs from this checkout's. Exits 1 if a build or comparison failed, 3
// if a page changed, looks different, is unstable, new, or removed, 2 on a
// usage error, without a merge base, or if the merge base has another
// package-lock.json, as it is built with this checkout's node_modules, else
// 0.
//   --bases <dir>   default build/base, holding <commit>/tex8web and
//                   shots-cache, which shots.mjs keeps as --cache
//   --out <dir>     default build/compare, holding compare/<name>
//                   (differing screens; for a page compared twice, those
//                   of the first comparison in first/, and those of its
//                   base shot twice in base/), logs/, and compare.json, which
//                   lists the names by outcome: { base, unchanged, changed,
//                   looksDifferent, unstable, new, removed, failed,
//                   again }, where again holds each page compared twice,
//                   with its first and second outcomes
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import * as branch from './lib/build.mjs';
import { lock, noLockf } from './lib/slots.mjs';

const { largestFirst, pool, root, run, sample, workers } = branch;
// npm runs a script in tex8web's directory and sets INIT_CWD to where npm
// was run
const at = path => resolve(process.env.npm_lifecycle_event ? process.env.INIT_CWD ?? process.cwd() : process.cwd(), path);
const usage = 'usage: node test/compare.mjs [--base <commit>] [--shard k/n] [--bases <dir>] [--out <dir>] [--base-only] [document names...], or --sum <directory> [--out <dir>]';
const refuse = message => {
  console.error(message);
  process.exit(2);
};

let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: {
    base: { type: 'string' }, shard: { type: 'string' }, sum: { type: 'string' }, bases: { type: 'string' }, out: { type: 'string' }, 'base-only': { type: 'boolean' } } });
} catch (error) {
  refuse(`${error.message}\n${usage}`);
}
const { values: options, positionals } = parsed;
const [, shard, shards] = options.shard?.match(/^(\d+)\/(\d+)$/)?.map(Number) ?? [];
if (options.shard !== undefined && !(shard >= 1 && shard <= shards) || options.sum !== undefined && (options.sum === '' || positionals.length || options['base-only'])) {
  refuse(usage);
}
const bases = at(options.bases ?? join(root, 'build/base'));
const out = at(options.out ?? join(root, 'build/compare'));
const logs = join(out, 'logs');
const here = dirname(fileURLToPath(import.meta.url));
const kinds = { unchanged: 'unchanged', changed: 'changed', looksDifferent: 'looks', unstable: 'unstable', new: 'new', removed: 'removed', failed: 'failed' };

if (options.sum !== undefined) {
  const dir = at(options.sum);
  const found = readdirSync(dir).filter(name => existsSync(join(dir, name, 'compare.json')))
    .map(name => ({ dir: join(dir, name), ...JSON.parse(readFileSync(join(dir, name, 'compare.json'), 'utf8')) }));
  const of = Number(found[0]?.shard?.split('/')[1]);
  const missing = of ? Array.from({ length: of }, (_, i) => `${i + 1}/${of}`).filter(k => !found.some(part => part.shard === k)) : ['every shard'];
  const merged = { base: found[0]?.base, ...Object.fromEntries(Object.keys(kinds).map(key => [key, found.flatMap(part => part[key]).sort()])),
    again: Object.fromEntries(found.flatMap(part => Object.entries(part.again)).sort(([a], [b]) => a < b ? -1 : 1)) };
  const otherBase = found.filter(part => part.base !== merged.base).map(part => part.shard);
  mkdirSync(join(out, 'compare'), { recursive: true });
  for (const part of found) if (existsSync(join(part.dir, 'compare'))) cpSync(join(part.dir, 'compare'), join(out, 'compare'), { recursive: true });
  writeFileSync(join(out, 'compare.json'), `${JSON.stringify(merged, null, 2)}\n`);
  const count = Object.keys(kinds).reduce((n, key) => n + merged[key].length, 0);
  console.log(`### test:compare with ${merged.base}\n\n${count} document(s) in ${found.length} shard(s): `
    + `${merged.unchanged.length} unchanged, ${merged.changed.length} changed with identical screens\n`);
  for (const [key, title] of [['looksDifferent', 'Look different'], ['unstable', 'Unstable'], ['new', 'New'], ['removed', 'Removed'], ['failed', 'Failed']]) {
    if (merged[key].length) console.log(`**${title}** (${merged[key].length}): ${merged[key].join(', ')}\n`);
  }
  for (const k of missing) console.log(`**Missing**: no compare.json from ${of ? `shard ${k}` : k}\n`);
  for (const k of otherBase) console.log(`**Another base**: shard ${k} compared with another commit\n`);
  process.exit(missing.length || otherBase.length ? 1 : 0);
}

const git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
let full;
if (options.base !== undefined) {
  full = git('rev-parse', '--verify', '--quiet', `${options.base}^{commit}`).stdout.trim();
  if (!full) refuse(`no commit ${options.base} to compare with`);
} else {
  if (git('rev-parse', '--verify', '--quiet', 'refs/heads/main').status !== 0) refuse('no branch main to compare with');
  full = git('merge-base', 'main', 'HEAD').stdout.trim();
  if (!full) refuse('no merge base of main and HEAD to compare with');
}
const commit = full.slice(0, 12);
const lockfile = spawnSync('git', ['-C', root, 'show', `${full}:package-lock.json`]).stdout;
if (!lockfile.equals(readFileSync(join(root, 'package-lock.json')))) {
  refuse(`tex8web ${commit}, where this branch left main, has another package-lock.json, so it cannot be built with this checkout's node_modules`);
}

// the bases that no worktree's branch, nor this run, left main at, each
// unless another run holds its lock. Only directories named as commits, as
// shots-cache is there too
const keep = new Set([commit, ...(git('worktree', 'list', '--porcelain').stdout.match(/^HEAD \w+$/gm) ?? [])
  .map(line => git('merge-base', 'main', line.slice(5)).stdout.slice(0, 12))]);
for (const name of existsSync(bases) ? readdirSync(bases) : []) {
  const dir = join(bases, name);
  if (!/^[0-9a-f]{12}$/.test(name) || keep.has(name) || !statSync(dir).isDirectory()) continue;
  if (noLockf()) rmSync(dir, { recursive: true, force: true });
  else spawnSync('lockf', ['-k', '-t', '0', `${dir}.lock`, 'rm', '-rf', dir]);
}

// (held for the whole run, so that no other run extracts or prunes the base
// while it is built and compared with. 75 is lockf's exit when busy)
const dir = join(bases, commit), tree = join(dir, 'tex8web');
mkdirSync(dir, { recursive: true });
if (!noLockf() && spawnSync('lockf', ['-k', '-t', '0', `${dir}.lock`, 'true']).status === 75) {
  console.error(`waiting for another run with the base ${commit}`);
}
await lock(`${dir}.lock`);
if (!existsSync(tree)) {
  console.error(`extracting tex8web ${commit} into ${tree}`);
  const staged = `${tree}.new`;
  rmSync(staged, { recursive: true, force: true });
  mkdirSync(staged);
  const archive = spawnSync('git', ['-C', root, 'archive', full], { maxBuffer: 2 ** 30, stdio: ['ignore', 'pipe', 'inherit'] });
  if (archive.status !== 0 || spawnSync('tar', ['-x', '-C', staged], { input: archive.stdout, stdio: ['pipe', 'inherit', 'inherit'] }).status !== 0) {
    console.error(`could not extract tex8web ${commit} into ${staged}`);
    process.exit(1);
  }
  symlinkSync(realpathSync(join(root, 'node_modules')), join(staged, 'node_modules'));
  renameSync(staged, tree);
}
const base = await import(pathToFileURL(join(tree, 'test/lib/build.mjs')).href);

const sides = { base: new Map(base.documents().map(doc => [doc.name, doc])), branch: new Map(branch.documents().map(doc => [doc.name, doc])) };
const asked = positionals.length ? [...new Set(positionals)] : [...new Set([...sides.branch.keys(), ...sides.base.keys()])].sort();
const unknown = asked.filter(name => !sides.base.has(name) && !sides.branch.has(name));
if (unknown.length) refuse(`no document named ${unknown.join(', ')} on this checkout or at ${commit}`);
const either = name => sides.branch.get(name) ?? sides.base.get(name);
// (every n-th of the largest first, so that the shards take about as long)
const names = shards ? largestFirst(asked.map(either)).filter((d, i) => i % shards === shard - 1).map(d => d.name).sort() : asked;

mkdirSync(logs, { recursive: true });
const safe = name => name.replace(/[^A-Za-z0-9]/g, '_');
const where = { base: `at ${commit}`, branch: 'on this checkout' };

// Builds a document with the arguments of run.mjs's main build, so that a
// build by npm test is reused. Resolves to its page and why it failed
async function side(lib, key, name) {
  const doc = sides[key].get(name), html = join(lib.testDir(doc), 'html');
  const result = await lib.build(doc, html, join(lib.testDir(doc), 'aux'), { TEX8WEB_MATHML: '1' });
  const log = join(logs, `${safe(name)}.${key}.log`);
  writeFileSync(log, result.log);
  return { html, failed: result.code !== 0 && `failed to build ${where[key]}, exit ${result.code} (log: ${log})` };
}

if (options['base-only']) {
  const atBase = names.filter(name => sides.base.has(name));
  console.error(`building ${atBase.length} document(s) at ${commit}`);
  const built = await pool(largestFirst(atBase.map(name => sides.base.get(name))).map(doc => doc.name), workers, name => side(base, 'base', name));
  console.log(`${built.filter(result => !result.failed).length} of ${atBase.length} document(s) built at ${commit} in ${join(tree, 'build/test')}`);
  process.exit(0);
}
console.error(`building ${names.length} document(s) on this checkout and at ${commit}`);
const started = Date.now();

async function compare(name) {
  if (!sides.base.has(name)) return { name, kind: 'new', outcome: `new: no page at ${commit}` };
  if (!sides.branch.has(name)) return { name, kind: 'removed', outcome: 'removed: no page on this checkout' };
  rmSync(join(out, 'compare', safe(name)), { recursive: true, force: true });
  const [old, now] = await Promise.all([side(base, 'base', name), side(branch, 'branch', name)]);
  // (some fixtures are refused by design, as run.mjs checks)
  if (old.failed && now.failed) return { name, kind: 'unchanged', outcome: 'fails to build on both sides' };
  if (old.failed || now.failed) return { name, kind: 'failed', outcome: [old.failed, now.failed].filter(Boolean).join('; ') };
  const diff = await run(process.execPath, [join(here, 'diff.mjs'), old.html, now.html]);
  const log = join(logs, `${safe(name)}.diff`);
  writeFileSync(log, diff.log);
  if (diff.code === 0) return { name, kind: 'unchanged', outcome: 'unchanged' };
  if (diff.code !== 1) return { name, kind: 'failed', outcome: `could not compare the HTML: ${diff.log.trim().split('\n').pop()} (log: ${log})` };
  const files = [...diff.log.matchAll(/^(changed|added|removed) (.+)$(?:\n  (\d+ of \d+ formulas changed.*))?/gm)]
    .map(([, verb, file, math]) => verb !== 'changed' ? `${file} (${verb})` : math ? `${file} (${math})` : file);
  return { name, kind: 'changed', old: old.html, now: now.html, files,
    outcome: `changed: ${files.slice(0, 6).join(', ')}${files.length > 6 ? ` and ${files.length - 6} more` : ''}` };
}

// Compares the screens of a changed page as soon as the pair is built, as
// regress.mjs does. shots.mjs launches a separate Chrome, which holds a
// build slot like a build
async function screens(result) {
  console.error(`${result.name}: comparing the screens`);
  const shots = await run(process.execPath, [join(here, 'shots.mjs'), '--cache', join(bases, 'shots-cache'),
    join(out, 'compare', safe(result.name)), result.old, result.now], { slot: true, total: 3600 });
  const log = join(logs, `${safe(result.name)}.shots.log`);
  writeFileSync(log, shots.log);
  result.shotsLog = shots.log;
  if (shots.code === 1) {
    result.kind = 'looks';
    result.outcome = `looks different: ${shots.log.trim().split('\n').filter(line => /: (screens .* differ|differs from screen|only in )/.test(line))
      .map(line => line.replace(/: screens (.*?) of \d+ differ.*$/, ' (screens $1)').replace(/: differs from screen (\d+) of .*$/, ' (from screen $1)')).join('; ')}`
      + result.files.filter(file => / formulas changed/.test(file)).map(file => `; ${file}`).join('');
  } else if (shots.code !== 0) {
    result.kind = 'failed';
    result.outcome += `; could not compare the screens: ${shots.log.trim().split('\n').pop()} (log: ${log})`;
  }
}

// the screens a shots.mjs comparison lists as differing, as "<label> <n>",
// and a page in one build only as "<page> only"
const differing = log => new Set([...log.matchAll(/^(.+): (?:screens ([\d, ]+) of \d+ differ|only in )/gm)]
  .flatMap(([, label, screens]) => screens ? screens.split(', ').map(n => `${label} ${n}`) : [`${label} only`]));

// The screens in which the base page differs from itself. With the cache,
// a strip whose cached hash differs from the new shot is shot again and
// compared screen by screen. If such a strip is the same in both new shots,
// the cache entry is replaced with another new shot of the base page
async function itself(result) {
  const shots = await run(process.execPath, [join(here, 'shots.mjs'), '--cache', join(bases, 'shots-cache'),
    join(out, 'compare', safe(result.name), 'base'), result.old, result.old], { slot: true, total: 3600 });
  writeFileSync(join(logs, `${safe(result.name)}.base.shots.log`), shots.log);
  return shots.code === 1 ? differing(shots.log) : new Set();
}

const order = largestFirst(names.map(either)).map(d => d.name);
const results = await pool(order, workers, async name => {
  const result = await compare(name);
  // not awaited, so the next pair builds meanwhile
  if (result.kind === 'changed') result.shots = screens(result);
  return result;
});
await Promise.all(results.map(result => result.shots));

// A second comparison of each page that looked different or failed, once
// the other documents are done, one page at a time, so that the machine is
// as quiet as it gets. Under load, a screen can differ from one shot to the
// next, and Chrome or a build can fail to start. On CI, where the shard has
// its runner to itself, as many pages at once as builds: one at a time,
// the 666 pages of a branch that changed every page took 16 to 21 more
// minutes per shard, and none was unstable. A build that passed is
// reused. A page looks different only where its shot differs from the
// base's cached strip hash and from a new shot of the base. The base is
// compared with itself first, so that its cached hashes are not from a
// shot taken under the load of the first comparisons. When many pages look
// different, as when a branch changes every page, a sample tells as much:
// in two such runs on CI, of 666 and 822 pages, none was unstable. Every
// page that failed is compared again
const AGAIN_ALL = 50, SAMPLE = 20;
const looked = results.filter(result => result.kind === 'looks');
const twice = new Set(looked.length > AGAIN_ALL ? sample(looked, SAMPLE) : looked);
const again = {};
await pool(results.filter(result => twice.has(result) || result.kind === 'failed'), process.env.CI ? workers : 1, async first => {
  console.error(`${first.name}: comparing again`);
  const screensDir = join(out, 'compare', safe(first.name)), kept = `${screensDir}.first`;
  rmSync(kept, { recursive: true, force: true });
  if (existsSync(screensDir)) renameSync(screensDir, kept);
  const result = await compare(first.name);
  mkdirSync(screensDir, { recursive: true });
  if (existsSync(kept)) renameSync(kept, join(screensDir, 'first'));
  if (result.kind === 'changed') {
    const base = await itself(result);
    await screens(result);
    if (result.kind === 'looks' && [...differing(result.shotsLog)].every(screen => base.has(screen))) {
      result.kind = 'unstable';
      result.outcome = result.outcome.replace(/^looks different/, `unstable (as is the page at ${commit})`);
    }
  }
  results[results.indexOf(first)] = result;
  again[result.name] = { first: first.outcome, second: result.outcome };
});

const byName = new Map(results.map(result => [result.name, result]));
for (const name of names) {
  console.log(`${name}: ${byName.get(name).outcome}${again[name] ? ` (first: ${again[name].first})` : ''}`);
}
const listed = Object.fromEntries(Object.entries(kinds).map(([key, kind]) => [key, results.filter(r => r.kind === kind).map(r => r.name).sort()]));
const sorted = Object.fromEntries(Object.keys(again).sort().map(name => [name, again[name]]));
writeFileSync(join(out, 'compare.json'), `${JSON.stringify({ base: commit, ...shards && { shard: options.shard }, ...listed, again: sorted }, null, 2)}\n`);
console.log(`${results.length} document(s): ${listed.unchanged.length} unchanged, ${listed.changed.length} changed, `
  + `${listed.looksDifferent.length} look different, ${listed.unstable.length} unstable, ${listed.new.length} new, `
  + `${listed.removed.length} removed, ${listed.failed.length} failed; ${Object.keys(again).length} compared twice`
  + (twice.size < looked.length ? ` (a sample of the ${looked.length} that looked different)` : ''));
console.log(`pages at ${commit} in ${join(tree, 'build/test')}, on this checkout in ${join(root, 'build/test')}`);
console.log(`differing screens in ${join(out, 'compare')}, logs in ${logs}, outcomes in ${join(out, 'compare.json')}`);
console.log(`done in ${Math.round((Date.now() - started) / 1000)}s`);
process.exit(listed.failed.length ? 1 : results.some(r => r.kind !== 'unchanged') ? 3 : 0);
