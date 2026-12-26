// Tests of tex8web --version and --help, diff.mjs, png.mjs, the sample that
// compare.mjs compares again, the name checks of the test scripts, and the
// copy of biber they run. Run by npm test, or alone:
//   node --test test/tools.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { sample, strayKeys } from './lib/build.mjs';
import { decode, encode } from './lib/png.mjs';

// every command has a deadline, as a hung one would hold up the other tests
const deadline = 60000;
const here = dirname(fileURLToPath(import.meta.url));
const node = (...args) => spawnSync(process.execPath, args, { cwd: join(here, '..'), encoding: 'utf8', timeout: deadline });

test('tex8web --help and -h print each option and exit 0', () => {
  for (const flag of ['--help', '-h']) {
    const result = spawnSync(join(here, '../bin/tex8web'), [flag], { encoding: 'utf8', timeout: deadline });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /^usage: tex8web /);
    for (const option of ['-c config', '-d out', '-B aux', '--pdf file', '--up url', '--page-url url', '--icon file', '--no-contents', '-m draft', '--shell-escape', '--version', '--site \\[folder\\]', '-h, --help']) {
      assert.match(result.stdout, new RegExp(`^  ${option} `, 'm'), option);
    }
  }
});

test('tex8web refuses -p and -u, the short forms of --pdf and --up before 0.1.0', () => {
  for (const option of ['-p', '-u']) {
    const result = spawnSync(join(here, '../bin/tex8web'), [option, 'x', join(here, 'fixtures/test.tex')], { encoding: 'utf8', timeout: deadline });
    assert.equal(result.status, 2, option);
    assert.match(result.stderr, /^usage: tex8web .*--up url.*--pdf file/, option);
  }
});

test('tex8web --version prints the version, and the commit in a git checkout only', () => {
  const root = join(here, '..');
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const run = dir => spawnSync(join(dir, 'bin/tex8web'), ['--version'], { encoding: 'utf8', timeout: deadline });
  const result = run(root);
  assert.equal(result.status, 0);
  const head = spawnSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  // git refuses a checkout that another user owns, as in CI's container, and
  // then no commit is printed
  if (existsSync(join(root, '.git')) && head.status === 0) {
    const commit = head.stdout.trim();
    const dirty = spawnSync('git', ['-C', root, 'diff', '--quiet', 'HEAD']).status ? '-dirty' : '';
    assert.equal(result.stdout, `tex8web ${version} (${commit}${dirty})\n`);
  }
  assert.match(result.stdout, /^tex8web \d+\.\d+\.\d+( \([0-9a-f]{7,}(-dirty)?\))?\n$/);
  // a copy of tex8web inside another repository, whose commit is not tex8web's
  const repo = mkdtempSync(join(tmpdir(), 'tex8webrepo')), copy = join(repo, 'tex8web');
  try {
    const git = (...args) => assert.equal(spawnSync('git', ['-C', repo, ...args], { timeout: deadline }).status, 0);
    git('init', '-q');
    git('-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'test');
    mkdirSync(join(copy, 'bin'), { recursive: true });
    copyFileSync(join(root, 'bin/tex8web'), join(copy, 'bin/tex8web'));
    copyFileSync(join(root, 'package.json'), join(copy, 'package.json'));
    assert.equal(run(copy).stdout, `tex8web ${version}\n`);
  } finally {
    rmSync(repo, { recursive: true });
  }
});

test('diff.mjs compares the fonts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tex8webdiff'));
  try {
    for (const [name, bytes] of [['old', 'a'], ['new', 'b']]) {
      mkdirSync(join(dir, name, 'fonts'), { recursive: true });
      writeFileSync(join(dir, name, 'fonts/cut.woff2'), bytes);
    }
    const result = node('test/diff.mjs', join(dir, 'old'), join(dir, 'new'));
    assert.equal(result.status, 1);
    assert.match(result.stdout, /changed fonts\/cut\.woff2/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('diff.mjs counts the changed formulas of a page, and gives the speech of the first three', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tex8webdiff'));
  const formula = (speech, body = speech) => `<mjx-container aria-label='${speech}' class='MathJax'><mjx-mi>${body}</mjx-mi></mjx-container>`;
  const page = formulas => `<body><h2 id='a'>A</h2><p>${formulas.join(' ')}</p></body>`;
  const same = ['a', 'b', 'c', 'd'].map(speech => formula(speech));
  try {
    for (const [name, formulas] of [['old', [...same, formula('x squared', 'x2'), formula('y', 'y')]], ['new', [...same, formula('x squared', 'x²'), formula('y', 'Y')]]]) {
      mkdirSync(join(dir, name));
      writeFileSync(join(dir, name, 'main.html'), page(formulas));
    }
    const result = node('test/diff.mjs', join(dir, 'old'), join(dir, 'new'));
    assert.equal(result.status, 1);
    assert.match(result.stdout, /^changed main\.html\n {2}2 of 6 formulas changed: "x squared", "y"\n {2}A \(2 formula\(s\)\)$/m);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('png.mjs reads every filter a PNG row can have, and writes rows of a picture', () => {
  const [width, height, channels] = [7, 5, 3], stride = width * channels;
  const rows = Buffer.from(Array.from({ length: height * stride }, (_, i) => (i * 37 + (i >> 3) * 11) & 255));
  // each row filtered as its number says (0 to 4; the first row has no row above)
  const filtered = Buffer.concat(Array.from({ length: height }, (_, y) => {
    const out = Buffer.alloc(stride + 1);
    out[0] = y;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? rows[y * stride + x - channels] : 0, up = y ? rows[(y - 1) * stride + x] : 0;
      const upLeft = y && x >= channels ? rows[(y - 1) * stride + x - channels] : 0;
      const p = left + up - upLeft, [a, b, c] = [left, up, upLeft].map(v => Math.abs(p - v));
      const predicted = [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : upLeft][y];
      out[x + 1] = (rows[y * stride + x] - predicted) & 255;
    }
    return out;
  }));
  const chunk = (type, body) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length);
    out.write(type, 4, 'latin1');
    body.copy(out, 8);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(filtered)), chunk('IEND', Buffer.alloc(0))]);
  const picture = decode(png);
  assert.deepEqual([picture.width, picture.height, picture.channels], [width, height, channels]);
  assert.ok(picture.rows.equals(rows));

  // rows 1 to 3 come back as a separate picture
  const part = decode(encode(picture, 1, 4));
  assert.equal(part.height, 3);
  assert.ok(part.rows.equals(rows.subarray(stride, 4 * stride)));
  assert.throws(() => decode(Buffer.from('not a png at all')), /not a PNG/);
});

