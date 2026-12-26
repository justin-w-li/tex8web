// Tests of regress.mjs and compare.mjs. Run by npm test, or alone:
//   node --test test/regress.test.mjs
// make4ht and docker are stand-ins (test/lib/stubs.mjs). Chrome is real,
// for the screens.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { root } from './lib/build.mjs';
import { lock } from './lib/slots.mjs';
import { dockerLog, stubbed } from './lib/stubs.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const lockf = existsSync('/usr/bin/lockf');

// runs regress.mjs as npm does: in tex8web's directory, with INIT_CWD set to cwd
const regress = (cwd, ...args) => new Promise(done => {
  const child = spawn(process.execPath, [join(here, 'regress.mjs'), ...args], { cwd: root, timeout: 120000,
    env: { ...process.env, ...stubbed, npm_lifecycle_event: 'regress', INIT_CWD: cwd } });
  const result = { stdout: '', stderr: '' };
  child.stdout.on('data', data => { result.stdout += data; });
  child.stderr.on('data', data => { result.stderr += data; });
  child.on('close', status => done({ ...result, status }));
});
const article = body => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
function scratch(names) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tex8webregress')));
  for (const [path, body] of Object.entries(names)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
}

// Chrome for the screens is slow, so these tests run concurrently
describe('regress.mjs', { concurrency: true }, () => {
  test('regress.mjs says what changed in each document since its accepted build', { skip: !lockf }, async () => {
    const dir = scratch({ 'one/main.tex': article('First'), 'two/note.tex': article('Second') });
    const out = join(dir, 'build/regress');
    try {
      let result = await regress(dir, 'one', 'two');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, /^one: no baseline/m);
      assert.match(result.stdout, /^two: no baseline/m);

      result = await regress(dir, '--accept', 'one', 'two/note.tex');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.ok(existsSync(join(out, 'accepted/one/index.html')));

      result = await regress(dir, 'one', 'two');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, /^one: unchanged/m);
      assert.match(result.stdout, /^two: unchanged/m);

      writeFileSync(join(dir, 'two/note.tex'), article('Second, and more words than before'));
      result = await regress(dir, 'one', 'two');
      assert.equal(result.status, 3, result.stderr + result.stdout);
      assert.match(result.stdout, /^one: unchanged/m);
      assert.match(result.stdout, /^two: looks different: .*-light/m);
      // shots.mjs's progress lines are not in the outcome
      assert.doesNotMatch(result.stdout, /^two: .*(loading|screen \d+ of)/m);
      assert.ok(readdirSync(join(out, 'compare/two')).some(file => file.endsWith('-new.png')));
      assert.ok(readdirSync(join(out, 'shots-cache')).length > 0, 'no cache');

      // another baseline, another output directory, whose - is a character
      // of a Lua pattern, and a config
      writeFileSync(join(dir, 'my.cfg'), '% a config\n');
      result = await regress(dir, '--out', 'my-out', '--baseline', join(out, 'accepted'), '-c', 'my.cfg', 'one');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, /^one: unchanged/m);
      assert.ok(existsSync(join(dir, 'my-out/html/one/index.html')));

      result = await regress(dir, '--draft', '--out', 'drafts', 'one');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.ok(existsSync(join(dir, 'drafts/html/one/index.html')));
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test('regress.mjs accepts only a run in which every document built', { skip: !lockf }, async () => {
    const dir = scratch({ 'two/note.tex': article('Second'), 'three/main.tex': article('Third'), 'bad/main.tex': article('\\undefinedcs') });
    const out = join(dir, 'build/regress');
    try {
      let result = await regress(dir, '--accept', 'two');
      assert.equal(result.status, 0, result.stderr + result.stdout);

      // a document that does not build fails the run, and no document is accepted
      result = await regress(dir, '--accept', 'three', 'bad');
      assert.equal(result.status, 1, result.stderr + result.stdout);
      assert.match(result.stdout, /^bad: failed to build/m);
      assert.equal(existsSync(join(out, 'accepted/three')), false);

      // a changed page is accepted without its screens being compared, and is then the baseline
      writeFileSync(join(dir, 'two/note.tex'), article('Second, and more words than before'));
      result = await regress(dir, '--accept', 'two');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, /^two: changed: index\.html/m);
      assert.equal(existsSync(join(out, 'logs/two.shots.log')), false);
      assert.match(readFileSync(join(out, 'accepted/two/index.html'), 'utf8'), /more words/);
      result = await regress(dir, 'two');
      assert.match(result.stdout, /^two: unchanged/m);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test('regress.mjs --latexmk builds each PDF before its page, and a failed PDF fails the document', async () => {
    const dir = scratch({ 'one/main.tex': article('First'), 'one/.latexmkrc': '$pdf_mode = 1;', 'bad/main.tex': article('\\undefinedcs') });
    try {
      const result = await regress(dir, '--latexmk', 'one', 'bad');
      assert.equal(result.status, 1, result.stderr + result.stdout);
      assert.ok(existsSync(join(dir, 'one/main.pdf')), 'no PDF');
      // without lockf, as on Linux, there are no locks
      if (lockf) assert.ok(existsSync(join(dir, 'one/build/pdf.lock')), 'no lock');
      assert.ok(existsSync(join(dir, 'build/regress/html/one/index.html')));
      assert.match(result.stdout, /^one: no baseline/m);
      assert.match(result.stdout, /^bad: failed to build its PDF, exit \d+ \(log: .*bad\.pdf\.log\)/m);
      assert.equal(existsSync(join(dir, 'build/regress/html/bad')), false);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test('regress.mjs --shell-escape builds each PDF and page with full shell escape', async () => {
    // (restricted shell escape, TeX Live's default, does not run touch)
    const body = article('\\immediate\\write18{touch escaped}First');
    const dir = scratch({ 'off/main.tex': body, 'on/main.tex': body });
    try {
      let result = await regress(dir, '--latexmk', 'off');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.equal(existsSync(join(dir, 'off/escaped')), false, 'touch ran without --shell-escape');
      assert.doesNotMatch(readFileSync(join(dir, 'build/regress/logs/off.html.log'), 'utf8'), /^make4ht .*--shell-escape/m);
      result = await regress(dir, '--latexmk', '--shell-escape', 'on');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.ok(existsSync(join(dir, 'on/escaped')), 'touch did not run in the PDF build');
      assert.match(readFileSync(join(dir, 'build/regress/logs/on.html.log'), 'utf8'), /^make4ht .*--shell-escape/m);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test('regress.mjs --no-contents builds each page with --no-contents', async () => {
    const dir = scratch({ 'one/main.tex': article('First') });
    try {
      const result = await regress(dir, '--no-contents', 'one');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(readFileSync(join(dir, 'build/regress/html/one/index.html'), 'utf8'), /<!-- no contents -->/);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test('regress.mjs --contain builds each PDF and page in the container, without the .latexmkrc, and --pdf and --up link them', async () => {
    // (a .latexmkrc read would name the PDF rc.pdf. The directory of
    // chapter/part.tex is made in build/pdf for its \include's .aux)
    const dir = scratch({ 'one/main.tex': article('First'), 'one/.latexmkrc': "$jobname = 'rc';", 'one/chapter/part.tex': 'Part.' });
    try {
      const result = await regress(dir, '--contain', '--latexmk', '--pdf', '--up', '../../index.html', 'one');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.ok(existsSync(join(dir, 'one/build/pdf/main.pdf')), 'no PDF');
      assert.ok(existsSync(join(dir, 'one/build/pdf/chapter')), 'no chapter in build/pdf');
      assert.match(readFileSync(join(dir, 'build/regress/html/one/index.html'), 'utf8'), /<!-- pdf \/\S*\/one\/build\/pdf\/main\.pdf up \.\.\/\.\.\/index\.html -->/);
      const runs = readFileSync(dockerLog, 'utf8').split('\n').filter(line => line.includes(`target=${join(dir, 'one')},readonly `));
      assert.ok(runs.some(line => line.includes(`target=${join(dir, 'one/build')} `)
        && line.endsWith(' latexmk -norc -pdf -outdir=build/pdf -bibfudge- -interaction=nonstopmode -halt-on-error main.tex')), runs.join('\n'));
      assert.ok(runs.some(line => line.includes('/bin/tex8web ')), runs.join('\n'));
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test('regress.mjs --contain --root mounts the root read-only for each command, and the stamp covers the root', async () => {
    const dir = scratch({ 'src/a/b/main.tex': article('\\input{../../top}'), 'src/top.tex': 'Top.' });
    try {
      let result = await regress(dir, '--contain', '--latexmk', '--root', 'src', 'src/a/b');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      const runs = readFileSync(dockerLog, 'utf8').split('\n').filter(line => line.includes(`target=${join(dir, 'src/a/b')},readonly `));
      for (const command of [' latexmk -norc ', '/bin/tex8web ']) {
        assert.ok(runs.some(line => line.includes(command) && line.includes(`target=${join(dir, 'src')},readonly `)), `${command}: ${runs.join('\n')}`);
      }
      result = await regress(dir, '--contain', '--root', 'src', 'src/a/b');
      assert.match(result.stdout, /^reusing b's b build/m);
      writeFileSync(join(dir, 'src/top.tex'), 'Top, changed.');
      result = await regress(dir, '--contain', '--root', 'src', 'src/a/b');
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.doesNotMatch(result.stdout, /^reusing b's b build/m);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test('regress.mjs refuses what it cannot do before it builds anything', async () => {
    const dir = scratch({ 'one/main.tex': article('First'), 'a/dup/main.tex': article('A'), 'b/dup/main.tex': article('B'),
      'empty/readme.txt': 'no TeX', 'two/a.tex': article('A'), 'two/b.tex': article('B'), 'r/doc/main.tex': article('R') });
    try {
      const refused = async (pattern, ...args) => {
        const result = await regress(dir, ...args);
        assert.equal(result.status, 2, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
        assert.match(result.stderr, pattern);
        assert.equal(existsSync(join(dir, 'build')), false, `${args.join(' ')} built something`);
      };
      await refused(/usage/);
      await refused(/usage/, '--no-such-option', 'one');
      await refused(/--draft/, '--draft', '--accept', 'one');
      await refused(/main\.tex/, 'empty');
      await refused(/main\.tex/, 'two');
      await refused(/same name.*dup/, 'a/dup', 'b/dup');
      await refused(/--root is for --contain only/, '--root', 'one', 'one');
      await refused(/--texinputs is for --contain only/, '--texinputs', 'one', 'one');
      await refused(/--shell-escape is for a source you trust/, '--contain', '--shell-escape', 'one');
      await refused(/not a directory: empty\/readme\.txt/, '--contain', '--root', 'empty/readme.txt', 'one');
      await refused(/refusing one: it is not in --root two/, '--contain', '--root', 'two', 'one');
      await refused(/--out .*one\/out is in --root one/, '--contain', '--root', 'one', '--out', 'one/out', 'one');
      await refused(/--shots-cache .*one\/cache is in --root \./, '--contain', '--root', '.', '--out', '../elsewhere', '--shots-cache', 'one/cache', 'one');
      // (a source that is not trusted: a link where its PDF lock was is
      // removed, and the source refused; so is a source that holds a link,
      // or is named through one)
      mkdirSync(join(dir, 'one/build'));
      symlinkSync(join(dir, 'elsewhere.lock'), join(dir, 'one/build/pdf.lock'));
      await refused(/removed .*one\/build\/pdf\.lock[^]*refusing one: cleaning .*one\/build failed/, '--contain', '--latexmk', 'one');
      assert.equal(existsSync(join(dir, 'one/build/pdf.lock')) || existsSync(join(dir, 'elsewhere.lock')), false);
      symlinkSync('/dev/zero', join(dir, 'one/zero.tex'));
      await refused(/refusing one: .*one\/zero\.tex is not a file or a directory that can be read/, '--contain', 'one');
      symlinkSync(join(dir, 'one'), join(dir, 'linked'));
      await refused(/refusing linked: it is a symbolic link/, '--contain', 'linked');
      // (a link in the root, outside the document's directory)
      symlinkSync('/dev/zero', join(dir, 'r/zero.tex'));
      await refused(/refusing --root r: .*r\/zero\.tex is not a file or a directory that can be read/, '--contain', '--root', 'r', 'r/doc');
      await refused(/refusing .*: it is a symbolic link/, '--contain', '--root', 'linked', 'one');
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

// a copy of this checkout as a repository of its own, on the branch topic,
// which left main at main's one commit
const hasGit = spawnSync('git', ['--version']).status === 0;
function repository(files = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tex8webcompare')));
  const tree = join(dir, 'tex8web');
  cpSync(root, tree, { recursive: true, filter: path => !['build', 'node_modules', '.git'].includes(basename(path)) });
  symlinkSync(realpathSync(join(root, 'node_modules')), join(tree, 'node_modules'));
  for (const [path, body] of Object.entries(files)) writeFileSync(join(tree, path), body);
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-q', '-m', 'base'], ['checkout', '-q', '-b', 'topic']]) {
    const result = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
      { cwd: tree, timeout: 60000, encoding: 'utf8' });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  }
  return { dir, tree, commit: spawnSync('git', ['rev-parse', 'main'], { cwd: tree, encoding: 'utf8' }).stdout.slice(0, 12) };
}
const compare = (tree, ...args) => new Promise(done => {
  const child = spawn(process.execPath, [join(tree, 'test/compare.mjs'), ...args], { cwd: tree, timeout: 120000,
    env: { ...process.env, ...stubbed } });
  const result = { stdout: '', stderr: '' };
  child.stdout.on('data', data => { result.stdout += data; });
  child.stderr.on('data', data => { result.stderr += data; });
  child.on('close', status => done({ ...result, status }));
});
const outcomes = tree => JSON.parse(readFileSync(join(tree, 'build/compare/compare.json'), 'utf8'));
const none = { unchanged: [], changed: [], looksDifferent: [], unstable: [], new: [], removed: [], failed: [], again: {} };

describe('compare.mjs', { concurrency: true }, () => {
  test('compare.mjs reports the pages of a branch the same as at its merge base, and keeps one base for each merge base', { skip: !hasGit }, async () => {
    // (a fixture that fails to build at the merge base and on the branch, as
    // run.mjs's refused fixtures do)
    const { dir, tree, commit } = repository({ 'test/fixtures/test-refused.tex': article('\\undefinedcs') });
    const bases = join(dir, 'bases'), stale = join(bases, 'aaaaaaaaaaaa'), held = join(bases, 'bbbbbbbbbbbb');
    mkdirSync(stale, { recursive: true });
    mkdirSync(held);
    // (another run's base, which is not removed while that run holds its lock)
    const release = lockf ? await lock(`${held}.lock`) : null;
    const names = ['test-chapterstyle', 'test-graphics-only', 'test-refused'];
    try {
      let result = await compare(tree, '--bases', bases, ...names);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, /^test-chapterstyle: unchanged$/m);
      assert.match(result.stdout, /^test-graphics-only: unchanged$/m);
      assert.match(result.stdout, /^test-refused: fails to build on both sides$/m);
      assert.deepEqual(outcomes(tree), { base: commit, ...none, unchanged: names });
      assert.equal(existsSync(stale), false, 'a stale base was kept');
      if (lockf) assert.ok(existsSync(held), 'a base in use was removed');

      // the base is extracted once, and both sides' builds are reused
      const marker = join(bases, commit, 'tex8web/marker');
      writeFileSync(marker, '');
      result = await compare(tree, '--bases', bases, ...names);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.doesNotMatch(result.stderr, /extracting/);
      assert.ok(existsSync(marker), 'the base was extracted again');
      assert.equal(result.stdout.match(/^reusing test-graphics-only's html build/gm)?.length, 2, result.stdout);

      // a document only on the branch is new, and has nothing to compare with
      writeFileSync(join(tree, 'test/fixtures/test-new.tex'), article('New'));
      result = await compare(tree, '--bases', bases, 'test-graphics-only', 'test-new');
      assert.equal(result.status, 3, result.stderr + result.stdout);
      assert.match(result.stdout, /^test-new: new/m);
      assert.deepEqual(outcomes(tree), { base: commit, ...none, unchanged: ['test-graphics-only'], new: ['test-new'] });

      result = await compare(tree, '--bases', bases, 'test-graphics-only', 'no-such-document');
      assert.equal(result.status, 2, result.stderr + result.stdout);
      assert.match(result.stderr, /no document named no-such-document/);
    } finally {
      release?.();
      rmSync(dir, { recursive: true });
    }
  });

  test('compare.mjs compares with a --base commit, in shards, --base-only builds only the base, and --sum merges the shards', { skip: !hasGit }, async () => {
    const { dir, tree } = repository();
    const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
      { cwd: tree, timeout: 60000 }).status, 0, `git ${args.join(' ')}`);
    const names = ['test-chapterstyle', 'test-graphics-only'], bases = join(dir, 'bases');
    try {
      // (a commit the merge base lacks, and no branch main, as in CI)
      writeFileSync(join(tree, 'test/fixtures/test-graphics-only.tex'), article('Changed'));
      git('commit', '-q', '-am', 'change');
      git('branch', '-D', 'main');
      const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: tree, encoding: 'utf8' }).stdout.slice(0, 12);
      let result = await compare(tree, '--bases', bases, ...names);
      assert.equal(result.status, 2, result.stderr + result.stdout);
      assert.match(result.stderr, /no branch main/);
      result = await compare(tree, '--base', 'no-such-commit', ...names);
      assert.equal(result.status, 2, result.stderr + result.stdout);
      assert.match(result.stderr, /no commit no-such-commit/);
      for (const args of [['--shard', '3/2'], ['--shard', '1'], ['--sum', 'shards', 'test-chapterstyle'], ['--sum', 'shards', '--base-only']]) {
        result = await compare(tree, ...args);
        assert.equal(result.status, 2, `${args.join(' ')}: ${result.stderr}${result.stdout}`);
        assert.match(result.stderr, /usage/);
      }
      // the base pages, as CI builds them on main, which the shards reuse
      result = await compare(tree, '--base', 'HEAD', '--base-only', '--bases', bases, '--out', join(dir, 'only'), ...names);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, new RegExp(`^2 of 2 document\\(s\\) built at ${head}`, 'm'));
      assert.equal(existsSync(join(dir, 'only', 'compare.json')), false, 'a base-only run compared pages');
      const shards = join(dir, 'shards'), found = [];
      for (const k of [1, 2]) {
        result = await compare(tree, '--base', 'HEAD', '--shard', `${k}/2`, '--bases', bases, '--out', join(shards, `compare-${k}`), ...names);
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(result.stdout.match(/^reusing .*'s html build/gm)?.length, 1, result.stdout);
        found.push(JSON.parse(readFileSync(join(shards, `compare-${k}`, 'compare.json'), 'utf8')));
      }
      // each document in one shard, the largest first
      assert.deepEqual(found.map(part => part.unchanged.length), [1, 1]);
      assert.deepEqual(found.flatMap(part => part.unchanged).sort(), names);
      assert.deepEqual(found.map(part => [part.base, part.shard]), [[head, '1/2'], [head, '2/2']]);
      mkdirSync(join(shards, 'compare-2', 'compare', 'test_graphics_only'), { recursive: true });
      writeFileSync(join(shards, 'compare-2', 'compare', 'test_graphics_only', 'screen.png'), '');
      const merged = join(dir, 'merged');
      result = await compare(tree, '--sum', shards, '--out', merged);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, new RegExp(`^### test:compare with ${head}\n\n2 document\\(s\\) in 2 shard\\(s\\): 2 unchanged`));
      assert.deepEqual(JSON.parse(readFileSync(join(merged, 'compare.json'), 'utf8')), { base: head, ...none, unchanged: names });
      assert.ok(existsSync(join(merged, 'compare', 'test_graphics_only', 'screen.png')), 'a shard\'s screens were not merged');
      rmSync(join(shards, 'compare-1'), { recursive: true });
      result = await compare(tree, '--sum', shards, '--out', merged);
      assert.equal(result.status, 1, result.stderr + result.stdout);
      assert.match(result.stdout, /^\*\*Missing\*\*: no compare\.json from shard 1\/2$/m);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  // (Chrome compares the screens. Like the screens of regress.mjs, this is
  // left out without lockf, as in CI's test job, which has no Chrome)
  test('compare.mjs reports the one fixture a branch changed', { skip: !hasGit || !lockf }, async () => {
    const { dir, tree, commit } = repository();
    try {
      writeFileSync(join(tree, 'test/fixtures/test-graphics-only.tex'), article('Changed'));
      const result = await compare(tree, '--bases', join(dir, 'bases'), 'test-chapterstyle', 'test-graphics-only');
      assert.equal(result.status, 3, result.stderr + result.stdout);
      assert.match(result.stdout, /^test-chapterstyle: unchanged$/m);
      assert.match(result.stdout, /^test-graphics-only: (changed|looks different): /m);
      const found = outcomes(tree);
      // (unstable if its base page differs from itself under load)
      assert.deepEqual([...found.changed, ...found.looksDifferent, ...found.unstable], ['test-graphics-only']);
      assert.deepEqual({ ...found, changed: [], looksDifferent: [], unstable: [], again: {} }, { base: commit, ...none, unchanged: ['test-chapterstyle'] });
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  // A stand-in for shots.mjs, for screens that differ once: test-flaky's
  // differ in the first comparison only, test-crash's first comparison
  // fails, test-real's screen 0 differs in every one while its base page
  // differs from itself in screen 1, and test-wobbly's screen 1 differs
  // where its base page differs from itself. test-late's base page is shot
  // wrong in screen 1, as under load, until it has been compared with
  // itself, which the second comparison does first
  const shots = `import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
const args = process.argv.slice(2).filter((arg, i, all) => arg !== '--cache' && all[i - 1] !== '--cache');
const [out, old, now] = args, name = basename(dirname(old)), calls = old + '.calls';
const n = existsSync(calls) ? Number(readFileSync(calls, 'utf8')) + 1 : 1;
writeFileSync(calls, String(n));
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'call-' + n), '');
if (name === 'test_late' && old === now) writeFileSync(old + '.settled', '');
if (name === 'test_crash' && n === 1) {
  console.error('Chrome did not start');
  process.exit(2);
}
const screen = old === now ? ['test_real', 'test_wobbly'].includes(name) && 1 : { test_flaky: n === 1 && 0, test_late: !existsSync(old + '.settled') && 1, test_real: 0, test_wobbly: 1 }[name];
console.log(screen === false || screen === undefined ? 'main-1400-light: identical' : 'main-1400-light: screens ' + screen + ' of 2 differ, 844px each');
process.exitCode = screen === false || screen === undefined ? 0 : 1;
`;
  test('compare.mjs compares a page that looks different or failed once more, after its base page with itself, and lists one whose base differs from itself as unstable', { skip: !hasGit }, async () => {
    const pages = ['test-crash', 'test-flaky', 'test-late', 'test-real', 'test-wobbly'];
    const { dir, tree, commit } = repository({ 'test/shots.mjs': shots, ...Object.fromEntries(pages.map(name => [`test/fixtures/${name}.tex`, article('Before')])) });
    try {
      for (const name of pages) writeFileSync(join(tree, `test/fixtures/${name}.tex`), article('After'));
      const result = await compare(tree, '--bases', join(dir, 'bases'), ...pages);
      assert.equal(result.status, 3, result.stderr + result.stdout);
      assert.match(result.stdout, /^test-flaky: changed: index\.html.* \(first: looks different: main-1400-light \(screens 0\)\)$/m);
      assert.match(result.stdout, /^test-late: changed: index\.html.* \(first: looks different: main-1400-light \(screens 1\)\)$/m);
      assert.match(result.stdout, /^test-real: looks different: main-1400-light \(screens 0\) \(first: looks different/m);
      assert.match(result.stdout, new RegExp(`^test-wobbly: unstable \\(as is the page at ${commit}\\): main-1400-light \\(screens 1\\) \\(first: looks different`, 'm'));
      assert.match(result.stdout, /^test-crash: changed: .* \(first: changed: .*; could not compare the screens: Chrome did not start/m);
      const found = outcomes(tree);
      assert.deepEqual({ ...found, again: {} }, { base: commit, ...none, changed: ['test-crash', 'test-flaky', 'test-late'], looksDifferent: ['test-real'], unstable: ['test-wobbly'], again: {} });
      assert.deepEqual(Object.keys(found.again), pages);
      assert.match(found.again['test-flaky'].first, /^looks different/);
      assert.match(found.again['test-flaky'].second, /^changed/);
      // (the screens of the first comparison are kept, then the base page is
      // compared with itself, then with this checkout's page)
      assert.ok(existsSync(join(tree, 'build/compare/compare/test_flaky/first/call-1')));
      assert.ok(existsSync(join(tree, 'build/compare/compare/test_flaky/base/call-2')));
      assert.ok(existsSync(join(tree, 'build/compare/compare/test_flaky/call-3')));
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
