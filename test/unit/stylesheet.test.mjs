// Unit test for css/tex8web.css, run by npm test:
//   node --test test/unit/stylesheet.test.mjs
// A rule whose last compound selector is a multi-argument :is() and
// nothing else, as in `:is(h1, h2)` or `p + :is(.a, .b):hover`, has no
// class, tag, id, or attribute that a browser can index it by, so it is
// tried on every element at each restyle. On a long page such rules took
// half of Chrome's restyle when a reader switched the theme. :where()
// keeps its zero specificity, so it is not checked.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// (left on purpose: written out, the p would lose specificity to
// html4.4ht's table.tabular td p)
const allowed = [':is(div.center, div.flushleft, div.flushright, pre.verbatim, div.listing, div.listinginput, div.verbatimtabinput) + :is(p, div.tabular)'];

// each part of text split at the characters in `at` that are outside
// parentheses, brackets, and strings
function split(text, at) {
  const parts = [];
  let depth = 0, quote = null, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && at.includes(c)) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  return [...parts, text.slice(start)];
}

// every selector of every rule: the text before a { back to the last {, },
// or ;, without at-rules
function selectors(css) {
  const text = css.replace(/\/\*[^]*?\*\//g, '');
  const out = [];
  let start = 0, quote = null, depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && (c === '{' || c === '}' || c === ';')) {
      const prelude = text.slice(start, i).trim();
      if (c === '{' && prelude && !prelude.startsWith('@')) out.push(...split(prelude, ',').map(s => s.trim().replace(/\s+/g, ' ')));
      start = i + 1;
    }
  }
  return out;
}

// whether the last compound of a selector is only a multi-argument :is()
// with pseudo-classes
function unindexed(selector) {
  const last = split(selector.replace(/\s*([>+~])\s*/g, '$1'), ' >+~').at(-1);
  const rest = last.replace(/::?[\w-]+(\((?:[^()]|\([^()]*\))*\))?/g, '');
  const is = last.match(/^:is\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/);
  return rest === '' && is !== null && split(is[1], ',').length > 1;
}

test('every rule of the stylesheet has a class, tag, id, or attribute in its last compound', () => {
  const css = readFileSync(new URL('../../css/tex8web.css', import.meta.url), 'utf8');
  const all = selectors(css);
  assert.ok(all.length > 500, `only ${all.length} selectors read`);
  assert.deepEqual(all.filter(unindexed), allowed);
});
