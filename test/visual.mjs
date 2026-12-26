// npm run test:visual: each test document and example, prerendered and
// typeset by MathJax in the browser, compared screen by screen with
// JavaScript off. Both pages are checked for alignments that line up across
// an \intertext, unclipped math characters, footnotes in the text's color,
// the space after characters and the distance between them in some inline
// formulas, the width of thin spaces and \hspace in text, the sizes of some
// delimiters, radicals, large operators, and fraction bars, and the weight
// of some glyphs. The prerendered page is also checked for a hidden theme
// button, headings spaced as in LaTeX, also right after another heading,
// tables in the text spaced as paragraphs, the rest of each \hfill at the
// right, rows of leaders across their boxes, algorithm2e's numbers and
// captions, list labels on their text's baseline, ties as wide as a
// space and with no line break after them, the fonts of the table of
// contents and the space of its part entries, blocks wider than the
// column scrolling inside it, table cells on one line or at their width
// as in the PDF, printing, a width that fits a phone, the dark copies of
// TikZ pictures, their colors, their height as dark mode starts, and the
// graphics in them, which dark mode leaves as they are, and the forced
// colors of Windows' high-contrast mode.
// The page for MathJax in the browser is built from the prerendered
// build's LaTeX runs (CONTRIBUTING.md, "Reused builds").
// Needs Chrome and the network. Differing screens are saved in
// build/visual/<document>/visual/.
//   node test/visual.mjs [--shard k/n] [document names...]
//   node test/visual.mjs --sum <directory>
// With --shard, only every n-th document, the largest first, from the k-th,
// for CI's parallel jobs. The subjects each check found are then written to
// build/visual/ran-<k>.json, and --sum reads every shard's file from the
// directory and fails a check that found no subject in any shard.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, largestFirst, pool, root, select, strayKeys, testDir, workers } from './lib/build.mjs';
import { launch, until } from './lib/chrome.mjs';
import { decode } from './lib/png.mjs';

const only = process.argv.slice(2);
const option = name => {
  const at = only.indexOf(name);
  return at < 0 ? undefined : only.splice(at, 2)[1] ?? '';
};
const sharding = option('--shard'), sum = option('--sum');
const [, shard, shards] = sharding?.match(/^(\d+)\/(\d+)$/)?.map(Number) ?? [];
if (sharding !== undefined && !(shard >= 1 && shard <= shards) || sum === '') {
  console.error('usage: node test/visual.mjs [--shard k/n] [document names...], or --sum <directory>');
  process.exit(2);
}
const unchecked = ran => Object.entries(ran).filter(([, count]) => !count).map(([name]) => `no document for the ${name} check to check`);
if (sum !== undefined) {
  const files = readdirSync(sum).filter(file => file.endsWith('.json')).map(file => JSON.parse(readFileSync(join(sum, file), 'utf8')));
  const of = files[0]?.of ?? 0;
  const problems = of ? [] : [`no shard's subjects in ${sum}`];
  for (let i = 1; i <= of; i++) {
    if (!files.some(file => file.shard === i)) problems.push(`no subjects from shard ${i} of ${of}`);
  }
  const total = {};
  for (const { ran } of files) for (const [name, count] of Object.entries(ran)) total[name] = (total[name] ?? 0) + count;
  problems.push(...unchecked(total));
  for (const problem of problems) console.log(`not ok - ${problem}`);
  console.log(problems.length ? `\n${problems.length} failed` : `\nall passed: every check found subjects in ${of} shards`);
  process.exit(problems.length ? 1 : 0);
}
const screen = 900;

// The page as typeset in the browser: no scripts, MathJax's styles (added
// through the CSSOM) written out, and no classes from tex8web-head.js on
// <html>. The page is a copy without tex8web-page.js, so only MathJax and
// tex8web-head.js have changed it.
const typesetPage = `(async () => {
  // (MathJax's script, from the network, may not have run yet)
  for (let t = 0; !MathJax.startup.promise; t += 100) {
    if (t > 30000) throw new Error("MathJax didn't load in 30s (offline?)");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  await MathJax.startup.promise;
  const doc = MathJax.startup.document;
  await doc.lazyTypesetAll?.();
  // and the math ui/lazy took as it came into view, which lazyTypesetAll
  // leaves to it: taken out of the page until typeset again, after any
  // extension it needs has loaded (internal: ui/lazy's lazyPromise)
  await doc.lazyPromise;
  const css = [...document.styleSheets].filter(s => s.ownerNode?.id?.startsWith('MJX'))
    .map(s => [...s.cssRules].map(r => r.cssText).join('\\n')).join('\\n');
  const html = document.documentElement.cloneNode(true);
  html.classList.remove('tex8web-js', 'tex8web-top');
  if (!html.classList.length) html.removeAttribute('class');
  html.querySelectorAll('script, style[id^=MJX]').forEach(n => n.remove());
  const style = document.createElement('style');
  style.textContent = css;
  html.querySelector('head').append(style);
  return '<!DOCTYPE html>' + html.outerHTML;
})()`;

// Makes MathJax in the browser measure as MathJax in Node, which cannot
// measure and estimates instead: text in math without MathJax glyphs (as
// \text in a \colorbox), the font size that converts pt lengths, and the
// width available to a formula. The two pages then compare exactly, and
// all of prerendering is checked except measuring. The script runs
// before the page's scripts and replaces the measures at pageReady, once
// the adaptor exists (internal: the lite adaptor's nodeSize, and its
// nodeBBox of zeros).
const nodeMeasures = `(() => {
  const cjk = new RegExp(["[","\\u1100-\\u115f","\\u2329\\u232a","\\u2e80-\\u303e","\\u3040-\\u3247","\\u3250-\\u4dbf",
    "\\u4e00-\\ua4c6","\\ua960-\\ua97c","\\uac00-\\ud7a3","\\uf900-\\ufaff","\\ufe10-\\ufe19","\\ufe30-\\ufe6b",
    "\\uff01-\\uff60\\uffe0-\\uffe6","\\u{1b000}-\\u{1b001}","\\u{1f200}-\\u{1f251}","\\u{20000}-\\u{3fffd}","]"].join(""), "gu");
  let config;
  Object.defineProperty(window, 'MathJax', { configurable: true, get: () => config, set(value) {
    config = value;
    const startup = value?.startup;
    if (!startup) return;
    const pageReady = startup.pageReady;
    startup.pageReady = function () {
      const adaptor = MathJax.startup.adaptor;
      adaptor.nodeSize = node => {
        const text = adaptor.textContent(node), other = Array.from(text.replace(cjk, '')).length;
        return [Array.from(text).length - other + other * 0.6, 0.8];
      };
      adaptor.nodeBBox = () => ({ left: 0, right: 0, top: 0, bottom: 0 });
      return pageReady ? pageReady.call(this) : MathJax.startup.defaultPageReady();
    };
  } });
})()`;

// the alignments split by an \intertext whose columns do not line up
// across it: for each, the left edges in px of the columns before and after,
// in the row with the most cells
const misaligned = `(() => {
  const edges = c => {
    const table = c.querySelector('mjx-mtable');
    const rows = [...table.querySelectorAll('mjx-mtr, mjx-mlabeledtr')]
      .filter(r => r.closest('mjx-mtable') === table && !r.closest('mjx-labels'));
    const row = rows.sort((a, b) => b.children.length - a.children.length)[0];
    return [...row.querySelectorAll(':scope > mjx-mtd')].map(td => Math.round(td.getBoundingClientRect().left * 2) / 2);
  };
  const all = [...document.querySelectorAll('mjx-container[display]')];
  const found = [...document.querySelectorAll('.tex8web-intertext')].map(text => {
    const before = all.filter(c => c.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
    const after = all.find(c => c.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_PRECEDING);
    return before && after && [text.textContent.trim().slice(0, 30), edges(before), edges(after)];
  }).filter(Boolean);
  return { checked: found.length, wrong: found.filter(f => f[1].join() !== f[2].join()) };
})()`;

// Printing (css/tex8web.css) from a wide screen, with dark mode set by both
// the system and the reader: light mode's colors and pictures, as the same
// page shows them on the screen in light mode (white and black, or a page
// color with its text color), no white behind a picture that holds a
// graphic, and no page controls. Then at the width of Letter paper inside Chrome's margins:
// footnotes after their paragraph, and nothing cut off on the right.
async function printed(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1600, colorScheme: 'dark' }, async page => {
    const seen = theme => page.evaluate(`(() => {
      document.documentElement.dataset.theme = '${theme}';
      const body = getComputedStyle(document.body);
      return { colors: \`text \${body.color} on \${body.backgroundColor}\`,
        pictures: [...document.images].map(img => getComputedStyle(img).filter + ' ' + getComputedStyle(img).content) };
    })()`);
    const light = await seen('light');
    await page.media('print');
    const print = await seen('dark');
    const wrong = await page.evaluate(`(() => {
      const wrong = [];
      const shown = [...document.querySelectorAll('.tex8web-controls, .tex8web-toc, .tex8web-permalink')]
        .filter(el => el.checkVisibility());
      if (shown.length) wrong.push(\`\${shown.length} of the controls, contents and # links shown\`);
      const backed = [...document.querySelectorAll('img.tex8web-graphic')]
        .filter(img => getComputedStyle(img).backgroundColor !== 'rgba(0, 0, 0, 0)');
      if (backed.length) wrong.push(\`\${backed.length} pictures with a graphic on white\`);
      return wrong;
    })()`);
    if (print.colors !== light.colors) wrong.push(`${print.colors}, not ${light.colors} as in light mode`);
    const other = print.pictures.filter((p, i) => p !== light.pictures[i]).length;
    if (other) wrong.push(`${other} pictures shown otherwise than in light mode`);
    await page.resize(740, 900);
    wrong.push(...await page.evaluate(`(() => {
      const wrong = [];
      const beside = [...document.querySelectorAll('.tex8web-sidenote')].filter(el => getComputedStyle(el).float !== 'none');
      if (beside.length) wrong.push(\`\${beside.length} footnotes beside the text\`);
      const cut = [...document.querySelectorAll('mjx-container[display], mjx-container:not([display]), mjx-wide-part, div.tabular, div.longtable, pre, div.alltt, div.verbatiminput, div.listing, div.listinginput, div.verbatimtabinput')]
        .filter(el => getComputedStyle(el).overflowX !== 'visible');
      if (cut.length) wrong.push(\`\${cut.length} formulas, tabulars or verbatims that scroll\`);
      return wrong;
    })()`));
    return wrong.map(w => `printed: ${w}`);
  });
}

// the page no wider than a phone screen (a display that is too wide
// scrolls inside itself)
async function fits(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 390, height: 844 }, async page => {
    const [width, room] = await page.evaluate('[document.documentElement.scrollWidth, document.documentElement.clientWidth]');
    return width > room ? [`${width - room}px wider than a screen ${room}px wide`] : [];
  });
}

// footnotes beside the text not in the text's color, also in a block
// colored by \color (test-declared.tex)
const offColor = `(notes => ({ checked: notes.length,
  wrong: notes.filter(el => getComputedStyle(el).color !== getComputedStyle(document.body).color).length }))(
  [...document.querySelectorAll('.tex8web-sidenote')])`;
// math characters with a clip-path (css/tex8web.css)
const clipped = `[...document.querySelectorAll('mjx-c')].filter(c => getComputedStyle(c).clipPath !== 'none').length`;

// Space below a heading (css/tex8web.css). A theorem or list right after
// a heading has only the heading's margin above it, as LaTeX adds no
// \topsep there. A framed box has the larger of that margin and titlesec's
// space below plus framed's separation, both in ems of the text.
const spaced = `(() => {
  const em = parseFloat(getComputedStyle(document.body).fontSize);
  const length = name => (parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0) * em;
  let checked = 0;
  const wrong = [...document.querySelectorAll('h3, h4, h5')].flatMap(h => {
    // (past an empty paragraph, which tex4ht may open before a list)
    let next = h.nextElementSibling;
    if (next?.matches('p') && !next.textContent.trim() && next.nextElementSibling) next = next.nextElementSibling;
    const below = parseFloat(getComputedStyle(h).marginBottom);
    const level = h.className.match(/((?:sub)*section)Head/i)?.[1].toLowerCase();
    let want;
    if (next?.matches('.newtheorem, ol, ul, dl')) want = below;
    else if (next?.matches('.framedenv')) {
      want = Math.max(below, length('--tex8web-' + level + '-after-text') + length('--tex8web-framed-sep'));
    } else return [];
    checked++;
    const gap = next.getBoundingClientRect().top - h.getBoundingClientRect().bottom;
    return Math.abs(gap - want) > 0.5 ? [[h.id, gap.toFixed(1), want.toFixed(1)]] : [];
  });
  return { checked, wrong };
})()`;

// A heading right after another heading, spaced as in the PDF: the gap
// between their boxes is the first heading's space below, as LaTeX's
// \@startsection and titlesec add no space above a heading while
// \if@nobreak holds, or under titlesec's option largestsep the larger of
// the two spaces. A paragraph heading is measured from its paragraph's
// box. An empty element between the two is a failure too: margins
// collapse through it, so the gap alone does not show that the
// stylesheet's rule applies.
// headGaps has, by the second heading's id, the glue between the two
// headings in the PDF, in ems of the text. Failures: [id, what is wrong]
const headGap = gaps => `(() => {
  const em = parseFloat(getComputedStyle(document.body).fontSize);
  return Object.entries(${JSON.stringify(gaps)}).flatMap(([id, want]) => {
    const h = document.getElementById(id), box = h.matches('p > *') ? h.parentElement : h;
    let above = box.previousElementSibling, empty;
    while (!above.getBoundingClientRect().height) [empty, above] = [above, above.previousElementSibling];
    const gap = box.getBoundingClientRect().top - above.getBoundingClientRect().bottom;
    return [...Math.abs(gap - want * em) > 0.5 ? [[id, \`\${(gap / em).toFixed(3)}em below the heading above it, not \${want}em\`]] : [],
      ...empty ? [[id, \`an empty <\${empty.localName}> between it and the heading above it\`]] : []];
  });
})()`;
const headGaps = {
  // (article: the part's \vskip 3ex, 12.91663pt; \section's 2.3ex,
  // 9.90276pt, and \subsection's 1.5ex, 6.45831pt, below; a run-in
  // \paragraph adds nothing above)
  'test-headspace': { 'after-the-part': 1.29166, 'after-the-section': 0.99028, 'after-the-label': 0.99028,
    'after-the-starred-label': 0.99028, 'after-the-subsection': 0.64583, 'a-paragraph': 0.64583,
    'after-the-unnumbered-part': 1.29166, 'after-the-index': 0.99028 },
  // (the same, with an entry added to the table of contents in between)
  'test-tocpart': { 'another-section': 1.29166, 'an-unnumbered-section': 0.99028 },
  // (report: \@makechapterhead's \vskip 40pt below a chapter)
  'test-headspace-report': { 'after-the-chapter': 4, 'after-the-label': 4 },
  // (titlesec: the part's 3ex, and 2.5ex and 1.5ex below a section and a
  // subsubsection)
  'test-headspace-titlesec': { 'after-the-part': 1.29166, 'after-the-section': 1.07639,
    'after-the-subsubsection': 0.64583 },
  // (largestsep: the section's 6ex, 25.83325pt, larger than the part's 3ex)
  'test-headspace-largestsep': { 'after-the-part': 2.58333 },
};

// A part's entry in the table of contents: half the PDF's space above it,
// as for the other levels (css/tex8web.css), in ems of the table of
// contents, and its line height, in ems of each entry, also on the
// entry's link. A part's number is 1em before its title, as the
// standard classes' \@part writes it (\thepart\hspace{1em}). tocParts
// has the PDF's space above a part's entry, \cftbeforepartskip or the
// class's \l@part, in ems of the text, and the number of part entries.
// Failures: [title, what is wrong]
const partEntries = skip => `(() => {
  const toc = document.querySelector('nav .tableofcontents');
  const em = parseFloat(getComputedStyle(toc).fontSize);
  const leading = el => parseFloat(getComputedStyle(el).lineHeight) / parseFloat(getComputedStyle(el).fontSize);
  const want = leading(toc);
  const entries = [...toc.querySelectorAll(':scope > :is(.partToc, .likepartToc)')];
  return { checked: entries.length, wrong: entries.flatMap(entry => {
    const above = parseFloat(getComputedStyle(entry).marginTop) / em;
    // (what comes before the link is the number; the drawer may be
    // closed, so the space is read from the number's style)
    const number = entry.querySelector('a').previousSibling;
    const boxed = number?.matches?.('.tocnumber');
    const gap = boxed && parseFloat(getComputedStyle(number).marginInlineEnd) / parseFloat(getComputedStyle(entry).fontSize);
    return [...Math.abs(above - ${skip} / 2) > 0.01 ? [[entry.textContent.trim(), \`\${above.toFixed(3)}em above it, not \${${skip} / 2}em\`]] : [],
      ...number?.textContent.trim() && !boxed ? [[entry.textContent.trim(), 'its number outside a box']] : [],
      ...boxed && number.textContent && Math.abs(gap - 1) > 0.01 ? [[entry.textContent.trim(), \`\${gap.toFixed(3)}em after its number, not 1em\`]] : [],
      ...[entry, entry.querySelector('a')].filter(el => Math.abs(leading(el) - want) > 0.01)
        .map(el => [entry.textContent.trim(), \`line height \${leading(el).toFixed(3)} on its \${el.localName}, not \${want}\`])];
  }) };
})()`;
const tocParts = { 'test-tocpart': [2.25, 2], 'test-tocpart-tocloft': [1.5, 1], 'test-tocpart-report': [2.25, 1],
  'test-report': [2.25, 1], 'test-tocloft': [2.25, 1] };

// Space above a tabular in the text, as above a paragraph in its place
// (css/tex8web.css): after a paragraph, a table, or a footnote beside the
// text. Failures: [table id, gap, gap above the paragraph]
const tablesSpaced = `(() => {
  const divs = [...document.querySelectorAll('div.tabular')].filter(d => !d.closest('td, figure'));
  const wrong = divs.flatMap(d => {
    const p = document.createElement('p');
    p.textContent = 'x';
    d.before(p);
    d.hidden = true;
    const want = getComputedStyle(p).marginTop;
    p.remove();
    d.hidden = false;
    const got = getComputedStyle(d).marginTop;
    return got === want ? [] : [[d.querySelector('table').id, got, want]];
  });
  return { checked: divs.length, wrong };
})()`;

// a center, flushleft, flushright, or verbatim, and a paragraph or
// tabular after one, spaced as a list: \topsep, plus \parskip with
// \WebLikePDF, as \trivlist adds it. Also after a paragraph's footnote.
// Failures: [text, got, want]
const blocksSpaced = `(() => {
  const block = ':is(div.center, div.flushleft, div.flushright, pre.verbatim)';
  const spaced = [...document.querySelectorAll(':is(p, ' + block + ', :where(p, .tex8web-sidenote) + .tex8web-sidenote) + ' + block
    + ', ' + block + ' + :is(p, div.tabular)')];
  const space = document.documentElement.classList.contains('tex8web-like-pdf')
    ? 'calc(var(--tex8web-list-sep) + var(--tex8web-parskip))' : 'var(--tex8web-list-sep)';
  const wrong = spaced.flatMap(d => {
    const got = getComputedStyle(d).marginTop;
    const probe = document.createElement('div');
    probe.style.marginTop = space;
    d.before(probe);
    const want = getComputedStyle(probe).marginTop;
    probe.remove();
    return got === want ? [] : [[d.textContent.trim().slice(0, 30), got, want]];
  });
  return { checked: spaced.length, wrong };
})()`;

// algorithm2e's geometry, as in its PDF: a line number at the right
// 1.2em + \skiptext - \algomargin from the algorithm's right edge
// (\algocf@printnl), and a one-line caption of plain, boxed, or plainruled
// centered over the algorithm less the 1.5em kept for numbers, and less
// \algomargin in boxed (\algocf@makecaption). Failures: [id, what is wrong]
const algorithms = `(() => {
  const wrong = [];
  let checked = 0;
  for (const figure of document.querySelectorAll('figure.tex8web-a2e')) {
    const style = getComputedStyle(figure), em = parseFloat(style.fontSize);
    const length = name => parseFloat(style.getPropertyValue('--tex8web-a2e-' + name)) * em;
    const box = figure.getBoundingClientRect();
    for (const number of figure.querySelectorAll('.tex8web-a2e-nl-right')) {
      checked++;
      const gap = box.right - number.getBoundingClientRect().right;
      const want = 1.2 * em + length('text') - length('margin');
      if (Math.abs(gap - want) > 0.5) wrong.push([figure.id, 'a number ' + gap.toFixed(1) + 'px from the right, not ' + want.toFixed(1)]);
    }
    const centered = figure.matches('.tex8web-a2e-plain, .tex8web-a2e-boxed, .tex8web-a2e-plainruled');
    if (centered) {
      checked++;
      const range = document.createRange();
      range.selectNodeContents(figure.querySelector(':scope > figcaption'));
      const text = range.getBoundingClientRect();
      const width = box.width - 1.5 * em - (figure.matches('.tex8web-a2e-boxed') ? length('margin') : 0);
      const shift = (text.left + text.right) / 2 - box.left - width / 2;
      if (Math.abs(shift) > 0.5) wrong.push([figure.id, 'the caption ' + shift.toFixed(1) + 'px off center']);
    }
  }
  return { checked, wrong };
})()`;

// The rest of each \hfill outside the table of contents (text.hfill), as
// in the PDF: at the right of its block, inside it, and starting at the
// left when it takes more than a line. The block is the line, paragraph,
// heading, caption, or algorithmicx line (a separate div). The line's
// first letter, picture, or formula must be at the left, past the
// first-line indent.
// Failures: [the rest's first words, what is wrong]
const filled = `(() => {
  const wrong = [];
  // a letter's box, and the text nodes an element shows outside its math
  const letter = (node, i) => {
    const range = document.createRange();
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    return range.getBoundingClientRect();
  };
  const shown = el => {
    const nodes = [];
    for (const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); walk.nextNode();) {
      const node = walk.currentNode;
      if (/\\S/.test(node.data) && !node.parentElement.closest('mjx-container, .tex8web-permalink')) nodes.push(node);
    }
    return nodes;
  };
  // (whether what a node is in is positioned out of the block's flow)
  const outOfFlow = (node, block) => {
    for (let el = node.parentElement; el && el !== block; el = el.parentElement) {
      if (getComputedStyle(el).position === 'absolute') return true;
    }
    return false;
  };
  const floats = [...document.querySelectorAll('.tex8web-hfill')].filter(rest => !rest.closest('.tableofcontents'));
  for (const rest of floats) {
    const block = rest.parentElement.closest('.tex8web-hfill-line, p, h1, h2, h3, h4, h5, h6, .caption, .algorithmic > * > :last-child');
    const name = rest.textContent.replace(/\\s+/g, ' ').trim().slice(0, 30);
    if (!block) {
      wrong.push([name, 'in no paragraph, heading, or caption']);
      continue;
    }
    const style = getComputedStyle(block), box = block.getBoundingClientRect(), at = rest.getBoundingClientRect();
    const left = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    const right = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
    if (Math.abs(at.right - right) > 0.5) wrong.push([name, 'not at the right']);
    if (at.bottom > box.bottom + 0.5) wrong.push([name, 'below its block']);
    // (more than a line: its first and last letters a line apart)
    const text = shown(rest), last = text.at(-1);
    if (text.length && letter(last, last.data.trimEnd().length - 1).top - letter(text[0], text[0].data.search(/\\S/)).top
        > parseFloat(style.fontSize) && Math.abs(at.left - left) > 0.5) {
      wrong.push([name, 'its lines not at the left']);
    }
    // (what the line shows first, in its flow: not a line number set in the
    // margin, as algorithm2e's are; the space of a ~ counts)
    const first = [...block.querySelectorAll('img, mjx-container, .tex8web-nbsp'), ...shown(block)]
      .filter(node => !node.parentElement.closest('mjx-container') && !outOfFlow(node, block)
        && node.compareDocumentPosition(rest) & Node.DOCUMENT_POSITION_FOLLOWING)
      .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
      .map(node => node.nodeType === Node.TEXT_NODE ? letter(node, node.data.search(/\\S/)) : node.getBoundingClientRect())[0];
    if (first && Math.abs(first.left - left - parseFloat(style.textIndent)) > 0.5) {
      wrong.push([name, 'its line starts ' + (first.left - left).toFixed(1) + 'px in']);
    }
  }
  return { checked: floats.length, wrong };
})()`;

// Each list label on the baseline of its text's first line, as in LaTeX,
// or at the top beside a display that starts the text. Each baseline is
// found with a zero-size inline-block, put in the label and at the start
// of the text's first line, past blocks of no height. The blocks are
// removed again before the screens. Failures: [the text, what is wrong]
const labeled = `(() => {
  const wrong = [];
  let checked = 0;
  // (past a table's columns, which hold no lines)
  const first = node => [...node.childNodes].find(n => n.nodeType === Node.TEXT_NODE ? n.data.trim()
    : n.nodeType === Node.ELEMENT_NODE && n.getBoundingClientRect().height > 0
      && !getComputedStyle(n).display.startsWith('table-column'));
  const block = n => n?.nodeType === Node.ELEMENT_NODE && !getComputedStyle(n).display.startsWith('inline');
  for (const item of document.querySelectorAll('.tex8web-list > *')) {
    const label = item.firstElementChild, text = item.lastElementChild;
    if (!item.checkVisibility() || !label.getBoundingClientRect().height) continue;
    let line = text, next;
    // (and into an inline that starts with a block, as MathJax's display,
    // but not into an inline block, whose lines are not the text's)
    while ((next = first(line)) && (block(next) || next.nodeType === Node.ELEMENT_NODE
      && getComputedStyle(next).display === 'inline' && block(first(next)))) line = next;
    checked++;
    const name = text.textContent.trim().replace(/\\s+/g, ' ').slice(0, 30);
    if (line.closest('mjx-container[display]')) {
      const below = label.getBoundingClientRect().top - text.getBoundingClientRect().top;
      if (Math.abs(below) > 0.5) wrong.push([name, 'the label ' + below.toFixed(1) + 'px below the top of a display']);
      continue;
    }
    const probes = [label, line].map(parent => {
      // (an element of no other kind, which no rule's selector counts)
      const probe = document.createElement('tex8web-probe');
      probe.style.cssText = 'display: inline-block; width: 0; height: 0';
      parent === label ? parent.append(probe) : parent.prepend(probe);
      return probe;
    });
    const [a, b] = probes.map(probe => probe.getBoundingClientRect().bottom);
    probes.forEach(probe => probe.remove());
    if (Math.abs(a - b) > 0.5) wrong.push([name, 'the label ' + Math.abs(a - b).toFixed(1) + 'px ' + (a > b ? 'below' : 'above') + ' its baseline']);
  }
  return { checked, wrong };
})()`;

// Each shown tie (text.lua) as wide as a space in its font, as in TeX,
// within 0.005em for rounding, measured in inline-blocks beside it, which
// are not justified. A copy of the tie between two letters in a box of no
// width must keep the letters on one line.
// Failures: [the text around the tie, what is wrong]
const ties = `(() => {
  const broken = span => {
    const box = document.createElement('tex8web-probe');
    box.style.cssText = 'display: block; width: 0';
    box.append('x', span.cloneNode(true), 'x');
    document.body.append(box);
    const [a, b] = [box.firstChild, box.lastChild].map(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect().top;
    });
    box.remove();
    return a !== b;
  };
  const spans = [...document.querySelectorAll('.tex8web-nbsp')].filter(span => span.getClientRects().length);
  const wrong = spans.flatMap(span => {
    const tie = span.cloneNode(true), space = document.createElement('tex8web-probe');
    space.textContent = ' ';
    // (in the font of a ~ that takes a font's classes, text.last_words)
    space.className = [...span.classList].filter(name => !name.startsWith('tex8web-')).join(' ');
    tie.style.display = 'inline-block';
    space.style.cssText = 'display: inline-block; white-space: pre';
    span.after(tie, space);
    const [a, b] = [tie, space].map(probe => probe.getBoundingClientRect().width);
    tie.remove();
    space.remove();
    const text = span.closest(':not(.tex8web-nbsp, .tex8web-nowrap)').textContent.replace(/\\s+/g, ' ').trim().slice(0, 30);
    const font = getComputedStyle(span).fontFamily.split(',')[0];
    return [
      ...Math.abs(a - b) > 0.005 * parseFloat(getComputedStyle(span).fontSize)
        ? [[text, \`\${a.toFixed(2)}px wide in \${font}, a space \${b.toFixed(2)}px\`]] : [],
      ...broken(span) ? [[text, 'a line breaks after it']] : [],
    ];
  });
  return { checked: spans.length, wrong };
})()`;

// Each run of text with three words or more has two words or more on its
// last line, and the last line of a run that text.last_words changed is
// not past its block. A formula's pieces between its breaks count as
// words. Left out: runs in table cells, minipages, multicols, subfigures,
// and margin notes; positioned or floated boxes; a run with an \\hspace,
// a fill box, or a picture; and one whose last two words are wider than
// 13.5em less the indent of the lists and quotes around it, end in a
// formula marked tex8web-wide, or hold more than 30 characters of text
// and boxes. The build leaves alone two words wider than 15em less that
// indent, and counts a character of text as 0.5em, more than most are. A
// run is counted as the build sees it: a paragraph, list item, or
// caption, or its part before or after a displayed formula or a line
// break. Failures: [the run's end, what is wrong]
const lastWords = `(() => {
  const SKIP = '.tex8web-toc, .tex8web-controls, pre, code, h1, h2, h3, h4, h5, h6, .tableofcontents, td, th, .multicolumn, .minipage, .tex8web-minipages, .tex8web-parbox, .tex8web-varwidth, .tex8web-subfloat, .tex8web-multicols, .marginnote';
  const ATOM = 'mjx-container, img, svg';
  const BREAK = 'mjx-container[display], br, div, table, ul, ol, dl, pre, figure, p, li, dd, dt, blockquote, aside, .tex8web-hfill-gap';
  // (a positioned or floated box is not in the line it sits in)
  const outside = e => { const cs = getComputedStyle(e); return /absolute|fixed/.test(cs.position) || cs.float !== 'none'; };
  const blocks = [...document.querySelectorAll('main :is(p, li, dd, dt, figcaption, td, th, div, blockquote, aside)')]
    .filter(b => !b.closest(SKIP) && !outside(b) && b.getClientRects().length);
  // a block's runs: [nodes, exempt], the nodes text nodes and formulas whole
  const runs = b => {
    const out = [[[], false]];
    const walk = n => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out.at(-1)[0].push(c);
        else if (c.nodeType !== 1 || c.matches('.tex8web-label, .tex8web-qed, .marginnote') || outside(c)) continue;
        else if (c.matches('.tex8web-hspace, .tex8web-fillbox, img, svg')) out.at(-1)[1] = true;
        else if (c.matches(BREAK)) out.push([[], false]);
        else if (c.matches(ATOM)) out.at(-1)[0].push(c);
        else if (c.matches('code') || c.closest('code')) out.at(-1)[0].push(c);
        else walk(c);
      }
    };
    walk(b);
    return out.filter(([r]) => r.some(u => u.nodeType === 1 || /\\S/.test(u.data)));
  };
  const words = us => us.map(u => u.nodeType === 1 ? 'X' : u.data).join('').split(/[ \\t\\n\\r\\f]+/).filter(Boolean).length;
  const range = document.createRange();
  const lines = (us, lh) => {
    const rects = [];
    for (const u of us) {
      if (u.nodeType === 1) rects.push(...u.getClientRects());
      else { range.selectNodeContents(u); rects.push(...range.getClientRects()); }
    }
    const ls = [];
    for (const q of rects.sort((x, y) => x.top - y.top)) {
      if (q.width < 0.5) continue;
      const c = (q.top + q.bottom) / 2;
      const l = ls.find(l => Math.abs(l.c - c) < lh * 0.4);
      if (l) l.right = Math.max(l.right, q.right);
      else ls.push({ c, right: q.right });
    }
    return ls.sort((x, y) => x.c - y.c);
  };
  // words on a run's last line, counted from its end; 2 means two or more
  const lastLineWords = us => {
    let top = null, bottom = null, words = 0, inWord = false;
    const same = q => q.bottom > top + 2 && q.top < bottom - 2;
    const at = q => {
      if (top === null) { top = q.top; bottom = q.bottom; return true; }
      return same(q);
    };
    for (let k = us.length - 1; k >= 0; k--) {
      const u = us[k];
      if (u.nodeType === 1) {
        // (a formula broken over lines has a box on each)
        const q = [...u.getClientRects()].filter(q => q.width >= 0.5).at(-1);
        if (!q) continue;
        if (!at(q)) return words;
        if (!inWord) { words++; inWord = true; }
        for (const br of u.querySelectorAll('mjx-break')) {
          const b = br.getBoundingClientRect();
          if (b.height && same(b)) words++;
        }
        if (words > 1) return 2;
        continue;
      }
      for (let i = u.data.length - 1; i >= 0; i--) {
        const space = /\\s/.test(u.data[i]);
        range.setStart(u, i); range.setEnd(u, i + 1);
        const q = range.getClientRects()[0];
        if (q && q.width >= 0.5 && !at(q)) return words;
        if (space) inWord = false;
        else if (!inWord) { words++; inWord = true; }
        if (words > 1) return 2;
      }
    }
    return 0;
  };
  // the width of the run's last two words, as one line, in px, and the
  // number of their characters of text, or Infinity with a picture
  const pairWidth = us => {
    let w = 0, state = 0, chars = 0;
    for (let k = us.length - 1; k >= 0 && state < 4; k--) {
      const u = us[k];
      if (u.nodeType === 1) {
        if (u.localName !== 'mjx-container') chars += u.textContent.trim() ? [...u.textContent].length : Infinity;
        // (a formula's pieces between its breaks are words)
        const pieces = [[]];
        for (const c of u.querySelector('mjx-math')?.children || [u]) {
          if (c.localName === 'mjx-break') pieces.push([]);
          else pieces.at(-1).push(c);
        }
        for (let p = pieces.length - 1; p >= 0 && state < 4; p--) {
          if (state === 0 || state === 2) state++;
          w += pieces[p].reduce((sum, c) => sum + c.getBoundingClientRect().width, 0);
          if (p > 0 && (state === 1 || state === 3)) state++;
        }
        continue;
      }
      for (let i = u.data.length - 1; i >= 0 && state < 4; i--) {
        const space = /[ \\t\\n\\r\\f]/.test(u.data[i]);
        if (space ? state === 1 || state === 3 : state === 0 || state === 2) state++;
        if (state === 4) break;
        if (!space && state) { range.setStart(u, i); range.setEnd(u, i + 1); w += range.getBoundingClientRect().width; chars++; }
      }
    }
    return [w, chars];
  };
  const em = parseFloat(getComputedStyle(document.body).fontSize);
  // (the room is less the indent of the lists and quotes around the run)
  const main = document.querySelector('main');
  const left = main.getBoundingClientRect().left + parseFloat(getComputedStyle(main).paddingLeft);
  let checked = 0;
  const wrong = [];
  for (const b of blocks) {
    const cs = getComputedStyle(b);
    const lh = parseFloat(cs.lineHeight) || 20;
    const edge = b.getBoundingClientRect().right - parseFloat(cs.paddingRight);
    for (const [us, exempt] of runs(b)) {
      if (exempt || words(us) < 3) continue;
      checked++;
      const ls = lines(us, lh);
      const text = us.map(u => u.nodeType === 3 ? u.data : '$').join('').replace(/\\s+/g, ' ').trim();
      const name = text.slice(-40);
      // (the last line of a run the build changed)
      const marked = us.some(u => (u.nodeType === 1 ? u : u.parentElement).closest('.tex8web-last'));
      if (marked && ls.length && ls.at(-1).right > edge + 1) wrong.push([name, \`past its block by \${(ls.at(-1).right - edge).toFixed(1)}px\`]);
      if (ls.length < 2) continue;
      if (lastLineWords(us) === 1) {
        const [w, chars] = pairWidth(us);
        const wide = us.at(-1).nodeType === 1 && us.at(-1).hasAttribute('tex8web-wide');
        const indent = Math.max(0, b.getBoundingClientRect().left + parseFloat(cs.paddingLeft) - left);
        // (more than 30 characters of text, as the build)
        if (!wide && chars <= 30 && w <= 13.5 * em - indent) wrong.push([name, \`one word on its last line (the two \${(w / em).toFixed(1)}em)\`]);
      }
    }
  }
  return { checked, wrong };
})()`;

// The weight and style of each TS1 symbol's span, of a class such as
// ts1-lmbx10-, against the text's span of the same font, ec-lmbx-10. A
// magnified font's classes end in its magnification, as ts1-lmbx10-x-x-109
// and ec-lmbx-10x-x-109 in an 11pt document. In bold or italic text the
// PDF draws the symbol bold or italic too.
const symbolFaces = `(() => {
  const face = el => getComputedStyle(el).fontWeight + ' ' + getComputedStyle(el).fontStyle;
  const pairs = [...document.querySelectorAll('span[class^="ts1-"]')].flatMap(span => {
    const [, name, size, mag = ''] = span.className.match(/^ts1-(.*\\D)(\\d+)-(x-x-\\d+)?$/) ?? [];
    const text = name && document.querySelector(\`span.ec-\${name}-\${size}\${mag}\`);
    return text ? [[span, text]] : [];
  });
  return { checked: pairs.length, wrong: pairs.filter(([span, text]) => face(span) !== face(text))
    .map(([span, text]) => [span.className, face(span), face(text)]) };
})()`;

// The face of each marker word, as the PDF draws it: b for bold (a weight
// of 600 or more), i for italic, o for oblique, and c for small caps, in
// that order, and '' for regular upright. Every text node that holds the
// word is checked. The faces are those of the fonts in the PDF, named in
// the fixture's comment. The page's text family must also have a loaded
// face of that weight and style (an italic one for oblique), so that a
// face the page does not ship, shown synthesized, fails. The faces of
// thin spaces (assets.lua) cover only U+2009 and U+202F and are not
// counted. A marker that is not a word, as '<', is the whole text of the
// nodes that hold it. Failures: [word, got, want]
const markedFace = want => `(async () => {
  await document.fonts.ready;
  const want = ${JSON.stringify(want)}, wrong = [], nodes = [];
  const unquote = family => family.trim().replace(/^["']|["']$/g, '');
  const faces = [...document.fonts].filter(face => face.unicodeRange === 'U+0-10FFFF');
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const [word, face] of Object.entries(want)) {
    const holders = nodes.filter(node => /^\\w/.test(word) ? new RegExp('\\\\b' + word + '\\\\b').test(node.data)
      : node.data.trim() === word);
    if (!holders.length) wrong.push([word, 'not found', face]);
    for (const node of holders) {
      const style = getComputedStyle(node.parentElement);
      const got = (parseInt(style.fontWeight) >= 600 ? 'b' : '') + (style.fontStyle === 'italic' ? 'i' : '') +
        (style.fontStyle.startsWith('oblique') ? 'o' : '') + (style.fontVariantCaps === 'small-caps' ? 'c' : '');
      if (got !== face) wrong.push([word, got || 'regular', face || 'regular']);
      const family = style.fontFamily.split(',').map(unquote)
        .find(name => faces.some(f => unquote(f.family) === name));
      const bold = /b/.test(face), sloped = /[io]/.test(face);
      if (family && !faces.some(f => unquote(f.family) === family && f.status === 'loaded'
          && (f.weight === 'bold' || parseInt(f.weight) >= 600) === bold && (f.style !== 'normal') === sloped)) {
        wrong.push([word, 'no loaded face of ' + family, face || 'regular']);
      }
    }
  }
  return wrong;
})()`;
// test-weightname-newtx: newtxtext's ntx-*, ntxth-Italic for \\textsl,
// and the Berry names rm-qhvb and txbtt for bold sans and typewriter.
// The page's face is the one NFSS loads the font for, and newtxtext's .fd
// files load ntxth-Italic for the shape sl, so nxslanted and nxtslanted
// are oblique, drawn in the family's italic face as in the PDF.
// test-weightname-newtxt1: the same in T1, with the theorem font
// ntxth-Italic; amsthm's theorem head is bold.
// test-weightname-baskervaldx: Baskervaldx-Bol, -Ita, -BolIta, and the
// -sc faces, also in a note (x-x-80), a theorem, and a link. amsthm sets
// a theorem's note in regular upright. test-weightname-families: the
// faces each marker's font is named for. test-weightname-xcharter:
// XCharter1TH-Italic and -BoldItalic in a theorem's body, and the small
// caps XCharter1-Roman-tosf-sc and XCharter-Roman-lf-sc.
// test-weightname-sourcesans: Source Sans 3 as its package sets the text.
// test-weightname-oml: \\textless and \\textgreater, which OT1 takes from
// the math italic fonts lmmi10 and lmmib10, upright as in the PDF, and
// bold in bold text.
// test-weightname-ptm: mathptmx's ptmrc7t, whose htf sets the
// lower-case letters in tex4ht's small-caps span: the capitals PTCAPS and
// PTNOTE are in the font's span, regular as in the PDF. ILCAPS and
// QXCAPS are the same in Latin Modern's IL2 and QX small caps, whose htf
// tex4ht finds by dropping the name's last characters.
// test-weightname-ptmcaps: the same font where no text of it is in lower
// case, so that the page holds no small-caps span of tex4ht's.
// test-weightname-schemes: the faces in Berry, kpfonts, and txfonts
// names, newtxtext's scl, and Plex's SmBld. tex4ht's t1x.htf gives
// txfonts' T1 slanted fonts font-style: italic, which the page keeps, so
// txtboldslanted is bi; the browser draws italic and oblique text in the
// same italic face. Bera Sans's .fd gives its oblique font as the shape
// it and substitutes it for sl, so bsslanted is i, and gives no small
// caps, so bsnosmall is regular in lower case, as in the PDF.
const markedFaces = {
  'test-weightname-newtx': { nxplain: '', nxbold: 'b', nxseries: 'b', nxsmall: 'c', nxitalic: 'i',
    nxbolditalic: 'bi', nxslanted: 'o', nxboldsmall: 'bc', nxitalicsmall: 'ic', nxsansbold: 'b', nxsans: '',
    nxttbold: 'b', nxtt: '', nxboldemph: 'bi', nxnotebold: 'b', nxnotesmall: 'c', nxheading: 'b',
    nxheademph: 'bi' },
  'test-weightname-newtxt1': { nxtplain: '', nxtbold: 'b', nxtsmall: 'c', nxtitalic: 'i', nxtslanted: 'o',
    Nxttheoremhead: 'b', nxtthbody: 'i', nxtthbold: 'bi' },
  'test-weightname-baskervaldx': { bvplain: '', bvbold: 'b', bvitalic: 'i', bvbolditalic: 'bi', bvslanted: 'i',
    bvsmall: 'c', bvitalicsmall: 'ic', bvboldsmall: 'bc', bvemph: 'i', bvboldemph: 'bi', bvnotebold: 'b',
    bvnoteitalic: 'i', bvnotebolditalic: 'bi', bvtheoremnote: '', bvtheorembody: 'i', bvtheorembold: 'bi',
    bvheading: 'b', bvlinkbold: 'b', Bvtheoremhead: 'b' },
  'test-weightname-families': { laplain: '', labold: 'b', laitalic: 'i', labolditalic: 'bi', fibold: 'b',
    fiitalic: 'i', fisemibold: 'b', fisemibolditalic: 'bi', fiextrabolditalic: 'bi', fiheavy: 'b', filight: '',
    ssbolditalic: 'bi', sssemibold: 'b', sssemibolditalic: 'bi', ssblackitalic: 'bi', ssblack: 'b', ssitalic: 'i',
    sssmall: 'c', scbold: 'b', scitalic: 'i', alblackitalic: 'bi', alextrabold: 'b', almediumitalic: 'i',
    alitalicsmall: 'ic', albold: 'b', rabold: 'b', plbold: 'b', plitalic: 'i', mwblackitalic: 'bi',
    mwlightitalic: 'i' },
  'test-weightname-xcharter': { xcplain: '', xcsmall: 'c', xclfsmall: 'c', xctheorembody: 'i', xctheorembold: 'bi',
    Xctheoremhead: 'b' },
  'test-weightname-sourcesans': { ssdefplain: '', ssdefbold: 'b', ssdefaultitalic: 'i', ssdefbolditalic: 'bi' },
  'test-weightname-oml': { '<': '', '>': 'b' },
  'test-weightname-ptm': { PTCAPS: '', ptlower: 'c', PTNOTE: '', ILCAPS: '', illower: 'c', QXCAPS: '',
    qxlower: 'c' },
  'test-weightname-ptmcaps': { PTONLY: '', PTLINK: '', PTAFTER: '' },
  'test-weightname-schemes': { nlsmall: 'c', hcplain: '', hcitalic: 'i', hcbold: 'b', hcbolditalic: 'bi',
    kpplain: '', kpbold: 'b', kpbolditalic: 'bi', kpslanted: 'o', kpotbold: 'b', txplain: '', txbolditalic: 'bi',
    txboldslanted: 'bo', txtbolditalic: 'bi', txtboldslanted: 'bi', pxsemibold: 'b', pxsemibolditalic: 'bi',
    bmplain: '', bmbold: 'b', bmboldslanted: 'bo', bsbold: 'b', bsslanted: 'i', bsnosmall: '' },
};

// Each \lefteqn (MathJax's \rlap: an mjx-mpadded around a block of no
// width) adds no width: its content is wider than its cell, or, outside an
// alignment, what follows it starts at the box. Its content starts at the
// box, ends before the equation numbers beside it, also those of a table
// around its own, and can be scrolled to in a display too wide for its
// column, which scrolls no more than an em past its last character. In an
// alignment, a box alone in its cell is at the edge of the
// cell that the column's alignment gives, as in the PDF: the right edge in
// eqnarray's first column, the left edge in its third. A table with
// numbers stays centered while the content of its boxes beside the numbers
// ends an em before them, as in the PDF. Checked with JavaScript off and
// on a phone. laps has the number of boxes on each page checked. Failures:
// [the box's text, what is wrong]
const lapped = `(() => {
  // (\\llap's box moves its content left, in an mjx-rbox, and a box of
  // \\vphantom or \\mathstrut holds an mjx-mphantom, which draws nothing)
  const boxes = [...document.querySelectorAll('mjx-mpadded')]
    .filter(box => !box.querySelector(':scope > mjx-block > :is(mjx-rbox, mjx-mphantom)'));
  const numbers = table => [...table.querySelectorAll(':scope > mjx-labels mjx-mtd')].map(label => {
    const number = document.createRange();
    number.selectNodeContents(label);
    return [label.textContent, number.getBoundingClientRect()];
  }).filter(([, n]) => n.width);
  const beside = (content, n) => n.top < content.bottom && content.top < n.bottom;
  const wrong = boxes.flatMap(box => {
    const text = box.textContent.slice(0, 20);
    const at = box.getBoundingClientRect(), content = box.firstElementChild.firstElementChild.getBoundingClientRect();
    const problems = [];
    if (Math.abs(content.left - at.left) > 0.5) problems.push(\`content at \${(content.left - at.left).toFixed(2)}px from the box\`);
    const cell = box.closest('mjx-mtd');
    if (cell?.textContent === box.textContent) {
      const rect = cell.getBoundingClientRect(), style = getComputedStyle(cell);
      const left = rect.left + parseFloat(style.paddingLeft), right = rect.right - parseFloat(style.paddingRight);
      const edge = /right|end/.test(style.textAlign) ? right : left;
      if (Math.abs(at.left - edge) > 0.5) problems.push(\`\${(at.left - edge).toFixed(2)}px from its cell's edge\`);
      // (the columns of a table as wide as the line, as in multline, are
      // not sized by their content)
      const full = box.closest('mjx-mtable').hasAttribute('data-width-includes-label');
      if (!full && content.width < right - left + 0.5) problems.push(\`its cell \${(right - left).toFixed(2)}px wide holds its content \${content.width.toFixed(2)}px wide\`);
    } else if (!cell) {
      // (past the group around the box, which only MathJax in a browser keeps)
      const group = box.parentElement.matches('mjx-texatom') && !box.nextElementSibling ? box.parentElement : box;
      const next = group.nextElementSibling?.getBoundingClientRect();
      if (!next || Math.abs(next.left - at.left) > 0.5) problems.push(next ? \`what follows at \${(next.left - at.left).toFixed(2)}px from the box\` : 'nothing after it');
    }
    for (let table = box.closest('mjx-mtable'); table; table = table.parentElement.closest('mjx-mtable')) {
      for (const [label, n] of numbers(table)) {
        if (beside(content, n) && content.right > n.left + 0.5) problems.push(\`runs \${(content.right - n.left).toFixed(2)}px under its number \${label}\`);
      }
    }
    const scroller = box.closest('mjx-container[display]');
    const end = scroller && content.right - scroller.getBoundingClientRect().left + scroller.scrollLeft;
    if (scroller && end > scroller.scrollWidth + 0.5) problems.push(\`ends \${(end - scroller.scrollWidth).toFixed(2)}px past where its display scrolls\`);
    if (scroller) {
      const left = scroller.getBoundingClientRect().left - scroller.scrollLeft;
      const last = Math.max(scroller.clientWidth, ...[...scroller.querySelectorAll('mjx-c')].map(c => c.getBoundingClientRect().right - left));
      const em = parseFloat(getComputedStyle(scroller).fontSize);
      if (scroller.scrollWidth > last + em) problems.push(\`its display scrolls \${(scroller.scrollWidth - last).toFixed(2)}px past its last character\`);
    }
    return problems.map(what => [text, what]);
  });
  for (const table of document.querySelectorAll('mjx-mtable:has(> mjx-labels):has(mjx-mpadded)')) {
    const rect = table.getBoundingClientRect(), inner = table.querySelector(':scope > mjx-table > mjx-itable').getBoundingClientRect();
    const shift = (inner.left + inner.right - rect.left - rect.right) / 2;
    const near = numbers(table), em = parseFloat(getComputedStyle(table).fontSize);
    const reach = Math.max(inner.right, ...boxes.filter(box => table.contains(box))
      .map(box => box.firstElementChild.firstElementChild.getBoundingClientRect())
      .filter(content => near.some(([, n]) => beside(content, n))).map(content => content.right));
    if (inner.left - shift >= rect.left && near.every(([, n]) => reach - shift < n.left - em) && Math.abs(shift) > 0.5) {
      wrong.push([table.textContent.slice(0, 20), \`its table \${shift.toFixed(2)}px from the center\`]);
    }
  }
  return { checked: boxes.length, wrong };
})()`;
const laps = { 'test-lefteqn': 18 };

// Each align and align* with two or more column pairs, set as amsmath sets
// it (amsmath.sty, \measure@ and \calc@shift@align): the free width of the
// line the display sits in, split equally between the left margin, each
// gap between pairs, and the right margin. The smallest gap is
// \minalignsep, 10pt at every font size, and a table with that gap is in
// the middle of its line. A numbered row that ends nearer its number than
// twice the number's width (amsmath counts the number twice in this test)
// makes the margin and the gaps the line less the row and its number,
// over the row's pairs plus one. When that is less than 10pt, the gaps
// are 10pt and the row and its number are in the middle. A row too wide
// for its number with gaps of 10pt and 0.5em on each side of the number
// has the number on a line of its own in the PDF, and leaves the spacing
// as it is. The margin is checked only in a table that fits its line with
// all its numbers beside their rows. A table wider than its line starts
// at the line's left edge, outside MathJax's padding of 2px, since
// amsmath clamps the shift at 0 (\ifdim\eqnshift@<\z@). The parts of an
// alignment split by an \intertext are set as one, from all their rows.
// An align with one pair, and an alignat, are in the middle of a line
// they fit, and aligned keeps gaps of 2em. Checked within 0.5px, also on
// a phone and in print. In
// the PDF of test-align-pair-spread.tex (pdflatex, pdftotext -bbox), the
// first display has a margin of 118.2pt on each side and gaps of 118.2pt,
// as (468pt - 113.36pt) / 3, and the number "(by 3)", 26.57pt wide, in a
// right margin of 39.23pt, makes margin and gap 30.37pt, as
// (468pt - 350.32pt - 26.57pt) / 3. Its rows wider than the line have a
// gap of 9.96bp, and the number "(by Lemma 4)" leaves gaps of 12.84bp,
// between 10pt and 2em. In the PDF of test-align-min-gap.tex
// (pdflatex, pdftotext -bbox), rows wider than the line, or as wide, have
// gaps of 9.96bp, 10pt, also in \small text, and in
// test-align-min-gap-11pt.tex the same rows have gaps of 9.96bp, 0.913em
// of 10.95pt. In the PDF of test-align-min-gap-0pt.tex, which sets
// \minalignsep to 0pt, the rows wider than the line have no gap between
// pairs, and in test-align-min-gap.tex two pairs wider than the line, with
// \minalignsep set to 0pt in a group around the display, have no gap
// between pairs, and the same rows after the group gaps of 9.96bp.
// pairSpreads has the numbers of tables spread and of tables left as they
// are, pairSizes the document's font size in pt, 10 when it is not
// listed, and pairSeps its \minalignsep in pt, 10 when it is not listed:
// \minalignsep is the body's font size times the separation over the
// size. pairLocalSeps has a \minalignsep in pt for an alignment, by its
// place among the alignments, that a setting in the document gives it in
// place of the preamble's. branches has, for each alignment in order, how
// its gap was set: free (from the free width) or floor (10pt), then for each
// numbered row that sets it: d (the line less the row and its number,
// over its pairs plus one), centered (the row and its number in the
// middle with gaps of 10pt), or unfit (the number on a line of its own).
// pairBranches pins that list on the wide page. Failures: [the table's
// text, what is wrong]
const pairSpread = (size = 10, separation = 10, local = {}) => `(() => {
  const body = parseFloat(getComputedStyle(document.body).fontSize), local = ${JSON.stringify(local)};
  const content = el => {
    const r = el.getBoundingClientRect(), style = getComputedStyle(el);
    return { left: r.left + parseFloat(style.paddingLeft), right: r.right - parseFloat(style.paddingRight) };
  };
  const inkBox = el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect();
  };
  const ink = el => inkBox(el).width;
  // (MathJax's cells added to fill a short row, mjx-mtd[extra], are left
  // out, as a spread made with such cells would change their count)
  const cells = row => [...row.children].filter(cell => cell.matches('mjx-mtd:not([extra])'));
  const tables = [...document.querySelectorAll('mjx-container[display] mjx-mtable[data-tex8web-env]')]
    .filter(table => !table.parentElement.closest('mjx-mtable'));
  const checked = [0, 0], wrong = [], groups = new Map(), branches = [];
  for (const table of tables) {
    const env = table.getAttribute('data-tex8web-env'), text = table.textContent.slice(0, 20);
    const container = table.closest('mjx-container'), line = content(container.parentElement);
    const width = line.right - line.left, em = parseFloat(getComputedStyle(container).fontSize);
    const rows = [...table.querySelectorAll(':scope > mjx-table > mjx-itable > *')];
    const columns = cells(rows.reduce((a, b) => cells(b).length > cells(a).length ? b : a)).map(content);
    const pairs = Math.ceil(columns.length / 2);
    const margin = columns[0].left - line.left, right = line.right - columns.at(-1).right;
    const gaps = () => columns.slice(1).filter((c, i) => i % 2).map((c, p) => [p + 2, c.left - columns[2 * p + 1].right]);
    if (/^alignat/.test(env) || /^align\\*?$/.test(env) && pairs === 1) {
      checked[1]++;
      if (columns.at(-1).right - columns[0].left < width && Math.abs(margin - right) > 0.5) wrong.push([text, \`its margins \${margin.toFixed(1)}px and \${right.toFixed(1)}px, not equal\`]);
      continue;
    }
    // aligned, alignedat, and split, which amsmath does not spread
    if (/^(aligned|alignedat|split)$/.test(env)) {
      checked[1]++;
      for (const [p, got] of gaps()) {
        if (/^aligned$/.test(env) && Math.abs(got - 2 * em) > 0.5) wrong.push([text, \`the gap before pair \${p} \${(got / em).toFixed(3)}em, not 2em\`]);
      }
      continue;
    }
    if (!/^align\\*?$/.test(env)) continue;
    checked[0]++;
    // the spread's lengths computed once, on the table, as lengths
    // (registered in tex8web.css), not pasted as text into each cell
    if (table.hasAttribute('data-tex8web-spread')) {
      const gap = getComputedStyle(table).getPropertyValue('--tex8web-pair-gap').trim();
      if (!/^[\\d.]+px$/.test(gap)) wrong.push([text, \`its gap not computed as a length: \${gap.slice(0, 40)}\`]);
      // the style no longer than 1000 characters for each numbered row,
      // and 2000 more: its size grows with the rows, not their square
      const numbers = table.querySelectorAll(':scope > mjx-labels > mjx-itable > mjx-mtr').length;
      const size = (table.getAttribute('style') || '').length;
      if (size > 1000 * numbers + 2000) wrong.push([text, \`its style \${size} characters long for \${numbers} numbered rows\`]);
    }
    // the parts of one alignment split by an \\intertext, which amsmath
    // sets as one
    const block = container.parentElement;
    let before = block.previousElementSibling;
    while (before?.matches('a.tex8web-eq-anchor')) before = before.previousElementSibling;
    const key = before?.matches('.tex8web-intertext') && groups.get(before.previousElementSibling) || block;
    groups.set(block, key);
    // the numbers, in order, of the numbered rows: MathJax's mjx-labels
    // has a cell for each mlabeledtr only
    const labels = [...table.querySelectorAll(':scope > mjx-labels > mjx-itable > mjx-mtr > mjx-mtd')];
    const numbered = rows.filter(row => row.matches('mjx-mlabeledtr'));
    const label = row => numbered.includes(row) && labels[numbered.indexOf(row)];
    (key.parts ||= []).push({ text, width, em, rows, columns, pairs, margin, gaps, line, label,
      number: row => label(row) ? ink(label(row)) : 0 });
  }
  for (const key of new Set(groups.values())) {
    const parts = key.parts, { width, em } = parts[0], min = body * (local[branches.length] ?? ${separation}) / ${size};
    const most = parts.reduce((a, b) => b.columns.length > a.columns.length ? b : a);
    const widths = most.columns.map(c => c.right - c.left), pairs = most.pairs;
    const sum = n => widths.slice(0, n).reduce((a, b) => a + b, 0);
    let gap = (width - sum(widths.length)) / (pairs + 1), left = gap, fits = true;
    let branch = gap < min ? 'floor' : 'free';
    if (gap < min) {
      gap = min;
      left = (width - sum(widths.length) - (pairs - 1) * min) / 2;
    }
    for (const part of parts) {
      for (const row of part.rows) {
        const number = part.number(row);
        if (!number) continue;
        // the row ends at its last field: a column's width, or the field's
        // own width in a left-aligned column
        const own = cells(row), last = own.findLastIndex(cell => ink(cell) > 0);
        const extent = sum(last) + (last % 2 ? ink(own[last]) : widths[last]);
        const n = Math.ceil((last + 1) / 2);
        if ((n - 1) * min + em + extent + number > width) {
          fits = false;
          branch += ' unfit';
          continue;
        }
        if (left + extent + (n - 1) * gap + 2 * number <= width) continue;
        const d = (width - extent - number) / (n + 1);
        if (d < min) {
          gap = min;
          left = (width - extent - number - (n - 1) * min) / 2;
          branch += ' centered';
        } else {
          left = Math.min(left, Math.max(0, d));
          gap = Math.min(gap, d);
          branch += ' d';
        }
      }
    }
    branches.push(branch);
    // each number at the line's right edge, inside MathJax's padding of
    // 2px, or 0.5em after a row that leaves no room for it
    for (const { text, rows, line, label, number } of parts) {
      for (const row of rows) {
        if (!number(row)) continue;
        const own = cells(row), end = inkBox(own[own.findLastIndex(cell => ink(cell) > 0)]).right;
        const want = Math.max(line.right - 2, end + 0.5 * em + number(row)), got = inkBox(label(row)).right;
        if (Math.abs(got - want) > 0.5) wrong.push([text, \`the number "\${label(row).textContent}" ending \${((got - want) / em).toFixed(3)}em from where it should\`]);
      }
    }
    for (const { text, margin, gaps } of parts) {
      for (const [p, got] of gaps()) {
        if (Math.abs(got - gap) > 0.5) wrong.push([text, \`the gap before pair \${p} \${(got / em).toFixed(3)}em, not \${(gap / em).toFixed(3)}em\`]);
      }
      if (fits && Math.abs(margin - Math.max(0, left)) > 0.5) {
        wrong.push([text, \`its left margin \${(margin / em).toFixed(3)}em, not \${(Math.max(0, left) / em).toFixed(3)}em\`]);
      }
    }
  }
  return { checked, wrong, branches };
})()`;
const pairSpreads = { 'test-align-pair-spread': [23, 3], 'test-align-phantom-spread': [4, 0], 'test-align-min-gap': [16, 0], 'test-align-min-gap-11pt': [6, 0], 'test-align-min-gap-0pt': [4, 0] };
const pairBranches = {
  'test-align-min-gap': ['floor', 'floor', 'floor', 'floor', 'floor', 'free d', 'floor', 'free', 'free d', 'free centered', 'free centered', 'floor', 'floor', 'floor', 'floor'],
  'test-align-min-gap-11pt': ['floor', 'floor', 'free d', 'floor', 'free d', 'free centered'],
};
const pairSizes = { 'test-align-min-gap-11pt': 10.95 };
const pairSeps = { 'test-align-min-gap-0pt': 0 };
const pairLocalSeps = { 'test-align-min-gap': { 13: 0 } };

// empheq displays (MathJax's empheq extension), whose delimiters MathJax
// sets in a column of their own: before the first column for a left
// delimiter, after the last for a right one, each in the first row with a
// phantom copy of the table. In the PDF (empheq.sty), a left delimiter is
// set before the first column of the first pair, and a right one after
// the last column of the last pair, so each delimiter is counted in its
// pair's width: an align of one pair, and an alignat, are in the middle
// of their line with their delimiters, and the pairs of an align of two
// or more are spread as amsmath spreads them (pairSpread above, with its
// numbered rows near their numbers). Here each delimiter's column is
// joined to the column beside it. Checked within 0.5px: each delimiter
// touching its column, the two columns of each pair touching, every
// column of an alignat touching the next, the margins of a block of one
// pair, or of an alignat, equal, the gaps and the left margin of a block
// of two or more pairs, and each number of an align at the line's right
// edge. In the PDF of test-empheq-spread.tex (pdflatex,
// pdftotext -bbox), the align* with a brace and two pairs has a left
// margin of 130.52pt, a gap of 130.51pt, and a right margin of 130.52pt,
// as (468pt - 76.45pt) / 3: the 206.96pt from the brace's left edge to
// the end of "h" holds the gap, and the 76.45pt of the pairs left holds
// the brace's 7.47pt; the brace touches "a" (209.99pt). empheqSpreads has
// the numbers of align and alignat tables checked. Failures: [the table's
// text, what is wrong]
const empheqSpread = `(() => {
  const content = el => {
    const r = el.getBoundingClientRect(), style = getComputedStyle(el);
    return { left: r.left + parseFloat(style.paddingLeft), right: r.right - parseFloat(style.paddingRight) };
  };
  // a delimiter's cell holds MathJax's phantom copy of the table, whose
  // boxes reach past the cell: its ink is its glyphs outside the phantom
  const delimiter = cell => !!cell?.querySelector('mjx-mphantom mjx-mtable');
  const inkBox = el => {
    if (delimiter(el)) {
      const boxes = [...el.querySelectorAll('mjx-c')].filter(c => !c.closest('mjx-mphantom'))
        .map(c => c.getBoundingClientRect()).filter(r => r.width > 0);
      if (!boxes.length) return { left: 0, right: 0, width: 0 };
      const left = Math.min(...boxes.map(r => r.left)), right = Math.max(...boxes.map(r => r.right));
      return { left, right, width: right - left };
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect();
  };
  const ink = el => inkBox(el).width;
  const cells = row => [...row.children].filter(cell => cell.matches('mjx-mtd:not([extra])'));
  const checked = [0, 0], wrong = [];
  for (const container of document.querySelectorAll('.mathjax-empheq > mjx-container[display]')) {
    const table = container.querySelector('mjx-mtable[data-tex8web-env]');
    if (!table) continue;
    const env = table.getAttribute('data-tex8web-env'), text = table.textContent.replace(/\\s+/g, ' ').slice(0, 20);
    if (!/^(align|alignat)\\*?$/.test(env)) continue;
    const alignat = /^alignat/.test(env);
    checked[alignat ? 1 : 0]++;
    const line = content(container.parentElement), width = line.right - line.left;
    // \minalignsep, 10pt, the body's font size in these 10pt documents
    const em = parseFloat(getComputedStyle(container).fontSize), min = parseFloat(getComputedStyle(document.body).fontSize);
    const rows = [...table.querySelectorAll(':scope > mjx-table > mjx-itable > *')];
    const first = cells(rows[0]);
    const lead = +delimiter(first[0]), trail = +(first.length > 1 && delimiter(first.at(-1)));
    const own = cells(rows.reduce((a, b) => cells(b).length > cells(a).length ? b : a)).map(content);
    const widths = own.map(c => c.right - c.left), sum = n => widths.slice(0, n).reduce((a, b) => a + b, 0);
    let columns = own;
    if (lead) {
      if (Math.abs(columns[1].left - columns[0].right) > 0.5) wrong.push([text, \`its left delimiter \${((columns[1].left - columns[0].right) / em).toFixed(3)}em from its column\`]);
      columns = [{ left: columns[0].left, right: columns[1].right }, ...columns.slice(2)];
    }
    if (trail) {
      const [a, b] = columns.slice(-2);
      if (Math.abs(b.left - a.right) > 0.5) wrong.push([text, \`its right delimiter \${((b.left - a.right) / em).toFixed(3)}em from its column\`]);
      columns = [...columns.slice(0, -2), { left: a.left, right: b.right }];
    }
    const pairs = Math.ceil(columns.length / 2);
    const margin = columns[0].left - line.left, end = line.right - columns.at(-1).right;
    if (alignat || pairs === 1) {
      if (columns.at(-1).right - columns[0].left < width && Math.abs(margin - end) > 0.5) wrong.push([text, \`its margins \${(margin / em).toFixed(3)}em and \${(end / em).toFixed(3)}em, not equal\`]);
    }
    // an alignat has no space between its columns, also between pairs
    for (let i = 1; i < columns.length; i++) {
      const d = columns[i].left - columns[i - 1].right;
      if ((alignat || i % 2) && Math.abs(d) > 0.5) wrong.push([text, \`its columns \${i} and \${i + 1} \${(d / em).toFixed(3)}em apart\`]);
    }
    if (alignat) continue;
    // the numbers, in order, of the numbered rows
    const labels = [...table.querySelectorAll(':scope > mjx-labels > mjx-itable > mjx-mtr > mjx-mtd')];
    const numbered = rows.filter(row => row.matches('mjx-mlabeledtr'));
    if (labels.length !== numbered.length) wrong.push([text, \`\${labels.length} numbers for \${numbered.length} numbered rows\`]);
    // a row's extent: to the end of its last column, or of its last field
    // in a left-aligned column (the second of a pair). A right delimiter
    // spans every row, in the first row's last cell, and empheq.sty sets
    // the numbers after it: each row then reaches to the delimiter's end
    const count = own.length - lead - trail;
    const leftAligned = i => i >= lead && (i - lead) % 2 === 1;
    const closing = trail && inkBox(first.at(-1));
    const extents = numbered.map((row, i) => {
      const label = labels[i], number = label ? ink(label) : 0;
      if (closing) return { label, number, extent: sum(own.length), n: Math.ceil(count / 2), ends: closing.right };
      const fields = cells(row), last = fields.findLastIndex(cell => ink(cell) > 0);
      const extent = sum(last) + (leftAligned(last) ? ink(fields[last]) : widths[last]);
      return { label, number, extent,
        n: Math.ceil((Math.max(0, Math.min(count - 1, last - lead)) + 1) / 2), ends: inkBox(fields[last]).right };
    });
    // no number over a right delimiter
    for (const { label } of extents) {
      if (closing && label && inkBox(label).left < closing.right - 0.5) wrong.push([text, \`the number "\${label.textContent}" over the right delimiter\`]);
    }
    // each number at the line's right edge, inside MathJax's padding of
    // 2px, or 0.5em after a row that leaves no room for it. (MathJax sets
    // the numbers of a table it leaves as it is in a column, each at the
    // column's left, as in a plain align: there the column is checked)
    const spread = table.hasAttribute('data-tex8web-spread');
    for (const { label, number, ends } of extents) {
      if (!label) continue;
      const want = Math.max(line.right - 2, ends + 0.5 * em + number);
      const got = spread ? inkBox(label).right : label.getBoundingClientRect().right;
      if (Math.abs(got - want) > 0.5) wrong.push([text, \`the number "\${label.textContent}" ending \${((got - want) / em).toFixed(3)}em from where it should\`]);
    }
    if (pairs < 2) continue;
    const W = sum(widths.length);
    let gap = (width - W) / (pairs + 1), left = gap, fits = true;
    if (gap < min) {
      gap = min;
      left = (width - W - (pairs - 1) * min) / 2;
    }
    for (const { number, extent, n } of extents) {
      if (!number) continue;
      if ((n - 1) * min + em + extent + number > width) {
        fits = false;
        continue;
      }
      if (left + extent + (n - 1) * gap + 2 * number <= width) continue;
      const d = (width - extent - number) / (n + 1);
      if (d < min) {
        gap = min;
        left = (width - extent - number - (n - 1) * min) / 2;
      } else {
        left = Math.min(left, Math.max(0, d));
        gap = Math.min(gap, d);
      }
    }
    for (let p = 1; p < pairs; p++) {
      const got = columns[2 * p].left - columns[2 * p - 1].right;
      if (Math.abs(got - gap) > 0.5) wrong.push([text, \`the gap before pair \${p + 1} \${(got / em).toFixed(3)}em, not \${(gap / em).toFixed(3)}em\`]);
    }
    if (fits && left > 0 && Math.abs(margin - left) > 0.5) wrong.push([text, \`its left margin \${(margin / em).toFixed(3)}em, not \${(left / em).toFixed(3)}em\`]);
  }
  return { checked, wrong };
})()`;
const empheqSpreads = { 'test-empheq-spread': [21, 1], 'test-subequations-plain': [2, 1] };
// empheq displays that scroll past their ink. MathJax's phantom copies
// of the table beside a delimiter reach past it, and css/tex8web.css
// clips them, so that they add no scroll width. The ink is rounded up,
// as scrollWidth is a whole number. Failures: [the display's text, the
// scroll width past its ink in px]
const empheqScroll = `[...document.querySelectorAll('.mathjax-empheq > mjx-container[display]')].map(math => {
  const end = math.getBoundingClientRect().left + math.clientLeft + math.clientWidth;
  const ink = Math.max(...[...math.querySelectorAll('mjx-c')].filter(c => !c.closest('mjx-mphantom'))
    .map(c => c.getBoundingClientRect().right)) + parseFloat(getComputedStyle(math).paddingRight);
  return [math.textContent.slice(0, 20), math.scrollWidth - math.clientWidth - Math.ceil(Math.max(0, ink - end))];
}).filter(([, over]) => over > 1)`;

// Latin Modern Math as in the PDF (js/tex8web.js, matchModernFont): the
// font of the first character of each formula given, and none of
// mathjax-modern's own calligraphic letters; the center of each accent but
// those built from pieces, from its base's left edge, in ems, as placed by
// MathJax with New Computer Modern's skews; the paragraph of a √ in text,
// one line, in px, as tall as a line of text, the gap below a text √ over a
// fraction bar, at most as given, and the drop of a text √'s subscript;
// each inline formula given as wide as in the PDF (TeX's \wd of its box, in
// ems); ⋮ and ⋱, each one dot drawn with two text shadows, in a box as high
// as in the PDF; the ( of the two inline formulas before the last four, as
// high as in the PDF; the delimiters of the inline formula before those,
// each built from pieces, with their heights in ems; each glyph of a
// delimiter or large operator from cmex's sizes, with its height
// and width in ems; and the bars of the last four inline formulas, those
// taller than a glyph built from pieces, with their heights and widths in
// ems.
// Failures: [what, got, want]
const modernFont = want => `(() => {
  const want = ${JSON.stringify(want)}, wrong = [], em = el => parseFloat(getComputedStyle(el).fontSize);
  const off = (got, value) => Math.abs(got - value) > 0.01;
  const formulas = [...document.querySelectorAll('mjx-container:not([display])')];
  want.fonts.forEach((font, i) => {
    const c = formulas[i]?.querySelector('mjx-c');
    if (!c?.classList.contains(font)) wrong.push([\`formula \${i + 1}\`, c?.className, font]);
  });
  const own = document.querySelectorAll('mjx-c.MM-C, mjx-c.MM-CB').length;
  if (own) wrong.push(["mathjax-modern's calligraphic letters", own, 0]);
  const accents = [...document.querySelectorAll('mjx-mover')].filter(m => !m.querySelector('mjx-over mjx-stretchy-h')).map(m => {
    const base = m.querySelector('mjx-base').getBoundingClientRect(), accent = m.querySelector('mjx-over mjx-c').getBoundingClientRect();
    return [m.textContent, ((accent.left + accent.right) / 2 - base.left) / em(m)];
  });
  if (accents.length !== want.accents.length) wrong.push(['accents', accents.length, want.accents.length]);
  accents.forEach(([text, got], i) => { if (off(got, want.accents[i])) wrong.push([text, got.toFixed(3), want.accents[i]]); });
  for (const [i, value] of want.widths) {
    const got = formulas[i] && formulas[i].getBoundingClientRect().width / em(formulas[i]);
    if (!formulas[i] || off(got, value)) wrong.push([\`formula \${i + 1}\`, got?.toFixed(3), value]);
  }
  const dots = [...document.querySelectorAll('mjx-c.mjx-c22EE, mjx-c.mjx-c22F1')];
  if (dots.length !== 3) wrong.push(['⋮ and ⋱', dots.length, 3]);
  for (const c of dots) {
    const shadows = getComputedStyle(c).textShadow.split(/,(?![^(]*\\))/).length;
    if (shadows !== 2) wrong.push([c.className + ' shadows', shadows, 2]);
    const height = c.getBoundingClientRect().height / em(c);
    if (off(height, want.dots)) wrong.push([c.className + ' height', height.toFixed(3), want.dots]);
  }
  // (a bar is an mjx-mo, or its mjx-c where prerendering left no mjx-mo)
  const bars = formulas.slice(-4).flatMap(m => [...m.querySelectorAll('mjx-mo, mjx-c')]
    .filter(el => /^[|‖∣∥]+$/.test(el.textContent.replace(/\\s/g, '')) && !el.parentElement.closest('mjx-mo'))
    .map(el => {
      const box = el.querySelector('mjx-stretchy-v') ?? (el.matches('mjx-mo') ? el.querySelector('mjx-c') : el);
      return [box.matches('mjx-stretchy-v'), el.getBoundingClientRect().height / em(m), box.getBoundingClientRect().width / em(m)];
    }));
  if (bars.length !== want.bars.length) wrong.push(['bars', bars.length, want.bars.length]);
  bars.forEach(([built, height, width], i) => {
    const [tall, wide] = want.bars[i];
    if (built !== tall > 1.01) wrong.push([\`bar \${i + 1}\`, built ? 'built' : 'a glyph', built ? 'a glyph' : 'built']);
    if (off(height, tall)) wrong.push([\`bar \${i + 1}'s height\`, height.toFixed(3), tall]);
    if (off(width, wide)) wrong.push([\`bar \${i + 1}'s width\`, width.toFixed(3), wide]);
  });
  const surd = document.querySelector('mjx-mtext mjx-c.mjx-c221A')?.closest('p'), line = surd?.cloneNode();
  if (line) {
    line.textContent = 'Text';
    surd.after(line);
  }
  if (!surd || Math.abs(surd.offsetHeight - line.offsetHeight) > 0.5) wrong.push(["the text √'s line", surd?.offsetHeight, line?.offsetHeight]);
  line?.remove();
  const surds = [...document.querySelectorAll('mjx-mtext mjx-c.mjx-c221A')];
  const over = surds.find(c => c.closest('mjx-mfrac')), base = surds.find(c => c.closest('mjx-mtext').nextElementSibling);
  if (over) {
    const gap = (over.closest('mjx-mfrac').querySelector('mjx-line').getBoundingClientRect().top - over.getBoundingClientRect().bottom) / em(over);
    if (gap < 0 || gap > want.surd[0]) wrong.push(['the gap below a text √ over a fraction bar', gap.toFixed(3), \`0 to \${want.surd[0]}\`]);
  } else wrong.push(['a text √ over a fraction bar', 'none', 'one']);
  if (base) {
    const math = base.closest('mjx-math'), script = base.closest('mjx-mtext').nextElementSibling, mark = document.createElement('span');
    mark.style.cssText = 'display: inline-block; width: 0; height: 0';
    math.append(mark);
    const drop = ((script.matches('mjx-c') ? script : script.querySelector('mjx-c')).getBoundingClientRect().bottom
      - mark.getBoundingClientRect().bottom) / em(math);
    mark.remove();
    if (off(drop, want.surd[1])) wrong.push(["a text √'s subscript, below the baseline", drop.toFixed(3), want.surd[1]]);
  } else wrong.push(['a text √ with a subscript', 'none', 'one']);
  const parens = formulas.slice(-6, -4).map(m => m.querySelector('mjx-c.mjx-c28'));
  parens.forEach((c, i) => {
    const got = c && c.getBoundingClientRect().height / em(c);
    if (!c || off(got, want.parens[i])) wrong.push([\`( \${i + 1}\`, got?.toFixed(3), want.parens[i]]);
  });
  const sized = [...document.querySelectorAll('mjx-c.LM-SO, mjx-c.LM-LO, mjx-c.LM-S3, mjx-c.LM-S4')]
    .filter(c => !c.closest('mjx-stretchy-h, mjx-stretchy-v') && !/[ˆ˜]/.test(c.textContent))
    .map(c => [c.textContent, c.getBoundingClientRect().height / em(c), c.getBoundingClientRect().width / em(c)]);
  if (sized.length !== want.cmex.length) wrong.push(["cmex's sizes", sized.length, want.cmex.length]);
  sized.forEach(([text, tall, wide], i) => {
    const [height, width] = want.cmex[i] ?? [];
    if (off(tall, height)) wrong.push([\`\${text} \${i + 1}'s height\`, tall.toFixed(3), height]);
    if (off(wide, width)) wrong.push([\`\${text} \${i + 1}'s width\`, wide.toFixed(3), width]);
  });
  const built = formulas.at(-7)?.querySelectorAll('mjx-mo') ?? [];
  if (built.length !== want.built.length) wrong.push(['delimiters built from pieces', built.length, want.built.length]);
  [...built].forEach((mo, i) => {
    const got = mo.getBoundingClientRect().height / em(mo);
    if (!mo.querySelector('mjx-stretchy-v')) wrong.push([\`delimiter \${i + 1}\`, 'a glyph', 'built']);
    if (off(got, want.built[i])) wrong.push([\`delimiter \${i + 1}'s height\`, got.toFixed(3), want.built[i]]);
  });
  return wrong;
})()`;
const modernFonts = {
  'test-mathfont': {
    // (of the first three inline formulas: \mathbb{R}, \mathcal{A}, and
    // its bold)
    fonts: ['NCM-DS', 'LM-C', 'LM-CB'],
    // (as MathJax places \hat a, \hat x, \vec a, \hat A, \hat over
    // \mathsf A, \mathtt E, \mathfrak A, \mathbb A, and a bold sans-serif
    // Σ, \widehat{ab}, \widetilde{xyz}, and \bar y, measured on the
    // page: TeX's rule differs)
    accents: [0.286, 0.328, 0.286, 0.55, 0.334, 0.263, 0.443, 0.347, 0.396, 0.479, 0.803, 0.330],
    // (the four inline formulas of dots, and \overrightarrow{AB} and
    // \overleftarrow{AB}, each by its index: TeX's, with B's italic
    // correction)
    widths: [[16, 4.267], [17, 4.569], [18, 3.322], [19, 4.569], [26, 1.559], [27, 1.559]],
    // (below a text √: the most gap to a fraction bar, where TeX's is
    // 0.034 and the page's 0.06 to 0.084 by where the line falls on the
    // pixels, and the drop of its subscript, measured on the page, where
    // TeX's is 0.26)
    surd: [0.1, 0.234],
    // (the height of \vdots's and \ddots's boxes, which have no depth)
    dots: 1.506,
    // (each bar's height and width: of \bigm|, \| around a fraction,
    // \Bigl\| and \Bigr\|, and \lVert and \rVert. The heights are
    // measured on the page, where TeX's are 1.2, 1.2, 1.8, and 1em; the
    // widths are TeX's, cmex's built bars and cmsy's ‖)
    bars: [[1.229, .333], [1.205, .556], [1.205, .556], [1.829, .556], [1.829, .556], [1, .5], [1, .5]],
    // (of \left( around an inline fraction and of a two-row pmatrix: TeX's
    // \ht plus \dp)
    parens: [1.2, 2.4],
    // (of \big\uparrow, \Big\Downarrow, and \Big\lgroup, measured on
    // the page, where TeX's are 1.2, 1.8, and 1.8)
    built: [1.189, 1.789, 1.789],
    // (each glyph of a delimiter or large operator from cmex's
    // sizes, in the page's order: \Bigg[, \Bigl( and \Bigr), \Bigg], the
    // display ∫, the cases' {, and ( and ) around an inline fraction and a
    // two-row pmatrix; cmex's heights and widths, the ∫'s with its italic
    // correction, which TeX's box has without a subscript)
    cmex: [[2.999, .583], [1.799, .597], [1.799, .597], [2.999, .583], [2.222, 1.0], [2.999, .806],
      [1.199, .458], [1.199, .458], [2.399, .736], [2.399, .736]],
  },
};

// The space after a character in inline formulas, in ems of the formula,
// as TeX sets it: each [formula, character, space], for the formula's
// first such character, measured to the next character's box, or to the
// formula's right edge after its last. Function application (U+2061), of
// no width, is skipped. Failures: [what, got, want]
const mathGap = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container:not([display])')];
  const glyphs = math => [...math.querySelectorAll('mjx-c')]
    .filter(c => !c.closest('mjx-assistive-mml') && !c.parentElement.closest('mjx-c'))
    .map(c => [String.fromCodePoint(parseInt([...c.classList].find(n => /^mjx-c[0-9A-F]+$/.test(n)).slice(5), 16)), c])
    .filter(([char]) => char !== '\\u2061');
  for (const [i, char, space] of ${JSON.stringify(want)}) {
    const math = formulas[i], found = math ? glyphs(math) : [], k = found.findIndex(([c]) => c === char);
    if (k < 0) { wrong.push([\`formula \${i + 1}\`, 'no ' + char, char]); continue; }
    const right = found[k][1].getBoundingClientRect().right;
    const next = found[k + 1] ? found[k + 1][1].getBoundingClientRect().left : math.getBoundingClientRect().right;
    const got = (next - right) / parseFloat(getComputedStyle(math).fontSize);
    if (Math.abs(got - space) > 0.01) wrong.push([\`formula \${i + 1}: the space after \${char}\`, got.toFixed(3), space]);
  }
  return wrong;
})()`;
// A raised box in a formula: each [formula, character, raise], for the
// formula's first two such characters, the first raised and the second not,
// at one size and with no depth: how far the first is above the second, in
// the font size of the raised character. Failures: [what, got, want]
const mathRaise = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container:not([display])')];
  for (const [i, char, raise] of ${JSON.stringify(want)}) {
    const math = formulas[i];
    const found = math ? [...math.querySelectorAll('mjx-c')].filter(c => !c.closest('mjx-assistive-mml')
      && String.fromCodePoint(parseInt([...c.classList].find(n => /^mjx-c[0-9A-F]+$/.test(n)).slice(5), 16)) === char) : [];
    if (found.length < 2) { wrong.push([\`formula \${i + 1}\`, \`\${found.length} \${char}\`, 2]); continue; }
    const [up, at] = found.map(c => c.getBoundingClientRect().bottom);
    const got = (at - up) / parseFloat(getComputedStyle(found[0]).fontSize);
    if (Math.abs(got - raise) > 0.02) wrong.push([\`formula \${i + 1}: the raise of \${char}\`, got.toFixed(3), raise]);
  }
  return wrong;
})()`;
const mathRaises = {
  // \raisebox in a script by 1ex, in a second script by 1em, and in \text
  // after \tiny by 1ex. The PDF raises each box by the length in the text
  // font at the size of the box's text, read with tftopl: 1ex of cmr10 is
  // 0.4306 of its size, 1em of cmr10 is 1, and 1ex of cmr5 is 0.4306.
  // pdftotext -bbox of the fixture's PDF gives raises of 4.29pt and 9.96pt
  // for the text at 10pt, and 2.145pt, 0.429 of the size, for the text at
  // 5pt. After \tiny, 1em is cmr5's quad, 1.361 of its size, where the
  // page's font has 1, so that case is not checked. A length written +1ex
  // is read as 1ex.
  'test-textensure': [[35, 'a', 0.431], [36, 'a', 1], [38, 'b', 0.431], [40, 'a', 0.431]],
  // (\raisebox{1pt} of a mirrored element sign, before an upright one:
  // 1pt at 10pt)
  'test-math-gfxbox': [[23, '∈', 0.1]],
  // (\raisebox by a macro of 1em, of an x before an x in \text, 9.963bp at
  // 10pt in the fixture's PDF by pdftotext -bbox)
  'test-length-macro': [[14, 'x', 1]],
  // (\raisebox by \baselineskip, 12pt at 10pt)
  'test-math-registers': [[1, 'x', 1.2]],
};
// A box turned, mirrored, or scaled by graphicx in a formula (\rotatebox,
// \reflectbox, \scalebox): each [formula, character, nth, ref, want], for
// the formula's nth such character (from 0, counted over every formula,
// inline or displayed, and leaving out the red name of an unknown macro),
// against ref, [formula, character, nth], the same character upright. The
// keys of want:
// - turn: how the glyph is drawn, read from where the glyph box's top
//   left corner lands. It is up, mirror (left for right), flip (top for
//   bottom), or round (both).
// - width and height: the glyph box's size over ref's.
// - box: where the glyph box sits against the baseline, with ref in the
//   same formula. keep is as ref. scale is ref's height and depth times
//   width. below has ref's height as its depth and its depth as its
//   height, as graphicx swaps them. above is turned about ref's top.
//   bottom is turned about ref's bottom, with its top ref's depth below
//   the baseline.
// - after: the space from the glyph box to the next glyph's box, or to
//   the formula's right edge, in ems of the formula.
// - rightOf: [formula, character, nth], a glyph the glyph box must start
//   right of.
// Failures: [what, got, want]
const mathBox = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container')];
  const glyphs = i => (formulas[i] ? [...formulas[i].querySelectorAll('mjx-c')] : [])
    .filter(c => !c.closest('mjx-assistive-mml') && !c.parentElement.closest('mjx-c'))
    .filter(c => !/color: (?:red|light-dark\\(red)/.test(c.closest('mjx-mtext')?.getAttribute('style') || ''))
    .map(c => [String.fromCodePoint(parseInt([...c.classList].find(n => /^mjx-c[0-9A-F]+$/.test(n)).slice(5), 16)), c]);
  const find = ([i, char, nth]) => glyphs(i).filter(([c]) => c === char)[nth]?.[1];
  // (a box of no height at the baseline, and a box of no size at the
  // glyph box's top left corner before any transform)
  const baseline = math => {
    const probe = document.createElement('span');
    probe.style.cssText = 'display: inline-block; width: 0; height: 0';
    math.prepend(probe);
    const y = probe.getBoundingClientRect().top;
    probe.remove();
    return y;
  };
  const turnOf = c => {
    const probe = document.createElement('span'), position = c.style.position;
    probe.style.cssText = 'position: absolute; left: 0; top: 0; width: 0; height: 0';
    c.style.position = 'relative';
    c.append(probe);
    const p = probe.getBoundingClientRect(), r = c.getBoundingClientRect();
    probe.remove();
    c.style.position = position;
    const right = Math.abs(p.left - r.right) < Math.abs(p.left - r.left);
    const bottom = Math.abs(p.top - r.bottom) < Math.abs(p.top - r.top);
    return right ? (bottom ? 'round' : 'mirror') : (bottom ? 'flip' : 'up');
  };
  for (const [i, char, nth, ref, w] of ${JSON.stringify(want)}) {
    const what = \`formula \${i + 1}: \${char} \${nth + 1}\`;
    const c = find([i, char, nth]), up = find(ref);
    if (!c || !up) { wrong.push([what, c ? 'no upright ' + ref[1] : 'no ' + char, char]); continue; }
    const em = parseFloat(getComputedStyle(formulas[i]).fontSize);
    const r = c.getBoundingClientRect(), u = up.getBoundingClientRect();
    const turn = turnOf(c);
    if (w.turn && turn !== w.turn) wrong.push([what + ': drawn', turn, w.turn]);
    if (w.width !== undefined && Math.abs(r.width / u.width - w.width) > 0.03) {
      wrong.push([what + ': width over the upright one', (r.width / u.width).toFixed(3), w.width]);
    }
    if (w.height !== undefined && Math.abs(r.height / u.height - w.height) > 0.03) {
      wrong.push([what + ': height over the upright one', (r.height / u.height).toFixed(3), w.height]);
    }
    if (w.box) {
      const y = baseline(formulas[i]), h = (y - u.top) / em, d = (u.bottom - y) / em;
      const f = w.box === 'scale' ? w.width : 1;
      const [top, bottom] = {keep: [h, d], scale: [f * h, f * d], below: [d, h], above: [2 * h + d, -h],
        bottom: [-d, h + 2 * d]}[w.box];
      const got = [(y - r.top) / em, (r.bottom - y) / em];
      if (Math.abs(got[0] - top) > 0.02 || Math.abs(got[1] - bottom) > 0.02) {
        wrong.push([what + ': height and depth', got.map(v => v.toFixed(3)).join(' '), [top, bottom].map(v => v.toFixed(3)).join(' ')]);
      }
    }
    if (w.rightOf) {
      const o = find(w.rightOf), right = o && o.getBoundingClientRect().right;
      if (!o || r.left < right - 0.01 * em) wrong.push([what + ': left of ' + w.rightOf[1], o ? ((r.left - right) / em).toFixed(3) : 'none', 0]);
    }
    if (w.after !== undefined) {
      const all = glyphs(i), k = all.findIndex(([, g]) => g === c);
      const next = all[k + 1] ? all[k + 1][1].getBoundingClientRect().left : formulas[i].getBoundingClientRect().right;
      const got = (next - r.right) / em;
      if (Math.abs(got - w.after) > 0.01) wrong.push([what + ': the space after it', got.toFixed(3), w.after]);
    }
  }
  return wrong;
})()`;
// (the boxes as pdflatex sets them, measured with \ht, \dp, and \wd of
// each in an \hbox: the iota, height 4.31pt and depth 0pt (cmmi10, as
// tftopl gives it), keeps its box when turned by 180 degrees about origin
// c, l, or rc, by -180 units of 360, and by 540 degrees. Turned about the
// default origin, B, or b, it has height 0pt and depth 4.31pt. Turned about
// t, height 8.61pt and depth 0pt, its glyph between 4.31pt and 8.61pt. The
// A, height 6.83pt and depth 0pt, has height 0pt and depth 6.83pt in
// \scalebox{1}[-1] and \scalebox{-1}. The x, 5.72pt wide, is 11.43pt
// wide in \scalebox{2}[1] and \scalebox{2}, which also doubles its height.
// \scalebox{-1}[1] keeps the box of the element sign. The checks measure
// against the page's upright glyph in the same formula, whose font has its
// own heights. TeX puts no space between ordinary atoms, a medium space,
// 0.222em, before and after a binary +, and none at a formula's end)
const mathBoxes = {
  'test-math-gfxbox': [
    [0, '𝜄', 0, [4, '𝜄', 0], {turn: 'round', height: 1}],
    [1, '∈', 0, [5, '∈', 0], {turn: 'mirror', height: 1}],
    [2, '∈', 0, [5, '∈', 0], {turn: 'mirror', height: 1}],
    [3, '𝜄', 1, [3, '𝜄', 0], {turn: 'round', box: 'keep'}],
    ...[1, 2, 3, 4, 5, 6, 7].map(nth => [4, '𝜄', nth, [4, '𝜄', 0], {turn: 'round', box: 'keep'}]),
    [5, '∈', 1, [5, '∈', 0], {turn: 'mirror', box: 'keep'}],
    [6, '𝑥', 0, [6, '𝑥', 0], {after: 0.222}],
    [6, '𝑥', 1, [6, '𝑥', 0], {turn: 'up', width: 2, height: 2, box: 'scale', after: 0.222}],
    [6, '𝑥', 2, [6, '𝑥', 0], {turn: 'up', width: 0.5, height: 0.5, box: 'scale', after: 0}],
    [7, '∈', 0, [5, '∈', 0], {turn: 'mirror', height: 1}],
    [7, '𝜄', 0, [4, '𝜄', 0], {turn: 'round', height: 1}],
    [8, '∈', 0, [5, '∈', 0], {turn: 'mirror', height: 1}],
    [9, '∈', 0, [5, '∈', 0], {turn: 'mirror', height: 1}],
    [10, 'R', 1, [10, 'R', 0], {turn: 'mirror', box: 'keep'}],
    // (an upright glyph in a string of text has the string's height, so
    // formula 21 measures a turned e beside an e alone)
    [10, 'e', 1, [10, 'e', 0], {turn: 'round'}],
    [11, 'T', 1, [11, 'T', 0], {turn: 'up', width: 2, height: 2, box: 'scale'}],
    [12, '∈', 1, [12, '∈', 0], {turn: 'mirror', box: 'keep'}],
    [12, '𝜄', 1, [12, '𝜄', 0], {turn: 'round', box: 'keep'}],
    [13, '𝜄', 1, [13, '𝜄', 0], {turn: 'round', box: 'keep'}],
    [14, '𝜄', 0, [4, '𝜄', 0], {turn: 'round', height: 1}],
    [14, '∈', 0, [5, '∈', 0], {turn: 'mirror', height: 1}],
    [15, '𝜄', 0, [4, '𝜄', 0], {turn: 'round', height: 1}],
    [16, '∈', 0, [5, '∈', 0], {turn: 'mirror', height: 1}],
    [17, '𝜄', 1, [17, '𝜄', 0], {turn: 'round', box: 'keep'}],
    [17, '∈', 0, [5, '∈', 0], {turn: 'mirror'}],
    [18, '𝜄', 0, [4, '𝜄', 0], {turn: 'round', height: 1}],
    [19, '𝜄', 1, [19, '𝜄', 0], {turn: 'round', box: 'keep'}],
    [20, 'e', 1, [20, 'e', 0], {turn: 'round', box: 'keep'}],
    [21, '𝑏', 0, [21, '𝑏', 0], {turn: 'mirror'}],
    [21, '𝑎', 0, [21, '𝑎', 0], {turn: 'mirror', rightOf: [21, '𝑏', 0]}],
    [22, '𝜄', 0, [4, '𝜄', 0], {turn: 'round', height: 1}],
    [22, '∈', 0, [5, '∈', 0], {turn: 'mirror', height: 1}],
    [23, '𝑥', 0, [6, '𝑥', 0], {turn: 'up', height: 0.5}],
    ...[0, 1, 2].map(nth => [23, '∈', nth, [5, '∈', 0], {turn: 'mirror', height: 1}]),
    [24, '∈', 0, [24, '∈', 1], {turn: 'mirror', height: 1}],
    [25, '𝑖', 0, [25, '𝑖', 0], {rightOf: [25, '∑', 0]}],
    [25, '𝑛', 0, [25, '𝑛', 0], {rightOf: [25, '∑', 0]}],
    // (a scale in a scale multiplies the factors, a scale after \small
    // scales the small text, and a scale by 0.3 is 0.3 times as large, also
    // in Safari, which sets text no smaller than 9px)
    [26, '𝑥', 1, [26, '𝑥', 0], {turn: 'up', width: 4, height: 4, box: 'scale'}],
    [27, 'T', 1, [27, 'T', 0], {turn: 'up', width: 2, height: 2, box: 'scale'}],
    [28, '𝑥', 1, [28, '𝑥', 0], {turn: 'up', width: 0.3, height: 0.3, box: 'scale'}],
    // (an italic f in text and a p, whose ink reaches past the box)
    [29, 'f', 1, [29, 'f', 0], {turn: 'mirror', box: 'keep'}],
    [29, 'f', 2, [29, 'f', 0], {turn: 'round', box: 'keep'}],
    [29, 'f', 3, [29, 'f', 0], {turn: 'up', width: 2, height: 2, box: 'scale'}],
    [29, 'f', 4, [29, 'f', 0], {turn: 'mirror', box: 'keep'}],
    [29, '𝑝', 1, [29, '𝑝', 0], {turn: 'mirror', box: 'keep'}],
  ],
  'test-math-gfxbox-hyperref': [
    [0, '𝜄', 1, [0, '𝜄', 0], {turn: 'round', box: 'keep'}],
    [1, '𝜄', 0, [3, '𝜄', 0], {turn: 'round', height: 1}],
    [3, '𝜄', 1, [3, '𝜄', 0], {turn: 'round', box: 'keep'}],
    [2, '∈', 0, [4, '∈', 0], {turn: 'mirror', height: 1}],
    [4, '∈', 1, [4, '∈', 0], {turn: 'mirror', box: 'keep'}],
  ],
  'test-math-gfxbox-measured': [
    [0, '𝜄', 1, [0, '𝜄', 0], {turn: 'round', box: 'below'}],
    [1, '𝜄', 1, [1, '𝜄', 0], {turn: 'round', box: 'below'}],
    [2, '𝜄', 1, [2, '𝜄', 0], {turn: 'round', box: 'bottom'}],
    [3, '𝜄', 1, [3, '𝜄', 0], {turn: 'round', box: 'above'}],
    [4, '𝐴', 1, [4, '𝐴', 0], {turn: 'flip', box: 'below'}],
    [5, '𝐴', 1, [5, '𝐴', 0], {turn: 'round', box: 'below'}],
    [6, '𝑥', 0, [6, '𝑥', 0], {after: 0}],
    [6, '𝑥', 1, [6, '𝑥', 0], {turn: 'up', width: 2, height: 1, box: 'keep', after: 0}],
    [7, '𝑦', 1, [7, '𝑦', 0], {turn: 'round', box: 'below'}],
    [8, '𝑦', 1, [8, '𝑦', 0], {turn: 'round', box: 'bottom'}],
    [9, '𝑦', 1, [9, '𝑦', 0], {turn: 'flip', box: 'below'}],
    [10, '𝜄', 1, [10, '𝜄', 0], {turn: 'round', box: 'keep'}],
    [10, '𝜄', 3, [10, '𝜄', 2], {turn: 'round', box: 'keep'}],
  ],
};
// A box turned, mirrored, or scaled by graphicx in a formula, typeset in
// the browser as SVG, a reader's choice in MathJax's menu: each [formula,
// nth, x, y], for the formula's nth such box (from 0), the <g> that holds
// the transparent <rect> of the box's background, which spans the TeX
// box. Measured without the <g>'s transform, the <rect> and the glyphs'
// ink must land scaled by x and y about the <rect>'s center, and moved
// right by (|x| - 1) times half its width, as graphicx scales a box about
// its left end. A glyph whose ink reaches past its box turns about the
// box's center, as in the PDF. Failures: [what, got, want], the left, top,
// right, and bottom in ems from the formula's top left corner
const svgBox = want => `${lazyScrolled}.then(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container')];
  const union = rects => rects.reduce((u, r) => ({ left: Math.min(u.left, r.left), right: Math.max(u.right, r.right),
    top: Math.min(u.top, r.top), bottom: Math.max(u.bottom, r.bottom) }), { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
  const measure = g => [g.querySelector(':scope > rect[data-bgcolor]').getBoundingClientRect(),
    union([...g.querySelectorAll('use, path')].map(e => e.getBoundingClientRect()))];
  for (const [i, nth, x, y] of ${JSON.stringify(want)}) {
    const what = \`formula \${i + 1}: box \${nth + 1}\`;
    const g = [...(formulas[i]?.querySelectorAll('g > rect[data-bgcolor][fill="transparent"]') || [])][nth]?.parentElement;
    if (!g) { wrong.push([what, 'none', 'a box in SVG']); continue; }
    const em = parseFloat(getComputedStyle(formulas[i]).fontSize), at = formulas[i].getBoundingClientRect();
    const [box, ink] = measure(g), style = g.getAttribute('style');
    g.style.setProperty('transform', 'none', 'important');
    const [box0, ink0] = measure(g);
    if (style === null) g.removeAttribute('style'); else g.setAttribute('style', style);
    const cx = (box0.left + box0.right) / 2, cy = (box0.top + box0.bottom) / 2;
    const move = (Math.abs(x) - 1) * (box0.right - box0.left) / 2;
    const map = r => {
      const [left, right] = [cx + x * (r.left - cx) + move, cx + x * (r.right - cx) + move].sort((a, b) => a - b);
      const [top, bottom] = [cy + y * (r.top - cy), cy + y * (r.bottom - cy)].sort((a, b) => a - b);
      return [left, top, right, bottom];
    };
    const ems = v => v.map((p, k) => ((p - (k % 2 ? at.top : at.left)) / em).toFixed(3)).join(' ');
    for (const [part, got, from] of [['box', box, box0], ['ink', ink, ink0]]) {
      const goal = map(from), have = [got.left, got.top, got.right, got.bottom];
      if (have.some((p, k) => Math.abs(p - goal[k]) > 0.01 * em)) wrong.push([\`\${what}: its \${part}\`, ems(have), ems(goal)]);
    }
  }
  return wrong;
})`;
const svgBoxes = {
  'test-math-gfxbox': [[1, 0, -1, 1], [6, 0, 2, 2], [6, 1, 0.5, 0.5], [10, 0, -1, 1], [10, 1, -1, -1],
    [29, 0, -1, 1], [29, 1, -1, -1], [29, 2, 2, 2], [29, 3, -1, 1], [29, 4, -1, 1]],
};
// A box of a width given in a formula, as \makebox[2cm][l]{T}: each
// [character, side, share, framed], the first character in the page's
// math, set at the side of its box that the position gives, as LaTeX's
// \hss sets it, in a box at least 1em wider than the character, and as wide
// as the share of the page's text width when one is given, or, with
// exact true, as wide as the share given even when 0, the least a box of
// a negative width is. In a \framebox
// (framed true), the frame with its rules is as wide as the width given,
// and the frame's padding is between the character at a side and the
// frame's outer edge, as LaTeX puts \fboxsep inside the width and sets
// each rule over the edge of the box of that width
// (\@frameb@x{\kern-\fboxrule}, latex.ltx). Then, when a frame's text is
// given, each frame drawn with the padding, in its font
// size, and the rule of the frame of \fbox in math, the first frame whose
// text is the given one, other than the frames of a width, which have
// their padding as space in their box. Failures: [what, got, want]
const boxPlace = ([want, frame]) => `(() => {
  // (the page's math outside the table of contents, which has a copy of a
  // heading's)
  const wrong = [], chars = [...document.querySelectorAll('mjx-c')].filter(c => !c.closest('mjx-assistive-mml, .tex8web-toc'));
  const char = c => String.fromCodePoint(parseInt([...c.classList].find(n => /^mjx-c[0-9A-F]+$/.test(n)).slice(5), 16));
  const probe = document.body.appendChild(document.createElement('div'));
  probe.style.width = 'var(--tex8web-textwidth)';
  const line = probe.getBoundingClientRect().width;
  probe.remove();
  for (const [want, side, share, framebox, within, exact] of ${JSON.stringify(want)}) {
    const c = chars.find(c => char(c) === want), box = c?.closest('mjx-mpadded');
    if (!box) { wrong.push([want, 'no box', side]); continue; }
    const at = c.getBoundingClientRect(), em = parseFloat(getComputedStyle(c).fontSize);
    const framed = framebox && box.closest('mjx-menclose')?.querySelector(':scope > mjx-box');
    let of = box.getBoundingClientRect();
    if (framed) {
      const style = getComputedStyle(framed), rect = framed.getBoundingClientRect();
      // (the padding is MathJax's \\fbox's, .2em, which the frame of a
      // width has as space in its box)
      const rule = parseFloat(style.borderLeftWidth), padding = 0.2 * parseFloat(style.fontSize);
      // (a frame narrower than its two rules, as of 0pt, is the rules
      // side by side, as the PDF draws them, though the box is 0 wide)
      const outer = Math.max(of.width, 2 * rule);
      if (Math.abs(rect.width - outer) / em > 0.02) {
        wrong.push([\`the frame of \${want}\`, (rect.width / em).toFixed(3) + 'em wide', (outer / em).toFixed(3) + 'em']);
      }
      // (and the padding above and below the box, as \\@frameb@x has
      // \\fboxsep there)
      const held = box.getBoundingClientRect(), size = parseFloat(style.fontSize);
      for (const [where, gap] of [['above', held.top - rect.top - rule], ['below', rect.bottom - rule - held.bottom]]) {
        if (Math.abs(gap - padding) / size > 0.02) wrong.push([\`the padding \${where} \${want}\`, (gap / size).toFixed(3) + 'em', '0.200em']);
      }
      of = {left: rect.left + padding, right: rect.right - padding, width: rect.width - 2 * padding};
    }
    // (within: the element whose content box is the line, as an item for
    // \\linewidth in a list, a minipage, a p cell, or a multicols block,
    // whose column is the line)
    const inner = within && c.closest(within), inside = inner && getComputedStyle(inner);
    const content = inner && inner.getBoundingClientRect().width - parseFloat(inside.paddingLeft) - parseFloat(inside.paddingRight)
      - parseFloat(inside.borderLeftWidth) - parseFloat(inside.borderRightWidth);
    // (in columns, the line is one column)
    const count = inner ? parseInt(inside.columnCount) || 1 : 1;
    const full = inner ? (content - (count - 1) * (parseFloat(inside.columnGap) || 0)) / count : line;
    if ((share || exact) && Math.abs(box.getBoundingClientRect().width - share * full) / em > 0.05) {
      wrong.push([\`the box of \${want}\`, (box.getBoundingClientRect().width / em).toFixed(3) + 'em wide', (share * full / em).toFixed(3) + 'em']);
    }
    if (!exact && of.width - at.width < em) { wrong.push([\`the box of \${want}\`, (of.width / em).toFixed(3) + 'em wide', 'wider']); continue; }
    const gap = { left: at.left - of.left, right: of.right - at.right, center: (at.left + at.right - of.left - of.right) / 2 }[side];
    if (Math.abs(gap / em) > 0.02) wrong.push([\`\${want} at the \${side} of its box\`, (gap / em).toFixed(3) + 'em off', 0]);
  }
  const frames = [...document.querySelectorAll('mjx-menclose:not([data-padding="0"]) > mjx-box')].filter(box => !box.closest('mjx-assistive-mml'));
  const look = box => {
    const style = getComputedStyle(box), em = length => (parseFloat(length) / parseFloat(style.fontSize)).toFixed(3) + 'em';
    return [em(style.paddingLeft), em(style.paddingTop), style.borderLeftWidth, style.borderTopStyle].join(' ');
  };
  const model = frames.find(box => box.textContent === ${JSON.stringify(frame)});
  if (${JSON.stringify(frame ?? null)} === null) return wrong;
  if (!model) wrong.push(['the frame of ' + ${JSON.stringify(frame)}, 'none', 'one']);
  else if (frames.length < 40) wrong.push(['frames', frames.length, 'at least 40']);
  else for (const box of frames) if (look(box) !== look(model)) wrong.push([\`the frame of \${box.textContent}\`, look(box), look(model)]);
  return wrong;
})()`;
const boxPlaces = {
  // (\framebox and \makebox with a width in \text, \mbox, and math
  // \fbox, those of a share of the line, and the frame of $\fbox{op}$)
  'test-textfbox': [[['T', 'left', 0, true], ['U', 'center', 0, true], ['V', 'right', 0, true], ['W', 'center'],
    ['Y', 'left'], ['Z', 'right'], ['4', 'left', 0.5], ['5', 'right', 0.25], ['6', 'left', 0.3, true],
    // (shares of the line in a subscript, a footnote, a list, whose
    // \linewidth is the width of its item's text, and a heading)
    ['8', 'left', 0.25], ['7', 'left', 0.5], ['3', 'right', 0.5, false, '.tex8web-list > * > :last-child'], ['9', 'left', 0.3],
    // (in a minipage .4 of the text wide, whose \linewidth and \textwidth
    // are its width, a p cell .3 of the text wide, which would widen to
    // its content, and a column of multicols)
    ['?', 'right', 1, false, '.tex8web-minipages > div'], ['!', 'left', 0.5, false, '.tex8web-minipages > div'],
    ['@', 'right', 0.3], [';', 'right', 1, false, '.tex8web-multicols'],
    // (a column of multicols in a description, narrower by its indent)
    [':', 'right', 1, false, '.tex8web-multicols'],
    // (lengths in units, as shares of the 345pt text width: 2cm, 56.9pt
    // in a frame, +2cm, which is 2cm, 1in in a subscript, and 2cm in a
    // footnote, and a negative width, 0)
    ['0', 'left', 0.164943], ['.', 'left', 0.164928, true], ['*', 'left', 0.164943], ['[', 'right', 0.209478],
    [']', 'left', 0.164943], ['/', 'left', 0, false, null, true]], 'op'],
  // (at 12pt, 2cm and 100pt as shares of the 390pt text width)
  'test-textfbox12': [[['T', 'left', 0.145912], ['U', 'right', 0.25641]]],
  // (after \small, 3em of 9pt and 2cm, a share of the 345pt text width,
  // and .5 of the line; after \footnotesize, a frame 3em of 8pt wide; with a
  // decimal comma, .5 of the line and 9.5 times the text's width; and in
  // a description indented by \leftmargini, 1.5em, \linewidth 330pt and a
  // column of multicols (330pt - 10pt) / 2, measured in the PDF with
  // pdftotext -bbox; in a quote, the page's line between its margins, and
  // in a verse, the page's line right of its indent)
  'test-textfboxsize': [[['T', 'left', 0.0782609], ['U', 'right', 0.0695652, true], ['V', 'left', 0.5],
    ['W', 'right', 0.164943], ['X', 'right', 0.5], ['Y', 'right'], ['Z', 'right', 0.956522], ['0', 'right', 0.463768],
    ['1', 'right', 1, false, 'blockquote.quote'], ['2', 'right', 1, false, 'div.verse']]],
  // (in a generic list and a trivlist, whose items the page indents, the
  // line is the item's width, and in a list made with \list, which the
  // page does not indent, the page's line; frames of 0pt,
  // 2pt, and .2em, shares of the 345pt text width, with the text the
  // padding in from the rule at its side)
  'test-textfboxlist': [[['T', 'right', 1, false, 'dl > dd'], ['U', 'right', 1, false, 'dl > dd'],
    ['V', 'right', 0.5, false, 'dl > dd'], ['W', 'left', 0, true, null, true],
    ['X', 'right', 0.0057971, true, null, true], ['Y', 'center', 0.0057971, true, null, true],
    // (a frame of 0\width, the rules side by side with the text the
    // padding in from the left one)
    ['Z', 'left', 0, true, null, true]]],
  // (with \WebLikePDF, in a quote, a quotation, a generic list, and a
  // trivlist, the line is the page's line between their margins in rem,
  // and in a verse, right of its indent of 2em of the text)
  'test-textfboxlikepdf': [[['T', 'right', 1, false, 'blockquote.quote'], ['U', 'right', 1, false, 'blockquote.quotation'],
    ['V', 'right', 1, false, 'dl > dd'], ['W', 'right', 1, false, 'dl > dd'], ['X', 'right', 1, false, 'div.verse']]],
  // (in two columns, a share of the column for \linewidth, \columnwidth,
  // and \hsize, .5 of 229.5pt of the 469pt text width, measured with
  // pdflatex, and .5 of the text width for \textwidth)
  'test-textfboxtwo': [[['T', 'left', 0.244670], ['U', 'left', 0.244670], ['V', 'right', 0.244670], ['W', 'left', 0.5]]],
};
// (TeX's spaces: a thin space 0.167, a medium 0.222, and a thick 0.278)
const mathGaps = {
  // (amsmath's thin space after the dots, and after it TeX's space between
  // an inner atom and what follows)
  'test-amsdots': [[0, '⋯', 0.167], [1, '…', 0.167], [2, '…', 0], [3, '⋯', 0.333], [4, '…', 0.167],
    [5, '⋯', 0.167], [6, '…', 0.167], [7, '⋯', 0.167], [8, '…', 0.333], [9, '…', 0.333], [10, '⋯', 0.167],
    [11, '⋯', 0.222], [12, '…', 0.167], [13, '…', 0.167], [14, '⋯', 0], [15, '⋯', 0.167]],
  // (the kerns of bold letters of \bm in a subscript and a second-level
  // subscript of an 11pt document, read with tftopl from cmmib8 and
  // cmmib6, in ems of the 10.95pt text: V and d -0.204em at 8pt, -0.149,
  // and -0.225em at 6pt, -0.123; N before the slash -0.102em at 8pt,
  // -0.075. No kern before a character of cmmi8 or cmmi6)
  'test-math-bm-kerns': [[35, '𝑽', -0.149], [36, '𝒅', -0.149], [37, '𝑵', -0.075], [38, '𝑽', -0.123],
    [39, '𝒅', -0.123], [40, '𝑽', 0], [41, '𝒅', 0], [42, '𝑽', 0]],
  'test-amsdots-plain': [[0, '⋯', 0], [1, '…', 0], [2, '⋯', 0.167], [3, '⋯', 1]],
  // (a box that graphicx mirrors is an ordinary atom, with no space beside
  // it, and a relation in \mathrel, with TeX's thick space on each side)
  'test-math-gfxbox': [[1, '𝑎', 0], [1, '∈', 0], [2, '𝑎', 0], [2, '∈', 0], [8, '𝑎', 0.278], [8, '∈', 0.278]],
  'test-opname-punct': [[0, '.', 0.167], [1, '.', 0.167], [2, 'a', 0], [2, ':', 0.167], [3, '.', 0], [4, '.', 0],
    [5, ':', 0.278]],
  // (after the g of \log, TeX's italic correction of cmr10's g: \showbox gives
  // \kern0.13887pt, 0.014em, before the open atom of \mleft)
  'test-mleftright': [[0, ')', 0], [1, ']', 0], [2, ')', 0], [3, '𝑥', 0], [3, ')', 0], [4, 'g', 0.014], [5, '=', 0.278],
    [5, '2', 0.272], [6, '+', 0.222], [7, ')', 0], [8, '𝑎', 0], [9, '𝑛', 0], [9, '𝑥', 0]],
};
// The space after a fraction, or after a character, in every formula, in
// ems of the fraction's or the character's font size: each [formula,
// 'frac' or a character, space], measured from the formula's first
// fraction box, or its first such character, to the nearest glyph or
// fraction box to its right. Function application (U+2061), of no width,
// is skipped. The fraction box includes TeX's
// \nulldelimiterspace on each side, as in the PDF. Failures: [what, got, want]
const fracGap = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container')];
  for (const [i, from, space] of ${JSON.stringify(want)}) {
    const math = formulas[i];
    const glyphs = math ? [...math.querySelectorAll('mjx-c')]
      .filter(c => !c.closest('mjx-assistive-mml') && !c.parentElement.closest('mjx-c'))
      .filter(c => !c.classList.contains('mjx-c2061')) : [];
    const start = from === 'frac' ? math && math.querySelector('mjx-mfrac')
      : glyphs.find(c => c.classList.contains('mjx-c' + from.codePointAt(0).toString(16).toUpperCase()));
    if (!start) { wrong.push([\`formula \${i + 1}\`, 'no ' + from, from]); continue; }
    const right = start.getBoundingClientRect().right, size = parseFloat(getComputedStyle(start).fontSize);
    const lefts = [...glyphs, ...math.querySelectorAll('mjx-mfrac')]
      .filter(box => box !== start && !start.contains(box))
      .map(box => box.getBoundingClientRect().left).filter(left => left > right - 0.01 * size);
    const got = lefts.length ? (Math.min(...lefts) - right) / size : NaN;
    if (!(Math.abs(got - space) <= 0.01)) wrong.push([\`formula \${i + 1}: the space after \${from}\`, got.toFixed(3), space]);
  }
  return wrong;
})()`;
// (TeX's spaces after an ordinary atom, as \frac and \binom are: a thin
// space before an operator or an inner atom, which is in script style too
// before an operator, a medium before a binary, a thick before a relation,
// and none before an ordinary or an open atom. The fixture's PDF from
// pdflatex, measured with pdftotext -bbox from the fraction's widest glyph
// plus \nulldelimiterspace (1.2pt) to the next glyph: 1.65pt, 0.165em,
// before \log, \left(, and \sum, and 0 before x. Before \stackrel's
// relation, \mathbin's binary, and \mathinner's inner atom: 2.76pt,
// 2.21pt, and 1.66pt, TeX's thick, medium, and thin spaces. In script style, as in
// x_{\frac{a}{b}\log x}, the PDF's thin space is 3mu of cmsy7's quad,
// which tftopl gives as 1.170641 of 7pt: 0.195em. MathJax scales mu with
// the font size, so the check wants its 0.167em there)
const fracGaps = {
  'test-frac-op-space': [[0, 'frac', 0.167], [1, 'frac', 0.167], [2, 'frac', 0.167], [3, 'frac', 0.167],
    [4, 'frac', 0.167], [5, 'frac', 0.167], [6, 'frac', 0.167], [7, 'frac', 0.167], [8, 'frac', 0.167],
    [9, 'frac', 0.167], [10, 'frac', 0.167], [11, ')', 0.167], [12, 'n', 0.167], [13, ')', 0.167],
    [14, 'frac', 0.167], [15, 'frac', 0], [16, 'frac', 0], [17, 'frac', 0], [18, 'frac', 0.278],
    [19, 'frac', 0.222], [20, 'frac', 0.167], [21, 'frac', 0.167], [22, 'frac', 0], [23, 'frac', 0.167],
    [24, 'frac', 0.167], [25, 'frac', 0.167], [26, 'frac', 0], [27, 'frac', 0.167], [28, 'frac', 0.167],
    [29, 'frac', 0], [30, 'frac', 0], [31, 'frac', 0.167], [32, 'frac', 0.167], [33, 'frac', 0.167],
    [34, 'frac', 0.278], [35, 'frac', 0.222], [36, 'frac', 0.167]],
};
// The space after a character in every formula, inline or displayed,
// counted together (where mathGaps counts inline formulas only), in ems of
// the formula: each [formula, character, space, to, nth, than], for the
// formula's nth such character (from 0, the first if not given), measured
// to the next character's box, or to the first box of the character to
// after it if given (null for the next character). With than, a character
// of the same formula, the space is the difference from the space after
// the first than to the next character, which leaves out a column space
// that two cells of a row share. Failures: [what, got, want]
const everyFormulaGap = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container')];
  const glyphs = math => [...math.querySelectorAll('mjx-c')]
    .filter(c => !c.closest('mjx-assistive-mml') && !c.parentElement.closest('mjx-c'));
  const charOf = c => {
    const name = [...c.classList].find(n => /^mjx-c[0-9A-F]+$/.test(n));
    return name ? String.fromCodePoint(parseInt(name.slice(5), 16)) : '';
  };
  // (the space after found's nth char, in ems, or undefined)
  const gap = (math, found, char, to, nth) => {
    const k = found.map((c, j) => charOf(c) === char ? j : -1).filter(j => j >= 0)[nth] ?? -1;
    const next = k < 0 ? undefined : to ? found.slice(k + 1).find(c => charOf(c) === to) : found[k + 1];
    if (!next) return undefined;
    return (next.getBoundingClientRect().left - found[k].getBoundingClientRect().right) / parseFloat(getComputedStyle(math).fontSize);
  };
  for (const [i, char, space, to, nth = 0, than] of ${JSON.stringify(want)}) {
    const math = formulas[i], found = math ? glyphs(math) : [];
    const after = gap(math, found, char, to, nth), base = than ? gap(math, found, than, null, 0) : 0;
    if (after === undefined || base === undefined) {
      wrong.push([\`formula \${i + 1}\`, \`no \${char} number \${nth + 1} and \${to ?? 'a character'} after it\${than ? ', or no ' + than + ' and a character after it' : ''}\`, char]);
      continue;
    }
    const got = after - base;
    if (Math.abs(got - space) > 0.01) {
      wrong.push([\`formula \${i + 1}: the space after \${char} number \${nth + 1}\${than ? ', less the space after ' + than : ''}\`, got.toFixed(3), space]);
    }
  }
  return wrong;
})()`;
// (measured in the fixtures' PDFs from pdflatex with pdftotext -bbox, from
// the last dot's box to the next character's, in bp, at 9.9626bp to the
// em of 10pt: in a matrix, an array, and cases, the column space of 1em
// and the dots' thin space of 0.167, with no thin space where array.sty
// sets the cells (test-amsdots-array), or where cases.sty's casesstyle
// sets cases (test-amsdots-cases, whose \quad before the second column
// is 1em); after \ldots, before \end, and before \\, no thin space; in
// align and its relatives, TeX's thick space before the =. In an m by n
// matrix, a_{1n} is centered in a column as wide as a_{mn}. In
// test-amsdots-amp, formula 14 has a comment between \cdots and &, which
// tex4ht drops, so the source that MathJax gets is that of formula 0: it
// guards only tex4ht's path. The smallmatrix and the eqnarray, whose
// column spaces differ from the PDF's, are measured with than: in the
// smallmatrix, the space after ⋯ less the space after a is the thin space
// of script style, 3mu of cmsy7, whose quad is 1.170641 of 7pt (tftopl),
// 0.137em (in the PDF, 2.769bp after a and 4.129bp after ⋯); in the
// eqnarray, whose first column is right-aligned, the space after ⋯ equals
// the space after 1 in the row below, both before the = (in the PDF, 1em
// each). The smallmatrix in a \section, at 14.4pt, has scripts at 10pt,
// whose thin space is 3mu of cmsy10, whose quad is 1.000003 of 10pt
// (tftopl), 0.116em of the heading (in the PDF, 4.483bp after a and
// 6.137bp after ⋯, 0.115em))
const everyFormulaGaps = {
  'test-amsdots-amp': [[0, '⋯', 1.167], [1, '…', 1.167], [2, '⋯', 1.167], [3, '…', 1.167], [4, '…', 1.167],
    [5, '⋯', 1.167], [6, '…', 1], [7, '⋯', 1.167], [8, '⋯', 1.167], [9, '⋯', 1.167], [10, '⋯', 1.167],
    [11, '⋯', 1.167], [12, '…', 1.167], [13, '⋯', 1.167], [14, '⋯', 1.167], [15, '⋯', 0, ')'], [16, '⋯', 0, ')'],
    [17, '⋯', 0.277], [18, '⋯', 0.277], [19, '⋯', 0.277], [20, '⋯', 0.277], [21, '⋯', 0.277], [22, '⋯', 1.167],
    [23, '⋯', 0.137, null, 0, '𝑎'], [24, '⋯', 1.167], [25, '⋯', 1.167], [26, '⋯', 1.167], [27, '⋯', 0, null, 0, '1'],
    [28, '⋯', 1.322], [28, '⋯', 1.167, null, 1], [29, '⋯', 1.167], [29, '⋯', 1.167, null, 1],
    [30, '⋯', 0.116, null, 0, '𝑎']],
  'test-amsdots-array': [[0, '⋯', 1], [1, '⋯', 1], [2, '⋯', 1], [3, '⋯', 1], [4, '⋯', 1], [5, '⋯', 1.167],
    [6, '⋯', 1.156], [6, '⋯', 1, null, 1], [7, '⋯', 0.137, null, 0, '𝑎']],
  'test-amsdots-cases': [[0, '⋯', 1], [1, '…', 1], [2, '⋯', 1.167]],
  // (a blank or a box of a set width in math, from [ to ], or to and from
  // the box's character. Measured in pdflatex, in the fixtures' preambles,
  // as the \wd of \hbox{$[...]$} less that of \hbox{$[]$}: cmmi10's m is
  // 8.78pt, 2em of cmr10 20pt, 1cm 28.45pt, \lb 15pt, \dd 12pt, and half
  // of m 4.39pt. The boxes' characters, cmr10's x 5.278pt, cmmi10's a
  // 5.286pt and x 5.715pt, take the rest of the box at the side of the
  // fills. After = in align*, TeX's thick space, 2.778pt, adds to the
  // blank. The blank keeps its 8.78pt in the footnote's 8pt, 1.098em, and
  // in the heading's 14.4pt, 0.61em. At 12pt, cmmi12's m is 10.278pt,
  // 2em of cmr12 23.5pt, and \lb, 1.5em of cmr12, 17.625pt. A box of 1em
  // in a superscript keeps its 10pt, and TeX adds \scriptspace, 0.5pt. A
  // fraction of two blanks is 8.78pt and \nulldelimiterspace, 1.2pt, at
  // each side. The boxes of 0pt and 1pt are as wide as that, whatever
  // their text, and cmr10's ex is 4.30554pt. A kern of -8.78pt moves
  // the x back over the [. In the text of a box, the x of cmr10 is 5.278pt
  // wide. 1em of cmbx10 is 11.5pt, and of cmti10 10.222pt. \lb in \small
  // text in \text keeps its 15pt, also in math there and in \large text
  // in that. A kern of -15pt in \small text in \text moves the x back
  // 1.5em. 1em in \text in a superscript is the quad of cmr7, 7.97pt, and
  // \scriptspace. 2em in \text under \scriptsize is that of cmr7, 15.94pt,
  // under \footnotesize of cmr8, 17pt, and 2ex under \small of cmr9,
  // 7.75pt. 2em in math in \small text is that of cmr9, 18.5pt, 1em under
  // \large of cmr12 at 12pt, 11.75pt, and 1em in \small text in a
  // superscript 9.25pt and \scriptspace. At 12pt, 2em in \small text is
  // that of cmr10 at 10.95pt, 21.9pt, and in \scriptsize text of cmr8,
  // 17pt. In test-hbox-to-early, m is 8.78pt wide. In
  // test-hbox-to-reset, \rc is 3em, \rd 20pt, \re 2em, and \rf 1em at
  // their formulas)
  'test-hbox-to': [[0, '[', 0.878, ']'], [1, '[', 0.878, ']'], [2, '[', 2, ']'], [3, '[', 2, ']'],
    [4, '[', 2.845, ']'], [5, '[', 0.5, ']'], [6, '[', 1.5, ']'], [7, '[', 1.2, ']'], [8, '[', 0.439, ']'],
    [9, '[', 1.5, ']'], [10, '[', 0.175, 'x'], [10, 'x', 0.175, ']'], [11, '[', 0, '𝑎'], [11, '𝑎', 2.471, ']'],
    [12, '[', 0.306, '𝑥'], [12, '𝑥', 0, ']'], [13, '[', 0.878, ']'], [14, '[', 0.878, ']'], [15, '[', 0.878, ']'],
    [16, '[', 1.756, ']'], [17, '[', 0.878, ']'], [18, '[', 0.153, '𝑥'], [18, '𝑥', 0.153, ']'],
    [19, '[', 0.153, '𝑥'], [19, '𝑥', 0.153, ']'], [20, '[', 0.878, ']'], [21, '=', 1.156, '𝑏'],
    [21, '𝑐', 1.156, '='], [22, '[', 0.878, ']'], [23, '[', 0.878, ']'], [24, '[', 1.098, ']'], [25, '[', 0.61, ']'],
    [26, '[', 1.05, ']'], [27, '[', 1.118, ']'], [28, '[', 0, ']'], [29, '𝑎', 0, '/'], [30, '[', 0.1, ']'],
    [31, '[', 0.431, ']'], [32, '[', 0, '𝑥'], [32, '𝑥', 0.306, ']'], [33, '[', 0.306, '𝑥'], [33, '𝑥', 0, ']'],
    [34, '[', -0.878, '𝑥'], [35, '[', 1.5, ']'], [36, '[', 0.878, 'x'], [36, 'x', 1.594, ']'],
    [37, '[', 0.878, 'x'], [37, 'x', 0.094, ']'], [38, '[', 1.15, ']'], [39, '[', 1.022, ']'],
    [40, '[', 1.15, ']'], [41, '[', 1.15, ']'], [42, '[', 1.5, ']'], [43, '[', 1.5, ']'], [44, '[', 1.5, ']'],
    [45, '[', 1.5, ']'], [46, '[', -1.5, 'x'], [47, '[', 0.847, ']'], [48, '[', 0.847, ']'],
    [49, '[', 1.594, ']'], [50, '[', 1.7, ']'], [51, '[', 0.775, ']'], [52, '[', 1.85, ']'],
    [53, '[', 1.175, ']'], [54, '[', 0.975, ']']],
  'test-hbox-to-reset': [[4, '[', 3, ']'], [5, '[', 2, ']'], [6, '[', 2, ']'], [7, '[', 1, ']']],
  'test-hbox-to-12pt': [[0, '[', 0.856, ']'], [1, '[', 1.958, ']'], [2, '[', 2.371, ']'], [3, '[', 1.469, ']'],
    [4, '[', 1.825, ']'], [5, '[', 1.417, ']']],
  'test-hbox-to-early': [[0, '[', 0.878, ']'], [1, '[', 0.878, ']']],
  // (in test-math-registers, the text b of a box of \z@ ends where the a
  // ends, \parindent is 15pt, also as a rule's width and through a macro,
  // and 0pt in a list, \lb with the frame's rules 30pt, the length made in
  // the text 20pt, also as a rule's width, the register the macro is set
  // to 25pt, the name let to \parindent 15pt, -\arraycolsep -5pt, and the
  // glue 1em plus 1fill at its natural 10pt)
  'test-math-registers': [[0, '𝑎', 0, ']'], [0, 'b', 0, ']'], [2, '[', 1.5, ']'], [3, '[', 3, ']'],
    [4, '[', 1.5, ']'], [5, '[', 1.5, ']'], [6, '[', 0, ']'], [7, '[', 2, ']'], [8, '[', 2, ']'],
    [9, '[', 2.5, ']'], [10, '[', 1.5, ']'], [11, '[', -0.5, '𝑥'], [12, '[', 1, '𝑥']],
  // (a blank or a box whose width is a macro of a length, from [ to ], or
  // to and from the box's character. The fixture's PDF from pdflatex,
  // measured with pdftotext -bbox, in bp over 9.9626bp, the em of 10pt:
  // 2em 19.925bp, 1em 9.962bp, 12pt 11.955bp, the register's 1.5em
  // 14.944bp, and 0.5 before 2em, 0.52em, 5.18bp. \mathmakebox's x,
  // cmmi10's 5.715pt, leaves 14.226bp after it, the \framebox's x of
  // cmr10 7.336bp at each side, and the kvoptions values are 2em and
  // 0.5em. 2em is 20.374bp in italic, cmti10's quad of 10.22pt, 16.936bp
  // in the footnote, cmr8's 8.5pt at 8pt, 2.125 of its size. After
  // \renewcommand to 3em, 29.888bp. Formula 25, in the heading, is not
  // measured: the PDF's 32.279bp there, cmbx12's 16.2pt at 14.4pt, is
  // 2.25 of its size, and a box of a literal 2em in a heading's formula
  // is 2em of its size too)
  'test-length-macro': [[0, '[', 2, ']'], [1, '[', 2, ']'], [2, '[', 2, ']'], [3, '[', 2, ']'], [4, '[', 2, ']'],
    [5, '[', 1, ']'], [6, '[', 0, '𝑥'], [6, '𝑥', 1.428, ']'], [7, '[', 1, ']'], [8, '[', 1.2, ']'],
    [9, '[', 1.5, ']'], [10, '[', 1, ']'], [11, '[', 0.52, ']'], [12, '[', 1, ']'], [13, '[', 0.736, 'x'],
    [13, 'x', 0.736, ']'], [15, '[', 2, ']'], [16, '[', 2, ']'], [17, '[', 0.5, ']'], [18, '[', 1, ']'],
    [19, '[', 2, ']'], [20, '[', 2, ']'], [21, '[', 2, ']'], [22, '[', 2.044, ']'], [23, '[', 2, ']'],
    [24, '[', 2.125, ']'], [26, '[', 2, ']'], [27, '[', 3, ']'],
    // (then kvoptions' initial value of 1.6em, 15.94bp; 1.5ex, 6.436bp,
    // cmr10's x-height of 4.3055pt; .2mm, 0.563bp; -3em, -29.89bp, with
    // \hspace and \kern; a \rule of 1em, 9.96bp, lowered; a \raisebox's
    // height, no space; 18mu, 9.962bp, a math quad; 3em in \text, from a to
    // b; 4em in a group, 39.85bp, and 3em after it; 3em in a macro with a
    // parameter; \providecommand's 1.5em; the \let's 2em; and 1em in an
    // array)
    [32, '[', 1.6, ']'], [33, '[', 0.646, ']'], [34, '[', 0.057, ']'], [35, '[', -3, ']'], [36, '[', -3, ']'],
    [37, '[', 1, '𝑥'], [38, '[', 0, 'x'], [39, '[', 1, ']'], [40, 'a', 3, 'b'], [41, '[', 4, ']'], [42, '[', 3, ']'],
    [43, '[', 3, ']'], [44, '[', 1.5, ']'], [45, '[', 2, ']'], [46, '[', 1, ']'],
    // (then 2em through a command with an optional argument, 19.925bp;
    // 1.5em through \NewDocumentCommand, 14.944bp; 4em three macros deep,
    // 39.85bp to the x; a \rule of the option's 2em, 19.925bp; \mkern and
    // \mskip of 18mu, 9.96bp; the option set in the text to 1.5em,
    // 14.944bp; the macro empty at first, then 2.5em, 24.906bp; and the
    // option only the config names, 1.2em, 11.955bp. The
    // \framebox of 12pt in the footnote is checked in run.mjs: in Chromium
    // it measures 1.522 there, as \text{\framebox[12pt]{x}} does, 0.022em
    // more than the PDF's 11.959bp, a difference of tex8web.js's frame)
    [47, '[', 2, ']'], [48, '[', 1.5, ']'], [49, '[', 4, '𝑥'], [50, '[', 2, ']'], [51, '[', 1, ']'],
    [52, '[', 1, ']'], [53, '[', 1.5, ']'], [54, '[', 2.5, ']'], [55, '[', 1.2, ']'],
    // (then a command made robust, of 1.5em, 14.944bp, and one with an
    // optional argument, of 2.5em, 24.906bp; the box of a macro the
    // environment defines, 1em, 9.962bp; and a macro of an option with a
    // long name, 1.4em, 13.948bp. The display after a row's end, 56, is
    // checked in run.mjs: with \\ before the macro it showed an error)
    [57, '[', 1.5, ']'], [58, '[', 2.5, ']'], [59, '[', 1, ']'], [60, '[', 1.4, ']']],
};
// Each U+202F in the text (\, in text) as wide as TeX's thin space, a
// sixth of its font's quad, in ems of its element's font size, within
// 0.003em: each [text before it, width], measured over the character with
// the root's font size at 400px, as a browser may round an advance to a
// whole pixel (Safari does at 16px), and then restored.
const thinSpaces = `(() => {
  const found = [], walker = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
  document.documentElement.style.fontSize = '400px';
  for (let node; (node = walker.nextNode());) {
    for (const { index } of node.data.matchAll(/\\u202F/g)) {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      found.push([node.data.slice(0, index).trim().slice(-20),
        range.getBoundingClientRect().width / parseFloat(getComputedStyle(node.parentElement).fontSize)]);
    }
  }
  document.documentElement.style.removeProperty('font-size');
  return found;
})()`;
// (the TFM files' quad over six: Latin Modern's roman, bold, italic, bold
// italic, sans-serif, bold, italic, and bold italic, and typewriter, and TeX
// Gyre Termes)
const thinSpaceWidths = {
  'test-thinspace': [0.1667, 0.1917, 0.1704, 0.1970, 0.1667, 0.1833, 0.1667, 0.1833, 0.175],
  'test-thinspace-times': [0.1667],
};
// The space from each [ to the next ] in the text, in ems of the ]'s
// element's font size: from the right of the [ to the left of the ], or
// from the left of the ]'s paragraph's border box when no [ is before the
// ] in it.
// Each [text before the ], width].
const bracketGaps = `(() => {
  const found = [], walker = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
  let open;
  const rect = (node, index) => {
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    return range.getBoundingClientRect();
  };
  for (let node; (node = walker.nextNode());) {
    if (node.parentElement.closest('mjx-container')) continue;
    for (const { 0: char, index } of node.data.matchAll(/[[\\]]/g)) {
      if (char === '[') { open = rect(node, index).right; continue; }
      const block = node.parentElement.closest('p, h1, h2, h3, h4, h5, h6, td, li, figcaption, div');
      const from = open ?? block.getBoundingClientRect().left;
      found.push([block.textContent.replace(/\\s+/g, ' ').trim().slice(0, 20),
        (rect(node, index).left - from) / parseFloat(getComputedStyle(node.parentElement).fontSize)]);
      open = undefined;
    }
  }
  return found;
})()`;
// The number of lines of each paragraph that starts with "Wrapped", with
// its first words, and the text of the lines whose first character,
// formula, or image is right of the paragraph's left, as when an \hspace
// starts the line. TeX drops an \hspace at a line break, so each line
// starts at the left, except one that starts with an \hspace*: TeX breaks
// a line only before an \hspace* (\@hspacer, a rule of no width and a
// \nobreak before its skip), and the next line starts with its space. So
// the box of an \hspace* is placed as a line's first box. A formula is one
// box, and a box starts a new line when its top is below the bottom of the
// box before it, so that a subscript does not. broken has the text of each
// line that starts right after an \hspace*, where TeX does not break.
// boxed has the text of each line that starts inside the \underline the
// line before it ends in: TeX sets \underline's argument in an \hbox,
// where no line breaks.
const hspaceLineStarts = `(() => {
  const lines = [], indented = [], broken = [], boxed = [], range = document.createRange();
  for (const p of document.querySelectorAll('main p')) {
    if (!p.textContent.trim().startsWith('Wrapped')) continue;
    lines.push([p.textContent.trim().slice(0, 14), 0]);
    const left = p.getBoundingClientRect().left;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let bottom = -Infinity, star = false, underline = null;
    const place = (box, text, at) => {
      const under = at.closest('.underline');
      if (box.top >= bottom - 1) {
        lines.at(-1)[1]++;
        if (box.left - left > 1) indented.push(text);
        if (star) broken.push(text);
        if (under && under === underline) boxed.push(text);
      }
      bottom = box.bottom;
      star = text === 'hspace*';
      underline = under;
    };
    for (let node; (node = walker.nextNode());) {
      if (node.parentElement.closest('mjx-container')) continue;
      if (node.nodeType === 1) {
        if (node.localName === 'mjx-container' || node.localName === 'img') {
          place(node.getBoundingClientRect(), node.getAttribute('aria-label') || node.localName, node);
        } else if (node.parentElement.classList.contains('tex8web-hspace-star')) {
          place(node.getBoundingClientRect(), 'hspace*', node);
        }
        continue;
      }
      for (const { index } of node.data.matchAll(/\\S/g)) {
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        place(range.getBoundingClientRect(), node.data.slice(index, index + 10), node.parentElement);
      }
    }
  }
  return { lines, indented, broken, boxed };
})()`;
// The text of each block with an \hspace whose height changes when the
// \hspace's span has no line height, as when the span's own line height,
// a length it inherits in a footnote or an abstract, makes the line taller
// than the text's.
const hspaceTallLines = `[...new Set([...document.querySelectorAll('main .tex8web-hspace')]
  .map(span => span.parentElement.closest('p, li, td, h1, h2, h3, h4, h5, h6, figcaption, div')))]
  .filter(block => {
    const spans = [...block.querySelectorAll('.tex8web-hspace')], height = block.getBoundingClientRect().height;
    spans.forEach(span => span.style.setProperty('line-height', '0', 'important'));
    const changed = Math.abs(block.getBoundingClientRect().height - height) > 0.5;
    spans.forEach(span => span.style.removeProperty('line-height'));
    return changed;
  })
  .map(block => block.textContent.replace(/\\s+/g, ' ').trim().slice(0, 20))`;
// The text before each \hspace of a width of 0 or more whose margin, its
// width on the page, is below 0, or below a word space (a third of the
// body's em) or its own width if less, as when the lists and quotes it is
// in are indented by more than the screen's width less 6em: the words
// around it would then be joined.
const hspaceNegative = `(() => {
  const probe = document.createElement('div');
  probe.style.width = 'var(--tex8web-text-em)';
  document.querySelector('main').append(probe);
  const em = probe.getBoundingClientRect().width;
  probe.remove();
  return [...document.querySelectorAll('main .tex8web-hspace > span')]
    .filter(span => {
      const width = parseFloat(getComputedStyle(span.parentElement).getPropertyValue('--tex8web-hspace'));
      // (in ulem's lines the width is a letter spacing, checked below)
      if (span.closest('.underline, .uline, .uuline, .sout, .xout, .uwave, .dashuline, .dotuline')) return false;
      return width >= 0 && parseFloat(getComputedStyle(span).marginInlineEnd) < Math.min(width, 0.333) * em - 0.5;
    })
    .map(span => span.parentElement.previousSibling?.textContent.slice(-20) ?? '');
})()`;
// The width of each \underline in the text whose argument is a blank (an
// \hspace or a \rule), the words left and right about an \hfill, or the
// letters a and b about an \hspace{1em plus 1fill}, in ems of its font,
// in the order of the page. LaTeX's \underline sets its argument in a
// box, where the \hfill has no width. In cmbx12, the headings' font, an
// em is 1.125 of the font's size (tftopl), so 2em and 3em are 2.25 and
// 3.375; in cmr10, the text's, 1. "leftright" is
// 34.896pt wide in the text at 10pt, in the fixtures' PDFs by pdflatex,
// measured with pdftotext -bbox. In a heading it is 4.067em: the page
// draws every bold size in the 10pt design (fonts/), whose widths and
// kern, in cmbx10's TFM read with tftopl, sum to 4.067343; cmbx12's,
// the PDF's, to 3.973. "ab" about the \hspace is 20.556pt there, its
// natural 1em and the letters.
const underlineWidths = {
  'test-underline-label': [3.375, 4.067, 2.25, 3, 3.49, 2, 4.067, 3.49, 3.49, 3.49, 2.056],
  'test-underline-label-nameref': [3.375, 2.25, 4.067, 3, 2, 3.49],
  'test-underline-label-report': [2.25, 3.375, 2, 3],
  'test-underline-label-caption': [3],
};
const underlineBlanks = `[...document.querySelectorAll('main .underline')]
  .filter(at => /^(?:|leftright|ab)$/.test(at.textContent.replace(/\\s|\\u2060/g, '')))
  .map(at => [at.closest('p, h1, h2, h3, h4, h5, h6, figcaption').textContent.replace(/\\s+/g, ' ').trim().slice(0, 24),
    at.getBoundingClientRect().width / parseFloat(getComputedStyle(at).fontSize), at.textContent.trim()])`;
// The lines of \underline and ulem's commands around nothing but an
// \hspace: each span's box on the page, and the body's background. The
// span is as wide as the \hspace, and the line, which html4.4ht draws as a
// text decoration, is drawn only under text, so each column of the box
// must hold some ink, as the PDF's rule does.
const decoratedSpaces = `(() => {
  const [bg] = getComputedStyle(document.body).backgroundColor.match(/\\d+/g).map(Number);
  return [...document.querySelectorAll('main :is(.underline, .uline, .uuline, .sout, .xout, .uwave, .dashuline, .dotuline)')]
    .filter(el => el.querySelector('.tex8web-hspace') && !el.textContent.trim())
    .map(el => {
      const r = el.getBoundingClientRect();
      return { name: el.className, left: Math.ceil(r.left), right: Math.floor(r.right),
        top: Math.floor(r.top + scrollY), height: Math.ceil(r.height) + 2, bg };
    });
})()`;
// (an \hspace between the brackets, from the fixture's PDF by pdflatex:
// pdftotext -bbox's gap from the [ to the ], in bp times 72.27/72, over
// the font's size in pt. TeX's em is the font's quad: 1.15 of the size in
// cmbx10, 1.125 in cmbx12, 1.022 in cmti10, 1.05 in cmtt10, 1.028 in
// cmr9, 1.0625 in cmr8, 0.979 in cmr12 and cmss12, and 0.917 in cmr17,
// by tftopl. The [ and ] of -0.25em make one word, and the space there is
// the \hspace's -2.5pt. A word space before the \hspace adds 5.25pt in
// cmtt10 and 3.08pt in cmr9. The report's chapter is in cmbx12 at \Huge,
// 24.88pt, and its section in cmss12 at \Large, 14.4pt, as are its
// unnumbered chapter and its appendix. The two columns of a tabular with
// @{\hspace{2em}} between them are 2em apart, 20pt in cmr10, and with
// <{\hspace{1em}} 22pt, the \hspace and two \tabcolsep; with an \hspace
// from a macro, 20pt in @{} and 32pt in !{}. ulem's lines
// across 2cm and 1cm are 56.9pt and 28.45pt wide. An \hspace{1cm} in a
// \makebox, with or without \hrulefill, is 28.45pt.)
const hspaceWidths = {
  'test-hspace-width': [1.834, 2.371, 2.25, 2, 2.667, 2.845, 0.5, 0.3, 1.5, 7, -0.25, 2, 2, 1.5, 2.044, 2.3, 2, 2.1,
    3.161, 2.125, 2.044, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1.575, 3.504, 2, 5.69, 2.845, 5.69, 2, 2.845, 2.845],
  'test-hspace-width-12pt': [1.958, 2.371],
  'test-hspace-width-report': [2.25, 1.958, 2, 2.25, 2.25, 2, 2.2, 2, 3.2],
  // (in test-length-macro, a \raisebox of no height and depth around a
  // formula of a \makebox: of a macro of 1em, 9.962bp, of a kvoptions value
  // of 2em, 19.925bp, and as guards of a literal 1em and of a register of
  // 1.5em, 14.944bp)
  'test-length-macro': [1, 2, 1, 1.5],
};
// The space from each [ to the next ] in the text, as bracketGaps
// measures it, around a \makebox of no width or in it, in ems of the
// font's size: the text after the box starts at the box, as in
// pdflatex. A ] centered on a box of no width is at -1.389pt, -0.139em,
// and at its right at -2.778pt. The underline of a Fitch premise is a
// box of no width, then \hspace{.5em}. A ] that starts a line after a
// box of no width is at the paragraph's left, 0.
const boxWidths = {
  'test-makebox-zero': [0, 0, 0, -0.139, -0.278, 0, 0, 0, 0.5, 0, 0, -0.139, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'test-makebox-zero-hyperref': [0, 0.5, 0, 0, 0],
  'test-makebox-zero-multicols': [0, 0],
};
// The text or rule in a \makebox of no width, from the box's left, in
// ems of the box's font: each [text that starts the paragraph or cell,
// left, right]. The text is on one line, shown, and not cut by a box
// around it. Each value is pdflatex's. xxxxxxxx is 42.222pt, 4.222em, at
// the left, center, or right of the box. A \rule of 2cm is 5.690em, and
// a picture or a \makebox of 3cm is 8.536em. "(1)\ " is 16.111pt, right
// of the box at a line's start, in the margin. xxxx is 2.111em, right of
// the box at a line's start in a tcolorbox, over its frame. a\hfill b is
// 10.556pt, 1.056em, as \hfill's glue takes no width in a box of no
// width. A \quad or \enspace in such a box is as wide as in the PDF:
// x\quad, 15.278pt, 1.528em; a\quad b, 20.556pt, 2.056em; and
// \textbf{Q1.}\enspace, 22.583pt, 2.258em.
const boxInks = {
  'test-makebox-zero': [['Zero left:', 0, 4.222], ['Zero center:', -2.111, 2.111], ['Zero right:', -4.222, 0],
    ['Zero rule:', 0, 5.690], [']Rule at the start', 0, 5.690], ['(1)', -1.611, 0], ['Zero mm:', 0, 4.222],
    ['Zero spread:', 0, 4.222], ['Zero of width:', 0, 4.222], ['Saved:', 0, 4.222],
    ['xxxxHung over a frame', -2.111, 0], ['xxxxHung over a rounded', -2.111, 0], ['Gap in a blank:', 0, 1.056],
    ['Gap:', 0, 1.056], ['x Quad hung', -1.528, 0], ['Mid quad:', 0, 2.056], ['Q1. Text', -2.258, 0],
    ['Picture:', 0, 8.536], ['Blank:', 0, 8.536]],
  'test-makebox-zero-hyperref': [['Zero left:', 0, 4.222]],
  'test-makebox-zero-multicols': [['Zero left:', 0, 4.222], ['(1)', -1.611, 0], ['Zero right:', -4.222, 0]],
};
const boxInk = labels => `((labels) => {
  const blocks = [...document.querySelectorAll('main p, main td, main li')];
  return labels.map(label => {
    const block = blocks.find(b => b.textContent.replace(/\\s+/g, ' ').trim().startsWith(label));
    const box = block?.querySelector('.tex8web-makebox');
    if (!box) return [label, 'no box of no width'];
    box.scrollIntoView({ block: 'center', behavior: 'instant' });
    const range = document.createRange();
    range.selectNodeContents(box.firstElementChild);
    // (the rects of the text and its elements, a fixed space's empty
    // inline-block among them, which has no height and is on no line)
    const rects = [...range.getClientRects()].filter(r => r.width > 0), at = box.getBoundingClientRect();
    const ink = rects.length ? { left: Math.min(...rects.map(r => r.left)), right: Math.max(...rects.map(r => r.right)) } : { left: 0, right: 0 };
    ink.width = ink.right - ink.left;
    const em = parseFloat(getComputedStyle(box).fontSize);
    const tops = rects.filter(r => r.height > 0).map(r => r.top);
    let shown = ink.width > 0 && ink.left >= 0 && ink.right <= innerWidth;
    for (let el = box.firstElementChild; el && el !== document.documentElement; el = el.parentElement) {
      const style = getComputedStyle(el), r = el.getBoundingClientRect();
      if (style.visibility === 'hidden' || style.opacity === '0') shown = false;
      if ((style.overflowX !== 'visible' || style.clipPath !== 'none') && (ink.left < r.left - 0.5 || ink.right > r.right + 0.5)) shown = false;
    }
    if (!shown) return [label, 'not shown whole'];
    if (Math.max(...tops) - Math.min(...tops) > em / 2) return [label, 'on more than one line'];
    return [label, (ink.left - at.left) / em, (ink.right - at.left) / em];
  });
})(${JSON.stringify(labels)})`;
// The rule in each \makebox before a formula, as under a premise
// in a Fitch proof: its left and right from the formula's, in ems of the
// box's font, each [text of the cell, left, right]. In the fixtures, the
// rule starts .5em before the box and is as wide as $p\to q$, which
// starts .5em after the box and a ], 2.778pt: -1.278em at each end. In
// fitch.sty, \nd@u's rule starts 1.5ex, 6.458pt, before the formula and
// ends as far after it: -0.646em and 0.646em.
const boxRules = {
  'test-makebox-zero': [['Premise [ ]p → q', -1.278, -1.278]],
  'test-makebox-zero-hyperref': [['Premise [ ]p → q', -1.278, -1.278]],
  'test-makebox-zero-fitch': [['p → q', -0.646, 0.646]],
};
const boxRule = `(() => [...document.querySelectorAll('main .tex8web-makebox')].flatMap(box => {
  const rule = box.querySelector('.tex8web-rule'), block = box.closest('td, p, li, h1, h2, h3, h4, h5, h6');
  const formula = [...block.querySelectorAll('mjx-container')]
    .find(f => box.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (!rule || !formula) return [];
  const r = rule.getBoundingClientRect(), f = formula.getBoundingClientRect(), em = parseFloat(getComputedStyle(box).fontSize);
  return [[block.textContent.replace(/\\s+/g, ' ').trim().slice(0, 20), r.width > 0 && r.height > 0,
    (r.left - f.left) / em, (r.right - f.right) / em]];
}))()`;
// (each box of no width on the line of the character before it and the
// one after it, where no whitespace separates them, as TeX breaks no
// line there, and its text on the line's baseline: what is not)
const boxJoined = `(() => {
  const main = document.querySelector('main'), wrong = [], range = document.createRange();
  const texts = [], walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  for (let t; (t = walk.nextNode());) if (!t.parentElement.closest('.tex8web-makebox, mjx-container')) texts.push(t);
  for (const box of main.querySelectorAll('.tex8web-makebox')) {
    const at = box.getClientRects()[0], em = parseFloat(getComputedStyle(box).fontSize);
    const before = texts.filter(t => box.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_PRECEDING).at(-1);
    const after = texts.find(t => box.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING);
    for (const [t, i] of [[before, before?.data.length - 1], [after, 0]]) {
      if (!t || !t.data[i] || /[\\s\u200b-\u200d\u2060\ufeff]/.test(t.data[i]) || t.parentElement.closest('p, td, li, h2') !== box.closest('p, td, li, h2')) continue;
      range.setStart(t, i); range.setEnd(t, i + 1);
      const r = range.getBoundingClientRect();
      if (Math.abs(r.bottom - at.bottom) > em / 2) wrong.push(\`"\${t.data[i]}" beside the box in "\${box.closest('p, td, li, h2').textContent.trim().slice(0, 20)}" is on another line\`);
    }
    // (and the box's first character on the baseline of the one after it,
    // in the same font size)
    const first = document.createTreeWalker(box, NodeFilter.SHOW_TEXT).nextNode(), next = box.nextSibling;
    if (first?.data.trim() && next?.nodeType === Node.TEXT_NODE && next.data.trim()
      && getComputedStyle(first.parentElement).fontSize === getComputedStyle(box).fontSize) {
      range.setStart(first, 0); range.setEnd(first, 1);
      const a = range.getBoundingClientRect();
      range.setStart(next, 0); range.setEnd(next, 1);
      const b = range.getBoundingClientRect();
      if (Math.abs(a.bottom - b.bottom) > 0.5) wrong.push(\`"\${first.data[0]}" in the box before "\${next.data.trim().slice(0, 8)}" is \${(a.bottom - b.bottom).toFixed(1)}px off its line\`);
    }
    // (the baseline of the box's text on the line's, whatever its size:
    // an x added at the end of the box's text, in the box's font, and the
    // box's own content area, have the same bottom, within 1px: where the
    // line height is not a whole number of pixels, as in a footnote,
    // Chromium rounds the leading of the two lines apart by 0.6px)
    const x = document.createTextNode('x');
    box.firstElementChild.append(x);
    range.selectNodeContents(x);
    const off = range.getBoundingClientRect().bottom - at.bottom;
    x.remove();
    if (Math.abs(off) > 1) wrong.push(\`the text in the box in "\${box.closest('p, td, li, h2').textContent.trim().slice(0, 20)}" is \${off.toFixed(1)}px off the line's baseline\`);
  }
  // (a link after a box of no width, under the box's text, takes a click
  // at its center)
  for (const a of main.querySelectorAll('.tex8web-makebox + a')) {
    a.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = a.getClientRects()[0];
    if (!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('a')?.isSameNode(a)) {
      wrong.push(\`the link "\${a.textContent.trim().slice(0, 20)}" after a box takes no click\`);
    }
  }
  return wrong;
})()`;
// (the cut on a phone taken off the page, and the text of the boxes that
// the fixtures place past the window, at a line's end or after a list's
// indent, taken out, so that what else passes the window shows)
const boxUncut = `(() => {
  for (const el of [document.documentElement, document.body]) el.style.overflowX = 'visible';
  for (const block of document.querySelectorAll('main p, main li')) {
    if (!/^(Ends a line|Text over a rule in)/.test(block.textContent.trim())) continue;
    for (const text of block.querySelectorAll('.tex8web-makebox > span')) text.style.display = 'none';
  }
})()`;
// (no link in a box, focused, and no scroll to the right, moves the page
// sideways: what is cut is not scrolled to)
const boxSideways = `(() => {
  const moved = [];
  document.documentElement.style.scrollBehavior = 'auto';
  for (const a of document.querySelectorAll('main .tex8web-makebox a')) {
    a.focus();
    if (scrollX) moved.push(\`the link "\${a.textContent.trim().slice(0, 20)}", focused, moves the page \${scrollX}px sideways\`);
    scrollTo({ left: 0, top: scrollY, behavior: 'instant' });
  }
  scrollTo({ left: 10000, top: scrollY, behavior: 'instant' });
  if (scrollX) moved.push(\`a scroll to the right moves the page \${scrollX}px sideways\`);
  return moved;
})()`;
// The distance from a character in inline formulas to the next, in ems of
// the formula, as TeX sets it: each [formula, character, distance], for the
// formula's first such character, measured between the glyphs' origins,
// inside any padding of their boxes. Failures: [what, got, want]
const mathPitch = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container:not([display])')];
  const origin = c => c.getBoundingClientRect().left + parseFloat(getComputedStyle(c).paddingLeft);
  for (const [i, char, pitch] of ${JSON.stringify(want)}) {
    const math = formulas[i], found = math ? [...math.querySelectorAll('mjx-c')].filter(c => !c.closest('mjx-assistive-mml')) : [];
    const k = found.findIndex(c => c.textContent === char);
    if (k < 0 || !found[k + 1]) { wrong.push([\`formula \${i + 1}\`, 'no ' + char + ' and a character after it', char]); continue; }
    const got = (origin(found[k + 1]) - origin(found[k])) / parseFloat(getComputedStyle(math).fontSize);
    if (Math.abs(got - pitch) > 0.01) wrong.push([\`formula \${i + 1}: the distance from \${char}\`, got.toFixed(3), pitch]);
  }
  return wrong;
})()`;
// The distance from the origin of a formula's last glyph to the formula's
// right edge, in ems of the formula: each [formula, character, distance].
// Failures: [what, got, want]
const mathEnd = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container:not([display])')];
  for (const [i, char, distance] of ${JSON.stringify(want)}) {
    const math = formulas[i], found = math ? [...math.querySelectorAll('mjx-c')].filter(c => !c.closest('mjx-assistive-mml')) : [];
    const last = found.at(-1);
    if (last?.textContent !== char) { wrong.push([\`formula \${i + 1}\`, 'no ' + char + ' at its end', char]); continue; }
    const origin = last.getBoundingClientRect().left + parseFloat(getComputedStyle(last).paddingLeft);
    const got = (math.getBoundingClientRect().right - origin) / parseFloat(getComputedStyle(math).fontSize);
    if (Math.abs(got - distance) > 0.01) wrong.push([\`formula \${i + 1}: the end after \${char}\`, got.toFixed(3), distance]);
  }
  return wrong;
})()`;
// (lmsy10's width and italic correction of T and X, which TeX's box of
// a formula holds after its last letter: pdflatex's \hbox{$\mathcal{T}$}
// is 0.799em)
const mathEnds = {'test-math-cal-ic': [[73, 'T', 0.799], [74, 'X', 0.86]]};
// (cmmi10's widths and italic corrections: a subscript starts at the
// width, and a superscript at the italic correction)
const mathPitches = {
  'test-math-italic-correction': [[0, '𝑓', 0.597], [1, '𝑋', 0.907], [2, '𝑦', 0.749], [3, '𝑌', 1.081], [4, '𝑓', 0.597],
    [5, '𝑋', 0.828], [6, '𝑋', 0.907], [7, '𝛽', 0.619], [8, '𝑉', 0.806], [9, '𝑓', 0.490], [10, '𝑥', 0.572],
    [11, '𝑉', 0.805], [12, '𝑉', 0.805]],
  // (cmmib10's widths and italic corrections, read with tftopl, and
  // cmbx10's widths for \mathbf and \bm's capital Greek; the fixture's PDF
  // from pdflatex, measured with pdftotext -bbox, gives X to ⊤ 1.025, Y to
  // Y 0.930, V to V 0.933, B to B 0.914 (tftopl 0.915), X to = 1.303, X to i
  // 0.947, X to ⊤ and to ′ beside a subscript and as a prime 1.025, and X̂
  // to β 1.025, as X to β: an accent's box keeps the correction)
  'test-math-bold-italic-ic': [[0, '𝑿', 1.025], [1, '𝑿', 1.025], [2, '𝒀', 0.930], [3, '𝑽', 0.933], [4, '𝑩', 0.915],
    [5, '𝜼', 0.637], [6, '𝜷', 0.694], [7, '𝒇', 0.678], [8, '𝑿', 1.025], [9, '𝑿', 1.303], [10, '𝑿', 0.947],
    [11, '𝑿', 1.025], [12, '𝑿', 1.025], [13, '𝑭', 0.849], [14, '𝑻', 0.796], [15, '𝑾', 1.253], [16, '𝜸', 0.654],
    [17, '𝝉', 0.656], [18, '𝝂', 0.646], [19, '𝝕', 1.007], [20, '𝝇', 0.503], [21, '𝒖', 0.681], [22, '𝝁', 0.708],
    [23, '𝚪', 0.692], [24, '𝐗', 0.869], [25, '𝜷', 0.694], [26, '𝑿', 1.025], [27, '𝑿', 1.025], [28, '𝑿', 1.025],
    [30, '𝑿', 1.025]],
  // (as above: amsbsy's box holds the italic correction, so the PDF has X
  // to i at 1.025, where it has X to ⊤, and a superscript beside a
  // subscript starts with it, at 0 from ⊤ to i)
  'test-math-boldsymbol-ic': [[0, '𝑿', 1.025], [1, '𝑿', 1.025], [2, '𝑿', 1.025], [3, '𝒀', 0.930], [4, '𝑽', 0.933],
    [5, '𝑩', 0.915], [6, '𝜼', 0.637], [7, '𝑿', 1.025], [8, '𝑿', 1.025], [8, '⊤', 0], [9, '𝑿', 1.025], [10, '𝑿', 1.025]],
  // (bm loaded before amsmath: \bm sets a letter alone and \boldsymbol is
  // amsbsy's box. The fixture's PDF, measured with pdftotext -bbox, gives X
  // to i 0.947 after \bm and 1.025 after \boldsymbol, and the italic
  // capital Greek to X Γ 0.817, Ω 0.927, Ξ 0.916, Π 1.064, and Ψ 0.831,
  // and Ω to 2 0.927: cmmib10's widths and italic corrections, read with
  // tftopl, give Π 1.065)
  'test-math-bm-amsbsy-ic': [[0, '𝑿', 0.947], [1, '𝑿', 1.025], [2, '𝑿', 1.025], [3, '𝑿', 1.025], [4, '𝑿', 1.025],
    [5, '𝑿', 1.025], [6, '𝜞', 0.817], [7, '𝜴', 0.927], [8, '𝜩', 0.916], [9, '𝜫', 1.065],
    [10, '𝜳', 0.831], [11, '𝜴', 0.927]],
  // (cmmib10's widths and italic corrections, read with tftopl, with no
  // kern before a character of cmmi10, and cmmib10's kern of d before f,
  // -0.192em, inside one \bm; the plain V after a bold one with cmmi10's
  // kern before the comma. The fixture's PDF from pdflatex, measured with
  // pdftotext -bbox, gives V to the comma 0.930, W to the period 1.248, U
  // 0.911, F 0.846, P 0.880, J 0.730, N to the slash 1.060, Y 0.927, f
  // 0.676, τ 0.653, the plain V 0.635, and the bold d to f 0.414. No kern
  // either from cmmi10's slash or d to a bold letter: the slash's width,
  // 0.500, and d's, 0.520; and cmmib10's kern of V before its own comma
  // inside one \bm, 0.933 - 0.192)
  'test-math-bm-kerns': [[0, '𝑽', 0.933], [1, '𝑾', 1.253], [2, '𝑼', 0.915], [3, '𝑿', 1.025], [4, '𝒓', 0.561],
    [5, '𝒅', 0.610], [6, '𝑭', 0.849], [7, '𝑷', 0.883], [8, '𝑱', 0.732], [9, '𝑵', 1.065], [10, '𝒀', 0.930],
    [11, '𝒇', 0.678], [12, '𝒋', 0.533], [13, '𝝈', 0.723], [14, '𝝉', 0.656], [15, '𝝂', 0.646], [16, '𝜹', 0.560],
    [17, '𝑽', 0.933], [18, '𝑽', 0.933], [19, '𝑿', 1.025], [20, '𝑽', 0.933], [20, '𝑉', 0.639], [21, '𝒅', 0.418],
    [22, '𝑽', 0.933], [23, '/', 0.5], [24, '/', 0.5], [25, '𝑑', 0.52], [26, '/', 0.5], [27, '𝒅', 0.61],
    [28, '𝑽', 0.742], [29, '𝑽', 0.933], [30, '𝑿', 1.025], [31, '𝑽', 0.933], [31, '𝑾', 1.253], [32, '𝑽', 0.933]],
  // (cmmi10's widths, italic corrections, and kerns, and lmr's widths and kerns)
  'test-math-font-kerns': [[0, 'f', 0.306], [1, '𝑃', 0.670], [1, ',', 0.444], [2, '𝑊', 0.917], [3, '𝑌', 0.636],
    [4, '𝑑', 0.354], [5, '𝑃', 0.726], [6, '/', 0.444], [7, 'V', 0.667], [8, 'A', 0.639],
    [9, 'V', 0.667]],
  // (cmr10's, and ecrm's in \text)
  'test-math-word-kerns': [[0, 'V', 0.667], [1, 'A', 0.750], [2, 'A', 0.639]],
  // (lmex10's at 10pt in an 11pt document)
  'test-math-exscale': [[1, '∫', 0.431]],
  // (the widths of lmmi8, lmr8, and lmsy8 at 8pt, and of lmmi6, lmr6, and
  // lmsy6 at 6pt, in an 11pt document, V's and ∂'s with the italic
  // correction; lmmi8's V before a comma, and ec-lmr8's V before a, with
  // their kerns)
  'test-math-script-font': [[0, '𝑎', 0.412], [1, '𝑉', 0.625], [2, '0', 0.388], [3, '−', 0.604],
    [4, '𝑎', 0.370], [5, '𝑉', 0.542], [6, '0', 0.335], [7, '−', 0.528], [10, '𝛼', 0.499], [11, '𝜕', 0.452],
    [12, '𝑉', 0.495], [13, 'V', 0.517]],
  // (of lmmi7, lmr7, and lmsy7 at 7pt, and of lmmi5, lmr5, and lmsy5 at
  // 5pt, in a 10pt document; lmmi5's V before a comma, with its kern,
  // -0.208em where lmmi10's is -0.167em)
  'test-math-script-font-10pt': [[0, '𝑎', 0.434], [1, '𝑉', 0.644], [2, '0', 0.399], [3, '−', 0.625],
    [4, '𝑎', 0.387], [5, '𝑉', 0.553], [6, '0', 0.340], [7, '−', 0.542], [10, '𝑉', 0.449]],
  // (of lmmi7, rm-lmr7, and lmsy7, and of lmmi5, rm-lmr5, and lmsy5, in a
  // 10pt document in Latin Modern, which are those of Computer Modern)
  'test-math-script-font-lm10': [[0, '𝑎', 0.434], [1, '𝑉', 0.644], [2, '0', 0.399], [3, '−', 0.625],
    [4, '𝑎', 0.387], [5, '𝑉', 0.553], [6, '0', 0.340], [7, '−', 0.542]],
  // (the prime's width in lmsy8 at 8pt and in lmsy6 at 6pt in an 11pt
  // document, once for each prime, then \scriptspace, 0.5pt, after each
  // script; f's italic correction before a prime with a subscript; and
  // lmsy10's prime at the text level. The heading's prime is not checked:
  // TeX sets the heading's scripts at 10pt)
  'test-math-script-prime': [[1, '′', 0.256], [2, '″', 0.467], [3, '‴', 0.677], [4, '′', 0.256], [5, '′', 0.211],
    [6, '𝑖', 0.364], [7, '′', 0.292], [8, '′', 0.2], [9, '′', 0.2], [10, '′', 0.275], [11, '′', 0.256],
    [12, '′', 0.256], [13, '′', 0.246], [14, '′', 0.246], [16, '′', 0.211], [17, '⁗', 0.888], [18, '⁗', 0.893]],
  // (of cmsy7 at 7pt and cmsy5 at 5pt in a 10pt document, and of cmsy10.
  // f''(x) checks the script fonts' U+2033, two of cmsy7's primes)
  'test-math-script-prime-10pt': [[0, '′', 0.281], [1, '″', 0.511], [2, '′', 0.231], [3, '′', 0.22], [4, '′', 0.275],
    [5, '′', 0.281]],
  // (of cmsy8 at 8pt and cmsy6 at 6pt in a 12pt document, with
  // \scriptspace, and of cmsy10 at 12pt)
  'test-math-script-prime-12pt': [[0, '′', 0.234], [1, '′', 0.192], [2, '′', 0.183], [3, '′', 0.275]],
  // (of lmsy10 at 14.4pt. The scripts' primes are measured by their
  // widths below: after a script, MathJax's \scriptspace is 0.05em,
  // where TeX's is 0.5pt, 0.035em at 14.4pt)
  'test-math-script-prime-14pt': [[6, '′', 0.275]],
  // (guards: primes in Times and Palatino, as MathJax's Termes and Pagella
  // set them)
  'test-math-script-prime-newtx': [[0, '′', 0.343], [1, '′', 0.307]],
  'test-math-script-prime-pazo': [[0, '′', 0.313], [1, '′', 0.294]],
  // (TeX gives an accented letter the letter's width: lmmi8's ı and
  // \scriptspace, and lmmi6's ȷ and two)
  'test-math-script-accent': [[59, 'ı', 0.301], [60, 'ȷ', 0.354]],
  // (lmsy10's and lmbsy10's width and italic correction, CHARWD plus
  // CHARIC from tftopl, for each capital before x, a parenthesis, and a
  // superscript: TeX adds the italic correction as a kern after the
  // letter, and a superscript starts after it. A subscript starts at the
  // width, without it (formulas 30 and 31). Before = and +, thickmuskip,
  // 0.278em, and medmuskip, 0.222em, follow it. pdflatex gives the same
  // widths to \hbox{$\mathcal{E}$}, $\mathcal{E}($, and the base of
  // $\mathcal{E}^{(k)}$, and to \boldsymbol{\mathcal{E}})
  'test-math-cal-ic': [
    [0, 'A', 0.798], [1, 'B', 0.687], [2, 'C', 0.585], [3, 'D', 0.799], [4, 'E', 0.617], [5, 'F', 0.818],
    [6, 'G', 0.654], [7, 'H', 0.854], [8, 'I', 0.618], [9, 'J', 0.863], [10, 'K', 0.776], [11, 'L', 0.69],
    [12, 'M', 1.201], [13, 'N', 0.968], [14, 'O', 0.824], [15, 'P', 0.778], [16, 'Q', 0.817],
    [17, 'R', 0.848], [18, 'S', 0.681], [19, 'T', 0.799], [20, 'U', 0.725], [21, 'V', 0.695],
    [22, 'W', 1.07], [23, 'X', 0.86], [24, 'Y', 0.751], [25, 'Z', 0.804], [26, 'E', 0.617], [27, 'E', 0.617],
    [28, 'T', 0.799], [29, 'E', 0.528], [30, 'T', 0.545], [31, 'E', 0.895], [32, 'X', 1.082],
    [33, 'A', 0.921], [34, 'B', 0.77], [35, 'C', 0.66], [36, 'D', 0.924], [37, 'E', 0.69], [38, 'F', 0.916],
    [39, 'G', 0.737], [40, 'H', 0.987], [41, 'I', 0.724], [42, 'J', 0.967], [43, 'K', 0.871],
    [44, 'L', 0.788], [45, 'M', 1.378], [46, 'N', 1.089], [47, 'O', 0.937], [48, 'P', 0.894],
    [49, 'Q', 0.939], [50, 'R', 0.99], [51, 'S', 0.768], [52, 'T', 0.912], [53, 'U', 0.816],
    [54, 'V', 0.822], [55, 'W', 1.253], [56, 'X', 0.964], [57, 'Y', 0.843], [58, 'Z', 0.9], [59, 'E', 0.69],
    [60, 'E', 0.617],
    // (then the italic correction before a closing parenthesis, a comma,
    // and \left( with a thin space, measured in pdflatex as the widths
    // of \hbox{$\mathcal{O}\left(n^2\right)$} less \hbox{$\left(n^2\right)$},
    // 0.991em, and of \hbox{$\mathcal{NP}$} less \hbox{$\mathcal{P}$},
    // 0.968em, and between two capitals, also before a superscript and
    // in a numerator)
    [70, 'T', 0.799], [71, 'T', 0.799], [72, 'O', 0.991], [75, 'N', 0.968], [75, 'P', 0.778],
    [76, 'E', 0.617], [76, 'T', 0.799], [79, 'N', 0.968], [80, 'N', 0.968],
    // (then after \boldsymbol, cmbsy10's N, and between the capitals of a
    // word with a subscript and under \overline, which pdftotext -bbox
    // puts 0.964em apart, as the N and P of formula 76. Formulas 78 and
    // 79 have their capitals in scripts, which are not measured: TeX sets
    // them in lmsy8, which is 0.034em wider there than lmsy10 scaled to
    // 8pt, as the page sets them)
    [81, 'N', 1.089], [82, 'N', 0.968], [83, 'N', 0.968]],
  // (cmsy10's and cmbsy10's, the same as lmsy10's and lmbsy10's)
  'test-math-cal-ic-cm': [
    [0, 'E', 0.617], [1, 'T', 0.799], [2, 'A', 0.798], [3, 'X', 0.86], [4, 'E', 0.617], [5, 'E', 0.69],
    [6, 'A', 0.921]],
  // (bm's \bm gives cmbsy10's width and italic correction, as
  // \boldsymbol does: pdflatex's \hbox{$\bm{\mathcal{E}}$} is 0.690em,
  // and the N of \bm{\mathcal{NP}} has cmbsy10's 1.089em)
  'test-math-cal-ic-bm': [[0, 'E', 0.69], [1, 'T', 0.912], [3, 'N', 1.089]],
};
// The dots of … and ⋯ placed as TeX places those of \ldots and \cdots, in
// ems of the formula: each [formula, glyph, width, span], for the
// formula's glyph of that index among its dots, inline or displayed. The
// width is the glyph's box. The span runs from the first dot's origin to
// the last dot's, measured over the characters of the glyph's text, and
// the first dot starts at the box's left edge. Failures: [what, got, want]
const dotRun = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container')];
  const off = (got, value) => Math.abs(got - value) > 0.01;
  for (const [i, k, width, span] of ${JSON.stringify(want)}) {
    const math = formulas[i], em = math && parseFloat(getComputedStyle(math).fontSize);
    const glyph = math && [...math.querySelectorAll('mjx-c.mjx-c2026, mjx-c.mjx-c22EF')].filter(c => !c.closest('mjx-assistive-mml'))[k];
    const node = glyph && document.createTreeWalker(glyph, NodeFilter.SHOW_TEXT).nextNode();
    const dots = node ? [...node.data].flatMap((char, n) => /\\s/.test(char) ? [] : [n]) : [];
    if (dots.length !== 3) { wrong.push([\`formula \${i + 1}, dots \${k + 1}\`, \`\${dots.length} dots\`, 3]); continue; }
    const origin = n => {
      const range = document.createRange();
      range.setStart(node, n);
      range.setEnd(node, n + 1);
      return range.getBoundingClientRect().left;
    };
    const box = glyph.getBoundingClientRect();
    const got = [box.width / em, (origin(dots[2]) - origin(dots[0])) / em, (origin(dots[0]) - box.left) / em];
    [['width', width], ['span', span], ['start', 0]].forEach(([what, value], n) => {
      if (off(got[n], value)) wrong.push([\`formula \${i + 1}, dots \${k + 1}: \${what}\`, got[n].toFixed(3), value]);
    });
  }
  return wrong;
})()`;
// (TeX's widths of the boxes of \ldots and \cdots, three dots of cmmi or
// cmsy at the script's size, with no space between them in a script,
// and 1.167em with a thin space after each of the first two outside
// scripts: from \showthe\wd of each in an hbox, in pdflatex. The span is
// two thirds of the width in a script, and 0.889em outside)
const dotRuns = {
  // (at 10pt, the heading's scripts at 10pt in \Large at 14.4pt, 8.333pt;
  // scripts at 7pt, 7.125pt; scripts of scripts at 5pt, 6.875pt; and the
  // footnote's scripts at 6pt in \footnotesize at 8pt, 6.833pt. The
  // \text's dots in a subscript are the page's, mathjax-modern's dot and
  // a six-per-em space scaled to 7pt, which keeps them apart: TeX's
  // \textellipsis in cmr7 kerns each dot, 0.323em of cmr7, by its
  // fontdimen 3, 0.185em, from tftopl, a span of 0.711em. Math in \text
  // in a subscript keeps its dots apart, as amstext sets that math in
  // text style: the page's are the spaced dots scaled to 7pt, 0.818em,
  // where TeX's are cmmi7's with thin spaces of cmsy7's quad, 8.194pt,
  // 0.986em (\showthe\wd in pdflatex). In a subscript of that math, the
  // dots are at 5pt with no space, 0.688em, as TeX's, also where the
  // \text is in a script of a script: TeX's run there is 4.583pt wider
  // than one dot, two of cmmi5's 2.292pt, by \showthe\wd in pdflatex)
  'test-dots-script': [[0, 0, 0.579, 0.386], [1, 0, 0.579, 0.386], [2, 0, 0.713, 0.475], [3, 0, 0.713, 0.475],
    [4, 0, 0.713, 0.475], [5, 0, 0.713, 0.475], [6, 0, 0.713, 0.475], [7, 0, 0.713, 0.475], [8, 0, 0.713, 0.475],
    [9, 0, 0.688, 0.458], [10, 0, 0.688, 0.458], [11, 0, 0.713, 0.475], [12, 0, 0.713, 0.475], [12, 1, 0.713, 0.475],
    [13, 0, 0.854, 0.569], [14, 0, 0.854, 0.569], [15, 0, 0.713, 0.475], [16, 0, 0.818, 0.622], [17, 0, 0.818, 0.622],
    [18, 0, 0.688, 0.458], [19, 0, 0.688, 0.458], [20, 0, 1.167, 0.889], [21, 0, 1.167, 0.889], [22, 0, 1.167, 0.889],
    [22, 1, 1.167, 0.889]],
  // (at 10.95pt: scripts at 8pt, 7.083pt; scripts of scripts at 6pt, and
  // the footnote's scripts at 6pt in \footnotesize at 9pt, 6.833pt)
  'test-dots-script-11pt': [[0, 0, 0.647, 0.431], [1, 0, 0.647, 0.431], [2, 0, 0.624, 0.416], [3, 0, 0.624, 0.416],
    [4, 0, 0.647, 0.431], [5, 0, 0.759, 0.506], [6, 0, 1.167, 0.889]],
  // (at 10pt: the smallmatrix's entries, \scriptstyle, and the
  // \underbrace's label at 7pt, 7.125pt; \textstyle and \displaystyle in a
  // subscript at 10pt, 13.333pt)
  'test-dots-script-style': [[0, 0, 0.713, 0.475], [1, 0, 0.713, 0.475], [2, 0, 0.713, 0.475],
    [3, 0, 1.167, 0.889], [4, 0, 1.167, 0.889]],
};
// The space between the columns of arrays with vertical rules, as in the
// PDF, where | adds no width (latex.ltx's \@arrayrule sets the rule
// between two negative half-widths), or its width with the array package,
// and || adds \doublerulesep. Each [formula, row, gaps, edges, base]
// counts only formulas with a table. gaps are the spaces between the
// glyphs of neighboring cells in the row, in ems of the formula, each a
// width or [width, rule, count]: rule is the distance from the left glyph
// to the middle of the rules between, or 'middle' for the middle of the
// space, and count the number of rules (1 if not given). The cells are
// those of the innermost table, as an array in an alignment.
// edges, if given, are [left, right]: from the middle of the array's left
// rule to the first glyph, and from the last glyph to the right rule.
// A side of edges that is null is not measured.
// base, if given, is a formula without rules whose spaces in the same row
// are subtracted, as the space between columns in footnotes is short for
// another reason. outer, if given, is [left, right]: from the nearest
// glyph of the formula outside the table, as a delimiter, to the middle
// of the array's left rule, and from the right rule to the nearest glyph
// after it, or null for a side not measured. Failures: [what, got, want]
const arrayRule = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container')].filter(m => m.querySelector('mjx-mtable'));
  const em = m => parseFloat(getComputedStyle(m).fontSize);
  // each cell's glyphs, [left, right, top, bottom], skipping empty cells
  const table = m => [...m.querySelectorAll('mjx-mtable')].findLast(t => !t.querySelector('mjx-mtable'));
  const cells = (m, row) => [...table(m)?.querySelectorAll('mjx-mtr')[row]?.children ?? []].flatMap(td => {
    const cs = [...td.querySelectorAll('mjx-c')].map(c => c.getBoundingClientRect());
    return cs.length ? [[Math.min(...cs.map(r => r.left)), Math.max(...cs.map(r => r.right)),
      Math.min(...cs.map(r => r.top)), Math.max(...cs.map(r => r.bottom))]] : [];
  });
  // the vertical rules beside a row: [left, right] of each border. A
  // cell's border in a table with collapsed borders is centered on the
  // cell's edge (CSS 2.1, 17.6.2).
  const rules = (m, top, bottom) => [...m.querySelectorAll('*')].flatMap(el => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    if (r.bottom <= top || r.top >= bottom) return [];
    const centered = s.display === 'table-cell' && s.borderCollapse === 'collapse';
    return [['Left', r.left, 1], ['Right', r.right, -1]].flatMap(([side, x, sign]) => {
      const width = parseFloat(s['border' + side + 'Width']);
      if (!width || s['border' + side + 'Style'] === 'none') return [];
      return [centered ? [x - width / 2, x + width / 2] : [Math.min(x, x + sign * width), Math.max(x, x + sign * width)]];
    });
  });
  const middle = list => (Math.min(...list.map(r => r[0])) + Math.max(...list.map(r => r[1]))) / 2;
  for (const [i, row, gaps, edges, base, outer] of ${JSON.stringify(want)}) {
    const m = formulas[i], glyphs = m ? cells(m, row) : [], what = \`formula \${i + 1}, row \${row + 1}\`;
    if (glyphs.length !== gaps.length + 1) { wrong.push([what, glyphs.length + ' cells', gaps.length + 1]); continue; }
    const size = em(m), top = Math.min(...glyphs.map(g => g[2])), bottom = Math.max(...glyphs.map(g => g[3]));
    const found = rules(m, top, bottom), from = base == null ? null : cells(formulas[base], row);
    gaps.forEach((gap, k) => {
      const [width, rule, count = 1] = Array.isArray(gap) ? gap : [gap], a = glyphs[k][1], b = glyphs[k + 1][0];
      // a rule may stand at a glyph's edge, as beside an @{} column
      const between = found.filter(r => r[0] + r[1] >= 2 * a - 1 && r[0] + r[1] <= 2 * b + 1);
      // a border of .07em is drawn a whole number of device pixels wide,
      // which the page cannot change: each rule counts as .07em
      const drawn = between.reduce((sum, r) => sum + 0.07 * size - (r[1] - r[0]), 0);
      const got = (b - a + drawn - (from ? from[k + 1][0] - from[k][1] : 0)) / size;
      if (Math.abs(got - width) > 0.01) wrong.push([\`\${what}: the space after column \${k + 1}\`, got.toFixed(4), width]);
      if (rule === undefined) {
        if (between.length) wrong.push([\`\${what}: after column \${k + 1}\`, 'a rule', 'none']);
      } else if (!between.length) {
        wrong.push([\`\${what}: after column \${k + 1}\`, 'no rule', 'a rule']);
      } else if (between.length !== count) {
        wrong.push([\`\${what}: the rules after column \${k + 1}\`, between.length, count]);
      } else {
        const at = (middle(between) - a) / size, place = rule === 'middle' ? (b - a) / 2 / size : rule;
        if (Math.abs(at - place) > 0.01) wrong.push([\`\${what}: the rule after column \${k + 1}, from its glyph\`, at.toFixed(4), place.toFixed(4)]);
      }
    });
    if (edges || outer) {
      // a rule may be centered on the glyph's edge, as inside @{}
      const left = found.filter(r => r[0] + r[1] <= 2 * glyphs[0][0] + 1);
      const right = found.filter(r => r[0] + r[1] >= 2 * glyphs.at(-1)[1] - 1);
      const middles = [left.length ? Math.max(...left.map(r => (r[0] + r[1]) / 2)) : null,
        right.length ? Math.min(...right.map(r => (r[0] + r[1]) / 2)) : null];
      // the glyphs of the formula outside the table
      const inside = table(m), others = [...m.querySelectorAll('mjx-c')].filter(c => !inside.contains(c))
        .map(c => c.getBoundingClientRect());
      middles.forEach((x, k) => {
        const side = k ? 'right' : 'left';
        if ((edges?.[k] ?? null) === null && (outer?.[k] ?? null) === null) return;
        if (x === null) { wrong.push([\`\${what}: the \${side} rule\`, 'none', 'a rule']); return; }
        if ((edges?.[k] ?? null) !== null) {
          const got = (k ? x - glyphs.at(-1)[1] : glyphs[0][0] - x) / size;
          if (Math.abs(got - edges[k]) > 0.01) wrong.push([\`\${what}: from the \${side} rule to the glyph\`, got.toFixed(4), edges[k]]);
        }
        if ((outer?.[k] ?? null) !== null) {
          const near = k ? others.filter(r => r.left >= x - 1).map(r => r.left) : others.filter(r => r.right <= x + 1).map(r => r.right);
          if (!near.length) { wrong.push([\`\${what}: a glyph outside the \${side} rule\`, 'none', 'a glyph']); return; }
          const got = (k ? Math.min(...near) - x : x - Math.max(...near)) / size;
          if (Math.abs(got - outer[k]) > 0.01) wrong.push([\`\${what}: from the glyph outside to the \${side} rule\`, got.toFixed(4), outer[k]]);
        }
      });
    }
  }
  return wrong;
})()`;
// (pdflatex, pdftotext -bbox for the glyphs and pdftocairo -svg for the
// rules, in bp of 72.27/72 pt, over 10.95pt, or over 9pt in the footnote)
const arrayRules = {
  'test-array-rule': [[0, 1, [[2.2275, 1.3525], 1.332]], [1, 0, [0.913, 0.914]], [2, 0, [[0.9133, 'middle'], 0.913]],
    [3, 0, [0.913, [0.9135, 'middle']]], [4, 0, [0.913, [0.9135, 'middle']]], [5, 0, [[1.0959, 'middle', 2], 0.913]],
    [6, 0, [[0.9132, 'middle']], [0.4564, 0.4566]], [7, 0, [[0.9132, 'middle']]], [8, 0, [0.913]],
    [9, 0, [[0, 'middle']], null, 10], [11, 0, [[0.9132, 'middle']]],
    // a partial frame, drawn by menclose, where the 1 is centered in a
    // column as wide as the a above it; r@{\,}|@{\,}l, where an @ after
    // the rule adds half its width (latex.ltx, \@classii); c@{}|c; an
    // array in align*; l|l
    [12, 0, [[0.9132, 'middle']], [0.4564, 0.4566]], [13, 1, [[0.9275, 0.4711]], [0.4709, 0.4566]],
    [14, 1, [[0.3516, 0.1667]]], [15, 0, [[0.4565, 0]]], [16, 0, [0.913, [0.9135, 'middle']]],
    [17, 0, [[0.9132, 'middle']]],
    // c|@{}c, where the @ after the rule adds half its width; |@{}c@{}|,
    // where it does at the left edge only
    [18, 0, [[0.4749, 0.4565]]], [19, 0, [], [0.0181, 0.0001]],
    // the delimiters of a matrix with rules at its edges, and letters
    // beside a full frame, beside @{}|c|@{}, and beside c|@{}, where the
    // @ after the rule adds half its width; c@{ }|c
    [20, 0, [], [0.4566, 0.4567], undefined, [0.0001, -0.0002]],
    [21, 0, [[0.9132, 'middle']], [0.4564, 0.4566], undefined, [0.0002, 0]],
    [22, 0, [], [0.4567, 0.4566], undefined, [-0.0001, 0.0183]],
    [23, 0, [], [null, 0.4566], undefined, [null, 0.0183]], [24, 0, [[0.4565, 0]]]],
  // (array.sty's | adds \arrayrulewidth, 0.4pt)
  'test-array-rule-array': [[0, 1, [[2.2641, 1.3707], 1.332]], [1, 0, [0.913, 0.914]], [2, 0, [[0.9498, 'middle'], 0.913]],
    [3, 0, [0.913, [0.95, 'middle']]], [4, 0, [0.913, [0.95, 'middle']]], [5, 0, [[1.1689, 'middle', 2], 0.913]],
    [6, 0, [[0.9497, 'middle']], [0.4751, 0.4749]], [7, 0, [[0.9497, 'middle']]], [8, 0, [0.913]],
    [9, 0, [[0.0445, 'middle']], null, 10], [11, 0, [[0.9497, 'middle']]],
    [12, 0, [[0.9497, 'middle']], [0.4751, 0.4749]], [13, 1, [[0.964, 0.4894]], [0.4892, 0.4749]],
    [14, 1, [[0.3698, 0.1849]]], [15, 0, [[0.4932, 0.0183]]], [16, 0, [0.913, [0.95, 'middle']]],
    [17, 0, [[0.9497, 'middle']]], [18, 0, [[0.4932, 0.475]]], [19, 0, [], [0.0183, 0.0181]],
    [20, 0, [], [0.4749, 0.475], undefined, [0.0183, 0.0181]],
    [21, 0, [[0.9497, 'middle']], [0.4751, 0.4749], undefined, [0.0182, 0.0183]],
    [22, 0, [], [0.4749, 0.475], undefined, [0.0184, 0.0181]],
    [23, 0, [], [null, 0.475], undefined, [null, 0.0182]], [24, 0, [[0.4932, 0.0184]]]],
  // (arydshln's : adds \arrayrulewidth as array.sty's | does, here 1pt)
  'test-array-rule-dash': [[0, 0, [[1.005, 'middle']]], [1, 0, [0.913, [1.005, 'middle']]], [2, 0, [0.913]],
    // :c:c: and |c:c: beside letters, whose edges MathJax draws as a
    // border of the table
    [3, 0, [[1.005, 'middle']], [0.5024, 0.5018], undefined, [0.0456, 0.0456]],
    [4, 0, [[1.005, 'middle']], [0.5024, 0.5018], undefined, [0.0456, 0.0456]]],
  // (arydshln's \ADLnullwide: | and : add no width, with the array
  // package and a 1pt \arrayrulewidth)
  'test-array-rule-nullwide': [[0, 0, [[0.913, 'middle']]], [1, 0, [0.913, [0.914, 'middle']]], [2, 0, [0.913]]],
};
// An empty table row (\\ with no cells) as tall as a row of text, as in
// the PDF, where both are a strut: each [what, distance, sum, tolerance]
// says that a distance across an empty row is the sum of distances
// across rows with none, in the same table or one beside it, within the
// tolerance (0.1em if none). A distance 'a1>a2' runs from the top of the
// word a1, or of a math letter, to the top of a2; '#a1' is the height of
// the table that holds a1, and a number is that many ems. A page's row
// is taller than the PDF's, so the sums use the page's own rows: in the
// PDF, measured with pdftotext -bbox, each holds to 0.0002em. A negative
// \\[len] after an empty row takes len off in the PDF (-0.5ex and -1.8ex
// of cmr10: 0.215em and 0.775em), and so on the page. An entry [what, 'color', word,
// color] says that the first row after the one that holds the word,
// past the rules between them, has the background color.
// Failures: [what, got, want]
const emptyRow = want => `(() => {
  const wrong = [], tops = new Map(), cells = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    if (n.parentElement.closest('mjx-assistive-mml, script, style')) continue;
    for (const m of n.data.matchAll(/\\b[a-z]\\d\\b/g)) {
      if (tops.has(m[0])) continue;
      const r = document.createRange();
      r.setStart(n, m.index);
      r.setEnd(n, m.index + m[0].length);
      tops.set(m[0], r.getBoundingClientRect().top);
      cells.set(m[0], n.parentElement);
    }
  }
  for (const c of document.querySelectorAll('mjx-c')) {
    if (c.closest('mjx-assistive-mml') || tops.has(c.textContent)) continue;
    tops.set(c.textContent, c.getBoundingClientRect().top);
    cells.set(c.textContent, c);
  }
  const size = parseFloat(getComputedStyle(document.body).fontSize);
  const measure = term => {
    if (term.startsWith('#')) {
      const table = cells.get(term.slice(1))?.closest('table');
      return table ? table.getBoundingClientRect().height : NaN;
    }
    const [a, b] = term.split('>');
    return tops.has(a) && tops.has(b) ? tops.get(b) - tops.get(a) : NaN;
  };
  for (const [what, distance, sum, tolerance = 0.1] of ${JSON.stringify(want)}) {
    if (distance === 'color') {
      let row = cells.get(sum)?.closest('tr')?.nextElementSibling;
      while (row?.matches('.hline')) row = row.nextElementSibling;
      const got = row ? getComputedStyle(row.cells[0]).backgroundColor : 'no row';
      if (got !== tolerance) wrong.push([what, got, tolerance]);
      continue;
    }
    const got = measure(distance) / size;
    const wanted = sum.reduce((s, term) => s + (typeof term === 'number' ? term * size : measure(term)), 0) / size;
    if (!(Math.abs(got - wanted) <= tolerance)) wrong.push([\`\${what} (\${distance})\`, got.toFixed(4) + 'em', wanted.toFixed(4) + 'em']);
  }
  return wrong;
})()`;
const rowStep = ['h2>h3'];
const emptyRowCommon = [
  // rows with no empty row: a rule adds a pixel at most
  ['a rule between rows', 'h1>h2', rowStep, 0.25],
  ['an empty row between two \\hline', 'a1>a2', ['a3>a4', 'a3>a4']],
  ['an empty row at the start, before an \\hline', '#a1', ['#a3', ...rowStep]],
  ['an empty row between two \\cline', 'b2>b3', ['b1>b2', 'b1>b2']],
  ['an empty row between rows with no rule', 'c2>c3', ['c1>c2', 'c1>c2']],
  ['an empty row at the end', '#d3', ['#d2', ...rowStep]],
  ['a row of empty cells', 'e2>e3', ['e1>e2', 'e1>e2']],
  ['an empty row ended by \\\\[6pt]', 'f2>f3', ['f1>f2', 'f3>f4']],
  ['an empty \\multicolumn', 'i2>i3', ['i1>i2', 'i1>i2']],
  ['an empty row ended by \\tabularnewline', 'l2>l3', ['l1>l2', 'l1>l2']],
  ['an empty row ended by \\\\*', 'l3>l4', ['l1>l2', 'l1>l2']],
  ['an empty row ended by \\\\[-0.5ex]', 'u2>u3', ['u1>u2', ...rowStep, -0.215], 0.08],
  ['an empty row in tabular*', 'g2>g3', ['g1>g2', 'g1>g2']],
  ['an empty row between two \\hline in a longtable', 'n2>n3', ['n1>n2', 'n1>n2']],
  ['an empty row between rows with no rule in a longtable', 'n4>n5', ['n3>n4', 'n3>n4']],
  // (MathJax sets the array from its source, which tex4ht passes
  // through: a guard of MathJax's rows, which tex8web leaves alone)
  ['an empty row in an array in math', '𝑞>𝑟', ['𝑝>𝑞', '𝑝>𝑞']],
];
const emptyRows = {
  'test-emptyrow': [...emptyRowCommon,
    ['an empty row at the start, with no rule', '#d1', ['#d2', ...rowStep]],
    ['an empty row at the end, after an \\hline', '#d4', ['#d5', ...rowStep]],
    ['an empty row ended by \\\\[-1.8ex]', 'r3>r4', ['r2>r3', 'r2>r3', -0.775], 0.03],
    ['an empty row ended by \\\\[-1.8ex] after an \\hline', 'r1>r2', ['r2>r3', 'r2>r3', -0.775], 0.1],
    ['an empty row in \\small', 's2>s3', ['s1>s2', 's1>s2']],
    ['a double \\hline', 'x1>x2', ['h1>h2'], 0.25],
    ['two empty rows', 'v1>v2', ['v2>v3', 'v2>v3', 'v2>v3']],
    ['an empty row in a p column', 'p2>p3', ['p1>p2', 'p1>p2']],
    ['an empty row after booktabs\' \\midrule', 'k2>k3', ['k1>k2', 'k3>k4']],
    ['an empty row in a tabular in a cell', 'w1>w2', ['w2>w3', 'w2>w3']]],
  'test-emptyrow-array': [...emptyRowCommon,
    ['an empty row in p columns', 'p2>p3', ['p1>p2', 'p1>p2']],
    ['a row of empty p cells', 'p3>p4', ['p1>p2', 'p1>p2']],
    ['an empty row in an m column', 'm2>m3', ['m1>m2', 'm1>m2']],
    ['an empty row in tabularx\'s X column', 'j2>j3', ['j1>j2', 'j1>j2']],
    ['an empty row in tabulary\'s L column', 'q2>q3', ['q1>q2', 'q1>q2']],
    ['an empty row after booktabs\' \\midrule', 'k2>k3', ['k1>k2', 'k3>k4']],
    ['two empty rows', 'v1>v2', ['v2>v3', 'v2>v3', 'v2>v3']]],
  'test-emptyrow-color': [['a rule between rows', 'h1>h2', rowStep, 0.25],
    ['an empty row colored by \\rowcolor', 't2>t3', ['t1>t2', 't1>t2']],
    ['the color of an empty row', 'color', 't2', 'rgb(128, 128, 128)'],
    ['an empty row in a colored column', 'z1>z2', ['z2>z3', 'z2>z3']]],
};
// Math too wide for a phone's column, which scrolls (tex8web.css),
// with an array whose rules are at its edges: each rule is drawn whole,
// the left ones at the scroll position 0 and the right ones at the end,
// as a box that scrolls clips what lies past its edges. ruleScrolls has
// the number of such boxes. A cell's border in a table with collapsed
// borders is centered on the cell's edge (CSS 2.1, 17.6.2).
const ruleScrolls = { 'test-array-rule-wide': 7 };
const ruleScrolled = `(() => {
  let checked = 0;
  const wrong = [];
  document.querySelectorAll('mjx-container[display], mjx-container[tex8web-wide], mjx-wide-part').forEach((box, i) => {
    const edges = side => [...box.querySelectorAll('*')].flatMap(el => {
      const s = getComputedStyle(el), width = parseFloat(s['border' + side + 'Width']);
      if (!width || s['border' + side + 'Style'] === 'none') return [];
      const r = el.getBoundingClientRect(), half = s.display === 'table-cell' && s.borderCollapse === 'collapse' ? width / 2 : 0;
      return [side === 'Left' ? r.left - half : r.right + half];
    });
    box.scrollLeft = 0;
    const left = edges('Left'), inside = box.getBoundingClientRect().left + box.clientLeft;
    if (!left.length) return;
    checked++;
    if (Math.min(...left) < inside - 0.25) wrong.push([i + 1, \`a left rule \${(inside - Math.min(...left)).toFixed(2)}px left of the box\`]);
    box.scrollLeft = box.scrollWidth;
    const right = edges('Right'), end = box.getBoundingClientRect().left + box.clientLeft + box.clientWidth;
    if (Math.max(...right) > end + 0.25) wrong.push([i + 1, \`a right rule \${(Math.max(...right) - end).toFixed(2)}px right of the box\`]);
    box.scrollLeft = 0;
  });
  return { checked, wrong };
})()`;
// The scripts of large operators, and what follows them, placed as TeX
// places them by the operator's width and italic correction, in ems of
// the formula: each [formula, character, place, distance], for the
// character's first glyph in the formula, inline or displayed, from the
// origin of the operator's first glyph, or of the last glyph of a fifth
// character if given. With 'start', the distance runs to the character's
// origin, as for scripts without \limits. With 'center', it runs to the
// center of the character's advance, as for limits.
// Failures: [what, got, want]
const mathScript = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container')];
  for (const [i, char, place, distance, from] of ${JSON.stringify(want)}) {
    const math = formulas[i], found = math ? [...math.querySelectorAll('mjx-c')].filter(c => !c.closest('mjx-assistive-mml')) : [];
    const op = from ? found.findLast(c => c.textContent === from) : found.find(c => /^[∫∬∭⨌∮∑⋃]+$/.test(c.textContent));
    const glyph = found.find(c => c.textContent === char);
    if (!op || !glyph) { wrong.push([\`formula \${i + 1}\`, 'no operator or no ' + char, char]); continue; }
    // (an mjx-c is drawn after its left padding, and its right padding is
    // the advance)
    const origin = c => c.getBoundingClientRect().left + parseFloat(getComputedStyle(c).paddingLeft);
    const at = place === 'start' ? origin(glyph) : (origin(glyph) + glyph.getBoundingClientRect().right) / 2;
    const got = (at - origin(op)) / parseFloat(getComputedStyle(math).fontSize);
    if (Math.abs(got - distance) > 0.01) wrong.push([\`formula \${i + 1}: \${char}'s \${place}\`, got.toFixed(3), distance]);
  }
  return wrong;
})()`;
// (measured in the PDF with \pdfsavepos. cmex10 and lmex10 give the text ∫
// and ∮ a width of 0.472 and an italic correction of 0.194, and the
// display ones 0.556 and 0.444. Without limits, a superscript starts at
// the width plus the italic correction, a subscript at the width, and a
// thin space follows the italic correction. With limits, the scripts'
// centers are half the italic correction right and left of the
// integral's. amsmath builds \iint and the others from single ∫s, 0.5em
// apart, or 0.667em in display style, the last with the scripts. With
// limits, it puts them in one operator, which has no italic correction,
// after a kern of -7mu, or -9mu in display style, and before one as
// large. ∑ and ⋃ have no italic correction. The italic correction of
// the last integral of \iint is also measured alone, as the distance
// from the subscript to the superscript)
const intScripts = [[0, '𝑎', 'start', 0.667], [1, '1', 'start', 0.667], [1, '0', 'start', 0.472],
  [2, '𝑥', 'start', 0.833], [3, '1', 'center', 0.431], [3, '0', 'center', 0.236],
  [6, '𝑛', 'start', 1.056], [7, '𝑎', 'start', 1.0], [8, '1', 'start', 1.0],
  [8, '0', 'start', 0.556], [9, '𝑥', 'start', 1.167], [10, '1', 'center', 0.722], [10, '0', 'center', 0.278],
  [13, '𝑛', 'center', 0.722], [14, '𝑎', 'start', 0.194, '0'], [15, '𝑎', 'start', 0.444, '0'],
  // (\iint's scripts, limits, and integrand from the first ∫'s origin,
  // measured in the PDF with \pdfsavepos: the second ∫ is 0.5em after
  // the first, or 0.667em in display style, and the limits are centered
  // on amsmath's operator)
  [4, '𝑎', 'start', 1.167], [5, '𝑎', 'center', 0.389], [11, '𝑎', 'start', 1.667], [12, '𝑎', 'center', 0.583],
  [14, '0', 'start', 0.972], [14, '𝑎', 'start', 1.167], [15, '0', 'start', 1.222], [15, '𝑎', 'start', 1.667],
  [16, '𝑥', 'start', 1.333], [17, '𝑥', 'start', 1.833]];
const mathScripts = {
  // (the displays of test-math-cal-ic: lmsy10's width and italic
  // correction before a parenthesis, a superscript, and x, from the
  // letter's origin, as in mathPitches)
  'test-math-cal-ic': [[61, '(', 'start', 0.617, 'E'], [62, '(', 'start', 0.617, 'E'], [63, '𝑥', 'start', 0.617, 'E'],
    [64, '𝑥', 'start', 0.799, 'T'], [65, '𝑥', 'start', 0.798, 'A'],
    // (then inline: x after an accented or overlined capital, at the
    // width and italic correction, as pdflatex's \hbox{$\hat{\mathcal{E}}$}
    // is 0.617em, \hbox{$\tilde{\mathcal{T}}$} 0.799em, and
    // \hbox{$\overline{\mathcal{X}}$} 0.860em; a superscript after the
    // italic correction and a subscript at the width, when both are
    // given; and a prime after the italic correction, then x after it,
    // as \hbox{$\mathcal{T}'$} is 1.055em)
    [68, '𝑥', 'start', 0.617, 'E'], [69, '𝑥', 'start', 0.799, 'T'], [70, '𝑥', 'start', 0.86, 'X'],
    [71, '2', 'start', 0.617, 'E'], [71, '𝑛', 'start', 0.528, 'E'], [72, '𝑛', 'start', 0.818, 'F'],
    [72, '𝑡', 'start', 0.719, 'F'], [73, '′', 'start', 0.818, 'F'], [74, '′', 'start', 0.799, 'T'],
    [74, '𝑥', 'start', 1.055, 'T'], [84, '2', 'start', 0.778, 'P'],
    // (a subscript in a word at the last letter's width, lmsy10's P, and
    // x after an overlined word at the last letter's width and italic
    // correction, as pdflatex gives 0.693em and the box of the overline
    // holds P's italic correction)
    [87, 'k', 'start', 0.696, 'P'], [88, '𝑥', 'start', 0.778, 'P']],
  // (\iint and \iiint with \limits, formulas 12, 13, 31, and 32: in the
  // PDF, both limits of each are centered 0.389em and 0.639em from the
  // first ∫'s origin, or 0.583em and 0.917em in display style, over
  // amsmath's operator. The scripts and integrands of the multiple
  // integrals are measured from the first ∫'s origin, as in intScripts)
  'test-math-int-ic': [[0, '𝑎', 'start', 0.667], [1, '1', 'start', 0.667], [1, '0', 'start', 0.472],
    [2, '0', 'start', 0.472], [3, '𝑥', 'start', 0.833], [4, '𝑎', 'center', 0.431], [5, '1', 'center', 0.431],
    [5, '0', 'center', 0.236], [6, '𝑎', 'start', 0.667], [7, '𝑎', 'start', 0.667], [8, '1', 'start', 0.667],
    [8, '0', 'start', 0.472], [10, '𝑎', 'start', 0.194, '𝑉'], [11, '𝑎', 'center', 0.389],
    [12, '𝑎', 'center', 0.639], [12, '𝑉', 'center', 0.639], [14, '𝑎', 'start', 0.667, '∫'],
    [16, '𝑎', 'start', 1.0], [17, '𝑛', 'start', 1.056], [18, '𝑛', 'start', 0.833],
    [19, '𝑎', 'start', 1.0], [20, '1', 'start', 1.0], [20, '0', 'start', 0.556], [21, '0', 'start', 0.556],
    [22, '𝑥', 'start', 1.167], [23, '𝑎', 'center', 0.722], [24, '1', 'center', 0.722], [24, '0', 'center', 0.278],
    [25, '𝑎', 'start', 1.0], [26, '𝑎', 'start', 1.0], [27, '1', 'start', 1.0], [27, '0', 'start', 0.556],
    [29, '𝑎', 'start', 0.444, '𝑉'], [30, '𝑎', 'center', 0.583], [31, '𝑎', 'center', 0.917],
    [31, '𝑉', 'center', 0.917], [33, '𝑎', 'start', 1.0, '∫'],
    [35, '𝑛', 'center', 0.722], [36, '𝑛', 'start', 1.444], [37, '𝑛', 'center', 0.556],
    // (an integrand after the scripts, and a subscript under \limits
    // alone. In an exponent, the PDF's integral is from cmex8 at 8pt,
    // whose italic correction is 0.151em of the text, where cmex10's
    // scaled to 8pt gives the page's 0.142)
    [38, '𝑥', 'start', 1.267], [39, '𝑥', 'start', 2.065], [40, '𝑥', 'start', 1.6], [41, '𝑥', 'start', 2.148],
    [42, '𝐷', 'center', 0.236], [43, '𝐶', 'center', 0.278], [44, '𝑡', 'start', 0.142, '0'],
    [45, '𝑎', 'start', 0.194, '0'], [46, '𝑎', 'start', 0.194, '0'], [47, '𝑎', 'start', 0.444, '0'],
    [48, '𝑎', 'start', 0.444, '0'],
    [9, '𝑎', 'start', 1.167], [10, '𝑉', 'start', 1.472], [10, '𝑎', 'start', 1.667], [13, '𝑎', 'start', 2.167],
    [15, '𝑥', 'start', 1.333], [28, '𝑎', 'start', 1.667], [29, '𝑉', 'start', 1.889], [29, '𝑎', 'start', 2.333],
    [32, '𝑎', 'start', 3.0], [34, '𝑥', 'start', 1.833]],
  'test-math-int-ic-10pt': intScripts,
  // (esint's \iint, \iiint, and \iiiint, single glyphs with italic
  // corrections of 0.194em, or 0.444em in display style: their limits are
  // centered half of it right and left of the center of the page's glyph
  // and its italic correction, as TeX centers them on esint's. Then esint's
  // \iint with scripts and an integrand, at the page's places, which do
  // not depend on amsmath's: the PDF's are 0.013em closer, and in display
  // style the subscript 0.167em closer, as esint10's glyphs differ)
  'test-math-int-ic-esint': [[0, '𝑎', 'center', 0.604], [0, '𝐷', 'center', 0.41],
    [1, '𝑎', 'center', 0.777], [1, '𝑉', 'center', 0.583], [2, '𝑎', 'center', 0.951], [2, '𝑉', 'center', 0.757],
    [3, '𝑎', 'center', 0.986], [3, '𝐷', 'center', 0.542], [4, '𝑎', 'center', 1.24], [4, '𝑉', 'center', 0.796],
    [5, '𝑎', 'start', 1.013], [6, '𝑥', 'start', 1.18], [7, '𝐷', 'start', 1.084], [7, '𝑎', 'start', 1.527],
    [7, '𝑥', 'start', 2.178]],
  'test-math-int-ic-cm': intScripts,
  // (lmex10 at 10pt in an 11pt document: the integrals' widths and italic
  // corrections times 10/10.95, but not the thin space or amsmath's kerns)
  'test-math-int-ic-exscale': [[0, '𝑎', 'start', 0.609], [1, '1', 'start', 0.609], [1, '0', 'start', 0.431],
    [2, '𝑥', 'start', 0.775], [3, '1', 'center', 0.393], [3, '0', 'center', 0.216],
    [6, '𝑛', 'start', 0.964], [7, '𝑎', 'start', 0.913], [8, '1', 'start', 0.913],
    [8, '0', 'start', 0.507], [9, '𝑥', 'start', 1.08], [10, '1', 'center', 0.66], [10, '0', 'center', 0.254],
    [13, '𝑛', 'center', 0.66], [14, '𝑎', 'start', 0.177, '0'], [15, '𝑎', 'start', 0.405, '0'],
    // (\iint's scripts, limits, and integrand from the first ∫'s origin,
    // measured in the PDF, as in intScripts)
    [4, '𝑎', 'start', 1.051], [5, '𝑎', 'center', 0.331], [11, '𝑎', 'start', 1.493], [12, '𝑎', 'center', 0.497],
    [14, '0', 'start', 0.873], [14, '𝑎', 'start', 1.051], [15, '0', 'start', 1.087], [15, '𝑎', 'start', 1.493],
    [16, '𝑥', 'start', 1.218], [17, '𝑥', 'start', 1.66]],
  // (lmr7's and lmr5's widths and italic corrections, at 0.7 and 0.5 of
  // the text: four words of \mathrm in a script and in a script of a
  // script, from B. Then words with scripts inside the group, from their
  // last letter: lmr10's g is 0.5em wide and its f 0.306em, with an italic
  // correction of 0.079em, and lmr7's f, at 0.7, 0.248em, with 0.05em.
  // Guards: scripts after the group, a superscript alone, and
  // \operatorname's word, after the italic correction)
  'test-math-name-ic-script': [[0, '𝐴', 'start', 2.657, 'B'], [1, '𝐴', 'start', 2.265, 'B'],
    [2, '2', 'start', 0.5, 'g'], [3, '2', 'start', 0.306, 'f'], [4, '2', 'start', 0.306, 'f'],
    [4, '3', 'start', 0.385, 'f'], [5, '2', 'start', 0.306, 'f'], [6, '2', 'start', 0.248, 'f'],
    [6, '3', 'start', 0.298, 'f'], [7, '2', 'start', 0.385, 'f'], [8, '2', 'start', 0.385, 'f'],
    [9, '2', 'start', 0.385, 'f']],
  // (amsmath's multiple integrals, measured in the PDF with \pdfsavepos
  // from the first ∫'s origin: the scripts, the integrand, and the
  // limits' centers, in text style, in a superscript, and in display
  // style. Then the limits of named operators, from the origin of a
  // letter of the name: TeX centers them on the name, with no shift for
  // the italic correction of its last letter, and starts a subscript in
  // text style at the name's width. \sup, \max, \sum, and a single
  // integral are guards. Then \iint with a subscript alone, with a lower
  // limit alone, and in a style other than the formula's, and a limit
  // wider than a name, an upper limit, and an operator of
  // \DeclareMathOperator*. In an exponent, formula 16, the PDF's ∫ signs
  // are cmex8's, each 0.031em wider than the page's, which are cmex10's
  // scaled to 8pt: the integrand is at 1.035em in the PDF)
  'test-math-multi-int': [[0, '𝑥', 'start', 1.333], [1, '𝑎', 'start', 1.167], [2, '𝑉', 'start', 0.972],
    [2, '𝑎', 'start', 1.167], [3, '𝑉', 'start', 1.472], [3, '𝑎', 'start', 1.667], [4, '𝑥', 'start', 2.333],
    [5, '𝑎', 'start', 2.167], [6, '𝑥', 'start', 2.833], [7, '𝑎', 'start', 2.667], [8, '𝑎', 'center', 0.389],
    [8, '0', 'center', 0.389], [9, '𝑎', 'center', 0.639], [9, '0', 'center', 0.639], [10, '𝑎', 'center', 0.889],
    [10, '0', 'center', 0.889], [11, '𝑎', 'center', 1.139], [11, '0', 'center', 1.139], [12, '𝑎', 'start', 1.167],
    [13, '𝑥', 'start', 1.791], [14, '𝑥', 'start', 1.333], [15, '𝑥', 'start', 0.974],
    [16, '𝑥', 'start', 1.833], [17, '𝑎', 'start', 1.667], [18, '𝑉', 'start', 1.222], [18, '𝑎', 'start', 1.667],
    [19, '𝑉', 'start', 1.889], [19, '𝑎', 'start', 2.333], [20, '𝑥', 'start', 3.167], [21, '𝑎', 'start', 3.0],
    [22, '𝑥', 'start', 3.667], [23, '𝑎', 'start', 3.5], [24, '𝑎', 'center', 0.583], [24, '0', 'center', 0.583],
    [25, '𝑎', 'center', 0.917], [25, '0', 'center', 0.917], [26, '𝑎', 'center', 1.25], [26, '0', 'center', 1.25],
    [27, '𝑎', 'center', 1.5], [27, '0', 'center', 1.5], [28, '𝑎', 'start', 1.667], [29, '𝑥', 'start', 2.291],
    [30, '𝑥', 'start', 1.833],
    [31, '𝑥', 'center', 0.609, 'i'], [32, '𝑛', 'start', 0.379, 'l'], [33, '𝑥', 'center', 1.391, 'l'],
    [34, '𝑥', 'center', 1.722, 'a'], [35, '𝑛', 'center', 1.534, 'l'], [36, '𝑥', 'center', 0.753, 's'],
    [37, '𝑥', 'center', 0.939, 'm'], [38, '1', 'center', 0.722], [38, '0', 'center', 0.278],
    [39, '𝑛', 'center', 0.722], [40, '𝑥', 'start', 1.218, 'i'],
    [41, '𝐷', 'start', 0.972], [41, '𝑥', 'start', 1.843], [42, '𝐷', 'start', 1.222], [42, '𝑥', 'start', 2.093],
    [43, '𝐷', 'center', 0.389], [43, '𝑥', 'start', 1.333], [44, '𝐷', 'center', 0.583], [44, '𝑥', 'start', 1.833],
    [45, '𝑎', 'start', 1.667], [46, '𝑥', 'start', 1.333], [47, 'i', 'start', 0.815, '𝑥'],
    [48, '𝑥', 'center', 0.609, 'i'], [48, '𝑎', 'center', 0.609, 'i'], [49, '𝑎', 'center', 1.722, 'a'],
    [50, '𝑥', 'center', 1.309, 'e'], [51, '𝑥', 'center', 0.192, 'f'], [52, '𝑥', 'start', 0.385, 'f'],
    // (\mathop{\rm f} and \mathop{\rm V}, one character in TeX: the lower
    // limit centered at half of lmr10's f, 0.306em wide, the upper one
    // its italic correction, 0.079em, further right, and a subscript at
    // the letter's width, without its italic correction)
    [53, '𝑥', 'center', 0.153, 'f'], [54, '𝑎', 'center', 0.232, 'f'], [55, '𝑥', 'start', 0.306, 'f'],
    [56, '𝑥', 'start', 0.75, 'V'], [57, '𝑥', 'center', 0.153, 'f'], [57, '𝑎', 'center', 0.232, 'f']],
  // (limits and an operator flush right under or over a wider part, as
  // \hfill at their start sets them: each from the origin of the last
  // glyph of the wider part, measured in a copy of the fixture's formulas
  // with \pdfsavepos at the ends, with the widths and italic corrections
  // of cmr10, cmmi10, and cmmi7 from tftopl. σ ends at the right of
  // ======, τ at the right of lim, ϕ at the right of nnnn, and χ at the
  // right of wwwwww, each with its italic correction)
  'test-mathhfil': [[28, '𝜎', 'start', 0.289, '='], [29, '𝜏', 'start', 0.384, 'm'],
    [30, '𝜙', 'start', 0.014, '𝑛'], [31, '𝜒', 'start', -0.028, '𝑤']],
};
// The glyphs of delimiters, radicals, and large operators, as tall and as
// wide as in the PDF, in ems of the formula: each [formula, selector,
// height, width], for the selector's first match in the formula, in inline
// and display formulas, with null for a size not checked. Failures:
// [what, got, want]
const mathSize = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container')];
  for (const [i, selector, height, width] of ${JSON.stringify(want)}) {
    const math = formulas[i], el = math && [...math.querySelectorAll(selector)].find(el => !el.closest('mjx-assistive-mml'));
    if (!el) { wrong.push([\`formula \${i + 1}\`, 'no ' + selector, selector]); continue; }
    const box = el.getBoundingClientRect(), em = parseFloat(getComputedStyle(math).fontSize);
    for (const [what, got, value] of [['height', box.height / em, height], ['width', box.width / em, width]]) {
      if (value !== null && Math.abs(got - value) > 0.01) wrong.push([\`formula \${i + 1}: \${selector}'s \${what}\`, got.toFixed(3), value]);
    }
  }
  return wrong;
})()`;
// The number of formulas escaped in a document's listings outside its
// headings and footnotes, and the size of each, which the PDF sets in the
// size of the listing's text: each is typeset inside its listing, in the
// size of the document's first formula, which is in the text, or in a
// given fraction of it, by its listing's first word (sm: a \small
// basicstyle at 10pt, 9pt).
// Failures: [what, got, want]
const listingMath = {
  'test-listing-mathescape': [28, { sm: 0.9 }],
  'test-listing-mathescape-hyperref': [28, { sm: 0.9 }],
  'test-listing-escape-math': [10, {}],
  'test-verbatim-commandchars-math': [2, {}],
};
const listingMathSize = ([count, sizes]) => `(() => {
  const wrong = [], text = document.querySelector('main mjx-container'), sizes = ${JSON.stringify(sizes)};
  const formulas = [...document.querySelectorAll(':is(pre, code) mjx-container')]
    .filter(math => !math.closest('h1, h2, h3, h4, h5, h6, .footnotes, .tex8web-sidenote'));
  if (formulas.length !== ${count}) wrong.push(['formulas in listings', formulas.length, ${count}]);
  if (!text || text.closest('pre, code')) return [...wrong, ['the first formula', 'none in the text', 'one']];
  const base = parseFloat(getComputedStyle(text).fontSize);
  for (const math of formulas) {
    const label = math.getAttribute('aria-label');
    const want = base * (sizes[math.closest('pre, code').textContent.match(/\\w+/)?.[0]] ?? 1);
    const got = parseFloat(getComputedStyle(math).fontSize);
    if (Math.abs(got - want) > 0.01) wrong.push([\`the font size of "\${label}"\`, got, want]);
  }
  return wrong;
})()`;
const mathSizes = {
  // (lmex10 at 10pt in an 11pt document: TeX's boxes, but for the built
  // parenthesis's height, the radical's width, and the bar's height,
  // measured on the page, where TeX's are 6.027, 0.913, and 1.644. TeX
  // builds a delimiter from whole pieces, and Latin Modern Math's √ is
  // wider than lmex10's)
  'test-math-exscale': [[0, 'mjx-c.mjx-c28', 1.096, 0.419], [1, 'mjx-stretchy-v.mjx-c28', 6.208, 0.799],
    [2, 'mjx-c.mjx-c221A', 2.192, 0.931], [3, 'mjx-stretchy-v.mjx-c2016', 1.674, 0.507], [3, 'mjx-c.mjx-c2211', null, 1.319]],
  // (a fraction's bar and the fraction: TeX's numerator, V with its italic
  // correction, and the null delimiter space of 1.2pt on each side. Then
  // the heights of fractions whose parts are placed by the bar's
  // thickness, of 0.04em, of a \genfrac's 2.5pt, and of a \binom's
  // fraction, placed by the default rule thickness, then of a \genfrac's
  // 0.6pt and an \above's 1pt, measured on the page, where TeX's are
  // 1.530, 2.363, 1.520, 2.150, 1.580, and 1.700: mathjax-modern's
  // parentheses are 0.004em shorter than lmr10's)
  'test-math-frac-bar': [[0, 'mjx-line', null, 0.805], [0, 'mjx-frac', null, 1.045], [1, 'mjx-line', null, 0.805],
    [1, 'mjx-frac', null, 0.805], [2, 'mjx-frac', null, 0.805], [3, 'mjx-frac', 1.521, null], [4, 'mjx-frac', 2.354, null],
    [5, 'mjx-frac', 1.512, null], [6, 'mjx-frac', 2.143, null], [9, 'mjx-frac', 1.571, null],
    [10, 'mjx-frac', 1.691, null]],
  // (TeX's boxes: the radical with the kern above its bar, 1.24em, and
  // its first size, 1.2em, which MathJax's clearances made a size larger.
  // The bar and the space below it, over the 1em of the bracket, are TeX's
  // 1.145 and 1.194 plus 0.0225: the bar's border is laid out at least
  // 1px thick, 0.0625em at the checks' 16px)
  'test-math-radical': [[0, 'mjx-sqrt', 1.24, null], [0, 'mjx-sqrt > mjx-box', 1.167, null],
    [1, 'mjx-sqrt > mjx-box', 1.216, null], [1, 'mjx-surd', 1.2, null],
    [2, 'mjx-surd', 1.2, null]],
  // (cmex's display ∑ and ⨁, 1.6em tall; the ∑ with its limits,
  // measured on the page, where TeX's box is 2.964em: MathJax's box has
  // the 0.1em kern below the limits, which is not drawn, and the limits'
  // boxes are 0.017em taller; and TeX's radical over the ∑, built from
  // cmex's pieces)
  'test-math-display-op': [[0, 'mjx-c.mjx-c2211', 1.6, 1.444], [0, 'mjx-munderover', 2.881, null],
    [1, 'mjx-surd mjx-stretchy-v', 3.6, null], [2, 'mjx-c.mjx-c2A01', 1.6, 1.511]],
  // (a fraction and a radical whose parts are placed by the rule of their
  // level: in a script with lmex10, TeX's 1.12em; in a script of a script,
  // measured on the page, where TeX's is 0.528em, as Latin Modern Math's
  // surd is taller than lmex10's; a \binom in a script, measured on the
  // page, where TeX's is 1.12em; and in a script with amsmath's cmex7,
  // TeX's 1.102em)
  'test-math-script-rule': [[1, 'mjx-frac', 1.12, null], [8, 'mjx-sqrt', 0.539, null], [14, 'mjx-frac', 1.201, null]],
  'test-math-script-rule-cm': [[0, 'mjx-frac', 1.102, null]],
  // (the [ of lmr8 and lmr6 at 8pt and 6pt in an 11pt document: height
  // plus depth 1em in both TFM files, as in lmr10 and MathJax's font, times
  // 8/10.95 and 6/10.95)
  'test-math-script-size': [[0, 'mjx-c.mjx-c5B', 0.731, null], [1, 'mjx-c.mjx-c5B', 0.731, null],
    [2, 'mjx-c.mjx-c5B', 0.548, null], [3, 'mjx-c.mjx-c5B', 0.548, null], [4, 'mjx-c.mjx-c5B', 0.548, null],
    [5, 'mjx-c.mjx-c5B', 0.731, null], [6, 'mjx-c.mjx-c5B', 0.548, null]],
  // (a script's glyphs in the fonts of its size, and a bold and a
  // calligraphic script in the fonts of the text size: lmmi8's a, lmr8's
  // 0, and lmsy8's minus at 8pt, and lmmi6's a at 6pt, in an 11pt
  // document)
  'test-math-script-font': [[0, 'mjx-c.LM-MI8', null, 0.412], [2, 'mjx-c.LM-R8', null, 0.388],
    [3, 'mjx-c.LM-SY8', null, 0.604], [4, 'mjx-c.LM-MI6', null, 0.370],
    [8, 'mjx-c.mjx-c1D41A:not([class*="LM-"])', null, null], [9, 'mjx-c.mjx-c41.LM-C', null, null]],
  'test-math-script-font-10pt': [[0, 'mjx-c.LM-MI7', null, 0.434], [2, 'mjx-c.LM-R7', null, 0.399],
    [3, 'mjx-c.LM-SY7', null, 0.625], [4, 'mjx-c.LM-MI5', null, 0.387]],
  'test-math-script-font-lm10': [[0, 'mjx-c.LM-MI7', null, 0.434], [2, 'mjx-c.LM-R7', null, 0.399],
    [3, 'mjx-c.LM-SY7', null, 0.625], [4, 'mjx-c.LM-MI5', null, 0.387]],
  // (the primes in lmsy8 and lmsy6 in an 11pt document, one, two, and
  // three, lmsy10's at the text level, a formula that ends at a prime:
  // lmmi10's f, its italic correction, the prime, and \scriptspace, and
  // four primes in lmsy8 and lmsy6; then cmsy7 and cmsy5 in a 10pt
  // document, cmsy8 and cmsy6 in a 12pt one, and, in a 14.4pt one,
  // lmsy10 at 10pt, one to four primes, lmsy7 at 7pt, one and two, and
  // lmsy10)
  'test-math-script-prime': [[1, 'mjx-c.LM-SY8', null, 0.211], [2, 'mjx-c.LM-SY8', null, 0.421],
    [3, 'mjx-c.LM-SY8', null, 0.632], [7, 'mjx-c.LM-SY6', null, 0.2],
    [10, 'mjx-c.mjx-c2032:not([class*="LM-"])', null, 0.275], [13, 'mjx-c.LM-SY6', null, 0.2],
    [15, 'mjx-math', null, 0.853], [17, 'mjx-c.LM-SY8', null, 0.211], [18, 'mjx-c.LM-SY8', null, 0.842],
    [19, 'mjx-c.LM-SY6', null, 0.802]],
  'test-math-script-prime-10pt': [[0, 'mjx-c.LM-SY7', null, 0.231], [1, 'mjx-c.LM-SY7', null, 0.461],
    [3, 'mjx-c.LM-SY5', null, 0.22], [4, 'mjx-c.mjx-c2032:not([class*="LM-"])', null, 0.275]],
  'test-math-script-prime-12pt': [[0, 'mjx-c.LM-SY8', null, 0.192], [2, 'mjx-c.LM-SY6', null, 0.183],
    [3, 'mjx-c.mjx-c2032:not([class*="LM-"])', null, 0.275]],
  'test-math-script-prime-14pt': [[0, 'mjx-c.mjx-c2032:not([class*="LM-"])', null, 0.191],
    [1, 'mjx-c.mjx-c2033:not([class*="LM-"])', null, 0.382], [2, 'mjx-c.mjx-c2034:not([class*="LM-"])', null, 0.573],
    [3, 'mjx-c.mjx-c2057:not([class*="LM-"])', null, 0.764], [4, 'mjx-c.LM-SY7', null, 0.16],
    [5, 'mjx-c.LM-SY7', null, 0.32], [6, 'mjx-c.mjx-c2032:not([class*="LM-"])', null, 0.275]],
  // (the accents' widths in rm-lmr8 at 8pt and rm-lmr6 at 6pt in an 11pt
  // document, and in rm-lmr10 at the text level)
  'test-math-script-accent': [[0, 'mjx-over mjx-c.LM-R8', null, 0.388], [1, 'mjx-over mjx-c.LM-R6', null, 0.335],
    [2, 'mjx-over mjx-c.LM-R8', null, 0.388], [3, 'mjx-over mjx-c.LM-R6', null, 0.335],
    [4, 'mjx-over mjx-c.LM-R8', null, 0.216], [5, 'mjx-over mjx-c.LM-R6', null, 0.193],
    [6, 'mjx-over mjx-c.LM-R8', null, 0.388], [7, 'mjx-over mjx-c.LM-R8', null, 0.388],
    [8, 'mjx-over mjx-c.LM-R6', null, 0.335], [9, 'mjx-over mjx-c.LM-R6', null, 0.335],
    [10, 'mjx-over mjx-c.LM-R8', null, 0.388], [11, 'mjx-over mjx-c.LM-R8', null, 0.388],
    [12, 'mjx-over mjx-c.LM-R6', null, 0.335], [13, 'mjx-over mjx-c.LM-R6', null, 0.335],
    [14, 'mjx-over mjx-c.LM-R8', null, 0.388], [15, 'mjx-over mjx-c.LM-R8', null, 0.388],
    [16, 'mjx-over mjx-c.LM-R6', null, 0.335], [17, 'mjx-over mjx-c.LM-R6', null, 0.335],
    [18, 'mjx-over mjx-c.LM-R8', null, 0.216], [19, 'mjx-over mjx-c.LM-R8', null, 0.216],
    [20, 'mjx-over mjx-c.LM-R6', null, 0.193], [21, 'mjx-over mjx-c.LM-R6', null, 0.193],
    [22, 'mjx-over mjx-c.LM-R8', null, 0.388], [23, 'mjx-over mjx-c.LM-R8', null, 0.388],
    [24, 'mjx-over mjx-c.LM-R6', null, 0.335], [25, 'mjx-over mjx-c.LM-R6', null, 0.335],
    [26, 'mjx-over mjx-c.LM-R8', null, 0.388], [27, 'mjx-over mjx-c.LM-R8', null, 0.388],
    [28, 'mjx-over mjx-c.LM-R6', null, 0.335], [29, 'mjx-over mjx-c.LM-R6', null, 0.335],
    [30, 'mjx-over mjx-c.LM-R8', null, 0.388], [31, 'mjx-over mjx-c.LM-R8', null, 0.388],
    [32, 'mjx-over mjx-c.LM-R6', null, 0.335], [33, 'mjx-over mjx-c.LM-R6', null, 0.335],
    [34, 'mjx-over mjx-c.LM-R8', null, 0.388], [35, 'mjx-over mjx-c.LM-R8', null, 0.388],
    [36, 'mjx-over mjx-c.LM-R6', null, 0.335], [37, 'mjx-over mjx-c.LM-R6', null, 0.335],
    [38, 'mjx-over mjx-c.LM-R8', null, 0.388], [39, 'mjx-over mjx-c.LM-R8', null, 0.388],
    [40, 'mjx-over mjx-c.LM-R6', null, 0.335], [41, 'mjx-over mjx-c.LM-R6', null, 0.335],
    [42, 'mjx-over mjx-c.LM-R8', null, 0.581], [43, 'mjx-over mjx-c.LM-R8', null, 0.581],
    [44, 'mjx-over mjx-c.LM-R6', null, 0.491], [45, 'mjx-over mjx-c.LM-R6', null, 0.491],
    [46, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [47, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5],
    [48, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [49, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.278],
    [50, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [51, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5],
    [52, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [53, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5],
    [54, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [55, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.75],
    [56, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [57, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5]],
  // (in cmr7 at 7pt and cmr5 at 5pt in a 10pt document, and in cmr10)
  'test-math-script-accent-10pt': [[0, 'mjx-over mjx-c.LM-R7', null, 0.399], [1, 'mjx-over mjx-c.LM-R5', null, 0.34],
    [2, 'mjx-over mjx-c.LM-R7', null, 0.399], [3, 'mjx-over mjx-c.LM-R5', null, 0.34],
    [4, 'mjx-over mjx-c.LM-R7', null, 0.226], [5, 'mjx-over mjx-c.LM-R5', null, 0.201],
    [6, 'mjx-over mjx-c.LM-R7', null, 0.399], [7, 'mjx-over mjx-c.LM-R7', null, 0.399],
    [8, 'mjx-over mjx-c.LM-R5', null, 0.34], [9, 'mjx-over mjx-c.LM-R5', null, 0.34],
    [10, 'mjx-over mjx-c.LM-R7', null, 0.399], [11, 'mjx-over mjx-c.LM-R7', null, 0.399],
    [12, 'mjx-over mjx-c.LM-R5', null, 0.34], [13, 'mjx-over mjx-c.LM-R5', null, 0.34],
    [14, 'mjx-over mjx-c.LM-R7', null, 0.399], [15, 'mjx-over mjx-c.LM-R7', null, 0.399],
    [16, 'mjx-over mjx-c.LM-R5', null, 0.34], [17, 'mjx-over mjx-c.LM-R5', null, 0.34],
    [18, 'mjx-over mjx-c.LM-R7', null, 0.226], [19, 'mjx-over mjx-c.LM-R7', null, 0.226],
    [20, 'mjx-over mjx-c.LM-R5', null, 0.201], [21, 'mjx-over mjx-c.LM-R5', null, 0.201],
    [22, 'mjx-over mjx-c.LM-R7', null, 0.399], [23, 'mjx-over mjx-c.LM-R7', null, 0.399],
    [24, 'mjx-over mjx-c.LM-R5', null, 0.34], [25, 'mjx-over mjx-c.LM-R5', null, 0.34],
    [26, 'mjx-over mjx-c.LM-R7', null, 0.399], [27, 'mjx-over mjx-c.LM-R7', null, 0.399],
    [28, 'mjx-over mjx-c.LM-R5', null, 0.34], [29, 'mjx-over mjx-c.LM-R5', null, 0.34],
    [30, 'mjx-over mjx-c.LM-R7', null, 0.399], [31, 'mjx-over mjx-c.LM-R7', null, 0.399],
    [32, 'mjx-over mjx-c.LM-R5', null, 0.34], [33, 'mjx-over mjx-c.LM-R5', null, 0.34],
    [34, 'mjx-over mjx-c.LM-R7', null, 0.399], [35, 'mjx-over mjx-c.LM-R7', null, 0.399],
    [36, 'mjx-over mjx-c.LM-R5', null, 0.34], [37, 'mjx-over mjx-c.LM-R5', null, 0.34],
    [38, 'mjx-over mjx-c.LM-R7', null, 0.399], [39, 'mjx-over mjx-c.LM-R7', null, 0.399],
    [40, 'mjx-over mjx-c.LM-R5', null, 0.34], [41, 'mjx-over mjx-c.LM-R5', null, 0.34],
    [42, 'mjx-over mjx-c.LM-R7', null, 0.59], [43, 'mjx-over mjx-c.LM-R7', null, 0.59],
    [44, 'mjx-over mjx-c.LM-R5', null, 0.49], [45, 'mjx-over mjx-c.LM-R5', null, 0.49],
    [46, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [47, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5],
    [48, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [49, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.278],
    [50, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [51, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5],
    [52, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [53, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5],
    [54, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [55, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.75],
    [56, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5], [57, 'mjx-over mjx-c:not([class*="LM-"])', null, 0.5]],
  // (math in text of other sizes: the a of a script in the fonts and at
  // the size of LaTeX's math sizes for the formula's own text size, lmmi's
  // and cmmi's widths at 5 to 8pt (fontmath.ltx), in ems of the formula.
  // In an 11pt document: in a \section at 14.4pt, a script at 10pt in
  // MathJax's font, whose abc is 0.966em, where lmmi8 at the body's 0.731
  // gives 0.984em; in the body, lmmi8 at 8pt and lmmi6 at 6pt in a script
  // of a script; in a footnote and \footnotesize at 9pt, lmmi6 at 6pt and
  // lmmi5 at 5pt; in \small at 10pt, lmmi7 at 7pt, also in a paragraph and
  // a tabular; in \large at 12pt, lmmi8 at 8pt)
  'test-math-other-sizes': [[0, 'mjx-script > mjx-texatom', null, 0.966], [4, 'mjx-c.LM-MI8', null, 0.412],
    [8, 'mjx-c.LM-MI6', null, 0.370], [9, 'mjx-c.LM-MI6', null, 0.450], [13, 'mjx-c.LM-MI5', null, 0.430],
    [14, 'mjx-c.LM-MI7', null, 0.434], [16, 'mjx-c.LM-MI6', null, 0.450], [18, 'mjx-c.LM-MI8', null, 0.376],
    [21, 'mjx-c.LM-MI7', null, 0.434], [22, 'mjx-c.LM-MI7', null, 0.434], [23, 'mjx-c.LM-MI7', null, 0.434],
    [26, 'mjx-c.LM-MI7', null, 0.434]],
  // (a 10pt document: in a \section at 14.4pt, 10pt in MathJax's font; in
  // the body, cmmi7 at 7pt; in a footnote at 8pt, cmmi6 at 6pt; in \small
  // at 9pt, cmmi6 at 6pt; in \large at 12pt, cmmi8 at 8pt)
  'test-math-other-sizes-10pt': [[0, 'mjx-script > mjx-texatom', null, 0.966], [4, 'mjx-c.LM-MI7', null, 0.434],
    [8, 'mjx-c.LM-MI6', null, 0.506], [12, 'mjx-c.LM-MI6', null, 0.450], [14, 'mjx-c.LM-MI8', null, 0.376],
    // (a display sum from cmex10 at 10pt, 1.444em in the body and 1.805em
    // in a footnote at 8pt)
    [16, 'mjx-c.mjx-c2211', null, 1.444], [17, 'mjx-c.mjx-c2211', null, 1.805]],
  // (an 11pt report: in a chapter and an appendix's chapter at 24.88pt,
  // abc at 20pt in MathJax's font, 1.160em, where the body's sizes give
  // 1.081em; a display sum from lmex10 at 10pt, 1.444em of
  // it, in a \section at 14.4pt, 1.003em, in the body, 1.319em, and in a
  // footnote at 9pt, 1.604em)
  'test-math-other-sizes-report': [[0, 'mjx-script > mjx-texatom', null, 1.160],
    [1, 'mjx-c.mjx-c2211', null, 1.003], [2, 'mjx-c.mjx-c2211', null, 1.319], [3, 'mjx-c.mjx-c2211', null, 1.604],
    [4, 'mjx-script > mjx-texatom', null, 1.160]],
  // (a 12pt document: in a \section at 17.28pt, 12pt in MathJax's font,
  // whose a is 0.529em where cmmi12's is 0.514em; in the body, cmmi8 at 8pt;
  // in a footnote at 10pt, cmmi7 at 7pt; in \small at 10.95pt, cmmi8 at
  // 8pt; in \large at 14.4pt, 10pt in MathJax's font)
  'test-math-other-sizes-12pt': [[0, 'mjx-script > mjx-texatom', null, 0.966], [4, 'mjx-c.LM-MI8', null, 0.376],
    [8, 'mjx-c.LM-MI7', null, 0.434], [12, 'mjx-c.LM-MI8', null, 0.412], [14, 'mjx-script > mjx-texatom', null, 0.966]],
  // (an 11pt document: in the title at 17.28pt, abc at 12pt in MathJax's
  // font, 0.966em; in the abstract at 10pt, an align in small, a list in
  // small, lmmi7; in a \section at 14.4pt, a script of a script in lmmi7
  // at 7pt, 0.301em; in a \subsection at 12pt, lmmi8; \footnotesize in a
  // paragraph, lmmi6; at 13pt, abc at 0.7 of it in MathJax's font,
  // 0.974em; \normalsize in \small, lmmi8 at the body's 0.731; in a
  // footnote, a prime in lmsy6, an accent, \mathrm, and \text in lmr6)
  'test-math-other-sizes-places': [[0, 'mjx-script > mjx-texatom', null, 0.966], [1, 'mjx-c.LM-MI7', null, 0.434],
    [4, 'mjx-c.LM-MI7', null, 0.301], [5, 'mjx-c.LM-MI8', null, 0.376], [7, 'mjx-c.LM-MI6', null, 0.450],
    [9, 'mjx-c.LM-MI7', null, 0.434], [10, 'mjx-script > mjx-texatom', null, 0.974], [11, 'mjx-c.LM-MI7', null, 0.434],
    [12, 'mjx-c.LM-MI8', null, 0.412], [13, 'mjx-c.LM-SY6', null, 0.244], [14, 'mjx-c.LM-R6', null, 0.406],
    [15, 'mjx-c.LM-R6', null, 0.406], [16, 'mjx-c.LM-R6', null, 0.667]],
  // (amsart's title at the body's 10pt in bold: cmmi7 at 7pt, as in the
  // body)
  'test-math-other-sizes-amsart': [[1, 'mjx-c.LM-MI7', null, 0.434], [4, 'mjx-c.LM-MI7', null, 0.434]],
};
// The weight of glyphs, as their ink's area in square ems of their font
// size: each [formula, selector, area], for the selector's first match.
// The glyph is drawn alone on a canvas at 1000px, a size at which its
// edges add less than 1 percent. Failures: [what, got, want]
const mathInk = want => `(() => {
  const wrong = [], formulas = [...document.querySelectorAll('mjx-container')];
  const size = 1000, canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  for (const [i, selector, area] of ${JSON.stringify(want)}) {
    const el = formulas[i] && [...formulas[i].querySelectorAll(selector)].find(el => !el.closest('mjx-assistive-mml'));
    if (!el) { wrong.push([\`formula \${i + 1}\`, 'no ' + selector, selector]); continue; }
    ctx.font = \`\${size}px \${getComputedStyle(el).fontFamily}\`;
    const box = ctx.measureText(el.textContent);
    canvas.width = Math.ceil(box.actualBoundingBoxLeft + box.actualBoundingBoxRight) + 2;
    canvas.height = Math.ceil(box.actualBoundingBoxAscent + box.actualBoundingBoxDescent) + 2;
    ctx.font = \`\${size}px \${getComputedStyle(el).fontFamily}\`;
    ctx.fillText(el.textContent, box.actualBoundingBoxLeft + 1, box.actualBoundingBoxAscent + 1);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let ink = 0;
    for (let k = 3; k < pixels.length; k += 4) ink += pixels[k];
    const got = ink / 255 / size ** 2;
    if (Math.abs(got / area - 1) > 0.02) wrong.push([\`formula \${i + 1}: \${selector}'s ink\`, got.toFixed(4), area]);
  }
  return wrong;
})()`;
const mathInks = {
  // (the areas of the PDF's glyphs, from the outlines of lmsy10, lmbsy10,
  // and lmex10)
  'test-math-glyph-weight': [[0, 'mjx-c', 0.1217], [1, 'mjx-c', 0.1238], [2, 'mjx-c', 0.2042], [3, 'mjx-c.mjx-c2C6', 0.0241],
    [4, 'mjx-c.mjx-c2DC', 0.0453], [5, 'mjx-c.mjx-c2211', 0.1834], [6, 'mjx-c.mjx-c28', 0.1728], [7, 'mjx-c.mjx-c5B', 0.2150],
    [8, 'mjx-c.mjx-c2211', 0.3696]],
};
// The mark of each \thanks as large as in the PDF: the font size of its
// glyph as a share of the size of the text beside it, the text before
// span.thank-mark in the title block, and the note's text after the mark
// that starts the note's footnote aside (linked to an id tk-<n>), each
// mark in the order of the page. Failures: [what, got, want]
const thankMark = want => `(() => {
  const wrong = [], marks = [...document.querySelectorAll("span.thank-mark, aside.footnotetext span.footnote-mark a[id^='tk-'] > sup")], want = ${JSON.stringify(want)};
  if (marks.length !== want.length) wrong.push(['marks', marks.length, want.length]);
  const size = node => parseFloat(getComputedStyle(node.parentElement).fontSize);
  // (an empty inline block sits on the baseline of the text it follows)
  const baseline = node => {
    const probe = document.createElement('span');
    probe.style.display = 'inline-block';
    node.after(probe);
    const y = probe.getBoundingClientRect().bottom;
    probe.remove();
    return y;
  };
  marks.forEach((mark, i) => {
    const note = mark.closest('aside.footnotetext'), block = mark.parentElement.closest('h1, h2, div, p');
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT), texts = [];
    while (walker.nextNode()) if (walker.currentNode.data.trim()) texts.push(walker.currentNode);
    const own = texts.filter(t => mark.contains(t)), glyph = own.at(-1);
    const outside = texts.filter(t => !t.parentElement.closest('span.thank-mark, span.footnote-mark, mjx-container'));
    const beside = note ? outside.find(t => mark.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING)
      : outside.findLast(t => mark.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_PRECEDING);
    if (!glyph || !beside) { wrong.push([\`mark \${i + 1}\`, 'no glyph or no text beside it', 'both']); return; }
    // (within 2 percent: tex4ht's rule for the text's font class cuts its
    // size to a whole percent of tex4ht's base size, 11pt for 10.95pt,
    // and its design size to whole points, as 17 of 17.28 for cmr17)
    const got = size(glyph) / size(beside);
    if (Math.abs(got / want[i] - 1) > 0.02) wrong.push([\`mark \${i + 1} (\${glyph.data.trim()})'s size of "\${beside.data.trim()}"\`, got.toFixed(3), want[i]]);
    // (raised: the PDF raises it by 0.36 of the text's size, the shift of
    // a superscript in cmsy, and html4.4ht's vertical-align: super by
    // about a third of the block's size, from 0.21 to 0.49 of the text's)
    const raise = (baseline(beside) - baseline(glyph)) / size(beside);
    if (raise < 0.15 || raise > 0.6) wrong.push([\`mark \${i + 1}'s raise above "\${beside.data.trim()}", in its size\`, raise.toFixed(3), '0.15 to 0.6']);
  });
  return wrong;
})()`;
// Text set smaller than the body, with the body's line pitch scaled by
// the PDF's \baselineskip at its size over the body's: footnotes, the
// abstract, a quotation, a paragraph of a \small group, a bibliography's
// entries, and amsart's addresses. The pitch is measured from the line
// boxes of the text, never from a computed line-height: the body's from
// the bare text of the first paragraph whose bare text has three lines or
// more, and each block's from the bottoms of its largest font span's
// lines, each gap within 0.25px. A block of one line is not measured.
// want: the ratio of each kind, or of each block of a kind in the order
// of the page, where null is a block that keeps the line height the page
// gives it, and the count of blocks measured. The body's pitch is Latin
// Modern's in every font, 23px for 16px text. Failures: [what, got,
// want]
const smallLeading = want => `(() => {
  const wrong = [], range = document.createRange(), want = ${JSON.stringify(want)};
  const bottoms = nodes => {
    const ys = [];
    for (const node of nodes) {
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width) ys.push(r.bottom);
    }
    return [...new Set(ys.map(y => Math.round(y * 100) / 100))].sort((a, b) => a - b)
      .filter((y, i, all) => i === 0 || y - all[i - 1] > 2);
  };
  const gaps = lines => lines.slice(1).map((y, i) => y - lines[i]);
  const bare = p => [...p.childNodes].filter(node => node.nodeType === Node.TEXT_NODE && node.data.trim());
  const paragraph = [...document.querySelectorAll('main p')].find(p => gaps(bottoms(bare(p))).length >= 2);
  if (!paragraph) return [['the body paragraph', 'fewer than three lines', 'three or more']];
  const body = gaps(bottoms(bare(paragraph)));
  const pitch = body.reduce((a, b) => a + b) / body.length;
  const size = parseFloat(getComputedStyle(paragraph).fontSize);
  body.forEach((gap, i) => {
    if (Math.abs(gap - size * 23 / 16) > 0.25) wrong.push([\`the body's line \${i + 2}\`, gap.toFixed(2) + 'px', (size * 23 / 16).toFixed(2) + 'px']);
  });
  const kinds = { footnote: 'aside.footnotetext p', abstract: '.abstract p', quotation: '.quotation p',
    bibliography: '.thebibliography dd', address: '.addresses p', caption: '.caption', cell: 'td p',
    group: 'main p:not(aside *, .abstract *, .quotation *, .thebibliography *, .addresses *, td *)' };
  let count = 0;
  for (const [kind, selector] of Object.entries(kinds)) {
    let index = 0;
    for (const p of document.querySelectorAll(selector)) {
      if (kind === 'group' && bare(p).length) continue;
      const span = [...p.querySelectorAll('span')].filter(s => !s.closest('.footnote-mark, mjx-container'))
        .sort((a, b) => b.textContent.length - a.textContent.length)[0];
      const lines = span ? gaps(bottoms([span])) : [];
      if (!lines.length) continue;
      count++;
      const name = \`the \${kind} "\${span.textContent.trim().slice(0, 20)}"\`;
      const ratio = Array.isArray(want[kind]) ? want[kind][index++] : want[kind];
      if (ratio === undefined) { wrong.push([name, 'measured', 'no block of its kind']); continue; }
      if (ratio === null) {
        if (p.style.getPropertyValue('--tex8web-block-leading')) wrong.push([name, 'a leading of its own', 'none']);
        continue;
      }
      lines.forEach((gap, i) => {
        if (Math.abs(gap - pitch * ratio) > 0.25) wrong.push([\`\${name}'s line \${i + 2}\`, gap.toFixed(2) + 'px', (pitch * ratio).toFixed(2) + 'px']);
      });
    }
  }
  if (count !== want.count) wrong.push(['blocks', count, want.count]);
  return wrong;
})()`;
// (\footnotesize's 9.5pt and \small's 11pt over the 10pt article's
// 12pt, and in an 11pt amsart \small's 12pt and \footnotesize's 11pt,
// which its bibliography and addresses are set in, over 13pt. The
// subcaptions of test-small-leading-captions and -subfig are in
// \footnotesize, and the other captions in caption's font=small. The
// second \small group of test-small-leading ends at a blank line, after
// the group, so the PDF sets it with the body's leading, the next two are
// the items of a \small list and of a list inside it, and the last is
// \large)
const smallLeadings = {
  'test-small-leading': { footnote: 9.5 / 12, abstract: 11 / 12, quotation: 11 / 12,
    group: [11 / 12, 1, 11 / 12, 11 / 12, 11 / 12, null], bibliography: 11 / 12, count: 12 },
  'test-small-leading-amsart': { group: 12 / 13, bibliography: 11 / 13, address: 11 / 13, count: 5 },
  'test-small-leading-captions': { caption: [11 / 12, 9.5 / 12, 11 / 12], cell: 11 / 12, count: 4 },
  'test-small-leading-subfig': { caption: [9.5 / 12, 11 / 12], count: 2 },
  'test-body-leading-pagella': { footnote: 9.5 / 12, abstract: 11 / 12, count: 3 },
  'test-body-leading-xcharter': { abstract: 11 / 12, count: 1 },
};
// (the PDF's font sizes, from pdflatex's Tf operators: \textsuperscript's
// script size of the font size at the \thanks, and of \footnotesize in the
// notes)
const thankMarks = {
  // (12/17.28 in the title, 8/12 at \large, 10/14.4 at \Large, 6/9 at
  // \small, and 6/8 at \footnotesize and in the notes)
  'test-thankmark': [0.694, 0.667, 0.667, 0.667, 0.667, 0.694, 0.667, 0.75, 0.667, ...Array(9).fill(0.75)],
  // (14.4/20.74 in the title, 10/14.4 at \large, 8/10.95 at \small, and
  // 7/10 in the notes)
  'test-thankmark-hyperref': [0.694, 0.694, 0.731, 0.694, ...Array(4).fill(0.7)],
  // (20.74/24.88 in the title at \Huge, 8/12 in the authors, 7/10 at \small,
  // and 6/9 in the notes)
  'test-thankmark-11pt': [0.834, 0.667, 0.7, 0.667, 0.667, 0.667],
  // (as in test-thankmark: 12/17.28 in the title, 8/12 in the authors, and
  // 6/8 in the notes)
  'test-thankmark-titling': [0.694, 0.667, 0.75, 0.75],
  // (14.4/20.74 in the title at \huge, 10/14.4 in the authors at \Large,
  // and 6/9 in the notes, at KOMA-Script's default 11pt)
  'test-thankmark-koma': [0.694, 0.694, 0.667, 0.667],
  // (8/12 after the colored, linked, and math-ending authors and the date,
  // at \large; 8/9 after the affiliation at \small; and 6/8 in the notes)
  'test-thankmark-before': [0.667, 0.667, 0.667, 0.889, 0.667, ...Array(5).fill(0.75)],
};
// The mark of each \thanks in the color of the text around it, as in the
// PDF. hyperref links a footnote's mark but not the marks \maketitle sets,
// so they keep the text's color with colorlinks. The check reads each link
// that holds a span.thank-mark in the title block, a \footnotemark's link
// there, and the link that starts a \thanks note's footnote aside, whose
// href is a mark's id. A body footnote's mark, which hyperref links, keeps
// the link color. So does one in an amsart abstract: the page puts the
// abstract in the title block, but amsart sets it before \maketitle.
// With titling loaded after hyperref, hyperref links the \thanks marks in
// the title block, which then take the link color. A writer's
// \hyperlink in the body, outside a footnote's mark, keeps the link color.
// Want: [the number of \thanks marks, the number of body footnote marks,
// whether the title block's \thanks marks have the link color, and the
// number of the writer's \hyperlink links].
// Failures: [what, got, want]
const thankColor = ([count, linked, thanksLinked = false, hyperlinks = 0]) => `(() => {
  const wrong = [], color = el => getComputedStyle(el).color;
  const titleMarks = [...document.querySelectorAll('a:has(> span.thank-mark), .maketitle span.footnote-mark a:not(.abstract *)')];
  const noteMarks = [...document.querySelectorAll('aside.footnotetext span.footnote-mark a[href]')]
    .filter(a => titleMarks.includes(document.getElementById(a.getAttribute('href').slice(1))));
  const marks = [...titleMarks, ...noteMarks];
  if (marks.length !== ${count}) wrong.push(['\\\\thanks marks', marks.length, ${count}]);
  // (the glyph's color: the element that holds the mark's last text)
  const glyph = a => {
    const walker = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
    let last = null;
    while (walker.nextNode()) if (walker.currentNode.data.trim()) last = walker.currentNode;
    return last?.parentElement ?? a;
  };
  // (the link color: a probe colored by --tex8web-link)
  const probe = document.createElement('span');
  probe.style.color = 'var(--tex8web-link, inherit)';
  document.body.append(probe);
  const link = color(probe);
  probe.remove();
  marks.forEach(a => {
    if (${thanksLinked} && a.matches('a:has(> span.thank-mark)')) {
      if (color(glyph(a)) !== link) wrong.push([\`\\\\thanks mark \${glyph(a).textContent.trim()} (\${a.id})'s color\`, color(glyph(a)), \`\${link}, the link color\`]);
      return;
    }
    const got = color(glyph(a)), want = color(a.parentElement);
    if (got !== want) wrong.push([\`\\\\thanks mark \${glyph(a).textContent.trim()} (\${a.id})'s color\`, got, \`\${want}, its text's\`]);
  });
  const bodyMarks = [...document.querySelectorAll('p span.footnote-mark a[href]')].filter(a => !a.closest('aside') && !marks.includes(a));
  if (bodyMarks.length !== ${linked}) wrong.push(['body footnote marks', bodyMarks.length, ${linked}]);
  bodyMarks.forEach(a => {
    if (color(glyph(a)) !== link) wrong.push([\`body footnote mark \${a.textContent.trim()}'s color\`, color(glyph(a)), \`\${link}, the link color\`]);
  });
  const own = [...document.querySelectorAll('p a[href^="#"]')]
    .filter(a => !a.closest('aside, .maketitle, .footnote-mark'));
  if (own.length !== ${hyperlinks}) wrong.push(['\\\\hyperlink links', own.length, ${hyperlinks}]);
  own.forEach(a => {
    if (color(glyph(a)) !== link) wrong.push([\`\\\\hyperlink to \${a.getAttribute('href')}'s color\`, color(glyph(a)), \`\${link}, the link color\`]);
  });
  return wrong;
})()`;
// (the PDF's colors, from pdflatex's rg and k operators: the \thanks marks
// and their notes' marks in the text's color, black, and the red author's
// mark in test-thankcolor red, in its \color group; the body footnote's
// mark in hyperref's linkcolor, or allcolors in test-thankcolor-koma,
// and in test-thankcolor-amsart the abstract's footnote mark too. In
// test-thankcolor-titling-after, the two \thanks marks in the title block
// in linkcolor, red, and the \thanksmark and the notes' marks black. In
// test-thankcolor-authblk, test-thankcolor-authblk-first, and
// test-thankcolor-oldmaketitle, where hyperref wraps authblk's
// \maketitle or a later \maketitle calls hyperref's, the \thanks marks
// and their notes' marks black, with no rg, and only the body footnote's mark in 0 0 1 rg. In
// test-thankcolor-nofootlinks, with hyperfootnotes=false, the \thanks
// marks and their notes' marks black, with no rg, and the two \hyperlink
// texts in linkcolor, 1 0 0 rg)
const thankColors = {
  'test-thankcolor-nofootlinks': [5, 0, false, 2],
  'test-thankcolor-authblk': [4, 1], 'test-thankcolor-oldmaketitle': [4, 1],
  'test-thankcolor-authblk-first': [4, 1],
  'test-thankcolor-titling-after': [5, 1, true],
  'test-thankcolor': [9, 1], 'test-thankcolor-koma': [4, 1], 'test-thankcolor-titling': [4, 1],
  'test-thankcolor-titlepage': [4, 1], 'test-thankcolor-amsart': [0, 2],
};
// The bar of a radical or a fraction as thick as the PDF's rule, in ems
// of the formula: each [formula, selector, thickness], for the selector's
// first match in the formula, whose top border is the bar. The bar's ink
// is summed down a screen column of the element, from the pixel above the
// bar's top to the pixel that holds 0.07em below the top, or 0.03em below
// a thicker bar, which is above the radicand or the denominator, as shares
// of the step from the page's background to the text color. Colors are
// read from the red channel, as the text is black. The column is the one
// nearest the element's middle whose pixel two rows above the bar's top is
// the background, so that no descender of the numerator is summed as the
// bar. The ink is within 0.15px of the thickness, so that a bar 1.6px
// thick drawn as 2px fails. Failures: [what, got, want]
const ruleTop = (i, selector) => `(() => {
  const math = document.querySelectorAll('mjx-container')[${i}];
  const el = math && [...math.querySelectorAll(${JSON.stringify(selector)})].find(el => !el.closest('mjx-assistive-mml'));
  if (!el) return null;
  const r = el.getBoundingClientRect(), [fg] = getComputedStyle(el).color.match(/\\d+/g).map(Number);
  const [bg] = getComputedStyle(document.body).backgroundColor.match(/\\d+/g).map(Number);
  return { left: Math.ceil(r.left) + 1, right: Math.floor(r.right) - 2, top: r.top + scrollY, fg, bg,
    em: parseFloat(getComputedStyle(math).fontSize) };
})()`;
async function ruleBar(page, want) {
  const wrong = [];
  for (const [i, selector, thickness] of want) {
    // (with the page moved down by quarters of a pixel, as a bar whose box
    // is rounded to whole pixels is drawn too thin only at some offsets)
    for (const offset of [0, 0.25, 0.5, 0.75]) {
      await page.evaluate(`document.body.style.marginTop = ''; document.body.style.marginTop =
        \`calc(\${getComputedStyle(document.body).marginTop} + ${offset}px)\``);
      const at = await page.evaluate(ruleTop(i, selector));
      if (!at) { wrong.push([`formula ${i + 1}`, 'no ' + selector, thickness]); break; }
      const reach = thickness > 0.07 ? thickness + 0.03 : 0.07;
      const from = Math.floor(at.top) - 2, to = Math.ceil(at.top + reach * at.em);
      const { width, channels, rows } = decode(Buffer.from(await page.screenshot(from, to - from), 'base64'));
      const red = (y, x) => rows[(y * width + x) * channels], middle = (at.left + at.right) / 2;
      const xs = Array.from({ length: at.right - at.left + 1 }, (_, k) => at.left + k);
      const x = xs.filter(x => red(0, x) === at.bg).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
      if (x === undefined) {
        wrong.push([`formula ${i + 1}: the bar of ${selector}, ${offset}px lower`, 'no column with the background above', thickness]);
        break;
      }
      let ink = 0;
      for (let y = 1; y < to - from; y++) ink += (at.bg - red(y, x)) / (at.bg - at.fg);
      const got = ink / at.em;
      if (Math.abs(got - thickness) * at.em > 0.15) {
        wrong.push([`formula ${i + 1}: the bar of ${selector}, ${offset}px lower`, got.toFixed(3), thickness]);
        break;
      }
    }
  }
  await page.evaluate(`document.body.style.marginTop = ''`);
  return wrong;
}
const ruleBars = {
  // (TeX's rule, 0.04em, from lmex10 at the size of the text: at 16px at
  // least one pixel, 0.0625em, and at 30pt 1.75px, where a border is
  // drawn as one whole pixel. Chrome draws a background between one and
  // 1.5 pixels thick as one pixel)
  'test-math-radical': [[0, 'mjx-sqrt > mjx-box', 0.0625], [3, 'mjx-sqrt > mjx-box', 0.04]],
  // (TeX's rule, 0.04em, at 16px at least one pixel; a \genfrac's rule of
  // 2.5pt, 4px; and an \above's rule of 1pt, 1.6px)
  'test-math-frac-bar': [[0, 'mjx-line', 0.0625], [6, 'mjx-line', 0.25], [10, 'mjx-line', 0.1]],
};
// The bars of radicals and fractions as ruleBars measures them, with the
// root's font size six to ten times the default, as a bar of under a pixel
// at 16px is drawn a device pixel thick: each document's root size in px,
// and each [formula, selector, thickness], in ems of the formula. Chrome
// draws a bar whose fraction of a pixel is under one half as the whole
// pixels below it (3.47px as 3px), so each root size puts every bar of its
// document at least 0.6px past a whole pixel, or at most 0.06px past one.
async function largeRuleBar(page, [root, want]) {
  await page.evaluate(`document.documentElement.style.fontSize = '${root}px'`);
  const wrong = await ruleBar(page, want);
  await page.evaluate(`document.documentElement.style.removeProperty('font-size')`);
  return wrong;
}
const largeRuleBars = {
  // (the default rule thickness of the extension font of each level, in
  // ems of the formula: lmex10's 0.4pt at every level, 0.04em of 10pt and
  // 0.0365em of 10.95pt; and amsmath's cmex7 at 7pt and at 5pt, 0.034em
  // and 0.0243em of 10pt, and cmex8 at 8pt and cmex7 at 6pt, 0.03em and
  // 0.0243em of 12pt; cmex10's 0.4pt at every level without amsmath.
  // Then the rules at the text level, of a \cfrac's parts, of fractions
  // in display style in a script, and of \genfrac's 0.6pt and 2.5pt and
  // an \above's 1.25pt, also in a script, which do not change)
  'test-math-script-rule': [96, [[0, 'mjx-line', 0.04], [1, 'mjx-line', 0.04], [2, 'mjx-line', 0.04], [3, 'mjx-line', 0.04],
    [5, 'mjx-line', 0.04], [6, 'mjx-line', 0.04], [7, 'mjx-sqrt > mjx-box', 0.04], [8, 'mjx-sqrt > mjx-box', 0.04],
    [9, 'mjx-sqrt > mjx-box', 0.04], [13, 'mjx-line', 0.04],
    [4, 'mjx-line', 0.04], [9, 'mjx-line', 0.04], [10, 'mjx-line', 0.04], [10, 'mjx-den mjx-line', 0.04],
    [11, 'mjx-line', 0.04], [12, 'mjx-sqrt > mjx-box', 0.04], [15, 'mjx-line', 0.06], [16, 'mjx-line', 0.25],
    [17, 'mjx-line', 0.06], [18, 'mjx-line', 0.125], [19, 'mjx-line', 0.04], [20, 'mjx-sqrt > mjx-box', 0.04]]],
  'test-math-script-rule-cm': [115, [[0, 'mjx-line', 0.034], [1, 'mjx-line', 0.0243], [2, 'mjx-sqrt > mjx-box', 0.034],
    [3, 'mjx-sqrt > mjx-box', 0.0243], [5, 'mjx-line', 0.04], [6, 'mjx-line', 0.04], [7, 'mjx-line', 0.034],
    [8, 'mjx-line', 0.034]]],
  'test-math-script-rule-cmex10': [100, [[0, 'mjx-line', 0.04], [1, 'mjx-sqrt > mjx-box', 0.04], [2, 'mjx-line', 0.04]]],
  'test-math-script-rule-11pt': [100, [[0, 'mjx-line', 0.0365], [1, 'mjx-line', 0.0365], [2, 'mjx-sqrt > mjx-box', 0.0365],
    [3, 'mjx-line', 0.0365], [4, 'mjx-line', 0.0365], [5, 'mjx-sqrt > mjx-box', 0.0365]]],
  'test-math-script-rule-12pt': [165, [[0, 'mjx-line', 0.03], [1, 'mjx-line', 0.0243], [2, 'mjx-sqrt > mjx-box', 0.03],
    [3, 'mjx-line', 0.04]]],
  // (lmex10's 0.4pt at 30pt, 0.0133em, and at 25pt in display style,
  // 0.016em: omxlmex.fd loads it at 10pt for every size)
  'test-math-frac-bar': [100, [[7, 'mjx-line', 0.0133], [8, 'mjx-line', 0.016]]],
  // (lmex10's 0.4pt at every size, in a \section at 14.4pt, 0.0278em, in
  // the body at 10.95pt, 0.0365em, in a footnote and \footnotesize at 9pt,
  // 0.0444em, in \small at 10pt, 0.04em, also in a tabular, and in
  // \large at 12pt, 0.0333em: a radical in a superscript, a fraction, and
  // a radical)
  'test-math-other-sizes': [100, [[1, 'mjx-sqrt > mjx-box', 0.0278], [2, 'mjx-line', 0.0278],
    [3, 'mjx-sqrt > mjx-box', 0.0278], [5, 'mjx-sqrt > mjx-box', 0.0365], [6, 'mjx-line', 0.0365],
    [7, 'mjx-sqrt > mjx-box', 0.0365], [10, 'mjx-sqrt > mjx-box', 0.0444], [11, 'mjx-line', 0.0444],
    [12, 'mjx-sqrt > mjx-box', 0.0444], [15, 'mjx-sqrt > mjx-box', 0.04], [17, 'mjx-sqrt > mjx-box', 0.0444],
    [19, 'mjx-sqrt > mjx-box', 0.0333], [25, 'mjx-sqrt > mjx-box', 0.04]]],
  // (cmex10's 0.4pt at every size without amsmath: in a \section at
  // 14.4pt, 0.0278em, in the body at 10pt, 0.04em, in a footnote at 8pt,
  // 0.05em, in \small at 9pt, 0.0444em, in \large at 12pt, 0.0333em)
  'test-math-other-sizes-10pt': [90, [[1, 'mjx-sqrt > mjx-box', 0.0278], [2, 'mjx-line', 0.0278],
    [3, 'mjx-sqrt > mjx-box', 0.0278], [5, 'mjx-sqrt > mjx-box', 0.04], [6, 'mjx-line', 0.04],
    [7, 'mjx-sqrt > mjx-box', 0.04], [9, 'mjx-sqrt > mjx-box', 0.05], [10, 'mjx-line', 0.05],
    [11, 'mjx-sqrt > mjx-box', 0.05], [13, 'mjx-sqrt > mjx-box', 0.0444], [15, 'mjx-sqrt > mjx-box', 0.0333]]],
  // (amsmath's cmex fonts at each size, in ems of the formula: in a
  // \section at 17.28pt, cmex12 at 12pt in a script, 0.0278em, and at
  // 17.28pt, 0.04em; in the body at 12pt, cmex8 at 8pt, 0.03em, and 0.04em;
  // in a footnote at 10pt, cmex7 at 7pt, 0.034em; in
  // \small at 10.95pt, cmex8 at 8pt, 0.0329em; in \large at 14.4pt,
  // cmex10 at 10pt, 0.0278em)
  'test-math-other-sizes-12pt': [168, [[1, 'mjx-sqrt > mjx-box', 0.0278], [2, 'mjx-line', 0.04],
    [3, 'mjx-sqrt > mjx-box', 0.04], [5, 'mjx-sqrt > mjx-box', 0.03], [6, 'mjx-line', 0.04],
    [7, 'mjx-sqrt > mjx-box', 0.04], [9, 'mjx-sqrt > mjx-box', 0.034], [13, 'mjx-sqrt > mjx-box', 0.0329],
    [15, 'mjx-sqrt > mjx-box', 0.0278]]],
  // (lmex10's 0.4pt: in the abstract at 10pt, 0.04em, also in an align
  // in small, in a \subsection at 12pt, 0.0333em, and in \footnotesize
  // at 9pt, 0.0444em)
  'test-math-other-sizes-places': [100, [[2, 'mjx-line', 0.04], [3, 'mjx-sqrt > mjx-box', 0.04],
    [6, 'mjx-line', 0.0333], [8, 'mjx-sqrt > mjx-box', 0.0444], [9, 'mjx-line', 0.04]]],
  // (cmex10's 0.4pt in amsart's title at the body's 10pt, 0.04em, as in
  // the body)
  'test-math-other-sizes-amsart': [90, [[0, 'mjx-line', 0.04], [2, 'mjx-sqrt > mjx-box', 0.04],
    [3, 'mjx-line', 0.04], [5, 'mjx-sqrt > mjx-box', 0.04]]],
};
// The rules of \hrulefill in a box of fixed width, as drawn on the screen:
// each [text, lengths], with the text that starts a line, and the length
// of each rule on that line in the PDF, in ems of the body's text. A rule
// is a run of pixels at least 1.5em long on one row, at least a quarter
// of the way from the background to the text's color, near the line's
// baseline. Its runs on several rows are one rule. A rule matches when
// its length is within 0.1em, and its ink lies on the baseline, as the
// PDF's 0.4pt rule does, and not below it, as underscores do. The line is
// the one of the paragraph, heading, or table row that holds the text.
// (a script's start that finds the text node that starts with the text,
// as node, from walker)
const filledText = text => `const walker = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode()) && !node.data.trimStart().startsWith(${JSON.stringify(text)}));
  if (!node) return null;`;
const filledLine = text => `(() => {
  ${filledText(text)}
  const line = node.parentElement.closest('tr, p, h1, h2, h3, h4, h5, h6, li');
  const probe = document.createElement('span');
  probe.style.cssText = 'display: inline-block; width: 0; height: 0';
  node.after(probe);
  const baseline = probe.getBoundingClientRect().bottom + scrollY;
  probe.remove();
  // (a color as rgb, through a canvas, as a color in dark mode is oklab)
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = color => { context.fillStyle = color; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
  const r = line.getBoundingClientRect(), fg = rgb(getComputedStyle(node.parentElement).color), bg = rgb(getComputedStyle(document.body).backgroundColor);
  return { left: Math.max(0, Math.floor(r.left)), right: Math.min(innerWidth, Math.ceil(r.right)), baseline, fg, bg,
    em: parseFloat(getComputedStyle(document.querySelector('main p')).fontSize) };
})()`;
async function filledRule(page, want) {
  const wrong = [];
  for (const [text, lengths] of want) {
    const at = await page.evaluate(filledLine(text));
    if (!at) { wrong.push([`"${text}"`, 'no such text', lengths.join(', ')]); continue; }
    const from = Math.floor(at.baseline - 0.3 * at.em), to = Math.ceil(at.baseline + 0.25 * at.em);
    const { width, channels, rows } = decode(Buffer.from(await page.screenshot(from, to - from), 'base64'));
    const off = (a, b) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0);
    const dark = (y, x) => off(at.bg, [0, 1, 2].map(i => rows[(y * width + x) * channels + i])) / off(at.bg, at.fg) >= 0.25;
    const runs = [];
    for (let y = 0; y < to - from; y++) {
      for (let x = at.left; x < at.right; x++) {
        if (!dark(y, x)) continue;
        const start = x;
        while (x < at.right && dark(y, x)) x++;
        if (x - start >= 1.5 * at.em) runs.push({ x0: start, x1: x, top: from + y, bottom: from + y + 1 });
      }
    }
    const found = [];
    for (const run of runs) {
      const same = found.find(rule => Math.min(rule.x1, run.x1) - Math.max(rule.x0, run.x0) > (run.x1 - run.x0) / 2);
      if (!same) { found.push(run); continue; }
      Object.assign(same, { x0: Math.min(same.x0, run.x0), x1: Math.max(same.x1, run.x1),
        top: Math.min(same.top, run.top), bottom: Math.max(same.bottom, run.bottom) });
    }
    found.sort((a, b) => a.x0 - b.x0);
    const got = found.map(rule => (rule.x1 - rule.x0) / at.em);
    if (got.length !== lengths.length || got.some((length, i) => Math.abs(length - lengths[i]) > 0.1)) {
      wrong.push([`the rules after "${text}", in ems`, got.map(length => length.toFixed(3)).join(', ') || 'none', lengths.join(', ')]);
    }
    for (const rule of found) {
      if (rule.bottom > at.baseline + 1.05 || rule.top < at.baseline - 0.04 * at.em - 1.5) {
        wrong.push([`the rule after "${text}" at ${rule.x0}px`, `${(rule.top - at.baseline).toFixed(2)}px to ${(rule.bottom - at.baseline).toFixed(2)}px from the baseline`,
          'its ink on the baseline']);
      }
    }
  }
  return wrong;
}
const filledRules = {
  // (the PDF's rules from pdflatex, as the lengths of their strokes in the
  // page's content stream, in bp, read with qpdf --qdf: 113.386bp, 4cm, is
  // 11.381em of 10pt; in a box of 5cm after "Name ", 113.228bp, 11.365em;
  // before "\ signed", 111.235bp, 11.165em; between "a " and "b" with the
  // box spread, 127.895bp, 12.837em; two in 6cm around "\ and ", 73.693bp,
  // 7.397em each; two in \widthof{a long enough answer} around
  // "\;..\;", with \; at each end, 38.648bp, 3.879em each; half the line
  // width, 171.856bp, 17.250em; 3cm, 85.039bp, 8.536em, also in the
  // footnote, the heading, and the table cell; and in a \framebox of 4cm,
  // its width less twice \fboxsep, as the frame's rules are drawn
  // outside the width, 107.408bp, 10.781em)
  'test-hrulefill-box': [['Alone:', [11.381]], ['Default position:', [11.381]], ['Left:', [11.365]], ['Right:', [11.165]],
    ['Spread:', [12.837]], ['Two:', [7.397, 7.397]], ['Blank:', [3.879, 3.879]], ['Relative:', [17.25]], ['Italic:', [11.381]],
    ['In a footnote:', [8.536]], ['In a theorem:', [11.381]], ['Heading', [8.536]], ['Sans-serif:', [11.381]],
    ['Typewriter:', [11.381]], ['Framed:', [10.781]], ['Linked:', [11.381]], ['Cell', [8.536]],
    // (0.8\linewidth, 274.970bp, 27.600em; in red, 113.386bp; beside
    // \dotfill in 6cm, which shares the box, 79.089bp, 7.938em; after
    // "Name:~" in 5cm, 110.461bp, 11.088em; in a list item, 113.386bp; in
    // a center environment, 6cm, 170.079bp, 17.072em)
    ['Signature:', [27.6]], ['Red:', [11.381]], ['Mixed:', [7.938]], ['Tilde:', [11.088]], ['Answer:', [11.381]],
    ['Centered:', [17.072]], ['Counted:', [8.687, 8.687]],
    // (after "No.~1\ " in 4cm, 86.542bp, 8.687em; before a footnote's
    // mark in 4cm, 108.916bp, 10.932em; in a box of 3\width after
    // "Name: ", twice the width of "Name: ", 64.757bp, 6.500em; and of
    // 10\totalheight, 35.699bp, 3.583em)
    ['Noted:', [10.932]], ['Scaled:', [6.5]], ['Tall:', [3.583]],
    // (beside fill glue, which takes its share of the box as a rule does:
    // two in 10cm around "Date: ", with \hfill between them, 74.332bp,
    // 7.461em each; after \hfill and "Sign: " in 8cm, 100.379bp,
    // 10.076em; beside \hspace{\fill} and \hspace*{\fill}, 70.978bp,
    // 7.124em; and after \hspace{\stretch{2}}, 73.008bp, 7.328em)
    ['Gap:', [7.461, 7.461]], ['Lead:', [10.076]], ['Space:', [7.124]], ['Stretch:', [7.328]],
    // (in a box of 3cm in a box of 8cm, 85.039bp, 8.536em, and after it,
    // 111.568bp, 11.199em; with a footnote's mark in the inner box,
    // 80.570bp, 8.087em, and after it, 129.832bp, 13.032em)
    ['Stepped:', [8.536, 11.199]], ['Deep:', [8.087, 13.032]],
    // (beside a \framebox of 1cm, its width, in 10cm after "Yes ",
    // 234.353pt, 23.435em, after the framebox's own bottom rule, 1cm,
    // 2.845em; beside an \fbox, which adds its \fboxsep and \fboxrule on
    // each side, in 8cm, 209.989pt, 20.999em; and beside a \colorbox,
    // white so that its ground is not taken for the rule, which adds its
    // \fboxsep, 210.789pt, 21.079em: the box's width less the text's
    // natural width, from pdflatex. A rule before a tabular in a box,
    // which the page sets after the paragraph, is 3em, as the page cannot
    // share the box)
    ['Boxed:', [2.845, 23.435]], ['Fboxed:', [20.999]], ['Colored:', [21.079]], ['Before:', [3]],
    // (with a counter stepped in the box from 8 to 9, after "No.~9\ " in
    // 4cm, 86.542bp, 8.687em, as "No.~10\ " is half an em wider; from g
    // to h, after "(h)\ ", 96.781bp, 9.714em; and in a box of 3\width
    // in 10cm, from 8 to 9, 53.688bp, 5.389em, and after it, 199.612bp,
    // 20.036em: from pdflatex as above)
    ['Crossing:', [8.687]], ['Lettered:', [9.714]], ['Inset:', [5.389, 20.036]],
    // (after "Name " in a \framebox of 5cm, 107.250bp, 10.765em, on one
    // line: from pdflatex as above)
    ['Framed text:', [10.765]]],
  // (after the first use of an acronym, "social security number (SSN): "
  // in 10cm, 149.079bp, 14.964em, and after its second, "SSN: ",
  // 257.728bp, 25.869em; after the first use of a glossaries entry,
  // "degree of freedom (DOF): ", 167.455bp, 16.808em, and after its
  // second, "DOF: ", 255.514bp, 25.647em: from pdflatex as above)
  'test-hrulefill-box-first': [['First:', [14.964]], ['Again:', [25.869]], ['Entry:', [16.808]], ['Later:', [25.647]]],
  // (4cm at 12pt, 113.386bp, 9.484em of 12pt)
  'test-hrulefill-box-12pt': [['Alone:', [9.484]]],
  // (as in test-hrulefill-box, in paragraphs indented by \parindent)
  'test-hrulefill-box-likepdf': [['Alone:', [11.381]], ['Left:', [11.365]], ['Right:', [11.165]],
    // (in a box of \linewidth after "Sign: ", in its paragraph, 345pt less
    // "Here: ", 22.997bp and a colon's space of 4.444pt, 317.470pt,
    // 31.747em: from pdflatex as above)
    ['Here:', [31.747]]],
  // (with \frenchspacing, a space after a colon and a period as wide as
  // any other: after "Name: " in 5cm, 110.461bp, 11.088em, and after "On
  // the 3rd. Name: " in 6cm, 84.538bp, 8.486em, from pdflatex as above.
  // With \nonfrenchspacing they are 109.354bp and 82.324bp. babel's
  // ngerman sets \frenchspacing.)
  'test-hrulefill-box-french': [['Left:', [11.088]], ['Dated:', [8.486]]],
  'test-hrulefill-box-german': [['Left:', [11.088]], ['Dated:', [8.486]]],
  // (in 6cm after "Name:" and fixed space, from pdflatex as above:
  // \hspace{1em} and \hspace*{1em}, 132.165bp, 13.266em; \hspace{2em},
  // 122.203bp, 12.266em; \hspace{0.5em} and \enskip, 137.147bp,
  // 13.766em; a space, \hspace{1em}, and a space, 123.310bp, 12.377em;
  // \,, 140.467bp, 14.099em; a space and \quad, 127.737bp, 12.822em;
  // \qquad, as \hspace{2em}; and a \quad in an \mbox, as
  // \hspace{1em}. In 8cm after "$x\quad y$: ", 198.678bp, 19.942em; two
  // in 9cm after "$a=$ " and "$\qquad b=$ ", 98.989bp, 9.936em each;
  // and in 10cm after leaders and \hfill, 100.844bp, 10.122em, and
  // after two leaders, 67.229bp, 6.748em)
  'test-hrulefill-box-skips': [['Em:', [13.266]], ['Two em:', [12.266]], ['Half:', [13.766]], ['Starred:', [13.266]],
    ['Spaced:', [12.377]], ['Enskip:', [13.766]], ['Thin:', [14.099]], ['Quad:', [12.822]], ['Qquad:', [12.266]],
    ['Inner:', [13.266]], ['Formula:', [19.942]], ['Formulas:', [9.936, 9.936]], ['Ruled:', [10.122]], ['Twice:', [6.748]]],
};
// The same rules in other windows: each [width, color scheme, rules as
// in filledRules]. At 1400px the footnote is beside the text.
const filledRulesAt = {
  'test-hrulefill-box': [[1400, 'light', [['In a footnote:', [8.536]], ['Alone:', [11.381]]]],
    [1000, 'dark', [['Alone:', [11.381]], ['Linked:', [11.381]], ['Two:', [7.397, 7.397]], ['Red:', [11.381]]]],
    [390, 'light', [['Alone:', [11.381]], ['Heading', [8.536]]]]],
};
// The width of each box of fixed width that holds \hrulefill, in ems of
// the body's text, from the end of the text before it to the start of
// the "end." after it, less the space on each side, as wide as a space
// of the text before the box, and the width of its content, from its
// first text or rule to its last: each [text before the box, width,
// content's width, if not the box's]. A box of 5cm is 14.226em, one of
// 6cm 17.072em. The content is as wide as the box in the PDF, less the
// space the page drops at the box's start and end, and less 1.11pt,
// cmr10's \fontdimen7, for each space after a colon, which the PDF
// widens and the page sets as any other space (the rules are as long as
// the PDF's)
const filledBox = text => `(() => {
  ${filledText(text)}
  const at = node.data.indexOf(${JSON.stringify(text)}) + ${text.length}, range = document.createRange();
  range.setStart(node, at - 1); range.setEnd(node, at);
  const before = range.getBoundingClientRect().right;
  range.setStart(node, at); range.setEnd(node, at + 1);
  const space = range.getBoundingClientRect().width;
  let end;
  while ((end = walker.nextNode()) && !/end\\./.test(end.data));
  if (!end) return null;
  const e = end.data.indexOf('end.');
  range.setStart(end, e); range.setEnd(end, e + 1);
  const em = parseFloat(getComputedStyle(document.querySelector('main p')).fontSize);
  const outer = (range.getBoundingClientRect().left - before - 2 * space) / em;
  // (the content: from the left of its first box with a width to the
  // right of its last, in the first box of fixed width after the text,
  // which is the outermost, as an outer box comes before the boxes in it)
  const box = [...document.querySelectorAll('main .tex8web-fillbox')].find(el => node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (!box) return [outer, null];
  range.selectNodeContents(box);
  const rects = [...range.getClientRects()].filter(r => r.width > 0);
  if (!rects.length) return [outer, null];
  return [outer, (Math.max(...rects.map(r => r.right)) - Math.min(...rects.map(r => r.left))) / em];
})()`;
const filledBoxes = {
  'test-hrulefill-box': [['Left:', 14.226], ['Right:', 14.226], ['Spread:', 14.226], ['Two:', 17.072], ['Tilde:', 14.226],
    // (\widthof{a long enough answer}, 94.250pt, 9.425em, from pdflatex,
    // with a \; at the box's start and end, a kern of 0.2777em each,
    // which the page drops: 8.869em of content)
    ['Blank:', 9.425, 8.869],
    // (10cm, 28.453em, and 8cm, 22.762em, with fill glue in the box. The
    // rules are as long as the PDF's. The page sets a colon's space with
    // \frenchspacing, narrower by cmr10's \fontdimen7, 1.11pt, and the
    // box is as wide as the PDF's all the same)
    // (with two spaces after a colon in Gap, one in Lead)
    ['Gap:', 28.453, 28.231], ['Lead:', 22.762, 22.651], ['Space:', 22.762], ['Stretch:', 22.762],
    // (10cm, with a \makebox of 3cm in it that holds fill glue and no
    // \hrulefill, whose gap is a space, as in a box alone, and whose
    // text the outer box's rule fills to the box's width)
    ['Sub:', 28.453],
    // (a \framebox of 5cm with text and a rule, on one line, whose
    // content is narrower by its \fboxsep, 3pt, and \fboxrule, 0.4pt, on
    // each side, 13.546em; and 10cm with a \makebox of 3cm in it whose gap
    // comes after a space, which the page shows as one space)
    ['Framed text:', 14.226, 13.546], ['Spaced:', 28.453],
    // (10cm with a nested \makebox whose gap has a space after it, and
    // one whose gap has a space before the nested box, each shown as two
    // spaces, as measured. A \framebox of 5cm and of 6cm, with a colon
    // and with two rules, at its right and center, on one line)
    // (the frames' content as for Framed text: 13.435em after a colon,
    // and 16.392em in 6cm)
    ['Held:', 28.453], ['Pre:', 28.453, 28.342], ['Framed colon:', 14.226, 13.435], ['Framed center:', 17.072, 16.392],
    // (10cm with a nested \makebox of 3cm whose \hfill has before or after
    // it a ~, a control space, a \quad, no space, or a space on each
    // side, as \hfill, \hspace{\fill}, and \hspace*{\fill}; and 5cm with
    // a \quad before its \hrulefill: 10cm and 5cm in the PDF, from
    // pdflatex, whatever the nested box's text)
    ['Tied:', 28.453], ['Ctrl:', 28.453], ['Quad:', 28.453], ['Bare:', 28.453], ['Both:', 28.453],
    ['Both2:', 28.453], ['Both3:', 28.453], ['Tied2:', 28.453], ['Tied3:', 28.453],
    ['Ctrl2:', 28.453], ['Quad2:', 28.453], ['Quad3:', 14.226]],
  // (10cm, as above, with a space after a colon after an acronym. After
  // a glossaries entry the PDF's space is as any other: "DOF: " is
  // 28.453em less the rule's 25.647em, 2.806em, the colon's text 2.473em
  // and a space of 0.333em)
  'test-hrulefill-box-first': [['First:', 28.453, 28.342], ['Again:', 28.453, 28.342], ['Entry:', 28.453], ['Later:', 28.453]],
  // (with \WebLikePDF, in paragraphs indented by \parindent, which the
  // box does not repeat inside it)
  'test-hrulefill-box-likepdf': [['Left:', 14.226], ['Right:', 14.226]],
  // (6cm, 8cm, and 9cm with fixed space or a formula in the box, as above)
  // (with two spaces after a colon in Spaced, one in Quad and Formula)
  'test-hrulefill-box-skips': [['Em:', 17.072], ['Two em:', 17.072], ['Half:', 17.072], ['Starred:', 17.072],
    ['Spaced:', 17.072, 16.850], ['Enskip:', 17.072], ['Thin:', 17.072], ['Quad:', 17.072, 16.961], ['Qquad:', 17.072],
    ['Inner:', 17.072], ['Formula:', 22.762, 22.651], ['Formulas:', 25.607]],
};
// A row of leaders' copies across its box of fixed width, as titlesec's
// \titlerule* draws, on one line, also at 390px: each [text before the
// box, the box's width, and the left of its first glyph and the right of
// its last, from the box's left], in ems of the body's text. From the
// fixture's PDF (pdflatex, pdftotext -bbox): ten dashes in a minipage
// 10em wide, 19 dots in 8cm, 17 dots in 6cm for each of \leaders,
// \cleaders, and \xleaders, and 24 dots 0.7em apart in 6cm. The PDF
// sets each copy in a cell of 0.7em, 1em, or 1pc, where the page spreads
// the copies to the box's ends, so each end is within half an em of the
// PDF's. The copies of Tight have no space between them, which the page
// cannot spread, so only its width is checked. Nothing of a row is drawn
// past its box: where the last glyph ends past the box, as the
// underscores of Short do, past the text after the box, a point in that
// glyph is not in the box, as the box cuts the glyphs at its end.
const leaderRow = text => `(() => {
  ${filledText(text)}
  const box = [...document.querySelectorAll('main .tex8web-fillbox')].find(el => node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (!box) return null;
  const em = parseFloat(getComputedStyle(document.querySelector('main p')).fontSize), { left, width } = box.getBoundingClientRect();
  const range = document.createRange(), glyphs = [], texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let t; (t = texts.nextNode());) {
    for (let i = 0; i < t.data.length; i++) {
      if (!t.data[i].trim()) continue;
      range.setStart(t, i); range.setEnd(t, i + 1);
      glyphs.push(range.getBoundingClientRect());
    }
  }
  if (!glyphs.length) return null;
  const lines = new Set(glyphs.map(glyph => Math.round(glyph.top))).size;
  let past = false;
  if (glyphs.at(-1).right > left + width + 2) {
    box.scrollIntoView({ block: 'center' });
    range.selectNodeContents(box);
    const last = [...range.getClientRects()].at(-1);
    past = box.contains(document.elementFromPoint(last.right - 2, (last.top + last.bottom) / 2));
  }
  return [width / em, (glyphs[0].left - left) / em, (glyphs.at(-1).right - left) / em, lines, past];
})()`;
const leaderRows = {
  'test-titlerule-row': [['Text before the', 10, 0.061, 9.940], ['Dots:', 22.762, 0.045, 22.718],
    ['Plain:', 17.072, 0.361, 16.639], ['Centered:', 17.072, 0.398, 16.675], ['Expanded:', 17.072, 0.365, 16.706],
    ['Close:', 17.072, 0.212, 16.589], ['Tight:', 17.072], ['Short:', 8.536]],
};
// At the default width and at 390px, nothing in the paragraphs and headings past the column, and
// the page no wider than the window: a box of fixed width wider than the
// column, and a paragraph of several blanks, as \rule is
const filledFit = `(() => {
  const main = document.querySelector('main').getBoundingClientRect(), wrong = [];
  for (const el of document.querySelectorAll('main :is(p, h3, li) *')) {
    const box = el.getBoundingClientRect();
    if (box.width && box.right > main.right + 0.5) wrong.push(\`"\${el.closest('p, h3, li').textContent.trim().slice(0, 20)}": \${el.localName}.\${el.className} ends \${(box.right - main.right).toFixed(1)}px past the column\`);
  }
  // (a box narrower than the column on one line, as in the PDF: the
  // middles of its text's boxes and the tops of its rules no more than
  // 0.7em apart, as a frame in it makes its line taller. A box with no
  // text before it in its paragraph, also inside a color or a link, comes
  // after the indent and is narrower by it, as css/tex8web.css caps it)
  const range = document.createRange();
  for (const box of document.querySelectorAll('main .tex8web-fillbox')) {
    const rects = box.getClientRects(), em = parseFloat(getComputedStyle(box).fontSize), ys = [];
    const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let text; (text = texts.nextNode());) {
      if (!text.data.trim()) continue;
      range.selectNodeContents(text);
      for (const r of range.getClientRects()) ys.push((r.top + r.bottom) / 2);
    }
    for (const rule of box.querySelectorAll('.tex8web-hrulefill')) ys.push(rule.getBoundingClientRect().top);
    const lines = ys.sort((a, b) => a - b).filter((y, i, all) => i === 0 || y - all[i - 1] > 0.7 * em).length;
    const p = box.parentElement.closest('p') ?? box.parentElement;
    range.setStart(p, 0); range.setEndBefore(box);
    const indent = p.matches('p.indent') && !range.toString().trim() ? parseFloat(getComputedStyle(p).textIndent) : 0;
    if (rects.length > 1 || rects[0].width < main.width - indent - 1 && lines > 1) {
      wrong.push(\`"\${box.textContent.trim().slice(0, 20)}": a box of fixed width on \${rects.length > 1 ? rects.length : 'several'} lines\`);
    }
  }
  const page = document.documentElement;
  if (page.scrollWidth > page.clientWidth) wrong.push(\`the page \${page.scrollWidth}px wide in a window \${page.clientWidth}px wide\`);
  return wrong;
})()`;
// Fractions' bars as thick as each other in different formulas, as a bar
// given in mm or px in a script and the same bar in the text, whose
// thickness on the page MathJax sets apart from TeX's: each [formula,
// formula], whose first mjx-line boxes, twice their bar's thickness in
// text style, are as high within 1%. Failures: [what, got, want]
const sameBar = pairs => `(() => {
  const formulas = [...document.querySelectorAll('mjx-container')];
  const height = i => {
    const el = formulas[i] && [...formulas[i].querySelectorAll('mjx-line')].find(el => !el.closest('mjx-assistive-mml'));
    return el && el.getBoundingClientRect().height;
  };
  return ${JSON.stringify(pairs)}.flatMap(([a, b]) => {
    const want = height(a), got = height(b);
    if (!want || !got) return [[\`formulas \${a + 1} and \${b + 1}\`, 'no mjx-line', 'one in each']];
    return Math.abs(got / want - 1) > 0.01
      ? [[\`formula \${b + 1}'s mjx-line, as formula \${a + 1}'s\`, got.toFixed(2) + 'px', want.toFixed(2) + 'px']] : [];
  });
})()`;
const sameBars = {
  // (a \genfrac's 1mm and an \above's 2px, in a script and in the text)
  'test-math-script-rule': [[21, 22], [24, 23]],
};
// Tall \rules in the cells of consecutive table rows, as the bars of a
// Fitch proof, each [what, kind, pairs, [least, most]] for the next table
// in the main text that holds a \rule. A rule taller than it is wide is a
// bar. A bar and the first bar of the next row that shares its columns
// are a pair, and the table has as many pairs as given, so that a bar
// moved aside is a pair short. The counts of fitch.sty's proofs are the
// PDF's (pdflatex, read at 150 dpi): each bar pairs with the bar in its
// column on the next line, 6 in test-rule-rows and 4 with hyperref.
// Rows of an \hline or a \\[len] are
// between the rows, not rows. 'touch': the PDF's rule reaches the strut's
// bottom and the next row's rule its top, so each pair touches within
// 0.02px, or touches the \hline between them. Each pixel row from the top
// of the first bar to the bottom of the second has ink where the two
// overlap, so that no seam shows when drawn. 'apart': each pair is apart
// by least to most em, which holds the PDF's gap where the page can show
// it and leaves out the gap with the cells' padding. 'even': each row
// with text is as tall as the others within 0.5px, as in the PDF, where
// each row is the strut's height, also beside a rule shorter than the
// text. The PDF's gaps, from the strut of the table (8.4pt high and 3.6pt
// deep at 10pt) and the rules: rules with no depth, the strut's depth,
// 0.36em, which the page shows with the rule's margin below it, the
// strut's depth, 0.36em; a
// \displaystyle fraction 0.36pt deeper than the rule, 0.036em, which
// MathJax draws deeper; at \arraystretch 2, 0.46em, which the page does
// not show, as it takes no \arraystretch, and shows the padding of the
// two rows; a \\[4pt], the 4pt and the strut's depth less the rule's,
// 0.114em; a \footnotesize column, whose rules
// reach neither side of the table's strut, 0.167em, which the page shows
// with the body's line and the padding of the two rows. In each table,
// no word is drawn over another by more than half its height, as the
// lines of a box, table, or list in a row with a rule keep their space,
// and a frame (an element with borders above and below) holds the text
// in it, but for a quarter of the text's height on each side.
// 'text': only that check, for rows taller than the rule in the PDF,
// and that each line of text is in the row its middle is in, but for a
// quarter of its height on each side.
// Returns
// { problems: [[what, got, want]], bands, bg }, each band a table's
// pixel rows to shoot, with each pair's columns and pixel rows in it.
const rowRules = want => `(() => {
  const want = ${JSON.stringify(want)};
  const bg = getComputedStyle(document.body).backgroundColor.match(/\\d+/g).slice(0, 3).map(Number);
  const tables = [...document.querySelectorAll('main table')].filter(t => t.querySelector('.tex8web-rule'));
  if (tables.length !== want.length) return { problems: [['tables with rules', tables.length, want.length]], bands: [], bg };
  const problems = [], bands = [];
  tables.forEach((table, k) => {
    const [what, kind, count, range] = want[k], all = [...table.rows], left = table.getBoundingClientRect().left;
    const words = [...table.querySelectorAll('*')].flatMap(el => [...el.childNodes]
      .filter(node => node.nodeType === 3 && node.data.trim() && !el.closest('mjx-container'))
      .flatMap(node => { const span = document.createRange(); span.selectNodeContents(node); return [...span.getClientRects()]; }))
      .filter(box => box.width > 0 && box.height > 0);
    words.forEach((a, i) => words.slice(i + 1).forEach(b => {
      const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (across > 1 && down > Math.min(a.height, b.height) / 2) {
        problems.push([\`\${what}: text drawn over text, \${(a.left - left).toFixed(1)}px in\`, \`\${down.toFixed(1)}px\`, 'apart']);
      }
    }));
    [...table.querySelectorAll('*')].filter(el => !el.matches('.tex8web-rule, tr, td') && !el.closest('mjx-container')
      && parseFloat(getComputedStyle(el).borderTopWidth) > 0 && parseFloat(getComputedStyle(el).borderBottomWidth) > 0)
      .forEach(el => {
        const box = el.getBoundingClientRect(), span = document.createRange();
        span.selectNodeContents(el);
        const text = [...span.getClientRects()].filter(r => r.width > 0 && r.height > 0);
        const top = Math.min(...text.map(r => r.top)), bottom = Math.max(...text.map(r => r.bottom));
        if (text.length && (box.top > top + (bottom - top) / 4 || box.bottom < bottom - (bottom - top) / 4)) {
          problems.push([\`\${what}: a frame around text, \${(box.left - left).toFixed(1)}px in\`,
            \`\${box.top.toFixed(1)}px to \${box.bottom.toFixed(1)}px\`, \`\${top.toFixed(1)}px to \${bottom.toFixed(1)}px\`]);
        }
      });
    if (kind === 'text') {
      words.forEach(box => {
        const row = all.find(r => { const b = r.getBoundingClientRect(); return box.top + box.height / 2 >= b.top && box.top + box.height / 2 < b.bottom; });
        const at = row && row.getBoundingClientRect();
        if (at && (box.top < at.top - box.height / 4 || box.bottom > at.bottom + box.height / 4)) {
          problems.push([\`\${what}: text out of its row, \${(box.left - left).toFixed(1)}px in\`,
            \`\${box.top.toFixed(1)}px to \${box.bottom.toFixed(1)}px\`, \`\${at.top.toFixed(1)}px to \${at.bottom.toFixed(1)}px\`]);
        }
      });
      return;
    }
    if (kind === 'even') {
      const heights = all.filter(row => row.textContent.trim() || row.querySelector('.tex8web-rule'))
        .map(row => row.getBoundingClientRect().height);
      const low = Math.min(...heights), high = Math.max(...heights);
      if (high - low > 0.5) problems.push([\`\${what}: the rows' heights\`, \`\${low.toFixed(2)}px to \${high.toFixed(2)}px\`, 'one height']);
      return;
    }
    const rows = all.filter(row => !row.matches('.hline, .tex8web-rowskip'));
    const bars = row => [...row.querySelectorAll('.tex8web-rule')].map(el => el.getBoundingClientRect())
      .filter(box => box.height > box.width);
    const em = parseFloat(getComputedStyle(table).fontSize);
    const pairs = rows.slice(1).flatMap((row, i) => {
      const above = bars(rows[i]), below = bars(row);
      const line = all.slice(all.indexOf(rows[i]) + 1, all.indexOf(row)).filter(r => r.matches('.hline'))
        .reduce((sum, r) => sum + parseFloat(getComputedStyle(r).borderTopWidth), 0);
      return above.flatMap(a => below.filter(b => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.1)
        .slice(0, 1).map(b => ({ a, b, i, line })));
    });
    if (pairs.length !== count) problems.push([\`\${what}: the pairs of bars in consecutive rows\`, pairs.length, count]);
    const band = { top: Infinity, bottom: -Infinity, pairs: [] };
    for (const { a, b, i, line } of pairs) {
      const space = b.top - a.bottom, at = \`\${what}: the bars of rows \${i + 1} and \${i + 2}, \${(a.left - left).toFixed(1)}px in\`;
      if (kind === 'apart') {
        if (space < range[0] * em || space > range[1] * em) {
          problems.push([\`\${at}, apart by\`, (space / em).toFixed(3) + 'em', \`\${range[0]}em to \${range[1]}em\`]);
        }
      } else if (Math.abs(space - line) > 0.02) {
        problems.push([\`\${at}, apart by\`, space.toFixed(2) + 'px', line ? line + 'px, the \\\\hline' : '0px']);
      } else {
        const top = Math.ceil(a.top + scrollY), bottom = Math.floor(b.bottom + scrollY);
        band.top = Math.min(band.top, top);
        band.bottom = Math.max(band.bottom, bottom);
        band.pairs.push({ at, top, bottom, left: Math.floor(Math.max(a.left, b.left)),
          right: Math.max(Math.floor(Math.max(a.left, b.left)) + 1, Math.ceil(Math.min(a.right, b.right))) });
      }
    }
    if (band.pairs.length) bands.push(band);
  });
  return { problems, bands, bg };
})()`;
const rowRuleTables = {
  'test-rule-rows': [['an l cell', 'touch', 2], ['two bars in a cell', 'touch', 4], ['beside math', 'touch', 2],
    ['a c cell', 'touch', 2], ['an r cell', 'touch', 2], ['a colored rule', 'touch', 2], ['italic', 'touch', 1],
    ['sans-serif', 'touch', 1], ['typewriter', 'touch', 1], ['small', 'touch', 1], ['footnote size', 'touch', 1],
    ['a theorem', 'touch', 1], ['a fitch.sty proof', 'touch', 6], ['a fitch.sty proof in \\scriptsize', 'touch', 2],
    ['a short rule beside text', 'even'], ['a short rule alone in its row', 'even'],
    ['rules with no depth', 'apart', 2, [0.33, 0.41]], ['a longtable', 'touch', 2], ['a deeper cell beside the rule', 'apart', 1, [0.02, 0.15]],
    ['\\arraystretch 1.5', 'touch', 1], ['\\arraystretch 2', 'apart', 1, [0.1, 0.5]], ['\\extrarowheight', 'touch', 1],
    ['\\arraystretch 2 and \\extrarowheight 4pt', 'apart', 1, [0.05, 0.3]],
    ['a \\\\[4pt]', 'apart', 1, [0.1, 0.13]], ['an \\hline', 'touch', 1],
    ['a \\footnotesize column', 'apart', 1, [0.1, 0.65]], ['a \\large column', 'touch', 1], ['a \\\\[2pt]', 'touch', 1],
    ['a p cell whose rule is in its first line', 'touch', 0], ['a p cell whose rule is in an \\mbox', 'touch', 0],
    ['a rule beside a p cell of one line', 'touch', 0], ['a rule after a p cell of one line', 'touch', 0],
    ['a rule beside an m cell of one line', 'touch', 0],
    ['a \\parbox of two lines', 'text'], ['a table in a cell', 'text'], ['a list in a p cell', 'text'],
    ['small text of several lines', 'text'], ['a rule that reaches only the top', 'touch', 1], ['a \\Huge letter', 'text'],
    ['an \\fbox', 'text'], ['a \\tcbox', 'text'], ['a table around a proof', 'text'],
    ['a fitch.sty proof in a cell', 'touch', 1], ['a rule after text in a p cell', 'text'],
    ['a colored rule after text in a p cell', 'text'], ['a rule that starts a p cell\'s second paragraph', 'text'],
    ['a footnote', 'text'], ['an abstract', 'text'], ['a table float', 'touch', 1]],
  'test-rule-rows-11pt': [['a fitch.sty proof', 'touch', 2]],
  'test-rule-rows-hyperref': [['an l cell with a link', 'touch', 2], ['a fitch.sty proof', 'touch', 4]],
};
// A delimiter built from pieces, drawn as tall as the PDF's with no gap
// between its pieces: each [formula, selector, height], for the selector's
// first match in the formula. The rows with ink in the element's columns
// span the height within a pixel, and the column with the most ink (the
// stem), with one column on each side, has in each row at least half its
// median ink. Ink is a pixel's distance from the color of the shot's first
// pixel, the background, as a share of the text color's. Failures: [what,
// got, want]
async function builtDelimiter(page, want) {
  const wrong = [];
  for (const [i, selector, height] of want) {
    const at = await page.evaluate(`(() => {
      const math = document.querySelectorAll('mjx-container')[${i}];
      const el = math && [...math.querySelectorAll(${JSON.stringify(selector)})].find(el => !el.closest('mjx-assistive-mml'));
      if (!el) return null;
      const r = el.getBoundingClientRect(), [fg] = getComputedStyle(el).color.match(/\\d+/g).map(Number);
      return { left: Math.floor(r.left), right: Math.ceil(r.right), top: r.top + scrollY, bottom: r.bottom + scrollY, fg,
        em: parseFloat(getComputedStyle(math).fontSize) };
    })()`);
    if (!at) { wrong.push([`formula ${i + 1}`, 'no ' + selector, height]); continue; }
    const from = Math.floor(at.top) - 2, to = Math.ceil(at.bottom) + 2;
    const { width, channels, rows } = decode(Buffer.from(await page.screenshot(from, to - from), 'base64'));
    const bg = rows[at.left * channels];
    const ink = (x, y) => (bg - rows[(y * width + x) * channels]) / (bg - at.fg);
    const xs = Array.from({ length: at.right - at.left }, (_, k) => at.left + k);
    const inked = Array.from({ length: to - from }, (_, y) => y).filter(y => xs.some(x => ink(x, y) > 0.1));
    const got = (inked.at(-1) - inked[0] + 1) / at.em;
    if (Math.abs(got - height) * at.em > 1) wrong.push([`formula ${i + 1}: ${selector}'s ink`, got.toFixed(3), height]);
    const total = x => inked.reduce((sum, y) => sum + ink(x, y), 0);
    const stem = xs.reduce((a, b) => (total(b) > total(a) ? b : a));
    const across = inked.map(y => ink(stem - 1, y) + ink(stem, y) + ink(stem + 1, y));
    const median = [...across].sort((a, b) => a - b)[across.length >> 1];
    const gap = across.findIndex(v => v < median / 2);
    if (gap !== -1) wrong.push([`formula ${i + 1}: ${selector}'s stem, ${gap}px below its top`, across[gap].toFixed(2), median.toFixed(2)]);
  }
  return wrong;
}
const builtDelimiters = {
  // (TeX's radical over a display sum, 3.6em: cmex's pieces, a 1.8em
  // bottom, a 0.6em top, and two 0.6em pieces between)
  'test-math-display-op': [[1, 'mjx-surd mjx-stretchy-v', 3.6]],
};

// dcolumn's D columns: in each column of a table, the numbers line up on
// their separators as in the PDF, and an integer ends where the
// separators start. A cell is a number if its text is digits with at most
// a minus, parentheses, one separator, and stars after it. The separator
// is the first one after dcolumn's part before it (tex8web-dc-int), and no
// character of that part ends to the right of the separator. Characters set
// by MathJax are measured by their mjx-c boxes, without the hidden MathML
// copy. Each digit is upright, in the body's serif face, and at the size
// of the row's first cell, as math digits are in the PDF. Columns count
// the cells that a \multicolumn spans. Checked with JavaScript off.
// decimals has the number of columns with two or more numbers. Failures:
// [the first row's text, what is wrong]
const separated = `(() => {
  const chars = cell => {
    const found = [], walk = document.createTreeWalker(cell, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const node = walk.currentNode;
      if ((node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest('mjx-assistive-mml')) continue;
      if (node.nodeType === Node.ELEMENT_NODE) {
        const code = node.nodeName === 'MJX-C' && [...node.classList].find(c => /^mjx-c[0-9A-F]+$/.test(c));
        if (code) found.push([String.fromCodePoint(parseInt(code.slice(5), 16)), () => node.getBoundingClientRect(), node]);
      } else if (!node.parentElement.closest('mjx-container')) {
        for (let i = 0; i < node.length; i++) if (/\\S/.test(node.data[i])) {
          const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
          found.push([node.data[i], () => range.getBoundingClientRect(), node.parentElement]);
        }
      }
    }
    return found;
  };
  const body = getComputedStyle(document.body).fontFamily;
  let checked = 0;
  const wrong = [...document.querySelectorAll('table')].flatMap(table => {
    const name = table.rows[0].textContent.trim().slice(0, 20), columns = new Map(), faults = [];
    for (const row of table.rows) {
      let column = 0;
      const size = getComputedStyle(chars(row.cells[0])[0]?.[2] || row.cells[0]).fontSize;
      for (const cell of row.cells) {
        const at = column;
        column += cell.colSpan;
        const found = chars(cell), text = found.map(([c]) => c).join('');
        if (!/^\\(?[−-]?\\d*(?:[.,⋅·]\\d*)?\\)?[∗*]*$/.test(text) || !/\\d/.test(text)) continue;
        const sep = found.find(([c, , el]) => /[.,⋅·]/.test(c) && !el.closest('.tex8web-dc-int')),
          digits = found.filter(([c]) => /\\d/.test(c));
        const over = sep && found.find(([, box, el]) => el.closest('.tex8web-dc-int') && box().right > sep[1]().left + 0.5);
        if (over) faults.push([name, \`\${text}'s \${over[0]} ends \${(over[1]().right - sep[1]().left).toFixed(1)}px right of its separator\`]);
        columns.set(at, [...columns.get(at) || [], [text, sep ? sep[1]().left : digits[digits.length - 1][1]().right]]);
        for (const [c, , el] of digits) {
          const style = getComputedStyle(el);
          if (style.fontSize !== size || style.fontStyle !== 'normal' || style.fontFamily !== body) {
            faults.push([name, \`\${text}'s \${c} is \${style.fontStyle} \${style.fontSize} \${style.fontFamily}, not normal \${size} \${body}\`]);
            break;
          }
        }
      }
    }
    return [...faults, ...[...columns.values()].filter(cells => cells.length > 1).flatMap(cells => {
      checked++;
      const [first, x] = cells[0];
      return cells.filter(([, y]) => Math.abs(y - x) > 0.5)
        .map(([text, y]) => [name, \`\${text}'s separator \${(y - x).toFixed(1)}px from \${first}'s\`]);
    })];
  });
  return { checked, wrong };
})()`;
const decimals = { 'test-dcolumn': 19, 'test-dcolumn-hyperref': 1 };

// Each picture lowered below the baseline (text.lua) with the share of its
// height below the baseline that it has in the PDF, also where the picture
// is shrunk to the column. The baseline is found with a zero-size
// inline-block right after the picture, on the picture's line. Checked
// with JavaScript off, on a wide screen and on a phone. hangs has the
// shares in the page's order. Failures: [the picture, what is wrong]
const hung = `(shares => {
  const pictures = [...document.querySelectorAll('img[style*="vertical-align"]')];
  const wrong = pictures.flatMap((img, i) => {
    const probe = document.createElement('tex8web-probe');
    probe.style.cssText = 'display: inline-block; width: 0; height: 0';
    img.after(probe);
    const box = img.getBoundingClientRect(), below = box.bottom - probe.getBoundingClientRect().bottom;
    probe.remove();
    const want = shares[i] * box.height;
    return Math.abs(below - want) > 0.5
      ? [[img.alt || img.getAttribute('src'), \`\${below.toFixed(1)}px of \${box.height.toFixed(1)}px below the baseline, not \${want.toFixed(1)}px\`]] : [];
  });
  return { checked: pictures.length, wrong };
})`;
const hangs = { 'test-turned-over': [1, 1, 0.25, 0.75, 1, 1, 1, 1] };
// In dark mode, the pictures drawn as SVG that hold an \includegraphics
// and have no dark copy (class tex8web-graphic) are shown as they are, on
// white, and the other such pictures show their dark copies, the file
// named as the picture with -dark: how many of each (test-boxgfx.tex; in
// test-dark-picture-graphic.tex, a label in a corner of a turned
// graphic's box, off the graphic, is not on it). No
// picture has a filter. In light mode, the first have no background, as a
// box behind them may have a color, and no picture shows its dark copy.
const darkPictures = { 'test-boxgfx': [2, 16], 'test-display-picture-beside': [0, 34],
  'test-display-picture-beside-hyperref': [0, 4], 'test-display-picture-beside-plain': [0, 8],
  'test-display-picture-beside-graphicx': [0, 4], 'test-picgfx': [24, 9], 'test-picgfx-hyperref': [24, 7],
  'test-overpic': [24, 0], 'test-dark-picture-graphic': [0, 3] };
// The graphics that are not clipped in the pictures that hold them, each
// inside its picture, after any rotation or scale, with each SVG put in a
// blank page: how many (test-boxgfx.tex)
const graphicsInside = { 'test-boxgfx': 14, 'test-picgfx': 29, 'test-picgfx-hyperref': 26 };
const graphicOutside = svg => `(() => {
  document.body.innerHTML = ${JSON.stringify(svg)};
  const root = document.body.firstElementChild.getBoundingClientRect();
  return [...document.querySelectorAll("svg[overflow='visible'] > image")].map(image => {
    const box = image.getBoundingClientRect();
    return box.left < root.left - 0.5 || box.top < root.top - 0.5 || box.right > root.right + 0.5 || box.bottom > root.bottom + 0.5;
  });
})()`;
// Holes cut by a clip under the even-odd rule: in each picture, in order,
// whether blue shows near each point [x, y, blue]. The point is in cm in
// the picture's coordinates, which a grid from (-1,-1) to (4,3) bounds.
// Near is a square 0.16cm wide. A blue pixel has its blue at least 64
// above its red and green (test-evenodd-clip.tex)
const clipHoles = { 'test-evenodd-clip': [
  [[0.75, 0.5, true], [1.5, 1, false], [2.5, 0.583, false]],
  [[0.75, 0.5, true], [1.5, 1, false], [2.5, 0.583, true]],
  [[1.5, 2, true], [1.5, 1, false]],
] };
const clipHoleSvg = svg => `(() => {
  document.body.style.margin = 0;
  document.body.innerHTML = ${JSON.stringify(svg)};
  const root = document.body.firstElementChild;
  root.style.cssText = 'display: block; width: 1000px; height: auto';
  return root.getBoundingClientRect().height;
})()`;
// the oklch lightness, chroma, and hue in degrees of an sRGB color, each
// channel from 0 to 255 (Björn Ottosson's OKLab)
const oklch = rgb => {
  const [r, g, b] = rgb.map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const [L, A, B] = [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
};
// the page's background and text in dark mode
const darkBackground = [0x20, 0x1E, 0x1D], darkText = [0xE3, 0xE3, 0xE3];
// In dark mode, a picture keeps each color's hue, as \textcolor text
// does (test-dark-picture-hue.tex). The picture's lines are found top to
// bottom in a column a fifth of the way across it, as runs of pixels
// that differ from the page's background, and each line's middle pixel
// and the word in its color differ in hue (of oklch) by less than 30
// degrees. darkHues: how many words, and lines. darkLines: a line, by its
// index, whose pixel has the lightness of the rule of lines in
// darksvg.lua, max(L, 1 - L, 0.75) of its word's light mode color, within
// 0.02, and is lighter than the background: the yellow line, which a
// filter that inverts lightness shows dark.
const darkHues = { 'test-dark-picture-hue': 7 };
const darkLines = { 'test-dark-picture-hue': 3 };
const darkWords = `(() => {
  const img = [...document.images].find(img => /\\d+x\\.svg$/.test(img.getAttribute('src')));
  const box = img.getBoundingClientRect();
  const words = [...document.querySelectorAll('span[style*="light-dark(#"]')].map(word => {
    const probe = document.createElement('canvas').getContext('2d');
    probe.fillStyle = getComputedStyle(word).color;
    probe.fillRect(0, 0, 1, 1);
    return [word.textContent.replace(/\\s+/g, ' '), word.getAttribute('style').match(/light-dark\\((#[0-9A-Fa-f]{6})/)[1],
      [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3)];
  });
  return { x: Math.round(box.left + box.width / 5), top: Math.floor(box.top + scrollY), height: Math.ceil(box.height), words };
})()`;
// the middle pixel of each run of pixels unlike the background in column
// x of a decoded screenshot
const runs = ({ width, height, channels, rows }, x) => {
  const found = [];
  let start = -1;
  for (let y = 0; y <= height; y++) {
    const at = (y * width + x) * channels;
    const unlike = y < height && darkBackground.reduce((sum, c, i) => sum + Math.abs(rows[at + i] - c), 0) > 48;
    if (unlike && start < 0) start = y;
    if (!unlike && start >= 0) {
      const middle = (Math.floor((start + y - 1) / 2) * width + x) * channels;
      found.push([...rows.subarray(middle, middle + 3)]);
      start = -1;
    }
  }
  return found;
};
// In dark mode, a pixel inside each region of a picture: a white fill shows
// the page's background, #201E1D, in a cell of a mesh, an open circle, and
// a label's box drawn over a line (test-dark-picture-fills.tex); the
// page's text on a yellow or cyan fill large enough to hold text has a
// contrast from 4.5:1 to 7:1, so that the fill is dark enough and keeps
// its color, and a yellow dot keeps the oklch lightness of yellow, 0.968,
// within 0.02, and a green region at 15% opacity, which shades the page
// in light mode, shades it lighter by 0.08 or more in dark mode
// (test-dark-picture-fill.tex); and the transparent part of a
// graphic shows white (test-dark-picture-graphic.tex). Each: its name,
// its picture, its place as a share of the picture's width and height,
// from the picture's SVG, and its color as rgb, 'text', 'shade', or its
// lightness, if not the background
const darkFills = { 'test-dark-picture-fills': [['a cell of the mesh', 0, 0.1259, 0.7956], ['the open circle', 1, 0.6651, 0.5],
  ["the label's box", 1, 0.4294, 0.4072]],
  'test-dark-picture-fill': [['the yellow node', 0, 0.0297, 0.5, 'text'], ['the yellow dot', 1, 0.74, 0.5, 0.968],
    ['the yellow region', 2, 0.7773, 0.7945, 'text'], ['the cyan box', 3, 0.0514, 0.5, 'text'],
    ['the translucent green region', 4, 0.5, 0.5, 'shade']],
  'test-dark-picture-graphic': [['the transparent part of the graphic', 0, 0.0993, 0.234, [255, 255, 255]]] };
// In dark mode, each picture with a graphic that shows its dark copy shows
// the graphic as in light mode, pixel for pixel, 2px inside the graphic's
// edges (test-boxgfx.tex): how many pictures. The place in its picture of
// the <svg> that shows the graphic, which a trimmed graphic overflows, is
// measured with the SVG put in a blank page.
const graphicsKept = { 'test-boxgfx': 14 };
const graphicPlaces = svg => `(() => {
  document.body.innerHTML = ${JSON.stringify(svg)};
  const root = document.body.firstElementChild.getBoundingClientRect();
  return [...document.querySelectorAll("svg[overflow] > image")].map(image => {
    const inner = image.parentNode, to = inner.parentNode.getScreenCTM();
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(key => inner[key].baseVal.value);
    const corners = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => new DOMPoint(px, py).matrixTransform(to));
    const [xs, ys] = [corners.map(p => p.x), corners.map(p => p.y)];
    return [Math.max(Math.min(...xs), root.left), Math.max(Math.min(...ys), root.top), Math.min(Math.max(...xs), root.right),
      Math.min(Math.max(...ys), root.bottom)].map((v, i) => (v - (i % 2 ? root.top : root.left)) / (i % 2 ? root.height : root.width));
  });
})()`;
const copiedGraphics = `[...document.images].filter(img => /\\d+x\\.svg$/.test(img.getAttribute('src'))
  && getComputedStyle(img).content === \`url("\${img.src.replace(/\\.svg$/, '-dark.svg')}")\`).map(img => {
  const box = img.getBoundingClientRect();
  return [img.getAttribute('src'), box.left, box.top + scrollY, box.width, box.height];
})`;
// (each picture's class, filter, whether it shows its dark copy, and
// background)
const darkSeen = `[...document.images].filter(img => /\\d+x\\.svg$/.test(img.getAttribute('src'))).map(img => {
  const style = getComputedStyle(img);
  return [img.classList.contains('tex8web-graphic'), style.filter,
    style.content === \`url("\${img.src.replace(/\\.svg$/, '-dark.svg')}")\`, style.backgroundColor];
})`;
// The height of each picture with a dark copy in light mode, and as dark
// mode starts, measured before the copy, which only dark mode loads, can
// load: in the same task
const heldHeights = `(() => {
  const imgs = [...document.images].filter(img => /\\d+x\\.svg$/.test(img.getAttribute('src')) && /-dark\\.svg/.test(img.style.content));
  const before = imgs.map(img => img.getBoundingClientRect().height);
  document.documentElement.dataset.theme = 'dark';
  return imgs.map((img, i) => [img.getAttribute('src'), before[i], img.getBoundingClientRect().height]);
})()`;
// Forced colors, as in Windows' high-contrast mode, as Chrome emulates
// it: the computed styles have the system's colors (css/tex8web.css,
// "forced colors"). What each document checks: toc, the table of
// contents entry being read, with the colored text in it, the entry of
// its section once the section is closed, and the filter's selected match,
// each in the system's highlight colors; target, a heading, a tcolorbox,
// and an equation that scrolls sideways, which a link leads to, outlined
// in the highlight's color, with no fade to hide the outline; drawer, no
// outline that hides the page beside the open drawer; theme, no theme
// button or switch; rule, a \rule in math in the text's color; pictures,
// each picture as in the system's light or dark mode whatever the theme,
// with the counts of darkPictures: the dark copies only in dark mode.
const forcedColors = { 'test-forced-colors': ['toc', 'target', 'drawer', 'theme', 'rule'], 'test-picgfx': ['pictures'] };
// a system color's value, which forced colors keep
const systemColor = `(name => {
  const probe = document.body.appendChild(document.createElement('div'));
  probe.style.color = name;
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
})`;
// (test-forced-colors.tex: the subsection with colored text, read in a
// window too short for every entry, so that its section can be closed)
const forcedToc = `(async () => {
  const frames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  const want = ${systemColor}('HighlightText') + ' on ' + ${systemColor}('Highlight');
  // (an entry's highlight is its row's ::after, css/tex8web.css)
  const colors = (a, entry = true) => {
    if (!a) return null;
    const style = getComputedStyle(a);
    // (a search's marks keep the system's mark colors)
    const odd = [...a.querySelectorAll('*')].filter(el => !el.closest('mark, .tex8web-search-hit') && getComputedStyle(el).color !== style.color).length;
    return style.color + ' on ' + (entry ? getComputedStyle(a.parentElement, '::after') : style).backgroundColor
      + (odd ? ', ' + odd + ' parts in other colors' : '');
  };
  const seen = {};
  [...document.querySelectorAll('h4')].find(h => h.textContent.includes('red'))?.scrollIntoView();
  for (let i = 0; i < 20 && !document.querySelector('.tex8web-toc a[aria-current]')?.textContent.includes('red'); i++) await frames();
  const current = document.querySelector('.tex8web-toc a[aria-current]');
  seen.current = current?.textContent.includes('red') && colors(current);
  const more = document.querySelector('.tex8web-toc .tex8web-reading > .tex8web-toc-more[aria-expanded="true"]');
  more?.click();
  await frames();
  seen.closed = more?.getAttribute('aria-expanded') === 'false' && colors(more.parentElement.querySelector(':scope > a'));
  document.getElementById('tex8web-search').showPopover();
  const input = document.querySelector('.tex8web-search-field');
  input.focus();
  input.value = 'Second';
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
  await frames();
  seen.selected = colors(document.querySelector('.tex8web-search-results [aria-selected="true"] > a'), false);
  return { want, ...seen };
})()`;
async function forcedColored(chrome, file, doc) {
  const url = pathToFileURL(file).href, checks = forcedColors[doc.name], problems = [];
  const options = { forcedColors: true, javascript: false };
  if (checks.includes('toc')) {
    const { want, ...seen } = await chrome.withPage(url, { width: 1400, height: 200, forcedColors: true }, page => page.evaluate(forcedToc));
    for (const [what, name] of [['current', 'the entry being read'], ['closed', 'the entry of the closed section being read'],
        ['selected', "the search's highlighted result"]]) {
      if (seen[what] !== want) problems.push(`in forced colors, ${name}: ${seen[what] || 'none'}, not ${want}`);
    }
  }
  if (checks.includes('target')) {
    for (const [selector, width, anchor] of [['h3[id]', 1400, 'h3[id]'], ['.tcolorbox', 1400, '.tcolorbox > a[id]'],
        ['mjx-container[display]', 390, '.tex8web-eq-anchor, .tex8web-eq-anchor-end']]) {
      const seen = await chrome.withPage(url, { width, forcedColors: true }, page => page.evaluate(`(async () => {
        const box = document.querySelector(${JSON.stringify(selector)});
        location.hash = document.querySelector(${JSON.stringify(anchor)}).id;
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const style = getComputedStyle(box), scrolls = box.classList.contains('tex8web-scrolls');
        return [style.outlineStyle + ' ' + style.outlineColor + ', mask ' + style.maskImage + (scrolls ? ', scrolls' : ''),
          'solid ' + ${systemColor}('Highlight') + ', mask none' + (box.matches('mjx-container') ? ', scrolls' : '')];
      })()`));
      if (seen[0] !== seen[1]) problems.push(`in forced colors at ${width}px, the target ${selector}: ${seen[0]}, not ${seen[1]}`);
    }
  }
  if (checks.includes('drawer')) {
    const outline = await chrome.withPage(url, { width: 390, forcedColors: true }, page => page.evaluate(`(() => {
      const toc = document.getElementById('tex8web-toc');
      toc.showPopover();
      return getComputedStyle(toc).outlineStyle;
    })()`));
    if (outline !== 'none') problems.push(`in forced colors at 390px, the open drawer has a ${outline} outline over the page`);
  }
  if (checks.includes('theme')) {
    for (const [javascript, selector] of [[true, '.tex8web-theme'], [false, '.tex8web-theme-switch']]) {
      const display = await chrome.withPage(url, { forcedColors: true, javascript },
        page => page.evaluate(`getComputedStyle(document.querySelector('${selector}')).display`));
      if (display !== 'none') problems.push(`in forced colors${javascript ? '' : ' without JavaScript'}, ${selector} displayed as ${display}`);
    }
  }
  if (checks.includes('rule')) {
    const { rules, wrong } = await chrome.withPage(url, options, page => page.evaluate(`(() => {
      const rules = [...document.querySelectorAll('mjx-mspace[style*="background-color"]')];
      const want = ${systemColor}('CanvasText');
      return { rules: rules.length, wrong: rules.map(rule => getComputedStyle(rule).backgroundColor).filter(color => color !== want) };
    })()`));
    if (!rules) problems.push('in forced colors, no \\rule in math');
    for (const color of wrong) problems.push(`in forced colors, a \\rule in math drawn in ${color}, not the text's color`);
  }
  if (checks.includes('pictures')) {
    const [graphics, others] = darkPictures[doc.name];
    for (const [colorScheme, theme] of [['dark', 'light'], ['light', 'dark']]) {
      const seen = await chrome.withPage(url, { ...options, colorScheme }, async page => {
        await page.evaluate(`document.documentElement.dataset.theme = '${theme}'`);
        return page.evaluate(darkSeen);
      });
      const dark = colorScheme === 'dark';
      const shown = seen.filter(([graphic, filter, copy, background]) => graphic && filter === 'none' && !copy
        && background === (dark ? 'rgb(255, 255, 255)' : 'rgba(0, 0, 0, 0)')).length;
      const plain = seen.filter(([graphic, filter, copy]) => !graphic && filter === 'none' && copy === dark).length;
      if (shown !== graphics || plain !== others) {
        problems.push(`in forced colors in ${colorScheme} mode with data-theme="${theme}", ${shown} pictures with a graphic and ${plain} others shown as in ${colorScheme} mode, not ${graphics} and ${others}`);
      }
    }
  }
  return problems;
}
async function hanging(page, doc, where) {
  const shares = hangs[doc.name];
  const { checked, wrong } = await page.evaluate(`${hung}(${JSON.stringify(shares)})`);
  return [...checked === shares.length ? [] : [`${where}: ${checked} lowered pictures, not ${shares.length}`],
    ...wrong.map(([name, what]) => `${where}: the picture ${name}: ${what}`)];
}

// Each picture alone in display math, centered in the column as in the
// PDF, within 0.5px, and not lowered or raised, or left of center beside
// a wide mark. An equation number or QED box after the picture is at the
// column's right, on the picture's bottom line, and a QED box under a
// number is in the display, at the right. centers has the numbers of such
// pictures and of the marks after them. Failures: [the picture, what is
// wrong]
const centered = `(() => {
  const column = document.querySelector('main') ?? document.body, style = getComputedStyle(column);
  const box = column.getBoundingClientRect();
  const middle = (box.left + parseFloat(style.paddingLeft) + box.right - parseFloat(style.paddingRight)) / 2;
  const pictures = [...document.querySelectorAll(':is(.mathjax-block, .mathjax-env) img')];
  let marks = 0;
  const wrong = pictures.flatMap(img => {
    // (a period or comma after the picture is centered with it, on its bottom line)
    const punct = img.nextElementSibling?.matches('.tex8web-picture-punct') && img.nextElementSibling;
    const at = img.getBoundingClientRect(), until = punct ? punct.getBoundingClientRect() : at;
    const off = (at.left + until.right) / 2 - middle;
    const name = img.alt || img.getAttribute('src');
    const next = punct ? punct.nextElementSibling : img.nextElementSibling;
    const mark = next?.matches('.tex8web-picture-tag, .tex8web-qed') && next.getBoundingClientRect();
    if (mark) marks++;
    // (a picture beside a wide mark may be left of center, up to 1em from the mark)
    const em = parseFloat(getComputedStyle(img.parentElement).fontSize);
    const moved = mark && off < 0 && mark.left - at.right < em + 0.5;
    // every mark after the picture, in the display's box
    const block = img.parentElement.getBoundingClientRect();
    const after = [...img.parentElement.querySelectorAll(':scope > img ~ :is(.tex8web-picture-tag, .tex8web-qed)')];
    return [...Math.abs(off) > 0.5 && !moved ? [[name, \`its center \${off.toFixed(1)}px from the column's\`]] : [],
      ...after.filter(e => e.getBoundingClientRect().bottom > block.bottom + 0.5 || e.getBoundingClientRect().right > box.right - parseFloat(style.paddingRight) + 0.5)
        .map(e => [name, \`its \${e.className} is outside the display\`]),
      ...after.filter(e => Math.abs(e.getBoundingClientRect().right - (box.right - parseFloat(style.paddingRight))) > 0.5)
        .map(e => [name, \`its \${e.className} is not at the right\`]),
      ...img.style.verticalAlign ? [[name, \`vertical-align \${img.style.verticalAlign}\`]] : [],
      ...punct && (until.bottom < at.bottom - 0.5 || until.bottom - at.bottom > until.height / 2 || until.left < at.right - 0.5 || until.left > at.right + 1) ? [[name, 'the punctuation after it is not at its bottom right']] : [],
      ...mark && Math.abs(mark.bottom - at.bottom) > 0.5 ? [[name, \`the mark after it ends \${(mark.bottom - at.bottom).toFixed(1)}px below its bottom\`]] : [],
      ...mark && Math.abs(mark.right - (box.right - parseFloat(style.paddingRight))) > 0.5 ? [[name, 'the mark after it is not at the right']] : [],
      ...mark && mark.left < until.right - 0.5 ? [[name, \`the mark after it covers it by \${(until.right - mark.left).toFixed(1)}px\`]] : []];
  });
  return { checked: [pictures.length, marks], wrong };
})()`;
const centers = { 'test-display-picture': [41, 15], 'test-display-picture-hyperref': [5, 2],
  'test-display-picture-beside': [34, 0], 'test-display-picture-beside-hyperref': [4, 0],
  'test-display-picture-beside-plain': [8, 0], 'test-display-picture-beside-graphicx': [4, 0] };
// Each display picture in a list item, centered on the item's text, as
// LaTeX centers a display on the list's line width, within 0.5px, at a
// desktop and a phone width, and at the desktop width as wide as its
// style sets it, not narrowed to the item's text, as a picture of the
// column's width would be: how many (test-display-picture-beside-list.tex)
const itemCenters = { 'test-display-picture-beside-list': 1 };
// [the picture, its center from the text's, how much narrower than its style sets it]
const itemCentered = `[...document.querySelectorAll('.tex8web-list > * > :last-child .mathjax-block > img')].map(img => {
  const text = img.closest('.tex8web-list > * > :last-child').getBoundingClientRect(), at = img.getBoundingClientRect();
  img.style.maxWidth = 'none';
  const set = img.getBoundingClientRect().width;
  img.style.maxWidth = '';
  return [img.getAttribute('src'), (at.left + at.right) / 2 - (text.left + text.right) / 2, set - at.width];
})`;
// Each display, table, and verbatim block (css/tex8web.css) in the
// column: as wide as the block around it, so not narrowed by a footnote
// floated beside it, and nothing shown past the column's right edge or
// over a footnote. One wider than the column scrolls sideways, with its
// left end shown before it is scrolled, and none scrolls up and down. One
// in a center that is wider than the column starts at the column's left
// edge. A centered tabular that fits stays centered. Checked with
// JavaScript off, on a wide screen and on a phone. wideBlocks has, at each
// width, the number of blocks wider than the column and the number of
// claps in a display that keep their zero width (js/tex8web.js widens a
// clap around a whole display). Failures: [the block's number, its text,
// what is wrong]
const scrollers = `(() => {
  const style = getComputedStyle(document.body), body = document.body.getBoundingClientRect();
  const left = body.left + parseFloat(style.paddingLeft), right = body.right - parseFloat(style.paddingRight);
  const notes = [...document.querySelectorAll('.tex8web-sidenote')].map(note => note.getBoundingClientRect());
  const blocks = [...document.querySelectorAll(
    'mjx-container[display], div.tabular, div.longtable, pre, div.alltt, div.verbatiminput, div.listing, div.listinginput, '
    + 'div.verbatimtabinput')];
  let wide = 0, claps = 0;
  const wrong = blocks.flatMap((block, i) => {
    const name = block.textContent.trim().slice(0, 20), problems = [];
    claps += [...block.querySelectorAll('mjx-mpadded')]
      .filter(clap => clap.getBoundingClientRect().width < 0.5 && clap.querySelector('mjx-c')).length;
    const box = block.getBoundingClientRect(), outer = block.parentElement.getBoundingClientRect();
    const around = getComputedStyle(block.parentElement);
    if (Math.abs(box.left - outer.left - parseFloat(around.paddingLeft)) > 0.5
        || Math.abs(outer.right - parseFloat(around.paddingRight) - box.right) > 0.5) {
      problems.push(\`at \${box.left.toFixed(1)} to \${box.right.toFixed(1)}px in a block at \${outer.left.toFixed(1)} to \${outer.right.toFixed(1)}px\`);
    }
    // the content's boxes: its elements and its text
    const rects = [...block.querySelectorAll('*')].map(el => el.getBoundingClientRect());
    const text = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    while (text.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(text.currentNode);
      rects.push(...range.getClientRects());
    }
    const content = rects.filter(r => r.width);
    const shown = getComputedStyle(block).overflowX === 'visible'
      ? Math.max(box.right, ...content.map(r => r.right)) : box.right;
    if (shown > right + 0.5) problems.push(\`shown \${(shown - right).toFixed(1)}px past the column\`);
    if (notes.some(note => note.left < shown - 0.5 && box.left < note.right && note.top < box.bottom && box.top < note.bottom)) {
      problems.push('over a footnote');
    }
    if (block.scrollWidth > block.clientWidth) {
      wide++;
      const start = Math.min(...content.map(r => r.left));
      if (start < box.left - 0.5) problems.push(\`its left end \${(box.left - start).toFixed(1)}px left of it, out of reach\`);
      if (block.closest('div.center') && Math.abs(box.left - left) > 0.5) {
        problems.push(\`in a center, \${(box.left - left).toFixed(1)}px from the column's left edge\`);
      }
    }
    block.scrollTop = block.scrollHeight;
    if (block.scrollTop) problems.push(\`scrolls \${block.scrollTop}px down\`);
    block.scrollTop = 0;
    const table = block.querySelector(':scope > table.tex8web-center');
    if (table && table.offsetWidth < block.clientWidth) {
      const at = table.getBoundingClientRect(), off = (at.left + at.right - box.left - box.right) / 2;
      if (Math.abs(off) > 0.5) problems.push(\`its table \${off.toFixed(1)}px from the center\`);
    }
    return problems.map(what => [i + 1, name, what]);
  });
  return { checked: [blocks.length, wide, claps], wrong };
})()`;
const wideBlocks = { 'test-wideblocks': { 1400: [7, 1], 390: [10, 1] } };
// The heading over each abstract, .abstracttitle, in the size of the
// abstract's text, as both are \small in an article and in the text's
// size on a report's title page, and its baseline above the baseline of
// the abstract's first line by the abstract's leading and the PDF's glue
// between them. Each baseline is found with a zero-size inline-block at
// the end of the heading and at the start of the first paragraph with
// text. abstractTitles has, for each document, the heading's size in ems
// of the text, or null, for each abstract in order that glue in ems of
// the text, the heading's element (tag, h3 if not given), and the numbers
// of the abstracts whose first paragraph starts with \noindent, which must
// not be p.indent (noindent). Checked with JavaScript off. Failures: [the
// abstract's number, what is wrong]
const abstractTitle = ({ size, glue, tag = 'h3', noindent = [] }) => `(() => {
  const em = parseFloat(getComputedStyle(document.body).fontSize);
  const titles = [...document.querySelectorAll('.abstract > .abstracttitle')];
  const wrong = titles.flatMap((h, i) => {
    if (h.localName !== '${tag}') return [[i + 1, \`a heading \${h.localName}, not ${tag}\`]];
    const p = [...h.parentElement.querySelectorAll('p')].find(p => p.textContent.trim());
    if (!p) return [[i + 1, 'no paragraph with text']];
    const probes = [h.lastElementChild ?? h, p].map(parent => {
      const probe = document.createElement('tex8web-probe');
      probe.style.cssText = 'display: inline-block; width: 0; height: 0';
      parent === p ? parent.prepend(probe) : parent.append(probe);
      return probe;
    });
    const [a, b] = probes.map(probe => probe.getBoundingClientRect().bottom);
    // (the size of the first letters of each, as tex4ht puts them in a
    // span of the font's size, outside math, which MathJax sizes itself.
    // A filter callback cannot run with JavaScript off)
    const size = el => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walk.nextNode()) && (!n.data.trim() || n.parentElement.closest('mjx-container')));
      return n ? parseFloat(getComputedStyle(n.parentElement).fontSize) : NaN;
    };
    const [title, text] = [h, p].map(size);
    probes.forEach(probe => probe.remove());
    const want = ${JSON.stringify(glue)}[i] * em + parseFloat(getComputedStyle(p).lineHeight);
    const sizes = \`heading \${(title / em).toFixed(3)}em, text \${(text / em).toFixed(3)}em\`;
    return [...${JSON.stringify(noindent)}.includes(i + 1) && p.classList.contains('indent') ? [[i + 1, 'a first paragraph p.indent after noindent']] : [],
      ...!(Math.abs(title - text) <= 0.05) ? [[i + 1, sizes]] : [],
      ...${size} !== null && !(Math.abs(title / em - ${size}) <= 0.002) ? [[i + 1, \`\${sizes}, not ${size}em\`]] : [],
      ...Math.abs(b - a - want) > 0.5 ? [[i + 1, \`\${((b - a) / em).toFixed(3)}em from the heading's baseline to the text's, not \${(want / em).toFixed(3)}em\`]] : []];
  });
  return { checked: titles.length, wrong };
})()`;
// (measured in each fixture's PDF from pdflatex, with \pdfsavepos at the
// heading and at the first line, less the \small \baselineskip, or the
// text's on a title page. At 10pt the distance is 15.675pt after a blank
// line, \maketitle, or a heading, 13.675pt after text in the same
// paragraph or a display, which is \partopsep's 2pt less, and 14.050pt in
// sans-serif. It is 15.250pt at 11pt, 19.304pt at 12pt, and 22pt on a
// title page. The size is \small's over the text's, 9/10 at 10pt. At 11pt
// and 12pt it is null: the page sets the abstract's text at 0.900em there,
// not at 10/10.95 and 10.95/12, which is another gap)
const abstractTitles = {
  'test-abstitle': { size: 0.9,
    glue: [0.467507, 0.267507, 0.267507, 0.304998, 0.467507, 0.467507, 0.267507, 0.267507, 0.267507, 0.267507],
    noindent: [10] },
  'test-abstitle-11pt': { size: null, glue: [0.296800] },
  'test-abstitle-12pt': { size: null, glue: [0.475317] },
  'test-abstitle-report': { size: 1, glue: [1] },
  'test-abstitle-titlepage': { size: 1, glue: [1] },
  'test-abstitle-notitlepage': { size: 0.9, glue: [0.267507] },
  // (a config's h2 for the heading, test-abstitle-config.cfg)
  'test-abstitle-config': { size: 0.9, glue: [0.467507, 0.267507], tag: 'h2' },
};
// The side indents of each paragraph of an abstract, from the column's
// edges: the paragraphs of .abstract, or the abstract itself when its text
// is not in paragraphs, as revtex's. On a wide screen an indent is the
// PDF's margin in ems of the text. On a narrow screen, and in print, it is
// the PDF's margin as a share of the PDF's text width, here of the column.
// abstractIndents has the number of such paragraphs, the number of them
// that are abstracts with no paragraph (bare), and, at each width, the
// indent on each side, or [left, right]: a number is a share of the
// abstract's box, which is the column unless a config gives the box a
// margin, and a string in em is ems of the body's font. revtex's abstract,
// set without a list, keeps html4.4ht's 1em at every width. Checked with
// JavaScript off. Failures: [the paragraph's text, what is wrong]
const abstractIndent = `(() => {
  const style = getComputedStyle(document.body), body = document.body.getBoundingClientRect();
  const left = body.left + parseFloat(style.paddingLeft), right = body.right - parseFloat(style.paddingRight);
  let bare = 0;
  const paras = [...document.querySelectorAll('.abstract')].flatMap(abstract => {
    const ps = [...abstract.querySelectorAll('p')].filter(p => p.textContent.trim());
    if (ps.length) return ps;
    bare++;
    return [abstract];
  });
  return { size: parseFloat(style.fontSize), bare, paras: paras.map(p => {
    const box = p.getBoundingClientRect(), own = getComputedStyle(p);
    return [p.textContent.trim().slice(0, 20), p.closest('.abstract').getBoundingClientRect().width,
      box.left + parseFloat(own.paddingLeft) - left, right - box.right + parseFloat(own.paddingRight)];
  }) };
})()`;
const abstractIndents = {
  // (3pc of 30pc, at 10pt and at 10.95pt)
  'test-abswidth-amsart': { count: 2, 1400: '3.6em', 390: 0.1, '740 print': 0.1 },
  'test-abswidth-amsart-11pt': { count: 1, 1400: '3.28767em', 390: 0.1, '740 print': 0.1 },
  // (25pt of 345pt, twice; 27.375pt of 360pt; 27.375pt of 418.256pt)
  'test-abswidth-article': { count: 3, 1400: '2.5em', 390: 0.072464, '740 print': 0.072464 },
  'test-abswidth-11pt': { count: 1, 1400: '2.5em', 390: 0.076042, '740 print': 0.076042 },
  'test-abswidth-koma': { count: 1, 1400: '2.5em', 390: 0.06545, '740 print': 0.06545 },
  // (none on the left and 40pt on the right of 345pt; 25pt of geometry's
  // 469.75pt)
  'test-abswidth-sides': { count: 1, 1400: ['0em', '4em'], 390: [0, 0.115942], '740 print': [0, 0.115942] },
  'test-abswidth-geometry': { count: 1, 1400: '2.5em', 390: 0.053220, '740 print': 0.053220 },
  'test-revhead': { count: 1, bare: 1, 1400: '1em', 390: '1em', '740 print': '1em' },
  // (a config's div.abstract margin of 1em on the left, and its abstract
  // margins: 2em on each side, and shares of 0 and 0.05 in a column
  // narrower than the text. At 1000px, in the narrow layout, and in print
  // at 740px, the column is as wide as the text)
  'test-abswidth-config': { count: 1, 1400: ['3em', '2em'], 1000: ['3em', '2em'], 390: ['1em', 0.05],
    '740 print': ['3em', '2em'] },
};
// subfig's subfloats, each found by its picture's alt text or by a word
// of its content, with its caption's text (null for none: then no text
// lies below its picture in its figure), where the caption is ('above'
// for subfig's position=top, 'either' where another cause decides the
// side), and its picture's width in the PDF, as a CSS length. Each
// caption is beside its content on that side, within the content's
// width, and centered on it while it fits on one line; a caption on more
// lines starts each at one left, as a paragraph. On a phone (a column
// narrower than the text), subfloats grow to fill their row, as
// minipages do: a caption then lies within the column, and the text of a
// subfloat is as wide as the column when alone on its row, and otherwise
// at least as wide as in the PDF. The subfloats are in rows, left to right,
// with each row below the one before it: subfloatRows has, at each width,
// how many subfloats each row holds. Each picture is as wide as in the
// PDF, or the column, and inside the column; so is the text of a
// subfloat given a width without a picture. Each reference in the
// paragraph that starts with "Refs:" lands at its subfloat (the
// subfloat's index in subfloatRefs): at or above its top, below the row
// above it or the text before its figure, and not on the figure itself.
// Two rows of one figure are at least subfig's farskip apart, 10pt, an
// em of the text, from the caption's box, as in TeX: at a small leading,
// the font's text boxes may reach past the caption's lines. Each pair [a, b] in subfloatLevels, on one row, has
// the middle of a's content, a table or a minipage, on b's math axis:
// on b's middle when b is not a picture, or else 0.25em above its
// bottom, within 0.15em. A pair [a, b, 'top'] or [a, b, 'bottom'] has
// the tops or the bottoms of their contents level, within 0.15em. A
// table's content is the box it scrolls in, and the page does not
// scroll sideways. firsts has, for the first row of each figure, its
// first subfloat, how many subfloats the row holds, and how far below
// the figure's top the row starts: a row that holds as many on a phone
// starts as far below it as on a wide screen, within 0.5px.
// Failures: [the subfloat, what is wrong]
const subfloatLayout = `((subfloats, counts, refs, levels) => {
  const norm = text => text.replace(/\\s+/g, ' ').trim();
  const figures = [...document.querySelectorAll('main figure')];
  const deepest = (text, within = figures) => {
    const all = within.flatMap(f => [...f.querySelectorAll('*')]).filter(el => norm(el.textContent) === text);
    return all.find(el => ![...el.children].some(child => norm(child.textContent) === text));
  };
  const rangeRects = el => { const range = document.createRange(); range.selectNodeContents(el); return [...range.getClientRects()].filter(r => r.width); };
  const union = rects => ({ left: Math.min(...rects.map(r => r.left)), right: Math.max(...rects.map(r => r.right)),
    top: Math.min(...rects.map(r => r.top)), bottom: Math.max(...rects.map(r => r.bottom)) });
  const style = getComputedStyle(document.body), body = document.body.getBoundingClientRect();
  const left = body.left + parseFloat(style.paddingLeft), right = body.right - parseFloat(style.paddingRight);
  const measure = length => {
    const probe = document.createElement('div');
    probe.style.width = length;
    document.querySelector('main').append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  };
  const phone = measure('var(--tex8web-textwidth)') > right - left + 0.5, em = measure('1em');
  const alone = counts.flatMap(n => Array(n).fill(n === 1));
  // (the line boxes of a text, each from its first rect's left)
  const lines = rects => {
    const all = [];
    for (const rect of [...rects].sort((a, b) => a.top - b.top)) {
      const mid = (rect.top + rect.bottom) / 2, line = all.find(l => mid > l.top && mid < l.bottom);
      if (line) line.left = Math.min(line.left, rect.left);
      else all.push({ top: rect.top, bottom: rect.bottom, left: rect.left });
    }
    return all;
  };
  const wrong = [], seen = [], figureOf = [], contentOf = [];
  for (const [n, [key, caption, side, length]] of subfloats.entries()) {
    const img = document.querySelector(\`main figure img[alt="\${key}"]\`);
    const found = img ?? deepest(key);
    figureOf.push(found?.closest('figure'));
    if (!found) { wrong.push([key, 'not found']); seen.push(null); continue; }
    const content = (img ?? found.closest('div.tabular') ?? found.closest('table') ?? found).getBoundingClientRect();
    contentOf[n] = content;
    if (img) {
      if (content.left < left - 0.5 || content.right > right + 0.5) wrong.push([key, \`at \${content.left.toFixed(1)} to \${content.right.toFixed(1)}px, outside the column at \${left.toFixed(1)} to \${right.toFixed(1)}px\`]);
      const want = Math.min(measure(length), right - left);
      if (Math.abs(content.width - want) > 1) wrong.push([key, \`\${content.width.toFixed(1)}px wide, not \${want.toFixed(1)}px\`]);
    } else if (length) {
      const want = phone && alone[n] ? right - left : measure(length);
      if (phone && !alone[n] ? content.width < want - 1 || content.width > right - left + 1 : Math.abs(content.width - want) > 1) wrong.push([key, \`its text \${content.width.toFixed(1)}px wide, not \${want.toFixed(1)}px\`]);
    }
    let box = content;
    if (caption) {
      const el = deepest(caption, [found.closest('figure')]);
      if (!el) { wrong.push([key, \`no caption "\${caption}"\`]); seen.push(content); continue; }
      const rects = rangeRects(el), text = union(rects), captionLines = lines(rects);
      if (side !== 'either' && (side === 'above' ? text.bottom > content.top + 0.5 : text.top < content.bottom - 0.5)) {
        wrong.push([key, \`its caption at \${text.top.toFixed(1)} to \${text.bottom.toFixed(1)}px, not \${side === 'above' ? 'above' : 'below'} its content at \${content.top.toFixed(1)} to \${content.bottom.toFixed(1)}px\`]);
      }
      const [from, to] = phone ? [left, right] : [content.left, content.right];
      if (text.left < from - 1 || text.right > to + 1) {
        wrong.push([key, \`its caption at \${text.left.toFixed(1)} to \${text.right.toFixed(1)}px, wider than \${from === left ? 'the column' : 'its content'} at \${from.toFixed(1)} to \${to.toFixed(1)}px\`]);
      }
      if (captionLines.length > 1) {
        const start = captionLines[0].left;
        if (captionLines.some(line => Math.abs(line.left - start) > 1)) {
          wrong.push([key, \`its caption's lines start at \${captionLines.map(line => line.left.toFixed(1)).join(', ')}px, not at one left\`]);
        }
        if (start > content.left + 1 || text.right > content.left + content.right - start + 1) {
          wrong.push([key, \`its caption at \${start.toFixed(1)} to \${text.right.toFixed(1)}px, not in a box centered on its content at \${content.left.toFixed(1)} to \${content.right.toFixed(1)}px\`]);
        }
      } else {
        const off = (text.left + text.right - content.left - content.right) / 2;
        if (Math.abs(off) > 1) wrong.push([key, \`its caption \${off.toFixed(1)}px from its content's center\`]);
      }
      const block = el.closest('.caption')?.getBoundingClientRect() ?? text;
      box = union([content, { ...text, top: Math.max(text.top, block.top), bottom: Math.min(text.bottom, block.bottom) }]);
    } else {
      const figure = found.closest('figure'), walker = document.createTreeWalker(figure, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        if (!node.textContent.trim() || node.parentElement.closest('figcaption')) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const below = [...range.getClientRects()].find(r => r.width && r.top >= content.bottom - 0.5
          && r.left < content.right && r.right > content.left);
        if (below) wrong.push([key, \`text "\${norm(node.textContent)}" below it\`]);
      }
    }
    seen.push(box);
  }
  let i = 0;
  const rows = counts.map(n => { const row = seen.slice(i, i + n).map((box, j) => [subfloats[i + j][0], box, figureOf[i + j]]); i += n; return row; });
  if (i !== subfloats.length) wrong.push(['', \`rows of \${i} subfloats, not \${subfloats.length}\`]);
  const rowOf = [];
  rows.forEach((row, r) => {
    row.forEach(([key, box], j) => {
      rowOf.push(r);
      const [before, at] = j ? row[j - 1] : [];
      if (!box || !at) return;
      if (!(box.top < at.bottom && at.top < box.bottom)) wrong.push([key, \`not on the line of \${before}\`]);
      else if (box.left < at.right - 0.5) wrong.push([key, \`at \${box.left.toFixed(1)}px, left of the end of \${before} at \${at.right.toFixed(1)}px\`]);
    });
    if (!r) return;
    const above = rows[r - 1].map(([, box]) => box).filter(Boolean), here = row.map(([, box]) => box).filter(Boolean);
    if (above.length && here.length && Math.min(...here.map(b => b.top)) < Math.max(...above.map(b => b.bottom)) - 0.5) {
      wrong.push([row[0][0], \`its row not below the row of \${rows[r - 1][0][0]}\`]);
    } else if (above.length && here.length && row[0][2] === rows[r - 1][0][2]) {
      const gap = Math.min(...here.map(b => b.top)) - Math.max(...above.map(b => b.bottom));
      if (gap < em - 0.5) wrong.push([row[0][0], \`its row \${gap.toFixed(1)}px below the row of \${rows[r - 1][0][0]}, not at least \${em.toFixed(1)}px\`]);
    }
  });
  for (const [a, b, edge] of levels) {
    const [at, by] = [contentOf[a], contentOf[b]];
    if (!at || !by || rowOf[a] !== rowOf[b]) continue;
    if (edge) {
      const off = at[edge] - by[edge];
      if (Math.abs(off) > 0.15 * em) wrong.push([subfloats[a][0], \`its \${edge} \${off.toFixed(1)}px from the \${edge} of \${subfloats[b][0]}\`]);
      continue;
    }
    const axis = document.querySelector(\`main figure img[alt="\${subfloats[b][0]}"]\`) ? by.bottom - 0.25 * em : (by.top + by.bottom) / 2;
    const off = (at.top + at.bottom) / 2 - axis;
    if (Math.abs(off) > 0.15 * em) wrong.push([subfloats[a][0], \`its middle \${off.toFixed(1)}px from the axis of \${subfloats[b][0]}\`]);
  }
  const para = [...document.querySelectorAll('main p')].find(p => p.textContent.trim().startsWith('Refs:'));
  const links = para ? [...para.querySelectorAll('a[href^="#"]')] : [];
  if (links.length !== refs.length) wrong.push(['', \`\${links.length} references, not \${refs.length}\`]);
  links.forEach((link, n) => {
    const target = document.getElementById(link.getAttribute('href').slice(1)), k = refs[n], box = seen[k];
    if (!target || !box) { wrong.push([subfloats[k][0], 'no target for its reference']); return; }
    const figure = figureOf[k];
    if (target.contains(figure)) { wrong.push([subfloats[k][0], 'its reference lands on its figure']); return; }
    const at = target.getBoundingClientRect().top, r = rowOf[k];
    const floor = r && rows[r - 1][0][2] === figure && rows[r - 1].some(([, b]) => b)
      ? Math.max(...rows[r - 1].map(([, b]) => b).filter(Boolean).map(b => b.bottom))
      : figure.previousElementSibling.getBoundingClientRect().bottom;
    if (at > box.top + 1 || at < floor - 1) wrong.push([subfloats[k][0], \`its reference lands at \${at.toFixed(1)}px, not between \${floor.toFixed(1)} and \${box.top.toFixed(1)}px\`]);
  });
  const page = document.documentElement;
  if (page.scrollWidth > page.clientWidth) wrong.push(['', \`the page \${page.scrollWidth}px wide, wider than the window's \${page.clientWidth}px\`]);
  const firsts = rows.filter((row, r) => row[0][2] && (!r || rows[r - 1][0][2] !== row[0][2]) && row.every(([, box]) => box))
    .map(row => [row[0][0], row.length, Math.min(...row.map(([, box]) => box.top)) - row[0][2].getBoundingClientRect().top]);
  return { checked: seen.filter(Boolean).length, wrong, firsts };
})`;
const tw = share => `calc(var(--tex8web-textwidth) * ${share})`;
const subfloatCases = {
  'test-subfig': [['narrow left', '(a) Narrow left', 'below', tw(0.3)], ['narrow right', '(b) Narrow right', 'below', tw(0.3)],
    ['wide left', '(a) Wide left, with a caption long enough to wrap onto a second line below its picture', 'below', tw(0.45)],
    ['wide right', '(b) Wide right', 'below', tw(0.45)],
    ['row one', '(a) Row one', 'below', tw(0.25)], ['row two', '(b) Row two', 'below', tw(0.25)], ['row three', '(c) Row three', 'below', tw(0.25)],
    ['Boxed', '(a) Boxed word', 'below'], ['Cell', '(b) Small table', 'below'],
    ['empty caption', '(a)', 'below', tw(0.25)], ['no caption', null, 'below', tw(0.25)],
    ['top left', '(a) Top left', 'above', tw(0.25)], ['top right', '(b) Top right', 'above', tw(0.25)],
    // (the PDF has these captions above: a table's \caption first sets
    // subfig's position, which tex4ht's \caption does not)
    ['Upper', '(a) Upper part', 'either'], ['Lower', '(b) Lower part', 'either'],
    ['Some words in a minipage.', '(a) Text in a minipage', 'below', tw(0.4)], ['beside minipage', '(b) Beside a minipage', 'below', tw(0.3)],
    ['pdf left', '(a) Plot', 'below', tw(0.3)], ['pdf right', '(b) Other plot', 'below', tw(0.3)],
    // (3 cm high at 4:3, and 4 cm, of the text's 345pt)
    ['by height', '(a) By height', 'below', tw(113.81 / 345)], ['by length', '(b) By length', 'below', tw(113.81 / 345)],
    ['caption label', '(a) Label left', 'below', tw(0.3)], ['short entry', '(b) A long caption for the subfloat', 'below', tw(0.3)],
    ['split one', '(a) Split one', 'below', tw(0.25)], ['split two', '(b) Split two', 'below', tw(0.25)],
    ['split three', '(c) Split three', 'below', tw(0.25)], ['split four', '(d) Split four', 'below', tw(0.25)],
    ['adjusted left', '(a) Adjusted top', 'above', tw(0.25)], ['adjusted right', '(b) Adjusted right', 'above', tw(0.25)],
    ['ragged left', '(a) A ragged caption that runs over several lines', 'below', tw(0.3)],
    ['ragged right', '(b) Another ragged caption, as long as the first', 'below', tw(0.3)],
    ['Tall one', '(a) Tall table', 'below'], ['Short', '(b) Short table', 'below'],
    // (a minipage's lines, split by \\, as one text)
    ['Upper wordsMiddle wordsLower words', '(a) Three lines', 'below', tw(0.3)],
    ['beside three lines', '(b) Beside three lines', 'below', tw(0.25)],
    ['stretch one', '(a) Stretch one', 'below', tw(0.25)], ['stretch two', '(b) Stretch two', 'below', tw(0.25)],
    // (3 cm and 1.5 cm high at 4:3, of the text's 345pt)
    ['tall bottom', '(a) Tall', 'below', tw(113.81 / 345)], ['short bottom', '(b) Low', 'below', tw(56.91 / 345)],
    ['First topSecond topThird top', '(a) Long top', 'below', tw(0.3)], ['Only top', '(b) Short top', 'below', tw(0.3)],
    ['long caption above', '(a) A caption above that takes two lines', 'above', tw(0.2)],
    ['short caption above', '(b) One line', 'above', tw(0.2)],
    ['after picture', '(a) After a picture', 'below', tw(0.25)],
    ['Speedup', '(a) Centered results', 'below'], ['below in center', '(b) Below in the center', 'below', tw(0.25)],
    ['Throughput', '(a) Results in a minipage', 'below'],
    ['after centered picture', '(a) After a centered picture', 'below', tw(0.25)],
    ['tied one', '(a) Tied one', 'below', tw(0.25)], ['tied two', '(b) Tied two', 'below', tw(0.25)],
    ['Accuracy', '(a) Results', 'below'], ['continued', '(b) Continued', 'below', tw(0.25)],
    // (a figure's \caption first sets subfig's position in the PDF, as
    // for the subtables above)
    ['linked left', '(a) See 1', 'either', tw(0.3)], ['linked right', '(b) Beside a link', 'either', tw(0.3)],
    ['below link', '(c) Below a link', 'either', tw(0.3)], ['below link too', '(d) Below a link too', 'either', tw(0.3)],
    ['ruled left', '(a) Ruled left', 'either', tw(0.3)], ['ruled right', '(b) Ruled right', 'either', tw(0.3)]],
  'test-subfig-plain': [['plain left', '(a) Plain left', 'below', tw(0.3)], ['plain right', '(b) Plain right', 'below', tw(0.3)],
    ['plain wide left', '(a) Plain wide left', 'below', tw(0.45)], ['plain wide right', '(b) Plain wide right', 'below', tw(0.45)],
    ['plain quad left', '(a) Plain quad left', 'below', tw(0.25)], ['plain quad right', '(b) Plain quad right', 'below', tw(0.25)],
    ['plain quad wide left', '(a) Plain quad wide left', 'below', tw(0.45)],
    ['plain quad wide right', '(b) Plain quad wide right', 'below', tw(0.45)],
    ['Method', '(a) Flush results', 'below']],
};
// (each at 1400px and 390px with JavaScript off and on, and in print at
// 740px with the rows of 1400px)
const subfloatRows = {
  'test-subfig': { 1400: [2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 2, 2, 2, 2, 2, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 2, 1, 1, 2, 2, 2],
    390: [2, 1, 1, 2, 1, 2, 2, 2, 2, 1, 1, 2, 1, 1, 2, 1, 1, 2, 2, 2, 2, 2, 1, 1, 1, 1, 2, 2, 1, 1, 1, 1, 1, 2, 1, 1, 2, 2, 2] },
  'test-subfig-plain': { 1400: [2, 2, 2, 2, 1], 390: [2, 1, 1, 2, 1, 1, 1] },
};
// Each link in a figure is what a tap finds at the middle of each of its
// lines and 1px above the line's bottom, or its block's bottom where the
// font's descent reaches past it: no subfloat's box lies over it.
// Failures: [the link's text, the element found there]
const subfloatTaps = `(() => {
  const wrong = [];
  for (const link of document.querySelectorAll('main figure a[href]')) {
    link.scrollIntoView({ block: 'center', behavior: 'instant' });
    for (const rect of link.getClientRects()) {
      if (!rect.width || !rect.height) continue;
      const bottom = Math.min(rect.bottom, link.parentElement.closest('p, li, dd, dt, td, th, .caption')?.getBoundingClientRect().bottom ?? Infinity);
      for (const y of [(rect.top + rect.bottom) / 2, bottom - 1]) {
        const hit = document.elementFromPoint((rect.left + rect.right) / 2, y);
        if (!link.contains(hit)) wrong.push([link.textContent.trim(), hit ? hit.tagName.toLowerCase() + (hit.className ? '.' + hit.className : '') : 'nothing']);
      }
    }
  }
  scrollTo(0, 0);
  return wrong;
})()`;
const subfloatRefs = { 'test-subfig': [0, 1, 2, 6, 7, 8, 13, 11, 21, 26], 'test-subfig-plain': [0, 1, 3] };
const subfloatLevels = { 'test-subfig': [[15, 16], [32, 31], [33, 34], [37, 38, 'bottom'], [39, 40, 'top'], [41, 42, 'top']] };
// mhchem's \ce in a line, which breaks as other inline math does: only
// after a + sign, an arrow, or a dot at the formula's top level, as the
// PDF breaks it after + signs and arrows. Nothing of a formula is shown
// past the column. A formula with no such place to break scrolls
// sideways within the column. A short formula sits on the text's
// baseline, as wide as its math.
// chemLines has, at each width, by the start of each formula's speech:
// - for a formula that must break, the least number of lines of each of
//   its instances shown, in the page's order;
// - for one that must scroll, its number of instances shown;
// - for a short one, that number with JavaScript on and off;
// - for other math, which breaks where MathJax breaks it and may scroll,
//   its number of instances shown;
// - for other math that fits its room, and so has no box that scrolls,
//   its number of instances shown.
// The longest start that a speech begins with applies. Failures: [the
// formula's speech, what is wrong]
const chemFormulas = ({ breaking = {}, scrolling = {}, short = {}, other = {}, fitting = {} }, javascript) => `(() => {
  const breaking = ${JSON.stringify(breaking)}, scrolling = ${JSON.stringify(scrolling)},
    other = { ...${JSON.stringify(other)}, ...${JSON.stringify(fitting)} }, fitting = ${JSON.stringify(fitting)},
    short = ${JSON.stringify(Object.fromEntries(Object.entries(short).map(([start, [on, off]]) => [start, javascript ? on : off])))};
  const starts = [...Object.keys(breaking), ...Object.keys(scrolling), ...Object.keys(short), ...Object.keys(other)];
  const seen = Object.fromEntries(starts.map(start => [start, 0]));
  const block = el => {
    let up = el.parentElement;
    while (getComputedStyle(up).display.startsWith('inline')) up = up.parentElement;
    return up;
  };
  const formulas = [...document.querySelectorAll('mjx-container:not([display])')]
    .filter(math => math.getClientRects().length);
  const wrong = formulas.flatMap(math => {
    const speech = math.getAttribute('aria-label'), problems = [];
    const lines = [...math.getClientRects()], box = block(math), style = getComputedStyle(box);
    const at = box.getBoundingClientRect();
    const left = at.left + parseFloat(style.paddingLeft), right = at.right - parseFloat(style.paddingRight);
    // with the text that text.no_break_spaces keeps on the formula's lines
    const shown = [...lines, ...math.closest('.tex8web-nowrap')?.getClientRects() ?? []];
    if (shown.some(line => line.left < left - 0.5 || line.right > right + 0.5)) {
      problems.push(\`shown at \${shown.map(line => line.left.toFixed(1) + ' to ' + line.right.toFixed(1)).join(', ')}px in a column at \${left.toFixed(1)} to \${right.toFixed(1)}px\`);
    }
    // each glyph on the line whose box is nearest to its middle
    const glyphs = [...math.querySelectorAll('mjx-c')].filter(c => !c.closest('mjx-mphantom') && c.getBoundingClientRect().width);
    const lineOf = c => {
      const r = c.getBoundingClientRect(), middle = (r.top + r.bottom) / 2;
      return lines.reduce((best, line, i) => Math.abs((line.top + line.bottom) / 2 - middle)
        < Math.abs((lines[best].top + lines[best].bottom) / 2 - middle) ? i : best, 0);
    };
    // an arrow's label above or below it ends the arrow too
    const label = c => c.closest('mjx-over, mjx-under')?.parentElement
      .closest('mjx-mover, mjx-munder, mjx-munderover').querySelector('mjx-stretchy-h');
    const allowed = c => !c.closest('mjx-script')
      && (/\\bmjx-c(?:2B|22C5|2192|21CC)\\b|\\bMHC-/.test(c.className) || c.closest('mjx-stretchy-h') || label(c)
        // or an = in the math's row, or in that of a \\displaystyle,
        // outside a \\ce, where TeX breaks too
        || /\\bmjx-c3D\\b/.test(c.className) && (c.closest('mjx-mo') ?? c).parentElement.matches('mjx-math, mjx-mstyle, mjx-wide-part'));
    const start = starts.filter(start => speech.startsWith(start)).sort((a, b) => b.length - a.length)[0];
    glyphs.forEach((c, i) => {
      if (i && !(start in other) && lineOf(c) > lineOf(glyphs[i - 1]) && !allowed(glyphs[i - 1])) {
        problems.push(\`a line break after "\${glyphs[i - 1].textContent}" (\${glyphs[i - 1].className})\`);
      }
    });
    if (start !== undefined) seen[start]++;
    if (start in fitting && math.matches('[tex8web-wide], :has(mjx-wide-part)')) {
      problems.push('in a box that scrolls, though it fits its room');
    }
    // a stop for the keyboard only where the arrow keys scroll a part
    const scrolled = [...math.querySelectorAll('mjx-wide-part')].some(part => part.scrollWidth > part.clientWidth);
    if (math.querySelector('mjx-wide-part') && math.hasAttribute('tabindex') && !(${javascript} && scrolled)) {
      problems.push('a stop for the keyboard with no part that the arrow keys scroll');
    }
    if (start in breaking) {
      const least = breaking[start][seen[start] - 1] ?? 1;
      if (lines.length < least) problems.push(\`on \${lines.length} lines, not at least \${least}\`);
    }
    if (start in scrolling) {
      const boxes = [math, ...math.querySelectorAll('mjx-math, mjx-wide-part')];
      for (let up = math.parentElement; up !== box; up = up.parentElement) boxes.push(up);
      if (!boxes.some(el => getComputedStyle(el).overflowX !== 'visible' && el.scrollWidth > el.clientWidth)) {
        problems.push('wider than its box, which does not scroll');
      }
      // and, with JavaScript, fades out at the edge where it is cut
      if (${javascript} && !boxes.some(el => el.classList.contains('tex8web-scrolls'))) problems.push('no fade at its hidden edge');
      // and each part that scrolls keeps at least 40% of its block, also
      // beside a long word kept on its line
      for (const part of math.querySelectorAll('mjx-wide-part')) {
        if (part.scrollWidth > part.clientWidth && part.clientWidth < 0.4 * (right - left)) {
          problems.push(\`a part that scrolls \${part.clientWidth}px wide, in a column \${(right - left).toFixed(1)}px wide\`);
        }
      }
      // and parts of it that scroll, in its hidden output, scroll with the
      // arrow keys on the formula
      const parts = [...math.querySelectorAll('mjx-wide-part')].filter(part => part.scrollWidth > part.clientWidth);
      if (${javascript} && parts.length) {
        if (math.tabIndex !== 0) problems.push('parts that scroll, in a formula that is not a stop for the keyboard');
        math.focus();
        math.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        if (!parts.some(part => part.scrollLeft > 0)) problems.push('parts not scrolled by the arrow keys');
        for (const part of parts) part.scrollLeft = 0;
      }
    } else if (!(start in breaking) && !(start in other) && lines.length === 1) {
      // a short formula: on the text's baseline, as found by a box of no
      // height after it and one at the start of its math
      const probe = () => Object.assign(document.createElement('span'),
        { style: 'display: inline-block; width: 0; height: 0; margin: 0; padding: 0; border: 0' });
      const outside = probe(), inside = probe(), core = math.querySelector('mjx-math');
      math.after(outside);
      core.prepend(inside);
      const off = inside.getBoundingClientRect().bottom - outside.getBoundingClientRect().bottom;
      outside.remove();
      inside.remove();
      if (Math.abs(off) > 0.5) problems.push(\`\${off.toFixed(2)}px below the text's baseline\`);
      // and not in a box that scrolls, which would clip what it draws past
      // its box, as \\smash and \\mathrlap do
      if (getComputedStyle(math).overflowX !== 'visible') problems.push('a short formula in a box that scrolls');
      const shown = math.getBoundingClientRect(), drawn = core.getBoundingClientRect();
      if (Math.abs(shown.width - drawn.width) > 0.5) {
        problems.push(\`\${shown.width.toFixed(2)}px wide, with math \${drawn.width.toFixed(2)}px wide\`);
      }
    }
    // text kept on the line of math that does not scroll, as the th of
    // $n$\\textsuperscript{th}, stays in a line box, where its raise holds
    const nowrap = math.closest('.tex8web-nowrap');
    if (nowrap && !(start in scrolling) && !(start in other) && getComputedStyle(nowrap).display !== 'inline') {
      problems.push(\`in a nowrap span shown as \${getComputedStyle(nowrap).display}\`);
    }
    return problems.map(what => [\`\${speech.slice(0, 60)}\${start in seen ? ' (' + seen[start] + ')' : ''}\`, what]);
  });
  // a superscript kept on a formula's line, as in $n$\\textsuperscript{th},
  // raised above the text's baseline, also beside math that scrolls
  for (const sup of document.querySelectorAll('.tex8web-nowrap sup')) {
    if (!sup.getClientRects().length) continue;
    const probe = () => Object.assign(document.createElement('span'),
      { style: 'display: inline-block; width: 0; height: 0; margin: 0; padding: 0; border: 0' });
    const inside = probe(), outside = probe();
    sup.append(inside);
    sup.closest('.tex8web-nowrap').after(outside);
    const raise = outside.getBoundingClientRect().bottom - inside.getBoundingClientRect().bottom;
    inside.remove();
    outside.remove();
    if (raise < 1) wrong.push([\`superscript "\${sup.textContent}"\`, \`raised \${raise.toFixed(2)}px\`]);
  }
  for (const start of starts) {
    const count = breaking[start]?.length ?? scrolling[start] ?? short[start] ?? other[start];
    if (seen[start] !== count) wrong.push([start, \`\${seen[start]} such formulas shown, not \${count}\`]);
  }
  const page = document.documentElement;
  if (page.scrollWidth > page.clientWidth) wrong.push(['the page', \`\${page.scrollWidth - page.clientWidth}px wider than the screen\`]);
  return { checked: formulas.length, wrong };
})()`;
const reaction = '2 times C sub 8', styled = '2 C sub 8 H of sub 18', control = '2 C sub 8 H sub 18', equilibrium = 'Fe of super 3',
  oxidized = `CH sub 3 ${'CH sub 2 '.repeat(6)}OH \uE429 sign with heat`, dehydrated = `CH sub 3 ${'CH sub 2 '.repeat(6)}OH \uE429 with heat below`,
  salt = 'open bracket Co', molecule = `CH sub 3 ${'CH sub 2 '.repeat(8)}`, water = 'H of sub 2 O', after = 'K equals CH',
  soap = 'NaOH plus', glued = 'KOH plus', scripted = 'M plus N equals CH', hexanol = `CH sub 3 ${'CH sub 2 '.repeat(5)}OH`, ester = 'CH sub 3 CH sub 2 CH sub 2 COOCH', inOther = 'Delta H of open paren 2 times', alcohol = `CH sub 3 ${'CH sub 2 '.repeat(6)}OH`, integral = 'the integral from', colored = 'x equals', burning = 'C sub 8 H of sub 18 plus';
// The fixture holds:
// - the reaction in a line, in parentheses, in math mode, in a table
//   cell, and in display style, where it is spoken without "times";
// - the molecule in a line, in parentheses, in math mode, in a heading,
//   and in the table of contents, which a phone hides;
// - the salt in a footnote and in a line;
// - water in a heading, the table of contents, a line, and a \nameref,
//   and on a phone with JavaScript also in the controls, which name the
//   section in view;
// - the molecule after other math, then with a period kept on its line,
//   and then in display style; and the molecule before a raised note;
// - the soap's reaction in parentheses, and with a long word kept on
//   its line;
// - the alcohol in a nested list, a quote in a list, and a footnote,
//   beside the text on a wide screen, and a shorter one in a list in a
//   footnote;
// - the acid in \scriptstyle, which fits the column;
// - the ester in the title, which scrolls at the title's size on a phone;
// - the reaction in other math;
// - other math that MathJax breaks inside \displaystyle and \color, which
//   no part of scrolls.
const chemLines = { 'test-mhchem-wide': {
  1400: { breaking: { [reaction]: [2, 1, 1, 1], [styled]: [1], [control]: [2], [equilibrium]: [1], [oxidized]: [1], [dehydrated]: [1], [inOther]: [1], [salt]: [1, 1], [burning]: [1, 1] },
    scrolling: { [molecule]: 6, [after]: 3, [soap]: 1, [glued]: 1 }, short: { [water]: [4, 4] }, fitting: { [scripted]: 1 }, other: { [hexanol]: 1, [alcohol]: 3, [integral]: 1, [colored]: 1, [ester]: 1 } },
  390: { breaking: { [reaction]: [1, 1, 1, 1], [styled]: [1], [control]: [1], [equilibrium]: [2], [oxidized]: [2], [dehydrated]: [2], [inOther]: [2], [salt]: [2, 2] },
    scrolling: { [molecule]: 5, [after]: 3, [soap]: 1, [glued]: 1, [ester]: 1, [burning]: 1 }, short: { [water]: [4, 3] }, fitting: { [scripted]: 1 }, other: { [hexanol]: 1, [alcohol]: 3, [integral]: 1, [colored]: 1 } },
  320: { breaking: { [reaction]: [2, 2, 2, 2], [styled]: [2], [control]: [2], [equilibrium]: [2], [oxidized]: [2], [dehydrated]: [2], [inOther]: [2], [salt]: [2, 2] },
    scrolling: { [molecule]: 5, [after]: 3, [soap]: 1, [glued]: 1, [ester]: 1, [burning]: 1 }, short: { [water]: [4, 3] }, fitting: { [scripted]: 1 }, other: { [hexanol]: 1, [alcohol]: 3, [integral]: 1, [colored]: 1 } },
} };
// The table of contents opened as a drawer on a phone: each formula of
// its entries that is cut at the drawer's edge fades out there. The
// entry's link is its one stop for the keyboard: nothing in it is a stop,
// and a formula in it that scrolls whole is marked as none, which Chrome
// would make a stop. The arrow keys on the focused link scroll what is
// cut. { cut: the number of such formulas, wrong: failures }
const drawerFormulas = `(async () => {
  const toc = document.getElementById('tex8web-toc');
  toc.showPopover();
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const wrong = [];
  let cut = 0;
  for (const math of toc.querySelectorAll('mjx-container')) {
    if (!math.getClientRects().length) continue;
    const boxes = [math, ...math.querySelectorAll('mjx-wide-part')]
      .filter(el => getComputedStyle(el).overflowX !== 'visible' && el.scrollWidth > el.clientWidth);
    if (!boxes.length) continue;
    cut++;
    const speech = math.getAttribute('aria-label').slice(0, 60);
    if (!boxes.every(el => el.classList.contains('tex8web-scrolls'))) wrong.push(speech + ': no fade at its hidden edge');
    const link = math.closest('a[href]');
    if (!link) {
      wrong.push(speech + ': not in a link');
      continue;
    }
    const inner = [...link.querySelectorAll('[tabindex]')].filter(el => el.tabIndex >= 0).length;
    if (inner) wrong.push(speech + ': ' + inner + ' stops for the keyboard in its link');
    if (math.matches('[tex8web-wide]') && math.getAttribute('tabindex') !== '-1') wrong.push(speech + ': scrolls whole, not marked as no stop');
    link.focus();
    link.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    if (!boxes.some(el => el.scrollLeft > 0)) wrong.push(speech + ': not scrolled by the arrow keys on its link');
    for (const el of boxes) el.scrollLeft = 0;
  }
  return { cut, wrong };
})()`;
const drawerCut = { 'test-mhchem-wide': 2 };

// how each element a selector finds is displayed
const displays = selector => `[...document.querySelectorAll(${JSON.stringify(selector)})]
  .map(el => getComputedStyle(el).display).join()`;
// a click at the middle of the first element a selector finds; false when
// the element is not displayed
async function clickOn(page, selector) {
  const at = await page.evaluate(`(() => {
    const box = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
    return box?.width ? [box.left + box.width / 2, box.top + box.height / 2] : null;
  })()`);
  if (!at) return false;
  await page.mouse('pressed', ...at);
  await page.mouse('released', ...at);
  return true;
}
// The controls without JavaScript. At 1400px, the contents button is
// hidden, and a click on the column's switch hides the table of contents,
// and a second click shows it. At 390px, the switch is hidden, the button
// opens the drawer, and the bar has no transition, as it never moves. With
// JavaScript, the two switches are hidden, and at 390px tex8web-page.js
// keeps a closing drawer drawn until it has slid out, unless the reader
// prefers reduced motion. With or without JavaScript, the column is not
// drawn as a drawer as the window narrows to 390px.
const scriptless = new Set(['test-tocsub']);
async function controlsWithout(chrome, url) {
  const problems = [];
  await chrome.withPage(url, { javascript: false, width: 1400 }, async page => {
    const seen = await page.evaluate(displays('.tex8web-contents, .tex8web-toc-switch, #tex8web-toc'));
    if (seen !== 'none,flex,block') {
      problems.push(`at 1400px, the contents button, the column's switch, and the column displayed as ${seen}`);
      return;
    }
    for (const want of ['none', 'block']) {
      await clickOn(page, '.tex8web-toc-switch');
      const got = await page.evaluate(displays('#tex8web-toc'));
      if (got !== want) problems.push(`at 1400px, the column displayed as ${got} after a click on its switch, not ${want}`);
    }
  });
  await chrome.withPage(url, { javascript: false, width: 390 }, async page => {
    const seen = await page.evaluate(displays('.tex8web-contents, .tex8web-toc-switch'));
    if (seen !== 'flex,none') problems.push(`at 390px, the contents button and the column's switch displayed as ${seen}`);
    const fade = await page.evaluate(`getComputedStyle(document.querySelector('.tex8web-controls')).transitionDuration`);
    if (fade !== '0s') problems.push(`at 390px, the bar has a transition of ${fade}`);
    if (!await clickOn(page, '.tex8web-contents')
        || !await page.evaluate(`document.getElementById('tex8web-toc').matches(':popover-open')`)) {
      problems.push('at 390px, the drawer not opened by the contents button');
    }
  });
  for (const width of [1400, 390]) {
    const seen = await chrome.withPage(url, { width }, page => page.evaluate(displays('.tex8web-toc-switch, .tex8web-theme-switch')));
    if (seen !== 'none,none') problems.push(`at ${width}px with JavaScript, the switches displayed as ${seen}`);
  }
  for (const reducedMotion of [false, true]) {
    const where = `at 390px with JavaScript${reducedMotion ? ' and reduced motion' : ''}`;
    await chrome.withPage(url, { width: 390, reducedMotion }, async page => {
      if (!await clickOn(page, '.tex8web-contents')
          || !await page.evaluate(`document.getElementById('tex8web-toc').matches(':popover-open')`)) {
        problems.push(`${where}, the drawer not opened by the contents button`);
        return;
      }
      // (once the drawer has slid in, so that the close does not cancel it)
      const closing = await page.evaluate(`(async () => {
        const toc = document.getElementById('tex8web-toc');
        await Promise.all(toc.getAnimations().map(a => a.finished.catch(() => {})));
        toc.hidePopover();
        return getComputedStyle(toc).display;
      })()`);
      const want = reducedMotion ? 'none' : 'block';
      if (closing !== want) problems.push(`${where}, the drawer displayed as ${closing} as it starts to close, not ${want}`);
      if (!await until(() => page.evaluate(displays('#tex8web-toc')), d => d === 'none')) {
        problems.push(`${where}, the closed drawer still displayed`);
      }
    });
  }
  for (const javascript of [false, true]) {
    const seen = await chrome.withPage(url, { javascript, width: 1400 }, async page => {
      const before = await page.evaluate(displays('#tex8web-toc'));
      await page.resize(390, 900);
      return `${before} ${await page.evaluate(`(() => {
        const toc = document.getElementById('tex8web-toc');
        return getComputedStyle(toc).display + ',' + toc.getAnimations().length;
      })()`)}`;
    });
    if (seen !== 'block none,0') problems.push(`from 1400px to 390px${javascript ? '' : ' without JavaScript'}, the table of contents displayed, with its animations, as ${seen}`);
  }
  return problems;
}
// On a phone, the copies of an entry with a formula too wide for the
// column: in the bar, for each heading with such a formula, followed to
// by its link in the opened drawer, and in the search results for the
// word given. No copy is a stop for the
// keyboard, and no math scrolls or fades in the bar, so that a line too
// long for the bar ends in an ellipsis. { headings: the number of such headings, results: the
// number of formulas in the results, wrong: failures }
const copiedFormulas = word => `(async () => {
  const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const toc = document.getElementById('tex8web-toc'), where = document.querySelector('.tex8web-where');
  const wrong = [];
  const stops = box => [...box.querySelectorAll('[tabindex]')].filter(el => el.tabIndex >= 0).length;
  const heading = a => document.getElementById(decodeURIComponent(a.hash.slice(1)))?.closest('h2, h3, h4');
  const links = [...toc.querySelectorAll('.tableofcontents a[href^="#"]')]
    .filter(a => heading(a)?.querySelector('mjx-container[tex8web-wide], mjx-wide-part'));
  const headings = links.map(heading);
  // (by its link: the last headings are on the page's last screen)
  for (const [i, a] of links.entries()) {
    toc.showPopover();
    await frames();
    a.click();
    await pause(400);
    await frames();
    const name = 'the bar at "' + headings[i].textContent.trim().slice(0, 30) + '"';
    if (where.hidden || !where.querySelector('mjx-container')) {
      wrong.push(name + ': no formula shown');
      continue;
    }
    if (stops(where)) wrong.push(name + ': ' + stops(where) + ' stops for the keyboard');
    if (where.querySelector('.tex8web-scrolls')) wrong.push(name + ': a fade');
    const scrolls = [...where.querySelectorAll('*')].filter(el => getComputedStyle(el).overflowX !== 'visible');
    if (scrolls.length) wrong.push(name + ': ' + scrolls.length + ' boxes that scroll');
  }
  document.getElementById('tex8web-search').showPopover();
  await frames();
  const input = document.querySelector('.tex8web-search-field');
  input.value = ${JSON.stringify(word)};
  input.dispatchEvent(new Event('input'));
  await frames();
  await pause(100);
  const results = document.querySelector('.tex8web-search-results');
  if (stops(results)) wrong.push('the search results: ' + stops(results) + ' stops for the keyboard');
  return { headings: headings.length, results: results.querySelectorAll('mjx-container').length, wrong };
})()`;
const copies = { 'test-mhchem-wide': { word: 'burning', headings: 2, results: 2 } };
// a reader's choice of speech in MathJax's menu, which turns on its
// explorer: the arrow keys on a formula select its pieces in turn
const speechChosen = `{
  const get = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key) {
    return key === 'MathJax-Menu-Settings' ? '{"enrich":true,"speech":true,"assistiveMml":false}' : get.call(this, key);
  };
}`;
// The formula of the page typeset in the browser whose part scrolls
// farthest, focused, with MathJax's explorer on: the arrow keys select its
// pieces. Down enters the selection, and Right moves to the next piece,
// until a piece narrower than the part is selected in it. Each step's
// state: { part: the part's scrollLeft, inside: whether the selected
// piece in the part is within the part's box, or null with none, wide:
// whether that piece is wider than the part }
const explorerState = `(() => {
  const math = window.tex8webExplored;
  const part = math && [...math.querySelectorAll('mjx-wide-part')].find(p => p.querySelector('.mjx-selected, [data-sre-enclosed]'));
  if (!part) return { part: null, inside: null, wide: false };
  const chosen = [...part.querySelectorAll('.mjx-selected, [data-sre-enclosed]')].map(el => el.getBoundingClientRect());
  const box = part.getBoundingClientRect();
  const left = Math.min(...chosen.map(r => r.left)), right = Math.max(...chosen.map(r => r.right));
  return { part: part.scrollLeft, inside: left >= box.left - 1 && right <= box.right + 1, wide: right - left > box.width };
})()`;
const explorerStart = `(async () => {
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const gap = math => Math.max(0, ...[...math.querySelectorAll('mjx-wide-part')].map(p => p.scrollWidth - p.clientWidth));
  const math = [...document.querySelectorAll('mjx-container')].filter(m => !m.closest('#tex8web-toc') && m.getClientRects().length)
    .sort((a, b) => gap(b) - gap(a))[0];
  if (!math || !gap(math)) return 'no formula with a part that scrolls, explored';
  window.tex8webExplored = math;
  math.scrollIntoView({ block: 'center' });
  // (focused before MathJax 4.1.3 attaches its speech, the formula keeps
  // the explorer's class while the explorer ignores the arrow keys, even
  // after the speech is attached, until the formula is focused again:
  // a11y/explorer.js, Start)
  for (let t = 0; !math.hasAttribute('data-speech-attached'); t += 100) {
    if (t > 10000) return 'no speech attached to the explored formula in 10s';
    await pause(100);
  }
  math.focus();
  for (let t = 0; !math.classList.contains('mjx-explorer-active'); t += 100) {
    if (t > 10000) return 'no explorer on the focused formula in 10s';
    await pause(100);
  }
  return null;
})()`;
// a reader's choice of SVG in MathJax's menu, which the menu keeps in
// localStorage, as read by the page
const svgChosen = `{
  const get = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key) {
    return key === 'MathJax-Menu-Settings' ? '{"renderer":"SVG"}' : get.call(this, key);
  };
}`;
// The page typeset in the browser, scrolled to its end a half screen at a
// time, each step after ui/lazy has typeset the math in view: the number
// of formulas still a lazy marker, and of all formulas.
const lazyScrolled = `(async () => {
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let t = 0; !window.MathJax?.startup?.promise; t += 100) {
    if (t > 30000) throw new Error("MathJax didn't load in 30s (offline?)");
    await pause(100);
  }
  await MathJax.startup.promise;
  const doc = MathJax.startup.document;
  for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight / 2) {
    scrollTo(0, y);
    await pause(200);
    await doc.lazyPromise;
  }
  await pause(200);
  await doc.lazyPromise;
  const all = document.querySelectorAll('mjx-container').length;
  return { left: document.querySelectorAll('mjx-container mjx-lazy').length, all };
})()`;
// Each multicols block: the number of columns it sets, from the left edges
// of its children's fragments, and nothing in it past the right edge of
// its column, as a heading or a formula wider than a narrow column is,
// and nothing in it that scrolls sideways. Checked with JavaScript off.
// multicolColumns has, at each width, each block's number of columns: the
// PDF's while the column is as wide as the PDF's text and in print, and
// one on a phone. A width with " print" after it is checked in print. A
// paragraph is as wide as a column of that count, so a column left blank
// still counts, and a picture is as wide as it is or as such a column.
// Failures: [the block's number, its text, what is wrong]
const multicolSet = want => `(() => {
  const want = ${JSON.stringify(want)};
  const blocks = [...document.querySelectorAll('main div[class^="columns-"]')];
  const counts = [], wrong = [];
  blocks.forEach((block, i) => {
    const name = block.textContent.trim().replace(/\\s+/g, ' ').slice(0, 20);
    const style = getComputedStyle(block), box = block.getBoundingClientRect();
    const gap = parseFloat(style.columnGap) || 0;
    const lefts = [];
    for (const child of block.children) {
      const margin = parseFloat(getComputedStyle(child).marginLeft) || 0;
      for (const r of child.getClientRects()) {
        if (r.width && !lefts.some(left => Math.abs(left - (r.left - margin)) < 2)) lefts.push(r.left - margin);
      }
    }
    lefts.sort((a, b) => a - b);
    counts.push(lefts.length);
    const content = block.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const column = (content - (want[i] - 1) * gap) / want[i];
    for (const child of block.children) {
      if (child.localName !== 'p') continue;
      const cs = getComputedStyle(child), r = child.getClientRects()[0];
      const across = r.width + parseFloat(cs.marginLeft) + parseFloat(cs.marginRight);
      if (Math.abs(across - column) > 1) wrong.push([i + 1, name, \`a paragraph \${across.toFixed(1)}px wide, not \${column.toFixed(1)}px\`]);
    }
    const end = box.right - parseFloat(style.paddingRight);
    if (lefts.some(left => left > end)) wrong.push([i + 1, name, 'a column past the right edge of the block']);
    const right = x => {
      const k = lefts.findLastIndex(left => left <= x + 1);
      return k < lefts.length - 1 ? lefts[k + 1] - gap : end;
    };
    const past = new Map();
    const note = (what, r) => {
      const over = r.right - right(r.left);
      if (over > 0.5) past.set(what, Math.max(past.get(what) ?? 0, over));
    };
    const inside = el => {
      if (el.matches('.tex8web-permalink, mjx-assistive-mml')) return;
      if (el !== block) for (const r of el.getClientRects()) if (r.width && r.height) note(el.localName, r);
      if (el.localName === 'img') {
        const shown = el.getBoundingClientRect();
        el.style.maxWidth = 'none';
        const full = el.getBoundingClientRect().width;
        el.style.maxWidth = '';
        if (shown.width < Math.min(full, column) - 0.5) {
          wrong.push([i + 1, name, \`a picture \${shown.width.toFixed(1)}px wide, not \${Math.min(full, column).toFixed(1)}px\`]);
        }
      }
      if (el !== block && getComputedStyle(el).overflowX !== 'visible') {
        if (el.scrollWidth > el.clientWidth + 1) wrong.push([i + 1, name, \`a \${el.localName} scrolls sideways\`]);
        return;
      }
      for (const child of el.childNodes) {
        if (child.nodeType === Node.ELEMENT_NODE) inside(child);
        else if (child.nodeType === Node.TEXT_NODE && child.textContent.trim()) {
          const range = document.createRange();
          range.selectNodeContents(child);
          for (const r of range.getClientRects()) if (r.width) note('text', r);
        }
      }
    };
    inside(block);
    for (const [what, over] of past) wrong.push([i + 1, name, \`a \${what} \${over.toFixed(1)}px past the right edge of its column\`]);
  });
  return { counts, wrong };
})()`;
const multicolColumns = {
  'test-multicols': { 1400: [3, 2, 2, 2, 2, 2, 4, 2, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2],
    700: [3, 2, 2, 2, 2, 2, 4, 2, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2],
    390: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
  'test-multicols-columnsep': { 1400: [3, 2, 3], 700: [3, 2, 3], 390: [1, 1, 1] },
  'test-multicols-print': { '740 print': [3] },
  'test-multicols-geometry': { 1400: [3, 3, 2, 3, 2], 1000: [3, 3, 2, 3, 2], 390: [1, 1, 1, 1, 1] },
  'test-multicols-likepdf': { 1400: [2, 2, 2], 700: [2, 2, 2], 390: [1, 1, 1] },
  'test-multicols-textwidth': { 1400: [3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
    700: [3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2], 390: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
};
// The narrowest screen on which multicols blocks are not one column (the
// rule for a phone, assets.lua), in ems, read from the page's stylesheet,
// which a file:// page cannot read itself. On it, a classic scrollbar
// (17px, as on Windows) takes width from the text, which
// multicolScrollbar adds as the root's padding: headless Chrome hides its
// scrollbars. The blocks keep the PDF's columns there (multicolColumns at
// 1400) with nothing past the edge.
const multicolPhone = hrefs => {
  for (const href of hrefs) {
    const css = readFileSync(fileURLToPath(href), 'utf8');
    const em = css.match(/@media screen and \(width < ([\d.]+)em\)\s*\{\s*div\.tex8web-multicols/);
    if (em) return Number(em[1]);
  }
  return null;
};
const multicolEm = `(() => {
  const probe = document.createElement('div');
  probe.style.cssText = 'font-size: medium; width: 1em';
  document.body.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return { em: width, hrefs: [...document.styleSheets].map(s => s.href).filter(h => h?.startsWith('file:')) };
})()`;
const multicolScrollbar = "document.documentElement.style.paddingInlineEnd = '17px'";
// Table cells as in the PDF, with JavaScript off, on a wide screen, on a
// phone, and in print. The text of each cell is on one line, so that a
// table wider than the column scrolls, except in the cells that cellWraps
// names by their first words. The text of a nested table is that table's
// cells', and a formula's lines are its boxes. Each spec may give:
// - lines: the least and most lines of the text
// - narrowLines: the least and most lines of the text where the column is
//   narrower than the PDF's text width, as on a phone; lines elsewhere
// - width: the share of the text width that a p, m, or b column, or a
//   minipage, has in the PDF. That share of the column holds the text, or
//   the column does for a box in a column narrower than the text, where a
//   minipage grows to the column's width.
// - cell: the cell is that wide itself, as a p, m, or b cell is
// - align: where the cell's contents sit in a cell taller than them
// - fits: the least screen width at which the table is no wider than the
//   column
// - fills: the least screen width at which the table is at least 0.97 of
//   the column, as a table scaled to the text width is
// - least: the least share of the column that the cell is wide inside, at
//   every width
// - short: the least screen width at which the table is at most half the
//   column
// - picture: the share of the text width that the cell's picture has
// - inside: on a phone, each line of the text lies inside the minipage,
//   parbox, or varwidth box that holds it. On a wide screen a long \verb
//   sticks out of it, as in the PDF.
// - centered: the cell's \parbox has its middle within 0.3em of the
//   middle of the cell's text outside it, as [c] centers it on the line
// cellWraps[document].cells is the number of cells with text.
// Failures: [the cell's first words, what is wrong]
const cellLines = `(specs => {
  const probe = document.createElement('div');
  probe.style.width = 'var(--tex8web-column)';
  document.body.append(probe);
  const column = probe.getBoundingClientRect().width;
  probe.style.width = 'var(--tex8web-textwidth)';
  const textwidth = probe.getBoundingClientRect().width;
  const narrow = column < textwidth - 0.5;
  probe.remove();
  const used = new Set();
  const cells = [...document.querySelectorAll('td')].flatMap(td => {
    const rects = [], texts = [];
    const walk = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const node = walk.currentNode;
      if (!node.data.trim() || node.parentElement.closest('td') !== td) continue;
      texts.push(node.data);
      if (node.parentElement.closest('mjx-container')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      rects.push(...[...range.getClientRects()].filter(r => r.width));
    }
    // (a formula's lines are its container's boxes, as MathJax draws its
    // characters from CSS)
    for (const math of td.querySelectorAll('mjx-container')) {
      if (math.parentElement.closest('td') === td) rects.push(...[...math.getClientRects()].filter(r => r.width));
    }
    return rects.length ? [[td, texts.join(' ').trim().replace(/\\s+/g, ' '), rects]] : [];
  });
  const wrong = cells.flatMap(([td, text, rects]) => {
    const key = Object.keys(specs).filter(k => text.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    const spec = specs[key] ?? {};
    if (key) used.add(key);
    const name = text.slice(0, 40), problems = [];
    let lines = 0, bottom = -Infinity;
    for (const r of rects.sort((a, b) => a.top - b.top)) {
      if (r.top >= bottom - 1) lines++;
      bottom = r.top >= bottom - 1 ? r.bottom : Math.max(bottom, r.bottom);
    }
    const [least, most] = (narrow && spec.narrowLines) || (spec.lines ?? [1, 1]);
    if (lines < least || lines > most) problems.push(\`on \${lines} lines, not \${least === most ? least : least + ' to ' + most}\`);
    const style = getComputedStyle(td), box = td.getBoundingClientRect();
    const inner = {
      left: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
      right: box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight),
      top: box.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop),
      bottom: box.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom),
    };
    if (spec.width) {
      const share = spec.width * column, limit = spec.cell || !narrow ? share : column;
      const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right));
      if (right - left > limit + 0.5) problems.push(\`its text \${(right - left).toFixed(1)}px wide, wider than its \${limit.toFixed(1)}px\`);
      if (spec.cell && Math.abs(inner.right - inner.left - share) > 1) {
        problems.push(\`\${(inner.right - inner.left).toFixed(1)}px wide inside, not \${share.toFixed(1)}px\`);
      }
    }
    if (spec.align) {
      const range = document.createRange();
      range.selectNodeContents(td);
      const at = range.getBoundingClientRect();
      const off = spec.align === 'middle' ? (at.top + at.bottom - inner.top - inner.bottom) / 2 : at.bottom - inner.bottom;
      if (Math.abs(off) > 1) problems.push(\`its contents \${off.toFixed(1)}px from the \${spec.align} of the cell\`);
    }
    const table = td.closest('table').getBoundingClientRect().width;
    if (spec.fits && innerWidth >= spec.fits && table > column + 0.5) {
      problems.push(\`its table \${(table - column).toFixed(1)}px wider than the column\`);
    }
    if (spec.fills && innerWidth >= spec.fills && table < 0.97 * column) {
      problems.push(\`its table \${table.toFixed(1)}px wide, less than 0.97 of the \${column.toFixed(1)}px column\`);
    }
    if (spec.least && inner.right - inner.left < spec.least * column - 1) {
      problems.push(\`\${(inner.right - inner.left).toFixed(1)}px wide inside, less than \${(spec.least * column).toFixed(1)}px\`);
    }
    const img = [...td.querySelectorAll('img')].find(i => i.closest('td') === td);
    if (spec.picture && Math.abs(img.getBoundingClientRect().width - spec.picture * textwidth) > 1) {
      problems.push(\`its picture \${img.getBoundingClientRect().width.toFixed(1)}px wide, not \${(spec.picture * textwidth).toFixed(1)}px\`);
    }
    if (spec.inside && narrow) {
      const boxes = '.tex8web-parbox, .tex8web-varwidth, div.minipage, div.tex8web-minipages';
      for (const el of td.querySelectorAll('code, span')) {
        const box = el.closest(boxes);
        if (!box || box.closest('td') !== td) continue;
        const outer = box.getBoundingClientRect(), r = el.getBoundingClientRect();
        if (r.right > outer.right + 0.5) problems.push(\`its \${el.textContent.slice(0, 20)} \${(r.right - outer.right).toFixed(1)}px past its box\`);
      }
    }
    if (spec.centered) {
      const box = td.querySelector('.tex8web-parbox');
      const range = document.createRange();
      range.setStartBefore(td.firstChild);
      range.setEndBefore(box);
      const line = [...range.getClientRects()].filter(r => r.width).at(-1);
      const em = parseFloat(getComputedStyle(td).fontSize), b = box.getBoundingClientRect();
      const off = (b.top + b.bottom) / 2 - (line.top + line.bottom) / 2;
      if (Math.abs(off) > 0.3 * em) problems.push(\`its parbox's middle \${off.toFixed(1)}px from its line's\`);
    }
    if (spec.short && innerWidth >= spec.short && table > column / 2) {
      problems.push(\`its table \${table.toFixed(1)}px wide, more than half the column\`);
    }
    return problems.map(what => [name, what]);
  });
  const unused = Object.keys(specs).filter(k => !used.has(k)).map(k => [k, 'no such cell']);
  return { checked: cells.length, wrong: [...wrong, ...unused] };
})`;
// (4cm and 3cm of the article's 345pt text width. A \parbox in a cell
// has its share; tex4ht drops the width of one outside a cell.)
// A \multicolumn's own width (4cm) is its text's, not its cell's: the
// cell spans the columns. The X columns' widths are .5 and 1.5 of half
// of the line's 345pt less four \tabcolsep, and an 8cm tabularx's X
// column is 170.1pt, 0.4932 of the line. tabulary's L column takes what the l
// columns leave of the line, so its table fits the line, and in the PDF
// that is 68.5pt, 0.1985 of the line, also on a phone. A tabulary with
// short cells has its natural width, 109pt in the PDF, and a V column is
// as narrow as its text, and a long one wraps at its width, 3cm. A
// \multirow with a width wraps at that width. picture is the share of
// the text width that the cell's picture has in the PDF: a 4cm picture in
// a table scaled by .5, and by .5 again.
const cellWraps = { 'test-cellwrap': { cells: 232, specs: {
  'Groups of columns': { width: 0.3299, lines: [2, 20] },
  'A multicolumn heading': { width: 0.3299, lines: [2, 20] },
  'Below the heading': { width: 0.2474, cell: true, lines: [1, 3] },
  'Beside it': { width: 0.2474, cell: true, lines: [1, 3] },
  'In a narrow X column': { width: 0.2326, cell: true, lines: [2, 20] },
  'In a wide X column': { width: 0.6978, cell: true, lines: [2, 20] },
  'A note in a tabulary column': { lines: [1, 20], fits: 1400, least: 0.19 },
  'Short tabulary': { short: 1400 },
  'Two': { short: 1400 },
  'A label beside a V column': { fits: 1400 },
  'Price index': { fits: 1400 },
  'Notes': { width: 0.3299, cell: true },
  'Notes on the small lamp': { width: 0.3299, cell: true, lines: [2, 20] },
  'One.': { width: 0.3299, cell: true, lines: [2, 2] },
  'Middle of the row': { width: 0.2474, cell: true, lines: [1, 20], align: 'middle' },
  'Bottom of the row': { width: 0.2474, cell: true, lines: [1, 20] },
  'In an X column': { lines: [2, 20], fits: 1400 },
  'In a parbox': { width: 0.2474, lines: [2, 20] },
  'Words in a V column': {},
  'A note in a V column': { width: 0.2474, lines: [2, 20] },
  'A varwidth in an l cell': { width: 0.2474, lines: [2, 20] },
  'Panel A: full sample': {},
  'The least squares estimate': { lines: [1, 20], fits: 1400 },
  'A text about eight': { width: 0.3299, cell: true, lines: [2, 20] },
  'A parbox in a tabulary': { width: 0.2474, lines: [2, 20] },
  'In a minipage': { width: 0.2474, lines: [2, 20] },
  'Panel B: full sample': { width: 0.2474, lines: [2, 20] },
  'Panel C: the stores': { width: 0.2474, cell: true, lines: [2, 20] },
  'First paragraph in a nested': { width: 0.3299, cell: true, lines: [3, 20] },
  'Beside a long label in an X': { lines: [2, 20] },
  'In an xltabular’s X column': { lines: [2, 20] },
  'In a tabu’s X column': { lines: [2, 20] },
  'In a tabu’s X column beside a formula': { lines: [2, 20], fits: 1400 },
  'Nested in L': { short: 1400 },
  'In an X column of a table eight': { width: 0.4932, cell: true, lines: [2, 20] },
  'A formula in a nested paragraph': { width: 0.2474, cell: true, lines: [2, 20] },
  'A minipage with': { lines: [2, 20], inside: true },
  'Label:': { lines: [2, 20], centered: true },
  'In a resized table’s p column': { lines: [1, 20], fits: 1400, fills: 1400 },
  'Store by month by category fixed effects in a resized': { fits: 1400, fills: 1400 },
  'Store by quarter by category fixed effects in a resized': { fits: 1400, fills: 1400 },
  'Store by week by category fixed effects in a resized': { fits: 1400, fills: 1400 },
  'Store by day by category fixed effects in a resized': { fits: 1400, fills: 1400 },
  'Store by hour by category fixed effects in an adjustbox': { fits: 1400, fills: 1400 },
  'A picture in a scaled table': { picture: 0.1649 },
  'A picture in a table scaled twice': { picture: 0.0825 },
} },
// the two numbers of a register diagram's narrow cells, at 1.2in, 0.4in,
// and 0.3in of the 345pt text width, around an \hfill. The 0.3in cell
// has no room for both and a space, in the PDF either. The second
// diagram's cells have no spec, so each is on one line
'test-cell-hfill': { cells: 13, specs: {
  '31 20': { width: 0.2514, cell: true },
  '19 15': { width: 0.0838, narrowLines: [1, 2] },
  '14 12': { width: 0.0628, lines: [2, 2] },
} },
// cellspace's S columns of paragraphs, at their 3cm
'test-cellwrap-cellspace': { cells: 17, specs: {
  'A note in an S column': { width: 0.2474, cell: true, lines: [2, 20] },
  'Short': { width: 0.2474, cell: true },
  'In an S column of type m': { width: 0.2474, cell: true, lines: [2, 20] },
  'Centered in an S column': { width: 0.2474, cell: true, lines: [2, 20] },
  'An S multicolumn heading': { width: 0.3299, lines: [2, 20] },
} } };
// Each part and chapter-level heading below the text above it. In the
// PDF such a heading starts a page, so a negative space above it from
// \titlespacing moves it up only from the page's top margin. The heading's
// box starts below the last box above it with a height that is not
// floated, as a footnote beside the text is, by a chapter's default space
// (0.83em of its font) or for a part half the text's em, so that the break
// shows. With no such box, it starts
// at or below the top of its column, and below the body's top margin,
// which clears the controls. Checked with JavaScript off, on a wide
// screen, at 1000px, where the page has no side column for its notes, on
// a phone, and in print. chapterHeads has the number of such headings.
// Failures: [the heading's id, what is wrong]
const chapterHeadSelector = ':is(h1, h2):is(.partHead, .likepartHead, .chapterHead, .likechapterHead, .appendixHead)';
const chapterGaps = `(() => {
  const heads = [...document.querySelectorAll('${chapterHeadSelector}')];
  const wrong = heads.flatMap(h => {
    let above = h.previousElementSibling;
    while (above && (!above.getBoundingClientRect().height || getComputedStyle(above).float !== 'none')) {
      above = above.previousElementSibling;
    }
    const column = h.parentElement.getBoundingClientRect();
    const limit = above ? above.getBoundingClientRect().bottom
      : Math.max(column.top + parseFloat(getComputedStyle(h.parentElement).paddingTop),
        parseFloat(getComputedStyle(document.body).marginTop) - scrollY);
    const top = h.getBoundingClientRect().top;
    if (top < limit - 0.5) {
      return [[h.id, \`starts \${(limit - top).toFixed(1)}px above the bottom of \${above ? 'the ' + above.localName + ' above it' : 'its column'}\`]];
    }
    if (!above) return [];
    // (a chapter's space above is at least the stylesheet's, 0.83em of its
    // font, as for a chapter style whose space is less; a part's at least half
    // the text's em)
    const chapter = !h.matches('.partHead, .likepartHead');
    const least = chapter ? 0.83 * parseFloat(getComputedStyle(h).fontSize) - 0.5
      : parseFloat(getComputedStyle(document.body).fontSize) / 2;
    return top - limit < least
      ? [[h.id, \`starts \${(top - limit).toFixed(1)}px below the \${above.localName} above it, less than \${least.toFixed(1)}px\`]] : [];
  });
  return { checked: heads.length, wrong };
})()`;
// A link to each such heading, on a wide screen with the page script:
// the heading, as the link's target, is highlighted, and in view from its
// top when scrolled to the top of the window, as its space above
// (scroll-margin-top) is not negative. Failures: [the heading's id, what
// is wrong]
const chapterLanding = `(() => {
  // (room below the last heading, so that each one can reach the window's top)
  const room = document.createElement('div');
  room.style.height = 2 * innerHeight + 'px';
  document.body.append(room);
  const wrong = [...document.querySelectorAll('${chapterHeadSelector}')].flatMap(h => {
    location.hash = h.id;
    h.scrollIntoView();
    const top = h.getBoundingClientRect().top;
    return [...top < -0.5 ? [[h.id, \`starts \${(-top).toFixed(1)}px above the window after a link to it\`]] : [],
      ...getComputedStyle(h).backgroundColor === 'rgba(0, 0, 0, 0)' ? [[h.id, 'not highlighted as the target of a link']] : []];
  });
  return wrong;
})()`;
const chapterHeads = { 'test-chapneg': 11, 'test-chapneg-hyperref': 11, 'test-chapneg-zero': 11 };
// Description lists after footnotes beside the text, on a wide screen
// with the page script, which stacks the footnotes. Each list's box, each
// label's box, and its text's first line are the same within 0.5px with
// the footnotes hidden, as CSS places a float, such as a label, no higher
// than an earlier float, and so are the text after an \hfill and a
// proof's QED box. Each footnote's first baseline is level with its
// mark's line's, or the footnote is below the one above it, all start at the same left, and the page ends below
// the last one and its space. A list inside a footnote is not measured.
// descLabels has the number of labels, of footnotes beside the text, and
// of the other floats. Failures: [the label, float, or footnote, what is
// wrong].
const descLabeled = `(async () => {
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  const lists = [...document.querySelectorAll('dl.description')].filter(dl => !dl.closest('.tex8web-sidenote'));
  const floats = [...document.querySelectorAll('.tex8web-hfill, .tex8web-qed')];
  // (a footnote hidden by display: none keeps its computed float)
  const aside = el => el?.matches('.tex8web-sidenote') && getComputedStyle(el).float !== 'none';
  const probe = parent => {
    const p = document.createElement('tex8web-probe');
    p.style.cssText = 'display: inline-block; width: 0; height: 0';
    parent.prepend(p);
    const box = p.getBoundingClientRect();
    p.remove();
    return box;
  };
  const name = el => el.textContent.trim().replace(/\\s+/g, ' ').slice(0, 30);
  // the block of an item's first line: past empty paragraphs, and into a
  // list, a theorem, or a quote that starts the item
  const start = dd => {
    let el = dd.querySelector(':scope > p') ?? dd;
    while (el.matches('p') && !el.textContent.trim() && el.nextElementSibling) el = el.nextElementSibling;
    while (!el.matches('p, li, dd')) {
      const first = [...el.children].find(c => c.textContent.trim());
      if (!first) break;
      el = first;
    }
    return el;
  };
  const measures = () => lists.flatMap(dl => {
    const box = dl.getBoundingClientRect();
    let next = dl.nextElementSibling;
    while (aside(next)) next = next.nextElementSibling;
    return [[name(dl.querySelector('dt')) + ' (its list)', 'the list', [box.top, box.left, box.width, box.height, next ? next.getBoundingClientRect().top : 0]],
      ...[...dl.querySelectorAll(':scope > dt')].map(dt => {
        const label = dt.getBoundingClientRect(), line = probe(start(dt.nextElementSibling));
        return [name(dt), 'the label and its line', [label.top, label.left, line.left, line.bottom]];
      })];
  }).concat(floats.map(el => {
    const box = el.getBoundingClientRect();
    return [name(el), 'the float', [box.top, box.left]];
  }));
  const wrong = [];
  const notes = [...document.querySelectorAll('.tex8web-sidenote')].filter(aside);
  let below = -Infinity, before;
  const left = notes[0]?.getBoundingClientRect().left;
  // the top that puts a footnote's first baseline on its mark's line's,
  // from empty boxes put on the two; the first page's footer's is the
  // title block's top
  const baseline = put => {
    const probe = document.createElement('span');
    probe.style.cssText = 'font-size: 0; line-height: 0';
    put(probe);
    const y = probe.getBoundingClientRect().top;
    probe.remove();
    return y;
  };
  const level = (note, box) => {
    if (note.matches('.tex8web-footer')) return note.previousElementSibling.getBoundingClientRect().top;
    const back = note.querySelector('.footnote-mark a'), mark = document.getElementById(decodeURIComponent(back.hash.slice(1)));
    const first = note.querySelector(':scope > p:first-child');
    if (!first) return mark.getBoundingClientRect().top;
    return baseline(probe => mark.before(probe)) - baseline(probe => first.prepend(probe)) + box.top;
  };
  for (const note of notes) {
    const box = note.getBoundingClientRect(), mark = level(note, box);
    const want = Math.max(mark, below);
    if (Math.abs(box.top - want) > 0.5) wrong.push([name(note), \`the footnote at \${box.top.toFixed(1)}px, not \${want.toFixed(1)}px (\${want === mark ? 'its mark' : 'below ' + name(before)})\`]);
    if (Math.abs(box.left - left) > 0.5) wrong.push([name(note), \`the footnote \${(box.left - left).toFixed(1)}px right of the first\`]);
    // (without the room the page script gives the last footnote below it)
    const room = parseFloat(note.style.getPropertyValue('--tex8web-sidenote-room')) || 0;
    below = box.bottom + parseFloat(getComputedStyle(note).marginBottom) - room;
    before = note;
  }
  if (before && document.documentElement.scrollHeight < below + scrollY - 0.5) {
    wrong.push([name(before), \`the page ends \${(below + scrollY - document.documentElement.scrollHeight).toFixed(1)}px above the last footnote's space\`]);
  }
  const shown = measures();
  const hide = document.createElement('style');
  hide.textContent = '.tex8web-sidenote { display: none !important; }';
  document.head.append(hide);
  const hidden = measures();
  hide.remove();
  // (the footnotes take no room in the text, so hiding them moves nothing
  // above the list)
  shown.forEach(([who, what, got], i) => {
    const want = hidden[i][2];
    if (got.some((x, j) => Math.abs(x - want[j]) > 0.5)) {
      wrong.push([who, \`\${what} at \${got.map(x => x.toFixed(1)).join(', ')} beside footnotes, \${want.map(x => x.toFixed(1)).join(', ')} without them\`]);
    }
  });
  return { checked: [lists.reduce((n, dl) => n + dl.querySelectorAll(':scope > dt').length, 0), notes.length, floats.length], wrong };
})()`;
const descLabels = { 'test-desclabel': [66, 35, 2], 'test-desclabel-report': [63, 33, 1], 'test-desclabel-amsart': [66, 35, 2],
  // (\thanks notes beside the title block, each level with its mark's line)
  'test-thanksnote': [0, 7, 0], 'test-thanksnote-koma': [0, 4, 0], 'test-thanksnote-hyperref': [0, 4, 0],
  'test-thanksnote-titlepage': [0, 3, 0], 'test-thanksnote-titling': [0, 2, 0] };
// The pages of a PDF included with pdfpages, each a page of its own in the
// PDF: each picture centered in the column within 0.5px, inside it, and
// below the picture before it in its block, with a space between them.
// pdfPageCounts has the number of such pictures. Failures: [the picture,
// what is wrong]
const pdfPagesStacked = `(() => {
  const column = document.querySelector('main') ?? document.body, style = getComputedStyle(column);
  const box = column.getBoundingClientRect();
  const left = box.left + parseFloat(style.paddingLeft), right = box.right - parseFloat(style.paddingRight);
  const pictures = [...document.querySelectorAll('.tex8web-pdfpages > img')];
  const wrong = pictures.flatMap((img, i) => {
    const at = img.getBoundingClientRect(), name = img.getAttribute('src') + ' (' + (i + 1) + ')';
    const before = img.previousElementSibling?.matches('img') && img.previousElementSibling.getBoundingClientRect();
    const off = (at.left + at.right) / 2 - (left + right) / 2;
    return [...Math.abs(off) > 0.5 ? [[name, \`its center \${off.toFixed(1)}px from the column's\`]] : [],
      ...at.left < left - 0.5 || at.right > right + 0.5 ? [[name, 'outside the column']] : [],
      ...before && !(at.top > before.bottom + 1) ? [[name, \`its top \${(at.top - before.bottom).toFixed(1)}px below the picture before it\`]] : []];
  });
  return { checked: pictures.length, wrong };
})()`;
const pdfPageCounts = { 'test-pdfpages': 76, 'test-pdfpages-plain': 9, 'test-pdfpages-hint': 21 };
// Each page of pdfpages that loads only near the screen has its height
// before it loads: a copy of the picture with no src, put beside it, is as
// tall as the loaded picture within 1px. (Without JavaScript, Chrome loads
// lazy pictures at once, so the picture itself has loaded.) Failures: [the
// picture, its height without src, its height]
const pdfPagesReserved = `(() => {
  const pictures = [...document.querySelectorAll('.tex8web-pdfpages > img[loading=lazy]')];
  const wrong = pictures.flatMap(img => {
    const copy = img.cloneNode();
    copy.removeAttribute('src');
    img.after(copy);
    const before = copy.getBoundingClientRect().height, after = img.getBoundingClientRect().height;
    copy.remove();
    return Math.abs(before - after) > 1 ? [[img.getAttribute('src'), before.toFixed(1), after.toFixed(1)]] : [];
  });
  return { checked: pictures.length, wrong };
})()`;

// Measure literal text against its intended font, including visible spaces.
// Counts guard the cases; style, weight, and size guard their TeX context.
const verbatimCases = ['heading', 'inline', 'star', 'italic', 'italic-star', 'bold',
  'sans', 'typewriter', 'footnote', 'footnote-verb', 'block', 'block-star',
  'block-italic', 'block-sans', 'block-typewriter', 'theorem', 'block-theorem',
  'texttt', 'alltt', 'fancy-inline', 'fancy-block', 'file', 'small', 'block-small', 'fancy-small',
  'wrap-kernel', 'wrap-kernel-star', 'wrap-fancy', 'wrap-fancy-star',
  'fancy-star', 'fancy-block-star', 'fancy-showspaces'];
const verbatimFamilies = {
  'test-verbatim-font': 'Latin Modern Mono',
  'test-verbatim-font-hyperref': 'Latin Modern Mono',
  'test-verbatim-font-t1': 'Latin Modern Mono',
  'test-verbatim-font-lmodern': 'Latin Modern Mono',
  'test-verbatim-font-courier': 'TeX Gyre Cursor',
  'test-verbatim-font-courier-only': 'TeX Gyre Cursor',
  'test-verbatim-font-times': 'TeX Gyre Cursor',
  'test-verbatim-font-kernel': 'Latin Modern Mono',
  'test-verbatim-font-memoir': 'Latin Modern Mono',
  'test-verbatim-font-moreverb': 'Latin Modern Mono',
  'test-verbatim-font-moreverb-courier': 'TeX Gyre Cursor',
  'test-verbatim-font-smallfont': 'Latin Modern Mono',
  'test-verbatim-font-other': 'monospace',
  'test-verbatim-font-sourcecodepro': 'Latin Modern Mono',
  'test-verbatim-font-visible': 'TeX Gyre Cursor',
};
const verbatimMetrics = {
  default: { fileCount: 3, size: 1, sizes: {
    'vf-block-small': 0.8, 'vf-footnote': 0.8, 'vf-footnote-verb': 0.8,
    'vf-small': 0.9, 'vf-fancy-small': 0.9,
    'vf-kernel-small': 0.9, 'vf-kernel-block-small': 0.8,
  } },
  'test-verbatim-font-moreverb': { fileCount: 2, size: 1 },
  'test-verbatim-font-smallfont': { fileCount: 1, size: 0.9 },
  'test-verbatim-font-sourcecodepro': { fileCount: 1, size: 1 },
};
const verbatimExtraCases = {
  'test-verbatim-font-kernel': ['kernel', 'kernel-star', 'kernel-block', 'kernel-block-star',
    'kernel-small', 'kernel-block-small'],
  'test-verbatim-font-memoir': ['memoir'],
  'test-verbatim-font-moreverb': ['boxed', 'tabbed', 'file', 'listing', 'listingcont'],
  'test-verbatim-font-moreverb-courier': ['listing-star', 'listingcont-star'],
  'test-verbatim-font-smallfont': ['template-inline', 'template-block', 'file'],
  'test-verbatim-font-other': ['other', 'other-tt', 'other-block'],
  'test-verbatim-font-sourcecodepro': ['fallback-inline', 'fallback-block', 'file'],
  'test-verbatim-font-visible': ['custom-inline', 'custom-block', 'custom-fancy', 'custom-fancy-block'],
};
const verbatimFonts = (family, name) => `(async () => {
  const cases = ${JSON.stringify(verbatimExtraCases[name] ?? verbatimCases)};
  const family = ${JSON.stringify(family)};
  const metrics = ${JSON.stringify(verbatimMetrics[name] ?? verbatimMetrics.default)};
  const found = Object.fromEntries(cases.map(name => ['vf-' + name, []]));
  const nodes = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) {
    const node = nodes.currentNode;
    for (const marker of node.textContent.match(/vf-[a-z-]+/g) ?? []) {
      if (found[marker]) found[marker].push(node);
    }
  }
  const wrong = [];
  if (family !== 'monospace') {
    const faces = await document.fonts.load('16px "' + family + '"');
    if (!faces.length || faces.some(face => face.status !== 'loaded')) {
      wrong.push(['font', family + ' did not load']);
    }
  }
  const base = parseFloat(getComputedStyle(document.body).fontSize);
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;';
  document.body.append(probe);
  for (const [marker, texts] of Object.entries(found)) {
    const count = marker === 'vf-file' ? metrics.fileCount : 1;
    if (texts.length !== count) wrong.push([marker, texts.length + ' text nodes, expected ' + count]);
    for (const node of texts) {
      const style = getComputedStyle(node.parentElement);
      const declared = style.fontFamily.split(',')[0].replaceAll('"', '').trim();
      if (declared !== family) wrong.push([marker, declared + ', expected ' + family]);
      const size = parseFloat(style.fontSize);
      const ratio = metrics.sizes?.[marker] ?? metrics.size;
      if (marker !== 'vf-heading' && Math.abs(size / base - ratio) > 0.011) {
        wrong.push([marker, 'font size ' + size / base + ', expected ' + ratio]);
      }
      if (marker !== 'vf-heading' && (style.fontStyle !== 'normal' || style.fontWeight !== '400')) {
        wrong.push([marker, style.fontStyle + ' ' + style.fontWeight + ', expected normal 400']);
      }
      const text = node.textContent.trim();
      const start = node.textContent.indexOf(text);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + text.length);
      if (node.parentElement.closest('code.verb') && range.getClientRects().length !== 1) {
        wrong.push([marker, 'inline literal breaks across lines']);
      }
      const actual = range.getBoundingClientRect().width;
      probe.style.font = style.fontWeight + ' ' + size + 'px ' + (family === 'monospace' ? family : '"' + family + '"');
      probe.textContent = text;
      const expected = probe.getBoundingClientRect().width;
      if (Math.abs(actual - expected) > 0.1) {
        wrong.push([marker, actual.toFixed(2) + 'px wide, expected ' + expected.toFixed(2) + 'px in ' + family]);
      }
      if (text.includes('␣')) {
        probe.textContent = '␣';
        const space = probe.getBoundingClientRect().width;
        probe.textContent = 'x';
        if (Math.abs(space - probe.getBoundingClientRect().width) > 0.1) {
          wrong.push([marker, 'visible space is not one typewriter character wide']);
        }
      }
    }
  }
  probe.remove();
  return wrong;
})()`;

// A small verbatim block of three lines has the line pitch of its size,
// as \small's \baselineskip in the PDF, and not the text's.
const smallPitch = `(async () => {
  await document.fonts.load('16px "Latin Modern Mono"');
  const tops = [], sizes = [];
  for (const marker of ['vf-pitch-first', 'vf-pitch-second', 'vf-pitch-third']) {
    const nodes = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const node = nodes.currentNode, start = node.textContent.indexOf(marker);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + marker.length);
      tops.push(range.getBoundingClientRect().top);
      sizes.push(getComputedStyle(node.parentElement).fontSize);
      break;
    }
  }
  if (tops.length !== 3) return ['small verbatim block lines missing'];
  const lines = document.createElement('div');
  lines.style.cssText = 'font-family: "Latin Modern Mono"; font-size: ' + sizes[0];
  lines.innerHTML = 'x<br>x<br>x';
  document.querySelector('main').append(lines);
  const want = lines.getBoundingClientRect().height / 3;
  lines.remove();
  const wrong = [];
  for (const i of [1, 2]) {
    const pitch = tops[i] - tops[i - 1];
    if (Math.abs(pitch - want) > 0.5) wrong.push('small verbatim line pitch ' + pitch.toFixed(2) + 'px, expected ' + want.toFixed(2) + 'px');
  }
  return wrong;
})()`;

// moreverb's line numbers are in the text's roman, also with a roman font
// tex8web does not have.
const moreverbNumbers = `(() => {
  const listing = document.querySelector('div.listing');
  if (!listing) return ['no listing'];
  const nodes = document.createTreeWalker(listing, NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) {
    if (nodes.currentNode.textContent.trim() !== '1') continue;
    const got = getComputedStyle(nodes.currentNode.parentElement).fontFamily;
    const want = getComputedStyle(document.body).fontFamily;
    return got === want ? [] : ['listing number in ' + got + ', expected ' + want];
  }
  return ['no listing number'];
})()`;

// A verbatim block in a typewriter font tex8web does not have keeps the
// line pitch of the document's typewriter font, as every other verbatim
// block of a page in Latin Modern does, and not the shorter one of the
// browser's monospace.
const fallbackPitch = `(async () => {
  await document.fonts.load('16px "Latin Modern Mono"');
  const pre = document.querySelector('pre.verbatim');
  if (!pre) return ['no verbatim block'];
  const tops = ['vf-other-block', 'vf-other-second'].map(marker => {
    const nodes = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const node = nodes.currentNode, start = node.textContent.indexOf(marker);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + marker.length);
      return range.getBoundingClientRect().top;
    }
  });
  if (tops.includes(undefined)) return ['verbatim block lines missing'];
  const line = document.createElement('div');
  line.style.cssText = 'line-height: normal; font-family: "Latin Modern Mono"; font-size: ' + getComputedStyle(pre).fontSize;
  line.textContent = 'x';
  document.body.append(line);
  const want = line.getBoundingClientRect().height;
  line.remove();
  const pitch = tops[1] - tops[0];
  return Math.abs(pitch - want) > 0.5
    ? ['verbatim lines ' + pitch.toFixed(2) + 'px apart, expected ' + want.toFixed(2) + 'px as in Latin Modern Mono'] : [];
})()`;

// Each source line of a listing, a tabbed file, or a tabbed block stays on
// its own line.
const listingLines = starred => `(() => {
  const cases = ${JSON.stringify(starred
    ? [['div.listing', 'vf-listing-star', 'star-second'],
      ['div.listing', 'vf-listingcont-star', 'cont-star-second']]
    : [['div.listing', 'vf-listing', 'listing-second'],
      ['div.listing', 'vf-listingcont', 'cont-second'],
      ['div.verbatimtabinput', 'vf-file', 'file-second'],
      ['pre.verbatim', 'vf-tabbed', 'tabbed-two']])};
  const wrong = [];
  for (const [selector, first, second] of cases) {
    const block = [...document.querySelectorAll(selector)].find(el => el.textContent.includes(first));
    if (!block) { wrong.push(first + ': missing block'); continue; }
    const tops = [];
    for (const marker of [first, second]) {
      const nodes = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      let found = false;
      while (nodes.nextNode()) {
        const node = nodes.currentNode, start = node.textContent.indexOf(marker);
        if (start < 0) continue;
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, start + marker.length);
        tops.push(range.getBoundingClientRect().top);
        found = true;
        break;
      }
      if (!found) wrong.push(marker + ': missing text');
    }
    if (tops.length === 2 && tops[1] <= tops[0] + 1) wrong.push(first + ': source lines collapsed');
  }
  return wrong;
})()`;

// A tab in a tabbed block (moreverb's verbatimtab) reaches the next tab
// stop, eight columns, as in the PDF: the text after it starts sixteen
// characters from the line's start.
const tabColumns = `(() => {
  const block = [...document.querySelectorAll('pre.verbatim')].find(el => el.textContent.includes('tabbed-two'));
  if (!block) return ['tabbed-two: missing block'];
  const nodes = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) {
    const node = nodes.currentNode, start = node.textContent.indexOf('tabbed-two');
    if (start < 0) continue;
    const end = node.textContent.indexOf('end', start);
    if (end < 0) return ['tabbed-two: missing text after the tab'];
    const left = offset => {
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      return range.getBoundingClientRect().left;
    };
    const char = (left(start + 9) - left(start)) / 9, columns = (left(end) - left(start)) / char;
    return Math.abs(columns - 16) > 0.1 ? ['tabbed-two: text after the tab at column ' + columns.toFixed(2) + ', expected 16'] : [];
  }
  return ['tabbed-two: missing text'];
})()`;

// A long inline literal wraps on a phone, and stays whole on wide screens
// and in print, where TeX does not break literals at hyphens or slashes.
async function inlineLiteralLines(chrome, file, count) {
  const wrong = [];
  for (const [width, media] of [[1600, 'screen'], [740, 'print'], [390, 'screen']]) {
    const problems = await chrome.withPage(pathToFileURL(file).href,
      { width, javascript: false }, async page => {
        await page.media(media);
        return page.evaluate(`(() => {
          const codes = [...document.querySelectorAll('code.verb')];
          const paths = codes.filter(el => el.textContent.startsWith('/usr/local/texlive/'));
          const wrong = [];
          if (paths.length !== ${count}) wrong.push('expected ${count} long inline literals, found ' + paths.length);
          for (const code of codes) {
            const range = document.createRange();
            range.selectNodeContents(code);
            const lines = new Set([...range.getClientRects()].map(rect => rect.top));
            const wrap = ${media === 'screen' && width === 390} && paths.includes(code);
            if (wrap ? lines.size <= 1 : lines.size !== 1) {
              wrong.push(code.textContent + ': ' + (wrap ? 'long inline literal does not wrap' : 'inline literal breaks across lines'));
            }
          }
          return wrong;
        })()`);
      });
    wrong.push(...problems.map(problem => width + 'px ' + media + ': ' + problem));
  }
  return wrong;
}

// Match listings' font choices to ordinary text in the same TeX font.
// Measure both the code box and its glyphs, including unbreakable identifiers.
// family: the document's typewriter family, where tex8web maps its italic
// (null for Computer Modern's cmitt, which it does not map yet).
async function reviewLiterals(chrome, file, family) {
  const wrong = [];
  // (1064px: the narrowest wide screen for these pages, 66.5em)
  for (const [width, media] of [[320, 'screen'], [360, 'screen'], [390, 'screen'],
      [1064, 'screen'], [1600, 'screen'], [740, 'print'], [1600, 'print']]) {
    const problems = await chrome.withPage(pathToFileURL(file).href,
      { width, javascript: false }, async page => {
        await page.media(media);
        return page.evaluate(`(async () => {
          await document.fonts.ready;
          const codes = [...document.querySelectorAll('code.verb, code.lstinline')];
          if (codes.length !== 11) return ['expected eleven review literals'];
          const wrong = [];
          const reference = marker => {
            const nodes = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
            while (nodes.nextNode()) {
              if (nodes.currentNode.textContent.includes(marker)) return getComputedStyle(nodes.currentNode.parentElement);
            }
          };
          for (const [marker, ref] of [['vf-review-default', 'vf-review-roman-reference'],
              ['vf-review-default-italic', 'vf-review-italic-reference'],
              ['vf-review-italic-tt', 'vf-review-tt-reference']]) {
            const code = codes.find(el => el.textContent.replace(/\u2212/g, '-') === marker), want = reference(ref);
            if (!code || !want) { wrong.push('missing font comparison for ' + marker); continue; }
            const nodes = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
            while (nodes.nextNode()) {
              // (tex4ht gives a TS1 italic minus no italic style; a minus looks the same in both)
              if (!nodes.currentNode.textContent.replace(/\u2212/g, '').trim()) continue;
              const got = getComputedStyle(nodes.currentNode.parentElement);
              for (const property of ['fontFamily', 'fontStyle', 'fontWeight', 'fontSize']) {
                if (got[property] !== want[property]) wrong.push(marker + ': ' + property + ' is ' + got[property] + ', expected ' + want[property]);
              }
              const family = ${JSON.stringify(family)};
              if (marker === 'vf-review-italic-tt' && family &&
                  got.fontFamily.split(',')[0].replaceAll('"', '').trim() !== family) {
                wrong.push(marker + ': font family is ' + got.fontFamily + ', expected ' + family);
              }
            }
          }
          for (const code of codes) {
            const range = document.createRange();
            range.selectNodeContents(code);
            const rects = [...range.getClientRects()].filter(rect => rect.width > 0);
            // (a wide printed page floats margin notes as a wide screen does)
            const note = code.closest('.tex8web-sidenote');
            const sidenote = note && getComputedStyle(note).float !== 'none' && note;
            if (sidenote) {
              // (a margin note is narrower than a long literal: it wraps there)
              const bounds = sidenote.getBoundingClientRect();
              for (const rect of [code.getBoundingClientRect(), ...rects]) {
                if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1) {
                  wrong.push(code.textContent + ': literal extends past its margin note'); break;
                }
              }
            } else if (${media === 'screen' && width <= 390}) {
              const paragraph = code.closest('p'), bounds = paragraph?.getBoundingClientRect();
              if (!bounds) { wrong.push('literal has no paragraph'); continue; }
              const style = getComputedStyle(paragraph);
              const left = bounds.left + parseFloat(style.paddingLeft), right = bounds.right - parseFloat(style.paddingRight);
              for (const rect of [code.getBoundingClientRect(), ...rects]) {
                if (rect.left < left - 1 || rect.right > right + 1) {
                  wrong.push(code.textContent + ': literal extends past its column'); break;
                }
              }
            } else if (rects.some(rect => rect.top > rects[0].top + rects[0].height / 2)) {
              // (text in different fonts on one line has different tops)
              wrong.push(code.textContent + ': literal breaks on a wide screen or in print');
            }
          }
          if (${media === 'screen'} && document.documentElement.scrollWidth > innerWidth + 1) {
            wrong.push('literals widened the page');
          }
          return wrong;
        })()`);
      });
    wrong.push(...problems.map(p => width + 'px ' + media + ': ' + p));
  }
  return wrong;
}

// Reuse the list-spacing measurement for all moreverb block forms.
const moreverbSpaced = blocksSpaced.replace('pre.verbatim', 'div.listing, div.listinginput, div.verbatimtabinput');

// Opening punctuation shares a line with a short literal at phone widths.
async function literalOpeners(chrome, file) {
  const wrong = [];
  for (const width of [320, 390, 480]) {
    const problems = await chrome.withPage(pathToFileURL(file).href,
      { width, javascript: false }, page => page.evaluate(`(() => {
        const codes = [...document.querySelectorAll('code.verb')].filter(el => el.textContent === 'xxxx');
        const wrong = [];
        if (codes.length !== 2) return ['expected two literals with opening punctuation'];
        for (const code of codes) {
          const wrapper = code.closest('.obeylines-h') ?? code;
          const before = wrapper.previousSibling;
          if (!before || before.nodeType !== Node.TEXT_NODE || !/[(“]$/.test(before.textContent.trimEnd())) {
            wrong.push('missing opening bracket or quote'); continue;
          }
          const opener = document.createRange(), literal = document.createRange();
          const end = before.textContent.trimEnd().length;
          opener.setStart(before, end - 1); opener.setEnd(before, end);
          literal.selectNodeContents(code);
          const paragraph = code.closest('p');
          for (const chars of [14, 15, 16, 17, 18]) {
            paragraph.style.width = chars + 'ch';
            const a = opener.getBoundingClientRect(), b = literal.getBoundingClientRect();
            if (Math.abs(a.top - b.top) > parseFloat(getComputedStyle(paragraph).lineHeight) / 2) {
              wrong.push(chars + 'ch: opener stranded before ' + code.textContent);
            }
          }
          paragraph.style.removeProperty('width');
        }
        return wrong;
      })()`));
    wrong.push(...problems.map(p => width + 'px: ' + p));
  }
  return wrong;
}

// Match the first source line's offset to a pre, including its parser newline.
const literalBlockStarts = `(() => {
  const firstTop = (block, marker) => {
    const nodes = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const node = nodes.currentNode, start = node.textContent.indexOf(marker);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start); range.setEnd(node, start + marker.length);
      return range.getBoundingClientRect().top - block.getBoundingClientRect().top;
    }
    return null;
  };
  const reference = [...document.querySelectorAll('pre.verbatim')].find(el => el.textContent.includes('vf-first-reference'));
  if (!reference) return ['missing reference pre'];
  const expected = firstTop(reference, 'vf-first-reference'), wrong = [];
  const blocks = [...document.querySelectorAll('div.listing, div.verbatimtabinput')];
  if (blocks.length < 2) return ['missing literal blocks'];
  for (const block of blocks) {
    const marker = block.textContent.match(/vf-[a-z-]+/)?.[0];
    const actual = marker && firstTop(block, marker);
    if (actual == null || Math.abs(actual - expected) > 1) {
      wrong.push(marker + ': first line is ' + actual + 'px below block top, expected ' + expected);
    }
    if (block.previousElementSibling?.matches('div.listing')) {
      const gap = parseFloat(getComputedStyle(block).marginTop);
      const listGap = parseFloat(getComputedStyle(reference).marginTop);
      if (Math.abs(gap - listGap) > 0.5) wrong.push(marker + ': missing list spacing');
    }
  }
  return wrong;
})()`;

async function listingFades(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 390 }, page =>
    page.evaluate(`(async () => {
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const blocks = [...document.querySelectorAll('div.listing, div.verbatimtabinput')]
        .filter(el => el.scrollWidth > el.clientWidth);
      if (blocks.length !== 2) return ['expected two scrolling literal blocks, found ' + blocks.length];
      const wrong = [];
      const files = [...document.querySelectorAll('div.listinginput')];
      if (files.length !== 1) wrong.push('expected one numbered file listing, found ' + files.length);
      for (const file of files) {
        if (file.scrollWidth <= file.clientWidth || getComputedStyle(file).overflowX !== 'auto') {
          wrong.push('long numbered file listing does not scroll inside its box');
        }
      }
      blocks.push(...files);
      for (const block of blocks) {
        const hidden = () => parseFloat(block.style.getPropertyValue('--tex8web-hidden-right'));
        if (!block.classList.contains('tex8web-scrolls') || !(hidden() > 0)) {
          wrong.push(block.className + ': missing right edge fade');
        }
        block.scrollLeft = block.scrollWidth;
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        if (hidden() > 1 || !(parseFloat(block.style.getPropertyValue('--tex8web-hidden-left')) > 0)) {
          wrong.push(block.className + ': edge fade did not follow scrolling');
        }
      }
      return wrong;
    })()`));
}

// Source blank lines and indentation survive collapsing tex4ht's padding.
const listingWhitespace = `(() => {
  const block = [...document.querySelectorAll('div.listing')].find(el => el.textContent.includes('cont-indented'));
  if (!block) return ['missing indented listing line'];
  const positions = [];
  for (const marker of ['vf-listingcont', 'cont-second', 'cont-indented']) {
    const nodes = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const node = nodes.currentNode, start = node.textContent.indexOf(marker);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start); range.setEnd(node, start + 1);
      positions.push(range.getBoundingClientRect());
      break;
    }
  }
  if (positions.length !== 3) return ['missing listing whitespace markers'];
  const [first, second, indented] = positions, wrong = [];
  if (Math.abs(indented.top - second.top - 2 * (second.top - first.top)) > 1) {
    wrong.push('source blank line in listing was lost');
  }
  if (Math.abs(indented.left - second.left - 4 * indented.width) > 1) {
    wrong.push('source indentation in listing was lost');
  }
  return wrong;
})()`;

// A listing label that the document defines keeps its fonts and sizes: its
// text in the listing's typewriter font, its number in roman, and its colon
// in the base font, roman at the text's size.
const listingLabelFonts = `(() => {
  const label = document.querySelector('div.listing .tex8web-listing-label');
  if (!label) return ["missing the document's listing label"];
  const style = el => getComputedStyle(el);
  const [text, number] = label.querySelectorAll('span');
  const wrong = [];
  if (!style(text).fontFamily.startsWith('"Latin Modern Mono"')) wrong.push('label text in ' + style(text).fontFamily);
  if (!style(number).fontFamily.startsWith('"Latin Modern Roman"')) wrong.push('label number in ' + style(number).fontFamily);
  if (![...label.childNodes].some(node => node.nodeType === 3 && node.textContent.includes(':'))) {
    return [...wrong, 'the label colon is not text of the label'];
  }
  if (!style(label).fontFamily.startsWith('"Latin Modern Roman"')) wrong.push('label colon in ' + style(label).fontFamily);
  const text_size = style(label.closest('div.listing')).fontSize;
  if (style(label).fontSize !== text_size) wrong.push('label colon at ' + style(label).fontSize + ', not ' + text_size);
  return wrong;
})()`;

// moreverb's line numbers are \small at any size of the listing.
const listingNumberSize = `(() => {
  const number = document.querySelector('div.listing .tex8web-listing-number > span');
  if (!number) return ['missing listing line number'];
  const got = parseFloat(getComputedStyle(number).fontSize);
  const want = 0.9 * parseFloat(getComputedStyle(number.closest('div.listing')).fontSize);
  return Math.abs(got - want) > 0.05 ? ['line number ' + got + 'px, expected ' + want.toFixed(2) + 'px'] : [];
})()`;

// moreverb's line numbers are in the roman font (\small\rmfamily), as in
// the PDF, in listings and file listings.
const listingNumbers = `(() => {
  const numbers = [...document.querySelectorAll('div.listing span, div.listinginput span')]
    .filter(span => /^cmr-/.test(span.className));
  if (!numbers.length) return ['missing listing line numbers'];
  return numbers.filter(span => !getComputedStyle(span).fontFamily.startsWith('"Latin Modern Roman"'))
    .map(span => \`line number "\${span.textContent.trim()}" in \${getComputedStyle(span).fontFamily}\`);
})()`;

// In a typewriter document, moreverb's literal text is bare text in the
// block. Its padding after the line number, its indentation, and its blank
// line show as in the PDF, and the block neither scrolls nor ends in a
// padding line.
const typewriterListing = `(() => {
  const block = [...document.querySelectorAll('div.listing')].find(el => el.textContent.includes('vf-tt-listing'));
  const file = [...document.querySelectorAll('div.verbatimtabinput')].find(el => el.textContent.includes('file-second'));
  if (!block || !file) return ['missing typewriter listing or tabbed input'];
  const box = (root, marker, length = 1) => {
    const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const node = nodes.currentNode, start = node.textContent.indexOf(marker);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start); range.setEnd(node, start + length);
      return range.getBoundingClientRect();
    }
    return null;
  };
  const number = block.querySelector('span');
  const one = number && box(number, '1'), first = box(block, 'vf-tt-listing');
  const second = box(block, 'tt-second'), indented = box(block, 'tt-indented');
  if (!one || !first || !second || !indented) return ['missing typewriter listing markers'];
  const wrong = [], char = first.width;
  if (Math.abs(first.left - one.right - 3 * char) > 1) {
    wrong.push('padding after the line number is ' + (first.left - one.right) + 'px, not three spaces');
  }
  if (Math.abs(indented.left - second.left - 4 * char) > 1) wrong.push('source indentation in listing was lost');
  if (Math.abs(indented.top - second.top - 2 * (second.top - first.top)) > 1) {
    wrong.push('source blank line in listing was lost');
  }
  for (const el of [block, file]) {
    if (el.scrollWidth > el.clientWidth + 1) wrong.push(el.className + ': short block scrolls');
  }
  const last = box(file, 'file-second'), pitch = last && last.bottom - box(file, 'vf-file').bottom;
  if (!last || file.getBoundingClientRect().bottom - last.bottom > pitch / 2) {
    wrong.push('tabbed input ends in a padding line');
  }
  return wrong;
})()`;

// Inline listings retain the document's typewriter family and TeX size.
async function listingFonts(chrome, file, family) {
  return chrome.withPage(pathToFileURL(file).href, { width: 390, javascript: false }, page =>
    page.evaluate(`(async () => {
      const family = ${JSON.stringify(family)};
      const faces = await document.fonts.load('16px "' + family + '"');
      const wrong = [];
      if (!faces.length || faces.some(face => face.status !== 'loaded')) wrong.push('listing font did not load');
      const codes = [...document.querySelectorAll('code.lstinline')];
      if (codes.length !== 10) return ['expected ten inline listings'];
      const base = parseFloat(getComputedStyle(document.body).fontSize);
      for (const code of codes) {
        const marker = code.textContent.match(/vf-lst-[a-z-]+/)?.[0];
        if (!marker) { wrong.push('missing listing marker'); continue; }
        const ratio = marker.endsWith('footnote') ? 0.8 : marker.endsWith('small') ? 0.9 : 1;
        const nodes = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
        while (nodes.nextNode()) {
          const node = nodes.currentNode;
          if (!node.textContent.trim()) continue;
          const style = getComputedStyle(node.parentElement);
          if (style.fontFamily.split(',')[0].replaceAll('"', '').trim() !== family ||
              Math.abs(parseFloat(style.fontSize) / base - ratio) > 0.011 ||
              style.fontStyle !== 'normal' || style.fontWeight !== '400') {
            wrong.push(marker + ': wrong typewriter font or size');
          }
        }
      }
      return wrong;
    })()`));
}

// Displayed listings in boxes, as the browser parses the page: each frame
// (\fbox, \fcolorbox) holds a listing, and the listings set in a box in a
// paragraph are in that paragraph, counted by their text. An HTML parser
// closes a <p> at a <pre> start tag.
const boxedListings = `(() => {
  const listings = [...document.querySelectorAll(':is(pre, code):is(.lstlisting, .lstinputlisting, .listings)')];
  const empty = [...document.querySelectorAll('span.fbox, span.colorbox')].filter(box => !listings.some(listing => box.contains(listing)));
  const inParagraph = listings.filter(listing => listing.closest('p'))
    .map(listing => [...listing.childNodes].filter(node => node.nodeType !== 8 && !node.classList?.contains('caption'))
      .map(node => node.textContent).join('').trim());
  // (a boxed listing's caption, at the top or the bottom, in its paragraph's font)
  const captions = [...document.querySelectorAll('.tex8web-boxed-listing .caption')];
  const offFont = captions.filter(caption => getComputedStyle(caption).fontFamily !== getComputedStyle(caption.closest('p')).fontFamily)
    .map(caption => caption.textContent.trim());
  return { empty: empty.length, inParagraph, captions: captions.length, offFont };
})()`;
const paragraphListings = {
  'test-listing-hmode': ['lrbox', 'fbox', 'mbox_esc', 'fcbox', 'makebox', 'note', 'raise', 'sbox', 'savebox', 'hbox',
    'italic', 'sans', 'inbox', 'item', 'twoA', 'twoB', 'resize', 'saved', 'hboxed', 'hboxnew', 'delims'].map(name => `${name}();`),
  'test-listing-hmode-hyperref': ['lrbox', 'fbox', 'mbox_esc', 'fcbox', 'makebox', 'note', 'raise', 'sbox', 'savebox', 'hbox',
    'italic', 'sans', 'inbox', 'item', 'twoA', 'twoB', 'resize', 'saved', 'hboxed', 'hboxnew', 'delims', 'link', 'utf']
    .map(name => `${name}();`),
  'test-listing-hmode-caption': ['boxenv();', 'fbox();'],
};

// A listing keeps each line whole, as the PDF does, and a line wider
// than the column scrolls sideways in the listing's box, also its frame's
// box, as a verbatim block's does. A listing set with breaklines=true
// wraps its long lines, as the PDF does, and does not scroll, and the
// wrapped part starts at the left edge of the box's content. Each wrapped
// row starts at a boundary of listings' tokens, as in the PDF: after a
// space, after a ')', or between a letter and another character, never
// inside a run of letters or of other characters, such as ->. A digit is
// in the token before it, as in [0]=0, and starts a token of other
// characters after a space. A listing with breakatwhitespace wraps only
// after a space or a visible space. Each case is a line from <case>Wide
// to <case>-end, wider than the column on a phone and on a wide screen.
// Each <wbr> is outside the span of a token, which does not wrap.
// Its text has no line break where TeX broke the line in the PDF. The
// framed listing's number 2 scrolls with its code. Checked with
// JavaScript off. Failures: [the case, what is wrong]
const listingScroll = (scrolls, wraps, spaces = []) => `(async () => {
  await document.fonts.ready;
  const style = getComputedStyle(document.body), body = document.body.getBoundingClientRect();
  const right = body.right - parseFloat(style.paddingRight);
  // (a marker may run over several text nodes, split by <wbr>)
  const chars = [];
  const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) for (let i = 0; i < nodes.currentNode.data.length; i++) chars.push([nodes.currentNode, i]);
  const text = chars.map(([node, i]) => node.data[i]).join('');
  const find = marker => {
    const start = text.indexOf(marker);
    if (start < 0) return null;
    const range = document.createRange(), end = chars[start + marker.length - 1];
    range.setStart(...chars[start]); range.setEnd(end[0], end[1] + 1);
    range.at = start;
    return range;
  };
  // (listings appends a digit to the token before it)
  const letter = at => /[A-Za-z_@$]/.test(text[at]) || /[0-9]/.test(text[at]) && at > 0 && /[0-9A-Za-z_@$]/.test(text[at - 1]) && letter(at - 1);
  const cases = [...${JSON.stringify(scrolls)}.map(name => [name, false]), ...${JSON.stringify(wraps)}.map(name => [name, true])];
  const wrong = [];
  for (const [name, wraps] of cases) {
    const first = find(name + 'Wide'), last = find(name + '-end');
    if (!first || !last) { wrong.push([name, 'missing']); continue; }
    let box = first.startContainer.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowX)) box = box.parentElement;
    if (!box) { wrong.push([name, 'in no box that scrolls']); continue; }
    const at = box.getBoundingClientRect();
    if (at.right > right + 0.5) wrong.push([name, \`its box \${(at.right - right).toFixed(1)}px past the column\`]);
    const line = document.createRange();
    line.setStart(first.startContainer, first.startOffset); line.setEnd(last.endContainer, last.endOffset);
    if (/\\n/.test(line.toString())) wrong.push([name, 'its long line has a line break in its text']);
    // (a row's height apart, or half of one, as minted's spans of colors
    // sit a px apart on one row)
    const rows = last.getBoundingClientRect().top - first.getBoundingClientRect().top;
    const row = Math.abs(rows) >= first.getBoundingClientRect().height / 2;
    const scrolls = box.scrollWidth > box.clientWidth;
    if (wraps) {
      if (!row) wrong.push([name, 'its long line is not wrapped']);
      if (scrolls) wrong.push([name, \`scrolls \${box.scrollWidth - box.clientWidth}px sideways\`]);
      const start = first.getBoundingClientRect();
      const next = [...line.getClientRects()].find(rect => rect.width > 0 && rect.top >= start.bottom - 0.5);
      const left = at.left + box.clientLeft + parseFloat(getComputedStyle(box).paddingLeft);
      if (row && !next) wrong.push([name, 'no wrapped part below its start']);
      else if (row && Math.abs(next.left - left) > 0.5)
        wrong.push([name, \`its wrapped part starts \${(next.left - left).toFixed(1)}px right of its box's content\`]);
      const edge = at.left + box.clientLeft + box.clientWidth - parseFloat(getComputedStyle(box).paddingRight);
      let top = start.top, end = start.right, ended = first.at;
      for (let at = first.at + 1; at < last.at + name.length + 4; at++) {
        const one = document.createRange();
        one.setStart(...chars[at]); one.setEnd(chars[at][0], chars[at][1] + 1);
        const rect = [...one.getClientRects()].find(rect => rect.width > 0);
        if (!rect || text[at] === ' ') continue;
        if (rect.top < top + start.height / 2) {
          if (text[at] !== '\u00a0') [end, ended] = [rect.right, at];
          continue;
        }
        top = rect.top;
        // (a run of spaces is a space and no-break spaces, after which
        // listings breaks; they start a row only when they do not fit on
        // the row before)
        if (text[at] === '\u00a0') {
          let stop = at;
          while (text[stop + 1] === '\u00a0') stop++;
          if (end + (stop - ended) * rect.width <= edge + 0.5)
            wrong.push([name, \`a wrapped row starts with \${stop - at + 1} no-break space(s) that fit on the row before\`]);
        }
        [end, ended] = [rect.right, at];
        const before = text[at - 1];
        if (!(before === ' ' || before === '\u2423' || before === '\u00a0' || !${JSON.stringify(spaces)}.includes(name) && (before === ')' || letter(at - 1) !== letter(at))))
          wrong.push([name, \`a wrapped row starts where listings does not break, at \${text.slice(at - 8, at)}|\${text.slice(at, at + 8)}\`]);
      }
      continue;
    }
    if (row) wrong.push([name, \`its long line wraps, its end \${rows.toFixed(1)}px below its start\`]);
    if (!scrolls) wrong.push([name, 'does not scroll sideways']);
    const number = [...box.querySelectorAll('.label')].find(label => label.textContent.trim() === '2');
    if (name === 'framed' && !number) wrong.push([name, 'no number 2 in its box']);
    if (number && scrolls) {
      const before = [number.getBoundingClientRect().left, first.getBoundingClientRect().left];
      box.scrollLeft = box.scrollWidth;
      const moved = [number.getBoundingClientRect().left, first.getBoundingClientRect().left].map((left, i) => before[i] - left);
      box.scrollLeft = 0;
      if (!(moved[1] > 0 && Math.abs(moved[0] - moved[1]) < 0.5)) wrong.push([name, \`its number moved \${moved[0]}px as its code moved \${moved[1]}px\`]);
    }
  }
  // (a browser may not break at a <wbr> whose white-space is pre)
  const inside = document.querySelectorAll('.tex8web-lsttoken wbr').length;
  if (inside) wrong.push(['every', \`\${inside} <wbr> inside a token's span, which does not wrap\`]);
  return wrong;
})()`;
const listingScrolls = {
  'test-listing-scroll': [['plain', 'framed', 'lang', 'input', 'env', 'sans', 'tcbkeep', 'tt', 'thm', 'item', 'mini', 'fig',
    'float', 'after', 'boxed', 'verb', 'fvrb', 'minted'], ['break', 'breakframed', 'style', 'tcb', 'bare', 'url', 'chain', 'arrow',
    'lit', 'gap', 'litgap', 'wsgap', 'ws', 'wsstr', 'wsshow', 'post', 'wcode', 'boxwrap', 'group'], ['wsgap', 'ws', 'wsstr', 'wsshow']],
  'test-listing-scroll-lstset': [['nobreak'], ['all', 'cap', 'input']],
};

// A boxed listing with a line wider than a phone's column scrolls inside
// its frames, which stay in the column, also a frame around a frame, and
// the page is no wider than the screen. A boxed bottom caption is as far
// from its listing as in the PDF (test-boxed-listings).
const boxedListingScroll = `(() => {
  const problems = [];
  const codes = [...document.querySelectorAll('.tex8web-boxed-listing > code')].filter(el => /^wide\\w*\\(\\);/.test(el.textContent.trim()));
  if (codes.length !== 5) return [\`expected five boxed listings wide...();, found \${codes.length}\`];
  for (const code of codes) {
    const name = code.textContent.trim().split(' ')[0], column = code.closest('p').getBoundingClientRect();
    if (!(code.scrollWidth > code.clientWidth && getComputedStyle(code).overflowX === 'auto')) problems.push(\`the listing \${name} does not scroll\`);
    for (let frame = code.parentElement; frame && frame.tagName !== 'P'; frame = frame.parentElement) {
      if (frame.getBoundingClientRect().right > column.right + 0.5) problems.push(\`a box of \${name} (\${frame.className}) is wider than its column\`);
    }
  }
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth) {
    problems.push(\`the page is \${document.documentElement.scrollWidth - document.documentElement.clientWidth}px wider than the screen\`);
  }
  const bottom = [...document.querySelectorAll('.tex8web-boxed-listing > code')].find(el => el.textContent.includes('bottomenv();'));
  const caption = bottom?.parentElement.querySelector('.caption');
  const gap = caption && caption.getBoundingClientRect().top - bottom.getBoundingClientRect().bottom;
  const em = caption && parseFloat(getComputedStyle(caption).fontSize);
  if (!(Math.abs(gap - 0.3 * em) < 1)) problems.push(\`the caption below bottomenv(); is \${gap}px from it, not 0.3em\`);
  // (the spaces of a boxed listing as wide as its letters, also a space
  // outside the spans of fonts, so that columns line up)
  const aligned = [...document.querySelectorAll('.tex8web-boxed-listing > code')].find(el => el.textContent.includes('abcde y;'));
  const widths = [];
  const walker = aligned && document.createTreeWalker(aligned, NodeFilter.SHOW_TEXT);
  for (let node; walker && (node = walker.nextNode());) {
    for (let i = 0; i < node.data.length; i++) {
      if (node.data[i] === '\\n') continue;
      const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
      widths.push([node.data[i], range.getBoundingClientRect().width]);
    }
  }
  const letter = widths.find(([c]) => c === 'a')?.[1], space = widths.find(([c]) => c === ' ' )?.[1];
  const narrow = widths.filter(([, w]) => !(Math.abs(w - letter) < 0.2));
  if (!letter || !space || narrow.length) problems.push(\`characters of the aligned listing not as wide as its letters: \${JSON.stringify(narrow)}\`);
  // (centered on the line, at its top with boxpos=t, and with its last
  // line on the baseline with boxpos=b: the word before the box is in the
  // middle, at the top, or at the bottom of the listing)
  for (const name of ['center', 'top', 'bottom', 'lab', 'mid', 'named']) {
    const code = [...document.querySelectorAll('.tex8web-boxed-listing > code')].find(el => el.textContent.includes(name + 'A();'));
    const word = code?.closest('p').firstChild;
    if (!code || word?.nodeType !== 3) { problems.push(\`no listing \${name}A();, or no word before it\`); continue; }
    const range = document.createRange(); range.selectNodeContents(word);
    const w = range.getBoundingClientRect(), box = code.getBoundingClientRect(), size = parseFloat(getComputedStyle(code).fontSize);
    const where = Math.abs((box.top + box.bottom) / 2 - (w.top + w.bottom) / 2) < 0.5 * size ? 'middle'
      : Math.abs(box.top - w.top) < size ? 'top' : Math.abs(box.bottom - w.bottom) < size ? 'bottom' : 'nowhere';
    if (where !== { center: 'middle', top: 'top', bottom: 'bottom', lab: 'top', mid: 'middle', named: 'middle' }[name]) problems.push(\`the word before \${name}A(); is at the \${where} of it\`);
  }
  // (in a list as outside one, also in a later paragraph of an item and
  // with boxpos=t; the item's label on the line of the text, also when
  // the item starts with the box)
  const listed = name => [...document.querySelectorAll('.tex8web-boxed-listing > code')].find(el => el.textContent.includes(name + 'A();'));
  for (const [name, want] of [['itemfirst', 'middle'], ['itemlater', 'middle'], ['itemtop', 'top']]) {
    const code = listed(name), word = code?.closest('p').firstChild;
    if (!code || word?.nodeType !== 3) { problems.push(\`no listing \${name}A();, or no word before it\`); continue; }
    const range = document.createRange(); range.selectNodeContents(word);
    const w = range.getBoundingClientRect(), box = code.getBoundingClientRect(), size = parseFloat(getComputedStyle(code).fontSize);
    const where = Math.abs((box.top + box.bottom) / 2 - (w.top + w.bottom) / 2) < 0.5 * size ? 'middle'
      : Math.abs(box.top - w.top) < size ? 'top' : Math.abs(box.bottom - w.bottom) < size ? 'bottom' : 'nowhere';
    if (where !== want) problems.push(\`the word before \${name}A(); is at the \${where} of it\`);
  }
  for (const name of ['itemfirst', 'itemstart']) {
    const code = listed(name), label = code?.closest('li')?.querySelector('.tex8web-label');
    // (the text after the listing, in a span when it holds the last words)
    const walker = code && document.createTreeWalker(code.closest('p'), NodeFilter.SHOW_TEXT);
    let text = null;
    while (walker?.nextNode()) if (!code.contains(walker.currentNode) && /\\w/.test(walker.currentNode.data)) { text = walker.currentNode; break; }
    if (!label || !text) { problems.push(\`no label or no text in the item of \${name}A();\`); continue; }
    const range = document.createRange(); range.selectNodeContents(text);
    const gap = label.getBoundingClientRect().bottom - range.getBoundingClientRect().bottom;
    if (!(Math.abs(gap) < 1)) problems.push(\`the label of the item of \${name}A(); is \${gap}px below its text\`);
  }
  // (frame=shadowbox in an \\fbox: the shadow inside the frame's rules)
  const shadowed = [...document.querySelectorAll('.tex8web-boxed-listing > code')].find(el => el.textContent.includes('shadowed();'));
  const frame = shadowed?.closest('span.fbox');
  if (!frame) problems.push('no listing shadowed(); in a frame');
  else {
    const [x, y] = getComputedStyle(shadowed).boxShadow.replace(/^\\S*\\([^)]*\\)\\s*|^\\w+\\s*/, '').split(/\\s+/).map(parseFloat);
    const c = shadowed.getBoundingClientRect(), f = frame.getBoundingClientRect(), style = getComputedStyle(frame);
    const right = f.right - parseFloat(style.borderRightWidth), bottom = f.bottom - parseFloat(style.borderBottomWidth);
    if (!(x > 0 && y > 0)) problems.push(\`the listing shadowed(); has no shadow: \${getComputedStyle(shadowed).boxShadow}\`);
    else if (c.right + x > right + 0.1 || c.bottom + y > bottom + 0.1) problems.push(\`the shadow of shadowed(); reaches \${c.right + x - right}px right and \${c.bottom + y - bottom}px below the inside of its frame\`);
  }
  // (a framed listing that scrolls, alone and in a frame: its rules and
  // its shadow are not faded out with the text that scrolls)
  for (const name of ['framedwide', 'boxedwide']) {
    const listing = [...document.querySelectorAll('pre, .tex8web-boxed-listing > code')].find(el => el.textContent.trim().startsWith(name + '();'));
    const style = listing && getComputedStyle(listing);
    if (!listing) problems.push(\`no listing \${name}();\`);
    else if (!(listing.scrollWidth > listing.clientWidth && parseFloat(style.borderRightWidth) > 0 && style.boxShadow !== 'none')) problems.push(\`the listing \${name}(); does not scroll in a frame with a shadow\`);
    else if (style.maskImage !== 'none') problems.push(\`the frame and shadow of \${name}(); are under the fade of its scrolling: \${style.maskImage}\`);
  }
  // (boxpos=t with a caption: the word at the caption's top, as the
  // caption is the first line of listings' vtop)
  const captioned = [...document.querySelectorAll('.tex8web-boxed-listing')].find(el => el.textContent.includes('capA();'));
  const capWord = captioned?.closest('p').firstChild;
  if (!captioned || capWord?.nodeType !== 3) problems.push('no listing capA();, or no word before it');
  else {
    const range = document.createRange(); range.selectNodeContents(capWord);
    const w = range.getBoundingClientRect(), caption = captioned.querySelector('.caption')?.getBoundingClientRect();
    if (!caption || Math.abs(caption.top - w.top) >= parseFloat(getComputedStyle(captioned).fontSize)) problems.push('the word before capA(); is not at the top of its caption');
  }
  return problems;
})()`;
// In print, a boxed listing runs into the margin as a <pre> does, and the
// listing's box and its frames grow to fit its longest line, also a line
// wider than the column (test-boxed-listings).
const boxedListingPrint = `(() => {
  const problems = [];
  const codes = [...document.querySelectorAll('.tex8web-boxed-listing > code')];
  const text = code => { const range = document.createRange(); range.selectNodeContents(code); return range.getBoundingClientRect(); };
  const wide = codes.find(code => code.textContent.includes('printwide();'));
  if (!wide || !(text(wide).width > wide.closest('p').clientWidth)) problems.push('the listing printwide(); is not wider than its column');
  for (const code of codes) {
    const right = text(code).right, name = code.textContent.trim().split(' ')[0];
    for (let frame = code.parentElement; frame && frame.tagName !== 'P'; frame = frame.parentElement) {
      if (frame.getBoundingClientRect().right < right - 0.5) problems.push(\`the line of \${name} runs \${right - frame.getBoundingClientRect().right}px past a box (\${frame.className})\`);
    }
  }
  return problems;
})()`;

// Tables in boxes (\colorbox, \fcolorbox, \fbox, \framebox), each named by its first
// cell (test-colorbox-tabular). On a screen, each element from the table
// to its outermost frame is inside the box or column around it, a wide
// table scrolls inside its frames, a box around a table that fits is as
// wide as its table, and the page is no wider than the screen. In print,
// each frame directly around a table grows to hold it, as in the PDF.
// Returns the names of the tables that scroll, with problems.
const boxedTables = media => `(() => {
  const problems = [], wide = [];
  const frames = '.colorbox, .fbox';
  const isFrame = el => el.matches(frames);
  const tables = [...document.querySelectorAll('div.tabular')].filter(div => div.closest(frames));
  for (const div of tables) {
    const name = [...div.querySelectorAll('td')].map(td => td.textContent.trim()).find(Boolean)?.split(/\\s/)[0];
    const table = div.querySelector('table').getBoundingClientRect();
    if (div.scrollWidth > div.clientWidth + 1) {
      wide.push(name);
      if (${media === 'screen'} && getComputedStyle(div).overflowX !== 'auto') {
        problems.push(\`\${name}: its table is wider than its block, which does not scroll\`);
      }
    }
    let top = div.closest(frames);
    for (let up = top.parentElement.closest(frames); up; up = up.parentElement.closest(frames)) top = up;
    let direct = true;
    for (let inner = div; inner !== top.parentElement; inner = inner.parentElement) {
      const outer = inner.parentElement;
      const box = inner.getBoundingClientRect(), around = outer.getBoundingClientRect(), style = getComputedStyle(outer);
      const right = around.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
      const label = inner === div ? 'its table' : inner.className;
      if (${media === 'screen'} && box.right > right + 0.5) {
        problems.push(\`\${name}: \${label} ends \${(box.right - right).toFixed(1)}px right of the inside of \${outer.className || outer.tagName}\`);
      }
      if (inner !== div && !isFrame(inner)) direct = false;
      if (${media === 'print'} && direct && isFrame(inner) && box.right < table.right - 0.5) {
        problems.push(\`\${name}: the table runs \${(table.right - box.right).toFixed(1)}px past its \${inner.className}\`);
      }
    }
    if (${media === 'screen'} && name === 'small') {
      const frame = div.parentElement.getBoundingClientRect(), pad = parseFloat(getComputedStyle(div.parentElement).paddingRight);
      if (Math.abs(frame.right - pad - table.right) > 0.5) problems.push(\`small: its box ends \${(frame.right - pad - table.right).toFixed(1)}px right of its table\`);
    }
  }
  if (tables.length !== 18) problems.push(\`expected 18 tables in boxes, found \${tables.length}\`);
  if (${media === 'screen'} && document.documentElement.scrollWidth > innerWidth) {
    problems.push(\`the page is \${document.documentElement.scrollWidth - innerWidth}px wider than the screen\`);
  }
  if (${media === 'print'}) {
    const main = document.querySelector('main') ?? document.body, style = getComputedStyle(main);
    const column = main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const alone = tables.find(div => div.textContent.trim().startsWith('alone'));
    if (!alone || alone.querySelector('table').offsetWidth <= column) {
      problems.push('the table alone is not wider than the print column, so nothing tests that its box grows');
    }
  }
  return { wide, problems };
})()`;

// The edge of a table that scrolls in a box fades where more of it is
// hidden, as for any table that scrolls (test-colorbox-tabular).
async function boxedTableFade(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 390 }, page =>
    page.evaluate(`(async () => {
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const div = [...document.querySelectorAll('.colorbox > div.tabular')].find(div => div.textContent.trim().startsWith('alone'));
      if (!div) return ['390px: no table alone in a box'];
      return div.classList.contains('tex8web-scrolls') && parseFloat(div.style.getPropertyValue('--tex8web-hidden-right')) > 0
        ? [] : ['390px: the table alone in a box has no fade at its right edge'];
    })()`));
}

// Long boxed literals must stay inside their frame in print. On a screen,
// the literal scrolls inside the frame.
async function boxedLiterals(chrome, file) {
  const wrong = [];
  for (const [width, media] of [[1600, 'screen'], [1600, 'print'], [740, 'print'], [390, 'screen']]) {
    const problems = await chrome.withPage(pathToFileURL(file).href,
      { width, javascript: false }, async page => {
        await page.media(media);
        return page.evaluate(`(() => {
          const boxes = [...document.querySelectorAll('table.boxedverbatim pre')];
          if (boxes.length !== 1) return ['expected one boxed literal, found ' + boxes.length];
          const pre = boxes[0];
          const range = document.createRange();
          range.selectNodeContents(pre);
          const text = range.getBoundingClientRect(), frame = pre.getBoundingClientRect();
          if (${media === 'screen'}) {
            return pre.scrollWidth > pre.clientWidth && getComputedStyle(pre).overflowX === 'auto'
              ? [] : ['long literal does not scroll inside its frame'];
          }
          return text.right > frame.right + 0.5 || text.left < frame.left - 0.5
            ? ['long literal extends beyond its frame'] : [];
        })()`);
      });
    wrong.push(...problems.map(problem => width + 'px ' + media + ': ' + problem));
  }
  return wrong;
}

// The computed fonts of the table of contents entries (css/tex8web.css),
// with JavaScript off and every entry shown. Sizes and indents are
// multiples of the font size of the table of contents. The weights of each
// entry's link and number are included, as html4.4ht's rules for the link
// can override them.
const entryFonts = `(() => {
  const base = parseFloat(getComputedStyle(document.querySelector('.tableofcontents')).fontSize);
  return Object.fromEntries([...document.querySelectorAll('.tableofcontents > span')].map(entry => {
    const style = getComputedStyle(entry);
    const link = entry.querySelector('a') && getComputedStyle(entry.querySelector('a'));
    const number = entry.querySelector('.tocnumber') && getComputedStyle(entry.querySelector('.tocnumber'));
    return [entry.className, { size: +(parseFloat(style.fontSize) / base).toFixed(2),
      indent: +(parseFloat(style.marginLeft) / base).toFixed(2), family: style.fontFamily,
      weight: style.fontWeight, style: style.fontStyle, variant: style.fontVariantCaps,
      linkSize: link && +(parseFloat(link.fontSize) / base).toFixed(2), linkWeight: link?.fontWeight,
      numberWeight: number?.fontWeight }];
  }));
})()`;
// test-tocloft sets the fonts with tocloft: the part \Large\scshape,
// chapters \normalfont\itshape, sections \itshape, subsections \bfseries,
// subsubsections \large\sffamily (whose indent is still the 3.8em that TeX
// measures), paragraphs \ttfamily, and subparagraphs \slshape. test-report
// has html4.4ht's fonts: a part bold at 110%, and a chapter bold.
const roman = /Latin Modern Roman/, sans = /Latin Modern Sans/, mono = /Latin Modern Mono/;
const tocFonts = {
  'test-tocloft': {
    partToc: { size: 1.44, linkSize: 1.44, family: roman, weight: '400', linkWeight: '400', style: 'normal',
      variant: 'small-caps' },
    chapterToc: { size: 1, family: roman, weight: '400', linkWeight: '400', numberWeight: '400', style: 'italic',
      variant: 'normal' },
    sectionToc: { size: 1, family: roman, weight: '400', style: 'italic', variant: 'normal' },
    subsectionToc: { size: 1, indent: 3.8, family: roman, weight: '700', style: 'normal', variant: 'normal' },
    subsubsectionToc: { size: 1.2, indent: 3.8, family: sans, weight: '400', style: 'normal', variant: 'normal' },
    paragraphToc: { size: 1, family: mono, weight: '400', style: 'normal', variant: 'normal' },
    subparagraphToc: { size: 1, family: roman, weight: '400', style: 'italic', variant: 'normal' },
  },
  'test-report': {
    partToc: { size: 1.1, linkSize: 1.1, family: roman, weight: '700', linkWeight: '700', style: 'normal' },
    chapterToc: { size: 1, family: roman, weight: '700', linkWeight: '700', numberWeight: '700' },
    sectionToc: { size: 1, weight: '400', linkWeight: '400' },
  },
};

// test-cutat, the beamer decks, and the documents for LuaLaTeX or XeLaTeX
// are refused by tex8web; npm test checks that
const selected = select(only).filter(doc => !['test-cutat', 'test-beamer', 'test-beamer-notitle', 'test-beamer-class', 'test-beamer-standalone',
  'test-beamer-bbl', 'test-engine-fontspec', 'test-engine-unicodemath', 'test-engine-luacode'].includes(doc.name));
// (every n-th of the largest first, so that the shards take about as long)
const docs = shards ? largestFirst(selected).filter((doc, i) => i % shards === shard - 1) : selected;
// Each document is built twice, prerendered (html) and for MathJax in the
// browser (fallback), a few builds at a time, the largest first. The
// prerendered build is npm test's, reused if npm test has made it.
const variants = [[testDir, 'html', 'aux', { TEX8WEB_MATHML: '1' }],
  [doc => testDir(doc, 'visual'), 'fallback', 'fallbackaux', { TEX8WEB_NO_PRERENDER: '1' }]];
// (the prerendered builds come first, as each build for the browser waits
// for the document's prerendered build, to start from its LaTeX run, and
// a build that waits keeps a worker idle)
const builds = variants.flatMap(([dir, out, aux, env]) => largestFirst(docs).map(doc =>
  ({ doc, dir: dir(doc), out, aux, env, ...Promise.withResolvers() })));
const building = pool(builds, workers, async ({ doc, dir, out, aux, env, resolve }) => {
  const from = out === 'fallback' ? { out: join(testDir(doc), 'html'), aux: join(testDir(doc), 'aux') } : undefined;
  if (from) await builds.find(b => b.doc === doc && b.out === 'html').promise;
  resolve((await build(doc, join(dir, out), join(dir, aux), env, from)).code);
});
const built = async doc => (await Promise.all(builds.filter(b => b.doc === doc).map(b => b.promise))).every(code => code === 0);

// the subjects each check found over the run: a check with none has
// tested nothing
const ran = { spaced: 0, tablesSpaced: 0, blocksSpaced: 0, misaligned: 0, sidenotes: 0, filled: 0, algorithms: 0, labeled: 0, ties: 0,
  symbolFaces: 0, lastWords: 0 };

async function compare(chrome, doc, ok) {
  const dir = testDir(doc, 'visual');
  const [pre, browser] = [join(testDir(doc), 'html'), join(dir, 'fallback')];
  const visual = join(dir, 'visual');
  rmSync(visual, { recursive: true, force: true });
  // build failures are reported by npm test; this test needs only the pages
  if (!ok && !existsSync(join(pre, 'index.html'))) {
    return { lines: [`not ok - ${doc.name}`, '    build failed'], failed: true };
  }
  const problems = [];
  for (const html of readdirSync(pre).filter(f => f.endsWith('.html'))) {
    // without tex8web-page.js, which would change the page after MathJax
    const source = readFileSync(join(browser, html), 'utf8');
    const copy = source.replace(/<script [^>]*src='tex8web-page\.js'[^>]*><\/script>/, '');
    if (copy === source) problems.push(`${html}: no script for tex8web-page.js to leave out`);
    const bare = join(browser, html.replace(/\.html$/, '.bare.html'));
    writeFileSync(bare, copy);
    const typeset = join(browser, html.replace(/\.html$/, '.typeset.html'));
    writeFileSync(typeset, await chrome.withPage(pathToFileURL(bare).href, { before: nodeMeasures }, page => page.evaluate(typesetPage))
      .finally(() => rmSync(bare)));
    // JavaScript off. The read-only checks run before the screens, as a
    // capture beyond the window resizes the page.
    const shots = [];
    for (const file of [typeset, join(pre, html)]) {
      shots.push(await chrome.withPage(pathToFileURL(file).href, { javascript: false, height: screen }, async page => {
        const name = relative(join(root, 'build'), file);
        const aligned = await page.evaluate(misaligned);
        if (file !== typeset) ran.misaligned += aligned.checked;
        for (const [text, a, b] of aligned.wrong) {
          problems.push(`${name}: columns at ${a.join(', ')} before "${text}", ${b.join(', ')} after`);
        }
        const n = await page.evaluate(clipped);
        if (n) problems.push(`${name}: ${n} math characters clipped`);
        const notes = await page.evaluate(offColor);
        if (file !== typeset) ran.sidenotes += notes.checked;
        if (notes.wrong) problems.push(`${name}: ${notes.wrong} footnotes not in the text's color`);
        if (doc.name in modernFonts) {
          for (const [what, got, want] of await page.evaluate(modernFont(modernFonts[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in mathGaps) {
          for (const [what, got, want] of await page.evaluate(mathGap(mathGaps[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in boxPlaces) {
          for (const [what, got, want] of await page.evaluate(boxPlace(boxPlaces[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in mathRaises) {
          for (const [what, got, want] of await page.evaluate(mathRaise(mathRaises[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in mathBoxes) {
          for (const [what, got, want] of await page.evaluate(mathBox(mathBoxes[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in fracGaps) {
          for (const [what, got, want] of await page.evaluate(fracGap(fracGaps[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in pairSpreads) {
          // and at a phone's width, where most tables have the smallest gap,
          // and printed at the width of Letter paper, as printed() does
          for (const width of [undefined, 390, 'print']) {
            const where = width === 'print' ? `${name} printed` : width ? `${name} at ${width}px` : name;
            const tables = width === 'print'
              ? await chrome.withPage(pathToFileURL(file).href, { javascript: false, width: 740 }, async at => { await at.media('print'); return at.evaluate(pairSpread(pairSizes[doc.name], pairSeps[doc.name], pairLocalSeps[doc.name])); })
              : width ? await chrome.withPage(pathToFileURL(file).href, { javascript: false, width }, at => at.evaluate(pairSpread(pairSizes[doc.name], pairSeps[doc.name], pairLocalSeps[doc.name]))) : await page.evaluate(pairSpread(pairSizes[doc.name], pairSeps[doc.name], pairLocalSeps[doc.name]));
            if (`${tables.checked}` !== `${pairSpreads[doc.name]}`) problems.push(`${where}: ${tables.checked} alignments spread and left as they are, not ${pairSpreads[doc.name]}`);
            for (const [text, what] of tables.wrong) problems.push(`${where}: the alignment "${text}": ${what}`);
            if (!width && doc.name in pairBranches && `${tables.branches}` !== `${pairBranches[doc.name]}`) problems.push(`${where}: the gaps set as ${tables.branches.join(', ')}, not ${pairBranches[doc.name].join(', ')}`);
          }
          // a spread display copied deeper than an equation alone into a
          // preview card, which is as wide as its content: the display as
          // wide as its table, not scrolled inside the card (on the built
          // page, which has the page script that makes the cards)
          // and each picture that opens the viewer, also one in a
          // table cell beside a spread display, with the viewer's cursor.
          // (Tab first, as a card opens on focus only after Tab)
          const cards = file === typeset ? { shown: 1, scrolled: [], pictures: 1, cursorless: 0 } : await chrome.withPage(pathToFileURL(file).href, { width: 1000 }, async at => { await at.press('Tab', 9); return at.evaluate(`(() => {
            const scrolled = [];
            let shown = 0;
            const pictures = [...document.querySelectorAll('.tex8web-zoomable')];
            const cursorless = pictures.filter(img => getComputedStyle(img).cursor !== 'zoom-in').length;
            for (const a of document.querySelectorAll('a[href*="#"]:not(.tex8web-permalink, #tex8web-toc a, .tex8web-preview a)')) {
              a.focus({ focusVisible: true });
              for (const d of document.querySelectorAll('.tex8web-preview mjx-container[display]')) {
                shown++;
                if (d.scrollWidth > d.clientWidth + 1) scrolled.push(\`\${d.textContent.slice(0, 20)}: \${d.scrollWidth - d.clientWidth}px\`);
              }
              a.blur();
            }
            return { shown, scrolled, pictures: pictures.length, cursorless };
          })()`); });
          if (!cards.shown) problems.push(`${name}: no display in a preview card`);
          if (!cards.pictures) problems.push(`${name}: no picture that opens the viewer`);
          if (cards.cursorless) problems.push(`${name}: ${cards.cursorless} pictures that open the viewer without its cursor`);
          for (const what of cards.scrolled) problems.push(`${name}: a display in a preview card scrolled: ${what}`);
        }
        if (doc.name in everyFormulaGaps) {
          for (const [what, got, want] of await page.evaluate(everyFormulaGap(everyFormulaGaps[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in empheqSpreads) {
          // and at a phone's width, and printed, as for pairSpreads
          for (const width of [undefined, 390, 'print']) {
            const where = width === 'print' ? `${name} printed` : width ? `${name} at ${width}px` : name;
            const tables = width === 'print'
              ? await chrome.withPage(pathToFileURL(file).href, { javascript: false, width: 740 }, async at => { await at.media('print'); return at.evaluate(empheqSpread); })
              : width ? await chrome.withPage(pathToFileURL(file).href, { javascript: false, width }, at => at.evaluate(empheqSpread)) : await page.evaluate(empheqSpread);
            if (`${tables.checked}` !== `${empheqSpreads[doc.name]}`) problems.push(`${where}: ${tables.checked} empheq alignments checked, not ${empheqSpreads[doc.name]}`);
            for (const [text, what] of tables.wrong) problems.push(`${where}: the empheq alignment "${text}": ${what}`);
          }
          for (const width of [undefined, 390]) {
            const where = width ? `${name} at ${width}px` : name;
            const scrolled = width ? await chrome.withPage(pathToFileURL(file).href, { javascript: false, width }, at => at.evaluate(empheqScroll)) : await page.evaluate(empheqScroll);
            for (const [text, over] of scrolled) problems.push(`${where}: the empheq display "${text}" scrolls ${over}px past its ink`);
          }
          // a spread display in a preview card, as for pairSpreads, not
          // scrolled inside the card (on the built page, which has the page
          // script that makes the cards), after Tab
          if (file !== typeset) {
            const cards = await chrome.withPage(pathToFileURL(file).href, { width: 1000 }, async at => { await at.press('Tab', 9); return at.evaluate(`(() => {
              const scrolled = [];
              let shown = 0;
              for (const a of document.querySelectorAll('a[href*="#"]:not(.tex8web-permalink, #tex8web-toc a, .tex8web-preview a)')) {
                a.focus({ focusVisible: true });
                for (const d of document.querySelectorAll('.tex8web-preview mjx-container[display]')) {
                  shown++;
                  if (d.scrollWidth > d.clientWidth + 1) scrolled.push(\`\${d.textContent.slice(0, 20)}: \${d.scrollWidth - d.clientWidth}px\`);
                }
                a.blur();
              }
              return { shown, scrolled };
            })()`); });
            if (!cards.shown) problems.push(`${name}: no display in a preview card`);
            for (const what of cards.scrolled) problems.push(`${name}: a display in a preview card scrolled: ${what}`);
          }
        }
        if (doc.name in thinSpaceWidths) {
          const want = thinSpaceWidths[doc.name], spaces = await page.evaluate(thinSpaces);
          if (spaces.length !== want.length) problems.push(`${name}: ${spaces.length} thin spaces in the text, not ${want.length}`);
          spaces.forEach(([text, got], i) => {
            if (Math.abs(got - want[i]) > 0.003) problems.push(`${name}: the thin space after "${text}": ${got.toFixed(4)}em, not ${want[i]}`);
          });
        }
        if (doc.name in underlineWidths) {
          const want = underlineWidths[doc.name], got = await page.evaluate(underlineBlanks);
          if (got.length !== want.length) problems.push(`${name}: ${got.length} underlined blanks, not ${want.length}`);
          got.forEach(([text, width], i) => {
            if (Math.abs(width - want[i]) > 0.02) problems.push(`${name}: the underline in "${text}": ${width.toFixed(3)}em, not ${want[i]}`);
          });
          // (each blank's line has ink in every column, as the check of
          // hspaceWidths' lines below: the blank's hidden text gives its
          // width with no line drawn)
          const lines = await page.evaluate(decoratedSpaces), blanks = got.filter(([, , text]) => !text).length;
          if (lines.length !== blanks) problems.push(`${name}: ${lines.length} lines over blanks, not ${blanks}`);
          for (const at of lines) {
            const { width, channels, rows } = decode(Buffer.from(await page.screenshot(at.top, at.height), 'base64'));
            let bare = 0;
            for (let x = at.left; x < at.right; x++) {
              let ink = false;
              for (let y = 0; y < at.height && !ink; y++) ink = Math.abs(rows[(y * width + x) * channels] - at.bg) > 40;
              if (!ink) bare++;
            }
            if (at.right - at.left < 20 || bare > 1) problems.push(`${name}: the line of ${at.name} over a blank: ${bare} of ${at.right - at.left}px without ink`);
          }
        }
        if (doc.name in hspaceWidths) {
          const want = hspaceWidths[doc.name], gaps = await page.evaluate(bracketGaps);
          if (gaps.length !== want.length) problems.push(`${name}: ${gaps.length} spaces between brackets, not ${want.length}`);
          gaps.forEach(([text, got], i) => {
            if (Math.abs(got - want[i]) > 0.02) problems.push(`${name}: the space in "${text}": ${got.toFixed(3)}em, not ${want[i]}`);
          });
          for (const at of await page.evaluate(decoratedSpaces)) {
            const { width, channels, rows } = decode(Buffer.from(await page.screenshot(at.top, at.height), 'base64'));
            let bare = 0;
            for (let x = at.left; x < at.right; x++) {
              let ink = false;
              for (let y = 0; y < at.height && !ink; y++) ink = Math.abs(rows[(y * width + x) * channels] - at.bg) > 40;
              if (!ink) bare++;
            }
            if (at.right - at.left < 20 || bare > 1) problems.push(`${name}: the line of ${at.name} over an \\hspace: ${bare} of ${at.right - at.left}px without ink`);
          }
          for (const text of await page.evaluate(hspaceTallLines)) problems.push(`${name}: the line of "${text}" is taller for its \\hspace`);
          // (on a phone, the page no wider than the screen, as with a long
          // formula kept on the line of an \hspace after it)
          for (const width of [undefined, 390, 320]) {
            const where = width ? `${name} at ${width}px` : name;
            const wider = '[document.documentElement.scrollWidth - document.documentElement.clientWidth]';
            const [{ lines, indented, broken, boxed }, negative, [over]] = width
              ? await chrome.withPage(pathToFileURL(file).href, { javascript: false, width },
                async at => [await at.evaluate(hspaceLineStarts), await at.evaluate(hspaceNegative), await at.evaluate(wider)])
              : [await page.evaluate(hspaceLineStarts), await page.evaluate(hspaceNegative), [0]];
            if (over > 0) problems.push(`${where}: the page ${over}px wider than the screen`);
            for (const text of negative) problems.push(`${where}: the \\hspace after "${text}" is narrower than a word space`);
            for (const [text, count] of lines) {
              if (count < 3) problems.push(`${where}: ${count} lines in the paragraph "${text}", which wraps at \\hspace, not 3 or more`);
            }
            if (doc.name === 'test-hspace-width' && lines.length < 4) problems.push(`${where}: ${lines.length} paragraphs that wrap at \\hspace, not 4`);
            for (const text of indented) problems.push(`${where}: a line that starts right of its paragraph's left, at "${text}"`);
            for (const text of broken) problems.push(`${where}: a line that starts after an \\hspace*, at "${text}"`);
            for (const text of boxed) problems.push(`${where}: a line that starts inside an \\underline, at "${text}"`);
          }
        }
        if (doc.name in boxWidths) {
          const want = boxWidths[doc.name], gaps = await page.evaluate(bracketGaps);
          if (gaps.length !== want.length) problems.push(`${name}: ${gaps.length} spaces between brackets, not ${want.length}`);
          gaps.forEach(([text, got], i) => {
            if (Math.abs(got - want[i]) > 0.02) problems.push(`${name}: the box in "${text}": ${got.toFixed(3)}em from [ to ], not ${want[i]}`);
          });
        }
        if (doc.name in boxInks) {
          const want = boxInks[doc.name], inks = await page.evaluate(boxInk(want.map(([label]) => label)));
          inks.forEach(([label, left, right], i) => {
            if (typeof left === 'string') problems.push(`${name}: the box after "${label}": ${left}`);
            else if (Math.abs(left - want[i][1]) > 0.02 || Math.abs(right - want[i][2]) > 0.02) {
              problems.push(`${name}: the box after "${label}": its text from ${left.toFixed(3)}em to ${right.toFixed(3)}em, not ${want[i][1]} to ${want[i][2]}`);
            }
          });
        }
        if (doc.name in boxRules) {
          const want = boxRules[doc.name], rules = await page.evaluate(boxRule);
          if (rules.length !== want.length) problems.push(`${name}: ${rules.length} rules in boxes of no width, not ${want.length}`);
          rules.forEach(([text, drawn, left, right], i) => {
            if (!drawn) problems.push(`${name}: the rule in "${text}" is not drawn`);
            else if (!(Math.abs(left - want[i]?.[1]) <= 0.05 && Math.abs(right - want[i]?.[2]) <= 0.05)) {
              problems.push(`${name}: the rule in "${text}": ${left.toFixed(3)}em and ${right.toFixed(3)}em from the formula's ends, not ${want[i]?.[1]} and ${want[i]?.[2]}`);
            }
          });
        }
        // (at 390px, the page no wider than the window, with what passes
        // it cut and not scrolled to; and with the cut and the boxes placed
        // past the window taken off, nothing past the column or the window:
        // a rule in a box of no width is cut at the column)
        if (doc.name in boxWidths) {
          const url = pathToFileURL(file).href;
          for (const what of await fits(chrome, file)) problems.push(`${name}: at 390px: ${what}`);
          const moved = await chrome.withPage(url, { width: 390, height: 844 }, at => at.evaluate(boxSideways));
          for (const what of moved) problems.push(`${name}: at 390px: ${what}`);
          const [width, room] = await chrome.withPage(url, { width: 390, height: 844 }, async at => {
            await at.evaluate(boxUncut);
            return at.evaluate('[document.documentElement.scrollWidth, document.documentElement.clientWidth]');
          });
          if (width > room) problems.push(`${name}: at 390px, uncut: ${width - room}px wider than a screen ${room}px wide`);
          const wrong = await chrome.withPage(url, { javascript: false, width: 390 }, async at => {
            await at.evaluate(boxUncut);
            return at.evaluate(filledFit);
          });
          for (const what of wrong) problems.push(`${name}: at 390px, uncut: ${what}`);
          for (const width of [390, 1024]) {
            const joins = await chrome.withPage(pathToFileURL(file).href, { width }, at => at.evaluate(boxJoined));
            for (const what of joins) problems.push(`${name}: at ${width}px: ${what}`);
          }
        }
        if (doc.name in mathPitches) {
          for (const [what, got, want] of await page.evaluate(mathPitch(mathPitches[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in mathEnds) {
          for (const [what, got, want] of await page.evaluate(mathEnd(mathEnds[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in dotRuns) {
          for (const [what, got, want] of await page.evaluate(dotRun(dotRuns[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in arrayRules) {
          for (const [what, got, want] of await page.evaluate(arrayRule(arrayRules[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in emptyRows) {
          for (const [what, got, want] of await page.evaluate(emptyRow(emptyRows[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in mathScripts) {
          for (const [what, got, want] of await page.evaluate(mathScript(mathScripts[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in mathSizes) {
          for (const [what, got, want] of await page.evaluate(mathSize(mathSizes[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in rowRuleTables) {
          // (at each width, as the text's size and so the rules' heights in
          // px change on a phone)
          for (const width of [undefined, 390, 320]) {
            const where = width ? `${name} at ${width}px` : name;
            const measure = async at => {
              const { problems: wrong, bands, bg } = await at.evaluate(rowRules(rowRuleTables[doc.name]));
              for (const [what, got, want] of wrong) problems.push(`${where}: ${what}: ${got}, not ${want}`);
              for (const band of bands) {
                const { width: across, channels, rows } = decode(Buffer.from(await at.screenshot(band.top, band.bottom - band.top), 'base64'));
                for (const pair of band.pairs) {
                  let bare = 0;
                  for (let y = pair.top - band.top; y < pair.bottom - band.top; y++) {
                    let ink = false;
                    for (let x = pair.left; x < pair.right && !ink; x++) {
                      ink = bg.some((value, c) => Math.abs(rows[(y * across + x) * channels + c] - value) > 40);
                    }
                    if (!ink) bare++;
                  }
                  if (bare) problems.push(`${where}: ${pair.at}: ${bare} rows of pixels without ink, not 0`);
                }
              }
            };
            if (width) await chrome.withPage(pathToFileURL(file).href, { javascript: false, width }, measure);
            else await measure(page);
          }
        }
        if (doc.name in sameBars) {
          for (const [what, got, want] of await page.evaluate(sameBar(sameBars[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in listingMath) {
          for (const [what, got, want] of await page.evaluate(listingMathSize(listingMath[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in mathInks) {
          for (const [what, got, want] of await page.evaluate(mathInk(mathInks[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in smallLeadings) {
          // (the notes beside the text, and below their paragraphs on a phone)
          for (const width of [1400, 390]) {
            const wrong = await chrome.withPage(pathToFileURL(file).href, { javascript: false, width },
              at => at.evaluate(smallLeading(smallLeadings[doc.name])));
            for (const [what, got, want] of wrong) problems.push(`${name} at ${width}px: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in thankMarks) {
          for (const [what, got, want] of await page.evaluate(thankMark(thankMarks[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in markedFaces) {
          for (const [word, got, want] of await page.evaluate(markedFace(markedFaces[doc.name]))) {
            problems.push(`${name}: "${word}": ${got}, not ${want}`);
          }
        }
        if (doc.name in thankColors) {
          for (const [what, got, want] of await page.evaluate(thankColor(thankColors[doc.name]))) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (file !== typeset) {
          // the theme button needs tex8web-page.js, which is not running
          if (await page.evaluate(`document.querySelector('.tex8web-theme').checkVisibility()`)) {
            problems.push(`${html}: the theme button shown with JavaScript off`);
          }
          const under = await page.evaluate(spaced);
          ran.spaced += under.checked;
          for (const [id, gap, want] of under.wrong) problems.push(`${html}: #${id}: what follows it ${gap}px below, not ${want}px`);
          if (doc.name in headGaps) {
            for (const [id, what] of await page.evaluate(headGap(headGaps[doc.name]))) problems.push(`${html}: #${id}: ${what}`);
          }
          if (doc.name in tocParts) {
            const [skip, count] = tocParts[doc.name];
            const parts = await page.evaluate(partEntries(skip));
            if (parts.checked !== count) problems.push(`${html}: ${parts.checked} part entries in the table of contents, not ${count}`);
            for (const [title, what] of parts.wrong) problems.push(`${html}: the entry "${title}": ${what}`);
          }
          const tables = await page.evaluate(tablesSpaced);
          ran.tablesSpaced += tables.checked;
          for (const [id, gap, want] of tables.wrong) problems.push(`${html}: #${id}: ${gap} above it, not ${want} as above a paragraph`);
          const blocks = await page.evaluate(blocksSpaced);
          ran.blocksSpaced += blocks.checked;
          for (const [text, got, want] of blocks.wrong) problems.push(`${html}: "${text}": ${got} above it, not ${want} as above a list`);
          const rests = await page.evaluate(filled);
          ran.filled += rests.checked;
          for (const [name, what] of rests.wrong) problems.push(`${html}: the \\hfill before "${name}": ${what}`);
          const algorithm = await page.evaluate(algorithms);
          ran.algorithms += algorithm.checked;
          for (const [id, what] of algorithm.wrong) problems.push(`${html}: algorithm #${id}: ${what}`);
          const labels = await page.evaluate(labeled);
          ran.labeled += labels.checked;
          for (const [text, what] of labels.wrong) problems.push(`${html}: the item "${text}": ${what}`);
          // (in a page of its own: after its probes in a line are removed,
          // Chrome 158 can draw the line's text 1px off from a page not
          // changed, which the screens below would show)
          const tied = await chrome.withPage(pathToFileURL(file).href, { javascript: false, height: screen }, at => at.evaluate(ties));
          ran.ties += tied.checked;
          for (const [text, what] of tied.wrong) problems.push(`${html}: the tie in "${text}": ${what}`);
          for (const width of [1400, 390]) {
            const runs = await chrome.withPage(pathToFileURL(file).href, { javascript: false, width, height: screen }, at => at.evaluate(lastWords));
            ran.lastWords += runs.checked;
            for (const [text, what] of runs.wrong) problems.push(`${html} at ${width}px: the run ending "${text}": ${what}`);
          }
          const symbols = await page.evaluate(symbolFaces);
          ran.symbolFaces += symbols.checked;
          for (const [font, got, want] of symbols.wrong) problems.push(`${html}: the TS1 symbol of .${font}: ${got}, not ${want}`);
          if (doc.name in laps) {
            const boxes = await page.evaluate(lapped);
            if (boxes.checked !== laps[doc.name]) problems.push(`${html}: ${boxes.checked} boxes of \\lefteqn, not ${laps[doc.name]}`);
            for (const [text, what] of boxes.wrong) problems.push(`${html}: the \\lefteqn "${text}": ${what}`);
          }
          if (doc.name in hangs) problems.push(...await hanging(page, doc, html));
          if (doc.name in decimals) {
            const columns = await page.evaluate(separated);
            if (columns.checked !== decimals[doc.name]) problems.push(`${html}: ${columns.checked} columns of numbers, not ${decimals[doc.name]}`);
            for (const [name, what] of columns.wrong) problems.push(`${html}: the table "${name}": ${what}`);
          }
          if (doc.name in pdfPageCounts) {
            const pages = await page.evaluate(pdfPagesStacked);
            if (pages.checked !== pdfPageCounts[doc.name]) problems.push(`${html}: ${pages.checked} pages included with pdfpages, not ${pdfPageCounts[doc.name]}`);
            for (const [name, what] of pages.wrong) problems.push(`${html}: the included page ${name}: ${what}`);
            const phone = await chrome.withPage(pathToFileURL(file).href, { javascript: false, width: 390 }, at => at.evaluate(pdfPagesStacked));
            for (const [name, what] of phone.wrong) problems.push(`${html} at 390px: the included page ${name}: ${what}`);
            for (const width of [undefined, 390]) {
              const reserved = await chrome.withPage(pathToFileURL(file).href, { javascript: false, ...width && { width } }, at => at.evaluate(pdfPagesReserved));
              if (!reserved.checked) problems.push(`${html}: no page of pdfpages loads lazily`);
              for (const [name, before, after] of reserved.wrong) problems.push(`${html}${width ? ` at ${width}px` : ''}: the included page ${name}: ${before}px tall before it loads, not ${after}px`);
            }
          }
          if (doc.name in centers) {
            const pictures = await page.evaluate(centered);
            if (`${pictures.checked}` !== `${centers[doc.name]}`) problems.push(`${html}: ${pictures.checked} pictures in display math and marks after them, not ${centers[doc.name]}`);
            for (const [name, what] of pictures.wrong) problems.push(`${html}: the display picture ${name}: ${what}`);
            // and at a phone's width, where a picture may fill the column
            const phone = await chrome.withPage(pathToFileURL(file).href, { javascript: false, width: 390 }, at => at.evaluate(centered));
            for (const [name, what] of phone.wrong) problems.push(`${html} at 390px: the display picture ${name}: ${what}`);
            // a link to a numbered picture goes to the anchor before its
            // display: the picture is below the top of the window, and
            // highlighted as a target, also in dark mode, where a TikZ
            // picture shows its dark copy
            // (or at the end of the paragraph before, after a blank line)
            const anchors = await page.evaluate(`[...document.querySelectorAll('.mathjax-block:has(> img)')]
              .map(block => block.previousElementSibling)
              .flatMap(a => a?.matches('p') ? [...a.querySelectorAll(':scope > a.tex8web-eq-anchor-end[id]')] : [a])
              .filter(a => a?.matches('a.tex8web-eq-anchor[id], a.tex8web-eq-anchor-end[id]')).map(a => a.id)`);
            if (!anchors.length) problems.push(`${html}: no anchor before a numbered picture`);
            for (const id of anchors) {
              const seen = await chrome.withPage(`${pathToFileURL(file).href}#${id}`, { javascript: false, colorScheme: 'dark' }, at => at.evaluate(`(() => {
                const anchor = document.getElementById(${JSON.stringify(id)});
                const block = (anchor.matches('.tex8web-eq-anchor-end') ? anchor.parentElement : anchor).nextElementSibling;
                const img = block.querySelector(':scope > img');
                return [...img.getBoundingClientRect().top < 0 ? ['above the window'] : [],
                  ...getComputedStyle(block).backgroundColor === 'rgba(0, 0, 0, 0)' ? ['not highlighted'] : [],
                  ...getComputedStyle(img).backgroundColor !== 'rgba(0, 0, 0, 0)' && getComputedStyle(img).filter !== 'none' ? ['highlighted under its filter'] : []];
              })()`));
              for (const what of seen) problems.push(`${html}: the picture linked as #${id}: ${what}`);
            }
          }
          if (verbatimFamilies[doc.name]) {
            const literals = await page.evaluate(verbatimFonts(verbatimFamilies[doc.name], doc.name));
            for (const [marker, what] of literals) problems.push(`${html}: literal ${marker}: ${what}`);
          }
          const entries = tocFonts[doc.name] && await page.evaluate(entryFonts);
          for (const [level, want] of Object.entries(tocFonts[doc.name] ?? {})) {
            for (const [key, value] of Object.entries(want)) {
              const got = entries[level]?.[key];
              if (!(value instanceof RegExp ? value.test(got) : got === value)) {
                problems.push(`${html}: .${level} ${key} is ${got}, not ${value}`);
              }
            }
          }
        }
        // (a screenshot, after the checks that read the page)
        if (doc.name in ruleBars) {
          for (const [what, got, want] of await ruleBar(page, ruleBars[doc.name])) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in largeRuleBars) {
          for (const [what, got, want] of await largeRuleBar(page, largeRuleBars[doc.name])) {
            problems.push(`${name}: at ${largeRuleBars[doc.name][0]}px: ${what}: ${got}, not ${want}`);
          }
        }
        if (doc.name in filledRules) {
          for (const [what, got, want] of await filledRule(page, filledRules[doc.name])) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        for (const [width, colorScheme, want] of filledRulesAt[doc.name] ?? []) {
          const wrong = await chrome.withPage(pathToFileURL(file).href, { javascript: false, width, colorScheme }, at => filledRule(at, want));
          for (const [what, got, want] of wrong) problems.push(`${name}: at ${width}px in ${colorScheme} mode: ${what}: ${got}, not ${want}`);
        }
        for (const [text, want, content = want] of filledBoxes[doc.name] ?? []) {
          const [got, inside] = await page.evaluate(filledBox(text)) ?? [];
          if (got == null || Math.abs(got - want) > 0.15) problems.push(`${name}: the box after "${text}": ${got?.toFixed(3)}em wide, not ${want}em`);
          if (inside == null || Math.abs(inside - content) > 0.15) problems.push(`${name}: the content of the box after "${text}": ${inside?.toFixed(3)}em wide, not ${content}em`);
        }
        for (const [text, width, first = null, last = null] of leaderRows[doc.name] ?? []) {
          const got = await page.evaluate(leaderRow(text));
          const ends = first === null || (Math.abs(got?.[1] - first) <= 0.5 && Math.abs(got?.[2] - last) <= 0.5);
          if (!got || Math.abs(got[0] - width) > 0.15 || !ends || got[3] !== 1 || got[4]) {
            problems.push(`${name}: the row after "${text}": ${got ? `${got[0].toFixed(3)}em wide, from ${got[1].toFixed(3)}em to ${got[2].toFixed(3)}em, on ${got[3]} lines${got[4] ? ', drawn past its box' : ''}` : 'not found'}, not ${width}em wide${first === null ? '' : `, from ${first}em to ${last}em`}, on one line`);
          }
          const narrow = await chrome.withPage(pathToFileURL(file).href, { javascript: false, width: 390 }, at => at.evaluate(leaderRow(text)));
          if (narrow?.[3] !== 1) problems.push(`${name}: at 390px: the row after "${text}" on ${narrow?.[3] ?? 'no'} lines, not one`);
        }
        if (doc.name in filledBoxes) {
          for (const what of await page.evaluate(filledFit)) problems.push(`${name}: ${what}`);
          const wrong = await chrome.withPage(pathToFileURL(file).href, { javascript: false, width: 390 }, at => at.evaluate(filledFit));
          for (const what of wrong) problems.push(`${name}: at 390px: ${what}`);
        }
        if (doc.name in builtDelimiters) {
          for (const [what, got, want] of await builtDelimiter(page, builtDelimiters[doc.name])) {
            problems.push(`${name}: ${what}: ${got}, not ${want}`);
          }
        }
        return page.screens();
      }));
    }
    const [a, b] = shots;
    if (a.length !== b.length) problems.push(`${html}: ${a.length} screens in the browser, ${b.length} prerendered`);
    const differing = [];
    a.forEach((shot, i) => {
      if (shot === b[i]) return;
      differing.push(i);
      mkdirSync(visual, { recursive: true });
      const name = `${html.replace(/\.html$/, '')}-${String(i).padStart(3, '0')}`;
      writeFileSync(join(visual, `${name}-browser.png`), Buffer.from(shot, 'base64'));
      if (b[i]) writeFileSync(join(visual, `${name}-prerendered.png`), Buffer.from(b[i], 'base64'));
    });
    if (differing.length) problems.push(`${html}: screens ${differing.join(', ')} of ${a.length} differ`);
    if (doc.name in laps) {
      for (const file of [typeset, join(pre, html)]) {
        const boxes = await chrome.withPage(pathToFileURL(file).href, { width: 390, height: 844 }, page => page.evaluate(lapped));
        if (boxes.checked !== laps[doc.name]) problems.push(`${relative(join(root, 'build'), file)}: at 390px, ${boxes.checked} boxes of \\lefteqn, not ${laps[doc.name]}`);
        for (const [text, what] of boxes.wrong) problems.push(`${relative(join(root, 'build'), file)}: at 390px, the \\lefteqn "${text}": ${what}`);
      }
    }
    if (doc.name in ruleScrolls) {
      for (const file of [typeset, join(pre, html)]) {
        const at = `${relative(join(root, 'build'), file)}: at 375px`;
        const boxes = await chrome.withPage(pathToFileURL(file).href, { width: 375, height: 844 }, page => page.evaluate(ruleScrolled));
        if (boxes.checked !== ruleScrolls[doc.name]) problems.push(`${at}, ${boxes.checked} boxes that scroll with rules, not ${ruleScrolls[doc.name]}`);
        for (const [n, what] of boxes.wrong) problems.push(`${at}, box ${n}: ${what}`);
      }
    }
    if (doc.name in decimals) {
      const columns = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width: 390, height: 844 },
        page => page.evaluate(separated));
      if (columns.checked !== decimals[doc.name]) problems.push(`${html}: at 390px, ${columns.checked} columns of numbers, not ${decimals[doc.name]}`);
      for (const [name, what] of columns.wrong) problems.push(`${html}: at 390px, the table "${name}": ${what}`);
    }
    if (doc.name in hangs) {
      problems.push(...await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width: 390, height: 844 },
        page => hanging(page, doc, `${html}: at 390px`)));
    }
    if (doc.name in darkPictures) {
      const seen = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, colorScheme: 'dark' },
        page => page.evaluate(darkSeen));
      const shown = seen.filter(([graphic, filter, copy, background]) => graphic && filter === 'none' && !copy && background === 'rgb(255, 255, 255)');
      const copied = seen.filter(([graphic, filter, copy]) => !graphic && filter === 'none' && copy);
      const [graphics, others] = darkPictures[doc.name];
      if (shown.length !== graphics || copied.length !== others) {
        problems.push(`${html}: in dark mode, ${shown.length} pictures with a graphic shown on white and ${copied.length} others shown as their dark copies, not ${graphics} and ${others}`);
      }
      const light = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, colorScheme: 'light' },
        page => page.evaluate(darkSeen));
      const plain = light.filter(([graphic, filter, , background]) => graphic && filter === 'none' && background === 'rgba(0, 0, 0, 0)');
      if (plain.length !== graphics) problems.push(`${html}: in light mode, ${plain.length} pictures with a graphic shown without a background, not ${graphics}`);
      const lightCopies = light.filter(([, , copy]) => copy).length;
      if (lightCopies) problems.push(`${html}: in light mode, ${lightCopies} pictures shown as their dark copies`);
      // the theme switch, without JavaScript, shows each mode's pictures as
      // the other mode does, also from a site's default theme (data-theme)
      for (const [colorScheme, theme, other, want] of [['light', '', 'dark', seen], ['dark', '', 'light', light],
          ['light', 'dark', 'light', light], ['dark', 'light', 'dark', seen]]) {
        const where = `${html}: in ${colorScheme} mode${theme ? ` with data-theme="${theme}"` : ''}`;
        const flipped = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, colorScheme },
          async page => {
            if (theme) await page.evaluate(`document.documentElement.dataset.theme = '${theme}'`);
            return await clickOn(page, '.tex8web-theme-switch') && {
              scheme: await page.evaluate('getComputedStyle(document.documentElement).colorScheme'),
              pictures: await page.evaluate(darkSeen) };
          });
        if (!flipped) {
          problems.push(`${where} without JavaScript, no theme switch`);
          continue;
        }
        if (flipped.scheme !== other) problems.push(`${where}, the theme switch sets the color scheme ${flipped.scheme}, not ${other}`);
        if (JSON.stringify(flipped.pictures) !== JSON.stringify(want)) {
          problems.push(`${where}, the theme switch does not show the pictures as in ${other} mode`);
        }
      }
      // (the dark copies, which the pages above loaded, out of the cache)
      const held = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, colorScheme: 'light' },
        async page => {
          await page.clearCache();
          return await page.evaluate(heldHeights);
        });
      if (held.length !== others) problems.push(`${html}: ${held.length} pictures measured as dark mode starts, not ${others}`);
      for (const [src, before, after] of held) {
        if (Math.abs(after - before) > 0.5) problems.push(`${html}: ${src} ${after.toFixed(1)}px high as dark mode starts, not ${before.toFixed(1)}px`);
      }
    }
    if (doc.name in itemCenters) {
      for (const width of [undefined, 390]) {
        const seen = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, ...width && { width } },
          page => page.evaluate(itemCentered));
        if (seen.length !== itemCenters[doc.name]) problems.push(`${html}: ${seen.length} display pictures in list items, not ${itemCenters[doc.name]}`);
        for (const [name, off, narrowed] of seen) {
          if (Math.abs(off) > 0.5) problems.push(`${html}${width ? ` at ${width}px` : ''}: the display picture ${name}: its center ${off.toFixed(1)}px from its item's text`);
          if (!width && narrowed > 0.5) problems.push(`${html}: the display picture ${name}: ${narrowed.toFixed(1)}px narrower than its style sets it`);
        }
      }
    }
    if (doc.name in darkHues) {
      const { words, lines } = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, colorScheme: 'dark' },
        async page => {
          const { x, top, height, words } = await page.evaluate(darkWords);
          return { words, lines: runs(decode(Buffer.from(await page.screenshot(top, height), 'base64')), x) };
        });
      const want = darkHues[doc.name];
      if (words.length !== want || lines.length !== want) problems.push(`${html}: in dark mode, ${words.length} colored words and ${lines.length} lines in a picture, not ${want}`);
      for (const [i, [word, , color]] of words.entries()) {
        if (!lines[i]) break;
        const off = Math.abs(oklch(lines[i])[2] - oklch(color)[2]), degrees = Math.min(off, 360 - off);
        if (degrees >= 30) problems.push(`${html}: in dark mode, a picture's line and the word "${word}": ${Math.round(degrees)} degrees apart in hue`);
      }
      const n = darkLines[doc.name], [word, light] = words[n] ?? [], line = lines[n];
      if (line) {
        const [l] = oklch(line), [l0] = oklch(light.slice(1).match(/../g).map(hex => parseInt(hex, 16)));
        const rule = Math.max(l0, 1 - l0, 0.75);
        if (!(Math.abs(l - rule) <= 0.02 && l > oklch(darkBackground)[0])) {
          problems.push(`${html}: in dark mode, the line of "${word}" has the lightness ${l.toFixed(3)}, not ${rule.toFixed(3)}`);
        }
      }
    }
    if (doc.name in darkFills) {
      const wrong = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, colorScheme: 'dark' }, async page => {
        const boxes = await page.evaluate(`[...document.images].filter(img => /\\d+x\\.svg$/.test(img.getAttribute('src')))
          .map(img => { const box = img.getBoundingClientRect(); return [box.left, box.top + scrollY, box.width, box.height]; })`);
        const wrong = [];
        for (const [name, n, fx, fy, want = darkBackground] of darkFills[doc.name]) {
          const [left, top, width, height] = boxes[n] ?? [];
          if (left === undefined) {
            wrong.push(`no picture ${n} for ${name}`);
            continue;
          }
          const shot = decode(Buffer.from(await page.screenshot(Math.floor(top + fy * height), 1), 'base64'));
          const at = Math.floor(left + fx * width) * shot.channels;
          const pixel = [...shot.rows.subarray(at, at + 3)];
          if (want === 'text') {
            const luminance = rgb => rgb.map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
              .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
            const contrast = (luminance(darkText) + 0.05) / (luminance(pixel) + 0.05);
            if (!(contrast >= 4.5 && contrast <= 7)) wrong.push(`the text's contrast on ${name}, rgb(${pixel.join(', ')}), is ${contrast.toFixed(1)}:1, not 4.5:1 to 7:1`);
          } else if (want === 'shade') {
            const [l] = oklch(pixel), l0 = oklch(darkBackground)[0];
            if (!(l >= l0 + 0.08)) wrong.push(`the pixel inside ${name} is rgb(${pixel.join(', ')}), of lightness ${l.toFixed(3)}, not 0.08 above the background's, ${l0.toFixed(3)}`);
          } else if (typeof want === 'number') {
            const [l] = oklch(pixel);
            if (Math.abs(l - want) > 0.02) wrong.push(`the pixel inside ${name} is rgb(${pixel.join(', ')}), of lightness ${l.toFixed(3)}, not ${want}`);
          } else if (pixel.join() !== want.join()) wrong.push(`the pixel inside ${name} is rgb(${pixel.join(', ')}), not rgb(${want.join(', ')})`);
        }
        return wrong;
      });
      for (const what of wrong) problems.push(`${html}: in dark mode, ${what}`);
    }
    if (doc.name in graphicsKept) {
      const url = pathToFileURL(join(pre, html)).href;
      const pictures = await chrome.withPage(url, { javascript: false, colorScheme: 'dark' }, page => page.evaluate(copiedGraphics));
      const places = [];
      await chrome.withPage('about:blank', { javascript: false }, async page => {
        for (const [src] of pictures) {
          const svg = readFileSync(join(pre, src), 'utf8').replace(/^<\?xml[^>]*>/, '');
          places.push(svg.includes('<image ') ? await page.evaluate(graphicPlaces(svg)) : []);
        }
      });
      // (each graphic's pixels, 2px inside its edges, in a color scheme)
      const pixels = colorScheme => chrome.withPage(url, { javascript: false, colorScheme }, async page => {
        const seen = [];
        for (const [i, [, left, top, width, height]] of pictures.entries()) {
          for (const [x0, y0, x1, y1] of places[i]) {
            const [from, to] = [Math.ceil(top + y0 * height) + 2, Math.floor(top + y1 * height) - 2];
            const [x, right] = [Math.ceil(left + x0 * width) + 2, Math.floor(left + x1 * width) - 2];
            if (to <= from || right <= x) continue;
            const shot = decode(Buffer.from(await page.screenshot(from, to - from), 'base64'));
            const kept = [];
            for (let row = 0; row < to - from; row++) kept.push(shot.rows.subarray((row * shot.width + x) * shot.channels, (row * shot.width + right) * shot.channels).join());
            seen.push([i, kept.join(';')]);
          }
        }
        return seen;
      });
      const [light, dark] = [await pixels('light'), await pixels('dark')];
      const checked = new Set(dark.map(([i]) => i)).size;
      if (checked !== graphicsKept[doc.name]) problems.push(`${html}: in dark mode, ${checked} pictures with a graphic shown as their dark copies, not ${graphicsKept[doc.name]}`);
      for (const [n, [i, kept]] of dark.entries()) {
        if (kept !== light[n]?.[1]) problems.push(`${html}: in dark mode, the graphic in ${pictures[i][0]} differs from light mode`);
      }
    }
    if (doc.name in graphicsInside) {
      const srcs = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false },
        page => page.evaluate(`[...new Set([...document.images].map(img => img.getAttribute('src')).filter(src => /\\d+x\\.svg$/.test(src)))]`));
      let checked = 0;
      await chrome.withPage('about:blank', { javascript: false }, async page => {
        for (const src of srcs) {
          const svg = readFileSync(join(pre, src), 'utf8').replace(/^<\?xml[^>]*>/, '');
          const outside = await page.evaluate(graphicOutside(svg));
          checked += outside.length;
          if (outside.some(Boolean)) problems.push(`${src}: a graphic outside its picture`);
        }
      });
      if (checked !== graphicsInside[doc.name]) problems.push(`${html}: ${checked} graphics not clipped in the pictures, not ${graphicsInside[doc.name]}`);
    }
    if (doc.name in clipHoles) {
      const want = clipHoles[doc.name];
      const srcs = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false },
        page => page.evaluate(`[...document.images].map(img => img.getAttribute('src')).filter(src => /\\d+x\\.svg$/.test(src))`));
      if (srcs.length !== want.length) problems.push(`${html}: ${srcs.length} pictures with holes, not ${want.length}`);
      await chrome.withPage('about:blank', { javascript: false, width: 1000 }, async page => {
        for (const [n, src] of srcs.entries()) {
          const height = await page.evaluate(clipHoleSvg(readFileSync(join(pre, src), 'utf8').replace(/^<\?xml[^>]*>/, '')));
          const { width, channels, rows } = decode(Buffer.from(await page.screenshot(0, Math.ceil(height)), 'base64'));
          const px = cm => Math.round(cm / 5 * width);
          for (const [x, y, shows] of want[n]) {
            let blue = 0;
            for (let row = px(3 - y - 0.08); row < px(3 - y + 0.08); row++) {
              for (let col = px(x + 1 - 0.08); col < px(x + 1 + 0.08); col++) {
                const [r, g, b] = rows.subarray((row * width + col) * channels);
                if (b - Math.max(r, g) >= 64) blue++;
              }
            }
            if (shows !== blue > 0) problems.push(`${src}: ${shows ? 'no blue' : `${blue} blue pixels`} at (${x}, ${y})`);
          }
        }
      });
    }
    for (const [width, [wide, claps]] of Object.entries(wideBlocks[doc.name] ?? {})) {
      const blocks = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width: Number(width) },
        page => page.evaluate(scrollers));
      const [count, shownWide, shownClaps] = blocks.checked;
      if (shownWide !== wide) problems.push(`${html}: at ${width}px, ${shownWide} of ${count} blocks wider than the column, not ${wide}`);
      if (shownClaps !== claps) problems.push(`${html}: at ${width}px, ${shownClaps} claps of zero width in a display, not ${claps}`);
      for (const [n, name, what] of blocks.wrong) problems.push(`${html}: at ${width}px, block ${n} ("${name}"): ${what}`);
    }
    if (doc.name in abstractTitles) {
      const wants = abstractTitles[doc.name];
      const titles = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width: 1400 },
        page => page.evaluate(abstractTitle(wants)));
      if (titles.checked !== wants.glue.length) problems.push(`${html}: ${titles.checked} abstract headings, not ${wants.glue.length}`);
      for (const [n, what] of titles.wrong) problems.push(`${html}: abstract ${n}: ${what}`);
    }
    if (doc.name in abstractIndents) {
      const { count, bare = 0, ...widths } = abstractIndents[doc.name];
      for (const [key, sides] of Object.entries(widths)) {
        const [width, media] = key.split(' ');
        const where = `${width}px${media ? ' ' + media : ''}`;
        const { size, bare: shownBare, paras } = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width: Number(width) },
          async page => { if (media) await page.media(media); return page.evaluate(abstractIndent); });
        if (paras.length !== count) problems.push(`${html}: at ${where}, ${paras.length} paragraphs of abstracts, not ${count}`);
        if (shownBare !== bare) problems.push(`${html}: at ${where}, ${shownBare} abstracts with no paragraph, not ${bare}`);
        const wants = Array.isArray(sides) ? sides : [sides, sides];
        for (const [text, box, ...got] of paras) {
          wants.forEach((want, i) => {
            const px = typeof want === 'number' ? want * box : parseFloat(want) * size;
            if (Math.abs(got[i] - px) > 0.5) {
              problems.push(`${html}: at ${where}, the abstract's "${text}": ${['left', 'right'][i]} indent ${got[i].toFixed(1)}px, not ${px.toFixed(1)}px (${typeof want === 'number' ? `${want} of the ${box.toFixed(1)}px abstract` : want})`);
            }
          });
        }
      }
    }
    if (doc.name in subfloatRows) {
      const rows = subfloatRows[doc.name], wideFirsts = {};
      for (const [width, javascript, media] of [[1400, false], [390, false], [1400, true], [390, true], [740, false, 'print']]) {
        const laid = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript, width },
          async page => {
            if (media) await page.media(media);
            const laid = await page.evaluate(`${subfloatLayout}(${JSON.stringify([subfloatCases[doc.name], rows[media ? 1400 : width], subfloatRefs[doc.name], subfloatLevels[doc.name] ?? []]).slice(1, -1)})`);
            return media ? laid : { ...laid, taps: await page.evaluate(subfloatTaps) };
          });
        const where = `${width}px${media ? ' ' + media : ''}, JavaScript ${javascript ? 'on' : 'off'}`;
        for (const [name, hit] of laid.taps ?? []) problems.push(`${html}: at ${where}, the link ${name} in a figure: a tap finds ${hit}, not the link`);
        if (laid.checked !== subfloatCases[doc.name].length) problems.push(`${html}: at ${where}, ${laid.checked} subfloats, not ${subfloatCases[doc.name].length}`);
        for (const [name, what] of laid.wrong) problems.push(`${html}: at ${where}, the subfloat ${name}: ${what}`);
        if (width === 1400 && !media) wideFirsts[javascript] = laid.firsts;
        if (width === 390) {
          for (const [name, count, top] of laid.firsts) {
            const wide = wideFirsts[javascript].find(([other, n]) => other === name && n === count);
            if (wide && Math.abs(top - wide[2]) > 0.5) problems.push(`${html}: at ${where}, the subfloat ${name}: its row starts ${top.toFixed(1)}px below its figure's top, not ${wide[2].toFixed(1)}px as at 1400px`);
          }
        }
      }
    }
    for (const [width, want] of Object.entries(chemLines[doc.name] ?? {})) {
      for (const javascript of [true, false]) {
        const { checked, wrong } = await chrome.withPage(pathToFileURL(join(pre, html)).href, { width: Number(width), height: 844, javascript },
          page => page.evaluate(chemFormulas(want, javascript)));
        const where = `${html}: at ${width}px${javascript ? '' : ' without JavaScript'}`;
        if (!checked) problems.push(`${where}, no inline formulas`);
        for (const [speech, what] of wrong) problems.push(`${where}, "${speech}": ${what}`);
      }
    }
    // typeset in the browser on a phone, with ui/lazy typesetting the math
    // as the page is scrolled to its end: each formula typeset
    if (chemLines[doc.name]) {
      const { left, all } = await chrome.withPage(pathToFileURL(join(browser, html)).href, { width: 390, height: 844 },
        page => page.evaluate(lazyScrolled));
      if (!all) problems.push(`${html}: typeset in the browser, no inline formulas`);
      if (left) problems.push(`${html}: typeset in the browser at 390px, ${left} of ${all} formulas not typeset after scrolling to the end`);
      // and with speech chosen in MathJax's menu, the arrow keys on the
      // formula whose part scrolls farthest select its pieces in turn, and
      // the part scrolls to show the selected one
      const explored = await chrome.withPage(pathToFileURL(join(browser, html)).href, { width: 390, height: 844, before: speechChosen },
        async page => {
          await page.evaluate(lazyScrolled);
          const start = await page.evaluate(explorerStart);
          if (start) return start;
          await page.press('ArrowDown', 40);
          for (let i = 0; i < 60; i++) {
            await new Promise(resolve => setTimeout(resolve, 100));
            const { part, inside, wide } = await page.evaluate(explorerState);
            if (part > 0 && inside && !wide) return null;
            if (inside === false && !wide) return `a selected piece outside its part, scrolled ${part}px`;
            if (wide) await page.press('ArrowDown', 40);
            else await page.press('ArrowRight', 39);
          }
          return 'no part scrolled after 60 arrow keys';
        });
      if (explored) problems.push(`${html}: typeset in the browser at 390px with speech chosen in the menu, ${explored}`);
      // and so with SVG chosen in MathJax's menu
      const svg = await chrome.withPage(pathToFileURL(join(browser, html)).href, { width: 390, height: 844, before: svgChosen },
        page => page.evaluate(`${lazyScrolled}.then(({ left, all }) => ({ left, all,
          svg: document.querySelectorAll('mjx-container[jax="SVG"]').length }))`));
      if (!svg.svg || svg.svg !== svg.all) problems.push(`${html}: typeset in the browser as SVG, ${svg.svg} of ${svg.all} formulas in SVG`);
      if (svg.left) problems.push(`${html}: typeset in the browser as SVG at 390px, ${svg.left} of ${svg.all} formulas not typeset after scrolling to the end`);
    }
    if (doc.name in svgBoxes) {
      const wrong = await chrome.withPage(pathToFileURL(join(browser, html)).href, { before: svgChosen },
        page => page.evaluate(svgBox(svgBoxes[doc.name])));
      for (const [what, got, want] of wrong) problems.push(`${html}: typeset in the browser as SVG, ${what}: ${got}, not ${want}`);
    }
    if (doc.name in forcedColors) {
      problems.push(...(await forcedColored(chrome, join(pre, html), doc)).map(p => `${html}: ${p}`));
    }
    if (scriptless.has(doc.name)) {
      for (const what of await controlsWithout(chrome, pathToFileURL(join(pre, html)).href)) problems.push(`${html}: ${what}`);
    }
    if (doc.name in drawerCut) {
      const { cut, wrong } = await chrome.withPage(pathToFileURL(join(pre, html)).href, { width: 390, height: 844 },
        page => page.evaluate(drawerFormulas));
      if (cut !== drawerCut[doc.name]) problems.push(`${html}: at 390px, ${cut} formulas cut in the opened drawer, not ${drawerCut[doc.name]}`);
      for (const what of wrong) problems.push(`${html}: at 390px in the opened drawer, ${what}`);
    }
    if (doc.name in copies) {
      const want = copies[doc.name];
      const { headings, results, wrong } = await chrome.withPage(pathToFileURL(join(pre, html)).href, { width: 390, height: 844 },
        page => page.evaluate(copiedFormulas(want.word)));
      if (headings !== want.headings) problems.push(`${html}: at 390px, ${headings} headings with a formula too wide for the column, not ${want.headings}`);
      if (results !== want.results) problems.push(`${html}: at 390px, ${results} formulas in the search results for "${want.word}", not ${want.results}`);
      for (const what of wrong) problems.push(`${html}: at 390px, ${what}`);
    }
    for (const [at, want] of Object.entries(multicolColumns[doc.name] ?? {})) {
      const [width, media] = at.split(' ');
      const where = `${width}px${media ? ' ' + media : ''}`;
      const set = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width: Number(width) },
        async page => { if (media) await page.media(media); return page.evaluate(multicolSet(want)); });
      if (set.counts.join() !== want.join()) problems.push(`${html}: at ${where}, multicols blocks in ${set.counts.join(', ')} columns, not ${want.join(', ')}`);
      for (const [n, name, what] of set.wrong) problems.push(`${html}: at ${where}, multicols block ${n} ("${name}"): ${what}`);
    }
    if (multicolColumns[doc.name]?.[1400]) {
      const want = multicolColumns[doc.name][1400];
      const { em, hrefs } = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width: 1400 },
        page => page.evaluate(multicolEm));
      const phone = multicolPhone(hrefs);
      if (!phone) problems.push(`${html}: no rule for multicols blocks on a phone`);
      else {
        const width = Math.ceil(phone * em);
        const set = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width },
          page => page.evaluate(`${multicolScrollbar}; ${multicolSet(want)}`));
        if (set.counts.join() !== want.join()) problems.push(`${html}: at ${width}px with a scrollbar, multicols blocks in ${set.counts.join(', ')} columns, not ${want.join(', ')}`);
        for (const [n, name, what] of set.wrong) problems.push(`${html}: at ${width}px with a scrollbar, multicols block ${n} ("${name}"): ${what}`);
      }
    }
    if (doc.name in cellWraps) {
      const { cells, specs } = cellWraps[doc.name];
      for (const [width, media] of [[1400], [390], [740, 'print']]) {
        const found = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width },
          async page => { if (media) await page.media(media); return page.evaluate(`${cellLines}(${JSON.stringify(specs)})`); });
        const where = `${width}px${media ? ' ' + media : ''}`;
        if (found.checked !== cells) problems.push(`${html}: at ${where}, ${found.checked} table cells with text, not ${cells}`);
        for (const [name, what] of found.wrong) problems.push(`${html}: at ${where}, the cell "${name}": ${what}`);
      }
    }
    if (doc.name in chapterHeads) {
      for (const [width, media] of [[1400], [1000], [390], [740, 'print']]) {
        const heads = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width },
          async page => { if (media) await page.media(media); return page.evaluate(chapterGaps); });
        const where = `${width}px${media ? ' ' + media : ''}`;
        if (heads.checked !== chapterHeads[doc.name]) problems.push(`${html}: at ${where}, ${heads.checked} part and chapter headings, not ${chapterHeads[doc.name]}`);
        for (const [id, what] of heads.wrong) problems.push(`${html}: at ${where}, the heading #${id}: ${what}`);
      }
      const landed = await chrome.withPage(pathToFileURL(join(pre, html)).href, { width: 1400 },
        page => page.evaluate(chapterLanding));
      for (const [id, what] of landed) problems.push(`${html}: at 1400px, the heading #${id}: ${what}`);
    }
    if (doc.name in descLabels) {
      const labels = await chrome.withPage(pathToFileURL(join(pre, html)).href, { width: 1400 },
        page => page.evaluate(descLabeled));
      const [count, notes, floats] = labels.checked, [wantCount, wantNotes, wantFloats] = descLabels[doc.name];
      if (count !== wantCount) problems.push(`${html}: ${count} description labels, not ${wantCount}`);
      if (notes !== wantNotes) problems.push(`${html}: ${notes} footnotes beside the text, not ${wantNotes}`);
      if (floats !== wantFloats) problems.push(`${html}: ${floats} floats after an \\hfill or of a QED box, not ${wantFloats}`);
      for (const [name, what] of labels.wrong) problems.push(`${html}: at 1400px, "${name}": ${what}`);
    }
    for (const check of [printed, fits]) {
      problems.push(...(await check(chrome, join(pre, html))).map(p => `${html}: ${p}`));
    }
    if (/^test-verbatim-font-review(?:-courier|-lmodern)?$/.test(doc.name)) {
      const family = { 'test-verbatim-font-review-courier': 'TeX Gyre Cursor',
        'test-verbatim-font-review-lmodern': 'Latin Modern Mono' }[doc.name] ?? null;
      problems.push(...(await reviewLiterals(chrome, join(pre, html), family)).map(p => `${html}: ${p}`));
    }
    if (doc.name === 'test-verbatim-font-other') {
      const pitch = await chrome.withPage(pathToFileURL(join(pre, html)).href,
        { width: 1600, javascript: false }, page => page.evaluate(fallbackPitch));
      problems.push(...pitch.map(p => `${html}: ${p}`));
      const numbers = await chrome.withPage(pathToFileURL(join(pre, html)).href,
        { width: 1600, javascript: false }, page => page.evaluate(moreverbNumbers));
      problems.push(...numbers.map(p => `${html}: ${p}`));
    }
    if (doc.name === 'test-verbatim-font-smallfont') {
      const pitch = await chrome.withPage(pathToFileURL(join(pre, html)).href,
        { width: 1600, javascript: false }, page => page.evaluate(smallPitch));
      problems.push(...pitch.map(p => `${html}: ${p}`));
    }
    if (doc.name === 'test-verbatim-font-moreverb-sizes') {
      const sized = await chrome.withPage(pathToFileURL(join(pre, html)).href,
        { width: 1600, javascript: false }, async page => [
          ...await page.evaluate(smallPitch), ...await page.evaluate(listingNumberSize)]);
      problems.push(...sized.map(p => `${html}: ${p}`));
    }
    if (doc.name === 'test-verbatim-font-moreverb-label-sans') {
      const family = await chrome.withPage(pathToFileURL(join(pre, html)).href, { width: 1600, javascript: false },
        page => page.evaluate(`getComputedStyle(document.querySelector('div.listing .tex8web-listing-label')).fontFamily`));
      if (!family.startsWith('"Latin Modern Sans"')) problems.push(`${html}: the listing label in ${family}, not the text's sans`);
    }
    if (doc.name === 'test-verbatim-font-moreverb-label') {
      const label = await chrome.withPage(pathToFileURL(join(pre, html)).href,
        { width: 1600, javascript: false }, async page => [
          ...await page.evaluate(smallPitch), ...await page.evaluate(listingLabelFonts)]);
      problems.push(...label.map(p => `${html}: ${p}`));
    }
    if (doc.name === 'test-verbatim-font-review-spacing') {
      const spacing = await chrome.withPage(pathToFileURL(join(pre, html)).href,
        { width: 390, javascript: false }, page => page.evaluate(moreverbSpaced));
      if (spacing.checked !== 11) problems.push(`${html}: expected eleven moreverb spacing boundaries, found ${spacing.checked}`);
      for (const [text, got, want] of spacing.wrong) {
        problems.push(`${html}: "${text}": ${got} above it, not ${want} as above a list`);
      }
    }
    if (doc.name.startsWith('test-verbatim-font-listings')) {
      const family = doc.name.endsWith('-courier') ? 'TeX Gyre Cursor' : 'Latin Modern Mono';
      problems.push(...(await listingFonts(chrome, join(pre, html), family)).map(p => `${html}: ${p}`));
    }
    if (doc.name.startsWith('test-listing-hmode')) {
      const boxed = await chrome.withPage(pathToFileURL(join(pre, html)).href, { width: 1600, javascript: false },
        page => page.evaluate(boxedListings));
      const want = paragraphListings[doc.name.replace(/-caption-hyperref$/, '-caption')];
      if (boxed.empty) problems.push(`${html}: ${boxed.empty} frames without their listing`);
      if (boxed.inParagraph.join('|') !== want.join('|')) problems.push(`${html}: the listings in paragraphs read '${boxed.inParagraph.join('|')}'`);
      if (doc.name.includes('-caption') && boxed.captions !== 2) problems.push(`${html}: ${boxed.captions} captions of boxed listings, not 2`);
      for (const caption of boxed.offFont) problems.push(`${html}: the caption '${caption}' is not in its paragraph's font`);
    }
    if (doc.name in listingScrolls) {
      const [scrolls, wraps, spaces] = listingScrolls[doc.name];
      for (const width of [1400, 390]) {
        const listings = await chrome.withPage(pathToFileURL(join(pre, html)).href, { javascript: false, width },
          page => page.evaluate(listingScroll(scrolls, wraps, spaces)));
        for (const [name, what] of listings) problems.push(`${html}: at ${width}px, the listing ${name}: ${what}`);
      }
    }
    if (doc.name === 'test-boxed-listings') {
      problems.push(...(await chrome.withPage(pathToFileURL(join(pre, html)).href, { width: 390, height: 844 },
        page => page.evaluate(boxedListingScroll))).map(p => `${html}: ${p}`));
      problems.push(...(await chrome.withPage(pathToFileURL(join(pre, html)).href, { width: 740, javascript: false },
        async page => { await page.media('print'); return page.evaluate(boxedListingPrint); })).map(p => `${html}: 740px print: ${p}`));
    }
    if (doc.name === 'test-colorbox-tabular') {
      for (const [width, media, want] of [[390, 'screen', 'alone|float|ruled|framed|framebox|nested|centered|centeredframe|inframe|panel|listed|theorem|italic|sans|typewriter|footnote'],
        [1400, 'screen', 'alone|float|framed|framebox|nested|centered|centeredframe|inframe|panel|listed|typewriter|footnote'], [740, 'print', '']]) {
        const { wide, problems: found } = await chrome.withPage(pathToFileURL(join(pre, html)).href, { width, javascript: false },
          async page => { await page.media(media); return page.evaluate(boxedTables(media)); });
        if (media === 'screen' && wide.join('|') !== want) problems.push(`${html}: ${width}px: the tables that scroll are '${wide.join('|')}', not '${want}'`);
        problems.push(...found.map(p => `${html}: ${width}px ${media}: ${p}`));
      }
      problems.push(...(await boxedTableFade(chrome, join(pre, html))).map(p => `${html}: ${p}`));
    }
    if (verbatimFamilies[doc.name] && !verbatimExtraCases[doc.name]) {
      problems.push(...(await literalOpeners(chrome, join(pre, html))).map(p => `${html}: ${p}`));
    }
    if (/^test-verbatim-font-moreverb(?:-courier|-tt)?$/.test(doc.name)) {
      const url = pathToFileURL(join(pre, html)).href, plain = doc.name === 'test-verbatim-font-moreverb';
      problems.push(...(await chrome.withPage(url, { width: 390, javascript: false }, async page => [
        ...await page.evaluate(literalBlockStarts),
        ...(plain ? await page.evaluate(listingWhitespace) : []),
        ...(plain ? await page.evaluate(tabColumns) : []),
        ...(doc.name.endsWith('-tt') ? await page.evaluate(typewriterListing) : []),
        ...(doc.name.endsWith('-tt') ? [] : await page.evaluate(listingNumbers)),
      ])).map(p => `${html}: ${p}`));
      if (!doc.name.endsWith('-tt')) {
        const lines = await chrome.withPage(url, { width: 1600, javascript: false }, page =>
          page.evaluate(listingLines(doc.name === 'test-verbatim-font-moreverb-courier')));
        problems.push(...lines.map(p => `${html}: ${p}`));
      }
      if (plain) {
        problems.push(...(await listingFades(chrome, join(pre, html))).map(p => `${html}: ${p}`));
        problems.push(...(await boxedLiterals(chrome, join(pre, html))).map(p => `${html}: ${p}`));
      }
    }
    if (doc.name === 'test-verbatim-font-kernel' ||
        (verbatimFamilies[doc.name] && !verbatimExtraCases[doc.name])) {
      const count = doc.name === 'test-verbatim-font-kernel' ? 1 : 2;
      problems.push(...(await inlineLiteralLines(chrome, join(pre, html), count)).map(p => `${html}: ${p}`));
    }
  }
  return { lines: [`${problems.length ? 'not ok' : 'ok'} - ${doc.name}`, ...problems.map(p => `    ${p}`)],
    failed: problems.length > 0 };
}

// One document at a time in Chrome: with several tabs at once, headless
// Chrome sometimes draws a garbled screen. Chrome starts after the builds,
// as Chrome holds a build slot, and a process that holds a slot while it
// waits for a build to take another can wait forever.
await building;
const chrome = await launch();
let failures = 0;
const waiting = new Map(docs.map(doc => [doc, built(doc).then(ok => [doc, ok])]));
while (waiting.size) {
  const [doc, ok] = await Promise.race(waiting.values());
  waiting.delete(doc);
  // an error fails the document, not the whole run
  const { lines, failed } = await compare(chrome, doc, ok)
    .catch(error => ({ lines: [`not ok - ${doc.name}`, `    ${error.message}`], failed: true }));
  console.log(lines.join('\n'));
  failures += failed ? 1 : 0;
}
// only with every document: a subset may lack what a check looks for, and
// a shard's counts are summed by --sum
if (shards) {
  mkdirSync(join(root, 'build/visual'), { recursive: true });
  writeFileSync(join(root, `build/visual/ran-${shard}.json`), JSON.stringify({ shard, of: shards, ran }));
}
const never = only.length || shards ? [] : unchecked(ran);
const stray = strayKeys(tocFonts).map(name => `no document ${name} for its contents' fonts`);
stray.push(...strayKeys(laps).map(name => `no document ${name} for its \\lefteqn boxes`));
stray.push(...strayKeys(modernFonts).map(name => `no document ${name} for its math font`));
stray.push(...strayKeys(mathGaps).map(name => `no document ${name} for its spaces in math`));
stray.push(...strayKeys(mathBoxes).map(name => `no document ${name} for its turned and scaled boxes in math`));
stray.push(...strayKeys(svgBoxes).map(name => `no document ${name} for its turned and scaled boxes in SVG`));
stray.push(...strayKeys(fracGaps).map(name => `no document ${name} for its spaces after fractions`));
stray.push(...strayKeys(everyFormulaGaps).map(name => `no document ${name} for its spaces in every formula`));
stray.push(...strayKeys(thinSpaceWidths).map(name => `no document ${name} for its thin spaces`));
stray.push(...strayKeys(hspaceWidths).map(name => `no document ${name} for its spaces between brackets`));
stray.push(...strayKeys(boxWidths).map(name => `no document ${name} for its boxes of no width`));
stray.push(...strayKeys(boxInks).map(name => `no document ${name} for the text in its boxes of no width`));
stray.push(...strayKeys(boxRules).map(name => `no document ${name} for the rules in its boxes of no width`));
stray.push(...strayKeys(mathPitches).map(name => `no document ${name} for its pitches in math`));
stray.push(...strayKeys(arrayRules).map(name => `no document ${name} for its rules in arrays`));
stray.push(...strayKeys(emptyRows).map(name => `no document ${name} for its empty table rows`));
stray.push(...strayKeys(ruleScrolls).map(name => `no document ${name} for its rules in boxes that scroll`));
stray.push(...strayKeys(mathSizes).map(name => `no document ${name} for its sizes in math`));
stray.push(...strayKeys(mathEnds).map(name => `no document ${name} for its ends of formulas`));
stray.push(...strayKeys(mathScripts).map(name => `no document ${name} for its scripts in math`));
stray.push(...strayKeys(dotRuns).map(name => `no document ${name} for its dots in math`));
stray.push(...strayKeys(mathInks).map(name => `no document ${name} for its glyphs' ink`));
stray.push(...strayKeys(smallLeadings).map(name => `no document ${name} for its small text`));
stray.push(...strayKeys(thankMarks).map(name => `no document ${name} for its \\thanks marks`));
stray.push(...strayKeys(markedFaces).map(name => `no document ${name} for the faces of its marker words`));
stray.push(...strayKeys(thankColors).map(name => `no document ${name} for the colors of its \\thanks marks`));
stray.push(...strayKeys(ruleBars).map(name => `no document ${name} for its bars of radicals and fractions`));
stray.push(...strayKeys(largeRuleBars).map(name => `no document ${name} for its bars at a large root size`));
stray.push(...strayKeys(filledRules).map(name => `no document ${name} for its rules of \\hrulefill`));
stray.push(...strayKeys(filledRulesAt).map(name => `no document ${name} for its rules of \\hrulefill in other windows`));
stray.push(...strayKeys(filledBoxes).map(name => `no document ${name} for its boxes of \\hrulefill`));
stray.push(...strayKeys(leaderRows).map(name => `no document ${name} for its rows of leaders`));
stray.push(...strayKeys(rowRuleTables).map(name => `no document ${name} for its rules in table rows`));
stray.push(...strayKeys(sameBars).map(name => `no document ${name} for its bars as thick as each other`));
stray.push(...strayKeys(builtDelimiters).map(name => `no document ${name} for its built delimiters`));
stray.push(...strayKeys(hangs).map(name => `no document ${name} for its lowered pictures`));
stray.push(...strayKeys(darkPictures).map(name => `no document ${name} for its pictures in dark mode`));
stray.push(...strayKeys(itemCenters).map(name => `no document ${name} for its pictures in list items`));
stray.push(...strayKeys(darkHues).map(name => `no document ${name} for its picture colors in dark mode`));
stray.push(...strayKeys(darkLines).map(name => `no document ${name} for its picture's line in dark mode`));
stray.push(...strayKeys(darkFills).map(name => `no document ${name} for its fills in dark mode`));
stray.push(...strayKeys(graphicsKept).map(name => `no document ${name} for its graphics in dark copies`));
stray.push(...strayKeys(graphicsInside).map(name => `no document ${name} for its graphics in pictures`));
stray.push(...strayKeys(clipHoles).map(name => `no document ${name} for its holes in pictures`));
stray.push(...strayKeys(wideBlocks).map(name => `no document ${name} for its wide blocks`));
stray.push(...strayKeys(abstractIndents).map(name => `no document ${name} for its abstracts' indents`));
stray.push(...strayKeys(abstractTitles).map(name => `no document ${name} for its abstracts' headings`));
stray.push(...strayKeys(listingScrolls).map(name => `no document ${name} for its listings' long lines`));
stray.push(...strayKeys(multicolColumns).map(name => `no document ${name} for its multicols blocks`));
stray.push(...strayKeys(cellWraps).map(name => `no document ${name} for its table cells`));
stray.push(...strayKeys(descLabels).map(name => `no document ${name} for its description labels`));
stray.push(...strayKeys(subfloatRows).map(name => `no document ${name} for its subfloats`));
stray.push(...strayKeys(chapterHeads).map(name => `no document ${name} for its part and chapter headings`));
stray.push(...strayKeys(forcedColors).map(name => `no document ${name} for its forced colors`));
for (const problem of [...never, ...stray]) console.log(`not ok - ${problem}`);
failures += never.length + stray.length;
const strayLiterals = strayKeys(verbatimFamilies);
for (const name of strayLiterals) console.log(`not ok - no document ${name} for its literal fonts`);
failures += strayLiterals.length;
chrome.close();
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