for (const script of ['run', 'visual', 'page']) {
  test(`${script}.mjs fails on a name that matches nothing`, () => {
    const result = node(`test/${script}.mjs`, 'no-such-name');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /no (document|check) named no-such-name/);
    assert.doesNotMatch(result.stdout, /all passed/);
  });
}

test('the sample compared again holds the largest pages and an even spread of the rest, each once', () => {
  const pages = Array.from({ length: 205 }, (_, i) => i);
  const chosen = sample(pages, 20);
  assert.equal(chosen.length, 20);
  assert.equal(new Set(chosen).size, 20);
  assert.deepEqual(chosen.slice(0, 10), pages.slice(0, 10));
  // (the rest: one of each tenth of the 195 smaller pages, the smallest included)
  for (let k = 0; k < 10; k++) assert.ok(chosen.slice(10).some(i => i >= 10 + k * 19.5 && i < 10 + (k + 1) * 19.5), `tenth ${k}`);
  assert.ok(chosen.at(-1) >= 195);
  assert.deepEqual(sample(pages.slice(0, 20), 20), pages.slice(0, 20));
  assert.equal(sample(pages.slice(0, 21), 20).length, 20);
});

test('a table keyed by a document that does not exist is found', () => {
  assert.deepEqual(strayKeys({ test: 1, 'test-generic (MathJax in the browser)': 1 }, { 'no-such-document': 1 }), ['no-such-document']);
});

test('the biber that the tools run on macOS is not a universal binary, whose runs race', { skip: process.platform !== 'darwin' }, () => {
  const found = spawnSync('sh', ['-c', 'command -v biber'], { encoding: 'utf8' }).stdout.trim();
  assert.notEqual(readFileSync(found).readUInt32BE(), 0xcafebabe);
  assert.equal(spawnSync(found, ['--version'], { timeout: deadline }).status, 0);
});
