// Unit test for the TeX names of symbols in js/tex8web-search.js, by which
// the search field finds them (σ by sigma), run by npm test:
//   node --test test/unit/texnames.test.mjs
// The list is made again from MathJax's TeX input in node_modules: each
// macro or delimiter of its base, ams, mathtools, and gensymb packages
// that makes one character, with a name of two letters or more. When
// MathJax's tables change, the test fails and prints the list to paste
// into tex8web-search.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../../js/tex8web-search.js', import.meta.url), 'utf8');

test("the search field's TeX names are MathJax's", async () => {
  const packages = ['ams', 'mathtools', 'gensymb'];
  globalThis.MathJax = {
    // (the packages loaded alone have no version, which MathJax would warn of)
    loader: { load: ['input/tex', 'adaptors/liteDOM', ...packages.map(name => `[tex]/${name}`)], require,
      paths: { mathjax: 'mathjax' }, versionWarnings: false },
    tex: { packages: { '[+]': packages } },
    startup: { typeset: false, document: '<html></html>' },
  };
  require('mathjax/startup.js');
  await MathJax.startup.promise;
  const handlers = MathJax.startup.input[0].parseOptions.handlers;
  const names = new Map();
  for (const kind of ['macro', 'delimiter']) {
    for (const { item } of handlers.map.get(kind)._configuration) {
      for (const [key, token] of item?.map ?? []) {
        // (a delimiter's key starts with its backslash)
        const name = key.replace(/^\\/, ''), char = token?._char;
        if (typeof char === 'string' && [...char].length === 1 && char.trim() && /^[A-Za-z]{2,}$/.test(name)) {
          names.set(name, char);
        }
      }
    }
  }
  assert.ok(names.size > 400, `only ${names.size} names`);
  // name and character pairs, in lines of about 100 characters
  const pairs = [...names].sort(([a], [b]) => a < b ? -1 : 1).map(([name, char]) => `${name} ${char}`);
  const lines = [];
  for (const pair of pairs) {
    if (lines.length && lines.at(-1).length + pair.length < 100) lines[lines.length - 1] += ` ${pair}`;
    else lines.push(pair);
  }
  const quote = line => `'${line.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
  const expected = `const texNames = [\n${lines.map(line => `    ${quote(line)},\n`).join('')}  ].join(' ').split(' ');`;
  const found = source.match(/const texNames = \[\n(?: {4}'.*',\n)* {2}\]\.join\(' '\)\.split\(' '\);/)?.[0];
  assert.equal(found, expected, `paste this in js/tex8web-search.js:\n  ${expected}`);
});
