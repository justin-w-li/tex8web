// npm run test:page: what the page script does that no screenshot shows,
// driven in headless Chrome on the fixtures that have each feature (see
// `checks` at the end). Each check fails if its fixture lacks the feature,
// and waits for a state the page reaches, not for a time. The checks start
// once the builds are done. The check site compares the screens of pages
// before and after tex8web --site.
//   node test/page.mjs [check names...]
import { cpSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, dirname, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, pool, root, run, select, testDir, workers } from './lib/build.mjs';
import { launch, until } from './lib/chrome.mjs';
import { decode } from './lib/png.mjs';

// the page's labels, which the checks look for
const labels = JSON.parse(readFileSync(join(root, 'js/labels.json'), 'utf8'));

// every animation and transition on the page finished
const finished = page => page.evaluate(
  'Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))).then(() => true)');

// the picture's place in the viewer (tex8web-page.js), and whether the
// viewer is open
const viewState = `(() => {
  const cover = document.querySelector('.tex8web-viewer'), img = cover.querySelector('img');
  const box = img.getBoundingClientRect(), plate = img.parentElement.getBoundingClientRect();
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return { open: cover.matches(':popover-open'), laid: Number(img.parentElement.style.getPropertyValue('--tex8web-zoom')), width: img.offsetWidth,
    at: [box.left, box.top], size: [box.width, box.height], plate: [plate.left, plate.top, plate.width, plate.height],
    view: [innerWidth, innerHeight], natural: img.naturalWidth, svg: /\\.svg$/i.test(img.getAttribute('src')),
    room: [innerWidth, innerHeight].map(n => n - 2 * Math.max(rem, 0.04 * Math.min(innerWidth, innerHeight)) - rem) };
})()`;

// the center of the first picture that opens the view, scrolled into view
const zoomableAt = `(() => {
  const img = document.querySelector('.tex8web-zoomable');
  if (!img) return null;
  img.scrollIntoView({ block: 'center' });
  const box = img.getBoundingClientRect();
  return [box.left + box.width / 2, box.top + box.height / 2];
})()`;

// The viewer by mouse: which pictures open it, and, on the first, that the
// picture fits the screen, that the wheel and a double-click zoom around the
// pointer (the double-click in one motion, paused at three points to measure
// it), that the picture is laid out again when the zoom stops, is dragged
// but not off the middle of the screen, and that the viewer closes
async function viewing(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, {}, async page => {
    const problems = [];
    const click = async (x, y, count = 1) => {
      await page.mouse('pressed', x, y, { clickCount: count });
      await page.mouse('released', x, y, { clickCount: count });
    };
    const state = () => page.evaluate(viewState);
    // where the plate should be, given where it would go: clamped so that
    // the picture still covers the middle of the screen
    const placed = (s, at) => at.map((a, i) => Math.min(s.view[i] / 2, Math.max(s.view[i] / 2 - s.plate[2 + i], a)));
    const off = (s, want) => Math.max(...want.slice(0, 2).map((w, i) => Math.abs(s.plate[i] - w)));
    // (a picture in a figure or display math opens the viewer; an icon in
    // the text, up to 1.5 times the font size tall, does not)
    const wrong = await page.evaluate(`[...document.querySelectorAll('img:not(.tex8web-viewer img, a img)')]
      .filter(img => img.closest('figure, .mathjax-block') ? !img.classList.contains('tex8web-zoomable')
        : img.classList.contains('tex8web-zoomable') && img.offsetHeight <= 1.5 * parseFloat(getComputedStyle(img).fontSize))
      .map(img => img.getAttribute('src'))`);
    if (wrong.length) problems.push(`opening the viewer or not, wrongly: ${wrong.join(', ')}`);
    const unnamed = await page.evaluate(`[...document.querySelectorAll('.tex8web-zoomable')]
      .filter(img => !img.alt && !img.getAttribute('aria-label')).map(img => img.getAttribute('src'))`);
    if (unnamed.length) problems.push(`a picture that opens the viewer without a name: ${unnamed.join(', ')}`);
    const at = await page.evaluate(zoomableAt);
    if (!at) return [...problems, 'no picture that opens the viewer'];
    // (opened with the picture not yet loaded in the viewer, which then has
    // no size of its own when it is placed)
    await page.clearCache();
    await click(...at);
    // as large as the screen allows (zoom 1), or a raster picture at its
    // natural size if that is smaller (home)
    const fit = await until(state, s => s.open && s.natural > 0);
    if (!fit) return [...problems, 'a picture clicked: no viewer'];
    const fitted = Math.min(fit.room[0], fit.room[1] * fit.size[0] / fit.size[1]);
    const home = fit.svg ? 1 : Math.min(1, fit.natural / fitted);
    const zoom = s => s.size[0] / fitted;
    const centered = s => s.view.map((v, i) => (v - s.plate[2 + i]) / 2);
    if (Math.abs(zoom(fit) - home) > 0.001 || !(off(fit, centered(fit)) <= 0.5)) {
      problems.push(`the viewer's picture ${fit.size.join('x')} at ${fit.at.join(', ')}, for ${fit.room.join('x')} (${fit.natural}px wide)`);
    }
    const p = [Math.round(fit.at[0] + 0.3 * fit.size[0]), Math.round(fit.at[1] + 0.3 * fit.size[1])];
    // the plate zoomed to z around q, from s
    const zoomed = (now, s, z, what, q = p) => {
      const want = placed(now, s.plate.slice(0, 2).map((a, i) => q[i] - (q[i] - a) * z / zoom(s)));
      if (Math.abs(zoom(now) - z) > 0.001 || !(off(now, want) <= 0.5)) {
        problems.push(`${what}: zoom ${zoom(now).toFixed(3)} (not ${z.toFixed(3)}), at ${now.plate.slice(0, 2).join(', ')} (not ${want.join(', ')})`);
      }
    };
    // (a notch at a time, as each may be clamped to the middle of the screen)
    const wheel = async (s, deltaY, notches, what) => {
      for (let i = 0; i < notches; i++) {
        await page.mouse('wheel', ...p, { deltaY });
        const now = await state();
        zoomed(now, s, Math.min(4, Math.max(home / 2, zoom(s) * Math.exp(-deltaY * 0.002))), what);
        s = now;
      }
      return s;
    };
    const wheeled = await wheel(fit, -100, 3, 'the wheel turned');
    // once the zoom stops: laid out again, at the same size and place
    const settled = await until(state, s => Math.abs(s.laid - zoom(s)) < 0.001);
    if (!settled || Math.abs(settled.width - settled.size[0]) > 0.5
      || Math.abs(settled.size[0] - wheeled.size[0]) > 0.5
      || !(Math.max(...settled.at.map((at, i) => Math.abs(at - wheeled.at[i]))) <= 0.5)) {
      problems.push(`the wheel stopped: ${settled ? `${settled.width}px wide laid out, ${settled.size[0]}px shown at ${settled.at.join(', ')}` : 'not laid out again'}, from ${wheeled.size[0]}px at ${wheeled.at.join(', ')}`);
    }
    // (far enough to be clamped at the middle of the screen)
    await page.mouse('pressed', ...p);
    for (let i = 1; i <= 8; i++) await page.mouse('moved', p[0] + 100 * i, p[1] + 100 * i);
    await page.mouse('released', p[0] + 800, p[1] + 800);
    const dragged = await state();
    const want = placed(dragged, wheeled.plate.slice(0, 2).map(a => a + 800));
    if (Math.abs(zoom(dragged) - zoom(wheeled)) > 0.001 || !(off(dragged, want) <= 0.5)) {
      problems.push(`dragged by 800px: zoom ${zoom(dragged)}, at ${dragged.plate.slice(0, 2).join(', ')} (not ${want.join(', ')})`);
    }
    // (zoomed out past the start, down to half of home)
    const out = await wheel(dragged, 100, 8, 'the wheel turned back');
    // a double-click on the picture where the drag left it: the point stays
    // under the pointer all the way, in one motion (css/tex8web.css eases
    // it). The transition is paused as it starts and set to a quarter, a
    // half, and three quarters, so that the picture is not laid out again
    // between them.
    const q = out.at.map((a, i) => Math.round(a + out.size[i] / 2));
    await page.evaluate(`(() => {
      const plate = document.querySelector('.tex8web-plate');
      window.eased = null;
      plate.addEventListener('transitionrun', event => {
        if (event.propertyName !== 'transform' || window.eased) return;
        const motion = plate.getAnimations().find(a => a.transitionProperty === 'transform');
        motion.pause();
        const duration = motion.effect.getComputedTiming().duration;
        window.eased = [0.25, 0.5, 0.75].map(part => { motion.currentTime = part * duration; return ${viewState}; });
      });
    })()`);
    await click(...q);
    await click(...q, 2);
    const eased = await until(() => page.evaluate('window.eased'));
    if (!eased) problems.push('a double-click: no motion to zoom in');
    else {
      for (const now of eased) zoomed(now, out, zoom(now), 'during a double-click', q);
      if (!eased.every(now => zoom(now) > home && zoom(now) < 2.5 * home)) {
        problems.push('a double-click: no zoom between where it started and 2.5 times that on the way');
      }
    }
    const zoomedIn = await until(state, s => Math.abs(s.laid - 2.5 * home) < 0.001);
    if (zoomedIn) zoomed(zoomedIn, out, 2.5 * home, 'a double-click', q);
    else problems.push(`a double-click: not at zoom ${2.5 * home}`);
    await click(...q);
    await click(...q, 2);
    const back = await until(state, s => Math.abs(s.laid - home) < 0.001);
    if (!back || !(off(back, centered(back)) <= 0.5)) {
      problems.push(`a second double-click: ${back ? `at ${back.plate.slice(0, 2).join(', ')}` : `not at zoom ${home}`}`);
    }
    // (a drag from beside the picture to beside it, moving the picture
    // along, is not a click beside it, so the viewer stays open)
    await page.mouse('pressed', 2, 2);
    for (let i = 1; i <= 4; i++) await page.mouse('moved', 2 + 10 * i, 2 + 10 * i);
    await page.mouse('released', 42, 42);
    const beside = await state();
    if (beside.at[0] <= 42 && beside.at[1] <= 42) problems.push('a drag beside the picture: ended on it');
    else if (!beside.open) problems.push('a drag ending beside the picture closed the viewer');
    // (Tab does not move the focus on the page behind the viewer)
    const focused = await page.evaluate('document.activeElement.outerHTML.slice(0, 80)');
    await page.press('Tab', 9);
    if (await page.evaluate('document.activeElement.outerHTML.slice(0, 80)') !== focused) problems.push('Tab: the focus behind the viewer moved');
    await page.press('Escape', 27);
    if (!await until(state, s => !s.open)) problems.push('Escape: the viewer still open');
    await page.evaluate(zoomableAt);
    await click(...at);
    if (!await until(state, s => s.open)) problems.push('a picture clicked again: no viewer');
    await finished(page);
    // (the viewer fades out while still open, in the top layer: otherwise
    // Safari would draw it under the page's bar, or, on iOS, not at all)
    await click(2, 2);
    const fading = await page.evaluate(`(() => {
      const cover = document.querySelector('.tex8web-viewer');
      const fade = cover.getAnimations().find(a => a.transitionProperty === 'opacity');
      if (!fade || !cover.matches(':popover-open')) return null;
      fade.pause();
      fade.currentTime = fade.effect.getComputedTiming().duration / 2;
      return Number(getComputedStyle(cover).opacity);
    })()`);
    if (!(fading > 0 && fading < 1)) problems.push(`a click beside the picture: no fade out (${fading})`);
    if (!await until(state, s => !s.open)) problems.push('a click beside the picture: the viewer still open');
    return problems;
  });
}

// The viewer by touch on a phone screen: a double tap zooms in (Safari on
// iOS sends no dblclick), a single tap does not, however soon after the page
// loads, and turning the phone keeps the same point of the picture at the
// middle of the screen
async function touching(chrome, file) {
  // (every event stamped 100 ms: a first tap always counts as soon after the
  // page loads, and any two taps as a double tap)
  const before = `Object.defineProperty(Event.prototype, 'timeStamp', { get: () => 100 })`;
  return chrome.withPage(pathToFileURL(file).href, { width: 400, height: 800, before }, async page => {
    const problems = [];
    const state = () => page.evaluate(`(() => {
      const cover = document.querySelector('.tex8web-viewer'), img = cover.querySelector('img'), box = img.getBoundingClientRect();
      return { open: cover.matches(':popover-open'), laid: Number(img.parentElement.style.getPropertyValue('--tex8web-zoom')),
        view: [innerWidth, innerHeight], middle: [(innerWidth / 2 - box.left) / box.width, (innerHeight / 2 - box.top) / box.height] };
    })()`);
    const at = await page.evaluate(zoomableAt);
    if (!at) return ['no picture that opens the viewer'];
    await page.tap(...at);
    const opened = await until(state, s => s.open);
    if (!opened) return ['a picture tapped: no viewer'];
    await page.evaluate(`window.clicks = 0; document.querySelector('.tex8web-viewer').addEventListener('click', () => clicks++)`);
    const plate = `document.querySelector('.tex8web-plate').style.transform`;
    const start = await page.evaluate(plate);
    for (const n of [1, 2]) {
      await page.tap(200, 400);
      if (!await until(() => page.evaluate('clicks'), c => c === n)) return [`a double tap: no click from tap ${n}`];
      if (n === 1 && await page.evaluate(plate) !== start) return ['a first tap zoomed in, as a double tap'];
    }
    const zoomed = await until(state, s => s.laid > 2 * opened.laid);
    if (!zoomed) return [`a double tap: not zoomed in from ${opened.laid}`];
    await page.resize(800, 400);
    await page.frame();
    const turned = await until(state, s => s.view[0] === 800);
    if (!turned) return ['turned: the window never became 800px wide'];
    if (turned.middle.some((m, i) => !(Math.abs(m - zoomed.middle[i]) < 0.002))) {
      problems.push(`turned: the picture at ${turned.middle.join(', ')} of it in the middle, not ${zoomed.middle.join(', ')}`);
    }
    return problems;
  });
}

// test-previewcards's links, each by what it links to: the reference to
// the theorem, the reference to the equation in the middle of its line,
// the link to the equation that wraps, the \thanks note's mark, the
// footnote's mark, the mark of the footnote in the table, and the
// references to the theorem that ends in a display, to the theorem that
// ends in a list, and to the box that ends in a display. Each is
// returned with its lines' boxes in the window, the edges of the text, the
// text size of its paragraph, and the card's state: its box, the edges and
// size of its text, the space below its last display, the space below the
// last display of a box in it and in the box on the page, and whether it
// is open.
const cardLinks = `(() => {
  const to = a => document.getElementById(decodeURIComponent(a.hash.slice(1)));
  const links = [...document.querySelectorAll('a[href^="#"]:not(.tex8web-permalink, #tex8web-toc a, .tex8web-preview a, aside a, .tex8web-search a)')];
  const marks = links.filter(a => to(a)?.closest('aside.footnotetext'));
  return { theorem: links.find(a => to(a)?.closest('.newtheorem')),
    equation: links.find(a => a.textContent.trim() === '1' && to(a)?.matches('.tex8web-eq-anchor')),
    wrapped: links.find(a => a.textContent.startsWith('this link')),
    thanks: marks[0], footnote: marks[1], table: marks.find(a => a.closest('td')),
    display: links.find(a => to(a)?.closest('.newtheorem')?.querySelector('mjx-container[display]')),
    list: links.find(a => to(a)?.closest('.newtheorem')?.querySelector('li mjx-container[display]')),
    box: links.find(a => to(a)?.closest('.tcolorbox')) };
})()`;
const cardState = name => `(() => {
  const a = ${cardLinks}.${name}, card = document.getElementById('tex8web-preview');
  const body = document.body.getBoundingClientRect(), b = getComputedStyle(document.body), c = getComputedStyle(card);
  const box = card.getBoundingClientRect(), inset = parseFloat(c.paddingLeft) + parseFloat(c.borderLeftWidth);
  const to = document.getElementById(decodeURIComponent(a.hash.slice(1))), note = to.closest('aside');
  const last = el => [...el.querySelectorAll('mjx-container[display]')].at(-1), display = last(card);
  return { open: card.matches(':popover-open'), card: [box.left, box.top, box.right, box.bottom], inset,
    text: [box.left + inset, box.right - inset], column: [body.left + parseFloat(b.paddingLeft), body.right - parseFloat(b.paddingRight)],
    size: [c.fontSize, (p => p && getComputedStyle(p).fontSize)(a.closest('p'))],
    below: display && box.bottom - parseFloat(c.paddingBottom) - parseFloat(c.borderBottomWidth) - display.getBoundingClientRect().bottom,
    inside: [card.querySelector('.tcolorbox'), to.closest('.tcolorbox')].map(b => b && b.getBoundingClientRect().bottom - last(b).getBoundingClientRect().bottom),
    lines: [...a.getClientRects()].map(r => [r.left, r.top, r.right, r.bottom]), hash: a.hash,
    note: note && { box: (r => [r.left, r.top, r.right, r.bottom])(note.getBoundingClientRect()),
      tint: getComputedStyle(note).backgroundColor !== 'rgba(0, 0, 0, 0)', outline: getComputedStyle(note).outlineStyle },
    described: (el => el === card ? 'the card' : el === note ? 'the note' : el ? el.outerHTML.slice(0, 40) : null)(document.getElementById(a.getAttribute('aria-describedby'))),
    window: [document.documentElement.clientWidth, innerHeight] };
})()`;
const cardOpen = `document.getElementById('tex8web-preview').matches(':popover-open')`;

// a point off any link: the first theorem's left edge, halfway down
const cardRest = `(r => [r.left + 4, r.top + r.height / 2])(document.querySelector('.newtheorem').getBoundingClientRect())`;

// the pointer moved off any link, with the card closed, then to the middle
// of line i of the link name
async function pointAt(page, name, i = 0) {
  await page.press('Escape', 27);
  await page.mouse('moved', ...await page.evaluate(cardRest), { button: 'none', buttons: 0 });
  await until(() => page.evaluate(`!${cardOpen}`));
  const line = (await page.evaluate(cardState(name))).lines[i];
  await page.mouse('moved', (line[0] + line[2]) / 2, (line[1] + line[3]) / 2, { button: 'none', buttons: 0 });
}

// where a card should be, from the line it is placed by (as
// tex8web-page.js places it): its point at 1/e of its width over the
// middle of the line, kept over the text and the card's border and
// padding; below the line, or above it if there is no room below
const cardWanted = (s, line) => {
  const width = s.card[2] - s.card[0], height = s.card[3] - s.card[1];
  const left = Math.max(s.column[0] - s.inset, Math.min((line[0] + line[2]) / 2 - width / Math.E, s.column[1] + s.inset - width));
  const below = line[3] + 6 + height <= s.window[1] || line[1] - 6 - height < 0;
  return [left, below ? line[3] + 6 : line[1] - 6 - height];
};
const cardOff = (s, line) => cardWanted(s, line).map((want, i) => s.card[i] - want);
const cardWhere = s => s.card.map(n => n.toFixed(1)).join(', ');

// Card placing with a mouse, at 1400px: a long card's text is as wide as
// the page's, lines up with it, and is in its size, a short card's point
// at 1/e of its width is over the middle of its link, a link that wraps
// across two lines places its card from the line under the pointer, a
// card that ends in a display, also in a list, has no space below it but
// its padding, and the card of a box that ends in a display has the box's
// space in it
async function cardPlacing(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const problems = [];
    const open = async (name, i) => {
      await pointAt(page, name, i);
      return until(() => page.evaluate(`${cardOpen} && ${cardState(name)}`));
    };
    const long = await open('theorem');
    if (!long) return ['the theorem\'s reference pointed at: no card'];
    if (long.text.some((x, i) => !(Math.abs(x - long.column[i]) <= 0.5))) {
      problems.push(`the theorem's card: its text from ${long.text.map(x => x.toFixed(1)).join(' to ')}, not the page's ${long.column.map(x => x.toFixed(1)).join(' to ')}`);
    }
    if (long.size[0] !== long.size[1]) problems.push(`the theorem's card: its text ${long.size[0]}, not the page's ${long.size[1]}`);
    const short = await open('equation');
    if (!short) return [...problems, 'the equation\'s reference pointed at: no card'];
    const line = short.lines[0], point = short.card[0] + (short.card[2] - short.card[0]) / Math.E;
    if (!(Math.abs(point - (line[0] + line[2]) / 2) <= 0.5) || cardOff(short, line).some(d => !(Math.abs(d) <= 0.5))) {
      problems.push(`the equation's card at ${cardWhere(short)}, its 1/e point at ${point.toFixed(1)}, for the link from ${line[0].toFixed(1)} to ${line[2].toFixed(1)} over ${line[3].toFixed(1)}`);
    }
    for (const i of [0, 1]) {
      const wrapped = await open('wrapped', i);
      if (!wrapped) return [...problems, `the wrapped link's line ${i + 1} pointed at: no card`];
      if (wrapped.lines.length !== 2) return [...problems, `the wrapped link on ${wrapped.lines.length} lines, not 2`];
      const off = cardOff(wrapped, wrapped.lines[i]);
      if (off.some(d => !(Math.abs(d) <= 0.5))) {
        problems.push(`the wrapped link's line ${i + 1} pointed at: the card at ${cardWhere(wrapped)}, ${off.map(d => d.toFixed(1)).join(', ')}px off its place from that line`);
      }
    }
    await page.evaluate(`${cardLinks}.display.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    const display = await open('display');
    if (!display) return [...problems, 'the reference to the theorem that ends in a display pointed at: no card'];
    if (!(Math.abs(display.below) <= 0.5)) problems.push(`the card of the theorem that ends in a display: ${display.below?.toFixed(1)}px below the display`);
    await page.evaluate(`${cardLinks}.list.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    const list = await open('list');
    if (!list) return [...problems, 'the reference to the theorem that ends in a list pointed at: no card'];
    if (!(Math.abs(list.below) <= 0.5)) problems.push(`the card of the theorem that ends in a list: ${list.below?.toFixed(1)}px below the display`);
    await page.evaluate(`${cardLinks}.box.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    const box = await open('box');
    if (!box) return [...problems, 'the reference to the box that ends in a display pointed at: no card'];
    if (!(Math.abs(box.inside[0] - box.inside[1]) <= 0.5)) {
      problems.push(`the card of the box that ends in a display: ${box.inside[0]?.toFixed(1)}px below the display in the box, ${box.inside[1].toFixed(1)}px on the page`);
    }
    return problems;
  });
}

// After a card has closed, a pointer that crosses a link onto plain text
// in less than the 50 ms before the link's card would open opens no card.
// A crossing that took 40 ms or more is tried again.
async function cardPassing(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const rest = await page.evaluate(cardRest);
    const line = (await page.evaluate(cardState('theorem'))).lines[0];
    for (let tries = 0; tries < 5; tries++) {
      await pointAt(page, 'equation');
      if (!await until(() => page.evaluate(cardOpen))) return ["the equation's reference pointed at: no card"];
      await page.mouse('moved', ...rest, { button: 'none', buttons: 0 });
      if (!await until(() => page.evaluate(`!${cardOpen}`))) return ["the pointer off the equation's reference: its card still open"];
      await page.evaluate(`(() => {
        window.__crossed = [];
        for (const type of ['pointerover', 'pointerout']) ${cardLinks}.theorem.addEventListener(type, () => __crossed.push(performance.now()), { once: true });
      })()`);
      await page.mouse('moved', (line[0] + line[2]) / 2, (line[1] + line[3]) / 2, { button: 'none', buttons: 0 });
      await page.mouse('moved', ...rest, { button: 'none', buttons: 0 });
      const crossed = await page.evaluate('__crossed');
      if (crossed.length !== 2) return [`the theorem's reference crossed: ${crossed.length} of its pointerover and pointerout`];
      // (past the 50 ms before a card opens)
      await page.evaluate('new Promise(done => setTimeout(done, 300))');
      if (crossed[1] - crossed[0] >= 40) continue;
      return await page.evaluate(cardOpen) ? [`the theorem's reference crossed in ${(crossed[1] - crossed[0]).toFixed(0)}ms after a card closed: its card open`] : [];
    }
    return ["the theorem's reference not crossed in under 40ms in five tries"];
  });
}

// On a wide screen, a footnote's mark or a \thanks mark pointed at tints
// its note beside the text, with no card, and is described by the note,
// until the pointer leaves; Tab to the mark does the same. The tint is
// not printed, and is an outline in forced colors. A note in a table at
// the end of the page gets a card.
async function cardNoting(chrome, file) {
  const problems = [];
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 500 }, async page => {
    for (const name of ['thanks', 'footnote']) {
      await page.evaluate(`${cardLinks}.${name}.scrollIntoView({ block: 'center', behavior: 'instant' })`);
      const before = await page.evaluate(cardState(name));
      if (!(before.note && before.note.box[0] >= before.column[1])) {
        problems.push(`the ${name} mark's note not beside the text`);
        return;
      }
      await pointAt(page, name);
      const tinted = await until(() => page.evaluate(cardState(name)), s => s.note.tint);
      if (!tinted) problems.push(`the ${name} mark pointed at: its note not tinted`);
      else if (tinted.open) problems.push(`the ${name} mark pointed at: a card, beside its tinted note`);
      else if (tinted.described !== 'the note') problems.push(`the ${name} mark pointed at: described by ${tinted.described}, not its note`);
      if (tinted && name === 'footnote') {
        await page.media('print');
        if ((await page.evaluate(cardState(name))).note.tint) problems.push('the footnote\'s mark pointed at, then printed: its note tinted');
        await page.media('');
      }
      await pointAt(page, 'equation');
      const left = await until(() => page.evaluate(cardState(name)), s => !s.note.tint);
      if (!left) problems.push(`the ${name} mark left: its note still tinted`);
      else if (left.described) problems.push(`the ${name} mark left: still described by ${left.described}`);
    }
    // (the focus put on the link before the footnote's mark, then Tab)
    await page.evaluate(`(() => {
      const mark = ${cardLinks}.footnote, links = [...document.querySelectorAll('a[href]')];
      mark.scrollIntoView({ block: 'center', behavior: 'instant' });
      links[links.indexOf(mark) - 1].focus();
    })()`);
    await page.press('Tab', 9);
    const tabbed = await until(() => page.evaluate(`document.activeElement === ${cardLinks}.footnote && ${cardState('footnote')}`), s => s.note.tint);
    if (!tabbed) problems.push('Tab to the footnote\'s mark: its note not tinted');
    else if (tabbed.open || tabbed.described !== 'the note') problems.push(`Tab to the footnote's mark: ${tabbed.open ? 'a card' : `described by ${tabbed.described}`}`);
    await page.press('Escape', 27);

    await page.evaluate(`${cardLinks}.table.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await pointAt(page, 'table');
    if (!await until(() => page.evaluate(cardOpen))) problems.push('the mark of the footnote in the table pointed at: no card');
  });
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 500, forcedColors: true }, async page => {
    await page.evaluate(`${cardLinks}.footnote.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await pointAt(page, 'footnote');
    const outlined = await until(() => page.evaluate(cardState('footnote')), s => s.note.outline !== 'none');
    if (!outlined) problems.push('forced colors, the footnote\'s mark pointed at: its note not outlined');
  });
  return problems;
}

// test-sidenote-hover's notes and the links pointed at: the long note
// and its mark, the link to it in the short note, and the cut note and
// its mark
const partNotes = `(() => {
  const notes = [...document.querySelectorAll('.tex8web-sidenote')];
  const to = a => document.getElementById(decodeURIComponent(a.hash.slice(1)))?.closest('aside');
  const marks = [...document.querySelectorAll('a[href^="#"]:not(aside a, #tex8web-toc a)')];
  const long = notes.find(n => n.textContent.includes('The long note')), cut = notes.find(n => n.matches('.tex8web-clipped'));
  return { long, cut, longMark: marks.find(a => to(a) === long), cutMark: marks.find(a => to(a) === cut),
    inner: [...notes.find(n => n.textContent.includes('A short note')).querySelectorAll('p a[href^="#"]')].find(a => to(a) === long) };
})()`;
const partState = (note, link) => `(() => {
  const { ${note}: note, ${link}: a } = ${partNotes}, box = note.getBoundingClientRect(), card = document.getElementById('tex8web-preview');
  const line = parseFloat(getComputedStyle(note.querySelector('p') || note).lineHeight);
  return { open: card.matches(':popover-open'), background: getComputedStyle(note).backgroundColor,
    shown: Math.max(0, Math.min(box.bottom, innerHeight) - Math.max(box.top, 0)), height: box.height, line,
    described: (el => el === card ? 'the card' : el === note ? 'the note' : el ? el.outerHTML.slice(0, 40) : null)(document.getElementById(a.getAttribute('aria-describedby'))) };
})()`;

// Links to a footnote beside the text, at 1400px: the note is tinted, with
// no card, while any of it is in the window: whole, half below or above
// the window, or one line of it at the window's bottom or top; a cut note
// in the window, or half below it. A note out of the window, or with less
// than a line of it in the window, gets a card. The link is described by the note it tints, or by the card. A
// note that is already the target keeps its highlight, with no card.
async function cardParting(chrome, file) {
  const problems = [];
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 700 }, async page => {
    const rest = async () => {
      await page.press('Escape', 27);
      await page.mouse('moved', 4, 690, { button: 'none', buttons: 0 });
      await until(() => page.evaluate(`!${cardOpen}`));
    };
    const point = async link => {
      const [x, y] = await page.evaluate(`(r => [r.left + r.width / 2, r.top + r.height / 2])(${partNotes}.${link}.getClientRects()[0])`);
      await page.mouse('moved', x, y, { button: 'none', buttons: 0 });
    };
    // where: the note's top in the window, from its box and line (px);
    // shown: how much of the note the window shows
    const cases = [
      ['whole', 'long', 'longMark', '0.3 * innerHeight', 'whole', true],
      ['half below the window', 'long', 'longMark', 'innerHeight - box.height / 2', 'half', true],
      ['one line at the window\'s bottom', 'long', 'longMark', 'innerHeight - line * 1.2', 'line', true],
      ['half above the window, from the link in a note', 'long', 'inner', '-box.height / 2', 'half', true],
      ['one line at the window\'s top, from the link in a note', 'long', 'inner', 'line * 1.2 - box.height', 'line', true],
      ['4px at the window\'s top, from the link in a note', 'long', 'inner', '4 - box.height', 'sliver', false],
      ['above the window, from the link in a note', 'long', 'inner', '-box.height - 10', 'none', false],
      ['cut, in the window', 'cut', 'cutMark', '0.3 * innerHeight', 'whole', true],
      ['cut, half below the window', 'cut', 'cutMark', 'innerHeight - box.height / 2', 'half', true],
    ];
    let tint;
    for (const [name, note, link, where, shown, tinted] of cases) {
      await rest();
      const placed = await page.evaluate(`(() => {
        const { ${note}: note, ${link}: a } = ${partNotes}, box = note.getBoundingClientRect();
        const line = parseFloat(getComputedStyle(note.querySelector('p') || note).lineHeight);
        scrollBy({ top: box.top - (${where}), behavior: 'instant' });
        const r = a.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight;
      })()`);
      // (a scroll closes a card or a tint, and stops one about to open)
      await page.evaluate(scrollSettled);
      const before = await page.evaluate(partState(note, link));
      const fits = { whole: before.shown >= before.height - 0.5, half: Math.abs(before.shown - before.height / 2) < before.line,
        line: before.shown >= before.line && before.shown < 2 * before.line, sliver: before.shown > 0 && before.shown < before.line,
        none: before.shown === 0 };
      if (!placed || !fits[shown]) {
        problems.push(`${name}: the window not placed (${before.shown.toFixed(1)}px of ${before.height.toFixed(1)}px shown, the link ${placed ? 'in' : 'out of'} the window)`);
        continue;
      }
      await point(link);
      const s = await until(() => page.evaluate(partState(note, link)), s => s.open || s.background !== 'rgba(0, 0, 0, 0)');
      if (s && name === 'whole') tint = s.background;
      if (!s) problems.push(`${name}: pointed at, no tint and no card`);
      else if (tinted && (s.open || s.described !== 'the note')) problems.push(`${name}: pointed at, ${s.open ? 'a card' : `described by ${s.described}`}`);
      else if (!tinted && (!s.open || s.described !== 'the card')) problems.push(`${name}: pointed at, ${s.open ? `described by ${s.described}` : 'no card'}`);
    }
    // (Tab to the long note's mark, its note half below the window)
    await rest();
    await page.evaluate(`(() => {
      const { long, longMark } = ${partNotes}, links = [...document.querySelectorAll('a[href]')];
      scrollBy({ top: long.getBoundingClientRect().top - innerHeight + long.offsetHeight / 2, behavior: 'instant' });
      links[links.indexOf(longMark) - 1].focus({ preventScroll: true });
    })()`);
    await page.evaluate(scrollSettled);
    await page.press('Tab', 9);
    const tabbed = await until(() => page.evaluate(`document.activeElement === ${partNotes}.longMark && ${partState('long', 'longMark')}`),
      s => s && (s.open || s.background !== 'rgba(0, 0, 0, 0)'));
    if (!tabbed || tabbed.open || tabbed.described !== 'the note' || !(tabbed.shown < tabbed.height - 1)) {
      problems.push(`Tab to the long note's mark, the note half below the window: ${!tabbed ? 'no tint' : tabbed.open ? 'a card' : `described by ${tabbed.described}, ${tabbed.shown.toFixed(1)}px of ${tabbed.height.toFixed(1)}px shown`}`);
    }
    // (the short note's link followed, then pointed at again, the long note
    // half above the window)
    await rest();
    await page.evaluate(`(() => {
      const { long, inner } = ${partNotes};
      inner.click();
    })()`);
    // (after the link's short scroll: an instant scroll does not stop it)
    await page.evaluate(scrollSettled);
    await page.evaluate(`(({ long }) => scrollBy({ top: long.getBoundingClientRect().top + long.offsetHeight / 2, behavior: 'instant' }))(${partNotes})`);
    await page.evaluate(scrollSettled);
    const { background: lit, shown: litShown, height, line } = await page.evaluate(partState('long', 'inner'));
    if (Math.abs(litShown - height / 2) >= line) problems.push(`the long note the target: ${litShown.toFixed(1)}px of ${height.toFixed(1)}px in the window, not half`);
    await point('inner');
    // (a card or a tint opens 50 ms after the pointer arrives)
    await new Promise(done => setTimeout(done, 400));
    const target = await page.evaluate(partState('long', 'inner'));
    if (lit === 'rgba(0, 0, 0, 0)' || lit === tint || target.open || target.background !== lit) {
      problems.push(`the long note the target, then a link to it pointed at: ${target.open ? 'a card' : `its background ${lit}, then ${target.background}, the tint ${tint}`}`);
    }
  });
  return problems;
}

// On a touch screen, a tap on the card follows its link, as does a second
// tap on the link, also after the page scrolled 5px between taps that
// focus nothing, as in Safari on iOS; with a mouse, a click on the card
// leaves it open and follows nothing
async function cardTapping(chrome, file) {
  const problems = [];
  const card = `(r => [r.left + 4, r.top + 4])(document.getElementById('tex8web-preview').getBoundingClientRect())`;
  const middle = `(r => [(r.left + r.right) / 2, (r.top + r.bottom) / 2])(${cardLinks}.equation.getBoundingClientRect())`;
  const hash = page => page.evaluate('location.hash');
  // (a tap that focuses nothing, as in Safari on iOS)
  const unfocused = `addEventListener('mousedown', event => event.preventDefault(), true)`;
  for (const second of ['the card', 'the link', 'the link after a scroll']) {
    const before = second === 'the link after a scroll' ? unfocused : undefined;
    await chrome.withPage(pathToFileURL(file).href, { width: 390, height: 844, touch: true, before }, async page => {
      const want = await page.evaluate(`${cardLinks}.equation.hash`);
      await page.evaluate(`${cardLinks}.equation.scrollIntoView({ block: 'center', behavior: 'instant' })`);
      await page.tap(...await page.evaluate(middle));
      if (!await until(() => page.evaluate(cardOpen))) {
        problems.push(`the equation's reference tapped, before a tap on ${second}: no card`);
        return;
      }
      if (before) {
        await page.evaluate('scrollBy(0, 5)');
        await page.frame();
      }
      await page.tap(...await page.evaluate(second === 'the card' ? card : middle));
      const followed = await until(() => hash(page), h => h === want);
      if (!followed) problems.push(`the equation's reference tapped, then ${second}: the address's hash "${await hash(page)}", not ${want}`);
    });
  }
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    await pointAt(page, 'equation');
    if (!await until(() => page.evaluate(cardOpen))) {
      problems.push('the equation\'s reference pointed at: no card');
      return;
    }
    const at = await page.evaluate(card);
    await page.mouse('moved', ...at, { button: 'none', buttons: 0 });
    await page.mouse('pressed', ...at);
    await page.mouse('released', ...at);
    await page.frame();
    if (!await page.evaluate(cardOpen) || await hash(page)) problems.push(`a click on the card: ${await page.evaluate(cardOpen) ? 'open' : 'closed'}, with the hash "${await hash(page)}"`);
  });
  return problems;
}

// A footnote's or \thanks note's card, on a narrow screen: its mark, the
// link back to the link pointed at, has no href, and the note's other
// link, to the equation, keeps its href
async function cardCopying(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 390, height: 844 }, async page => {
    const problems = [];
    for (const name of ['thanks', 'footnote']) {
      await page.evaluate(`${cardLinks}.${name}.scrollIntoView({ block: 'center', behavior: 'instant' })`);
      await pointAt(page, name);
      const links = await until(() => page.evaluate(`${cardOpen} && [...document.querySelectorAll('#tex8web-preview :is(.footnote-mark a, a[href])')]
        .map(a => [a.closest('.footnote-mark') ? 'mark' : 'other', a.getAttribute('href')])`));
      if (!links) {
        problems.push(`the ${name} mark pointed at: no card`);
        continue;
      }
      const mark = links.filter(([what]) => what === 'mark'), other = links.filter(([what]) => what === 'other');
      if (mark.length !== 1 || mark[0][1] !== null) problems.push(`the ${name} mark's card: its marks' hrefs ${mark.map(([, href]) => href).join(', ')}, not one without`);
      if (name === 'footnote' && (other.length !== 1 || !other[0][1])) problems.push(`the footnote's card: ${other.length} other links, with the hrefs ${other.map(([, href]) => href).join(', ')}`);
    }
    return problems;
  });
}

// The card of a theorem with labels in \makebox of no width hung in the
// margins, at 1400px: each label whole inside the card's padding, and the
// card with no sideways scroll
async function cardHanging(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const link = `[...document.querySelectorAll('main a[href^="#"]')].find(a => a.closest('p')?.textContent.includes('labels in its margins'))`;
    const [x, y] = await page.evaluate(`(a => {
      a.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = a.getBoundingClientRect();
      return [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
    })(${link})`);
    await page.mouse('moved', x, y, { button: 'none', buttons: 0 });
    const state = await until(() => page.evaluate(`${cardOpen} && (card => {
      const box = card.getBoundingClientRect(), style = getComputedStyle(card);
      const left = box.left + parseFloat(style.borderLeftWidth), right = box.right - parseFloat(style.borderRightWidth);
      return { scroll: card.scrollWidth - card.clientWidth,
        cut: [...card.querySelectorAll('.tex8web-makebox > span')].map(text => text.getBoundingClientRect())
          .filter(r => r.left < left - 0.5 || r.right > right + 0.5).map(r => [r.left, r.right, left, right].map(n => n.toFixed(1)).join(', ')),
        labels: card.querySelectorAll('.tex8web-makebox').length };
    })(document.getElementById('tex8web-preview'))`));
    if (!state) return ['the theorem\'s reference pointed at: no card'];
    const problems = [];
    if (state.labels !== 2) problems.push(`the theorem's card: ${state.labels} boxes of no width, not 2`);
    for (const cut of state.cut) problems.push(`the theorem's card: a label from ${cut}, past the card's padding`);
    if (state.scroll > 0) problems.push(`the theorem's card scrolls ${state.scroll}px sideways`);
    return problems;
  });
}

// The wheel over a card that fits scrolls the page; a card that scrolls,
// turned by the wheel to its end and then once more, keeps the page where
// it is and stays open: the turn past its end does not scroll the page
// under it, which would close it
async function cardScrolling(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const problems = [];
    // (a card that fits: the wheel over it scrolls the page, which closes it)
    await pointAt(page, 'theorem');
    if (!await until(() => page.evaluate(cardOpen))) return ['the theorem\'s reference pointed at: no card'];
    const fits = await page.evaluate(`(c => { const b = c.getBoundingClientRect(); return [(b.left + b.right) / 2, (b.top + b.bottom) / 2, c.scrollHeight <= c.clientHeight]; })(document.getElementById('tex8web-preview'))`);
    if (!fits[2]) problems.push('the theorem\'s card scrolls');
    await page.mouse('moved', fits[0], fits[1], { button: 'none', buttons: 0 });
    await page.mouse('wheel', fits[0], fits[1], { deltaY: 100 });
    if (!await until(() => page.evaluate('scrollY > 0'), Boolean, 1000)) problems.push('the wheel over a card that fits: the page not moved');
    await page.evaluate(`scrollTo({ top: 0, behavior: 'instant' })`);
    await pointAt(page, 'theorem');
    if (!await until(() => page.evaluate(cardOpen))) return [...problems, 'the theorem\'s reference pointed at again: no card'];
    // (the card made short, so that it scrolls whatever its content)
    const at = await page.evaluate(`(() => {
      const card = document.getElementById('tex8web-preview');
      card.style.maxHeight = '3em';
      const box = card.getBoundingClientRect();
      return [(box.left + box.right) / 2, (box.top + box.bottom) / 2, scrollY, card.scrollHeight - card.clientHeight];
    })()`);
    if (at[3] < 1) return ['the card made 3em tall does not scroll'];
    await page.mouse('moved', at[0], at[1], { button: 'none', buttons: 0 });
    for (let i = 0; i < 6; i++) await page.mouse('wheel', at[0], at[1], { deltaY: 200 });
    await page.frame();
    const [y2, open, end] = await page.evaluate(`[scrollY, ${cardOpen}, (c => c.scrollTop >= c.scrollHeight - c.clientHeight - 1)(document.getElementById('tex8web-preview'))]`);
    if (!end) problems.push('the card turned by the wheel: not at its end');
    if (Math.abs(y2 - at[2]) > 0.5) problems.push(`the wheel past the card's end moved the page from ${at[2]}px to ${y2}px`);
    if (!open) problems.push('the wheel past the card\'s end closed it');
    return problems;
  });
}

// A card opens on focus only after Tab: Tab from a click before the
// equation's reference opens its card, Enter on a footnote's link back to
// its mark moves the focus to the mark with no card, and a click or a tap
// on that link follows it with no card
async function cardFocusing(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 390, height: 844 }, async page => {
    const problems = [];
    await page.evaluate(`${cardLinks}.equation.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    // (the word before the reference)
    const start = await page.evaluate(`(() => {
      const walk = document.createTreeWalker(${cardLinks}.equation.parentNode, NodeFilter.SHOW_TEXT);
      let before;
      while ((before = walk.nextNode()) && !before.data.includes('reference to equation'));
      const end = before.data.indexOf('reference to equation') + 'reference to equation'.length, range = document.createRange();
      range.setStart(before, end - 3);
      range.setEnd(before, end);
      const r = range.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    })()`);
    await page.mouse('pressed', ...start);
    await page.mouse('released', ...start);
    await page.press('Tab', 9);
    const tabbed = await until(() => page.evaluate(`document.activeElement === ${cardLinks}.equation && ${cardOpen}`));
    if (!tabbed) problems.push(`Tab to the equation's reference: ${await page.evaluate(`document.activeElement === ${cardLinks}.equation`) ? 'no card' : 'the focus elsewhere'}`);
    await page.evaluate(`(() => {
      const back = document.getElementById(decodeURIComponent(${cardLinks}.footnote.hash.slice(1)));
      back.scrollIntoView({ block: 'center', behavior: 'instant' });
      back.focus();
    })()`);
    await page.press('Enter', 13);
    const moved = await until(() => page.evaluate(`document.activeElement === ${cardLinks}.footnote`));
    if (!moved) problems.push('Enter on a footnote\'s link back: the focus not on its mark');
    else {
      await page.frame();
      if (await page.evaluate(cardOpen)) problems.push('Enter on a footnote\'s link back: a card for its mark');
    }
    // (the tap last: touch stays on from the first tap. Any card closed,
    // the last scroll ended, and the hash emptied first, to see the link
    // followed)
    for (const how of ['a click', 'a tap']) {
      await page.press('Escape', 27);
      await page.evaluate(recording);
      await page.evaluate(stillFrames);
      const [x, y, want] = await page.evaluate(`(() => {
        const back = document.getElementById(decodeURIComponent(${cardLinks}.footnote.hash.slice(1)));
        back.scrollIntoView({ block: 'center', behavior: 'instant' });
        history.replaceState(null, '', location.pathname);
        const r = back.getBoundingClientRect();
        return [(r.left + r.right) / 2, (r.top + r.bottom) / 2, back.hash];
      })()`);
      if (how === 'a tap') await page.tap(x, y);
      else {
        await page.mouse('moved', x, y, { button: 'none', buttons: 0 });
        await page.mouse('pressed', x, y);
        await page.mouse('released', x, y);
      }
      if (!await until(() => page.evaluate(`location.hash === '${want}'`))) {
        problems.push(`${how} on a footnote's link back: not followed`);
        continue;
      }
      // (past the 50 ms before a card opens for the pointer)
      await page.evaluate('new Promise(done => setTimeout(done, 200))');
      if (await page.evaluate(cardOpen)) problems.push(`${how} on a footnote's link back: a card for its mark`);
    }
    return problems;
  });
}

// the targets of test-previewcards's links, for the highlight and the
// scroll: by name, the element a link's target highlights, and the link
// to follow there. The notes are highlighted whole, also by a \label in
// one, a footnote's mark by its raised number, and a bibliography entry
// by its label and its text.
const noteTargets = `(() => {
  const links = ${cardLinks}, to = a => document.getElementById(decodeURIComponent(a.hash.slice(1)));
  const back = name => to(links[name]).closest('.footnote-mark').querySelector('a');
  const cite = document.querySelector('a[href^="#X"]'), entry = to(cite).closest('dt, dd');
  const label = [...document.querySelectorAll('a[href^="#"]:not(aside a)')].find(a => to(a)?.matches('aside :empty'));
  return { footnote: [[to(links.footnote).closest('aside')], links.footnote],
    thanks: [[to(links.thanks).closest('aside')], links.thanks],
    footnoteBack: [[links.footnote.querySelector('sup')], back('footnote')],
    thanksBack: [[links.thanks], back('thanks')],
    label: [[to(label).closest('aside')], label],
    entry: [entry.matches('dt') ? [entry, entry.nextElementSibling] : [entry.previousElementSibling, entry], cite] };
})()`;
// whether each element of a target is in the highlight's color, beside the
// page's scroll and the target's box
const noteState = name => `(() => {
  const [els, a] = ${noteTargets}.${name};
  const probe = document.createElement('div');
  probe.style.backgroundColor = 'var(--tex8web-highlight)';
  document.body.append(probe);
  const highlight = getComputedStyle(probe).backgroundColor;
  probe.remove();
  const boxes = els.map(el => el.getBoundingClientRect());
  return { lit: els.map(el => getComputedStyle(el).backgroundColor === highlight), y: scrollY, hash: location.hash,
    box: [Math.min(...boxes.map(b => b.top)), Math.max(...boxes.map(b => b.bottom))],
    link: (r => [r.left, r.top, r.right, r.bottom])(a.getClientRects()[0]), window: innerHeight };
})()`;
// the page still for 10 frames, with the scrollY of each frame since
// recording() began
const recording = `window.__frames = []; (function frame() { __frames.push(scrollY); window.__frame = requestAnimationFrame(frame); })()`;
const stillFrames = `new Promise(done => {
  let same = 0;
  const frame = () => {
    const n = __frames.length;
    same = n > 1 && __frames[n - 1] === __frames[n - 2] ? same + 1 : 0;
    if (same < 10) requestAnimationFrame(frame);
    else { cancelAnimationFrame(__frame); done(__frames); }
  };
  requestAnimationFrame(frame);
})`;

// a click with the mouse on the middle of a target's link
async function follow(page, name) {
  const [left, top, right, bottom] = (await page.evaluate(noteState(name))).link;
  const at = [(left + right) / 2, (top + bottom) / 2];
  await page.mouse('moved', ...at, { button: 'none', buttons: 0 });
  await page.mouse('pressed', ...at);
  await page.mouse('released', ...at);
}

// A link followed by a click to a footnote, a \thanks note, the mark in
// the text on the way back from each, and a \label in a footnote
// highlights the target, on a wide screen and on a phone's
async function noteTargeting(chrome, file) {
  const problems = [];
  for (const [width, height] of [[1400, 500], [390, 844]]) {
    await chrome.withPage(pathToFileURL(file).href, { width, height }, async page => {
      for (const name of ['footnote', 'footnoteBack', 'thanks', 'thanksBack', 'label']) {
        await page.evaluate(`${noteTargets}.${name}[1].scrollIntoView({ block: 'center', behavior: 'instant' })`);
        await follow(page, name);
        const lit = await until(() => page.evaluate(noteState(name)), s => s.lit.every(Boolean));
        if (!lit) problems.push(`${width}px, the link to the ${name} followed: ${JSON.stringify((await page.evaluate(noteState(name))).lit)} in the highlight, with the hash "${await page.evaluate('location.hash')}"`);
      }
    });
  }
  return problems;
}

// A citation followed by a click highlights its bibliography entry, its
// label and its text, in each form of tex4ht's: a <section> with the
// anchor at the start of the text, biblatex's list with the anchor on the
// label, and natbib's without hyperref, with the anchor in both
async function entryTargeting(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 500 }, async page => {
    const cite = `document.querySelector('main a[href^="#X"]')`;
    const state = `(() => {
      const probe = document.createElement('div');
      probe.style.backgroundColor = 'var(--tex8web-highlight)';
      document.body.append(probe);
      const highlight = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const entry = document.getElementById(decodeURIComponent(${cite}.hash.slice(1))).closest('dt, dd');
      const both = entry.matches('dt') ? [entry, entry.nextElementSibling] : [entry.previousElementSibling, entry];
      return both.map(el => [el.localName, getComputedStyle(el).backgroundColor === highlight]);
    })()`;
    if (!await page.evaluate(cite)) return ['no citation'];
    await page.evaluate(`${cite}.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    const [left, top, right, bottom] = await page.evaluate(`(r => [r.left, r.top, r.right, r.bottom])(${cite}.getClientRects()[0])`);
    await page.mouse('pressed', (left + right) / 2, (top + bottom) / 2);
    await page.mouse('released', (left + right) / 2, (top + bottom) / 2);
    if (await until(() => page.evaluate(state), s => s.every(([, lit]) => lit))) return [];
    return [`a citation clicked: its entry's ${(await page.evaluate(state)).map(([name, lit]) => `${name} ${lit ? '' : 'not '}highlighted`).join(', ')}`];
  });
}

// The scroll of a link followed by a click to a footnote, a \thanks note,
// a mark on the way back, or a bibliography entry. A target wholly on
// screen is highlighted with no scroll. One a little off screen is scrolled
// in by as much as it takes, with two lines of the text, measured, between
// it and the window's edge, and on a wide screen the line of the footnote's
// mark stays on screen. No frame is drawn at the browser's jump to the
// target's top: each frame's scrollY, from the click on, is on the way
// from the start to the end.
async function noteScrolling(chrome, file) {
  const problems = [];
  const lines = `(() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position: absolute; height: 2lh';
    document.body.append(probe);
    const h = probe.offsetHeight;
    probe.remove();
    return h;
  })()`;
  // name's link clicked after the page is scrolled by place(state), from
  // the target in view; then the scroll wanted, from the state before
  const run = async (page, what, name, place, wanted) => {
    await page.evaluate(`history.replaceState(null, '', location.pathname); ${noteTargets}.${name}[1].scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await page.evaluate(`scrollBy({ top: (${place})(${noteState(name)}), behavior: 'instant' })`);
    await page.frame();
    const before = await page.evaluate(noteState(name)), margin = await page.evaluate(lines);
    const shown = before.box[0] >= 0 && before.box[1] <= before.window;
    if (shown !== what.endsWith('on screen')) problems.push(`${what}: the target from ${Math.round(before.box[0])}px to ${Math.round(before.box[1])}px before the click, in a window ${before.window}px high`);
    await page.evaluate(recording);
    await follow(page, name);
    const frames = await page.evaluate(stillFrames);
    const after = await page.evaluate(noteState(name));
    const end = await page.evaluate('document.documentElement.scrollHeight - innerHeight');
    const want = Math.max(0, Math.min(end, before.y + wanted(before, margin)));
    if (after.hash !== (await page.evaluate(`${noteTargets}.${name}[1].hash`))) problems.push(`${what}: the hash "${after.hash}"`);
    if (Math.abs(after.y - want) > 1) problems.push(`${what}: scrolled ${Math.round(after.y - before.y)}px, not ${Math.round(want - before.y)}px (${margin}px of two lines)`);
    // (a frame off the way from the start to the end, as at the jump)
    const off = frames.filter(y => y < Math.min(before.y, want) - 1 || y > Math.max(before.y, want) + 1);
    if (off.length) problems.push(`${what}: frames drawn at ${[...new Set(off.map(Math.round))].join(', ')}px, off the way from ${Math.round(before.y)}px to ${Math.round(want)}px`);
    return after;
  };
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 500 }, async page => {
    await run(page, '1400px, a footnote beside the text on screen', 'footnote', 's => 0', () => 0);
    await run(page, '1400px, a \\thanks note on screen', 'thanks', 's => 0', () => 0);
    // (the note's bottom 30px below the window)
    const low = await run(page, '1400px, a footnote 30px below the window', 'footnote', 's => s.box[1] - s.window - 30',
      (s, margin) => s.box[1] - s.window + margin);
    if (!(low.link[1] >= 0 && low.link[3] <= low.window)) problems.push(`1400px, a footnote 30px below the window: its mark's line at ${Math.round(low.link[1])}px to ${Math.round(low.link[3])}px, off the screen`);
    await run(page, '1400px, a bibliography entry on screen', 'entry', 's => 0', () => 0);
  });
  // (not as tall as a phone, so that the footnote can be below the window)
  await chrome.withPage(pathToFileURL(file).href, { width: 390, height: 600 }, async page => {
    await run(page, '390px, a footnote on screen', 'footnote', 's => 0', () => 0);
    await run(page, '390px, a footnote 30px below the window', 'footnote', 's => s.box[1] - s.window - 30',
      (s, margin) => s.box[1] - s.window + margin);
    // (the \thanks mark in the title 10px above the window, its note's mark
    // below the title block)
    await run(page, '390px, a mark 10px above the window', 'thanksBack', 's => s.box[0] + 10',
      (s, margin) => s.box[0] - margin);
    await run(page, '390px, a bibliography entry 30px below the window', 'entry', 's => s.box[1] - s.window - 30',
      (s, margin) => s.box[1] - s.window + margin);
  });
  return problems;
}

// After a reload, no target is highlighted, the address keeps its hash,
// and the page keeps its place; a fresh load with the hash highlights the
// theorem it links to, and so do a click on the reference to the theorem
// after the reload, and Back to the page from another
async function targetReloading(chrome, file) {
  const url = pathToFileURL(file).href;
  const hash = await chrome.withPage(url, {}, page => page.evaluate(`${cardLinks}.theorem.hash`));
  const lit = `getComputedStyle(document.querySelector('.newtheorem')).backgroundColor !== 'rgba(0, 0, 0, 0)'`;
  return chrome.withPage(`${url}${hash}`, { width: 1400, height: 500 }, async page => {
    const problems = [];
    if (!await page.evaluate(lit)) return ['a fresh load with the hash: the theorem not highlighted'];
    const place = await page.evaluate('scrollTo(0, 400); scrollY');
    await page.evaluate('window.__old = true; location.reload()');
    if (!await until(() => page.evaluate(`!window.__old && document.readyState === 'complete'`))) return ['not loaded again'];
    await page.evaluate('document.fonts.ready');
    await page.frame();
    const y = await page.evaluate('scrollY');
    if (Math.abs(y - place) > 1) problems.push(`after a reload: the page at ${y}px, not ${place}px`);
    if (await page.evaluate(lit)) problems.push('after a reload: the theorem highlighted');
    if (await page.evaluate('location.hash') !== hash) problems.push(`after a reload: the hash "${await page.evaluate('location.hash')}", not ${hash}`);
    await page.evaluate(`${cardLinks}.theorem.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    const at = await page.evaluate(`(r => [r.left + r.width / 2, r.top + r.height / 2])(${cardLinks}.theorem.getBoundingClientRect())`);
    await page.mouse('pressed', ...at);
    await page.mouse('released', ...at);
    if (!await until(() => page.evaluate(lit))) problems.push('after a reload, the reference to the theorem clicked: the theorem not highlighted');
    await page.evaluate(`location.href = 'about:blank'`);
    await until(() => page.evaluate(`location.href === 'about:blank'`));
    await page.evaluate('history.back()');
    if (!await until(() => page.evaluate(`location.hash === '${hash}' && document.readyState === 'complete' && ${lit}`)))
      problems.push('Back to the page from another: the theorem not highlighted');
    return problems;
  });
}

// the # links of the first section's heading, the theorem, and the second
// section's heading, and the reference to the first section from the text
const hashLinks = `(() => {
  const all = [...document.querySelectorAll('.tex8web-permalink')];
  return { results: all.find(a => a.parentElement.id === 'results'), theorem: all.find(a => a.closest('.newtheorem')),
    more: all.find(a => a.parentElement.id === 'more-text'),
    reference: [...document.querySelectorAll('main a[href="#results"]:not(.tex8web-permalink)')][0] };
})()`;
// the page's place and history, the window's size and the rem, the
// link's address and box (the box of its heading: on a narrow screen the
// link covers the heading), the boxes of the heading's text after the
// link, the #'s color and opacity, the heading's background, and the
// check the # turns into, if any: whether it is on, its box, opacity,
// stroke's color, and stroke's width. Then the text, live region,
// opacity, box, and clip of a note that says "copied", if any
const copyState = name => `(() => {
  const a = ${hashLinks}.${name}, box = r => [r.left, r.top, r.right, r.bottom];
  const found = [...document.querySelectorAll('body *')].find(el => !el.children.length
    && /copied/i.test(el.textContent) && !el.closest('main'));
  const note = found && (found.closest('[role="status"], [aria-live]') ?? found);
  const check = a.querySelector('svg'), text = document.createRange();
  text.setStartAfter(a);
  text.setEndAfter(a.parentElement.lastChild);
  return { y: scrollY, n: history.length, window: [document.documentElement.clientWidth, innerHeight],
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize), href: location.href, want: a.href,
    link: box(a.getBoundingClientRect()), head: box(a.parentElement.getBoundingClientRect()),
    text: [...text.getClientRects()].map(box), color: getComputedStyle(a).color, opacity: getComputedStyle(a).opacity,
    tint: getComputedStyle(a.parentElement.matches('.tcolorbox-title') ? a.parentElement.parentElement : a.parentElement).backgroundColor,
    check: check && { on: a.classList.contains('tex8web-checked'), box: box(check.getBoundingClientRect()),
      opacity: getComputedStyle(check).opacity, color: getComputedStyle(check).stroke,
      stroke: check.getAttribute('stroke-width') * check.getBoundingClientRect().height / check.viewBox.baseVal.height },
    note: found && { text: found.textContent.trim(), live: found.closest('[aria-live], [role="status"], [role="alert"]') !== null,
      opacity: getComputedStyle(note).opacity, box: box(note.getBoundingClientRect()), clip: getComputedStyle(note).clipPath } };
})()`;
// the times the check of name's link and "Link copied" go on and off from
// now, each as [time, on]; and the #'s color if it showed in a frame
// while its check faded, in __seen
const timing = name => `(() => {
  const a = ${hashLinks}.${name}, note = document.querySelector('.tex8web-copied');
  window.__shown = { check: [], note: [] };
  window.__seen = null;
  const fading = () => {
    if (!a.querySelector('svg')) return;
    const color = getComputedStyle(a).color;
    if (!/, 0\\)$/.test(color)) __seen ??= color;
    requestAnimationFrame(fading);
  };
  window.__timing?.disconnect();
  window.__timing = new MutationObserver(() => {
    const now = performance.now();
    if (a.classList.contains('tex8web-checked') !== (__shown.check.at(-1)?.[1] ?? false)) {
      __shown.check.push([now, !__shown.check.at(-1)?.[1]]);
      if (!__shown.check.at(-1)[1]) fading();
    }
    if (note.classList.contains('tex8web-shown') !== (__shown.note.at(-1)?.[1] ?? false)) __shown.note.push([now, !__shown.note.at(-1)?.[1]]);
  });
  __timing.observe(document.body, { subtree: true, attributeFilter: ['class'] });
})()`;
// how long something was on, from the first [time, on] pair of times
const lasted = times => times.length >= 2 ? times[1][0] - times[0][0] : null;

// A copy of each paragraph, of a fraction alone, and of a paragraph's end
// from an alignment's second row and from an equation number, at 1400px:
// each formula in one line, with plain letters and nothing at a break
// point or from a phantom. A fraction is written with a slash, scripts
// with ^ and _, a group in parentheses where a fraction, a script, or a
// root needs it, a matrix's rows apart by "; " with a space between its
// cells, and a delimiter or a brace drawn in pieces as its one character.
// A display has lines of its own, one for each row of an alignment, with
// its number after a space. The same copies are made on the page typeset
// by MathJax in the browser (built with TEX8WEB_NO_PRERENDER), whose
// elements the prerender partly removes. The copy is the browser's copy
// command, run with the reader's activation of a click, and read from the
// clipboard. Its HTML, read in a listener after the page's, holds no
// MathJax element, the bold and italic text, and the reference's full
// address.
async function mathCopying(chrome, file, doc) {
  const problems = [];
  const p = n => `document.querySelectorAll('main > p')[${n}]`;
  const want = [
    ['the first paragraph', p(0), 'ℕ denotes the set {1,2,3,…} of natural numbers (excluding 0).'],
    ['the paragraph with scripts', p(1), 'The square x^2, the entry a_{ij}, the half 1/2, the sum ∑_{i=1}^n x_i^2, and the root √y are in the text.'],
    ['the paragraph with displays', p(2), 'The sum is\ns=a+b\nfor each pair, and\nt=c−d (1)\nends the paragraph.'],
    ['the alignment', p(3), 'The rows\nu=v+w (2)\n=w+v\np=q/r (3)'],
    ['the matrices', p(4), 'and the matrix\nM=(1 2; 3 4),\nalso (5 6; 7 8) in the text.'],
    ['the half alone', `${p(1)}.querySelectorAll('mjx-container')[2]`, '1/2'],
    ['the alignment from its second row', `${p(3)}.querySelector('mjx-itable').children[1]`, '=w+v\np=q/r (3)', true],
    ['the equation number on', `${p(2)}.querySelector('mjx-labels mjx-mtd')`, '(1)\nends the paragraph.', true],
    ['the paragraph with breaks, a phantom, and pieces', p(6), 'Then a+b=c, y, and\n(1; 2; 3; 4)=e+f+g+h⏟_k\nend it.'],
    ['the fractions', p(7), 'Fractions: (a+b)/(c+d), (1/2)x, (1/2)/3, 1/2, (n k), and (d/dx)f.'],
    ['the scripts', p(8), 'Scripts: (ab)^2, (𝐀𝐁)^⊤, (a/b)^2, (X^⊤ X)^{−1}, e^{−x^2/2}, x_i′, f″(x), β̂_j, and exp x.'],
    ['the limits and roots', p(9), 'Limits\n∑_{i=1}^n x_i=∏_k y_k+lim_{n→∞} a_n+∫_0^1 f(x)dx\nand roots √(x+1), ∛x, and ^n√a.'],
    ['the cases, matrix, and array', p(10), 'Cases\n|x|={x if x≥0; −x otherwise\nand a matrix and an array\nI=[1 0; 0 1] [1 2 3; 4 5 6]'],
    ['the accents', p(11), 'Accents: x̄, x̅+̅y̅, (AB)̂, v⃗, z=1, y, _6^{14}C, and ∑′_n a_n.'],
    ['the products', p(12), 'Products: det A, a mod n, a≡b(mod n), 1/(n(n+1)), √(p(1−p)), (number of heads)/n, (√n)(X̄−μ), (√2)x, (√x)^2, x/(1/2), (df/dx)|_{x=0}, x^2 ^{nd}, and 𝐀𝐁^⊤.'],
    ['the bars', p(13), 'Bars: 1/‖x‖^2, 1/f(x), (x^2/2+x)|_0^1, (1/2)‖y‖^2, |a/b|, (1/2)÷(3/4), 1/(c|x|), (x|x|)|_{−1}^1, and |x|(1/2).'],
    ['the last paragraph', p(5), 'By (1), the bold z and the italic w follow.'],
  ];
  const copies = async (page, at) => {
    for (const [what, el, text, on] of want) {
      const point = await page.evaluate(`(() => {
        const el = ${el}, p = el.closest('p');
        p.scrollIntoView({ block: 'center', behavior: 'instant' });
        const box = p.getBoundingClientRect();
        return [box.left + 2, box.top + 2];
      })()`);
      await page.mouse('pressed', ...point);
      await page.mouse('released', ...point);
      // (from the element's start to the paragraph's end, or the element)
      const copied = await page.evaluate(`(() => {
        const el = ${el}, range = document.createRange();
        if (${Boolean(on)}) {
          range.setStart(el, 0);
          range.setEndAfter(el.closest('p').lastChild);
        } else range.selectNodeContents(el);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return document.execCommand('copy');
      })()`);
      if (!copied) {
        problems.push(`${at}${what}: not copied`);
        continue;
      }
      const got = await page.clipboard();
      if (got !== text) problems.push(`${at}${what}: ${JSON.stringify(got)} copied, not ${JSON.stringify(text)}`);
    }
  };
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    await page.evaluate(`addEventListener('copy', event => { window.copiedHTML = event.clipboardData.getData('text/html'); })`);
    await copies(page, '');
    const html = await page.evaluate('window.copiedHTML');
    const href = new URL('#t', pathToFileURL(file)).href;
    const marked = await page.evaluate(`(() => {
      const box = document.createElement('div');
      box.innerHTML = window.copiedHTML;
      return { bold: box.querySelector('.cmbx-10')?.style.fontWeight, italic: box.querySelector('.cmti-10')?.style.fontStyle,
        href: box.querySelector('a')?.getAttribute('href') };
    })()`);
    if (/<mjx-/.test(html)) problems.push(`the last paragraph's HTML holds MathJax's elements: ${html}`);
    if (marked.bold !== '700' || marked.italic !== 'italic') problems.push(`the last paragraph's HTML: bold ${marked.bold}, italic ${marked.italic}`);
    if (marked.href !== href) problems.push(`the last paragraph's HTML: a link to ${marked.href}, not ${href}`);
  });
  const dir = testDir(doc, 'pagecopy');
  const { code } = await build(doc, join(dir, 'html'), join(dir, 'aux'), { TEX8WEB_NO_PRERENDER: '1' });
  if (code !== 0) return [...problems, 'typeset in the browser: build failed'];
  await chrome.withPage(pathToFileURL(join(dir, 'html', basename(file))).href, { width: 1400, height: 900 }, async page => {
    if (!await until(() => page.evaluate(`!!window.MathJax?.startup?.promise`), Boolean, 30000)) {
      problems.push("typeset in the browser: MathJax didn't load in 30s (offline?)");
      return;
    }
    await page.evaluate(`MathJax.startup.promise.then(() => MathJax.startup.document.lazyTypesetAll?.())
      .then(() => MathJax.startup.document.lazyPromise)`);
    await copies(page, 'typeset in the browser, ');
  });
  return problems;
}

// A click on the # link of a heading and of a theorem at 1400px, and a tap
// on a heading at 390px, where the heading is the link: no frame is drawn
// at another scroll, the history has no new entry, and the address and
// the clipboard hold the link's address. "Link copied" is in a live
// region for 1.5s. At 1400px it is not drawn, and the # turns into a
// check for as long, with the heading's text where it was, shown once
// the pointer leaves. The # stays transparent while the check fades, then
// comes back in its color, not shown with the pointer away, though Chrome
// focuses a clicked link. At 390px the note is drawn in the window, off
// the heading's text, and there is no check. On both, the heading is
// tinted.
// Where the clipboard is refused, the address changes and neither shows.
// A second click while the note shows empties the live region and fills
// it again in a later task, so that screen readers say it again, and
// leaves one check. A reference to a section from the text still scrolls
// to the section, which is the target. The check is the same in forced
// colors and where a canvas reads back with noise, and has strokes where
// it reads back filled.
async function linkCopying(chrome, file) {
  const url = pathToFileURL(file).href;
  const problems = [];
  // the width of the first check's strokes
  let clean;
  // name's link put in the middle of the window, then clicked or tapped
  // on the middle of its heading
  const copy = async (page, what, name, input, refused = false) => {
    // (the last copy's note gone)
    await until(() => page.evaluate(`!${copyState(name)}.note`));
    await page.evaluate(`${hashLinks}.${name}.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await page.frame();
    const before = await page.evaluate(copyState(name));
    const at = [(before.head[0] + before.head[2]) / 2, (before.head[1] + before.head[3]) / 2];
    if (input === 'mouse') at[0] = (before.link[0] + before.link[2]) / 2;
    await page.evaluate(timing(name));
    await page.evaluate(recording);
    if (input === 'tap') await page.tap(...at);
    else {
      await page.mouse('moved', ...at, { button: 'none', buttons: 0 });
      await page.mouse('pressed', ...at);
      await page.mouse('released', ...at);
    }
    const frames = await page.evaluate(stillFrames);
    const after = refused ? await page.evaluate(copyState(name))
      : await until(() => page.evaluate(copyState(name)), s => s.note?.opacity === '1') ?? await page.evaluate(copyState(name));
    const moved = [...new Set(frames.filter(y => Math.abs(y - before.y) > 1).map(Math.round))];
    if (moved.length) problems.push(`${what}: frames drawn at ${moved.join(', ')}px, not ${Math.round(before.y)}px`);
    if (after.n !== before.n) problems.push(`${what}: ${after.n - before.n} new history entries`);
    if (after.href !== before.want) problems.push(`${what}: the address ${after.href}, not ${before.want}`);
    if (refused) {
      if (after.note) problems.push(`${what}, the clipboard refused: a note "${after.note.text}"`);
      if (after.check?.on) problems.push(`${what}, the clipboard refused: a check`);
      return;
    }
    const copied = await page.clipboard();
    if (copied !== before.want) problems.push(`${what}: "${copied}" on the clipboard, not ${before.want}`);
    const { note } = after;
    if (note?.text !== labels.linkCopied || !note.live) {
      problems.push(`${what}: ${note ? `the note "${note.text}"${note.live ? '' : ', not in a live region'}` : 'no note'}`);
      return;
    }
    if (/^rgba\(.*, 0\)$/.test(after.tint)) problems.push(`${what}: the heading not tinted`);
    if (input === 'mouse') {
      if (note.clip !== 'inset(50%)') problems.push(`${what}: the note drawn, clipped by ${note.clip}`);
      // (the pointer off the heading)
      await page.mouse('moved', 5, 5, { button: 'none', buttons: 0 });
      const checked = await until(() => page.evaluate(copyState(name)), s => s.check?.opacity === '1');
      if (!checked) problems.push(`${what}: no check${after.check ? `, its opacity ${after.check.opacity}` : ''}`);
      else {
        clean ??= checked.check.stroke;
        const round = boxes => JSON.stringify(boxes.map(b => b.map(n => n.toFixed(1))));
        if (!/, 0\)$/.test(checked.color)) problems.push(`${what}: the # in ${checked.color} under its check`);
        if (checked.check.color !== before.color) problems.push(`${what}: the check in ${checked.check.color}, the # in ${before.color}`);
        if (checked.opacity !== '1') problems.push(`${what}: the # at opacity ${checked.opacity} with its check, the pointer off the heading`);
        if (round(checked.text) !== round(before.text)) problems.push(`${what}: the heading's text at ${round(checked.text)} with the check, at ${round(before.text)} before`);
      }
    } else {
      const [left, top, right, bottom] = note.box;
      const over = after.text.some(r => r[0] < right && left < r[2] && r[1] < bottom && top < r[3]);
      if (note.clip !== 'none' || left < 0 || top < 0 || right > after.window[0] || bottom > after.window[1] || over) {
        problems.push(`${what}: the note at ${note.box.map(n => n.toFixed(1)).join(', ')}${note.clip === 'none' ? '' : `, clipped by ${note.clip}`}${over ? ', over the heading\'s text' : ''}, in a window ${after.window.join(' by ')}`);
      }
      if (after.check?.on) problems.push(`${what}: a check`);
    }
    const shown = await until(() => page.evaluate('__shown'), times => times.note.length >= 2, 4000) ?? await page.evaluate('__shown');
    for (const [thing, times] of input === 'mouse' ? [['the note', shown.note], ['the check', shown.check]] : [['the note', shown.note]]) {
      const time = lasted(times);
      if (!(time >= 1490 && time <= 1800)) problems.push(`${what}: ${thing} on for ${time === null ? 'no end' : `${Math.round(time)}ms`}, not 1.5s`);
    }
    if (input === 'mouse') {
      // (the clicked # focused in Chrome, but not shown by it; its opacity
      // may end its fade a frame after the check is gone)
      const back = await until(() => page.evaluate(copyState(name)), s => !s.check && s.color === before.color && s.opacity === '0')
        ?? await page.evaluate(copyState(name));
      if (back.check || back.color !== before.color) problems.push(`${what}: the # not back after its check`);
      else if (back.opacity !== '0') problems.push(`${what}: the # at opacity ${back.opacity} after its check, the pointer off the heading`);
      const seen = await page.evaluate('__seen');
      if (seen) problems.push(`${what}: the # in ${seen} while its check faded`);
    }
  };
  await chrome.withPage(url, { width: 1400, height: 500 }, async page => {
    await copy(page, "1400px, a heading's # clicked", 'results', 'mouse');
    await copy(page, "1400px, a theorem's # clicked", 'theorem', 'mouse');
    // a second click while the note shows, with each text the live region
    // holds after a task from then on
    const mark = (box => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2])((await page.evaluate(copyState('theorem'))).link);
    const click = async () => {
      await page.mouse('moved', ...mark, { button: 'none', buttons: 0 });
      await page.mouse('pressed', ...mark);
      await page.mouse('released', ...mark);
    };
    await click();
    const watched = await until(() => page.evaluate(`(() => {
      const region = [...document.querySelectorAll('[role="status"], [aria-live]')].find(el => el.textContent === ${JSON.stringify(labels.linkCopied)});
      if (!region) return false;
      window.__said = [];
      new MutationObserver(() => __said.push(region.textContent)).observe(region, { childList: true, subtree: true, characterData: true });
      return true;
    })()`));
    if (!watched) problems.push("1400px, a theorem's # clicked again: no note");
    else {
      await click();
      const said = await until(() => page.evaluate('__said'), texts => texts.at(-1) === labels.linkCopied) ?? await page.evaluate('__said');
      if (!said.includes('')) problems.push(`1400px, a theorem's # clicked twice: the live region's texts ${JSON.stringify(said)}, not emptied first`);
      // (one check, gone once its time is over)
      const checks = () => page.evaluate(`${hashLinks}.theorem.querySelectorAll('svg').length`);
      const held = await checks();
      if (held !== 1) problems.push(`1400px, a theorem's # clicked twice: ${held} checks`);
      if (await until(checks, n => n === 0, 4000) === null) problems.push("1400px, a theorem's # clicked twice: its check there after 4s");
    }
    // the reference, near the window's bottom, scrolled to the heading
    // at the window's top, as the target
    await page.evaluate(`${hashLinks}.reference.scrollIntoView({ block: 'end', behavior: 'instant' })`);
    await page.frame();
    const [left, top, right, bottom] = await page.evaluate(`(r => [r.left, r.top, r.right, r.bottom])(${hashLinks}.reference.getBoundingClientRect())`);
    const at = [(left + right) / 2, (top + bottom) / 2];
    await page.evaluate(recording);
    await page.mouse('moved', ...at, { button: 'none', buttons: 0 });
    await page.mouse('pressed', ...at);
    await page.mouse('released', ...at);
    await page.evaluate(stillFrames);
    const [head, target] = await page.evaluate(`(h => [h.getBoundingClientRect().top, h.matches(':target')])(document.getElementById('results'))`);
    if (!(head >= 0 && head <= 40) || !target) problems.push(`1400px, the reference to the section clicked: the heading at ${Math.round(head)}px${target ? '' : ', not the target'}`);
  });
  await chrome.withPage(url, { width: 1400, height: 500, forcedColors: true }, async page => {
    await copy(page, "1400px, forced colors, a heading's # clicked", 'results', 'mouse');
  });
  await chrome.withPage(url, { width: 390, height: 844 }, async page => {
    await copy(page, '390px, a heading tapped', 'more', 'tap');
    await copy(page, '390px, a theorem tapped', 'theorem', 'tap');
  });
  // (writing to the clipboard rejected, as for some pages opened from a file)
  await chrome.withPage(url, { width: 1400, height: 500,
    before: `navigator.clipboard.writeText = () => Promise.reject(new DOMException('refused', 'NotAllowedError'))` }, async page => {
    await copy(page, "1400px, a heading's # clicked", 'results', 'mouse', true);
  });
  // (a canvas that reads back filled, as in Tor Browser: strokes of some
  // width; or with noise in every other pixel's alpha, as a browser that
  // guards against fingerprinting adds: strokes as wide as without it)
  for (const [how, change, wanted] of [['filled', 'image.data.fill(255)', stroke => stroke > 0],
    ['with noise', 'for (let i = 3; i < image.data.length; i += 8) image.data[i] += 3', stroke => Math.abs(stroke - clean) <= 0.12 * clean]]) {
    await chrome.withPage(url, { width: 1400, height: 500, before: `(get => {
      CanvasRenderingContext2D.prototype.getImageData = function (...args) {
        const image = get.apply(this, args);
        ${change};
        return image;
      };
    })(CanvasRenderingContext2D.prototype.getImageData)` }, async page => {
      await page.evaluate(`${hashLinks}.results.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' })`);
      const at = (box => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2])((await page.evaluate(copyState('results'))).link);
      await page.mouse('moved', ...at, { button: 'none', buttons: 0 });
      await page.mouse('pressed', ...at);
      await page.mouse('released', ...at);
      const checked = await until(() => page.evaluate(copyState('results')), s => s.check?.opacity === '1');
      if (!wanted(checked?.check.stroke)) {
        problems.push(`1400px, a canvas read back ${how}: ${checked ? `the check's stroke ${checked.check.stroke?.toFixed(2)}px wide, ${clean?.toFixed(2)}px without noise` : 'no check'}`);
      }
    });
  }
  return problems;
}

// The search: a named theorem found by its head (or a numbered box by its
// title), first among the results, and Enter going to it; then, with "th"
// typed, which many entries start with (one letter does not match a kind
// word), ArrowDown three times from no
// highlighted row and ArrowUp once choosing the second, which Enter goes
// to; and test.tex's ε-ball found by
// \epsilon, with its ε typeset
async function filtering(chrome, file, doc) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1600 }, async page => {
    const problems = [];
    const head = await page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      const head = [...document.querySelectorAll('.newtheorem .head, .tcolorbox-title')]
        .find(h => h.querySelector(':scope > .tex8web-permalink')
          && (h.matches('.tcolorbox-title') || /\\(.+\\)/.test(h.textContent)));
      if (!input) return 'none';
      if (!head) return null;
      document.getElementById('tex8web-search').showPopover();
      input.focus();
      input.value = head.textContent.replace('#', '').replace(/\\.\\s*$/, '');
      input.dispatchEvent(new Event('input'));
      return head.querySelector('.tex8web-permalink').hash;
    })()`);
    if (head === 'none') return ['search: no field'];
    if (!head) return ['search: no named theorem or titled box to find'];
    const first = await page.evaluate(`document.querySelector('.tex8web-search-results a')?.hash`);
    if (first !== head) problems.push(`search: ${first} first, not the theorem ${head}`);
    const placeholder = await page.evaluate(`document.querySelector('.tex8web-search-field').placeholder`);
    if (placeholder !== labels.searchPage) problems.push(`search: placeholder "${placeholder}"`);
    const label = await page.evaluate(`document.querySelector('.tex8web-search-field').getAttribute('aria-label')`);
    if (label !== placeholder) problems.push(`search: named "${label}", not "${placeholder}"`);
    const hash = () => page.evaluate('location.hash');
    await page.press('Enter', 13);
    if (!await until(hash, h => h === head)) problems.push(`search: Enter went to ${await hash()}, not ${head}`);
    const second = await page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      document.getElementById('tex8web-search').showPopover();
      input.focus();
      input.value = 'th';
      input.dispatchEvent(new Event('input'));
      return document.querySelectorAll('.tex8web-search-results a')[1]?.hash;
    })()`);
    if (!second) problems.push('search: fewer than two entries with a word that starts with th');
    else {
      for (const [key, code] of [['ArrowDown', 40], ['ArrowDown', 40], ['ArrowDown', 40], ['ArrowUp', 38], ['Enter', 13]]) await page.press(key, code);
      if (!await until(hash, h => h === second)) problems.push(`search: arrows and Enter went to ${await hash()}, not ${second}`);
    }
    const ball = await page.evaluate(`(() => {
      if (!document.getElementById('term-ball')) return null;
      const input = document.querySelector('.tex8web-search-field');
      input.value = '\\\\epsilon ball';
      input.dispatchEvent(new Event('input'));
      const a = document.querySelector('.tex8web-search-results a');
      return [a?.hash, !!a?.querySelector('mjx-container')];
    })()`);
    if (!ball) {
      if (doc.name === 'test') problems.push('search: no term to find by its TeX');
    } else if (ball[0] !== '#term-ball' || !ball[1]) {
      problems.push(`search: \\epsilon ball found ${ball[0]}, ${ball[1] ? '' : 'not '}typeset`);
    }
    return problems;
  });
}

// A term in a part's heading, found by the search as that part only, as a
// term in another heading is (the results before the text's matches)
async function partTerm(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1600 }, async page => {
    const found = await page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      input.value = 'field';
      input.dispatchEvent(new Event('input'));
      return [...document.querySelectorAll('.tex8web-search-results [role="option"]:not(.tex8web-search-text) a')].map(a => a.hash);
    })()`);
    return found.join() === '#the-field-part' ? [] : [`search: "field" found ${found.join(', ') || 'nothing'}, not the part #the-field-part alone`];
  });
}

// The search on a page without a table of contents: a heading found by
// its title, first among the results
async function untabled(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1400 }, async page => {
    const [found, want] = await page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      input.value = 'second';
      input.dispatchEvent(new Event('input'));
      const heading = [...document.querySelectorAll('main h3[id]')].find(h => h.textContent.includes('Second'));
      return [document.querySelector('.tex8web-search-results a')?.hash, heading && '#' + heading.id];
    })()`);
    return want && found === want ? [] : [`no table of contents: "second" found ${found} first, not the heading ${want}`];
  });
}

// The search's forms on test-search.tex: its close button on the search
// button's place, to the pixel, in the sidebar at 1400 and 800px and across
// a phone's screen at 390px; the sidebar as wide as the room right of the
// text less a gap of a quarter of the room over 24rem, from 1rem to 3rem,
// and at least 24rem; a list that fits not scrolling, and one that does not
// scrolling inside the search, which ends at the window's end; the bar
// shown while the search is open, also after the window narrows from wide
// and after the search closes; and on a phone, the open drawer making the
// bar and the text inert, which a resize to wide undoes and a resize back
// does again; on a phone, the page still under the open drawer, and
// scrolling under an empty search, which puts the keyboard away
async function searchForms(chrome, file) {
  const url = pathToFileURL(file).href, problems = [];
  const rem = 16;
  for (const [width, height] of [[1400, 900], [800, 800], [390, 844]]) {
    await chrome.withPage(url, { width, height }, async page => {
      const at = await page.evaluate(`(async () => {
        const rect = el => (r => [r.x, r.y, r.width, r.height].join())(el.getBoundingClientRect());
        const button = rect(document.querySelector('.tex8web-search-button'));
        const pop = document.getElementById('tex8web-search');
        pop.showPopover();
        const body = document.body, style = getComputedStyle(body);
        const room = innerWidth - (body.getBoundingClientRect().right - parseFloat(style.paddingRight));
        return { button, close: rect(pop.querySelector('.tex8web-search-close')), width: pop.getBoundingClientRect().width, room };
      })()`);
      if (at.close !== at.button) problems.push(`${width}px: the close button at ${at.close}, not on the search button at ${at.button}`);
      const want = width < 48 * rem ? width : Math.max(24 * rem, at.room - Math.min(Math.max(rem, (at.room - 24 * rem) / 4), 3 * rem));
      if (Math.abs(at.width - want) > 0.5) problems.push(`${width}px: the search ${at.width}px wide, not ${want}px (${at.room}px right of the text)`);
    });
  }
  await chrome.withPage(url, { width: 1400, height: 500 }, async page => {
    const state = query => page.evaluate(`(() => {
      const pop = document.getElementById('tex8web-search'), body = pop.querySelector('.tex8web-search-body');
      const input = pop.querySelector('.tex8web-search-field');
      input.value = ${JSON.stringify(query)};
      input.dispatchEvent(new Event('input'));
      return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done({
        scrolls: pop.classList.contains('tex8web-search-scrolls'), overflow: getComputedStyle(body).overflowY,
        bottom: pop.getBoundingClientRect().bottom, more: body.scrollHeight > body.clientHeight + 1 }))));
    })()`);
    await page.evaluate(`document.getElementById('tex8web-search').showPopover()`);
    const few = await state('monoid');
    if (few.scrolls || few.overflow !== 'hidden' || few.more) problems.push(`"monoid": the results ${JSON.stringify(few)}, not still`);
    const many = await state('the');
    if (!many.scrolls || many.overflow !== 'auto' || !many.more || Math.abs(many.bottom - 500) > 0.5) {
      problems.push(`"the": the results ${JSON.stringify(many)}, not scrolling inside a search to the window's end`);
    }
  });
  await chrome.withPage(url, { width: 1400, height: 900 }, async page => {
    await page.evaluate(`scrollTo({ top: document.documentElement.scrollHeight / 2, behavior: 'instant' })`);
    await page.press('/', 191);
    await page.resize(390, 844);
    const away = `document.querySelector('.tex8web-controls').classList.contains('tex8web-away')`;
    await page.frame();
    if (await page.evaluate(away)) problems.push('narrowed with the search open: the bar hidden');
    await page.press('Escape', 27);
    await page.frame();
    if (await page.evaluate(away)) problems.push('narrowed with the search open, then Escape: the bar hidden');
  });
  await chrome.withPage(url, { width: 390, height: 844 }, async page => {
    // (what the pointer is over right of the drawer, near the window's end)
    const covered = `document.elementFromPoint(innerWidth - 10, innerHeight / 2)?.matches('.tex8web-toc-cover')`;
    const toc = `document.getElementById('tex8web-toc')`;
    await page.evaluate(`${toc}.showPopover()`);
    if (!await page.evaluate(covered)) problems.push('the drawer open: the text beside it under the pointer');
    await page.resize(1400, 900);
    await page.frame();
    if (await page.evaluate(covered)) problems.push('the drawer open, widened: the text covered');
    await page.resize(390, 844);
    await page.frame();
    if (!await page.evaluate(`${toc}.matches(':popover-open')`)) problems.push('the drawer open, widened and narrowed again: closed');
    else if (!await page.evaluate(covered)) problems.push('the drawer open, narrowed again: the text beside it under the pointer');
    await page.tap(380, 422);
    if (!await until(() => page.evaluate(`!${toc}.matches(':popover-open')`))) problems.push('a tap beside the drawer left it open');
    else if (await page.evaluate(covered)) problems.push('the drawer closed: the text covered');
  });
  // On a phone, the open drawer: a swipe over it or beside it leaves the
  // page where it is. Closing, its dim drops at once: Safari tints the
  // strip under its toolbar from a fading dim, and kept that tint
  await chrome.withPage(url, { width: 390, height: 844 }, async page => {
    const from = await page.evaluate(`(() => {
      const top = Math.round((document.documentElement.scrollHeight - innerHeight) / 2);
      scrollTo({ top, behavior: 'instant' });
      document.getElementById('tex8web-toc').showPopover();
      return top;
    })()`);
    await page.frame();
    for (const [x, where] of [[380, 'beside'], [60, 'over']]) {
      await page.swipe(x, 600, -200);
      const y = await page.evaluate('scrollY');
      if (Math.abs(y - from) > 0.5) problems.push(`the drawer open on a phone: a swipe ${where} it moved the page from ${from}px to ${Math.round(y)}px`);
    }
    const dim = await page.evaluate(`(() => {
      const toc = document.getElementById('tex8web-toc');
      if (!toc.matches(':popover-open')) return 'none: the drawer was closed by the swipes';
      toc.hidePopover();
      return getComputedStyle(toc).outlineColor;
    })()`);
    if (!/^rgba\(.*, 0\)$|transparent/.test(dim)) problems.push(`the drawer closing on a phone: its dim ${dim}, not gone at once`);
  });
  // On a phone, the drawer closed while it opens slides out from where it
  // was
  await chrome.withPage(url, { width: 390, height: 844 }, async page => {
    const shown = await page.evaluate(`(async () => {
      const toc = document.getElementById('tex8web-toc');
      toc.showPopover();
      await new Promise(go => setTimeout(go, 100));
      toc.hidePopover();
      await new Promise(go => setTimeout(go, 100));
      return toc.checkVisibility() && toc.getBoundingClientRect().right > 0;
    })()`);
    if (!shown) problems.push('the drawer closed while it opened: gone at once, not sliding out');
  });
  // On a phone, the search open with no results: a swipe below the field's
  // row scrolls the page and puts the keyboard away, and a tap there
  // reaches the page, and both leave the search open and the bar in view;
  // the back gesture closes it and leaves the bar in view; reopened by a tap with a query kept, the search has the
  // focus
  // (a phone's keyboard shrinks only the visual viewport, which Chrome
  // shrinks only by a pinch, so the check sets one of its own. Escape is
  // a close request, as the back gesture of Android is; the page's own
  // Escape handler is stopped here, before it runs.)
  const keyboard = `Object.defineProperty(window, 'visualViewport', { value: Object.assign(new EventTarget(), { offsetTop: 0, height: 400, scale: 1 }) })`;
  const back = `addEventListener('keydown', event => { if (event.key === 'Escape') event.stopImmediatePropagation(); }, true)`;
  await chrome.withPage(url, { width: 390, height: 844, before: `${keyboard}; ${back}` }, async page => {
    const pop = `document.getElementById('tex8web-search')`;
    const from = await page.evaluate(`(() => {
      const top = Math.round((document.documentElement.scrollHeight - innerHeight) / 2);
      scrollTo({ top, behavior: 'instant' });
      ${pop}.showPopover();
      document.querySelector('.tex8web-search-field').focus();
      return top;
    })()`);
    await page.frame();
    await page.swipe(195, 600, -200);
    const [y, open] = await page.evaluate(`[scrollY, ${pop}.matches(':popover-open')]`);
    if (await page.evaluate(`document.activeElement === document.querySelector('.tex8web-search-field')`)) {
      problems.push('the empty search open on a phone: a swipe below it left the field focused, with the keyboard up');
    }
    if (y < from + 100) problems.push(`the empty search open on a phone: a swipe below it moved the page from ${from}px to ${Math.round(y)}px`);
    if (!open) problems.push('the empty search open on a phone: a swipe below it closed it');
    const bar = `document.querySelector('.tex8web-controls').classList.contains('tex8web-away')`;
    if (await page.evaluate(bar)) problems.push('the empty search open on a phone: a swipe below it hid the bar');

    await page.evaluate(`addEventListener('click', event => { window.tapped = event.target !== document.getElementById('tex8web-search'); }, { once: true, capture: true })`);
    await page.tap(195, 600);
    if (!await until(() => page.evaluate('window.tapped'), Boolean, 1000)) problems.push('the empty search open on a phone: a tap below it did not reach the page');
    if (!await page.evaluate(`${pop}.matches(':popover-open')`)) problems.push('the empty search open on a phone: a tap below it closed it');
    await page.press('Escape', 27);
    if (!await until(() => page.evaluate(`!${pop}.matches(':popover-open')`))) problems.push('the search open on a phone: a close request, as the back gesture, left it open');
    if (await page.evaluate(bar)) problems.push('the search closed on a phone after the page scrolled under it: the bar hidden');
    // (reopened by a tap with a query kept: no keyboard, so the field is
    // not focused, and the search itself is, for a screen reader)
    const [bx, by] = await page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      input.value = 'monoid';
      input.dispatchEvent(new Event('input'));
      const box = document.querySelector('.tex8web-search-button').getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    })()`);
    await page.tap(bx, by);
    const focus = await until(() => page.evaluate(`${pop}.matches(':popover-open') && document.activeElement.id`));
    if (focus !== 'tex8web-search') problems.push(`the search reopened by a tap with a query kept: the focus on "${focus ?? await page.evaluate('document.activeElement.className')}", not the search`);
  });
  return problems;
}

// The search's opening and closing on test-search.tex, with its
// transitions paused and stepped through: at 1400px the magnifier
// starting from and ending on the search button's magnifier, and riding
// the panel's moving edge between; the results and the typed text in
// their places throughout; at 390px the magnifier from and to the
// button's too; on both, the field faded out at the start of the opening
// and the end of the closing; the closed search no longer drawn once
// its transitions have ended; no transition when the window crosses
// 48rem with the search open; and under reduced motion, no transition
async function searchMotion(chrome, file) {
  const url = pathToFileURL(file).href, problems = [];
  // the parts' places at each step of the opening or closing, which the
  // page has started: f of the slide's time
  const steps = (page, how) => page.evaluate(`(async () => {
    const pop = document.getElementById('tex8web-search');
    const input = pop.querySelector('.tex8web-search-field');
    if (${JSON.stringify(how)} === 'open') {
      input.value = 'sigma';
      pop.showPopover();
      input.dispatchEvent(new Event('input'));
    } else pop.hidePopover();
    const moves = document.getAnimations().filter(a => a.effect.target === pop || pop.contains(a.effect.target));
    for (const a of moves) a.pause();
    const x = el => el.getBoundingClientRect().x;
    const frames = [];
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      // (each transition at f of its own time, short of its end, when a
      // closed search is no longer drawn)
      for (const a of moves) {
        const { endTime } = a.effect.getComputedTiming();
        a.currentTime = Math.min(f * endTime, endTime - 0.1);
      }
      frames.push({ f, pop: x(pop), glass: x(pop.querySelector('.tex8web-search-glass svg')),
        button: x(document.querySelector('.tex8web-search-button svg')), field: x(input),
        body: x(pop.querySelector('.tex8web-search-body')), faded: Number(getComputedStyle(input).opacity) });
    }
    for (const a of moves) a.finish();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return { moves: moves.length, frames, drawn: getComputedStyle(pop).display !== 'none' };
  })()`);
  const near = (a, b) => Math.abs(a - b) <= 0.5;
  for (const [width, height] of [[1400, 900], [390, 844]]) {
    await chrome.withPage(url, { width, height }, async page => {
      const opening = await steps(page, 'open'), closing = await steps(page, 'close');
      if (closing.drawn) problems.push(`${width}px: the closed search still drawn after its transitions`);
      for (const [how, { moves, frames }] of [['opening', opening], ['closing', closing]]) {
        if (!moves) {
          problems.push(`${width}px, ${how}: no transitions`);
          continue;
        }
        const start = how === 'opening' ? frames[0] : frames.at(-1), open = how === 'opening' ? frames.at(-1) : frames[0];
        if (!near(start.glass, start.button)) problems.push(`${width}px, ${how}: the magnifier at ${start.glass}px when closed, not on the button's at ${start.button}px`);
        if (start.faded > 0.01) problems.push(`${width}px, ${how}: the field's opacity ${start.faded} when closed`);
        if (open.faded < 0.99) problems.push(`${width}px, ${how}: the field's opacity ${open.faded} when open`);
        for (const frame of frames) {
          if (width < 768) continue;
          if (!near(frame.body, open.body) || !near(frame.field, open.field)) {
            problems.push(`${width}px, ${how} at ${frame.f}: the results at ${frame.body}px and the field at ${frame.field}px, not in place`);
          }
          // (the magnifier keeps its distance from the panel's moving edge
          // until it is on the button)
          const ride = frame.glass - frame.pop, rest = open.glass - open.pop;
          if (!near(ride, rest) && !near(frame.glass, frame.button)) {
            problems.push(`${width}px, ${how} at ${frame.f}: the magnifier ${ride}px from the panel's edge, not ${rest}px`);
          }
        }
      }
    });
  }
  // (the window narrowed and widened past 48rem with the search open:
  // the search kept open in each form, with no motion)
  await chrome.withPage(url, { width: 1400, height: 900 }, async page => {
    await page.evaluate(`document.getElementById('tex8web-search').showPopover()`);
    await finished(page);
    for (const [width, height, how] of [[390, 844, 'narrowed'], [1400, 900, 'widened']]) {
      await page.resize(width, height);
      const moving = await page.evaluate(`(async () => {
        await new Promise(requestAnimationFrame);
        return document.getElementById('tex8web-search').getAnimations({ subtree: true }).length;
      })()`);
      if (moving) problems.push(`${how} past 48rem: ${moving} transitions in the open search`);
    }
  });
  await chrome.withPage(url, { width: 1400, height: 900, reducedMotion: true }, async page => {
    const { moves } = await steps(page, 'open');
    if (moves) problems.push(`reduced motion: ${moves} transitions on opening`);
  });
  return problems;
}

// The search's keys and button on test-search.tex at 1400px: Control-K
// opening it at its field and closing it; the button opening it; Escape
// closing it with the focus back on the button; a short selection on the
// page searched for at the opening; the row under the mouse highlighted,
// and the arrows going on from it once the mouse has left; the window
// narrowed past 48rem with the search open, which keeps it open with its
// field's focus and selection; and widened again without the field's
// focus, which leaves the focus where it was.
async function searchKeys(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const problems = [];
    const state = () => page.evaluate(`(() => {
      const pop = document.getElementById('tex8web-search'), input = pop.querySelector('.tex8web-search-field');
      const rows = [...pop.querySelectorAll('[role="option"]')];
      return { open: pop.matches(':popover-open'), field: document.activeElement === input,
        button: document.activeElement?.matches('.tex8web-search-button'), value: input.value,
        selected: [input.selectionStart, input.selectionEnd], lit: rows.findIndex(li => li.ariaSelected === 'true') };
    })()`);
    await page.press('k', 75, 2);
    if (!(await until(state, s => s.open && s.field))) problems.push('Control-K did not open the search at its field');
    await page.press('k', 75, 2);
    if (!(await until(state, s => !s.open))) problems.push('Control-K did not close the open search');
    const [x, y] = await page.evaluate(`(() => {
      const r = document.querySelector('.tex8web-search-button').getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    })()`);
    await page.mouse('moved', x, y);
    await page.mouse('pressed', x, y);
    await page.mouse('released', x, y);
    if (!(await until(state, s => s.open && s.field))) problems.push('the button did not open the search at its field');
    await page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      input.value = 'variance';
      input.dispatchEvent(new Event('input'));
    })()`);
    // (the second row's middle once the opening has played, then a point
    // left of the search)
    await finished(page);
    const [rx, ry] = await page.evaluate(`(() => {
      const r = document.querySelectorAll('.tex8web-search-results [role="option"]')[1].getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    })()`);
    await page.mouse('moved', rx, ry);
    const hovered = await until(state, s => s.lit === 1);
    if (!hovered) problems.push(`the mouse over the second row highlighted row ${(await state()).lit}`);
    await page.mouse('moved', 200, ry);
    if (hovered && !(await until(state, s => s.lit < 0))) problems.push('the mouse left the search: its row still highlighted');
    await page.press('ArrowDown', 40);
    const next = (await state()).lit;
    if (hovered && next !== 2) problems.push(`Down after the mouse left the second row highlighted row ${next}, not the third`);
    await page.press('Escape', 27);
    const closed = await until(state, s => !s.open);
    if (!closed?.button) problems.push('Escape did not close the search with the focus on its button');
    if (closed && closed.value !== 'variance') problems.push(`Escape left "${closed.value}" in the field, not the query`);
    await page.evaluate(`(() => {
      const text = [...document.querySelectorAll('main p')].map(p => p.firstChild).find(n => n?.nodeType === 3 && /\\w{4}/.test(n.data));
      const at = text.data.search(/\\w{4}/), range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + text.data.slice(at).match(/\\w+/)[0].length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      window.picked = range.toString();
    })()`);
    await page.press('k', 75, 2);
    const seeded = await until(state, s => s.open);
    const picked = await page.evaluate('window.picked');
    if (seeded?.value !== picked) problems.push(`a selection of "${picked}" opened the search with "${seeded?.value}"`);
    await page.evaluate(`document.querySelector('.tex8web-search-field').setSelectionRange(1, 3)`);
    await page.resize(700, 900);
    await page.frame();
    const narrow = await state();
    if (!narrow?.open || !narrow.field || narrow.selected.join() !== '1,3') {
      problems.push(`narrowed past 48rem, the search was ${JSON.stringify(narrow)}, not open with its field's focus and selection`);
    }
    await page.evaluate('document.activeElement.blur()');
    await page.resize(1400, 900);
    await page.frame();
    const widened = await state();
    if (!widened?.open || widened.field) problems.push(`widened past 48rem without the field's focus, the search was ${JSON.stringify(widened)}, not open without it`);
    return problems;
  });
}

// The search's rows on test-search-rows, at 1400 and 390px: no row with
// a mark past its edge or wider than its line; a row of a matrix shows
// its row's cells, a row of an aligned display its own line, and a long
// display a piece of its line; statements on two lines, named by their
// first line, with their head in the description, also for a statement
// restated in an appendix; "N uses" with an abbreviation; the places of
// proofs and footnotes; the corrected query in the text's color; the
// status; no name with a digit after a word and a period, as a
// footnote's mark made; and the empty search's kinds, which a click puts
// in the field and one Backspace takes out
async function searchRows(chrome, file) {
  const problems = [];
  const rows = (page, query) => page.evaluate(`(async () => {
    const pop = document.getElementById('tex8web-search'), input = pop.querySelector('.tex8web-search-field');
    if (!pop.matches(':popover-open')) pop.showPopover();
    input.value = ${JSON.stringify(query)};
    input.dispatchEvent(new Event('input'));
    await new Promise(go => setTimeout(go, 100));
    const text = el => el ? el.textContent.replace(/\\s+/g, ' ').trim() : '';
    const names = ids => (ids ?? '').split(' ').map(id => text(document.getElementById(id))).join(' | ');
    return [...pop.querySelectorAll('.tex8web-search-results > li')].map(li => {
      li.style.contentVisibility = 'visible';
      const line = li.querySelector('.tex8web-search-line'), box = line?.getBoundingClientRect();
      const name = li.cloneNode(true);
      name.querySelectorAll('[aria-hidden="true"], .tex8web-search-where').forEach(el => el.remove());
      return { note: li.matches('.tex8web-search-note'), text: text(li), line: text(line), place: text(li.querySelector('a > .tex8web-search-where')),
        name: li.hasAttribute('aria-labelledby') ? names(li.getAttribute('aria-labelledby')) : text(name),
        described: names(li.getAttribute('aria-describedby')), shown: text(li.querySelector('.tex8web-search-shown')),
        display: !!line?.querySelector('.tex8web-search-display'), cells: !!line?.querySelector('mjx-mtr'),
        past: !!line && ([...line.querySelectorAll('mark, .tex8web-search-hit')].some(m => m.getBoundingClientRect().right > box.right + 1)
          || line.scrollWidth > line.clientWidth + 1) };
    });
  })()`);
  const url = pathToFileURL(file).href;
  for (const width of [1400, 390]) {
    await chrome.withPage(url, { width, height: 900 }, async page => {
      const say = message => problems.push(`${width}px: ${message}`);
      for (const query of ['matrix', 'psd', 'proof:', '-1 1', 'beta^T X', 'S(β)', 'tanh', 'sigma_0', 'aicc', 'lasso', 'zero', 'kernel', 'spectral']) {
        const past = (await rows(page, query)).filter(row => row.past);
        if (past.length) say(`"${query}": rows with a mark past their edge: ${past.map(row => row.text).join(' | ')}`);
      }
      const matrix = (await rows(page, '-1 1')).filter(row => !row.note);
      if (matrix.length !== 1 || matrix[0].cells || matrix[0].line !== '−11−1−1') say(`"-1 1": ${JSON.stringify(matrix)}, not the cells of the matrix's second row`);
      const aligned = (await rows(page, 'beta^T X')).filter(row => !row.note);
      if (aligned.length !== 1 || !aligned[0].line.startsWith('=') || aligned[0].line.includes('S(')) say(`"beta^T X": ${JSON.stringify(aligned)}, not the alignment's second line`);
      const long = (await rows(page, 'tanh')).filter(row => !row.note);
      if (long.length !== 1 || !long[0].display || !long[0].line.startsWith('…')) say(`"tanh": ${JSON.stringify(long)}, not a piece of the display's line`);
      const theorems = await rows(page, 'thm:');
      const unnamed = theorems.find(row => row.name.startsWith('Let'));
      if (!unnamed || !unnamed.described.startsWith('Theorem 1.5')) say(`"thm:": no statement shown by its first words, described by its head: ${JSON.stringify(theorems)}`);
      const restated = (await rows(page, 'spectral')).filter(row => row.name === 'Spectral bound').map(row => row.described);
      if (restated.join() !== 'Theorem 1.3 in 1 Quadratic forms,Theorem 1.3 in A Restated results') say(`"spectral": the restated statement's rows were described as ${restated.join(', ')}`);
      const term = await rows(page, 'positive');
      if (term.length !== 1 || term[0].name !== 'positive semi-definite' || term[0].described !== '4 uses') say(`"positive": ${JSON.stringify(term)}, not the term with 4 uses`);
      const places = (await rows(page, 'proof:')).map(row => row.place);
      const expected = ['Proof of Theorem 1.3 (Spectral bound)', 'Proof of Lemma 1.6', 'Proof (Uniqueness of decomposition)', 'Proof of the trace identity', 'Proof in 1 Quadratic forms'];
      if (places.join() !== expected.map(place => `in ${place}`).join()) say(`"proof:" placed the proofs ${places.join(', ')}`);
      const note = (await rows(page, 'characteristic'))[0];
      if (note?.place !== 'in Footnote 1' || !note.line.startsWith('The characteristic')) say(`"characteristic": ${JSON.stringify(note)}, not the footnote's text in Footnote 1`);
      const corrected = (await rows(page, 'matirx'))[0];
      if (!corrected?.note || corrected.shown !== 'matrix') say(`"matirx": ${JSON.stringify(corrected)} first, not the note with the corrected query`);
      for (const query of ['matrix', 'polynomial', 'proof:']) {
        const bare = (await rows(page, query)).filter(row => /\p{L}[.,]\d/u.test(row.name));
        if (bare.length) say(`"${query}": names with a digit after a word: ${bare.map(row => row.name).join(' | ')}`);
      }
      await rows(page, 'positive');
      const status = await until(() => page.evaluate(`document.querySelector('.tex8web-search-status').textContent`), text => text === '1 result', 2000);
      if (status !== '1 result') say(`"positive": the status read "${status}", not "1 result"`);
      // (the empty search)
      await rows(page, '');
      const kinds = await page.evaluate(`(() => {
        const box = document.getElementById('tex8web-search-kinds'), input = document.querySelector('.tex8web-search-field');
        return { shown: box.checkVisibility(), described: input.getAttribute('aria-describedby'), body: !document.querySelector('.tex8web-search-body').hidden,
          chips: [...box.children].map(el => el.matches('.tex8web-search-break') ? '|' : el.textContent) };
      })()`);
      const chips = 'Section 3,Term 2,|,Definition 2,Equation 2,Lemma 1,Proof 5,Remark 1,Theorem 3';
      if (!kinds.shown || kinds.described !== 'tex8web-search-kinds' || kinds.chips.join() !== chips) say(`the empty search: ${JSON.stringify(kinds)}, not the kinds ${chips}`);
      const added = await page.evaluate(`(async () => {
        const input = document.querySelector('.tex8web-search-field');
        [...document.querySelectorAll('.tex8web-search-kind')].find(chip => chip.textContent.startsWith('Lemma')).click();
        const value = input.value, focused = document.activeElement === input;
        const rows = document.querySelectorAll('.tex8web-search-results [role="option"]').length;
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
        return { value, focused, rows, after: input.value };
      })()`);
      if (added.value !== 'lemma: ' || !added.focused || added.rows !== 1 || added.after !== '') say(`a click on Lemma: ${JSON.stringify(added)}, not "lemma: " with one row, which Backspace took out`);
    });
  }
  // (the highlighted row's "N uses" drawn over its highlight; the drawer
  // opening over the search, which stays open, and Escape closing the
  // drawer first)
  await chrome.withPage(url, { width: 900, height: 900 }, async page => {
    const say = message => problems.push(`900px: ${message}`);
    await rows(page, 'positive');
    await page.press('ArrowDown', 40);
    const top = await page.evaluate(`(() => {
      const uses = document.querySelector('[aria-selected="true"] .tex8web-search-uses');
      if (!uses) return 'no highlighted row with uses';
      uses.style.pointerEvents = 'auto';
      const box = uses.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      uses.style.pointerEvents = '';
      return hit === uses ? '' : hit?.outerHTML.slice(0, 80);
    })()`);
    if (top) say(`"positive": the highlighted row's uses under ${top}`);
    const open = `[document.getElementById('tex8web-toc'), document.getElementById('tex8web-search')].map(el => el.matches(':popover-open')).join()`;
    if (await page.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--tex8web-layout').trim()`) !== 'narrow') say('not the narrow layout');
    await page.evaluate(`document.getElementById('tex8web-toc').showPopover()`);
    const both = await page.evaluate(open);
    await page.press('Escape', 27);
    const escaped = await page.evaluate(open);
    if (both !== 'true,true' || escaped !== 'false,true') say(`the drawer opened over the search left the drawer and the search ${both}, and Escape ${escaped}`);
  });
  // (on a touch screen, a kept query reopens without the keyboard, and the
  // first tap on the field selects it, so that typing replaces it; a
  // second tap puts the caret at its end)
  await chrome.withPage(url, { width: 390, height: 844, touch: true }, async page => {
    const field = () => page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field'), box = input.getBoundingClientRect();
      return { focused: document.activeElement === input, selected: [input.selectionStart, input.selectionEnd], at: [box.left + 20, box.top + box.height / 2] };
    })()`);
    await page.evaluate(`(() => {
      const pop = document.getElementById('tex8web-search');
      pop.showPopover();
      pop.querySelector('.tex8web-search-field').value = 'matrix';
      pop.hidePopover();
      pop.showPopover();
    })()`);
    await page.evaluate('Promise.all(document.getAnimations().map(animation => animation.finished))');
    const reopened = await field();
    await page.tap(...reopened.at);
    const first = await until(field, state => state.focused) ?? await field();
    await page.evaluate('document.activeElement.blur()');
    await until(field, state => !state.focused);
    await page.tap(...reopened.at);
    const second = await until(field, state => state.focused) ?? await field();
    if (reopened.focused || !first.focused || first.selected.join() !== '0,6' || second.selected.join() !== '6,6') {
      problems.push(`390px touch: the kept query reopened ${JSON.stringify(reopened)}, then the first tap left ${JSON.stringify(first)} and the second ${JSON.stringify(second)}`);
    }
  });
  return problems;
}

// The search open at 1400px, and a preview card opened by the mouse
// beside it: Escape in the search's field closes the card, and keeps the
// search open with its query, as it does with the focus on the page;
// Escape again closes the search
async function searchCard(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const problems = [];
    const state = `(() => {
      const pop = document.getElementById('tex8web-search');
      return { card: ${cardOpen}, open: pop.matches(':popover-open'), value: pop.querySelector('.tex8web-search-field').value };
    })()`;
    await page.evaluate(`document.querySelector('.newtheorem').scrollIntoView({ block: 'center' })`);
    await page.press('k', 75, 2);
    await page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      input.value = 'theorem';
      input.dispatchEvent(new Event('input'));
    })()`);
    await finished(page);
    const line = (await page.evaluate(cardState('theorem'))).lines[0];
    await page.mouse('moved', (line[0] + line[2]) / 2, (line[1] + line[3]) / 2, { button: 'none', buttons: 0 });
    const both = await until(() => page.evaluate(state), s => s.card);
    if (!both?.open || !(await page.evaluate(`document.activeElement.matches('.tex8web-search-field')`))) {
      return [`the theorem's link pointed at from the search: ${JSON.stringify(both ?? await page.evaluate(state))}, not the card and the search open, with the field's focus`];
    }
    await page.press('Escape', 27);
    const first = await until(() => page.evaluate(state), s => !s.card);
    if (!first || !first.open || first.value !== 'theorem') problems.push(`Escape with the card open: ${JSON.stringify(first ?? await page.evaluate(state))}, not the card closed and the search open with its query`);
    // (the focus on the page: the search's close watcher must not close
    // the search with the card)
    await page.evaluate(`document.activeElement.blur()`);
    await page.mouse('moved', 5, 5, { button: 'none', buttons: 0 });
    await until(() => page.evaluate(state), s => !s.card);
    await page.mouse('moved', (line[0] + line[2]) / 2, (line[1] + line[3]) / 2, { button: 'none', buttons: 0 });
    if (await until(() => page.evaluate(state), s => s.card)) {
      await page.press('Escape', 27);
      const page2 = await until(() => page.evaluate(state), s => !s.card);
      if (!page2 || !page2.open) problems.push(`Escape with the card open and the focus on the page: ${JSON.stringify(page2 ?? await page.evaluate(state))}, not the card closed and the search open`);
    } else problems.push('the theorem\'s link pointed at again, with the focus on the page: no card');
    await page.press('Escape', 27);
    if (!await until(() => page.evaluate(state), s => !s.open)) problems.push('Escape again: the search still open');
    return problems;
  });
}

// The search on test-search.tex: / opening it at its field; "3.2" finding
// the 3.2 in the text and not 13.2 or 3.21; "sigma" finding each σ and no
// Σ, and "Sigma" the Σ; "\in" finding ∈, and "in" words alone; "n-1" a
// formula with a minus sign; math typed in one line, or a TeX command,
// finding its formula, with the atoms it is in marked, and a heading with
// it, and a word inside a token, as max, not starting one; a phrase found
// across its emphasis, and followed: the page at its place, with the
// phrase marked after the reader scrolls and after Escape closes the
// search, which keeps the query, until the field changes or a contents
// entry or a footnote mark is followed; a word emphasized in a definition
// first among the results, and the index entry's two places; in a
// definition in the plain style, its upright word
// a term, and its italic text not; in a definition with more letters in
// its term than around its math, the term, and not the words around; a
// term split by the tie of its paragraph's last two words, whole, and
// two terms in two paragraphs apart; a
// heading not in the table of contents found in the text; each equation at
// its own anchor; a glossary entry; the count of results in the status;
// and, on a phone, / opening the search at its field, and with the
// keyboard up, the search from the top of the part of the window seen to
// the keyboard, its last result above the keyboard when scrolled to, and
// its top kept within the keyboard's height and at 0 under a pinch; while
// results cover the page, aria-modal, aria-expanded, a named list, and Tab
// going around the search; and a result tapped with the keyboard up
// scrolled to only once the keyboard is down
async function searching(chrome, file) {
  const url = pathToFileURL(file).href;
  const problems = [];
  // each result of a query: its hash, whether it lands on text, its words,
  // the words marked, and whether it is one of the text's matches
  const rows = (page, query) => page.evaluate(`(() => {
    const input = document.querySelector('.tex8web-search-field');
    input.value = ${JSON.stringify(query)};
    input.dispatchEvent(new Event('input'));
    return [...document.querySelectorAll('.tex8web-search-results [role="option"]')].map(li => {
      const a = li.querySelector('a');
      return { hash: a.hash, land: 'target' in a.dataset, text: li.matches('.tex8web-search-text'), words: li.textContent.replace(/\\s+/g, ' '),
        marked: [...li.querySelectorAll('mark, .tex8web-search-hit')].map(m => m.textContent).join('') };
    });
  })()`);
  await chrome.withPage(url, { width: 1400, height: 900 }, async page => {
    await page.press('/', 191);
    const slash = await until(() => page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      return document.activeElement === input && document.getElementById('tex8web-search').matches(':popover-open')
        && [input.value];
    })()`));
    if (!slash) problems.push('1400px: / did not open the search at its field');
    else if (slash[0]) problems.push(`1400px: / left "${slash[0]}" in the field`);
    // (a listener added after the page script's runs after it)
    await page.evaluate(`addEventListener('keydown', event => { window.slashKept = event.defaultPrevented; })`);
    await page.press('/', 191);
    if (await page.evaluate('window.slashKept')) problems.push('1400px: / kept from being typed in the search field');

    const number = (await rows(page, '3.2')).filter(row => row.text);
    if (number.length !== 1 || number[0].marked !== '3.2' || !number[0].words.includes('and 3.2 in a third')) {
      problems.push(`"3.2" found ${number.map(row => `"${row.words}"`).join(', ') || 'nothing'} in the text, not the 3.2 alone`);
    }
    // (the two σ of one paragraph share a row)
    for (const [query, expected] of [['sigma', 'σσ,σ'], ['Sigma', 'Σ']]) {
      const found = (await rows(page, query)).filter(row => row.text);
      const marked = found.map(row => row.marked.normalize('NFKD'));
      if (marked.join() !== expected) problems.push(`"${query}" found ${marked.join(', ') || 'nothing'} marked in the text, not ${expected}`);
    }
    const command = (await rows(page, '\\in')).filter(row => row.text).map(row => row.marked);
    const word = (await rows(page, 'in')).filter(row => row.text).map(row => row.marked.toLowerCase());
    if (command.join() !== '∈' || !word.length || word.some(marked => !/^(in)+$/.test(marked))) {
      problems.push(`"\\in" found ${command.join(', ') || 'nothing'}, and "in" ${word.join(', ') || 'nothing'}, in the text: not ∈, and words alone`);
    }
    const minus = (await rows(page, 'n-1')).filter(row => row.text);
    if (minus.length !== 1) problems.push(`"n-1" found ${minus.length} matches in the text, not the formula n − 1`);
    // (the marks' letters plain and sorted: a script's comes before its
    // base's in the page. The matches of one paragraph share a row, which
    // marks each: x_i beside \max_i and in a fraction, without the
    // fraction's other parts; a matrix in the second row of an alignment
    // whose first row holds one too)
    for (const [query, atoms] of [['x_i^2', '2ix'], ['x_i', '2ix,iixx'], ['xi', 'iixx'], ['1/2', '12'], ['(1/2)n', '12n'], ['a_{ij}', 'aij'],
      ['\\sigma^2', '2σ'], ['sigma^2', '2σ'], ['Sigma^2', ''], ['\\lambda^*', 'λ∗'], ['\\max', 'amx'], ['c^2', '2c'], ['\\in a', ''], ['g\\in G', 'Gg∈'],
      ['\\begin{pmatrix} b \\\\ 0 \\end{pmatrix}', '()0b']]) {
      const found = (await rows(page, query)).filter(row => row.text).map(row => [...row.marked.replace(/\s+/g, '').normalize('NFKC')].sort().join(''));
      if (found.join() !== atoms) problems.push(`"${query}" found ${found.join(', ') || 'nothing'} marked in the text, not ${atoms || 'nothing'}`);
    }
    // (what a query is looked for in, a formula typed in TeX, a typo, and
    // spellings that find each other)
    for (const [query, words] of [['$\\sigma$', 'σσ,σ'], ['\\frac{1}{2} n', '12n'], ['covariance matrix', 'covariancematrix'],
      ['eigenvlaues', 'eigenvalues'], ['\\widehat{\\theta}', 'ˆθ'], ['\\hat\\theta', 'ˆθ'], ['X^T X', 'XX⊤'], ['X^\\top X', 'XX⊤'],
      ['P(A|B)', '()ABP∣'], ['P(A \\mid B)', '()ABP∣']]) {
      const found = (await rows(page, query)).filter(row => row.text).map(row => [...row.marked.replace(/\s+/g, '').normalize('NFKC')].sort().join(''));
      const expected = words.split(',').map(word => [...word].sort().join('')).join();
      if (found.join() !== expected) problems.push(`"${query}" found ${found.join(', ') || 'nothing'} marked in the text, not ${expected}`);
    }
    // (a corrected word is named over the results)
    await rows(page, 'eigenvlaues');
    const notes = await page.evaluate(`[...document.querySelectorAll('.tex8web-search-results .tex8web-search-note')].map(li => li.textContent)`);
    const corrected = labels.showingFor.replace('{text}', 'eigenvalues');
    if (notes[0] !== corrected) problems.push(`"eigenvlaues" showed ${notes.map(note => `"${note}"`).join(', ') || 'no note'}, not "${corrected}"`);
    const norms = await rows(page, 'L^p');
    if (norms.length !== 1 || norms[0].text || !norms[0].words.normalize('NFKC').includes('The Lp norms')) {
      problems.push(`"L^p" found ${norms.map(row => `"${row.words}"`).join(', ') || 'nothing'}, not the heading of section 3 alone`);
    }

    // (in quotes, a phrase, marked whole across its emphasis)
    const phrase = (await rows(page, '"split phrase"')).filter(row => row.text);
    if (phrase.length !== 1 || phrase[0].marked !== 'split phrase') {
      problems.push(`"split phrase" found ${phrase.map(row => `"${row.marked}"`).join(', ') || 'nothing'} in the text, not the phrase across its emphasis`);
    } else {
      await page.evaluate(`document.querySelector('.tex8web-search-text a').click()`);
      const landed = await until(() => page.evaluate(`(() => {
        const range = CSS.highlights.get('tex8web-found')?.values().next().value;
        const box = range?.getBoundingClientRect();
        return range && [range.toString(), location.hash, box.top >= 0 && box.bottom <= innerHeight];
      })()`), landed => landed?.[2]);
      if (!landed || landed[0] !== 'split phrase' || landed[1] !== phrase[0].hash) {
        problems.push(`"split phrase" followed: ${landed ? `"${landed[0]}" marked at ${landed[1]}, not ${phrase[0].hash}` : 'nothing marked in the window'}`);
      }
      const marked = `CSS.highlights.has('tex8web-found')`;
      await page.evaluate(recording);
      const y = (await page.evaluate(stillFrames)).at(-1);
      await page.mouse('wheel', 700, 450, { deltaY: -100 });
      if (!await until(() => page.evaluate(`scrollY < ${y}`))) problems.push('"split phrase" followed: the wheel did not scroll the page');
      else if (!await page.evaluate(marked)) problems.push('"split phrase" no longer marked after the reader scrolled');
      await rows(page, '"split phras');
      if (await page.evaluate(marked)) problems.push('"split phrase" still marked after the field changed');
      await rows(page, '"split phrase"');
      await page.evaluate(`document.querySelector('.tex8web-search-text a').click()`);
      if (!await until(() => page.evaluate(marked))) problems.push('"split phrase" not marked when followed again, before Escape');
      else {
        await page.evaluate(`document.getElementById('tex8web-search').showPopover()`);
        await page.press('Escape', 27);
        const kept = await page.evaluate(`[document.getElementById('tex8web-search').matches(':popover-open'),
          document.querySelector('.tex8web-search-field').value, ${marked}]`);
        if (kept.join() !== 'false,"split phrase",true') {
          problems.push(`Escape: the search ${kept[0] ? 'open' : 'closed'}, "${kept[1]}" in its field, the phrase ${kept[2] ? '' : 'not '}marked`);
        }
      }
      const clears = [
        ['an entry of the table of contents was followed', `document.querySelector('.tableofcontents .sectionToc a').click()`],
        ['a footnote mark was followed', `[...document.querySelectorAll('.footnote-mark > a')].find(a => !a.closest('.footnotetext')).click()`],
      ];
      for (const [what, act] of clears) {
        await page.evaluate(`document.querySelector('.tex8web-search-text a').click()`);
        if (!await until(() => page.evaluate(marked))) problems.push(`"split phrase" not marked when followed again, before ${what}`);
        else {
          await page.evaluate(act);
          if (await page.evaluate(marked)) problems.push(`"split phrase" still marked after ${what}`);
        }
      }
    }

    const variance = await rows(page, 'variance');
    if (!variance[0]?.land || !/^variance in Definition 1\.1/.test(variance[0].words)) {
      problems.push(`"variance": "${variance[0]?.words}" first, not the word in Definition 1.1`);
    }
    const places = variance.filter(row => !row.text && row.hash.startsWith('#dx'));
    if (places.length !== 2) problems.push(`"variance": ${places.length} places from the index, not 2`);
    const group = await rows(page, 'group');
    if (!group[0]?.land || !/^group in Definition 2\.2/.test(group[0].words)) problems.push(`"group": "${group[0]?.words}" first, not the word in Definition 2.2`);
    const italic = (await rows(page, 'inverse')).filter(row => !row.text);
    if (italic.length) problems.push(`"inverse": the italic text of Definition 2.2 a term: ${italic.map(row => row.words).join(', ')}`);
    const measure = await rows(page, 'outer measure');
    if (!measure[0]?.land || !/^Lebesgue outer measure in Definition 2\.3/.test(measure[0].words)) {
      problems.push(`"outer measure": "${measure[0]?.words}" first, not the term of Definition 2.3`);
    }
    const normed = await rows(page, 'vector space');
    if (!/^normed vector-space in Definition 3\.1/.test(normed[0]?.words)) problems.push(`"vector space": "${normed[0]?.words}" first, not the term of Definition 3.1`);
    const ellipse = (await rows(page, 'ellipse')).filter(row => !row.text);
    if (!/^ ?ellipse in Definition 3\.1/.test(ellipse[0]?.words)) problems.push(`"ellipse": "${ellipse[0]?.words}" first, not the term of its paragraph alone`);
    const around = (await rows(page, 'is')).filter(row => !row.text);
    if (around.length) problems.push(`"is": the words around Definition 2.3's math terms: ${around.map(row => row.words).join(', ')}`);
    const unlisted = (await rows(page, 'notation')).filter(row => row.text);
    if (unlisted.length !== 1) problems.push(`"notation": ${unlisted.length} matches in the text, not the heading outside the table of contents`);
    // (the tags after an equation's anchor are as many as the anchors
    // after it, one for each number)
    for (const n of [1, 2, 3]) {
      const row = (await rows(page, `(${n})`)).find(row => !row.text);
      const placed = row && await page.evaluate(`(() => {
        let el = document.getElementById(${JSON.stringify(row.hash.slice(1))}), after = 0;
        for (el = el?.nextElementSibling; el?.matches('a[id]:empty'); el = el.nextElementSibling) after++;
        const tags = [...el?.querySelectorAll('mjx-labels mjx-mtr') ?? []].map(tag => tag.textContent);
        return tags.length > 0 && tags.length - 1 - after === tags.indexOf('(${n})');
      })()`);
      if (!placed) problems.push(`"(${n})": ${row ? `${row.hash}, not the anchor of equation (${n})` : 'no equation'}`);
    }
    const monoid = await rows(page, 'monoid');
    if (monoid[0]?.hash !== '#glo_monoid') problems.push(`"monoid": ${monoid[0]?.hash} first, not the glossary entry`);
    const status = `document.querySelector('.tex8web-search-status').textContent`;
    if (!await until(() => page.evaluate(status), said => said === `${monoid.length} results`)) {
      problems.push(`"monoid": the status "${await page.evaluate(status)}", not "${monoid.length} results"`);
    }
  });
  // (a phone's keyboard shrinks only the visual viewport, which Chrome
  // shrinks only by a pinch, so the check sets one of its own)
  const keyboard = `Object.defineProperty(window, 'visualViewport', { value: Object.assign(new EventTarget(), { offsetTop: 0, height: innerHeight, scale: 1 }) })`;
  await chrome.withPage(url, { width: 390, height: 844, before: keyboard }, async page => {
    await page.press('/', 191);
    const open = `document.getElementById('tex8web-search').matches(':popover-open') && document.activeElement === document.querySelector('.tex8web-search-field')`;
    if (!await until(() => page.evaluate(open))) problems.push('390px: / did not open the search at its field');
    await page.evaluate(`Object.assign(visualViewport, { offsetTop: 40, height: 160 }).dispatchEvent(new Event('resize'))`);
    await page.frame();
    await rows(page, 'monoid');
    await page.frame();
    const [top, bottom, last] = await page.evaluate(`(() => {
      const pop = document.getElementById('tex8web-search'), body = pop.querySelector('.tex8web-search-body');
      body.scrollTop = body.scrollHeight;
      const box = pop.getBoundingClientRect();
      return [box.top, box.bottom, [...pop.querySelectorAll('.tex8web-search-results li')].at(-1)?.getBoundingClientRect().bottom];
    })()`);
    if (Math.abs(top - 40) > 0.5 || bottom < 844) problems.push(`390px: the search from ${top} to ${bottom}px, not from 40px to past the window's end`);
    if (!(last <= 200.5)) problems.push(`390px: the last result ends at ${last}px, under a keyboard from 200px`);
    // (with the keyboard up, Safari reported a visual viewport further
    // down than the keyboard's height during a fast swipe)
    await page.evaluate(`Object.assign(visualViewport, { offsetTop: 900 }).dispatchEvent(new Event('scroll'))`);
    await page.frame();
    const far = await page.evaluate(`document.getElementById('tex8web-search').getBoundingClientRect().top`);
    if (Math.abs(far - 684) > 0.5) problems.push(`390px, a keyboard 684px tall, the visual viewport 900px down: the search's top at ${far}px, not 684px`);
    // (a page zoomed in by a pinch, the visual viewport 400px down: the
    // search stays at the top with the controls. Headless Chrome on Linux
    // does not zoom for Input.synthesizePinchGesture.)
    await page.evaluate(`Object.assign(visualViewport, { offsetTop: 400, height: innerHeight / 2, scale: 2 }).dispatchEvent(new Event('resize'))`);
    await page.frame();
    const zoomed = await page.evaluate(`document.getElementById('tex8web-search').getBoundingClientRect().top`);
    if (Math.abs(zoomed) > 0.5) problems.push(`390px, zoomed in by a pinch, the visual viewport 400px down: the search's top at ${zoomed}px, not 0`);
    await page.evaluate(`Object.assign(visualViewport, { height: (innerHeight - 300) / 2 }).dispatchEvent(new Event('resize'))`);
    await page.frame();
    const both = await page.evaluate(`document.getElementById('tex8web-search').getBoundingClientRect().top`);
    if (Math.abs(both) > 0.5) problems.push(`390px, zoomed in by a pinch with a keyboard 300px tall, the visual viewport 400px down: the search's top at ${both}px, not 0`);
    await page.evaluate(`Object.assign(visualViewport, { scale: 1 })`);
    // (Safari's visual viewport is left off the window's top by a fast
    // swipe that bounces at the page's top, with no keyboard up; the
    // search then stuck there, part way down the screen)
    await page.evaluate(`Object.assign(visualViewport, { offsetTop: 300, height: innerHeight }).dispatchEvent(new Event('scroll'))`);
    await page.frame();
    const stray = await page.evaluate(`document.getElementById('tex8web-search').getBoundingClientRect().top`);
    if (Math.abs(stray) > 0.5) problems.push(`390px, no keyboard, the visual viewport 300px down: the search's top at ${stray}px, not 0`);
    // (the full-screen search with results: modal for screen readers, and
    // Tab going around it, from its last stop to the field; with "No
    // matches" alone, still covering the page, but not expanded)
    const modal = await page.evaluate(`(() => {
      const pop = document.getElementById('tex8web-search'), input = pop.querySelector('.tex8web-search-field');
      const stops = [...pop.querySelectorAll('input, button, a[href]')].filter(el => el.checkVisibility());
      stops.at(-1).focus();
      return { modal: pop.getAttribute('aria-modal'), name: pop.querySelector('[role="listbox"]').getAttribute('aria-label'),
        expanded: input.getAttribute('aria-expanded') };
    })()`);
    await page.press('Tab', 9);
    const wrapped = await page.evaluate(`document.activeElement.className`);
    if (modal.modal !== 'true' || modal.expanded !== 'true' || modal.name !== labels.searchResults) problems.push(`390px, results: ${JSON.stringify(modal)}, not modal and expanded, with the list named "${labels.searchResults}"`);
    if (wrapped !== 'tex8web-search-field') problems.push(`390px, results: Tab from the search's last stop went to "${wrapped}", not the field`);
    await rows(page, 'zzzqqq');
    const none = await page.evaluate(`[document.getElementById('tex8web-search').getAttribute('aria-modal'), document.querySelector('.tex8web-search-field').getAttribute('aria-expanded')]`);
    if (none[0] !== 'true' || none[1] !== 'false') problems.push(`390px, "No matches": aria-modal ${none[0]} and aria-expanded ${none[1]}, not true and false`);
    await rows(page, '');
    const blank = await page.evaluate(`document.getElementById('tex8web-search').getAttribute('aria-modal')`);
    if (blank !== null) problems.push(`390px, the query emptied: aria-modal ${blank}, with the page usable below the field`);
    await rows(page, 'monoid');
    // (a result tapped with the keyboard up: Safari on iOS blurs the
    // field before the click, and teleported to a result whose scroll
    // began while the keyboard was leaving)
    await page.evaluate(`Object.assign(visualViewport, { offsetTop: 0, height: 160 }).dispatchEvent(new Event('resize'))`);
    const start = await page.evaluate(`(() => {
      document.activeElement.blur();
      document.querySelector('.tex8web-search-results a').click();
      return scrollY;
    })()`);
    await page.frame();
    await page.frame();
    const early = await page.evaluate('scrollY');
    if (early !== start) problems.push(`390px, a result tapped with the keyboard up: the page moved from ${start}px to ${early}px before the keyboard left`);
    await page.evaluate(`Object.assign(visualViewport, { height: innerHeight }).dispatchEvent(new Event('resize'))`);
    if (!await until(() => page.evaluate('scrollY'), y => Math.abs(y - start) > 50)) problems.push('390px, a result tapped with the keyboard up: no scroll after the keyboard left');
  });
  return problems;
}

// [ and ] on test.tex's long page: from the top, ] going to the entry
// after the one being read, and again to the next, and [ back to the one
// before, each heading landing as from its entry; in the middle of a long
// section, [ going to its start; neither key followed from the search
// field or with Command or Control held; and ] followed with Option held
async function bracketing(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const problems = [];
    const entries = await page.evaluate(`[...document.querySelectorAll('#tex8web-toc a[href^="#"]')]
      .map(a => a.hash).filter(hash => document.getElementById(decodeURIComponent(hash.slice(1))))`);
    const reading = () => page.evaluate(`document.querySelector('#tex8web-toc a[aria-current]')?.hash`);
    const at = () => page.evaluate(`(() => {
      const heading = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      return [location.hash, heading && Math.round(heading.getBoundingClientRect().top)];
    })()`);
    // the hash and the heading's top once the page holds still
    const settled = () => {
      let last;
      return until(async () => {
        const now = await at(), still = now.join() === last?.join();
        last = now;
        return still && now;
      });
    };
    const go = async (key, code, want, what, modifiers = 0) => {
      await page.press(key, code, modifiers);
      // (a smooth scroll may start a few frames after the hash changes)
      await until(at, ([hash, top]) => hash === want && top >= 0 && top <= 40);
      const [hash, top] = await settled() ?? await at();
      if (hash !== want || !(top >= 0 && top <= 40)) problems.push(`${what}: ${hash} at ${top}px, not ${want} at the top`);
    };
    const first = entries.indexOf(await reading());
    if (entries.length < first + 3) return [`${entries.length} entries in the table of contents`];
    await go(']', 221, entries[first + 1], '] from the top');
    await go(']', 221, entries[first + 2], '] again');
    await go('[', 219, entries[first + 1], '[');
    // (100px past a heading, with the next more than half a window below
    // it and the page's end a window further, and then scrolled by the
    // wheel, as the reader scrolls)
    const long = await page.evaluate(`(() => {
      const headings = ${JSON.stringify(entries)}.map(hash => document.getElementById(decodeURIComponent(hash.slice(1))));
      const top = el => el.getBoundingClientRect().top + scrollY, end = document.documentElement.scrollHeight - 2 * innerHeight;
      const i = headings.findIndex((h, i) => i > ${first + 2} && headings[i + 1]
        && top(headings[i + 1]) - top(h) > innerHeight / 2 && top(h) < end);
      if (i < 0) return null;
      scrollTo({ top: top(headings[i]) + 100, behavior: 'instant' });
      return ${JSON.stringify(entries)}[i];
    })()`);
    if (!long) return [...problems, 'no section longer than half a window after the third entry'];
    await page.mouse('wheel', 700, 450, { deltaY: 10 });
    if (!await until(reading, hash => hash === long)) return [...problems, `in the middle of ${long}: ${await reading()} the entry being read`];
    await page.evaluate(`history.replaceState(history.state, '', location.pathname)`);
    await go('[', 219, long, `[ in the middle of ${long}`);
    const still = async what => {
      const before = await at();
      if (await until(at, now => now.join() !== before.join(), 500)) problems.push(`${what}: the page moved to ${(await at()).join(' at ')}px`);
    };
    await page.evaluate(`document.getElementById('tex8web-search').showPopover(); document.querySelector('.tex8web-search-field').focus()`);
    await page.press(']', 221);
    await still('] in the search field');
    await page.evaluate(`document.activeElement.blur()`);
    await page.press(']', 221, 4);
    await still('Command-]');
    await page.press(']', 221, 2);
    await still('Control-]');
    // (Option, with which some keyboard layouts type ])
    await go(']', 221, entries[entries.indexOf(long) + 1], 'Option-]', 1);
    return problems;
  });
}

// Jumps on test-jumps.tex: the page still for 10 frames, then 500 ms more,
// in which the way back's place is settled
const jumpSettled = `new Promise(done => {
  let y = NaN, same = 0;
  const frame = () => {
    same = scrollY === y ? same + 1 : 0;
    y = scrollY;
    if (same < 10) requestAnimationFrame(frame);
    else setTimeout(done, 500);
  };
  requestAnimationFrame(frame);
})`;
// the way back's title while it is shown, the page's place, and its hash
const jumpState = `(async () => {
  await ${jumpSettled};
  const button = document.querySelector('.tex8web-back');
  return { back: button && !button.hidden ? button.title : null, y: Math.round(scrollY), hash: location.hash };
})()`;
// a click with the mouse at the middle of the first element that a
// selector names, scrolled into view first if out of it
const clickOn = async (page, selector) => {
  const at = await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    let box = el.getBoundingClientRect();
    if (box.top < 0 || box.bottom > innerHeight) {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      box = el.getBoundingClientRect();
    }
    return [box.left + Math.min(box.width / 2, 20), box.top + box.height / 2];
  })()`);
  await page.mouse('moved', ...at, { button: 'none', buttons: 0 });
  await page.mouse('pressed', ...at);
  await page.mouse('released', ...at);
};
const jumpTop = page => page.evaluate(`(async () => {
  dispatchEvent(new WheelEvent('wheel'));
  scrollTo({ top: 0, behavior: 'instant' });
  history.replaceState(history.state, '', location.pathname);
  await ${jumpSettled};
})()`);

// The way back after a link in the text, a table of contents entry, a
// search result, and a run of ] presses, offered only past half a window
// and kept by a jump to where the reader is; its use, which lands on the
// place left and drops the hash from the address; and on a phone, in the
// bar beside the search button
async function wayingBack(chrome, file) {
  const problems = [];
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const state = () => page.evaluate(jumpState);
    const use = async (what, y) => {
      await clickOn(page, '.tex8web-back');
      const after = await state();
      if (after.back || Math.abs(after.y - y) > 2 || after.hash) {
        problems.push(`${what}, the way back used: at ${after.y}px, not ${y}px, ${after.back ? 'still shown' : 'hidden'}, address ${after.hash || 'without #'}`);
      }
    };
    // a link in the text, from the middle of the first section
    await page.evaluate(`document.querySelector('main a[href="#thm-end"]').scrollIntoView({ block: 'center', behavior: 'instant' })`);
    const from = await state();
    await clickOn(page, 'main a[href="#thm-end"]');
    let at = await state();
    if (at.back !== 'Back to 1 Start') problems.push(`a reference followed: the way back ${at.back ? `titled "${at.back}"` : 'not shown'}`);
    else await use('a reference followed', from.y);

    // an entry of the table of contents, and the same entry again, which
    // keeps the way back already shown
    await jumpTop(page);
    await clickOn(page, '#tex8web-toc a[href="#end"]');
    at = await state();
    if (!at.back?.startsWith('Back to ')) problems.push(`an entry followed: the way back ${at.back ? `titled "${at.back}"` : 'not shown'}`);
    await clickOn(page, '#tex8web-toc a[href="#end"]');
    const again = await state();
    if (again.back !== at.back || again.y !== at.y) problems.push(`the entry followed again: the way back ${again.back ? `titled "${again.back}"` : 'not shown'}, at ${again.y}px, not ${at.y}px`);
    else await use('an entry followed', 0);

    // a jump of less than half a window offers nothing
    await page.evaluate(`document.getElementById('middle-one').scrollIntoView({ behavior: 'instant' }); scrollBy({ top: -100, behavior: 'instant' })`);
    await state();
    await clickOn(page, '#tex8web-toc a[href="#middle-one"]');
    at = await state();
    if (at.back) problems.push(`a jump of 100px: the way back shown, titled "${at.back}"`);

    // ] three times, each within a second of the last one's end: one way
    // back, to the first one's place. After a pause, a new run.
    await jumpTop(page);
    for (let i = 0; i < 3; i++) {
      await page.press(']', 221);
      at = await state();
    }
    if (!at.back) problems.push(`] three times: at ${at.hash || 'no #'}, the way back not shown`);
    else {
      await use('] three times', 0);
      await page.press(']', 221);
      await state();
      await new Promise(done => setTimeout(done, 1200));
      const place = (await state()).y;
      await page.press(']', 221);
      await page.press(']', 221);
      at = await state();
      if (at.back) await use('] after a pause', place);
      else problems.push('] after a pause: the way back not shown');
    }

    // a search result
    await jumpTop(page);
    await clickOn(page, '.tex8web-search-button');
    await page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      input.value = 'last theorem';
      input.dispatchEvent(new Event('input'));
    })()`);
    await page.evaluate(`document.querySelector('.tex8web-search-results [role="option"] a').click()`);
    at = await state();
    if (!at.back?.startsWith('Back to ')) problems.push(`a search result followed: the way back ${at.back ? `titled "${at.back}"` : 'not shown'}`);
    else await use('a search result followed', 0);
  });

  // a phone: in the bar, right before the search button, once the bar
  // returns on a scroll up
  await chrome.withPage(pathToFileURL(file).href, { width: 400, height: 800 }, async page => {
    await page.evaluate(`document.querySelector('#tex8web-toc a[href="#end"]').click()`);
    await page.evaluate(jumpState);
    await page.mouse('wheel', 200, 400, { deltaY: -100 });
    const placed = await until(() => page.evaluate(`(() => {
      const back = document.querySelector('.tex8web-back'), search = document.querySelector('.tex8web-search-button');
      if (back.hidden || document.querySelector('.tex8web-controls').classList.contains('tex8web-away')) return null;
      const a = back.getBoundingClientRect(), b = search.getBoundingClientRect();
      return [Math.round(b.left - a.right), Math.round(a.top - b.top)];
    })()`));
    if (!placed) problems.push('400px: the way back not shown in the bar after a scroll up');
    else if (placed[0] !== 2 || placed[1] !== 0) problems.push(`400px: the way back ${placed[0]}px left of the search button and ${placed[1]}px lower, not 2px and 0px`);
  });
  return problems;
}

// The return visit: the page left with Middle two at its top, then opened
// again, offers its place with a bookmark; so does the visit after a visit
// with no scrolling, but no reload; the bookmark goes back to the place
// and goes; a place whose block's text changed is not offered, nor one
// near the top
async function returnVisiting(chrome, file) {
  const problems = [];
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const again = async how => {
      await page.evaluate(`window.tex8webOld = true; setTimeout(() => ${how === 'reload' ? 'location.reload()' : "location.assign(location.href.split('#')[0])"})`);
      if (!await until(() => page.evaluate(`!window.tex8webOld && document.readyState === 'complete'`).catch(() => false))) {
        problems.push(`${how}: not loaded`);
        return {};
      }
      return page.evaluate(`(async () => {
        await document.fonts.ready;
        await ${jumpSettled};
        const button = document.querySelector('.tex8web-back');
        return { shown: !button.hidden, bookmark: button.classList.contains('tex8web-return'), title: button.title };
      })()`);
    };
    const offered = (how, at) => {
      if (!at.shown || !at.bookmark || !at.title.includes('Middle two')) {
        problems.push(`${how}: ${at.shown ? `${at.bookmark ? 'the bookmark' : 'the way back'} "${at.title}"` : 'nothing'} offered, not the bookmark to Middle two`);
      }
    };
    const none = (how, at) => at.shown && problems.push(`${how}: "${at.title}" offered`);
    // (a wheel: the reader's scrolling, which the place is kept after)
    const scroll = y => page.evaluate(`(async () => {
      dispatchEvent(new WheelEvent('wheel'));
      scrollTo({ top: ${y}, behavior: 'instant' });
      await ${jumpSettled};
      return Math.round(scrollY);
    })()`);
    const left = await scroll(`scrollY + document.getElementById('middle-two').getBoundingClientRect().top`);
    offered('opened again', await again('a visit'));
    offered('opened again after a visit with no scrolling', await again('a visit'));
    none('reloaded', await again('reload'));
    offered('opened again after the reload', await again('a visit'));
    await clickOn(page, '.tex8web-back');
    const back = await page.evaluate(`(async () => {
      await ${jumpSettled};
      return { y: Math.round(scrollY), shown: !document.querySelector('.tex8web-back').hidden };
    })()`);
    if (Math.abs(back.y - left) > 2 || back.shown) problems.push(`the bookmark followed: at ${back.y}px, not ${left}px${back.shown ? ', still shown' : ''}`);
    offered('opened again after the bookmark was followed', await again('a visit'));
    await page.evaluate(`(() => {
      const key = Object.keys(localStorage).find(key => key.startsWith('tex8web-left '));
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), text: 'Other text' }));
    })()`);
    none('opened again after its text changed', await again('a visit'));
    await scroll(100);
    none('opened again after leaving near the top', await again('a visit'));
  });
  return problems;
}

// The reader's scrolling during a jump: a wheel or a swipe over the text,
// or over a table of contents that fits its column and so scrolls the
// page, stops the page where it is, drops the hash, and leaves the
// target's entry unmarked; over a table of contents that scrolls, the
// jump lands
async function jumpStopping(chrome, file) {
  const problems = [];
  for (const touch of [false, true]) {
    for (const [over, height] of [['text', 900], ['fitted contents', 900], ['contents', 200]]) {
      await chrome.withPage(pathToFileURL(file).href, { width: 1400, height }, async page => {
        const how = touch ? 'a swipe' : 'a wheel';
        const scrolls = await page.evaluate(`document.getElementById('tex8web-toc').classList.contains('tex8web-toc-scrolls')`);
        if (scrolls !== (over === 'contents')) {
          problems.push(`${height}px: the table of contents ${scrolls ? 'scrolls' : 'fits'}`);
          return;
        }
        await jumpTop(page);
        await page.evaluate(`document.querySelector('#tex8web-toc a[href="#end-two"]').click()`);
        if (!await until(() => page.evaluate('scrollY > 200'))) {
          problems.push(`${how} over the ${over}: the jump did not start`);
          return;
        }
        const [x, y] = await page.evaluate(over === 'text' ? `(() => {
          const box = document.querySelector('main').getBoundingClientRect();
          return [(box.left + box.right) / 2, innerHeight / 2];
        })()` : `(() => {
          const box = document.getElementById('tex8web-toc').getBoundingClientRect();
          return [(box.left + box.right) / 2, innerHeight / 2];
        })()`);
        if (touch) await page.swipe(x, y, -30);
        else await page.mouse('wheel', x, y, { deltaY: 30 });
        const end = await page.evaluate(`(async () => {
          await ${jumpSettled};
          const top = document.getElementById('end-two').getBoundingClientRect().top;
          return { top: Math.round(top), hash: location.hash,
            marked: document.querySelector('#tex8web-toc a[aria-current]')?.hash ?? null };
        })()`);
        const landed = Math.abs(end.top) < 40;
        if (over !== 'contents' && (landed || end.hash || end.marked === '#end-two')) {
          problems.push(`${how} over the ${over} during a jump: the heading at ${end.top}px, the address ${end.hash || 'without #'}, ${end.marked ?? 'no entry'} marked`);
        }
        if (over === 'contents' && (!landed || end.hash !== '#end-two')) {
          problems.push(`${how} over the table of contents during a jump: the heading at ${end.top}px, the address ${end.hash || 'without #'}`);
        }
      });
    }
  }
  return problems;
}

// A jump's marks, its target's highlight and a followed result's, kept
// while the page scrolls and cleared by the first click after the jump; the
// entry already in the address marks its target again; and in forced
// colors, the marked entry and the target's outline
async function jumpMarking(chrome, file) {
  const problems = [];
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const marks = () => page.evaluate(`(async () => {
      await ${jumpSettled};
      return [getComputedStyle(document.getElementById('middle')).backgroundColor !== 'rgba(0, 0, 0, 0)',
        CSS.highlights.has('tex8web-found')];
    })()`);
    // (a click on the words of a paragraph in view, which is no link)
    const text = `(() => {
      const p = [...document.querySelectorAll('main p')].find(p => {
        const box = p.getBoundingClientRect();
        return box.top > 100 && box.bottom < innerHeight && !p.querySelector('a');
      });
      const box = p.getBoundingClientRect();
      return [box.left + 20, box.top + 10];
    })()`;
    const click = async () => {
      const at = await page.evaluate(text);
      await page.mouse('pressed', ...at);
      await page.mouse('released', ...at);
    };
    await clickOn(page, '#tex8web-toc a[href="#middle"]');
    let [target] = await marks();
    if (!target) problems.push('an entry followed: its heading not highlighted');
    await page.mouse('wheel', 700, 450, { deltaY: 200 });
    [target] = await marks();
    if (!target) problems.push('an entry followed: its heading no longer highlighted after the reader scrolled');
    await click();
    [target] = await marks();
    if (target) problems.push('an entry followed: its heading still highlighted after a click');
    await clickOn(page, '#tex8web-toc a[href="#middle"]');
    [target] = await marks();
    if (!target) problems.push('the entry followed again: its heading not highlighted');

    await clickOn(page, '.tex8web-search-button');
    await page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      input.value = 'same in every';
      input.dispatchEvent(new Event('input'));
      document.querySelectorAll('.tex8web-search-text a')[3].click();
    })()`);
    let [, found] = await marks();
    if (!found) problems.push('a result followed: its text not marked');
    await click();
    [target, found] = await marks();
    if (found || target) problems.push(`a result followed: ${found ? 'its text' : 'the heading'} still marked after a click`);
  });
  // in forced colors: the marked entry in the highlight's colors over its
  // whole row, and the target outlined until the click
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900, forcedColors: true }, async page => {
    await clickOn(page, '#tex8web-toc a[href="#middle"]');
    const forced = () => page.evaluate(`(async () => {
      await ${jumpSettled};
      const probe = document.createElement('div');
      probe.style.cssText = 'forced-color-adjust: none; color: HighlightText; background-color: Highlight';
      document.body.append(probe);
      const want = [getComputedStyle(probe).backgroundColor, getComputedStyle(probe).color];
      probe.remove();
      const a = document.querySelector('#tex8web-toc a[aria-current]');
      return { want, row: a && getComputedStyle(a.parentElement, '::after').backgroundColor, text: a && getComputedStyle(a).color,
        number: a && getComputedStyle(a.parentElement.querySelector('.tocnumber') ?? a).color,
        outline: getComputedStyle(document.getElementById('middle')).outlineStyle };
    })()`);
    let at = await forced();
    if (at.row !== at.want[0] || at.text !== at.want[1] || at.number !== at.want[1]) {
      problems.push(`forced colors: the marked entry's row ${at.row}, its text ${at.text} and number ${at.number}, not ${at.want.join(' on ')}`);
    }
    if (at.outline === 'none') problems.push('forced colors: the entry followed, its heading not outlined');
    const p = await page.evaluate(`(() => {
      const box = [...document.querySelectorAll('main p')].find(p => p.getBoundingClientRect().top > 100 && !p.querySelector('a')).getBoundingClientRect();
      return [box.left + 20, box.top + 10];
    })()`);
    await page.mouse('pressed', ...p);
    await page.mouse('released', ...p);
    at = await forced();
    if (at.outline !== 'none') problems.push('forced colors: the heading still outlined after a click');
  });
  return problems;
}

// [ and ] pressed in bursts, from a few places: once the page is still,
// the address's heading is at the top, or the page at its end, and its
// entry is marked and shown, or the page is at its top without a hash, with
// no entry marked but the first one's when its heading is near the top
async function bursting(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const problems = [];
    const first = await page.evaluate(`document.querySelector('#tex8web-toc .tableofcontents a').hash`);
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let burst = 0; burst < 8; burst++) {
      await page.evaluate(`(async () => {
        dispatchEvent(new WheelEvent('wheel'));
        scrollTo({ top: ${random()} * (document.documentElement.scrollHeight - innerHeight), behavior: 'instant' });
        await ${jumpSettled};
      })()`);
      const keys = [];
      for (let n = 10 + Math.floor(random() * 20); n > 0; n--) {
        const key = random() < 0.5 ? '[' : ']';
        keys.push(key);
        await page.press(key, key === '[' ? 219 : 221);
        await new Promise(done => setTimeout(done, random() * 120));
      }
      const end = await page.evaluate(`(async () => {
        await ${jumpSettled};
        await new Promise(done => setTimeout(done, 500));
        const heading = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
        const marked = document.querySelector('#tex8web-toc a[aria-current]');
        const top = heading && heading.getBoundingClientRect().top - parseFloat(getComputedStyle(heading).scrollMarginTop);
        return { hash: location.hash, y: scrollY, top: top && Math.round(top), atEnd: scrollY >= document.documentElement.scrollHeight - innerHeight - 1,
          marked: marked?.hash ?? null, shown: Boolean(marked?.getClientRects().length) };
      })()`);
      const agree = end.hash ? (Math.abs(end.top) <= 4 || (end.atEnd && end.top > 0)) && end.marked === end.hash && end.shown
        : end.y === 0 && (!end.marked || end.marked === first);
      if (!agree) {
        problems.push(`burst ${burst + 1} (${keys.join('')}): address ${end.hash || 'without #'} with its heading at ${end.top}px, the page at ${end.y}px, ${end.marked ?? 'no entry'} marked${end.marked && !end.shown ? ' but hidden' : ''}`);
      }
    }
    return problems;
  });
}

// On a phone screen, the bar naming the section being read: empty before
// the first heading; unchanged while the page scrolls down and the bar is
// hidden; a section halfway down named once the page scrolls back up and
// the section is a little above the top quarter (with a higher line, the
// next heading after a short section would cross the line too); and the
// bar, tapped, opening the table of contents
async function naming(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 390, height: 844 }, async page => {
    const problems = [];
    const shown = `(() => {
      const where = document.querySelector('.tex8web-where');
      return where.hidden ? '' : where.textContent.replace(/\\s+/g, ' ').trim();
    })()`;
    const [before, want, start, held] = await page.evaluate(`(async () => {
      const frames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      // (the load, and the frames page.js waits for after it)
      await frames();
      await frames();
      const links = [...document.querySelectorAll('#tex8web-toc .tableofcontents a')];
      const a = links[links.length >> 1];
      if (!a) return [];
      const first = document.getElementById(decodeURIComponent(links[0].hash.slice(1)));
      const before = first.getBoundingClientRect().top > innerHeight / 4 ? ${shown} : '';
      const start = ${shown};
      const el = document.getElementById(decodeURIComponent(a.hash.slice(1)));
      scrollTo(0, scrollY + el.getBoundingClientRect().top - (innerHeight / 4 - 40));
      await frames();
      const held = document.querySelector('.tex8web-controls.tex8web-away') ? ${shown} : null;
      scrollTo(0, scrollY + el.getBoundingClientRect().top - (innerHeight / 4 - 10));
      if (el.getBoundingClientRect().top > innerHeight / 4) return [];
      const copy = a.cloneNode(true);
      copy.querySelectorAll('mjx-assistive-mml').forEach(n => n.remove());
      return [before, copy.textContent.replace(/\\s+/g, ' ').trim(), start, held];
    })()`);
    if (want === undefined) return ['bar: no section halfway down that scrolls to the top quarter'];
    if (before) problems.push(`bar: "${before}" before the first heading`);
    if (held === null) problems.push('bar: not hidden on scrolling down');
    else if (held !== start) problems.push(`bar: "${held}" while hidden, changed from "${start}"`);
    const got = await until(() => page.evaluate(shown), name => name.endsWith(want));
    if (got === null) problems.push(`bar: "${await page.evaluate(shown)}", not the section "${want}"`);
    // (a change to the entry, as MathJax typesetting it would make)
    await page.evaluate(`document.querySelector('#tex8web-toc [aria-current] ').append(' (changed)')`);
    if (!await until(() => page.evaluate(shown), name => name.endsWith('(changed)'))) {
      problems.push('bar: not following a change in its entry');
    }
    const opened = await page.evaluate(`(() => {
      document.querySelector('.tex8web-where').click();
      return document.getElementById('tex8web-toc').matches(':popover-open');
    })()`);
    if (!opened) problems.push('bar: tapped, no table of contents');
    return problems;
  });
}

// On a phone screen, the bar of controls (tex8web-page.js): away on
// scrolling down, back on scrolling up, but not on a reversal of a few pixels
async function hiding(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 390, height: 844 }, async page => {
    const away = await page.evaluate(`(async () => {
      const away = [];
      if (document.documentElement.scrollHeight < 1600) return null;
      for (const y of [300, 600, 597, 560, 563]) {
        scrollTo(0, y);
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        away.push(document.querySelector('.tex8web-controls').classList.contains('tex8web-away'));
      }
      return away;
    })()`);
    if (!away) return ['the bar: a page too short to scroll'];
    const problems = away.join() === 'true,true,true,false,false'
      ? [] : [`the bar away ${away.join(', ')} scrolling to 300, 600, 597, 560 and 563px`];
    // the bar's line and background: transparent at the top, drawn (after a fade) once the page scrolls
    const clear = 'rgba(0, 0, 0, 0)';
    const look = async y => {
      await page.evaluate(`scrollTo(0, ${y})`);
      await page.frame();
      return page.evaluate(`new Promise(done => setTimeout(() => {
        const style = getComputedStyle(document.querySelector('.tex8web-controls'));
        done([style.borderBottomColor, style.backgroundColor, style.opacity]);
      }, 400))`);
    };
    // (8px: a scroll from the top that stops short of 10px leaves the bar in view)
    const [top, down] = [await look(0), await look(8)];
    if (top[0] !== clear) problems.push(`the bar's line ${top[0]} at the top`);
    if (top[1] !== clear) problems.push(`the bar's background ${top[1]} at the top`);
    if (down[0] === clear) problems.push("the bar's line clear 8px down");
    if (down[1] === clear) problems.push("the bar's background clear 8px down");
    if (down[2] !== '1') problems.push(`the bar's opacity ${down[2]} 8px down`);
    // a fast scroll from the top: no line on the bar as it hides, and the
    // line there once it is gone and the scroll has stopped, for its return
    await look(0);
    await page.evaluate('scrollTo(0, 600)');
    await page.frame();
    const [sliding, gone] = await page.evaluate(`(async () => {
      const controls = document.querySelector('.tex8web-controls');
      const line = () => [controls.classList.contains('tex8web-away'), getComputedStyle(controls).borderBottomColor];
      // (halfway through the slide, sought, as a wait could pass its end under load)
      const moves = document.getAnimations().filter(a => a.effect.target === controls);
      for (const a of moves) a.currentTime = 100;
      const sliding = [...line(), moves.length];
      for (const a of moves) a.finish();
      await new Promise(done => setTimeout(done, 500));
      for (const a of document.getAnimations().filter(a => a.effect.target === controls)) a.finish();
      return [sliding, line()];
    })()`);
    if (!sliding[0] || !sliding[2]) problems.push('the bar not hiding after a fast scroll from the top');
    // (a transition in progress gives the color in oklab)
    else if (!/^rgba\(0, 0, 0, 0\)$|\/ 0\)$/.test(sliding[1])) problems.push(`the bar's line ${sliding[1]} as it hides from the top`);
    if (gone[1] === clear) problems.push("the bar's line clear once it hid from the top");
    // a swipe from the top, a few pixels a frame, as on a phone: no line or
    // background on the bar while it is in view or hiding, the bar hidden
    // by 16px, and fading in place
    await look(0);
    const swipe = await page.evaluate(`(async () => {
      const controls = document.querySelector('.tex8web-controls'), frames = [];
      for (let y = 8; y <= 160; y += 8) {
        scrollTo(0, y);
        await new Promise(done => requestAnimationFrame(done));
        const style = getComputedStyle(controls);
        if (style.opacity !== '0') frames.push([y, controls.classList.contains('tex8web-away'), +style.opacity,
          style.transform, style.borderBottomColor, style.backgroundColor]);
      }
      return frames;
    })()`);
    const drawn = swipe.filter(([, , , , ...colors]) => colors.some(color => !/^rgba\(0, 0, 0, 0\)$|\/ 0\)$/.test(color)));
    if (drawn.length) problems.push(`the bar's line or background drawn at ${drawn.map(([y]) => y).join(', ')}px of a swipe from the top`);
    const shown = swipe.filter(([y, away]) => y >= 16 && !away);
    if (shown.length) problems.push(`the bar in view at ${shown.map(([y]) => y).join(', ')}px of a swipe from the top`);
    if (!swipe.some(([, away, opacity, transform]) => away && opacity < 1 && /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/.test(transform))) problems.push('the bar not fading in place as a swipe from the top hides it');
    // back at the top from far down: the bar fading in in place, clear
    await page.evaluate('scrollTo(0, 600)');
    await page.frame();
    const back = await page.evaluate(`(async () => {
      const controls = document.querySelector('.tex8web-controls');
      // (once the hidden bar's line is drawn, after the scroll stops)
      await new Promise(done => setTimeout(done, 500));
      for (const a of document.getAnimations().filter(a => a.effect.target === controls)) a.finish();
      scrollTo(0, 0);
      await new Promise(done => requestAnimationFrame(done));
      const moves = document.getAnimations().filter(a => a.effect.target === controls);
      for (const a of moves) a.currentTime = 100;
      const style = getComputedStyle(controls);
      return [controls.classList.contains('tex8web-away'), moves.length, +style.opacity, style.transform,
        style.borderBottomColor, style.backgroundColor];
    })()`);
    if (back[0] || !back[1] || !(back[2] > 0 && back[2] < 1) || !/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/.test(back[3])) {
      problems.push(`the bar not fading in in place back at the top: away ${back[0]}, opacity ${back[2]}, transform ${back[3]}`);
    }
    if (back.slice(4).some(color => !/^rgba\(0, 0, 0, 0\)$|\/ 0\)$/.test(color))) {
      problems.push(`the bar's line or background ${back.slice(4).join(', ')} as it fades in back at the top`);
    }
    // back at the top with the bar in view: only its line and background fade
    await look(8);
    await page.evaluate('scrollTo(0, 0)');
    await page.frame();
    const still = await page.evaluate(`document.getAnimations()
      .filter(a => a.effect.target === document.querySelector('.tex8web-controls')).map(a => a.transitionProperty).sort().join()`);
    if (still !== 'background-color,border-bottom-color') problems.push(`the bar in view moving (${still}) back at the top`);
    // Safari's bounce past the top, with the bar hidden: the bar back at once,
    // clear, and not hidden again as the page settles at 0 (scrollY faked, as
    // Chrome does not scroll past the top)
    await page.evaluate('scrollTo(0, 600)');
    await page.frame();
    const bounce = await page.evaluate(`(async () => {
      const controls = document.querySelector('.tex8web-controls');
      await new Promise(done => setTimeout(done, 500));
      const own = Object.getOwnPropertyDescriptor(window, 'scrollY');
      const states = [];
      for (const y of [-30, -10, 0]) {
        Object.defineProperty(window, 'scrollY', { get: () => y, configurable: true });
        dispatchEvent(new Event('scroll'));
        await new Promise(done => requestAnimationFrame(done));
        const style = getComputedStyle(controls);
        states.push([y, controls.classList.contains('tex8web-away'), style.borderBottomColor]);
      }
      Object.defineProperty(window, 'scrollY', own);
      scrollTo(0, 0);
      return states;
    })()`);
    for (const [y, away, line] of bounce) {
      if (away) problems.push(`the bar hidden at ${y}px in a bounce past the top`);
      else if (!/^rgba\(0, 0, 0, 0\)$|\/ 0\)$/.test(line)) problems.push(`the bar's line ${line} at ${y}px in a bounce past the top`);
    }
    // a wide window, scrolled down, narrowed: the bar away at once, and no
    // transition then or on widening
    await page.resize(1600, 900);
    await page.frame();
    await page.evaluate('scrollTo(0, 600)');
    await page.resize(390, 844);
    await page.frame();
    const narrowed = await page.evaluate(`[document.querySelector('.tex8web-controls').classList.contains('tex8web-away'),
      document.getAnimations().map(a => a.transitionProperty).join()]`);
    if (!narrowed[0]) problems.push('the bar not away after a wide window narrowed, scrolled down');
    if (narrowed[1]) problems.push(`moving (${narrowed[1]}) as a wide window narrowed`);
    await page.resize(1600, 900);
    await page.frame();
    const widened = await page.evaluate(`document.getAnimations().map(a => a.transitionProperty).join()`);
    if (widened) problems.push(`moving (${widened}) as a narrow window widened`);
    return problems;
  });
}

// the character at the caret a quarter down the window, across the middle
// of the text, or the element at the caret when the caret is in math, as
// tex8web-page.js keeps them, marked as __mark: [its top, its text, its
// height, scrollY, innerHeight]
const atCaret = `(() => {
  const box = document.body.getBoundingClientRect();
  const at = document.caretPositionFromPoint((box.left + box.right) / 2, innerHeight / 4);
  if (!at) return null;
  window.__mark = document.createRange();
  if (at.offsetNode.nodeType === Node.TEXT_NODE && at.offset < at.offsetNode.length) {
    __mark.setStart(at.offsetNode, at.offset);
    __mark.setEnd(at.offsetNode, at.offset + 1);
  }
  if (!__mark.getBoundingClientRect().height) {
    const node = at.offsetNode.childNodes[at.offset] ?? at.offsetNode;
    __mark = node instanceof Element ? node : node.parentElement;
  }
  const glyph = __mark.getBoundingClientRect();
  const text = __mark instanceof Range ? at.offsetNode.data.slice(at.offset, at.offset + 30) : __mark.textContent.trim().slice(0, 30);
  return [glyph.top, text, glyph.height, scrollY, innerHeight];
})()`;

// A wide window scrolled partway down, narrowed past the breakpoint to a
// phone's width, then widened again: the line of text at the window's top
// stays near the top each time: at most a quarter of the window below it,
// or two lines above it. tex8web-page.js keeps the line a quarter down,
// so the text at the top may move a little as a paragraph wraps again. Without again,
// the line is marked by the first character of the text that starts
// below the top, outside the controls, the table of contents, and the
// footnotes, which move between the layouts. place, if given, is where the page is scrolled
// first, in place of 40% down. again, if given, is where the narrow window
// is scrolled before its line is marked. With again, the wide window's
// line is the first line box that ends below the top, as tex8web-page.js
// keeps it in a multicols block when the line a quarter down is in another
// column, even inside a text that starts above the top, and it must stay
// within 1px of where it was; once wide again, the narrow window's line
// must be in the second column of the first multicols block. When a
// quarter down the narrow window is in a multicols block, which is in one
// column there, the line is the one at the caret a quarter down
// (atCaret), and it must stay within a line of a quarter of the window.
// With quarter, the line is that one in both windows.
async function narrowing(chrome, file, doc, setup, place, again, quarter) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1600, height: 900, before: setup }, async page => {
    const mark = `(() => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: text =>
        /\\S/.test(text.data) && !text.parentElement.closest('.tex8web-controls, #tex8web-toc, .tex8web-sidenote, .footnotes, .tex8web-permalink, mjx-container')
          ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
      for (let text; (text = walk.nextNode());) {
        let at = text.data.search(/\\S/);
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        // the first character that is not blank and ends below the top
        while (${Boolean(again)} && at + 1 < text.length
          && (/\\s/.test(text.data[at]) || range.getBoundingClientRect().bottom <= 0)) {
          at++;
          range.setStart(text, at);
          range.setEnd(text, at + 1);
        }
        const box = range.getBoundingClientRect();
        if (box.height && (${Boolean(again)} ? box.bottom > 0 : box.top >= 0)) {
          window.__mark = range;
          return [Math.round(box.top), text.data.slice(at, at + 30), box.height, Math.round(scrollY)];
        }
      }
      return null;
    })()`;
    const settled = `new Promise(done => {
      let y = -1, same = 0;
      const frame = () => {
        same = scrollY === y ? same + 1 : 0;
        y = scrollY;
        if (same < 5) requestAnimationFrame(frame);
        else done([Math.round(__mark.getBoundingClientRect().top), Math.round(scrollY)]);
      };
      requestAnimationFrame(frame);
    })`;
    // whether the point a quarter down, across the middle of the text, is
    // in a multicols block, which is in one column in the narrow window
    const inBlock = `(() => {
      const box = document.body.getBoundingClientRect();
      return document.elementFromPoint((box.left + box.right) / 2, innerHeight / 4)?.closest('div.tex8web-multicols') != null;
    })()`;
    const problems = [];
    // (instant: a smooth scroll still running at the resize would move the
    // page after the line is marked)
    const top = await page.evaluate(place ?? '0.4 * (document.documentElement.scrollHeight - innerHeight)');
    if (typeof top !== 'number') return [top];
    await page.evaluate(`scrollTo({ top: ${top}, behavior: 'instant' })`);
    await page.frame();
    for (const [from, to, size] of [['wide', 'narrow', [400, 800]], ['narrow', 'wide', [1600, 900]]]) {
      if (again && from === 'narrow') {
        const top = await page.evaluate(again);
        if (typeof top !== 'number') return [top];
        await page.evaluate(`scrollTo({ top: ${top}, behavior: 'instant' })`);
        await page.frame();
      }
      // (the line is read 150ms after the scrolling stops: tex8web-page.js)
      await page.evaluate('new Promise(done => setTimeout(done, 200))');
      const caret = quarter || (from === 'narrow' && await page.evaluate(inBlock));
      const before = await page.evaluate(caret ? atCaret : mark);
      if (!before) return [`${from}: no text below the window's top`];
      await page.resize(...size);
      const [after, y] = await page.evaluate(settled);
      if (caret ? Math.abs((after - size[1] / 4) - (before[0] - before[4] / 4)) > before[2]
        : again ? Math.abs(after - before[0]) > 1 : after < -2 * before[2] || after > size[1] / 4) {
        problems.push(`"${before[1]}", ${Math.round(before[0])}px down a ${from} window, ${after}px down once ${to} (scrolled ${before[3]}px, then ${y}px)`);
      }
      if (again && to === 'wide' && !await page.evaluate(`(() => {
        const box = document.querySelector('div.tex8web-multicols').getBoundingClientRect();
        return __mark.getBoundingClientRect().left > (box.left + box.right) / 2;
      })()`)) problems.push(`"${before[1]}": not in the second column of the multicols block once wide`);
    }
    return problems;
  });
}

// narrowing, in a browser without scroll anchoring, as Safari
const anchorless = `{
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('html { overflow-anchor: none }');
  document.adoptedStyleSheets = [sheet];
}`;

// a place for narrowing in the paragraph after a phone's long footnotes,
// which are cut once narrow
const afterNotes = `(() => {
  const p = [...document.querySelectorAll('p')].find(p => p.textContent.trim().startsWith('The paragraphs below have no notes'));
  return p ? p.getBoundingClientRect().top + scrollY + 10 : 'no paragraph after the notes';
})()`;

// a place for narrowing a third down the first multicols block, inside
// a paragraph that runs from its first column into its second
const columnsThird = `(() => {
  const block = document.querySelector('div.tex8web-multicols');
  if (!block) return 'no multicols block';
  const box = block.getBoundingClientRect();
  return box.top + scrollY + box.height / 3;
})()`;

// a place for narrowing's again in the first multicols block, in one
// column: two thirds into the block, less a quarter of the window, so that
// the line a quarter down is in the second column once there are two
const columnsTwoThirds = `(() => {
  const block = document.querySelector('div.tex8web-multicols');
  if (!block) return 'no multicols block';
  const box = block.getBoundingClientRect();
  return box.top + scrollY + 2 * box.height / 3 - innerHeight / 4;
})()`;

// a place for narrowing where the window's top quarter, across the middle
// of the text, is in the space above a display below 40% of the page,
// outside any block but the one that holds the display. There the caret
// is put in the display's math, which has an empty box.
const gap = `(() => {
  const below = 0.4 * (document.documentElement.scrollHeight - innerHeight) + innerHeight / 4;
  const display = [...document.querySelectorAll('.mathjax-block mjx-container')]
    .find(math => math.getBoundingClientRect().top + scrollY > below);
  if (!display) return 'no display below 40% of the page';
  const top = display.getBoundingClientRect().top + scrollY - innerHeight / 4 - 3;
  scrollTo({ top, behavior: 'instant' });
  const box = document.body.getBoundingClientRect();
  const at = document.elementFromPoint((box.left + box.right) / 2, innerHeight / 4);
  return at?.contains(display) ? top : \`no space above the display below 40% of the page (\${at?.tagName} there)\`;
})()`;

// The reader's line with the browser's scroll anchoring on, as the window
// narrows and widens again, and as a phone in Chrome's device mode is
// turned and turned back. A third into a plain paragraph several screens
// long, the line a quarter down the window stays within a line of a
// quarter of the window. That line is marked by the character at the
// caret there, across the middle of the text, which tex8web-page.js keeps.
// Chrome's anchoring alone keeps the paragraph's top, which moves the
// line by several lines. A third into a multicols block in two columns,
// on the wide desktop and the phone held sideways, the caret at the middle
// of the text is in the second column in Chrome, so the first line box
// that ends below the window's top stays within 1px of where it was, as
// tex8web-page.js keeps it there (narrowing). In one column, in the narrow
// window and the phone held upright, the line a quarter down stays within
// a line of a quarter of the window. With the caret read in the first
// column, as in Firefox, the line a quarter down the phone held sideways
// is in the same column as that first line box, and stays within a line
// of a quarter of the window after the turn back too. The phone held
// sideways is also scrolled up 20px first, which shows the bar over that
// first line box, and turned upright. The paragraph is also read with
// caretPositionFromPoint only, as in Firefox.
async function keeping(chrome, file) {
  const paragraph = `(() => {
    const p = [...document.querySelectorAll('p')].find(p => p.textContent.includes('of the first text'));
    if (!p) return 'no paragraph of the first text';
    const box = p.getBoundingClientRect();
    return box.top + scrollY + box.height / 3 - innerHeight / 4;
  })()`;
  // the first character that is not blank and ends below the top
  const atTop = `(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: text =>
      /\\S/.test(text.data) && !text.parentElement.closest('.tex8web-controls, #tex8web-toc, mjx-container')
        ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
    for (let text; (text = walk.nextNode());) {
      const range = document.createRange();
      for (let at = 0; at < text.length; at++) {
        if (/\\s/.test(text.data[at])) continue;
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        const box = range.getBoundingClientRect();
        if (box.height && box.bottom > 0) {
          window.__mark = range;
          return [box.top, text.data.slice(at, at + 30), 1];
        }
      }
    }
    return null;
  })()`;
  // the caret read 20px left of the point, so that across the middle of a
  // block in two columns it is in the first column, as in Firefox 162,
  // where the caret at a point in the gap was found at the end of the
  // first column's line
  const leftCaret = `for (const name of ['caretRangeFromPoint', 'caretPositionFromPoint']) {
    const read = Document.prototype[name];
    Document.prototype[name] = function (x, y) { return read.call(this, x - 20, y); };
  }`;
  const caretLine = [atCaret, 1 / 4], topLine = [atTop, 0];
  const quarter = { place: paragraph, marks: [caretLine, caretLine] };
  const desktop = [[1600, 900], [400, 800], {}];
  const phone = [[390, 844], [844, 390], { mobile: true, touch: true }];
  const problems = [];
  const sideways = [[844, 390], [390, 844], { mobile: true, touch: true }];
  for (const [name, [first, second, options], { place, marks, up }, before] of [
    ['desktop', desktop, quarter], ['phone', phone, quarter],
    ['desktop, multicols block', desktop, { place: columnsThird, marks: [topLine, caretLine] }],
    ['phone, multicols block', phone, { place: columnsThird, marks: [caretLine, topLine] }],
    ['phone, multicols block, caret in the first column', phone, { place: columnsThird, marks: [caretLine, caretLine] }, leftCaret],
    ['phone held sideways, multicols block, under the bar', sideways, { place: columnsThird, marks: [topLine, caretLine], up: true }],
    ['desktop, caretPositionFromPoint only', desktop, quarter, 'delete Document.prototype.caretRangeFromPoint']]) {
    problems.push(...await chrome.withPage(pathToFileURL(file).href, { width: first[0], height: first[1], before, ...options }, async page => {
      const y = await page.evaluate(place);
      if (typeof y !== 'number') return [`${name}: ${y}`];
      // (the line is read 150ms after the scrolling stops: tex8web-page.js)
      await page.evaluate(`new Promise(done => {
        addEventListener('scroll', () => setTimeout(done, 200), { once: true });
        scrollTo({ top: ${y}, behavior: 'instant' });
      })`);
      if (up) {
        await page.evaluate(`new Promise(done => {
          addEventListener('scroll', () => setTimeout(done, 200), { once: true });
          scrollBy({ top: -20, behavior: 'instant' });
        })`);
        await finished(page);
        if (!await page.evaluate(`document.elementFromPoint(innerWidth / 2, 10)?.closest('.tex8web-controls') != null`)) {
          return [`${name}: no bar over the window's top after scrolling up`];
        }
      }
      const found = [];
      for (const [from, to, [mark, below]] of [[first, second, marks[0]], [second, first, marks[1]]]) {
        const marked = await page.evaluate(mark);
        if (!marked) return [`${name} ${from.join('x')}: no line to mark`];
        const [at, text, room] = marked;
        await page.resize(...to);
        const after = await page.evaluate(`new Promise(done => {
          let y = -1, same = 0;
          const frame = () => {
            same = scrollY === y ? same + 1 : 0;
            y = scrollY;
            if (same < 5) requestAnimationFrame(frame);
            else done(__mark.getBoundingClientRect().top);
          };
          requestAnimationFrame(frame);
        })`);
        const moved = (after - below * to[1]) - (at - below * from[1]);
        if (Math.abs(moved) > room) {
          found.push(`${name}: "${text}" moved ${Math.round(moved)}px against ${below ? 'a quarter of the window' : 'the window\'s top'}, ${from.join('x')} to ${to.join('x')}`);
        }
        await page.evaluate('new Promise(done => setTimeout(done, 200))');
      }
      return found;
    }));
  }
  return problems;
}

// A page scrolled partway down and reloaded three times, on a wide screen
// and a phone's: the line of text at the window's top lands where it was
// each time, within a pixel. The line is the first text that starts below
// the top, found again after each reload by its place among the page's
// text.
async function reloading(chrome, file) {
  const problems = [];
  for (const [width, height] of [[1600, 900], [390, 844]]) {
    await chrome.withPage(pathToFileURL(file).href, { width, height }, async page => {
      const texts = `[...(function* () {
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: text =>
          /\\S/.test(text.data) && !text.parentElement.closest('.tex8web-controls, #tex8web-toc, .tex8web-permalink')
            ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
        for (let text; (text = walk.nextNode());) yield text;
      })()]`;
      const top = text => `(() => {
        const range = document.createRange();
        range.selectNodeContents(${text});
        return range.getBoundingClientRect().top;
      })()`;
      const still = `new Promise(done => {
        let y = -1, same = 0;
        const frame = () => {
          same = scrollY === y ? same + 1 : 0;
          y = scrollY;
          if (same < 10) requestAnimationFrame(frame);
          else done();
        };
        requestAnimationFrame(frame);
      })`;
      await page.evaluate(`scrollTo({ top: 0.4 * (document.documentElement.scrollHeight - innerHeight), behavior: 'instant' })`);
      await page.frame();
      const found = await page.evaluate(`(() => {
        const texts = ${texts};
        const i = texts.findIndex(text => ${top('text')} >= 0);
        return i < 0 ? null : [i, texts[i].data.trim().slice(0, 30), ${top('texts[i]')}];
      })()`);
      if (!found) {
        problems.push(`${width}px: no text below the window's top`);
        return;
      }
      const [i, text, was] = found;
      const tops = [];
      for (let n = 0; n < 3; n++) {
        await page.evaluate('window.__old = true; location.reload()');
        if (!await until(() => page.evaluate(`!window.__old && document.readyState === 'complete' && document.fonts.status === 'loaded'`))) {
          problems.push(`${width}px: not loaded again`);
          return;
        }
        await page.evaluate(still);
        tops.push(await page.evaluate(top(`${texts}[${i}]`)));
      }
      if (tops.some(t => Math.abs(t - was) > 1)) {
        problems.push(`${width}px: "${text}", ${Math.round(was)}px down, then ${tops.map(Math.round).join(', ')}px after each reload`);
      }
    });
  }
  return problems;
}

// On a phone screen, a page opened partway down, and nothing moves: by a
// link's #, with its bar hidden, as after any link's jump, and the heading
// at the top; by a reload, with its bar shown with its line, as the
// browser's return to the reader's place is not the reader's scrolling
async function landing(chrome, file) {
  const url = pathToFileURL(file).href;
  const size = { width: 390, height: 844 };
  const runs = `window.__runs = [];
    addEventListener('transitionrun', e => e.target.matches?.('.tex8web-controls') && __runs.push(e.propertyName), true)`;
  const id = await chrome.withPage(url, size, page => page.evaluate(`[...document.querySelectorAll('h2[id], h3[id]')]
    .find(h => h.getBoundingClientRect().top + scrollY > 1000 && h.getBoundingClientRect().top + scrollY < document.documentElement.scrollHeight - innerHeight)?.id`));
  if (!id) return ['landing: no heading far enough down to link to'];
  const state = `new Promise(done => setTimeout(() => {
    const controls = document.querySelector('.tex8web-controls');
    done([scrollY, controls.classList.contains('tex8web-away'), getComputedStyle(controls).borderBottomColor, __runs.join(),
      document.getElementById(${JSON.stringify(id)}).getBoundingClientRect().top,
      Math.min(parseFloat(getComputedStyle(document.getElementById(${JSON.stringify(id)})).marginTop),
        parseFloat(getComputedStyle(document.body).fontSize))]);
  }, 500))`;
  const problems = [];
  const judge = (how, [y, away, line, moved]) => {
    if (y < 500) problems.push(`landing by ${how}: at ${y}px, not partway down`);
    if (moved) problems.push(`landing by ${how}: moving (${moved})`);
    if (how === 'a link') return;
    if (away) problems.push(`landing by ${how}: the bar away`);
    if (line === 'rgba(0, 0, 0, 0)') problems.push(`landing by ${how}: no line under the bar`);
  };
  await chrome.withPage(`${url}#${id}`, { ...size, before: runs }, async page => {
    const got = await page.evaluate(state);
    judge('a link', got);
    if (!got[1]) problems.push('landing by a link: the bar shown');
    if (Math.abs(got[4] - got[5]) > 1) problems.push(`landing by a link: the heading ${Math.round(got[4])}px down, not ${Math.round(got[5])}px`);
    // without JavaScript, the bar stays: room for it above the target
    const room = await page.evaluate(`(() => {
      document.documentElement.classList.remove('tex8web-js');
      return [parseFloat(getComputedStyle(document.querySelector(':target')).scrollMarginTop),
        document.querySelector('.tex8web-controls').offsetHeight];
    })()`);
    if (room[0] <= room[1]) problems.push(`landing by a link without JavaScript: ${room[0]}px above the target, under a bar ${room[1]}px tall`);
  });
  await chrome.withPage(url, { ...size, before: runs }, async page => {
    await page.evaluate('scrollTo(0, 1500)');
    await page.frame();
    await page.evaluate('window.__old = true; location.reload()');
    if (!await until(() => page.evaluate(`!window.__old && document.readyState === 'complete'`))) {
      problems.push('landing by reload: not loaded again');
      return;
    }
    judge('reload', await page.evaluate(state));
  });
  return problems;
}

// A link to a heading right after another heading, opened at 1400 and
// 390px: the heading lands below the window's top, at most one em of the
// text down, and the heading above it is out of the window. A paragraph
// heading counts from its paragraph. ids: the second headings
const headAfterHead = ids => async (chrome, file) => {
  const problems = [];
  for (const width of [1400, 390]) {
    for (const id of ids) {
      await chrome.withPage(`${pathToFileURL(file).href}#${id}`, { width, height: 300 }, async page => {
        await page.evaluate(`document.fonts.ready.then(() => new Promise(done => setTimeout(done, 300)))`);
        const [top, above, em, end] = await page.evaluate(`(() => {
          const h = document.getElementById(${JSON.stringify(id)}), box = h.matches('p > *') ? h.parentElement : h;
          let above = box.previousElementSibling;
          while (!above.getBoundingClientRect().height) above = above.previousElementSibling;
          return [h.getBoundingClientRect().top, above.getBoundingClientRect().bottom,
            parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tex8web-text-em'))
              || parseFloat(getComputedStyle(document.body).fontSize),
            scrollY >= document.documentElement.scrollHeight - innerHeight - 1];
        })()`);
        if (end) return problems.push(`${width}px, #${id}: at the page's end, too low to land at the top`);
        if (top < 0.5 || top > em + 1) problems.push(`${width}px, #${id}: ${Math.round(top)}px below the window's top, not 1 to ${Math.round(em)}px`);
        if (above > 0.5) problems.push(`${width}px, #${id}: the heading above shown to ${Math.round(above)}px`);
      });
    }
  }
  return problems;
};

// On a phone screen, every entry of the table of contents followed down from
// the top by a tap in the drawer, up from the end by a change of the hash,
// then Back to the end and Forward again, each after a turn of the wheel
// that ends the last jump. After each jump the bar is away, and the heading
// lands its scroll margin below the window's top (its space before it, at
// most one body em: css/tex8web.css), with the block above it off the
// screen; or lower, with the page at its end. The wheel turned up then shows the bar.
// The tap comes after the page has written its place in the entry, and the
// entry the tap replaces keeps that state, as in Safari (Chrome drops it):
// the jump is still not taken for a Back to that place.
async function jumping(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 400, height: 800 }, async page => {
    const problems = [];
    const count = await page.evaluate(`document.querySelectorAll('#tex8web-toc .tableofcontents a[href^="#"]').length`);
    if (count < 2) return ['jumps: fewer than two entries'];
    const still = `new Promise(done => {
      let y = -1, same = 0;
      const frame = () => {
        same = scrollY === y ? same + 1 : 0;
        y = scrollY;
        if (same < 5) requestAnimationFrame(frame);
        else done();
      };
      requestAnimationFrame(frame);
    })`;
    const max = 'document.documentElement.scrollHeight - innerHeight';
    // where entry i's heading is, and what is above it
    const landed = i => page.evaluate(`(async () => {
      await ${still};
      const a = document.querySelectorAll('#tex8web-toc .tableofcontents a[href^="#"]')[${i}];
      const h = document.getElementById(decodeURIComponent(a.hash.slice(1)));
      const room = parseFloat(getComputedStyle(h).scrollMarginTop);
      // the nearest block before the heading with a height, outside it and
      // the controls (not the empty paragraph of a \\phantomsection's anchor)
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      walk.currentNode = h;
      let above;
      while ((above = walk.previousNode())) {
        if (above.contains(h) || above.closest('#tex8web-toc, .tex8web-controls')) continue;
        if (!getComputedStyle(above).display.startsWith('inline') && above.getBoundingClientRect().height) break;
      }
      return { hash: a.hash, top: h.getBoundingClientRect().top, room, above: above?.getBoundingClientRect().bottom ?? -Infinity,
        end: scrollY >= ${max} - 1, away: document.querySelector('.tex8web-controls').classList.contains('tex8web-away') };
    })()`);
    const judge = (how, at) => {
      if (!at.away) problems.push(`${how}: the bar shown`);
      if (at.end ? at.top < at.room - 1 : Math.abs(at.top - at.room) > 1) {
        problems.push(`${how}: the heading ${Math.round(at.top)}px down, not ${Math.round(at.room)}px`);
      }
      if (at.above > 0.5) problems.push(`${how}: the block above shown to ${Math.round(at.above)}px`);
    };
    const settle = `(async () => { await ${still}; return [scrollY, ${max}, document.querySelector('.tex8web-controls').classList.contains('tex8web-away')]; })()`;
    for (let i = 0; i < count; i++) {
      // (through 1px, so that the page scrolls and writes its place at the top)
      await page.evaluate(`(async () => { dispatchEvent(new WheelEvent('wheel')); history.replaceState(null, '', location.pathname);
        scrollTo({ top: 1, behavior: 'instant' }); await ${still}; scrollTo({ top: 0, behavior: 'instant' }); await ${still}; })()`);
      // down: the contents button, then the entry in the drawer
      const button = await page.evaluate(`(() => {
        const box = document.querySelector('.tex8web-contents').getBoundingClientRect();
        return [box.left + box.width / 2, box.top + box.height / 2];
      })()`);
      await page.tap(...button);
      await finished(page);
      const entry = await page.evaluate(`(() => {
        const a = document.querySelectorAll('#tex8web-toc .tableofcontents a[href^="#"]')[${i}];
        a.scrollIntoView({ block: 'center' });
        const box = a.getBoundingClientRect();
        return a.checkVisibility() ? [box.left + Math.min(box.width / 2, 20), box.top + box.height / 2] : null;
      })()`);
      if (!entry) {
        problems.push(`entry ${i + 1} not shown in the drawer`);
        continue;
      }
      // (the place written after the scroll to the top; then kept by the
      // replacing jump, at popstate, before hashchange)
      const kept = await until(() => page.evaluate(`history.state?.place ? JSON.stringify(history.state) : null`), Boolean, 2000);
      if (!kept) problems.push(`entry ${i + 1}: no place written at the top`);
      await page.evaluate(`addEventListener('popstate', () => history.replaceState(${kept}, ''), { once: true })`);
      await page.tap(...entry);
      const down = await landed(i);
      judge(`entry ${i + 1} (${down.hash}) followed down`, down);
      // up: from the end, by the hash
      await page.evaluate(`dispatchEvent(new WheelEvent('wheel')); history.replaceState(null, '', location.pathname);
        scrollTo({ top: ${max}, behavior: 'instant' }); ${still}`);
      await page.evaluate(`location.hash = ${JSON.stringify(down.hash)}`);
      judge(`entry ${i + 1} followed up`, await landed(i));
      // Back to the end, and Forward to the heading
      await page.evaluate(`dispatchEvent(new WheelEvent('wheel')); history.back()`);
      const [y, end, away] = await page.evaluate(settle);
      if (Math.abs(y - end) > 1) problems.push(`entry ${i + 1}, Back: at ${Math.round(y)}px, not at the end`);
      if (!away) problems.push(`entry ${i + 1}, Back: the bar shown`);
      await page.evaluate(`dispatchEvent(new WheelEvent('wheel')); history.forward()`);
      const forward = await landed(i);
      judge(`entry ${i + 1}, Forward`, forward);
      if (forward.end) continue;
      await page.mouse('wheel', 200, 400, { deltaY: -100 });
      if (!await until(() => page.evaluate(`!document.querySelector('.tex8web-controls').classList.contains('tex8web-away')`))) {
        problems.push(`entry ${i + 1}: the bar not shown on the wheel turned up after Forward`);
      }
    }
    return problems;
  });
}

// On a wide and a phone screen: a link in the text followed to a target
// two screens or more above it, the wheel turned two screens on, then the
// first link wholly in the window followed, the wheel turned a screen on,
// Back, and Forward. Each return is to the place the wheel left there,
// within a line, and Back's with the same entry of the table of contents
// marked. Chrome's Back scrolls to the first target otherwise.
async function returning(chrome, file) {
  const problems = [];
  for (const [width, height] of [[1400, 900], [400, 800]]) {
    await chrome.withPage(pathToFileURL(file).href, { width, height }, async page => {
      const say = text => problems.push(`${width}px: ${text}`);
      const still = `new Promise(done => {
        let y = -1, same = 0;
        const frame = () => {
          same = scrollY === y ? same + 1 : 0;
          y = scrollY;
          if (same < 5) requestAnimationFrame(frame);
          else done();
        };
        requestAnimationFrame(frame);
      })`;
      const state = `(async () => {
        await ${still};
        const probe = document.createElement('div');
        probe.style.cssText = 'position: absolute; height: 1lh';
        document.querySelector('main').append(probe);
        const line = probe.offsetHeight;
        probe.remove();
        return { y: scrollY, line, hash: location.hash,
          marked: document.querySelector('#tex8web-toc [aria-current="location"]')?.textContent.trim() ?? null };
      })()`;
      // the center of a link in the text: the last whose target is two
      // screens or more above it, or the first wholly in the window
      const center = which => page.evaluate(`(() => {
        const links = [...document.querySelectorAll('main a[href^="#"]:not(.tex8web-permalink)')]
          .filter(a => document.getElementById(decodeURIComponent(a.hash.slice(1))));
        const a = ${which === 'first' ? `links.findLast(a => a.getBoundingClientRect().top
          - document.getElementById(decodeURIComponent(a.hash.slice(1))).getBoundingClientRect().top >= 2 * innerHeight)`
          : 'links.find(a => a.getBoundingClientRect().top >= 0 && a.getBoundingClientRect().bottom <= innerHeight)'};
        if (!a) return null;
        if (${which === 'first'}) a.scrollIntoView({ block: 'center', behavior: 'instant' });
        const box = a.getClientRects()[0];
        return [box.left + box.width / 2, box.top + box.height / 2];
      })()`);
      const click = async at => {
        await page.mouse('pressed', ...at);
        await page.mouse('released', ...at);
      };
      const first = await center('first');
      if (!first) return say('no link in the text to a target two screens above it');
      await page.evaluate(still);
      await click(first);
      const landed = await page.evaluate(state);
      for (let i = 0; i < 8; i++) await page.mouse('wheel', width / 2, height / 2, { deltaY: height / 4 });
      const place = await page.evaluate(state);
      if (place.y - landed.y < 1.5 * height) return say(`the wheel turned two screens: the page moved ${Math.round(place.y - landed.y)}px`);
      const second = await center('second');
      if (!second) return say('no link wholly in the window two screens below the first target');
      await click(second);
      const led = await page.evaluate(state);
      if (led.hash === place.hash) return say(`the second link left the address at ${led.hash}`);
      for (let i = 0; i < 4; i++) await page.mouse('wheel', width / 2, height / 2, { deltaY: -height / 4 });
      const read = await page.evaluate(state);
      // (as long as the place may take to be written; without a write, Back
      // and Forward fail below)
      await until(() => page.evaluate(`history.state?.place?.[0] === scrollY`), Boolean, 2000);
      await page.evaluate('history.back()');
      const back = await page.evaluate(state);
      if (back.hash !== place.hash) say(`Back: the address at ${back.hash}, not ${place.hash}`);
      if (Math.abs(back.y - place.y) > place.line) {
        say(`Back: the page at ${Math.round(back.y)}px, not at the place left, ${Math.round(place.y)}px (the first target at ${Math.round(landed.y)}px)`);
      }
      if (back.marked !== place.marked) say(`Back: "${back.marked}" marked in the table of contents, not "${place.marked}"`);
      await page.evaluate('history.forward()');
      const forward = await page.evaluate(state);
      if (Math.abs(forward.y - read.y) > forward.line) {
        say(`Forward: the page at ${Math.round(forward.y)}px, not at the place left, ${Math.round(read.y)}px (the second target at ${Math.round(led.y)}px)`);
      }
    });
  }
  return problems;
}

// The fade of a display that scrolls on a phone screen, measured by its two
// masks' positions. At its start, only the right edge fades; 20px in, the
// left fades halfway; in the middle, both; 20px from its end, the right
// halfway; at its end, only the left. Not masked: a display that fits, one
// scrolled to its end that then fits a wider screen or is printed, and one
// with keyboard focus, whose focus ring the mask would hide. A display
// copied into a preview card fades as it scrolls there.
async function fading(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 390, height: 844 }, async page => {
    // (a display's copy in a preview card, which may be wider than the text)
    // (Tab first, as a card opens on focus only after Tab)
    await page.press('Tab', 9);
    const [cards, shown] = await page.evaluate(`(() => {
      const links = document.querySelectorAll('a[href*="#"]:not(.tex8web-permalink, #tex8web-toc a, .tex8web-preview a)');
      let wrong = 0, shown = 0;
      for (const a of links) {
        a.focus({ focusVisible: true });
        for (const d of document.querySelectorAll('.tex8web-preview mjx-container[display]')) {
          const hidden = d.scrollWidth - d.clientWidth, style = getComputedStyle(d);
          const edge = 2.5 * parseFloat(style.fontSize);
          const want = hidden > 0 ? \`-\${edge}px 0px, -\${Math.min(hidden, edge)}px 0px\` : 'none';
          if ((style.maskImage === 'none' ? 'none' : style.maskPosition) !== want) wrong++;
          shown++;
        }
        a.blur();
      }
      return [wrong, shown];
    })()`);
    const problems = cards ? [`${cards} displays in preview cards with a fade that doesn't match their scroll`] : [];
    if (!shown) problems.push('no display in a preview card, for its fade');
    const index = await page.evaluate(`[...document.querySelectorAll('mjx-container[display]')]
      .findIndex(d => d.scrollWidth - d.clientWidth > 200)`);
    if (index < 0) return [...problems, 'no display that scrolls on a phone, for its fade'];
    const display = `document.querySelectorAll('mjx-container[display]')[${index}]`;
    const mask = async scroll => {
      if (scroll !== undefined) await page.evaluate(`${display}.scrollLeft = ${scroll}`);
      await page.frame();
      return page.evaluate(`(s => s.maskImage === 'none' ? 'none' : s.maskPosition)(getComputedStyle(${display}))`);
    };
    const [range, size] = await page.evaluate(`[${display}.scrollWidth - ${display}.clientWidth,
      parseFloat(getComputedStyle(${display}).fontSize)]`);
    const edge = 2.5 * size, half = edge / 2;
    const want = [[0, -edge, -edge], [half, -half, -edge], [100, 0, -edge], [range - half, 0, -half], [range, 0, 0]];
    for (const [scroll, left, right] of want) {
      const positions = `${left}px 0px, ${right}px 0px`.replace(/-0px/g, '0px');
      const got = await mask(scroll);
      if (got !== positions) problems.push(`a display that scrolls, scrolled ${scroll}px: mask ${got}, not ${positions}`);
    }
    const masked = `[...document.querySelectorAll('mjx-container[display], div.tabular, pre')]
      .filter(d => (d.scrollWidth <= d.clientWidth || getComputedStyle(d).overflowX === 'visible')
        && getComputedStyle(d).maskImage !== 'none').length`;
    const fits = await page.evaluate(masked);
    if (fits) problems.push(`${fits} displays, tabulars or verbatims that don't scroll, masked`);
    await page.evaluate(`${display}.focus({ focusVisible: true })`);
    if (await mask() !== 'none') problems.push('a display that scrolls, focused: masked, hiding the focus ring');
    await page.evaluate(`${display}.blur()`);
    const ends = `for (const d of document.querySelectorAll('mjx-container[display], div.tabular, pre')) d.scrollLeft = d.scrollWidth`;
    await page.evaluate(ends);
    await page.frame();
    await page.resize(1600, 900);
    await page.frame();
    const wide = await page.evaluate(masked);
    if (wide) problems.push(`${wide} displays, tabulars or verbatims scrolled to their end, then fitting a wider screen, masked`);
    await page.resize(390, 844);
    await page.evaluate(ends);
    await page.frame();
    await page.media('print');
    await page.frame();
    const printed = await page.evaluate(masked);
    if (printed) problems.push(`${printed} displays, tabulars or verbatims scrolled to their end, then printed, masked`);
    return problems;
  });
}

// The theme button shown before tex8web-page.js runs, with the other
// controls: a long page is drawn well before its deferred scripts run. With
// JavaScript off, the button is hidden (checked by visual.mjs on every page).
// The color-scheme meta tag, for a page drawn before its stylesheet
// applies, comes before the stylesheet, and holds the reader's saved theme
// (tex8web-fonts.js), or both schemes with none saved. Over HTTP, so that
// the saved theme is the test server's alone.
async function themed(chrome, file) {
  const problems = await earlyTheme(chrome, file);
  const server = await serve(dirname(file));
  try {
    const url = `http://127.0.0.1:${server.address().port}/${basename(file)}`;
    const scheme = `[document.querySelector('meta[name="color-scheme"]')?.content,
      !!document.querySelector('meta[name="color-scheme"] ~ link[rel="stylesheet"]')]`;
    const [none, first] = await chrome.withPage(url, {}, page => page.evaluate(scheme));
    if (!first) problems.push('no color-scheme meta tag before the stylesheet');
    if (none !== 'light dark') problems.push(`with no theme saved, the color-scheme meta tag ${none}, not light dark`);
    for (const theme of ['dark', 'light']) {
      const [saved] = await chrome.withPage(url, { before: `localStorage.setItem('tex8web-theme', '${theme}')` },
        page => page.evaluate(scheme));
      if (saved !== theme) problems.push(`with ${theme} saved, the color-scheme meta tag ${saved}`);
    }
  } finally {
    server.close();
  }
  return problems;
}
// the page at file without the scripts that scripts matches, in a copy
// beside it, given to check as its file URL
const pageScript = /<script [^>]*src='tex8web-page\.js'[^>]*><\/script>/;
async function without(file, scripts, check) {
  const copy = file.replace(/\.html$/, '.without.html');
  const html = readFileSync(file, 'utf8');
  const left = html.replace(scripts, '');
  if (left === html) return [`no script ${scripts} to leave out`];
  writeFileSync(copy, left);
  try {
    return await check(pathToFileURL(copy).href);
  } finally {
    rmSync(copy);
  }
}
const earlyTheme = (chrome, file) => without(file, pageScript, async url => {
  const shown = await chrome.withPage(url, {},
    page => page.evaluate(`document.querySelector('.tex8web-theme').checkVisibility()`));
  return shown ? [] : ['the theme button hidden with JavaScript on, before tex8web-page.js runs'];
});

// The theme button's icon, switched twice from light mode: the sun and its
// rays in light mode, the moon in dark, as page.lua draws them. A switch
// reshapes one into the other through shapes between them, and ends at the
// new theme's shape. The page fades from a cover with a filter, which is
// gone once the switch ends, with its class on the root. With reduced
// motion, the icon changes at once, with no cover.
const switching = reduced => `(async () => {
  const button = document.querySelector('.tex8web-theme'), svg = button.querySelector('svg');
  const paths = [...svg.querySelectorAll('path')], [sun, rays, moon] = paths.map(p => p.getAttribute('d'));
  const want = { light: [sun, rays], dark: [moon] };
  const shown = () => paths.filter(p => getComputedStyle(p).stroke !== 'rgba(0, 0, 0, 0)').map(p => p.getAttribute('d'));
  const ends = [];
  for (let i = 0; i < 2; i++) {
    let morphed = false, between = false;
    button.click();
    const cover = document.querySelector('.tex8web-cover');
    const covered = !!cover && getComputedStyle(cover).backdropFilter !== 'none';
    // (at most 4 s, or one frame with reduced motion)
    for (let n = 0; n < (${reduced} ? 1 : 240) && !(morphed && !svg.classList.contains('tex8web-morphing')); n++) {
      await new Promise(requestAnimationFrame);
      const d = paths[0].getAttribute('d');
      morphed ||= svg.classList.contains('tex8web-morphing');
      between ||= morphed && d !== sun && d !== moon;
    }
    // (the cover's fade of 0.2 s starts two frames after the click)
    for (let n = 0; n < 60 && document.querySelector('.tex8web-cover'); n++) await new Promise(requestAnimationFrame);
    const theme = document.documentElement.dataset.theme;
    ends.push({ theme, morphed, between, covered, left: document.querySelectorAll('.tex8web-cover, .tex8web-from-light, .tex8web-from-dark').length,
      at: JSON.stringify(shown()) === JSON.stringify(want[theme]) });
  }
  return ends;
})()`;
async function reshaping(chrome, file) {
  const problems = [];
  for (const reduced of [false, true]) {
    const ends = await chrome.withPage(pathToFileURL(file).href, { reducedMotion: reduced },
      page => page.evaluate(switching(reduced)));
    const how = reduced ? 'with reduced motion' : 'with motion';
    ends.forEach(({ theme, morphed, between, covered, left, at }, i) => {
      const where = `${how}, switch ${i + 1} to ${theme} mode`;
      if (theme !== ['dark', 'light'][i]) problems.push(`${where}: not ${['dark', 'light'][i]} mode`);
      if (!at) problems.push(`${where}: the icon not at the ${theme === 'dark' ? 'moon' : 'sun'}`);
      if (reduced && morphed) problems.push(`${where}: the icon reshaped`);
      if (!reduced && !(morphed && between)) problems.push(`${where}: the icon not reshaped through the shapes between`);
      if (reduced === covered) problems.push(`${where}: ${covered ? 'a' : 'no'} filtered cover over the page`);
      if (left) problems.push(`${where}: the cover or its class still there after the switch`);
    });
  }
  return problems;
}

// The page's grays and tints on the first frame of a theme switch, under
// the cover: each, drawn over the backgrounds behind it and put through the
// cover's backdrop filter, shows the old theme's color. Each that changes
// moves to its new color in an animation that starts with the cover's
// fade. The filter is modeled as Filter Effects defines it, in sRGB,
// clamped after each step. For the grays here, a level of 255 is up to
// 0.0045 in OKLab, so the limit of 0.01 allows for a level of rounding in
// the raster and in the colors, under the 0.015 of the smallest jump to
// the new colors. Each subject: a selector, its property, a
// pseudo-element, the animation that moves it (on the element itself),
// the layout in which the fixture must have one that is not transparent
// in one of the switches ('both' for each, '' for neither), and whether
// it is above the covers, where it shows the old color as it is. Run in
// each layout with a heading as the link's target, and on a wide screen
// with the search open on a query, with a row chosen: to dark mode and
// back, then back again as dark mode fades in. The search has a cover of
// its own, as it is in the top layer, and its line is outside it. A
// linked equation's highlight, a link's underline, and a footnote's line
// are not subjects: they change on the first frame, for their cost on a
// long page (css/tex8web.css).
const recolorSubjects = [
  ['.tex8web-controls', 'border-bottom-color', '', 'border', 'narrow'],
  ['.tex8web-control', 'color', '', 'color', 'narrow'],
  ['.tex8web-control', 'background-color', '', 'background', 'narrow'],
  ['.tex8web-permalink', 'color', '', 'color', 'wide'],
  ['.tex8web-toc-more', 'color', '', 'color', 'wide'],
  ['.tex8web-toc .tableofcontents > span', 'background-color', '::after', 'background', 'wide'],
  ['main :target, .newtheorem:has(.head > a:target), .tcolorbox:has(> a:target)', 'background-color', '', 'background', 'both'],
  ['.tex8web-search', 'outline-color', '', 'outline', 'wide', true],
  ['.tex8web-search-glass', 'color', '', 'color', 'wide'],
  ['.tex8web-search-results [aria-selected="false"] .tex8web-search-where', 'color', '', 'color', 'wide'],
  ['.tex8web-search-results [aria-selected="true"] .tex8web-search-where', 'color', '', 'color', 'wide'],
  ['.tex8web-search-note', 'color', '', 'color', ''],
  ['.tex8web-search-results mark', 'background-color', '', 'background', 'wide'],
  ['.tex8web-search-results .tex8web-search-hit', 'background-color', '', 'background', ''],
  ['.tex8web-search-results [aria-selected="true"] > a', 'background-color', '', 'background', 'wide'],
];
// (the colors at the click after skip others, before which the old ones
// are read, or are rest, the colors of the same subjects at rest)
const recolorSwitch = (skip = 0, rest = null) => `(() => {
  const root = document.documentElement, button = document.querySelector('.tex8web-theme');
  const frame = () => new Promise(requestAnimationFrame);
  // (true once ok() holds, read each frame, or false after 5 s: a frame
  // count can run out first on a busy machine)
  const until = async ok => {
    for (const end = performance.now() + 5000; !ok(); await frame()) if (performance.now() > end) return false;
    return true;
  };
  // (on a wide screen the controls are above the cover)
  const wide = getComputedStyle(root).getPropertyValue('--tex8web-layout').trim() === 'wide';
  const subjects = ${JSON.stringify(recolorSubjects)}.map(([selector, property, pseudo]) => [property, pseudo || null,
    [...document.querySelectorAll(selector)]
      .filter(el => el.checkVisibility({ opacityProperty: true }) && !(wide && el.closest('.tex8web-controls')))]);
  // (with the backgrounds between each and the page's, as a search row's,
  // over which a color that is not opaque shows: its own too for a color
  // or a pseudo-element)
  const layers = (el, property, pseudo) => {
    const out = [];
    for (let up = property === 'color' || pseudo ? el : el.parentElement; up && up !== document.body; up = up.parentElement) {
      const color = getComputedStyle(up).backgroundColor;
      if (color !== 'rgba(0, 0, 0, 0)') out.unshift(color);
    }
    return out;
  };
  const read = () => ({ background: getComputedStyle(document.body).backgroundColor,
    values: subjects.map(([property, pseudo, els]) => els.map(el => getComputedStyle(el, pseudo).getPropertyValue(property))),
    layers: subjects.map(([property, pseudo, els]) => els.map(el => layers(el, property, pseudo))) });
  const old = ${JSON.stringify(rest)} ?? read();
  // (the colors as shown at each click, read before the page script's
  // listener, for what is above the covers)
  let clicks = 0, shown;
  const atClick = () => { shown = read(); };
  addEventListener('click', atClick, true);
  window.recolored = new Promise(done => button.addEventListener('click', async function switched() {
    if (clicks++ < ${skip}) return;
    button.removeEventListener('click', switched);
    removeEventListener('click', atClick, true);
    // (an error here, such as a cancelled fade's ready, is reported as a
    // problem, as is a state not reached)
    try {
      const cover = document.querySelector('body > .tex8web-cover');
      const first = { ...read(), filter: cover && getComputedStyle(cover).backdropFilter,
        early: cover?.classList.contains('tex8web-fading') };
      if (!await until(() => !cover || cover.classList.contains('tex8web-fading'))) return done({ error: 'the cover not fading in 5 s' });
      // (once the fade has its start time, before a frame that could end it)
      const fade = (await cover?.getAnimations().find(a => a.transitionProperty === 'opacity')?.ready)?.startTime;
      const moving = subjects.map(([, pseudo, els], i) => els.map(el => el.getAnimations({ subtree: Boolean(pseudo) })
        .some(a => (a.effect.pseudoElement ?? null) === pseudo && a.animationName === 'tex8web-recolor-' + ${JSON.stringify(recolorSubjects.map(s => s[3]))}[i]
          && Math.abs(a.startTime - fade) < 0.5)));
      if (!await until(() => !document.querySelector('.tex8web-cover'))) return done({ error: 'the cover still there after 5 s' });
      done({ old, shown, first, moving, last: read() });
    } catch (error) { done({ error: String(error) }); }
  }));
})()`;
// the selectors of the stylesheet's highlights that have no color under
// the cover in each theme or no move with the fade. A linked equation's
// highlight is left out on purpose (css/tex8web.css). (The rules of a
// page's stylesheet are hidden from a file: page's script)
const uncoveredHighlights = `(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(${JSON.stringify(readFileSync(new URL('../css/tex8web.css', import.meta.url), 'utf8'))});
  const rules = [], walk = list => { for (const rule of list) { if (rule.style) rules.push(rule); if (rule.cssRules) walk(rule.cssRules); } };
  walk(sheet.cssRules);
  const split = text => { const out = ['']; let depth = 0;
    for (const c of text) { depth += '(['.includes(c) - ')]'.includes(c); if (c === ',' && !depth) out.push(''); else out[out.length - 1] += c; }
    return out.map(part => part.trim()); };
  const selectors = test => new Set(rules.filter(test).flatMap(rule => split(rule.selectorText)));
  const lit = selectors(rule => rule.style.backgroundColor === 'var(--tex8web-highlight)');
  const kept = selectors(rule => rule.style.getPropertyValue('--tex8web-x-background')
    && rule.style.animation.includes('tex8web-recolor-background'));
  return [...lit].filter(lit => !lit.includes('tex8web-eq-anchor')
    && !(kept.has('.tex8web-from-light ' + lit) && kept.has('.tex8web-from-dark ' + lit)));
})()`;
const clamp = v => Math.min(1, Math.max(0, v));
const hueRotate = deg => {
  const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  const m = [[0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928],
    [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283],
    [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072]];
  return v => m.map(row => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
};
const filterSteps = { invert: a => v => v.map(x => x * (1 - a) + (1 - x) * a), 'hue-rotate': hueRotate,
  contrast: k => v => v.map(x => (x - 0.5) * k + 0.5), brightness: b => v => v.map(x => x * b) };
const filtered = (filter, rgb) => [...filter.matchAll(/([a-z-]+)\(([\d.]+)/g)]
  .reduce((v, [, step, a]) => filterSteps[step](Number(a))(v).map(clamp), rgb.map(x => x / 255)).map(x => x * 255);
const oklab = rgb => {
  const [r, g, b] = rgb.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const oklabDistance = (a, b) => Math.hypot(...oklab(a).map((v, i) => v - oklab(b)[i]));
// a computed color, rgb(), color(srgb), or oklab() (an animated one), as
// 0 to 255 and its alpha
const fromOklab = ([L, a, b]) => {
  const [l, m, s] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b,
    L - 0.0894841775 * a - 1.291485548 * b].map(v => v ** 3);
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map(v => 255 * clamp(v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
};
const rgba = css => {
  const n = css.match(/-?[\d.]+(e-?\d+)?/g).map(Number);
  if (css.startsWith('oklab(')) return [...fromOklab(n), n[3] ?? 1];
  return css.startsWith('color(') ? [...n.slice(0, 3).map(v => v * 255), n[3] ?? 1] : [...n.slice(0, 3), n[3] ?? 1];
};
const over = (css, background) => { const [r, g, b, a] = rgba(css);
  return [r, g, b].map((v, i) => v * a + rgba(background)[i] * (1 - a)); };
const hex = rgb => '#' + rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
// the color whose image under the filter is nearest the target: the
// nearest on a grid, then the nearest around it
const nearests = new Map();
const nearest = (filter, target) => {
  const key = filter + hex(target);
  if (nearests.has(key)) return nearests.get(key);
  let best = [Infinity];
  const at = rgb => { const d = oklabDistance(filtered(filter, rgb), target); if (d < best[0]) best = [d, rgb]; };
  const range = (from, to, step) => Array.from({ length: Math.floor((Math.min(255, to) - Math.max(0, from)) / step) + 1 },
    (_, i) => Math.max(0, from) + i * step);
  for (const r of range(0, 255, 4)) for (const g of range(0, 255, 4)) for (const b of range(0, 255, 4)) at([r, g, b]);
  const [r0, g0, b0] = best[1];
  for (const r of range(r0 - 4, r0 + 4, 1)) for (const g of range(g0 - 4, g0 + 4, 1)) for (const b of range(b0 - 4, b0 + 4, 1)) at([r, g, b]);
  nearests.set(key, hex(best[1]));
  return nearests.get(key);
};
async function recoloring(chrome, file) {
  const problems = [];
  // (the wide window too low for all of the table of contents, which then
  // has its chevrons, on a touch screen, which shows the #s. The narrow one
  // with a mouse, which hovers the theme button)
  const layouts = [['wide', 1400, 700, true], ['narrow', 390, 844, false]];
  for (const [layout, width, height, touch] of layouts) {
    // (from light mode, whatever theme an earlier check saved for the
    // pages of the origin)
    const unsaved = `localStorage.removeItem('tex8web-theme')`;
    await chrome.withPage(pathToFileURL(file).href, { width, height, touch, before: unsaved }, async page => {
      if (layout === 'wide') {
        for (const selector of await page.evaluate(uncoveredHighlights)) problems.push(`the highlight of ${selector} not kept under the cover`);
      }
      const hash = await page.evaluate(`(() => { const a = document.querySelector('main h4[id]'); return a && '#' + a.id; })()`);
      if (!hash) return problems.push(`${layout}: no heading to link to`);
      await page.evaluate(`location.hash = '${hash}'`);
      await page.frame();
      // (the bar, hidden after a link's jump, shown again as the reader
      // scrolls up)
      await page.mouse('wheel', width / 2, height / 2, { deltaY: -100 });
      const barShown = `!document.querySelector('.tex8web-away, .tex8web-top .tex8web-controls')`;
      if (!await until(() => page.evaluate(barShown))) return problems.push(`${layout}, ${hash}: the bar not shown below the top`);
      // (the bar at rest before the theme button's place is read: read as
      // the bar slid in, it was above the button, which was then neither
      // hovered nor clicked)
      await finished(page);
      if (layout === 'wide') {
        const chosen = await page.evaluate(`(async () => {
          const pop = document.getElementById('tex8web-search'), input = pop.querySelector('.tex8web-search-field');
          input.value = 'the';
          pop.showPopover();
          input.dispatchEvent(new Event('input'));
          for (const end = performance.now() + 5000; !pop.querySelector('[role="option"]'); await new Promise(requestAnimationFrame)) {
            if (performance.now() > end) return false;
          }
          input.focus();
          return true;
        })()`);
        if (!chosen) return problems.push(`${layout}: no search results in 5 s`);
        // (the third row, the first with its place on a line of its own)
        for (let i = 0; i < 3; i++) await page.press('ArrowDown', 40);
        await finished(page);
      }
      const found = recolorSubjects.map(() => 0);
      const judge = (where, { old, shown: atClick, first, moving, last }) => {
        if (!first.filter || first.filter === 'none' || first.early) {
          return problems.push(`${where}: ${first.early ? 'the cover fading' : 'no filtered cover'} on the first frame`);
        }
        recolorSubjects.forEach(([selector, property, pseudo, , , above], i) => old.values[i].forEach((rest, j) => {
          const was = above ? atClick.values[i][j] : rest, now = first.values[i][j];
          if (rgba(was)[3] === 0 && rgba(now)[3] === 0) return;
          found[i]++;
          const ground = ({ background, layers }) => layers[i][j].reduce((under, layer) => `rgb(${over(layer, under).join(' ')})`, background);
          const [under, then] = [ground(above ? atClick : old), ground(first)];
          const before = over(was, under);
          const shown = above ? over(now, under) : filtered(first.filter, over(now, then));
          const jump = oklabDistance(shown, before);
          if (jump >= 0.01) {
            problems.push(`${where}: ${selector}${pseudo} ${j + 1}'s ${property}, ${was} on ${under}, then ${now}`
              + ` on ${then} ${above ? 'above' : 'under'} the cover: ${jump.toFixed(3)} in OKLab from ${hex(before)}`
              + (above ? '' : `; under the cover, ${nearest(first.filter, before)} is nearest it`));
          }
          if (now !== last.values[i][j] && !moving[i][j]) {
            problems.push(`${where}: ${selector}${pseudo} ${j + 1}'s ${property} not moving to ${last.values[i][j]} with the cover's fade`);
          }
        }));
      };
      // (the mouse on the theme button before the switch, so that it is
      // hovered in both themes)
      const [x, y] = await page.evaluate(`(box => [box.x + box.width / 2, box.y + box.height / 2])(
        document.querySelector('.tex8web-theme').getBoundingClientRect())`);
      if (!touch) await page.mouse('moved', x, y);
      const press = async () => {
        if (touch) await page.tap(x, y);
        else for (const type of ['pressed', 'released']) await page.mouse(type, x, y);
      };
      const click = `document.querySelector('.tex8web-theme').click()`;
      // (the colors at rest: in headless Chrome the cover's fade, and so
      // the switch, ends a frame after it starts in about one switch in
      // 10, with the colors' moves still running)
      // (act returns false when its switch is not the one meant)
      const run = async (where, before, script, act) => {
        await finished(page);
        await before();
        await page.evaluate(script);
        const meant = await act();
        const switched = await page.evaluate(`Promise.race([window.recolored,
          new Promise(done => setTimeout(() => done({ error: 'the theme button not clicked in 15 s' }), 15000))])`);
        if (switched.error) {
          problems.push(`${where}: ${switched.error}`);
          return { meant };
        }
        if (meant !== false) judge(where, switched);
        return { ...switched, meant };
      };
      const none = async () => {};
      const { last: dark } = await run(`${layout}, ${hash}, to dark mode`, none, recolorSwitch(), press);
      await run(`${layout}, ${hash}, to light mode`, none, recolorSwitch(), press);
      // (a second click as the first switch fades: the second cover shows
      // dark mode at rest. Clicked on the first frame after the fade has
      // its start time, up to 5 s after the first click. Tried again when
      // the fade ends before then)
      const twice = () => page.evaluate(`(async () => {
        ${click};
        const cover = document.querySelector('body > .tex8web-cover');
        const fading = () => cover.isConnected && cover.getAnimations().some(a => a.startTime !== null);
        for (const end = performance.now() + 5000; cover.isConnected && !fading() && performance.now() < end;) {
          await new Promise(requestAnimationFrame);
        }
        const meant = fading();
        ${click};
        return meant;
      })()`);
      // (none without the colors at rest, whose switch failed above)
      if (dark) {
        let fading = false;
        for (let i = 0; i < 4 && !fading; i++) {
          ({ meant: fading } = await run(`${layout}, ${hash}, back to light mode as dark mode fades in`, none, recolorSwitch(1, dark), twice));
        }
        if (!fading) problems.push(`${layout}: no second click as the first switch faded, in four tries`);
      }
      recolorSubjects.forEach(([selector, property, pseudo, , need], i) => {
        if (!found[i] && [layout, 'both'].includes(need)) problems.push(`${layout}: no ${selector}${pseudo} with a ${property}`);
      });
    });
  }
  return problems;
}

// The graphics that a theme switch shows as they are, at each step of the
// cover's fade, to dark mode and back: each pixel of a graphic between its
// colors before and after the switch, and as before on the first frame.
// An opaque graphic stays as it is, and a transparent one shows the old
// background fading to the new, the page's or a box's. On a narrow screen the graphics are half
// under the bar, which hides them in each frame too. The limit allows for
// the cover's fit of the bar's colors.
const graphicSteps = [0, 0.25, 0.5, 0.75];
async function pictureFading(chrome, file) {
  const problems = [];
  for (const [layout, width, height] of [['wide', 1400, 700], ['narrow', 390, 500]]) {
    await chrome.withPage(pathToFileURL(file).href, { width, height, before: `localStorage.removeItem('tex8web-theme')` }, async page => {
      // (the first graphic in the middle of the window, or with its top
      // 20px below the window's, under the bar, scrolled to from below so
      // that the bar shows)
      const place = await page.evaluate(`(() => {
        const img = document.querySelector('main img:not([style*="--tex8web-light-picture"])');
        if (!img) return null;
        const r = img.getBoundingClientRect();
        scrollTo({ top: r.top + scrollY - ('${layout}' === 'wide' ? innerHeight / 2 - r.height / 2 : 20) + 100, behavior: 'instant' });
        return [r.left + r.width / 2, innerHeight / 2];
      })()`);
      if (!place) return problems.push(`${layout}: no graphic without a dark copy`);
      await page.frame();
      await page.mouse('wheel', ...place, { deltaY: -100 });
      await finished(page);
      await page.evaluate('new Promise(done => setTimeout(done, 300))');
      // (the boxes of the graphics in the window, inside their edges'
      // antialiased pixels, in the page's coordinates, and the bar's
      // controls, whose icons the cover maps only roughly, as the recolor
      // checks allow: their pixels are left out)
      const { boxes, controls } = await page.evaluate(`({
        boxes: [...document.querySelectorAll('main img:not([style*="--tex8web-light-picture"])')]
          .map(img => img.getBoundingClientRect()).filter(r => r.bottom > 0 && r.top < innerHeight)
          .map(r => ({ x: Math.ceil(r.left) + 1, y: Math.ceil(r.top + scrollY) + 1, w: Math.floor(r.right) - Math.ceil(r.left) - 2,
            h: Math.floor(r.bottom) - Math.ceil(r.top) - 2, under: r.top < document.querySelector('.tex8web-controls').getBoundingClientRect().bottom })),
        controls: [...document.querySelectorAll('.tex8web-controls .tex8web-control')].map(el => el.getBoundingClientRect())
          .map(r => [r.left - 1, r.top + scrollY - 1, r.right + 1, r.bottom + scrollY + 1]) })`);
      const control = (x, y) => controls.some(([l, t, r, b]) => l <= x && x < r && t <= y && y < b);
      if (boxes.length < 2) return problems.push(`${layout}: ${boxes.length} graphics in the window, not two`);
      if (layout === 'narrow' && !boxes.every(b => b.under)) return problems.push(`${layout}: the graphics not under the bar`);
      // (one capture at a time: two at once gave one graphic the other's
      // rows)
      const shoot = async () => {
        const shots = [];
        for (const box of boxes) {
          const { width, channels, rows } = decode(Buffer.from(await page.screenshot(box.y, box.h, false), 'base64'));
          shots.push(Array.from({ length: box.h }, (_, y) => Array.from({ length: box.w }, (_, x) =>
            [...rows.subarray((y * width + box.x + x) * channels, (y * width + box.x + x) * channels + 3)])));
        }
        return shots;
      };
      for (const theme of ['dark', 'light']) {
        const where = `${layout}, to ${theme} mode`;
        const before = await shoot();
        // (the click, then the cover's fade and the moves that start with it
        // held at its start, and the theme icon, which the captures of the
        // bar's rows hold, at its end)
        const held = await page.evaluate(`(async () => {
          document.querySelector('.tex8web-theme').click();
          const cover = document.querySelector('.tex8web-cover');
          for (const end = performance.now() + 5000; !cover?.getAnimations().length; await new Promise(requestAnimationFrame)) {
            if (performance.now() > end) return false;
          }
          await cover.getAnimations()[0].ready;
          await null;
          for (const a of document.getAnimations()) a.pause();
          for (const end = performance.now() + 5000; document.querySelector('.tex8web-morphing'); await new Promise(requestAnimationFrame)) {
            if (performance.now() > end) return false;
          }
          return true;
        })()`);
        if (!held) {
          problems.push(`${where}: no fading cover, or the theme icon still reshaping, after 5 s`);
          continue;
        }
        const frames = [];
        for (const step of graphicSteps) {
          await page.evaluate(`for (const a of document.getAnimations()) a.currentTime = ${step} * a.effect.getComputedTiming().duration`);
          frames.push(await shoot());
        }
        await page.evaluate(`(async () => {
          for (const a of document.getAnimations()) a.finish();
          while (document.querySelector('.tex8web-cover')) await new Promise(requestAnimationFrame);
        })()`);
        await finished(page);
        const after = await shoot();
        boxes.forEach((box, i) => frames.forEach((frame, k) => {
          let worst = 0, at;
          frame[i].forEach((row, y) => row.forEach((pixel, x) => control(box.x + x, box.y + y) || pixel.forEach((v, c) => {
            const was = before[i][y][x][c], now = after[i][y][x][c];
            const off = k === 0 ? Math.abs(v - was) : Math.max(0, Math.min(was, now) - v, v - Math.max(was, now));
            if (off > worst) [worst, at] = [off, [x, y, before[i][y][x], after[i][y][x], pixel]];
          })));
          if (worst > 12) {
            problems.push(`${where}: graphic ${i + 1} at ${graphicSteps[k] * 100}% of the fade, at (${at[0]}, ${at[1]}) of its box,`
              + ` ${at[4]}: ${worst} levels ${k === 0 ? `from ${at[2]} before the switch` : `outside ${at[2]} before and ${at[3]} after`}`);
          }
        }));
      }
    });
  }
  return problems;
}

// On a wide screen the controls are above the cover, so at a theme switch
// each shows the old theme's colors on the first frame, unfiltered, and
// moves to the new ones with the cover's fade: the theme button's icon and
// fill when hovered or focused, its focus ring, and another control's icon
// and ring, each from its colors as shown at the click. Run with the mouse
// on the button, to dark mode and back, then back again as dark mode
// fades in, and with the button or another control focused from the
// keyboard, as a fresh page's focus() does. The limit is the recolor
// check's, over the old page's background, which the cover shows.
const controlProperties = [['color', 'color'], ['background-color', 'background'], ['outline-color', 'outline']];
const controlSwitch = (skip = 0) => `(() => {
  const frame = () => new Promise(requestAnimationFrame);
  const until = async ok => {
    for (const end = performance.now() + 5000; !ok(); await frame()) if (performance.now() > end) return false;
    return true;
  };
  const button = document.querySelector('.tex8web-theme');
  const idle = [...document.querySelectorAll('.tex8web-controls .tex8web-control')].find(el => el !== button && el.checkVisibility());
  const els = [button, idle];
  // (an outline is read only where it is drawn)
  const read = () => ({ background: getComputedStyle(document.body).backgroundColor,
    values: els.map(el => ${JSON.stringify(controlProperties)}.map(([property]) => {
      const style = getComputedStyle(el);
      return property === 'outline-color' && style.outlineStyle === 'none' ? null : style.getPropertyValue(property);
    })) });
  // (read before the page script's listener, as the click lands)
  let clicks = 0, old;
  addEventListener('click', function shown() {
    if (clicks < ${skip}) return;
    removeEventListener('click', shown, true);
    old = read();
  }, true);
  window.recolored = new Promise(done => button.addEventListener('click', async function switched() {
    if (clicks++ < ${skip}) return;
    button.removeEventListener('click', switched);
    try {
      const cover = document.querySelector('.tex8web-cover');
      if (!cover || cover.classList.contains('tex8web-fading')) return done({ error: 'no unfaded cover on the first frame' });
      const first = read();
      // (the moves held at their start until the fade: WebKit starts their
      // clocks at the restyle, and a move let run until then was drawn part
      // way on the first frame)
      first.running = els.flatMap(el => el.getAnimations())
        .filter(a => a.animationName?.startsWith('tex8web-recolor') && (a.playState !== 'paused' || a.currentTime !== 0)).length;
      if (!await until(() => cover.classList.contains('tex8web-fading'))) return done({ error: 'the cover not fading in 5 s' });
      const fade = (await cover.getAnimations().find(a => a.transitionProperty === 'opacity')?.ready)?.startTime;
      const moving = els.map(el => ${JSON.stringify(controlProperties)}.map(([, move]) => el.getAnimations()
        .some(a => a.animationName === 'tex8web-recolor-' + move && Math.abs(a.startTime - fade) < 0.5)));
      if (!await until(() => !document.querySelector('.tex8web-cover'))) return done({ error: 'the cover still there after 5 s' });
      done({ old, first, moving, last: read() });
    } catch (error) { done({ error: String(error) }); }
  }));
})()`;
async function controlRecoloring(chrome, file) {
  const problems = [];
  // (fills, rings, and icons that are not transparent)
  const found = { fill: 0, ring: 0, "other control's ring": 0, "other control's icon": 0 };
  const judge = (where, { old, first, moving, last }) => {
    if (first.running) problems.push(`${where}: ${first.running} of the controls' moves not held at their start after the click`);
    old.values.forEach((values, i) => values.forEach((was, j) => {
      const now = first.values[i][j], [property] = controlProperties[j];
      if (was === null || now === null || (rgba(was)[3] === 0 && rgba(now)[3] === 0)) return;
      if (property === 'outline-color') found[i ? "other control's ring" : 'ring']++;
      else if (i === 1) found["other control's icon"]++;
      else if (property === 'background-color') found.fill++;
      const what = `${where}: the ${i ? 'other control' : 'theme button'}'s ${property}`;
      const jump = oklabDistance(over(now, old.background), over(was, old.background));
      if (jump >= 0.01) problems.push(`${what}, ${was}, then ${now} on the first frame: ${jump.toFixed(3)} in OKLab`);
      if (now !== last.values[i][j] && !moving[i][j]) problems.push(`${what} not moving to ${last.values[i][j]} with the cover's fade`);
    }));
  };
  const unsaved = `localStorage.removeItem('tex8web-theme')`;
  const run = async (page, where, script, act) => {
    await finished(page);
    await page.evaluate(script);
    const meant = await act();
    const switched = await page.evaluate(`Promise.race([window.recolored,
      new Promise(done => setTimeout(() => done({ error: 'the theme button not clicked in 15 s' }), 15000))])`);
    if (switched.error) problems.push(`${where}: ${switched.error}`);
    else if (meant !== false) judge(where, switched);
    return { ...switched, meant };
  };
  const click = `document.querySelector('.tex8web-theme').click()`;
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 700, before: unsaved }, async page => {
    const [x, y] = await page.evaluate(`(box => [box.x + box.width / 2, box.y + box.height / 2])(
      document.querySelector('.tex8web-theme').getBoundingClientRect())`);
    await page.mouse('moved', x, y);
    const press = async () => { for (const type of ['pressed', 'released']) await page.mouse(type, x, y); };
    await run(page, 'the mouse on the button, to dark mode', controlSwitch(), press);
    await run(page, 'the mouse on the button, to light mode', controlSwitch(), press);
    // (a second click once the first switch's fade has its start time, as
    // in the recolor check)
    const twice = () => page.evaluate(`(async () => {
      ${click};
      const cover = document.querySelector('.tex8web-cover');
      const fading = () => cover.isConnected && cover.getAnimations().some(a => a.startTime !== null);
      for (const end = performance.now() + 5000; cover.isConnected && !fading() && performance.now() < end;) {
        await new Promise(requestAnimationFrame);
      }
      const meant = fading();
      ${click};
      return meant;
    })()`);
    let fading = false;
    for (let i = 0; i < 4 && !fading; i++) {
      ({ meant: fading } = await run(page, 'the mouse on the button, back to light mode as dark mode fades in',
        controlSwitch(1), twice));
    }
    if (!fading) problems.push('no second click as the first switch faded, in four tries');
  });
  // (in Safari, which does not focus a clicked button, another control
  // keeps its ring through a click on the theme button)
  for (const [focused, name] of [['.tex8web-theme', 'the button'], ['.tex8web-controls .tex8web-control:not(.tex8web-theme)', 'another control']]) {
    await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 700, before: unsaved }, async page => {
      await page.evaluate(`[...document.querySelectorAll('${focused}')].find(el => el.checkVisibility()).focus()`);
      for (const theme of ['dark', 'light']) await run(page, `${name} focused, to ${theme} mode`, controlSwitch(), () => page.evaluate(click));
    });
  }
  for (const [kind, count] of Object.entries(found)) if (!count) problems.push(`no ${kind} that is not transparent`);
  return problems;
}

// Each margin note's box, its mark's top (the title block's for the first
// page's footer), its line height, its cap if it is cut short, and, for a
// footnote, the baselines of its first line and of its mark's line, read
// from empty boxes put on them.
const sidenoteBoxes = `[...document.querySelectorAll('.tex8web-sidenote')].map(note => {
  const back = note.querySelector('.footnote-mark a'), s = getComputedStyle(note), r = note.getBoundingClientRect();
  const mark = note.matches('.tex8web-footer') ? note.previousElementSibling : document.getElementById(decodeURIComponent(back.hash.slice(1)));
  const baseline = put => {
    const probe = document.createElement('span');
    probe.style.cssText = 'font-size: 0; line-height: 0';
    put(probe);
    const y = probe.getBoundingClientRect().top + scrollY;
    probe.remove();
    return y;
  };
  return { top: r.top + scrollY, left: r.left, height: r.height, whole: note.scrollHeight, mark: mark.getBoundingClientRect().top + scrollY,
    line: parseFloat(getComputedStyle(note.querySelector('p')).lineHeight), clipped: note.classList.contains('tex8web-clipped'),
    cap: s.maxHeight === 'none' ? null : parseFloat(s.maxHeight), mask: s.maskImage, text: note.textContent.trim().slice(0, 24),
    baselines: back && [baseline(probe => note.querySelector('p').prepend(probe)), baseline(probe => mark.before(probe))] };
})`;
// (tolerance and least in tex8web-page.js)
const sidenoteTolerance = 3, sidenoteLeast = 3;
// A cut note's lines of text, without raised marks, against its edge: the
// lines shown, those cut through, and the space from the last line shown
// to the edge; the edge's style and colors, and the page's text, faint,
// and hover colors; its ellipsis, from the end of that line's text and
// from its top, and the room right of it; its tint, and the color of the
// strip under its text.
const sidenoteCut = i => `(() => {
  const note = document.querySelectorAll('.tex8web-sidenote')[${i}], box = note.getBoundingClientRect(), s = getComputedStyle(note);
  const range = document.createRange(), walker = document.createTreeWalker(note, NodeFilter.SHOW_TEXT), lines = [];
  for (let t; (t = walker.nextNode());) {
    if (!t.data.trim() || t.parentElement.closest('sup')) continue;
    range.selectNodeContents(t);
    for (const r of range.getClientRects()) {
      if (!r.width) continue;
      const line = lines.find(l => Math.abs(l.top - r.top) < r.height / 2);
      if (line) Object.assign(line, { bottom: Math.max(line.bottom, r.bottom), right: Math.max(line.right, r.right) });
      else lines.push({ top: r.top, bottom: r.bottom, right: r.right });
    }
  }
  const edge = box.bottom - parseFloat(s.borderBottomWidth), end = edge - parseFloat(s.paddingBottom);
  const shown = lines.filter(l => l.bottom <= end + 0.5).sort((a, b) => a.top - b.top), last = shown.at(-1);
  const color = name => {
    const probe = document.createElement('span');
    probe.style.color = 'var(' + name + ')';
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  };
  const after = getComputedStyle(note.querySelector(':scope > p'), '::after'), strip = getComputedStyle(note, '::after');
  return { shown: shown.length, through: lines.filter(l => l.top < end - 0.5 && l.bottom > end + 0.5).length,
    below: last && edge - last.bottom, edge: [s.borderBottomStyle, s.borderBottomWidth, s.borderBottomColor],
    colors: { text: color('--tex8web-text'), faint: color('--tex8web-faint'), hover: color('--tex8web-hover'), bg: color('--tex8web-bg') },
    ellipsis: after.content, ellipsisColor: after.color, size: parseFloat(after.fontSize),
    after: last && parseFloat(after.left) - (last.right - box.left), from: last && parseFloat(after.top) - (last.top - box.top),
    room: box.width - parseFloat(after.left), tint: s.backgroundColor, shadow: s.boxShadow, strip: strip.backgroundColor };
})()`;
// the shadows of a computed box-shadow, as [x, y, blur, spread]
const shadows = value => value === 'none' ? [] : value.split(/,(?![^(]*\))/).map(shadow => shadow.replace(/rgba?\([^)]*\)/, '').trim().split(/\s+/).map(parseFloat));

// a promise that resolves once the window has not scrolled for five frames
const scrollSettled = `new Promise(done => {
  let last = scrollY, same = 0;
  const tick = () => {
    same = scrollY === last ? same + 1 : 0;
    last = scrollY;
    if (same >= 5) done();
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})`;

// Margin notes that crowd, at 1400px: each note starts within the
// tolerance of its mark or is cut short, after its last whole line within
// its cap, at least three lines; a footnote's first baseline is level with
// its mark's line's, or below it; the notes are 2.5rem from the text. Two
// short notes a line apart move and stay whole, and a run of long ones is
// cut, the last too. A cut note's edge is dotted, 3px or more below its
// last line, in the faint color, and the next line is hidden; a faint
// ellipsis follows that line's text, with room right of it. Pointed at,
// the note is tinted down to its edge and no further, and its edge and
// ellipsis are in the text's color. A click, a double click, Enter, or
// Space opens a cut note whole, which moves the next one down, and a
// click, Enter, or Space closes it again; the focus on a link in its
// hidden part opens it, and so does a search for words there; a click on
// its link back follows the link. Its mark pointed at tints the note and
// opens no card, and its mark clicked opens it. Closed at the page's end,
// the last note leaves the window where it was, and the page keeps its
// height until the window is scrolled up. In print, every note is whole
// (at 390px: phoneClipping).
async function clipping(chrome, file) {
  const problems = [];
  const whole = (boxes, where) => {
    for (const [i, n] of boxes.entries()) {
      if (n.cap !== null || n.mask !== 'none') problems.push(`${where}: note ${i + 1} (${n.text}) cut to ${n.cap}px, the mask ${n.mask}`);
    }
  };
  await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, async page => {
    const click = async (x, y, clickCount = 1) => {
      await page.mouse('pressed', x, y, { button: 'left', clickCount });
      await page.mouse('released', x, y, { button: 'left', clickCount });
    };
    const boxes = await page.evaluate(sidenoteBoxes);
    for (const [i, n] of boxes.entries()) {
      const name = `note ${i + 1} (${n.text})`;
      if (!n.clipped && n.top - n.mark > sidenoteTolerance * n.line + 1) problems.push(`${name}: ${((n.top - n.mark) / n.line).toFixed(1)} lines below its mark, and whole`);
      if (n.clipped && !(n.height <= n.cap + 0.5)) problems.push(`${name}: cut to ${n.height.toFixed(1)}px, its cap ${n.cap}px`);
      if (n.baselines && n.baselines[0] < n.baselines[1] - 0.5) {
        problems.push(`${name}: its first baseline ${(n.baselines[1] - n.baselines[0]).toFixed(1)}px above its mark's line's`);
      }
    }
    // (the first note, and the first of the long ones, at their marks)
    for (const start of ['1A first note', '3The first long']) {
      const n = boxes.find(n => n.text.startsWith(start));
      if (!n?.baselines || Math.abs(n.baselines[0] - n.baselines[1]) > 0.5) {
        problems.push(`the note "${start}": its first baseline ${n?.baselines?.map(y => y?.toFixed(1)).join('px, its mark line\'s ')}px`);
      }
    }
    const gap = await page.evaluate(`(() => {
      const box = document.body.getBoundingClientRect(), rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      return (document.querySelector('.tex8web-sidenote:not(.tex8web-footer)').getBoundingClientRect().left
        - box.right + parseFloat(getComputedStyle(document.body).paddingRight)) / rem;
    })()`);
    if (Math.abs(gap - 2.5) > 0.05) problems.push(`the notes ${gap.toFixed(2)}rem from the text, not 2.5rem`);
    const moved = boxes.find(n => n.text.startsWith('2A second note')), cut = boxes.filter(n => n.clipped);
    if (!(moved && !moved.clipped && moved.top > moved.mark + 0.5)) problems.push('the second short note not moved below its mark, or cut');
    if (!(cut.length >= 6 && boxes.at(-1).clipped)) problems.push(`${cut.length} notes cut, and the last ${boxes.at(-1).clipped ? '' : 'not '}cut`);
    const i = boxes.findIndex((n, j) => n.clipped && j < boxes.length - 1);
    if (i < 0) return;
    const name = `note ${i + 1}`, state = `(${sidenoteBoxes})[${i}]`, next = `(${sidenoteBoxes})[${i + 1}].top`;
    // (whole within 2px: the glyph boxes of a note's last line, which are
    // taller than its line where the pitch is close to the font's height,
    // reach below the note, and scrollHeight is rounded)
    const open = s => !s.clipped && s.height >= s.whole - 2 && s.mask === 'none';
    for (const [j, n] of boxes.entries()) {
      if (!n.clipped) continue;
      const c = await page.evaluate(sidenoteCut(j));
      const where = `note ${j + 1} (${n.text})`;
      if (c.through || c.shown < sidenoteLeast) problems.push(`${where}: ${c.shown} lines shown, ${c.through} cut through`);
      if (!(c.below >= 2.5 && c.edge.join() === `dotted,2px,${c.colors.faint}` && c.strip === c.colors.bg)) {
        problems.push(`${where}: its edge ${c.edge.join(' ')}, ${c.below?.toFixed(1)}px below its last line, over a strip in ${c.strip}`);
      }
      if (!(c.ellipsis === '"\u2026"' && c.ellipsisColor === c.colors.faint && c.after >= 0 && c.after <= 0.5 * c.size
          && Math.abs(c.from) <= 1 && c.room >= c.size)) {
        problems.push(`${where}: its ellipsis ${c.ellipsis} in ${c.ellipsisColor}, ${c.after?.toFixed(1)}px after its last line's text, ${c.from?.toFixed(1)}px below its top, ${c.room?.toFixed(1)}px from the edge`);
      }
    }
    // (a point in the note's text, below its mark, pointed at)
    const [x, y] = await page.evaluate(`(r => [r.left + r.width / 2, r.top + r.height / 2])(document.querySelectorAll('.tex8web-sidenote')[${i}].getBoundingClientRect())`);
    await page.mouse('moved', x, y, { button: 'none', buttons: 0 });
    const hovered = await page.evaluate(sidenoteCut(i));
    const tint = shadows(hovered.shadow);
    if (!(hovered.tint === hovered.colors.hover && hovered.strip === hovered.colors.hover && tint.length
        && tint.every(([, dy, blur, spread = 0]) => dy <= 0 && !blur && spread <= 0))) {
      problems.push(`${name} pointed at: tinted ${hovered.tint}, its strip ${hovered.strip}, its shadows ${hovered.shadow}`);
    }
    if (!(hovered.edge.join() === `dotted,2px,${hovered.colors.text}` && hovered.ellipsisColor === hovered.colors.text)) {
      problems.push(`${name} pointed at: its edge ${hovered.edge.join(' ')}, its ellipsis in ${hovered.ellipsisColor}`);
    }
    await click(x, y);
    const clicked = await until(() => page.evaluate(state), open);
    if (!clicked) problems.push(`${name} clicked: not whole`);
    else if (await page.evaluate(next) <= boxes[i + 1].top + 1) problems.push(`${name} clicked: the next note not moved down`);
    await click(x, y);
    if (!await until(() => page.evaluate(state), s => s.clipped)) problems.push(`${name} clicked twice: not cut again`);
    await click(x, y);
    await click(x, y, 2);
    if (!await until(() => page.evaluate(state), open)) problems.push(`${name} double-clicked: not whole`);
    await click(x, y);
    if (!await until(() => page.evaluate(state), s => s.clipped)) problems.push(`${name} double-clicked, then clicked: not cut again`);
    // (a double click on a word of the opened note: the word selected, and
    // the note still open after the time a double click takes)
    const [wx, wy] = await page.evaluate(`(note => {
      note.querySelector('.tex8web-note-toggle').click();
      const walker = document.createTreeWalker(note.querySelector('p'), NodeFilter.SHOW_TEXT);
      let text;
      while ((text = walker.nextNode()) && text.data.trim().length < 8);
      const range = document.createRange();
      range.setStart(text, text.data.search(/\\S/));
      range.setEnd(text, text.data.search(/\\S/) + 3);
      const r = range.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    })(document.querySelectorAll('.tex8web-sidenote')[${i}])`);
    await click(wx, wy);
    await click(wx, wy, 2);
    await new Promise(done => setTimeout(done, 500));
    const [doubled, word] = await Promise.all([page.evaluate(state), page.evaluate('getSelection().toString()')]);
    if (!open(doubled) || !word.trim()) problems.push(`${name} opened, then a word double-clicked: ${open(doubled) ? 'no word selected' : 'the note cut again'}`);
    await page.evaluate(`getSelection().removeAllRanges(), document.querySelectorAll('.tex8web-sidenote')[${i}].querySelector('.tex8web-note-toggle').click()`);
    if (!await until(() => page.evaluate(state), s => s.clipped)) problems.push(`${name} closed by its button: not cut again`);
    await page.evaluate(`document.querySelectorAll('.tex8web-sidenote')[${i}].querySelector('.tex8web-note-toggle').focus()`);
    await page.press('Enter', 13, 0, '\r');
    if (!await until(() => page.evaluate(state), open)) problems.push(`${name} focused, then Enter: not whole`);
    await page.press(' ', 32);
    if (!await until(() => page.evaluate(state), s => s.clipped)) problems.push(`${name} open, then Space: not cut again`);
    // (the focus on the link in the hidden part of the fifth long note)
    const fifth = `(${sidenoteBoxes}).find(n => n.text.startsWith('7The fifth'))`;
    await page.evaluate(`[...document.querySelectorAll('.tex8web-sidenote')].find(n => n.textContent.includes('The fifth long note')).querySelector('p > a[href]').focus()`);
    if (!await until(() => page.evaluate(fifth), open)) problems.push('a link in the hidden part of the fifth long note focused: the note not whole');
    // (a search for words in the hidden part of the first long note, cut
    // again first if a step above failed and left it whole)
    const first = `(${sidenoteBoxes}).find(n => n.text.startsWith('3The first long'))`;
    await page.evaluate(`(() => {
      const note = document.querySelectorAll('.tex8web-sidenote')[${i}];
      if (!note.matches('.tex8web-clipped')) note.querySelector('.tex8web-note-toggle').click();
      const input = document.querySelector('.tex8web-search-field');
      input.value = 'sources of each claim';
      input.dispatchEvent(new Event('input'));
      document.querySelector('.tex8web-search-results a[data-target]')?.click();
    })()`);
    if (!await until(() => page.evaluate(first), open)) problems.push('a search for words in the hidden part of the first long note: the note not whole');
    // (closed again, once the search's smooth scroll has ended: an instant
    // scroll during it does not stop it under load, and the window then
    // moved 10 to 20px after the link back was measured)
    await page.evaluate(scrollSettled);
    await page.evaluate(`document.querySelectorAll('.tex8web-sidenote')[${i}].querySelector('.tex8web-note-toggle').click(),
      scrollTo({ top: 0, behavior: 'instant' })`);
    // (a click on the note's link back to its mark)
    const [bx, by, hash] = await page.evaluate(`(a => (r => [r.left + r.width / 2, r.top + r.height / 2, a.hash])(a.getBoundingClientRect()))(
      document.querySelectorAll('.tex8web-sidenote')[${i}].querySelector('.footnote-mark a'))`);
    await click(bx, by);
    if (!await until(() => page.evaluate('location.hash'), h => h === hash)) problems.push(`${name}'s link back clicked: not followed`);
    else if (!(await page.evaluate(state)).clipped) problems.push(`${name}'s link back clicked: the note opened`);
    // (the cut note's mark pointed at, then clicked, once the link's smooth
    // scroll and the scroll to the mark are over, as a scroll closes a card
    // or a tint. The search's rows, kept from the search above, link to
    // the note too.)
    let settled;
    await until(async () => settled === (settled = await page.evaluate('scrollY')));
    const [mx, my, markHash] = await page.evaluate(`(async () => {
      const note = document.querySelectorAll('.tex8web-sidenote')[${i}];
      const mark = [...document.querySelectorAll('a[href^="#"]:not(aside a, #tex8web-search a)')].find(a => document.getElementById(decodeURIComponent(a.hash.slice(1)))?.closest('aside') === note);
      mark.scrollIntoView({ block: 'center', behavior: 'instant' });
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const r = mark.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2, mark.hash];
    })()`);
    await page.mouse('moved', mx, my, { button: 'none', buttons: 0 });
    const pointed = `(note => [note.classList.contains('tex8web-pointed'), document.getElementById('tex8web-preview').matches(':popover-open')])(document.querySelectorAll('.tex8web-sidenote')[${i}])`;
    const tinted = await until(() => page.evaluate(pointed), ([note, card]) => note || card);
    if (!tinted || tinted[1] || !(await page.evaluate(pointed))[0]) problems.push(`${name}'s mark pointed at: ${tinted?.[1] ? 'a card' : 'the note not tinted'}`);
    await click(mx, my);
    if (!await until(() => Promise.all([page.evaluate(state), page.evaluate('location.hash')]), ([s, h]) => open(s) && h === markHash)) {
      problems.push(`${name}'s mark clicked: the note not opened, or the link not followed`);
    }
    // (the last note opened at the page's end, scrolled to its end, and
    // closed; then the window scrolled to the top)
    const middle = `(r => [r.left + r.width / 2, (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2])([...document.querySelectorAll('.tex8web-sidenote')].at(-1).getBoundingClientRect())`;
    const last = `(${sidenoteBoxes}).at(-1)`, bottom = `(scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }), scrollY)`;
    await page.evaluate(bottom);
    await click(...await page.evaluate(middle));
    if (!await until(() => page.evaluate(last), open)) problems.push('the last note clicked: not whole');
    else {
      const at = await page.evaluate(bottom), height = await page.evaluate('document.documentElement.scrollHeight');
      await click(...await page.evaluate(middle));
      if (!await until(() => page.evaluate(last), s => s.clipped)) problems.push('the last note clicked again: not cut');
      const kept = await page.evaluate('[scrollY, document.documentElement.scrollHeight]');
      if (Math.abs(kept[0] - at) > 1 || kept[1] < height) problems.push(`the last note closed at the page's end: the window moved from ${at}px to ${kept[0]}px, the page ${height}px tall, then ${kept[1]}px`);
      await page.evaluate(`scrollTo({ top: 0, behavior: 'instant' })`);
      if (!await until(() => page.evaluate('document.documentElement.scrollHeight'), h => h < height)) problems.push('the window scrolled to the top: the page still as tall as with the last note open');
    }
    // (the picture in the hidden part of the sixth long note, clicked once
    // the note is open: the picture opened, and the note still open)
    const sixth = `[...document.querySelectorAll('.tex8web-sidenote')].find(n => n.textContent.includes('The sixth long note'))`;
    const [px, py] = await page.evaluate(`(note => {
      note.querySelector('.tex8web-note-toggle').click();
      const img = note.querySelector('img');
      img.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = img.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    })(${sixth})`);
    await click(px, py);
    const viewed = await until(() => page.evaluate(`!!document.querySelector('.tex8web-viewer:popover-open')`));
    await new Promise(done => setTimeout(done, 500));
    const sixthOpen = await page.evaluate(`!${sixth}.classList.contains('tex8web-clipped')`);
    if (!viewed || !sixthOpen) problems.push(`the picture in the opened sixth long note clicked: ${viewed ? '' : 'the picture not opened'}${!viewed && !sixthOpen ? ', and ' : ''}${sixthOpen ? '' : 'the note cut again'}`);
    if (viewed) {
      await page.press('Escape', 27);
      await until(() => page.evaluate(`!document.querySelector('.tex8web-viewer:popover-open')`));
    }
    await page.media('print');
    whole(await page.evaluate(sidenoteBoxes), 'printed');
    await page.media('');
  });
  return problems;
}

// Each footnote's lines after the text on a narrow screen, from its top
// left, with formulas' parts on each line they are broken across; the end
// of its text shown, above its padding; its cap if it is cut short, its
// edge below, and the border image of its side bar; its ellipsis's left,
// from its border box, and size; the lines that hold formulas; and its
// line pitch, the median step between its lines' bottoms, and its padding
// above.
const phoneNotes = `[...document.querySelectorAll('.tex8web-sidenote')].map(note => {
  const box = note.getBoundingClientRect(), s = getComputedStyle(note), range = document.createRange(), rects = [];
  const walker = document.createTreeWalker(note, NodeFilter.SHOW_TEXT);
  for (let t; (t = walker.nextNode());) {
    if (!t.data.trim() || t.parentElement.closest('sup, mjx-container, .tex8web-note-toggle')) continue;
    range.selectNodeContents(t);
    rects.push(...range.getClientRects());
  }
  const formula = [...note.querySelectorAll('mjx-container')].flatMap(m => [...m.getClientRects()]);
  rects.push(...formula);
  const line = parseFloat(getComputedStyle(note.querySelector('p')).lineHeight), lines = [];
  for (const r of rects.filter(r => r.width && r.height).sort((a, b) => (a.top + a.bottom) - (b.top + b.bottom))) {
    const last = lines.at(-1), mid = (r.top + r.bottom) / 2 - box.top;
    if (last && mid - last.at < line / 2) {
      Object.assign(last, { top: Math.min(last.top, r.top - box.top), bottom: Math.max(last.bottom, r.bottom - box.top), right: Math.max(last.right, r.right - box.left) });
    } else lines.push({ at: mid, top: r.top - box.top, bottom: r.bottom - box.top, right: r.right - box.left });
  }
  const after = getComputedStyle(note.querySelector(':scope > p'), '::after');
  // (the lines that hold a part of a formula)
  const parts = lines.flatMap((l, k) => formula.some(r => Math.abs((r.top + r.bottom) / 2 - box.top - l.at) < line / 2) ? [k + 1] : []);
  const steps = lines.slice(1).map((l, k) => l.bottom - lines[k].bottom).sort((a, b) => a - b);
  return { text: note.textContent.trim().slice(0, 16), lines, formula: parts.join(), pitch: steps[steps.length >> 1] ?? line,
    height: box.height, whole: note.scrollHeight, pad: parseFloat(s.paddingTop), end: box.height - parseFloat(s.borderBottomWidth) - parseFloat(s.paddingBottom),
    clipped: note.classList.contains('tex8web-clipped'), cap: s.maxHeight === 'none' ? null : parseFloat(s.maxHeight),
    edge: s.borderBottomStyle === 'none' ? 'none' : s.borderBottomStyle + ' ' + s.borderBottomWidth, image: s.borderImageSource !== 'none',
    ellipsis: after.content, ellipsisLeft: parseFloat(after.left) + note.clientLeft, size: parseFloat(after.fontSize) };
})`;
// (narrowShown and narrowHidden in tex8web-page.js)
const phoneShown = 5, phoneHidden = 2;

// Footnotes after the text, at 390px: a note seven line pitches tall or
// more, rounded, is cut after its last whole line that ends within five
// pitches, rounded, also where a tall display gives it fewer than seven
// lines, and a plain note so after its fifth line; a shorter note is
// whole. A cut note has no dotted edge below, and its side bar ends in
// dots; a faint ellipsis follows the last word or formula of its last
// line shown, also where a formula there breaks onto the next line.
// Pointed at, the note is tinted, padded on its top and end sides only,
// with only its top end corner round, and its side bar and ellipsis are
// in the text's color. A tap opens it whole, and a second tap closes it;
// a tap on its mark shows the mark's card, and a second tap follows the
// link and opens the note. Enter on its button opens it, with the button
// in the note, and Space closes it. Opened, with its top scrolled above
// the window, and tapped low, it closes with the text after it where it
// was on the screen. Placed again at 400px, the notes under six pitches
// are not measured. After a switch to a wide window, the notes are as on
// a wide page, and back at 390px, as before. In print, every note is
// whole.
async function phoneClipping(chrome, file) {
  const problems = [];
  const open = n => !n.clipped && n.cap === null && n.height >= n.whole - 2;
  const read = page => page.evaluate(phoneNotes);
  // (the clipped flags, caps, and side bars, to compare two layouts)
  const layout = notes => JSON.stringify(notes.map(n => [n.clipped, n.cap && Math.round(n.cap), n.image]));
  const wide = await chrome.withPage(pathToFileURL(file).href, { width: 1400, height: 900 }, page => read(page));
  await chrome.withPage(pathToFileURL(file).href, { width: 390, height: 844 }, async page => {
    // (the side bar's rows, from the note's top, each true where it is the
    // page's background more than the bar's color, with the bar's color
    // halfway down; the note in the window)
    const bar = async i => {
      const box = await page.evaluate(`(note => {
        note.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = note.getBoundingClientRect();
        return { y: Math.floor(r.top + scrollY), h: Math.ceil(r.bottom) - Math.floor(r.top), x: Math.floor(r.left + note.clientLeft / 2) };
      })(document.querySelectorAll('.tex8web-sidenote')[${i}])`);
      const { width, channels, rows } = decode(Buffer.from(await page.screenshot(box.y, box.h, false), 'base64'));
      const pixel = (x, y) => [...rows.subarray((y * width + x) * channels, (y * width + x) * channels + 3)];
      const far = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
      const color = pixel(box.x, box.h >> 1), bg = pixel(box.x - 6, box.h >> 1);
      return { color, gaps: Array.from({ length: box.h }, (_, y) => far(pixel(box.x, y), bg) < far(color, bg) / 4) };
    };
    const notes = await read(page), cut = notes.filter(n => n.clipped);
    const whole = notes.filter(n => !n.clipped).map(n => n.lines.length);
    if (![1, 4, 6].every(k => whole.includes(k)) || !cut.some(n => n.lines.length === 7) || !cut.some(n => n.formula === '5,6')
      || !cut.some(n => n.lines.length < phoneShown + phoneHidden)) {
      problems.push(`whole notes of ${whole.join(', ')} lines, and cut notes of ${cut.map(n => n.lines.length).join(', ')} lines, with formulas on lines ${cut.map(n => n.formula || 'none').join('; ')} (not notes of 1, 4, and 6 lines whole, and a note of 7 lines, one with a formula on lines 5 and 6, and one of fewer than 7 lines with a tall display cut)`);
    }
    for (const [i, n] of notes.entries()) {
      const name = `note ${i + 1} (${n.text}), of ${n.lines.length} lines`;
      const long = Math.round(n.whole / n.pitch) >= phoneShown + phoneHidden;
      if (long !== n.clipped) {
        problems.push(`${name}, ${(n.whole / n.pitch).toFixed(1)} pitches tall: ${n.clipped ? 'cut' : 'whole'}`);
        continue;
      }
      if (!n.clipped) continue;
      const shown = n.lines.filter(l => l.bottom <= n.end + 0.5).length, through = n.lines.filter(l => l.top < n.end - 0.5 && l.bottom > n.end + 0.5).length;
      // (a plain note's lines are a pitch apart, so five fit. The next
      // line may be the last words of the last line shown, which the room
      // for the ellipsis moves to a line of their own above a display.)
      const plain = !n.formula || n.formula === '5,6';
      const moved = n.formula.split(',').map(Number).includes(shown + 2);
      if (!shown || through || (!moved && n.lines[shown].bottom <= n.pad + (phoneShown + 0.5) * n.pitch) || (plain && shown !== phoneShown)) {
        problems.push(`${name}: ${shown} lines shown, ${through} cut through, and the next ending ${((n.lines[shown].bottom - n.pad) / n.pitch).toFixed(1)} pitches below its padding`);
      }
      if (n.edge !== 'none') problems.push(`${name}: an edge below, ${n.edge}`);
      const after = shown && n.ellipsisLeft - n.lines[shown - 1].right;
      if (!(n.ellipsis === '"\u2026"' && Math.abs(after - 0.2 * n.size) <= 0.5)) {
        problems.push(`${name}: its ellipsis ${n.ellipsis}, ${after.toFixed(1)}px after its last line shown${n.formula ? `, with a formula on lines ${n.formula}` : ''}, not 0.2em`);
      }
      const { gaps } = await bar(i), h = gaps.length;
      const runs = gaps.slice(h - 26).filter((gap, y, all) => gap && !all[y - 1]).length;
      if (gaps.slice(2, h - 28).some(Boolean) || runs < 7) problems.push(`${name}: its side bar ${runs < 7 ? `ends in ${runs} gaps, not six dots` : 'broken above its last 26px'}`);
    }
    const i = notes.findIndex(n => n.clipped && n.lines.length > phoneShown + phoneHidden);
    if (i < 0) return [...problems, `no cut note of more than ${phoneShown + phoneHidden} lines`];
    const name = `note ${i + 1}`, state = `(${phoneNotes})[${i}]`;
    // (a point in the note's text, pointed at)
    const middle = `(note => {
      note.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = note.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    })(document.querySelectorAll('.tex8web-sidenote')[${i}])`;
    await page.mouse('moved', ...await page.evaluate(middle), { button: 'none', buttons: 0 });
    const colors = await page.evaluate(`(() => {
      const color = name => {
        const probe = document.createElement('span');
        probe.style.color = 'var(' + name + ')';
        document.body.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      };
      const note = document.querySelectorAll('.tex8web-sidenote')[${i}];
      const s = getComputedStyle(note);
      return { text: color('--tex8web-text'), hover: color('--tex8web-hover'), tint: s.backgroundColor,
        ellipsis: getComputedStyle(note.querySelector(':scope > p'), '::after').color, shadow: s.boxShadow,
        radii: [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius].map(parseFloat) };
    })()`);
    // (the tint padded above and at the end, away from the side bar)
    const pads = shadows(colors.shadow);
    if (!(pads.length && pads.every(([x, y, blur = 0]) => x >= 0 && y <= 0 && !blur) && pads.some(([x]) => x > 0) && pads.some(([, y]) => y < 0)
        && colors.radii[1] > 0 && [0, 2, 3].every(k => !colors.radii[k]))) {
      problems.push(`${name} pointed at: its shadow ${colors.shadow} and corners ${colors.radii.join(', ')}px, not padded above and at the end with its top end corner round`);
    }
    const pointed = await bar(i), text = rgba(colors.text).slice(0, 3);
    if (!(colors.tint === colors.hover && colors.ellipsis === colors.text && Math.hypot(...pointed.color.map((v, k) => v - text[k])) < 8)) {
      problems.push(`${name} pointed at: tinted ${colors.tint}, its ellipsis in ${colors.ellipsis}, its side bar rgb(${pointed.color.join(', ')}), not ${colors.text}`);
    }
    await page.mouse('moved', 0, 0, { button: 'none', buttons: 0 });
    // (taps a double tap's time apart)
    const tap = async at => {
      await page.tap(...at);
      await new Promise(done => setTimeout(done, 600));
    };
    await tap(await page.evaluate(middle));
    if (!await until(() => page.evaluate(state), open)) problems.push(`${name} tapped: not whole`);
    await tap(await page.evaluate(middle));
    if (!await until(() => page.evaluate(state), n => n.clipped)) problems.push(`${name} tapped twice: not cut again`);
    const [mark, hash] = await page.evaluate(`(() => {
      const note = document.querySelectorAll('.tex8web-sidenote')[${i}];
      const mark = [...document.querySelectorAll('a[href^="#"]:not(aside a)')].find(a => document.getElementById(decodeURIComponent(a.hash.slice(1)))?.closest('aside') === note);
      mark.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = mark.getBoundingClientRect();
      return [[r.left + r.width / 2, r.top + r.height / 2], mark.hash];
    })()`);
    await tap(mark);
    await tap(mark);
    if (!await until(() => Promise.all([page.evaluate(state), page.evaluate('location.hash')]), ([n, h]) => open(n) && h === hash)) {
      problems.push(`${name}'s mark tapped twice: the note not opened, or the link not followed`);
    }
    await page.evaluate(`document.querySelectorAll('.tex8web-sidenote')[${i}].querySelector('.tex8web-note-toggle').click()`);
    if (!await until(() => page.evaluate(state), n => n.clipped)) problems.push(`${name} closed by its button: not cut again`);
    // (the button, focused, and the note, from the window's top left)
    const focused = `(note => [note.querySelector('.tex8web-note-toggle'), note].map(el => (r => [r.left, r.top, r.right, r.bottom])(el.getBoundingClientRect())))(document.querySelectorAll('.tex8web-sidenote')[${i}])`;
    await page.evaluate(`document.querySelectorAll('.tex8web-sidenote')[${i}].querySelector('.tex8web-note-toggle').focus()`);
    await page.press('Enter', 13, 0, '\r');
    if (!await until(() => page.evaluate(state), open)) problems.push(`${name} focused, then Enter: not whole`);
    const [button, box] = await page.evaluate(focused);
    if (!(button[0] >= box[0] && button[1] >= box[1] && button[2] <= box[2] && button[3] <= box[3])) {
      problems.push(`${name} opened with Enter: its button at ${button.map(v => v.toFixed(0)).join(', ')}, outside the note at ${box.map(v => v.toFixed(0)).join(', ')}`);
    }
    await page.press(' ', 32);
    if (!await until(() => page.evaluate(state), n => n.clipped)) problems.push(`${name} open, then Space: not cut again`);
    await tap(await page.evaluate(middle));
    if (!await until(() => page.evaluate(state), open)) problems.push(`${name} tapped once more: not whole`);
    // (the top of the element after the note, and a point in the note's
    // text near its bottom, with its top 100px above the window)
    const low = `(note => {
      const r = note.getBoundingClientRect();
      scrollBy({ top: r.top + 100, behavior: 'instant' });
      const after = note.nextElementSibling.getBoundingClientRect().top;
      return [after, [r.left + r.width / 2, r.height - 130]];
    })(document.querySelectorAll('.tex8web-sidenote')[${i}])`;
    const [after, point] = await page.evaluate(low);
    await tap(point);
    const [moved, shut] = await page.evaluate(`(note => [note.nextElementSibling.getBoundingClientRect().top, note.classList.contains('tex8web-clipped')])(document.querySelectorAll('.tex8web-sidenote')[${i}])`);
    if (!shut || Math.abs(moved - after) > 1) {
      problems.push(`${name} opened, scrolled above the window, and tapped low: ${shut ? '' : 'not cut again, and '}the text after it moved from ${after.toFixed(0)} to ${moved.toFixed(0)}px`);
    }
    // (the notes of under six pitches measured while placed again)
    await page.evaluate(`(() => {
      window.__measured = new Set();
      const rects = Range.prototype.getClientRects;
      Range.prototype.getClientRects = function () {
        const note = this.startContainer.parentElement?.closest('.tex8web-sidenote');
        if (note) __measured.add(note);
        return rects.call(this);
      };
      window.__restore = () => { Range.prototype.getClientRects = rects; };
    })()`);
    await page.resize(400, 844);
    await new Promise(done => setTimeout(done, 300));
    const short = notes.flatMap((n, j) => n.whole < 6 * n.pitch ? [j] : []);
    const measured = await page.evaluate(`(() => {
      __restore();
      const notes = [...document.querySelectorAll('.tex8web-sidenote')];
      return ${JSON.stringify(short)}.filter(j => __measured.has(notes[j]));
    })()`);
    if (!short.length) problems.push('no note under six line pitches tall');
    if (measured.length) problems.push(`at 400px: notes ${measured.map(j => j + 1).join(', ')}, under six line pitches tall, measured`);
    await page.resize(1400, 900);
    if (!await until(() => read(page), now => layout(now) === layout(wide))) problems.push('at 1400px after 390px: the notes not as on a page opened at 1400px');
    await page.resize(390, 844);
    if (!await until(() => read(page), now => layout(now) === layout(notes))) problems.push('at 390px after 1400px: the notes not as before');
    await page.media('print');
    const printed = await read(page);
    for (const [j, n] of printed.entries()) {
      if (!(n.cap === null && n.height >= n.whole - 2 && !n.image)) problems.push(`printed: note ${j + 1} (${n.text}) cut to ${n.height.toFixed(1)}px`);
    }
    await page.media('');
  });
  return problems;
}

// A link to a heading tints the heading, also a run-in one, which tex4ht
// writes as a span in the paragraph (\paragraph and \subparagraph).
async function tinting(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, {}, async page => {
    const [count, runin, untinted] = await page.evaluate(`(async () => {
      const untinted = [];
      let count = 0, runin = 0;
      for (const a of document.querySelectorAll('#tex8web-toc .tableofcontents a')) {
        const el = document.getElementById(decodeURIComponent(a.hash.slice(1)));
        location.hash = a.hash;
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        count++;
        if (el.matches('span')) runin++;
        if (getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)') untinted.push(a.textContent.trim());
      }
      return [count, runin, untinted];
    })()`);
    if (!runin) return [`no run-in heading among ${count} headings`];
    return untinted.map(title => `${title}: a link followed to the heading, the heading not tinted`);
  });
}

// A link to an equation tints the equation, as a link to a heading tints
// the heading, whether tex4ht's anchor is right before it, first among the
// anchors of an alignment's lines, or, for a gather, last in the paragraph
// before. No other equation is tinted, and a link to another anchor, for
// example an \index's (dx...) before an equation, tints nothing.
async function targeting(chrome, file, doc) {
  const displays = `document.querySelectorAll('.mathjax-env, .mathjax-block')`;
  const tinted = `[...${displays}].map(el => getComputedStyle(el.querySelector('mjx-container')).backgroundColor !== 'rgba(0, 0, 0, 0)')`;
  // (for each display, the anchors with only space and comments between them
  // and the display, or else those ending the paragraph before it; and all
  // other anchors)
  const anchors = `(() => {
    const skip = n => n && (n.nodeType === 8 || (n.nodeType === 3 && !n.textContent.trim()));
    const before = n => { n = n.previousSibling; while (skip(n)) n = n.previousSibling; return n; };
    const last = el => { let n = el.lastChild; while (skip(n)) n = n.previousSibling; return n; };
    const run = n => {
      const ids = [];
      for (; n?.nodeType === 1 && n.matches('a[id]:empty'); n = before(n)) if (!n.matches('[id^="dx"]')) ids.unshift(n.id);
      return [ids, n];
    };
    const belong = [...${displays}].map(display => {
      const [ids, stop] = run(before(display));
      return ids.length || !stop?.matches?.('p') ? ids : run(last(stop))[0];
    });
    const others = [...document.querySelectorAll('main a[id]:empty')].map(a => a.id).filter(id => !belong.flat().includes(id));
    return { belong, others };
  })()`;
  return chrome.withPage(pathToFileURL(file).href, {}, async page => {
    const { belong, others } = await page.evaluate(anchors);
    if (!belong.some(ids => ids.length)) return ['no equation with an anchor'];
    // (the index's anchors right before the equation, and after some text before it)
    if (doc.name === 'test-index' && !(belong[0].length === 1 && others.filter(id => id.startsWith('dx')).length > 5)) {
      return [`test-index: the equation's anchors ${belong[0]}, and the others ${others.length}`];
    }
    if (doc.name === 'test-generic' && !belong.some(ids => ids.length > 1)) return ['no alignment with an anchor on each of two lines'];
    const problems = [];
    const show = async (id, only) => {
      await page.evaluate(`location.hash = '#${id}'`);
      const now = await page.evaluate(tinted);
      if (now.some((on, i) => on !== (i === only))) problems.push(`#${id}: tinted ${now.map(on => +on).join('')}, not ${only === undefined ? 'none' : `only the display ${only}`}`);
    };
    for (const [i, ids] of belong.entries()) for (const id of ids) await show(id, i);
    for (const id of others) await show(id);
    return problems;
  });
}

// The viewer from the keyboard: a picture takes the focus, Enter or Space
// opens the viewer with the focus inside it, and Escape closes it and gives
// the focus back to the picture. The popover gives the focus back too, so
// this check cannot tell the page's focus() from the popover's. Space, which
// pages down, does not open the viewer again after the picture was clicked,
// and Shift-Enter does not open it.
async function keying(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, {}, async page => {
    const problems = [];
    const state = () => page.evaluate(`(() => {
      const cover = document.querySelector('.tex8web-viewer');
      return { open: cover.matches(':popover-open'), inside: cover.contains(document.activeElement) };
    })()`);
    if (!await page.evaluate(zoomableAt)) return ['no picture that opens the viewer'];
    const focus = () => page.evaluate(`(() => {
      const img = document.querySelector('.tex8web-zoomable');
      img.focus();
      return document.activeElement === img;
    })()`);
    for (const [name, key, code] of [['Enter', 'Enter', 13], ['Space', ' ', 32]]) {
      if (!await focus()) return [...problems, 'a picture that opens the viewer takes no focus'];
      await page.press(key, code);
      const open = await until(state, s => s.open);
      if (!open) return [...problems, `${name} on a picture: no viewer`];
      if (!open.inside) problems.push(`${name} on a picture: the focus not in the viewer`);
      await page.press('Escape', 27);
      const back = await until(() => page.evaluate(`!document.querySelector('.tex8web-viewer').matches(':popover-open')
        && document.activeElement === document.querySelector('.tex8web-zoomable')`));
      if (!back) problems.push(`Escape after ${name}: the focus not back on the picture`);
    }
    // (opened by a click, then closed by a click beside the picture, with the
    // focus back on the picture)
    const [x, y] = await page.evaluate(zoomableAt);
    for (const type of ['pressed', 'released']) await page.mouse(type, x, y);
    if (!await until(state, s => s.open)) return [...problems, 'a picture clicked: no viewer'];
    for (const type of ['pressed', 'released']) await page.mouse(type, 2, 2);
    if (!await until(state, s => !s.open)) return [...problems, 'a click beside the picture: the viewer still open'];
    await page.press(' ', 32);
    await page.frame();
    if ((await state()).open) problems.push('Space after a click on the picture opened the viewer again');
    await focus();
    await page.press('Enter', 13, 8);
    await page.frame();
    if ((await state()).open) problems.push('Shift-Enter on a picture opened the viewer');
    await page.press('Enter', 13);
    if (!await until(state, s => s.open)) problems.push('Enter on a picture after a click: no viewer');
    return problems;
  });
}

// The search on test-search-lazy.tex typeset by MathJax in the browser
// (built with TEX8WEB_NO_PRERENDER), where ui/lazy typesets a formula only
// once it is in view: formula queries typeset nothing, and find the
// formulas below the first screen, the theorem by the math in its head,
// and the numbered equation; and a second load, scrolled through before
// the same queries, finds the same rows, with a formula in a label shown
// typeset there and as its line before. The check makes its build, as no
// other check uses it.
async function searchLazy(chrome, [doc]) {
  const dir = testDir(doc, 'pagesearchlazy');
  const { code } = await build(doc, join(dir, 'html'), join(dir, 'aux'), { TEX8WEB_NO_PRERENDER: '1' });
  if (code !== 0) return ['build failed'];
  const url = pathToFileURL(join(dir, 'html', 'index.html')).href;
  const queries = ['\\sigma^2', '\\mathbf{Y}', '\\frac{1}{n}', 'sigma', 'theta', '(1)', 'bound', '\\|x\\|', 'y'];
  const lazy = `[...document.querySelectorAll('mjx-container > mjx-lazy')].filter(el => !el.closest('#tex8web-search')).length`;
  // each query's rows, as their words, and their links
  const search = page => page.evaluate(`(() => {
    const input = document.querySelector('.tex8web-search-field');
    return ${JSON.stringify(queries)}.map(query => {
      input.value = query;
      input.dispatchEvent(new Event('input'));
      return [...document.querySelectorAll('.tex8web-search-results [role="option"]')]
        .map(li => \`\${li.textContent.replace(/\\s+/g, ' ').trim()} \${li.querySelector('a').hash}\`);
    });
  })()`);
  const loaded = page => until(() => page.evaluate(`!!window.MathJax?.startup?.promise`), Boolean, 30000);
  const problems = [];
  const first = await chrome.withPage(url, { width: 1400, height: 900 }, async page => {
    if (!await loaded(page)) return null;
    await page.evaluate('MathJax.startup.promise.then(() => MathJax.startup.document.lazyPromise)');
    const before = await page.evaluate(lazy);
    if (!before) problems.push('no formula left untypeset below the first screen');
    await page.press('/', 191);
    const rows = await search(page);
    const after = await page.evaluate(lazy);
    if (after !== before) problems.push(`the queries typeset ${before - after} formulas`);
    // (a followed match in a formula not yet typeset keeps its mark once
    // the formula is typeset in its place, as it comes into view)
    await page.evaluate(`(() => {
      const input = document.querySelector('.tex8web-search-field');
      input.value = ${JSON.stringify('\\mathbf{Y}')};
      input.dispatchEvent(new Event('input'));
      document.querySelector('.tex8web-search-results [role="option"] a').click();
    })()`);
    const marked = await until(() => page.evaluate(`(() => {
      const range = [...CSS.highlights.get('tex8web-found') ?? []][0];
      const node = range && range.endOffset === range.startOffset + 1 && range.startContainer.childNodes[range.startOffset];
      return node?.localName === 'mjx-container' && !node.querySelector('mjx-lazy');
    })()`), Boolean, 5000);
    if (!marked) problems.push('a followed match in a formula not yet typeset: no mark around it once typeset');
    return rows;
  });
  if (!first) return ["MathJax didn't load in 30s (offline?)"];
  const [sigma, bold, fraction, word, theta, number, bound, norm, letter] = first;
  // (a display's row shows its row alone, without the space after its \\)
  const crossed = first.flat().filter(row => /4pt|; /.test(row));
  if (crossed.length) problems.push(`rows with another row of their display, or its \\'s space: ${crossed.join(' | ')}`);
  if (!letter.some(row => row.includes('xy'))) problems.push(`"y" did not find the y of xy: ${letter.join(' | ')}`);
  if (sigma.length !== 2) problems.push(`"\\sigma^2" found ${sigma.length} rows, not the alignment's and the text's: ${sigma.join(' | ')}`);
  if (bold.length !== 1 || fraction.length < 1) problems.push(`"\\mathbf{Y}" found ${bold.length} rows, and "\\frac{1}{n}" ${fraction.length}`);
  if (word.length !== sigma.length || !theta.length) problems.push(`"sigma" found ${word.length} rows, and "theta" ${theta.length}`);
  if (!number.some(row => /^Equation \(1\)/.test(row))) problems.push(`"(1)" did not find the equation: ${number.join(' | ')}`);
  if (!/^Bound on .* Theorem 2\.1 #/.test(bound[0]) || !norm.some(row => /^Bound on .* Theorem 2\.1 #/.test(row))) {
    problems.push(`"bound" found ${bound[0]} first, and "\\|x\\|" ${norm.join(' | ')}: not Theorem 2.1`);
  }
  const second = await chrome.withPage(url, { width: 1400, height: 900 }, async page => {
    if (!await loaded(page)) return null;
    await page.evaluate(`MathJax.startup.promise.then(() => MathJax.startup.document.lazyTypesetAll?.())
      .then(() => MathJax.startup.document.lazyPromise)`);
    if (await page.evaluate(lazy)) problems.push('formulas left untypeset after the scroll through');
    await page.press('/', 191);
    return search(page);
  });
  // (a label's typeset formula reads as its line before)
  const same = rows => rows.map(row => row.replace('∥𝑥∥', '‖x‖')).join(' | ');
  queries.forEach((query, i) => {
    if (second && same(second[i]) !== same(first[i])) {
      problems.push(`"${query}" after the scroll through: ${second[i].join(' | ')}, not ${first[i].join(' | ')}`);
    }
  });
  return problems;
}

// The page typeset by MathJax in the browser (built with
// TEX8WEB_NO_PRERENDER) after the page script has run, as on a slow
// network: the bar's copy of a heading with math is typeset while the table
// of contents is closed, and a display that scrolls fades at its edge. The
// check loads MathJax once the page script has run, and makes its build, as
// no other check uses that build.
async function lazily(chrome, [doc]) {
  const dir = testDir(doc, 'pagelazy');
  const out = join(dir, 'html');
  const { code } = await build(doc, out, join(dir, 'aux'), { TEX8WEB_NO_PRERENDER: '1' });
  if (code !== 0) return ['build failed'];
  const file = join(out, 'index.html'), late = file.replace(/\.html$/, '.late.html');
  const html = readFileSync(file, 'utf8');
  const loader = html.match(/<script [^>]*id='MathJax-script'[^>]*><\/script>/)?.[0];
  if (!loader) return ['no script for MathJax to leave out'];
  writeFileSync(late, html.replace(loader, ''));
  try {
    return await chrome.withPage(pathToFileURL(late).href, { width: 390, height: 844 }, async page => {
      const problems = [];
      await page.evaluate(`(() => {
        const script = document.createElement('script');
        script.src = ${JSON.stringify(loader.match(/src='([^']+)'/)[1])};
        script.async = true;
        document.head.append(script);
      })()`);
      const typeset = await until(() => page.evaluate(`!!window.MathJax?.startup?.promise`), Boolean, 30000);
      if (!typeset) return ["MathJax didn't load in 30s (offline?)"];
      // (ui/lazy leaves the math in the closed table of contents as a
      // placeholder, mjx-lazy, which the bar copies)
      await page.evaluate(`MathJax.startup.promise.then(() => {
        const heading = document.querySelector('.subsectionHead');
        scrollTo(0, scrollY + heading.getBoundingClientRect().top - (innerHeight / 4 - 10));
      })`);
      const barMath = await until(() => page.evaluate(`(() => {
        const where = document.querySelector('.tex8web-where');
        return !where.hidden && !!where.querySelector('mjx-container mjx-math')
          && !document.getElementById('tex8web-toc').matches(':popover-open');
      })()`), Boolean, 5000);
      if (!barMath) problems.push("the bar's copy of a heading with math: not typeset before the contents open");
      await page.evaluate(`MathJax.startup.promise.then(() => MathJax.startup.document.lazyTypesetAll?.())
        .then(() => MathJax.startup.document.lazyPromise)`);
      const wide = `[...document.querySelectorAll('mjx-container[display]')]
        .filter(d => d.scrollWidth > d.clientWidth && getComputedStyle(d).overflowX !== 'visible')`;
      const scrolls = await page.evaluate(`${wide}.length`);
      if (!scrolls) return [...problems, 'no display that scrolls on a phone, for its fade'];
      const marked = await until(() => page.evaluate(`${wide}.every(d => d.classList.contains('tex8web-scrolls'))`));
      if (!marked) problems.push('a display typeset in the browser that scrolls: no fade at its edge');
      return problems;
    });
  } finally {
    rmSync(late);
  }
}

// The table of contents of a page whose first headings are subsections,
// before its first section, in a window too short for all entries: at
// the top, where no entry is marked, those subsections and the first
// section are shown, later only the subsections of the section being
// read, and the first ones again once the page is back at its top
async function opening(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1600, height: 200 }, async page => {
    const shown = () => page.evaluate(`[...document.querySelectorAll('#tex8web-toc .tableofcontents > span')]
      .filter(entry => entry.checkVisibility()).map(entry => entry.textContent.replace(/\\s+/g, ' ').trim()).join('|')`);
    const problems = [];
    const leads = await shown();
    if (!/First.*lead.*Second lead.*Third lead.*First section$/.test(leads)) problems.push(`contents at the top show "${leads}"`);
    const marked = await page.evaluate(`document.querySelector('#tex8web-toc [aria-current]')?.hash`);
    if (marked) problems.push(`at the top, ${marked} marked`);
    await page.evaluate(`scrollTo(0, scrollY + document.getElementById([...document.querySelectorAll(
      '#tex8web-toc .tableofcontents a')].at(-1).hash.slice(1)).getBoundingClientRect().top)`);
    const last = await until(shown, s => !s.includes('lead'));
    if (!last || !/First section\|.*Under the first$/.test(last)) problems.push(`contents at the last subsection show "${last ?? await shown()}"`);
    await page.evaluate('scrollTo(0, 0)');
    const again = await until(shown, s => s === leads);
    if (!again) problems.push(`contents back at the top show "${await shown()}"`);
    const back = await page.evaluate(`document.querySelector('#tex8web-toc [aria-current]')?.hash`);
    if (back) problems.push(`back at the top, ${back} marked`);
    return problems;
  });
}

// The table of contents follows the section being read: scrolled to its
// top, the column on a wide screen and the open drawer on a narrow one
// scroll to the entry of the last heading the page reaches. With the drawer
// closed, from the page's load and as the page scrolls past each heading,
// the entry is marked, but no entry of the drawer is measured, as the
// measurement would lay out the whole page. Opened by the contents button,
// the drawer is drawn from its first frame with the marked entry in it,
// clear of its fades. A section the reader opens there stays open as the drawer
// closes and opens again, and the drawer is not scrolled as it closes.
// The column hidden with the contents button is not measured either, and
// is scrolled to the marked entry when it is shown, as when the window
// widens with the drawer closed.
async function following(chrome, file) {
  const problems = [];
  const links = `[...document.querySelectorAll('#tex8web-toc .tableofcontents a')]`;
  // entry i's hash, with its heading scrolled to the top, or null if the
  // page ends first
  const to = i => `(() => {
    const a = ${links}[${i}], heading = document.getElementById(decodeURIComponent(a.hash.slice(1)));
    scrollTo(0, scrollY + heading.getBoundingClientRect().top);
    return Math.abs(heading.getBoundingClientRect().top) < 1 ? a.hash : null;
  })()`;
  const marked = (page, hash) => until(() => page.evaluate(`document.querySelector('#tex8web-toc [aria-current]')?.hash`), h => h === hash);
  // (within a pixel: Chrome on Linux rounds the box's scroll extent to a
  // whole pixel, which can leave a fraction of the last entry below it)
  const seen = i => `(() => {
    const box = document.getElementById('tex8web-toc').getBoundingClientRect(), a = ${links}[${i}].getBoundingClientRect();
    return a.height > 0 && a.top > box.top - 1 && a.bottom < box.bottom + 1;
  })()`;
  // the last entry whose heading can be scrolled to the top
  const reachable = async page => {
    let last = await page.evaluate(`${links}.length`) - 1;
    while (last > 0 && !await page.evaluate(to(last))) last--;
    return last;
  };
  const follows = async page => {
    const last = await reachable(page);
    if (!await marked(page, await page.evaluate(to(0)))) return 'the first entry not marked';
    await page.evaluate(`document.getElementById('tex8web-toc').scrollTop = 0`);
    if (await page.evaluate(seen(last))) return 'the last entry reached shown at the top';
    if (!await marked(page, await page.evaluate(to(last)))) return 'the last entry reached not marked';
    if (!await until(() => page.evaluate(seen(last)))) return 'the last entry reached not scrolled into view';
  };
  const before = `window.tex8webReads = 0;
    for (const name of ['getBoundingClientRect', 'getClientRects']) {
      const method = Element.prototype[name];
      Element.prototype[name] = function () {
        if (this.closest('#tex8web-toc')) tex8webReads++;
        return method.call(this);
      };
    }`;
  await chrome.withPage(pathToFileURL(file).href, { width: 1600, height: 150, before }, async page => {
    const problem = await follows(page);
    if (problem) problems.push(`the column: ${problem}`);
    // hidden with the contents button at the first entry, not measured as
    // the page scrolls, and scrolled to the last entry reached when shown
    const button = `document.querySelector('.tex8web-contents').click()`;
    const last = await reachable(page);
    if (!await marked(page, await page.evaluate(to(0)))) problems.push('the hidden column: the first entry not marked');
    await page.evaluate(button);
    await finished(page);
    await page.evaluate('tex8webReads = 0');
    if (!await marked(page, await page.evaluate(to(last)))) problems.push('the hidden column: the last entry reached not marked');
    const reads = await page.evaluate('tex8webReads');
    if (reads) problems.push(`the hidden column: entries measured ${reads} times`);
    await page.evaluate(button);
    if (!await until(() => page.evaluate(seen(last)))) problems.push('the column shown again: the last entry reached not scrolled into view');
  });
  await chrome.withPage(pathToFileURL(file).href, { width: 400, height: 150, before }, async page => {
    const count = await page.evaluate(`${links}.length`);
    let reached = 0;
    for (let i = 0; i < count; i++) {
      const hash = await page.evaluate(to(i));
      if (!hash) continue;
      reached++;
      if (!await marked(page, hash)) problems.push(`the closed drawer: entry ${i + 1} not marked`);
    }
    if (reached < 2) problems.push(`the closed drawer: ${reached} headings reached`);
    const reads = await page.evaluate('tex8webReads');
    if (reads) problems.push(`the closed drawer: entries measured ${reads} times`);
    // a heading halfway, whose entry is neither in the closed drawer's first
    // screen nor in its last. Scrolling up to it shows the bar, which is
    // hidden as the page scrolls down.
    const middle = await page.evaluate(to(Math.floor(count / 2)));
    if (!middle || !await marked(page, middle)) problems.push('the closed drawer: the middle entry not marked');
    if (!await until(() => page.evaluate(`!document.querySelector('.tex8web-controls.tex8web-away')`))) {
      return [...problems, 'the bar not shown after a scroll up'];
    }
    await finished(page);
    // the drawer opened by a click on the contents button, and in each frame
    // from its opening the drawer's scroll and the marked entry's top and
    // bottom in it. The frames are recorded after the page script's frame
    // callback, whose beforetoggle listener comes first.
    const opened = async () => {
      await page.evaluate(`(() => {
        const toc = document.getElementById('tex8web-toc');
        window.tex8webFrames = [];
        const frame = () => {
          const a = toc.querySelector('[aria-current]');
          const shown = a.getClientRects().length ? a : toc.querySelector('.tex8web-reading a');
          const box = toc.getBoundingClientRect(), at = shown.getBoundingClientRect();
          tex8webFrames.push({ scroll: toc.scrollTop, top: at.top - box.top, bottom: at.bottom - box.top,
            height: box.height, end: toc.scrollHeight - toc.clientHeight, edge: parseFloat(getComputedStyle(toc).scrollPaddingTop) });
          if (tex8webFrames.length < 10) requestAnimationFrame(frame);
        };
        toc.addEventListener('beforetoggle', event => {
          if (event.newState === 'open') requestAnimationFrame(frame);
        }, { once: true });
      })()`);
      const [x, y] = await page.evaluate(`(() => {
        const box = document.querySelector('.tex8web-contents').getBoundingClientRect();
        return [box.left + box.width / 2, box.top + box.height / 2];
      })()`);
      await page.mouse('pressed', x, y);
      await page.mouse('released', x, y);
      const frames = await until(() => page.evaluate('tex8webFrames'), f => f.length >= 10);
      if (!frames) return [['not opened by the contents button']];
      const last = frames.at(-1), wrong = [];
      const moved = frames.find(f => f.scroll !== last.scroll || Math.abs(f.top - last.top) > 0.5);
      if (moved) wrong.push(`drawn scrolled to ${moved.scroll}px, the marked entry ${moved.top}px down, then to ${last.scroll}px and ${last.top}px`);
      const top = last.scroll > 0 ? last.edge : 0, bottom = last.height - (last.scroll < last.end ? last.edge : 0);
      if (!(last.top > top - 1 && last.bottom < bottom + 1)) wrong.push(`the marked entry from ${last.top}px to ${last.bottom}px in a box ${last.height}px tall`);
      await finished(page);
      return [wrong, last.scroll];
    };
    let [wrong, scroll] = await opened();
    problems.push(...wrong.map(p => `the drawer opened: ${p}`));
    if (scroll === 0) problems.push('the drawer opened: not scrolled to the marked entry');
    const chevrons = `[...document.querySelectorAll('#tex8web-toc .tex8web-toc-more')].map(b => b.getAttribute('aria-expanded')).join()`;
    const states = await page.evaluate(`(() => {
      const toc = document.getElementById('tex8web-toc');
      toc.querySelector('.tableofcontents > span:not(.tex8web-reading) > .tex8web-toc-more[aria-expanded="false"]').click();
      toc.scrollTop = 0;
      return ${chevrons};
    })()`);
    await finished(page);
    // (scrolled to 0 above, so that a scroll on closing, which a
    // beforetoggle listener that ignores newState would make, shows)
    const closing = await page.evaluate(`new Promise(done => {
      const toc = document.getElementById('tex8web-toc');
      toc.hidePopover();
      requestAnimationFrame(() => requestAnimationFrame(() => done(toc.scrollTop)));
    })`);
    if (closing) problems.push(`the drawer closing: scrolled to ${closing}px`);
    await finished(page);
    [wrong] = await opened();
    problems.push(...wrong.map(p => `the drawer opened again: ${p}`));
    const now = await page.evaluate(chevrons);
    if (now !== states) problems.push(`the drawer opened again: sections open ${now}, not ${states}`);
    const problem = await follows(page);
    if (problem) problems.push(`the open drawer: ${problem}`);
    // closed at the first entry, then the page scrolled to the last entry
    // reached, and the window widened: the column is scrolled to it
    const last = await reachable(page);
    await page.evaluate(`document.getElementById('tex8web-toc').scrollTop = 0`);
    if (!await marked(page, await page.evaluate(to(0)))) problems.push('the drawer closed: the first entry not marked');
    await page.evaluate(`document.getElementById('tex8web-toc').hidePopover()`);
    await finished(page);
    if (!await marked(page, await page.evaluate(to(last)))) problems.push('the drawer closed: the last entry reached not marked');
    await page.resize(1600, 150);
    if (!await until(() => page.evaluate(seen(last)))) problems.push('the window widened: the last entry reached not scrolled into view');
  });
  return problems;
}

// The entry marked at the page's top follows its headings when they move
// with no scroll, as a late font moves them: a block put before the marked
// heading pushes it below the reading line, a quarter down the window at
// the page's top, and the entry before it is marked.
async function settling(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 390, height: 844 }, async page => {
    const reached = `[...document.querySelectorAll('#tex8web-toc .tableofcontents a[href^="#"]')]
      .filter(a => document.getElementById(decodeURIComponent(a.hash.slice(1))).getBoundingClientRect().top <= innerHeight / 4)
      .map(a => a.hash)`;
    const marked = want => until(() => page.evaluate(`document.querySelector('#tex8web-toc [aria-current]')?.hash`), h => h === want);
    const before = await page.evaluate(reached);
    if (before.length < 2) return [`${before.length} headings above the reading line at the top, not two or more`];
    if (!await marked(before.at(-1))) return [`at the top, ${before.at(-1)} not marked`];
    const pushed = await page.evaluate(`(() => {
      const heading = document.getElementById(decodeURIComponent(${JSON.stringify(before.at(-1))}.slice(1)));
      const block = document.createElement('div');
      block.style.height = \`\${innerHeight / 4 - heading.getBoundingClientRect().top + 4}px\`;
      heading.before(block);
      return scrollY;
    })()`);
    const after = await page.evaluate(reached);
    if (pushed !== 0) return [`the block scrolled the page to ${pushed}px`];
    if (after.at(-1) !== before.at(-2)) return [`the block left ${after.at(-1)} the last heading above the line, not ${before.at(-2)}`];
    return await marked(after.at(-1)) ? [] : [`the headings moved with no scroll: ${after.at(-1)} not marked`];
  });
}

// The column follows the reading and the links followed: the marked
// entry, its section's entry, and the section's last subsection shown end
// in the column, clear of its fades. A link far down the page opens only
// its target's section, not each section the page scrolls past. Then the
// page is read up into the previous section's last subsection, and down
// into the next section. The title's link leaves no entry marked, the
// column at its top, and every section closed. The links change
// the address and add no entry to the history. The table of contents
// moves only after the reader's first input, which a pointerdown stands
// for, and its motion throws no error.
async function placing(chrome, file) {
  const before = `window.tex8webErrors = [];
    addEventListener('error', event => tex8webErrors.push(event.message));`;
  return chrome.withPage(pathToFileURL(file).href, { width: 1600, height: 400, before }, async page => {
    const problems = [];
    const sections = `[...document.querySelectorAll('#tex8web-toc .tex8web-toc-more')].map(b => b.parentElement)`;
    // the rows of section i: its entry and its subsections'
    const rows = i => `(() => {
      const section = ${sections}[${i}], rows = [section];
      for (let el = section.nextElementSibling; el && !el.matches('.sectionToc, .likesectionToc'); el = el.nextElementSibling) {
        if (el.matches('span')) rows.push(el);
      }
      return rows;
    })()`;
    // once the page and the column stop moving
    const still = `(async () => {
      const toc = document.getElementById('tex8web-toc');
      for (let y = -1, s = -1, same = 0; same < 10; same = scrollY === y && toc.scrollTop === s ? same + 1 : 0) {
        [y, s] = [scrollY, toc.scrollTop];
        await new Promise(requestAnimationFrame);
      }
      await new Promise(done => setTimeout(done, 300));
    })()`;
    // what of the marked entry's section is outside the column or under a
    // fade, once still
    const placed = async i => {
      await finished(page);
      await page.evaluate(still);
      return page.evaluate(`(() => {
        const toc = document.getElementById('tex8web-toc'), rows = ${rows(i)};
        const a = toc.querySelector('[aria-current]'), edge = parseFloat(getComputedStyle(toc).scrollPaddingTop);
        if (!rows.includes(a.parentElement)) return 'the entry marked: ' + a.textContent.trim();
        const box = toc.getBoundingClientRect();
        const top = toc.scrollTop > 0 ? box.top + edge : box.top;
        const bottom = toc.scrollTop < toc.scrollHeight - toc.clientHeight - 1 ? box.bottom - edge : box.bottom;
        const shown = rows.filter(row => row.checkVisibility()), [s, l] = [shown[0], shown.at(-1)].map(row => row.getBoundingClientRect());
        if (l.bottom - s.top > box.height - 2 * edge) return 'the section taller than the column';
        return [['its section\\'s entry', s.top < top - 1], ['the marked entry', !a.checkVisibility()],
          ['the last subsection shown', l.bottom > bottom + 1]].filter(([, out]) => out).map(([what]) => what).join(', ');
      })()`);
    };
    const count = await page.evaluate(`${sections}.length`);
    if (count < 3) return [`${count} sections with subsections (3 at least wanted)`];
    // the last section's last subsection, from the top
    const last = count - 1;
    const entries = await page.evaluate('history.length');
    const link = await page.evaluate(`(() => {
      const toc = document.getElementById('tex8web-toc');
      window.tex8webOpened = new Set();
      new MutationObserver(changes => changes.forEach(change => {
        if (change.target.getAttribute('aria-expanded') === 'true') tex8webOpened.add(change.target.parentElement.textContent.trim());
      })).observe(toc, { attributes: true, attributeFilter: ['aria-expanded'], subtree: true });
      const a = ${rows(last)}.at(-1).querySelector('a');
      dispatchEvent(new PointerEvent('pointerdown'));
      a.click();
      return a.hash;
    })()`);
    let out = await placed(last);
    if (out) problems.push(`the link to the last subsection followed: outside the column, ${out}`);
    const opened = await page.evaluate('tex8webOpened.size');
    if (opened !== 1) problems.push(`the link to the last subsection followed: ${opened} sections opened`);
    const address = await page.evaluate('location.hash');
    if (address !== link) problems.push(`the link to the last subsection followed: the address's hash ${address}, not ${link}`);
    // read up and down, a heading 1px above the page script's line, a
    // quarter down the window: at the window's top, the next heading
    // crosses the line too when the subsection is no taller than the line
    const read = (i, row) => page.evaluate(`(() => {
      const a = ${rows(i)}.at(${row}).querySelector('a');
      dispatchEvent(new WheelEvent('wheel'));
      const top = document.getElementById(decodeURIComponent(a.hash.slice(1))).getBoundingClientRect().top;
      scrollTo({ top: scrollY + top - (innerHeight / 4 - 1), behavior: 'instant' });
    })()`);
    await read(last - 1, -1);
    out = await placed(last - 1);
    if (out) problems.push(`read up into a section's last subsection: outside the column, ${out}`);
    await read(last, 0);
    out = await placed(last);
    if (out) problems.push(`read down into a section: outside the column, ${out}`);
    await page.evaluate(`tex8webOpened.clear(); document.querySelector('.tex8web-toc-doctitle').click()`);
    await finished(page);
    await page.evaluate(still);
    const [marked, scroll, slid, open] = await page.evaluate(`(() => {
      const toc = document.getElementById('tex8web-toc');
      return [toc.querySelector('[aria-current]')?.textContent.trim(), toc.scrollTop, [...tex8webOpened].join(),
        toc.querySelectorAll('[aria-expanded="true"], .tex8web-reading').length];
    })()`);
    if (marked) problems.push(`the title's link followed: ${marked} marked`);
    if (scroll !== 0) problems.push(`the title's link followed: the column scrolled to ${scroll}px`);
    if (slid || open) problems.push(`the title's link followed: ${slid ? `opened ${slid}` : `${open} sections open or read`}`);
    const added = await page.evaluate('history.length') - entries;
    if (added) problems.push(`the links followed: ${added} entries added to the history`);
    problems.push(...(await page.evaluate('tex8webErrors')).map(error => `an error: ${error}`));
    return problems;
  });
}

// A link followed from the end of the page up to a spot above the first
// heading, an equation in the opening text: once the page and the column
// stop moving, no entry is marked, no section is open or read, and the
// column, scrolled down before, is at its top.
async function rising(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1600, height: 400 }, async page => {
    const frames = 'for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);';
    const link = await page.evaluate(`(async () => {
      const toc = document.getElementById('tex8web-toc'), target = a => document.getElementById(decodeURIComponent(a.hash.slice(1)));
      const first = target(toc.querySelector('.tableofcontents a'));
      const a = [...document.querySelectorAll('main a[href^="#"]')]
        .find(a => target(a)?.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (!a) return null;
      scrollTo({ top: scrollY + a.getBoundingClientRect().top - innerHeight / 2, behavior: 'instant' });
      ${frames}
      const box = a.getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2, toc.scrollTop];
    })()`);
    if (!link) return ['no link to a spot above the first heading'];
    if (!(link[2] > 0)) return [`at the link, the column at ${link[2]}px, not scrolled down`];
    await page.mouse('pressed', link[0], link[1]);
    await page.mouse('released', link[0], link[1]);
    await finished(page);
    const [marked, scroll, open] = await page.evaluate(`(async () => {
      const toc = document.getElementById('tex8web-toc');
      for (let y = -1, s = -1, same = 0; same < 20; same = scrollY === y && toc.scrollTop === s ? same + 1 : 0) {
        [y, s] = [scrollY, toc.scrollTop];
        await new Promise(requestAnimationFrame);
      }
      await new Promise(done => setTimeout(done, 300));
      return [toc.querySelector('[aria-current]')?.hash, toc.scrollTop,
        toc.querySelectorAll('[aria-expanded="true"], .tex8web-reading').length];
    })()`);
    return [[`${marked} marked`, marked], [`the column at ${scroll}px`, scroll !== 0],
      [`${open} sections open or read`, open]]
      .filter(([, out]) => out).map(([what]) => `the link followed up: ${what}`);
  });
}

// The column of a long table of contents follows the marked entry in a
// band, between a fifth and three fifths of its height, at 1400 by 900:
// - read down the page in steps of 300px with the wheel over the text,
//   the entry is in the band at each stop, or the column is at its top
//   with the entry above the band, or at its end with the entry below it.
//   In a section taller than the column, the column does not move at two
//   stops in a row. Read back up, the column is at its top once the
//   first entry is marked, and at the page's top, also after the wheel
//   over the column scrolled it. Above the first heading, no entry is
//   marked;
// - the same after a click on the third entry from the top;
// - a click on an entry of the section being read, below the band, leaves
//   the column unmoved while the page scrolls and after;
// - after the wheel over the column leaves the entry at three quarters of
//   its height, the column holds through the section's subsections, and
//   the next section's entry is brought to a third;
// - while a cross-reference in the text scrolls the page, the marked entry
//   stays in the column, and once the page lands it is in the band;
// - the wheel over the column at its end leaves the page unmoved, and over
//   a column whose entries fit, at the page's top, scrolls the page;
// - the drawer, at 400 by 800, opens with the entry in the band;
// - with reduced motion, nothing in the column animates, and the column
//   ends where it does with motion.
// Nothing throws an error.
async function banding(chrome, file) {
  const problems = [];
  const before = `window.tex8webErrors = [];
    addEventListener('error', event => tex8webErrors.push(event.message));`;
  // state(): the marked entry's row, or its section's while closed, from
  // the column's top, in px, or 0 with no entry marked, and the column's
  // place. still(): the state once the page and the column have not moved
  // for 20 frames, which is longer than the page script's wait for a
  // link's scroll to end
  const setup = `const toc = document.getElementById('tex8web-toc');
    const named = a => a.textContent.replace(/\\s+/g, ' ').trim();
    const frame = () => new Promise(requestAnimationFrame);
    const state = () => {
      const a = toc.querySelector('[aria-current]'), reading = toc.querySelector('.tex8web-reading > a');
      const row = a && (a.checkVisibility() ? a : reading).closest('.tableofcontents > span').getBoundingClientRect();
      const top = toc.getBoundingClientRect().top + toc.clientTop;
      return { y: scrollY, max: document.documentElement.scrollHeight - innerHeight, entry: a ? named(a) : 'no entry', hash: a?.hash,
        section: reading && named(reading), first: a === toc.querySelector('.tableofcontents a'), none: !a && !reading,
        scroll: toc.scrollTop, end: toc.scrollHeight - toc.clientHeight, high: toc.clientHeight,
        top: row ? row.top - top : 0, bottom: row ? row.bottom - top : 0 };
    };
    const still = async () => {
      for (let y = -1, s = -1, same = 0; same < 20; same = scrollY === y && toc.scrollTop === s ? same + 1 : 0) {
        [y, s] = [scrollY, toc.scrollTop];
        await frame();
      }
      return state();
    };
    const heading = a => document.getElementById(decodeURIComponent(a.hash.slice(1)));
    // a heading 1px above the page script's line, a quarter down the window
    const reach = a => scrollTo({ top: scrollY + heading(a).getBoundingClientRect().top - innerHeight / 4 + 1, behavior: 'instant' });
    const entry = text => [...toc.querySelectorAll('.tableofcontents a')].find(a => named(a) === text);
    const centre = el => {
      const box = el.getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2];
    };`;
  const run = (page, body) => page.evaluate(`(async () => { ${setup} ${body} })()`);
  const banded = s => s.top >= s.high / 5 - 1 && s.top <= 3 * s.high / 5 + 1;
  const clamped = s => (s.scroll <= 0 && s.top < s.high / 5) || (s.scroll >= s.end - 1 && s.top > 3 * s.high / 5);
  const say = s => `${s.entry} at ${Math.round(s.top)}px of ${s.high}px, the column at ${Math.round(s.scroll)}px of ${s.end}px`;
  const tall = 'A section with many subsections';
  // the page read down to its end with the wheel over the text, and the
  // state at each stop; null last if the wheel did not scroll the page
  const readDown = async page => {
    const stops = [];
    for (let s = await run(page, 'return still();'); ; ) {
      stops.push(s);
      if (s.y >= s.max - 1) return stops;
      await page.mouse('wheel', 1000, 450, { deltaY: 300 });
      s = await run(page, 'return still();');
      if (s.y <= stops.at(-1).y) return [...stops, null];
    }
  };
  const checkStops = (stops, how) => {
    if (stops.at(-1) === null) return problems.push(`${how}: the wheel over the text did not scroll the page`);
    const out = stops.filter(s => !banded(s) && !clamped(s));
    if (out.length) problems.push(`${how}: ${out.length} of ${stops.length} stops outside the band, first ${say(out[0])}`);
    const twice = stops.findIndex((s, i) => i > 1 && s.section === tall && stops[i - 1].section === tall
      && Math.abs(s.scroll - stops[i - 1].scroll) >= 1 && Math.abs(stops[i - 1].scroll - stops[i - 2].scroll) >= 1);
    if (twice > 0) problems.push(`${how}: in the tall section, the column moved at two stops in a row, to ${say(stops[twice])}`);
    if (stops.filter(s => s.section === tall).length < 10) problems.push(`${how}: fewer than 10 stops in the tall section`);
  };
  const url = pathToFileURL(file).href;
  // the end state at each heading of a tour, reached at once
  const tour = ['Section 2', 'Section 3', tall, 'Part 20 of the long section', 'Section 9', 'Section 25', 'Section 6'];
  const touring = page => run(page, `const states = [];
    for (const text of ${JSON.stringify(tour)}) {
      reach(entry(text));
      await frame();
      await frame();
      const now = { scroll: toc.scrollTop, moving: toc.getAnimations({ subtree: true }).length };
      states.push({ ...await still(), now });
    }
    return states;`);
  let toured;
  await chrome.withPage(url, { width: 1400, height: 900, before }, async page => {
    // the wheel over the column at the top, whose entries fit in a window
    // 1400px tall
    await page.resize(1400, 1400);
    const top = await run(page, 'return still();');
    if (top.end > 0) problems.push(`at the top, 1400px tall, the column scrolls ${top.end}px, its entries do not fit`);
    if (await page.evaluate(`document.getElementById('tex8web-toc').matches('.tex8web-toc-all')`)) problems.push('every entry fits 1400px tall');
    let [x, y] = await run(page, 'return centre(toc);');
    await page.mouse('wheel', x, y, { deltaY: 200 });
    if (!((await run(page, 'return still();')).y > 0)) problems.push('the wheel over a column whose entries fit: the page not scrolled');
    await page.resize(1400, 900);
    await run(page, `scrollTo({ top: 0, behavior: 'instant' }); await still();`);
    [x, y] = await run(page, 'return centre(toc);');
    const stops = await readDown(page);
    if (!stops[0].none) problems.push(`at the top, ${stops[0].entry} marked or ${stops[0].section} read`);
    if (!stops.slice(1).some(s => s.first)) problems.push('read down, the first entry never marked');
    checkStops(stops, 'read down');
    // back up from the third section
    await run(page, `reach(entry('Section 3')); await still();`);
    let s, first;
    for (let i = 0; i < 100; i++) {
      await page.mouse('wheel', 1000, 450, { deltaY: -300 });
      s = await run(page, 'return still();');
      if (s.first && s.scroll > 0) first ??= s;
      if (s.y <= 0) break;
    }
    if (first) problems.push(`read up to ${first.y}px, the first entry marked, the column at ${first.scroll}px`);
    if (s.y > 0 || s.scroll !== 0 || !s.none) problems.push(`read up to ${s.y}px, ${s.entry} marked, the column at ${s.scroll}px`);
    // the column scrolled by the wheel with the first entry marked, then
    // the page scrolled to its top
    await run(page, `reach(entry('Preface')); await still();`);
    await page.mouse('wheel', x, y, { deltaY: 100 });
    s = await run(page, 'return still();');
    if (!(s.scroll > 0) || !s.first) problems.push(`the first entry marked, the wheel over the column: ${say(s)}`);
    s = await run(page, `scrollTo({ top: 0, behavior: 'instant' }); return still();`);
    if (s.scroll !== 0 || !s.none) problems.push(`the column scrolled, then the page to its top: ${s.entry} marked, the column at ${s.scroll}px`);
    // the wheel over the column scrolled to its end, in the tall section
    await run(page, `reach(entry('Part 10 of the long section')); await still(); toc.scrollTop = toc.scrollHeight; await still();`);
    const end = await run(page, 'return state();');
    if (end.end <= 0) problems.push('in the tall section, the column does not scroll');
    await page.mouse('wheel', x, y, { deltaY: 200 });
    const after = await run(page, 'return still();');
    if (after.y !== end.y) problems.push(`the wheel over the column at its end: the page scrolled from ${end.y}px to ${after.y}px`);
    // a click on an entry of the section read, below the band
    await run(page, `reach(entry('Section 17')); await still();`);
    const click = await run(page, `const a = [...toc.querySelectorAll('.tex8web-reading ~ span a')].filter(a => a.checkVisibility())[3];
      toc.scrollTop -= 0.7 * toc.clientHeight - (a.getBoundingClientRect().top - toc.getBoundingClientRect().top);
      await still();
      window.tex8webScrolls = [];
      const record = () => {
        tex8webScrolls.push(toc.scrollTop);
        if (tex8webScrolls.length < 120) requestAnimationFrame(record);
      };
      requestAnimationFrame(record);
      return [...centre(a), a.hash, state()];`);
    await page.mouse('pressed', click[0], click[1]);
    await page.mouse('released', click[0], click[1]);
    const scrolls = await until(() => page.evaluate('tex8webScrolls'), list => list.length >= 120);
    s = await run(page, 'return still();');
    if (s.hash !== click[2]) problems.push(`a click on ${click[2]}: ${s.hash} marked`);
    if (!scrolls) problems.push(`a click on ${click[2]}: the column's frames not recorded`);
    else if ([...scrolls, s.scroll].some(n => Math.abs(n - click[3].scroll) >= 1)) {
      problems.push(`a click on ${click[2]} ${Math.round(click[3].top)}px down: the column moved from ${click[3].scroll}px through ${[...new Set(scrolls)].join(', ')}px to ${s.scroll}px`);
    }
    // the wheel over the column leaves the entry at three quarters, in a
    // window short enough that the column can be scrolled so far and later
    // brought back to a third
    await page.resize(1400, 600);
    await run(page, `reach(entry('Section 16')); await still();`);
    const wheel = await run(page, 'const s = state(); return s.top - 3 * s.high / 4;');
    await page.mouse('wheel', x, 300, { deltaY: wheel });
    const held = await run(page, 'return still();');
    if (Math.abs(held.top - 3 * held.high / 4) > 40) problems.push(`the wheel over the column: the entry at ${held.top}px, not near three quarters`);
    const pause = await run(page, `const states = [];
      for (const a of [...toc.querySelectorAll('.tex8web-reading ~ span')].filter(row => row.checkVisibility()).map(row => row.querySelector('a'))) {
        if (a.closest('.tableofcontents > span').matches('.sectionToc')) break;
        reach(a);
        states.push(await still());
      }
      reach(toc.querySelector('.tex8web-reading ~ .sectionToc a'));
      return [states, await still()];`);
    if (pause[0].length < 2) problems.push(`the pause: ${pause[0].length} subsections`);
    const moved = pause[0].find(p => Math.abs(p.scroll - held.scroll) >= 1);
    if (moved) problems.push(`the pause: the column moved at ${say(moved)}`);
    if (Math.abs(pause[1].top - pause[1].high / 3) > 2) problems.push(`after the pause, the next section: ${say(pause[1])}`);
    await page.resize(1400, 900);
    // the cross-references, from the middle of the window: the row of the
    // target's entry, or of the entry before the target, is followed
    const links = await run(page, `return [...document.querySelectorAll('main a[href^="#"]')].filter(a => /^(Ahead|Nearby|Both ways|Back):/.test(a.parentElement.textContent.trim()) && !toc.contains(a)).length;`);
    if (links < 12) problems.push(`${links} cross-references`);
    for (let i = 0; i < links; i++) {
      const [lx, ly, text] = await run(page, `const a = [...document.querySelectorAll('main a[href^="#"]')].filter(a => /^(Ahead|Nearby|Both ways|Back):/.test(a.parentElement.textContent.trim()) && !toc.contains(a))[${i}];
        scrollTo({ top: scrollY + a.getBoundingClientRect().top - innerHeight / 2, behavior: 'instant' });
        await still();
        const target = heading(a), aimed = [...toc.querySelectorAll('.tableofcontents a')]
          .findLast(entry => heading(entry) === target || heading(entry).compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING);
        const section = aimed.closest('.tableofcontents > span');
        window.tex8webRows = [];
        const record = () => {
          const row = (aimed.checkVisibility() ? aimed : section).getBoundingClientRect(), top = toc.getBoundingClientRect().top + toc.clientTop;
          tex8webRows.push([row.top - top, row.bottom - top, toc.clientHeight, named(aimed)]);
          if (tex8webRows.length < 120) requestAnimationFrame(record);
        };
        requestAnimationFrame(record);
        return [...centre(a), a.textContent.trim()];`);
      await page.mouse('pressed', lx, ly);
      await page.mouse('released', lx, ly);
      const rows = await until(() => page.evaluate('tex8webRows'), list => list.length >= 120);
      const landed = await run(page, 'return still();');
      const inside = ([t, b, h]) => t > -1 && b < h + 1, shown = rows?.findIndex(inside);
      const off = rows?.slice(shown).find(row => !inside(row));
      if (!rows || shown < 0) problems.push(`cross-reference ${i + 1} (${text}): its entry never in the column`);
      else if (off) problems.push(`cross-reference ${i + 1} (${text}): during the scroll, ${off[3]} shown, then at ${off[0]}px to ${off[1]}px of ${off[2]}px`);
      if (!banded(landed) && !clamped(landed)) problems.push(`cross-reference ${i + 1} (${text}): landed, ${say(landed)}`);
    }
    problems.push(...(await page.evaluate('tex8webErrors')).map(error => `an error: ${error}`));
  });
  await chrome.withPage(url, { width: 1400, height: 900, before }, async page => {
    await page.mouse('pressed', 1000, 450);
    await page.mouse('released', 1000, 450);
    toured = await touring(page);
  });
  // after a click on the third entry from the top
  await chrome.withPage(url, { width: 1400, height: 900, before }, async page => {
    const [x, y] = await run(page, `await still();
      return centre([...toc.querySelectorAll('.tableofcontents a')].filter(a => a.checkVisibility())[2]);`);
    await page.mouse('pressed', x, y);
    await page.mouse('released', x, y);
    checkStops(await readDown(page), 'read down after a click in the column');
  });
  await chrome.withPage(url, { width: 1400, height: 900, reducedMotion: true, before }, async page => {
    await page.mouse('pressed', 1000, 450);
    await page.mouse('released', 1000, 450);
    const states = await touring(page);
    states.forEach((s, i) => {
      if (s.now.moving || Math.abs(s.now.scroll - s.scroll) >= 1) problems.push(`reduced motion, at ${tour[i]}: the column moving`);
      if (toured && Math.abs(s.scroll - toured[i].scroll) >= 1) problems.push(`reduced motion, at ${tour[i]}: the column at ${s.scroll}px, not ${toured[i].scroll}px`);
    });
  });
  await chrome.withPage(url, { width: 400, height: 800, before }, async page => {
    await run(page, `reach(entry('Section 9')); await still();`);
    await page.mouse('pressed', 200, 400);
    await page.mouse('released', 200, 400);
    await page.evaluate(`document.getElementById('tex8web-toc').showPopover()`);
    await finished(page);
    const s = await run(page, 'return still();');
    if (!(await page.evaluate(`document.getElementById('tex8web-toc').matches(':popover-open')`))) problems.push('the drawer not opened');
    else if (!banded(s) && !clamped(s)) problems.push(`the drawer opened: ${say(s)}`);
  });
  return problems;
}

// On a wide touch screen, with a closed section's chevron, whose tap area
// is larger than its line, last in a column that scrolls: the column
// scrolls no further than the entry and the space after it. On a narrow screen, the open drawer,
// which scrolls, reaches the window's bottom, and its last entry can be
// scrolled into view
async function reaching(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1600, height: 200, touch: true }, async page => {
    const [over, chevron] = await page.evaluate(`(() => {
      const toc = document.getElementById('tex8web-toc');
      const last = [...toc.querySelectorAll('.tableofcontents > span')].filter(entry => entry.checkVisibility()).at(-1);
      toc.scrollTop = toc.scrollHeight;
      return [toc.getBoundingClientRect().bottom - parseFloat(getComputedStyle(toc).paddingBottom) - last.getBoundingClientRect().bottom,
        last.querySelector('.tex8web-toc-more')?.getAttribute('aria-expanded')];
    })()`);
    if (chevron !== 'false') return ['the last entry shown not a closed section'];
    const problems = over > 1 ? [`scrolled to the end, ${over}px below the last entry`] : [];
    await page.resize(400, 150);
    await page.evaluate(`document.getElementById('tex8web-toc').showPopover()`);
    await finished(page);
    const drawer = await page.evaluate(`(() => {
      const toc = document.getElementById('tex8web-toc');
      const last = [...toc.querySelectorAll('.tableofcontents > span')].filter(entry => entry.checkVisibility()).at(-1);
      const scrolls = toc.scrollHeight > toc.clientHeight;
      toc.scrollTop = toc.scrollHeight;
      return { scrolls, window: innerHeight, bottom: toc.getBoundingClientRect().bottom, last: last.getBoundingClientRect().bottom };
    })()`);
    if (!drawer.scrolls) return [...problems, 'the narrow drawer does not scroll'];
    if (drawer.bottom < drawer.window - 0.5) problems.push(`the drawer's bottom at ${drawer.bottom}px, in a window ${drawer.window}px tall`);
    if (drawer.last > drawer.window) problems.push(`the drawer scrolled to its end, its last entry ${drawer.last - drawer.window}px below the window`);
    return problems;
  });
}

// The table of contents chevrons, by mouse. Each section with subsections
// has one, at the column's inner edge. At the page's top, every section is
// closed, and the first opens as it is read. A section the reader opens
// slides open, and stays open as the page scrolls to a third section. The
// third slides open, and the first, as the reader leaves it, slides closed.
// The section being read, once closed, stays closed while it is read, with
// its entry marked. The opened section stays open when a link in the table
// of contents leads back. The window is too short for all entries, which
// would otherwise all be shown.
async function browsing(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1600, height: 700 }, async page => {
    const problems = [];
    const state = `[...document.querySelectorAll('#tex8web-toc .tex8web-toc-more')].map(button => {
      let shown = 0;
      for (let el = button.parentElement.nextElementSibling; el && !el.querySelector('.tex8web-toc-more')
        && !el.matches('.sectionToc, .likesectionToc'); el = el.nextElementSibling) {
        if (el.checkVisibility()) shown++;
      }
      return button.getAttribute('aria-expanded') === 'true' ? shown : -shown;
    })`;
    const sections = await page.evaluate(`[...document.querySelectorAll('#tex8web-toc .tableofcontents > span')]
      .filter((el, i, all) => el.matches('.sectionToc') && all[i + 1]?.matches('.subsectionToc')).length`);
    let now = await page.evaluate(state);
    if (sections < 3 || now.length !== sections) return [`${now.length} chevrons for ${sections} sections with subsections (3 at least wanted)`];
    if (!now.every(n => n === 0)) problems.push(`at the top, the sections show ${now} subsections`);
    const off = await page.evaluate(`(() => {
      const toc = document.getElementById('tex8web-toc');
      const edge = toc.getBoundingClientRect().right - parseFloat(getComputedStyle(toc).paddingRight);
      return Math.max(...[...toc.querySelectorAll('.tex8web-toc-more')].map(b => Math.abs(b.getBoundingClientRect().right - edge)));
    })()`);
    if (off > 0.5) problems.push(`a chevron ${off}px off the edge of the contents' text`);
    await page.evaluate(`(() => {
      const a = document.querySelector('#tex8web-toc .tex8web-toc-more').parentElement.querySelector('a');
      scrollTo(0, scrollY + document.getElementById(decodeURIComponent(a.hash.slice(1))).getBoundingClientRect().top);
    })()`);
    if (!await until(() => page.evaluate(state), n => n[0] > 0)) problems.push('scrolled to the first section, its subsections not shown');
    await finished(page);
    const click = async i => {
      const [x, y] = await page.evaluate(`(() => {
        const box = document.querySelectorAll('#tex8web-toc .tex8web-toc-more')[${i}].getBoundingClientRect();
        return [box.left + box.width / 2, box.top + box.height / 2];
      })()`);
      await page.mouse('pressed', x, y);
      await page.mouse('released', x, y);
    };
    await click(1);
    if (!await page.evaluate("document.getElementById('tex8web-toc').getAnimations({ subtree: true }).length")) problems.push('a section opened without a slide');
    await finished(page);
    now = await page.evaluate(state);
    if (!(now[1] > 0)) problems.push(`the second section opened shows ${now[1]} subsections`);
    await page.evaluate(`(() => {
      const a = document.querySelectorAll('#tex8web-toc .tex8web-toc-more')[2].parentElement.querySelector('a');
      scrollTo(0, scrollY + document.getElementById(decodeURIComponent(a.hash.slice(1))).getBoundingClientRect().top);
    })()`);
    now = await until(() => page.evaluate(state), n => n[2] > 0);
    if (!now) problems.push('scrolled to the third section, its subsections not shown');
    if (!await page.evaluate("document.getElementById('tex8web-toc').getAnimations({ subtree: true }).length")) problems.push('the page scrolled, no slide in the contents');
    await finished(page);
    now = await page.evaluate(state);
    if (!(now[0] === 0 && now[1] > 0)) problems.push(`scrolled to the third section, the first two show ${now.slice(0, 2)} subsections`);
    await click(2);
    await finished(page);
    const read = await page.evaluate(`(() => {
      let el = document.querySelectorAll('#tex8web-toc .tex8web-toc-more')[2].parentElement;
      while (!el.matches('span')) el = el.nextElementSibling;
      do el = el.nextElementSibling; while (!el.matches('span'));
      const a = el.querySelector('a');
      scrollTo(0, scrollY + document.getElementById(decodeURIComponent(a.hash.slice(1))).getBoundingClientRect().top);
      return a.hash;
    })()`);
    if (!await until(() => page.evaluate(`document.querySelector('#tex8web-toc [aria-current]')?.hash`), hash => hash === read)) {
      problems.push('scrolled to the third section\'s first subsection, its entry not marked');
    }
    now = await page.evaluate(state);
    if (now[2] !== 0) problems.push(`closed, the third section shows ${now[2]} subsections`);
    const [section, reading] = await page.evaluate(`[document.querySelectorAll('#tex8web-toc .tex8web-toc-more')[2]
      .parentElement.querySelector('a'), document.querySelector('#tex8web-toc [aria-current]')]
      .map(a => getComputedStyle(a.parentElement, '::after').backgroundColor)`);
    if (section !== reading) problems.push(`closed, the third section's entry in ${section}, not ${reading} as the one read`);
    const [x, y] = await page.evaluate(`(() => {
      const box = document.querySelector('#tex8web-toc .tex8web-toc-more').parentElement.querySelector('a').getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2];
    })()`);
    await page.mouse('pressed', x, y);
    await page.mouse('released', x, y);
    now = await until(() => page.evaluate(state), n => n[0] > 0);
    if (!now) problems.push('the first section\'s link followed, its subsections not shown');
    await finished(page);
    now = await page.evaluate(state);
    if (!(now[1] > 0 && now[2] === 0)) problems.push(`the first section's link followed, the next two show ${now.slice(1, 3)} subsections`);
    return problems;
  });
}

// The entry marked at the end of the page, wide and narrow, where headings
// stay below the window's top quarter, the line a heading crosses as it is
// reached. Scrolled to the end, the last entry is marked, and named in the
// bar on a narrow screen. Through the last screen, the marked entry moves
// forward only, to each entry in turn. Where two headings stay below the
// line, a link followed down to the second-to-last marks the entries in
// turn, never one past its entry, then its entry once the smooth scroll
// ends and after a tap, until the reader turns the mouse wheel. A page
// loaded with that hash marks its entry, but not when it is reloaded at
// the top, where no entry is marked. Fails unless a heading stays below
// the line on each page at one size, and two do on one page. A size where
// every heading reaches the line is skipped.
async function ending(chrome, docs) {
  const problems = [];
  const tested = new Set();
  const hashes = [];
  let followed = 0;
  // the load, and the frames page.js waits for after it
  const settled = `new Promise(done => {
    const go = () => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)));
    if (document.readyState === 'complete') go();
    else addEventListener('load', go);
  })`;
  const setup = `const entries = [...document.querySelectorAll('#tex8web-toc a[href^="#"]')]
      .filter(a => document.getElementById(decodeURIComponent(a.hash.slice(1))));
    const top = a => document.getElementById(decodeURIComponent(a.hash.slice(1))).getBoundingClientRect().top + scrollY;
    const marked = () => entries.findIndex(a => a.hasAttribute('aria-current'));
    const max = document.documentElement.scrollHeight - innerHeight;
    const frames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    // the bar's text and the marked entry's, as the bar shows it; none
    // while the bar is hidden, which keeps its text
    const bar = () => {
      const where = document.querySelector('.tex8web-where'), a = entries[marked()];
      const squeeze = s => s.replace(/\\s+/g, '').replace(/\\.$/, '');
      return where && !where.closest('.tex8web-away') && getComputedStyle(where).display !== 'none'
        && [squeeze(where.textContent), squeeze((a.parentElement.querySelector('.tocnumber')?.textContent ?? '') + a.textContent)];
    };`;
  for (const doc of docs) for (const [how, size] of [['wide', { width: 1600, height: 900 }], ['narrow', { width: 400, height: 800 }]]) {
    await chrome.withPage(pathToFileURL(pageFile(doc)).href, size, async page => {
      const say = problem => problems.push(`${doc.name}: ${how}: ${problem}`);
      const [count, late] = await page.evaluate(`(() => { ${setup}
        return [entries.length, entries.filter(a => top(a) > max + innerHeight / 4).length]; })()`);
      if (late < 1) return;
      tested.add(doc.name);
      const end = await page.evaluate(`(async () => { ${setup}
        scrollTo(0, max);
        await frames();
        const at = marked();
        // (the bar, hidden on the way down, shown by a scroll back up)
        scrollTo(0, max - 20);
        await frames();
        return [at, bar()]; })()`);
      if (end[0] !== count - 1) say(`scrolled to the end, entry ${end[0]} of ${count} marked, not the last`);
      if (how === 'narrow' && !end[1]) say('scrolled back from the end, no bar');
      if (end[1] && end[1][0] !== end[1][1]) say(`scrolled back from the end, the bar names ${end[1][0]}, not ${end[1][1]}`);
      const steps = await page.evaluate(`(async () => { ${setup}
        const steps = [];
        for (let y = Math.max(0, max - innerHeight); y <= max; y += innerHeight / 100) {
          scrollTo(0, y);
          await frames();
          steps.push(marked());
        }
        scrollTo(0, max);
        await frames();
        return [...steps, marked()]; })()`);
      if (steps.some((n, i) => n < steps[i - 1])) say(`through the last screen, the entries marked go back: ${steps.join()}`);
      const skipped = Array.from({ length: count - steps[0] }, (_, i) => steps[0] + i).filter(n => !steps.includes(n));
      if (skipped.length) say(`through the last screen, entries ${skipped} never marked`);
      if (late < 2) return;
      followed++;
      // followed from the top: by a click in the column, or by the address
      const entry = count - 2;
      const at = await page.evaluate(`(async () => { ${setup}
        scrollTo(0, 0);
        await frames();
        const a = entries[${entry}], toc = document.getElementById('tex8web-toc');
        if (${how === 'narrow'}) {
          location.hash = a.hash;
          return null;
        }
        toc.scrollTop += a.getBoundingClientRect().top - toc.getBoundingClientRect().top - toc.clientHeight / 2;
        const box = a.getBoundingClientRect();
        return a.checkVisibility() ? [box.left + box.width / 2, box.top + box.height / 2] : [];
      })()`);
      if (at?.length === 0) return say(`entry ${entry} not shown in the table of contents to click`);
      if (at) {
        await page.mouse('pressed', ...at);
        await page.mouse('released', ...at);
      }
      const moved = [];
      const done = await until(() => page.evaluate(`(async () => { ${setup}
        await frames();
        return [scrollY >= max - 1, marked(), bar()]; })()`), ([there, n, named]) => {
        moved.push(n);
        if (named && named[0] !== named[1]) moved.push(named.join(' for '));
        return there;
      });
      if (!done) return say('the followed link not scrolled to the end');
      if (moved.some((n, i) => typeof n !== 'number' || n > entry || n < moved[i - 1])) {
        say(`following entry ${entry}, entries ${[...new Set(moved)]} marked or named`);
      }
      // (the address alone scrolls without the smooth scroll)
      if (at && !moved.some(n => n < entry)) say(`following entry ${entry} by a click, no entry before it marked during the scroll`);
      await page.evaluate(`(async () => { ${setup} await frames(); })()`);
      if (await page.evaluate(`(() => { ${setup} return marked(); })()`) !== entry) say(`the scroll ended, entry ${entry} not marked`);
      if (how === 'narrow') {
        // on the heading's right, past its text
        await page.tap(...await page.evaluate(`(() => { ${setup}
          const box = document.getElementById(decodeURIComponent(entries[${entry}].hash.slice(1))).getBoundingClientRect();
          return [box.right - 2, box.top + box.height / 2]; })()`));
        await page.evaluate(`(async () => { ${setup} await frames(); })()`);
        if (await page.evaluate(`(() => { ${setup} return marked(); })()`) !== entry) say(`a tap on the page, entry ${entry} not marked`);
      }
      await page.mouse('wheel', size.width / 2, size.height / 2, { deltaY: 100 });
      if (!await until(() => page.evaluate(`(() => { ${setup} return marked(); })()`), n => n === count - 1)) {
        say('the wheel turned at the end, the last entry not marked');
      }
      // reloaded at the top, the hash still in the address
      await page.evaluate(`scrollTo({ top: 0, behavior: 'instant' }); window.tex8webOld = true; setTimeout(() => location.reload())`);
      if (!await until(() => page.evaluate(`!window.tex8webOld && document.readyState === 'complete'`).catch(() => false))) return say('not reloaded');
      const reloaded = await page.evaluate(`(async () => { ${setup} await ${settled};
        return [scrollY, document.querySelectorAll('#tex8web-toc [aria-current]').length]; })()`);
      if (reloaded[0] !== 0 || reloaded[1]) say(`reloaded at the top, at ${reloaded[0]}px with ${reloaded[1]} entries marked`);
      hashes.push([doc, how, size, entry, await page.evaluate(`location.hash`)]);
    });
  }
  // loaded with the hash, its entry marked
  for (const [doc, how, size, entry, hash] of hashes) {
    await chrome.withPage(pathToFileURL(pageFile(doc)).href + hash, size, async page => {
      const n = await page.evaluate(`(async () => { ${setup} await ${settled}; return marked(); })()`);
      if (n !== entry) problems.push(`${doc.name}: ${how}: loaded with entry ${entry}'s hash, entry ${n} marked`);
    });
  }
  // a hash that does not decode, as a reader may type
  await chrome.withPage(`${pathToFileURL(pageFile(docs[0])).href}#50%`, {}, async page => {
    const n = await page.evaluate(`(async () => { ${setup} await ${settled};
      return document.querySelectorAll('#tex8web-toc [aria-current]').length; })()`);
    if (n) problems.push(`${docs[0].name}: loaded with the hash #50%, ${n} entries marked`);
  });
  for (const doc of docs) if (!tested.has(doc.name)) problems.push(`${doc.name}: at no size a heading below the top quarter at the end`);
  if (!followed) problems.push('on no page two headings below the top quarter at the end, to follow a link to');
  return problems;
}

// The table of contents of a short page. Where all entries fit, in the
// column and in the open drawer on a narrow screen, every entry is shown,
// and no chevron. Where they do not, a section neither read nor opened shows
// no subsections, and its chevron opens it. That section stays open as the
// window grows to fit all entries and shrinks again.
async function fitting(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1600 }, async page => {
    const problems = [];
    const state = () => page.evaluate(`(() => {
      const entries = [...document.querySelectorAll('#tex8web-toc .tableofcontents > span')];
      const chevrons = [...document.querySelectorAll('#tex8web-toc .tex8web-toc-more')];
      return { sections: entries.filter(el => el.matches('.sectionToc, .likesectionToc')).length,
        entries: entries.length, shown: entries.filter(el => el.checkVisibility()).length,
        chevrons: chevrons.length, seen: chevrons.filter(el => el.checkVisibility()).length,
        open: chevrons.map(el => el.getAttribute('aria-expanded')).join() };
    })()`);
    const drawer = open => page.evaluate(`document.getElementById('tex8web-toc').${open ? 'show' : 'hide'}Popover()`);
    const all = s => s.shown === s.entries && s.seen === 0;
    const collapsed = s => s.shown === s.sections && s.seen === s.chevrons;
    const first = await state();
    if (!first.chevrons || first.entries === first.sections) return [`${first.chevrons} chevrons, ${first.entries - first.sections} subsections`];
    const at = async (what, wanted) => {
      if (!await until(state, wanted)) problems.push(`${what}: ${JSON.stringify(await state())}`);
    };
    await at('wide, room for all', all);
    await page.resize(400, 800);
    await drawer(true);
    await at('narrow, room for all', all);
    await drawer(false);
    await page.resize(400, 150);
    await drawer(true);
    await at('narrow, too short', collapsed);
    await drawer(false);
    await page.resize(1600, 150);
    await at('wide, too short', collapsed);
    await page.evaluate(`document.querySelector('#tex8web-toc .tex8web-toc-more').click()`);
    await finished(page);
    await at('too short, a section opened', s => s.shown === s.entries && s.seen === s.chevrons);
    await page.resize(1600, 900);
    await at('a section opened, room for all', all);
    await page.resize(1600, 150);
    await at('a section opened, too short again', s => s.shown === s.entries && s.seen === s.chevrons && s.open === 'true');
    return problems;
  });
}

// One feature of the page script failing (here the fade at an edge, whose
// ResizeObserver throws) leaves the others working: the table of contents
// shows the subsections being read, and / opens the search at its field.
// The ResizeObservers of the table of contents and the search throw too,
// but last, once the rest is set up.
async function isolating(chrome, file) {
  const before = `window.ResizeObserver = class { constructor() { throw new Error('a feature fails'); } }`;
  return chrome.withPage(pathToFileURL(file).href, { width: 1600, before }, async page => {
    const problems = [];
    const open = await page.evaluate(`document.querySelectorAll('.tex8web-open').length`);
    if (!open) problems.push('a feature failing: the contents show no subsection being read');
    await page.press('/', 191);
    const search = `document.getElementById('tex8web-search').matches(':popover-open') && document.activeElement === document.querySelector('.tex8web-search-field')`;
    if (!await until(() => page.evaluate(search))) problems.push('a feature failing: / did not open the search at its field');
    return problems;
  });
}

const served = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2' };
async function serve(site) {
  const server = createServer((request, response) => {
    const file = join(site, decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
      .replace(/\/$/, '/index.html'));
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': served[extname(file)] ?? 'application/octet-stream' })
      .end(readFileSync(file));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return server;
}

// The view transition's names of the controls, the bar, and the table of
// contents (css/tex8web.css), during a transition, in the wide and the
// narrow layout, without scripts, before tex8web-page.js runs, and
// after: every drawn control has a name, from the stylesheet, as the new
// page's first frame is captured before tex8web-page.js runs. A name on
// two drawn elements would cancel the transition. The names are read in
// a transition within the page, which sets the same state of the root.
const drawnNames = `new Promise(done => {
  const transition = document.startViewTransition(() => {
    const named = [...document.querySelectorAll('*')].filter(el => el.checkVisibility())
      .map(el => [el, getComputedStyle(el).viewTransitionName]).filter(([, name]) => name !== 'none');
    const unnamed = [...document.querySelectorAll('.tex8web-controls, .tex8web-control, #tex8web-toc')]
      .filter(el => el.checkVisibility() && getComputedStyle(el).viewTransitionName === 'none')
      .map(el => el.className || el.id);
    const counts = Object.groupBy(named, ([, name]) => name);
    done({ drawn: named.length, unnamed, twice: Object.keys(counts).filter(name => counts[name].length > 1) });
  });
  transition.ready.then(() => transition.skipTransition(), () => {});
})`;
const transitionNames = async (chrome, file) => {
  const problems = [];
  // (with JavaScript off, the update of a transition within the page is
  // not run, so the page is read without its scripts)
  const read = (when, scripts) => async url => {
    for (const [width, height] of [[1400, 900], [390, 844]]) {
      const { drawn, unnamed, twice } = await chrome.withPage(url, { width, height }, page => page.evaluate(drawnNames));
      const where = `at ${width}px ${when}`;
      // (the bar, the theme's switch or button, and the link to
      // tex8web's repository, at least)
      if (drawn < 3) problems.push(`${where}: ${drawn} named elements drawn`);
      if (unnamed.length) problems.push(`${where}: no view transition name on ${unnamed.join(', ')}`);
      if (twice.length) problems.push(`${where}: names on two drawn elements: ${twice.join(', ')}`);
    }
    return [];
  };
  problems.push(...await without(file, /<script\b[^>]*>[\s\S]*?<\/script>/g, read('without scripts')));
  problems.push(...await without(file, pageScript, read('before tex8web-page.js')));
  await read('after tex8web-page.js')(pathToFileURL(file).href);
  return problems;
};

// Moving between pages of a site, served over HTTP, as pages opened from
// files share no origin: from another page, as the site's index at /, to a
// page in a folder (which links up to ../index.html, the same page), then
// up again.
// The first move runs css/tex8web.css's view transition forward and the
// second back (tex8web-head.js), and the up link goes back in history
// instead of adding an entry (tex8web-page.js). Then by history: forward
// is forward, and back is back, whichever page it leads to.
// seenTypes records each page's transition types after a timeout, once
// tex8web-head.js, whose listener is added later, has set them, and the
// keyframes and durations of the transition's animations once they start:
// the transition lasts as long as the longest. The old page fades out to
// the left going forward and to the right going back, and the new page
// fades in from the other side. Each control and the bar have a group of
// their own, so that they stay still, also those on one page alone: the
// page below has a PDF link and an up link, and the page above neither.
const seenTypes = `addEventListener('pagereveal', event => setTimeout(() => {
  const types = event.viewTransition ? [...event.viewTransition.types].join() || 'untyped' : 'none';
  const seen = JSON.parse(sessionStorage.getItem('seen') ?? '[]');
  sessionStorage.setItem('seen', JSON.stringify([...seen, types]));
}));
addEventListener('pagereveal', event => event.viewTransition?.ready.then(() => {
  const durations = document.documentElement.getAnimations({ subtree: true })
    .filter(animation => animation.effect.pseudoElement?.startsWith('::view-transition'))
    .map(animation => [animation.effect.pseudoElement, animation.animationName, animation.effect.getComputedTiming().duration]);
  const all = JSON.parse(sessionStorage.getItem('durations') ?? '[]');
  sessionStorage.setItem('durations', JSON.stringify([...all, durations]));
}));`;
async function navigating(chrome, [below, index]) {
  const named = [];
  for (const doc of [below, index]) named.push(...(await transitionNames(chrome, pageFile(doc))).map(p => `${doc.name}: ${p}`));
  return [...named, ...await moving(chrome, [below, index])];
}
async function moving(chrome, [below, index]) {
  const site = join(testDir(below, 'page'), 'site'), address = `/below/${basename(pageFile(below))}`;
  rmSync(site, { recursive: true, force: true });
  cpSync(join(testDir(index, 'page'), 'html'), site, { recursive: true });
  cpSync(join(testDir(below, 'page'), 'html'), join(site, 'below'), { recursive: true });
  const server = await serve(site);
  try {
    return await chrome.withPage(`http://127.0.0.1:${server.address().port}/`, { before: seenTypes }, async page => {
      // at the page at path, with its transition (the nth) recorded and over;
      // evaluate fails while the next page loads, hence the catch
      const arrive = async (path, n) => {
        const there = await until(() => page.evaluate(`location.pathname === '${path}' && document.readyState === 'complete'
          && JSON.parse(sessionStorage.getItem('seen') ?? '[]').length === ${n}
          && !document.documentElement.matches(':active-view-transition')`).catch(() => false), Boolean, 10000);
        if (!there) throw new Error(`not at ${path} in 10s`);
      };
      await arrive('/', 1);
      await page.evaluate(`location.href = '${address.slice(1)}'`);
      await arrive(address, 2);
      await page.evaluate(`document.querySelector('.tex8web-up').click()`);
      await arrive('/', 3);
      const entry = await page.evaluate('navigation.currentEntry.index');
      // then forward to the page below by history; a new entry up to the
      // index, a back transition as it is the page above; and back to the
      // page below by history, a back transition although it is not the page
      // above
      await page.evaluate('history.forward()');
      await arrive(address, 4);
      await page.evaluate(`location.href = '/'`);
      await arrive('/', 5);
      await page.evaluate('history.back()');
      await arrive(address, 6);
      const seen = await page.evaluate(`JSON.parse(sessionStorage.getItem('seen'))`);
      const problems = [];
      if (seen.join(' ') !== 'none tex8web-forward tex8web-back tex8web-forward tex8web-back tex8web-back') {
        problems.push(`view transitions ${seen.join(', ')}`);
      }
      if (entry !== 0) problems.push(`the up link went to history's entry ${entry}, not back to 0`);
      // every group's animation as long as the fades, so the transition
      // ends with them
      const fade = 1500 * parseFloat(await page.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--tex8web-fade')`));
      const durations = await page.evaluate(`JSON.parse(sessionStorage.getItem('durations'))`);
      if (durations.length !== 5) problems.push(`${durations.length} view transitions timed, not 5`);
      const keyframes = { 'tex8web-forward': ['tex8web-out-left', 'tex8web-in-right'], 'tex8web-back': ['tex8web-out-right', 'tex8web-in-left'] };
      durations.forEach((animations, i) => {
        const type = seen[i + 1], [out, into] = keyframes[type] ?? [];
        const of = pseudo => animations.filter(([name]) => name === pseudo).map(([, keys]) => keys).join();
        if (of('::view-transition-old(root)') !== out || of('::view-transition-new(root)') !== into) {
          problems.push(`view transition ${i + 1} (${type}): the page out by ${of('::view-transition-old(root)')} and in by ${of('::view-transition-new(root)')}, not ${out} and ${into}`);
        }
        // (a control on one page alone has no group animation, only its
        // picture's fade)
        const groups = [...new Set(animations.map(([name]) => /^::view-transition-\w+\((.*)\)$/.exec(name)[1]))];
        for (const group of ['tex8web-controls', 'tex8web-theme', 'tex8web-repository', 'tex8web-pdf', 'tex8web-up']) {
          if (!groups.includes(group)) problems.push(`view transition ${i + 1} (${type}): no group ${group}, in ${groups.join(', ')}`);
        }
        for (const [name, , duration] of animations) {
          if (Math.abs(duration - fade) > 0.5) problems.push(`view transition ${i + 1} (${type}): ${name} ${duration} ms, not ${fade}`);
        }
      });
      return problems;
    });
  } finally {
    server.close();
  }
}

// The fonts the inline script lists are preloaded over HTTP, and not on a
// page opened from a file (CONTRIBUTING.md, "Preloaded fonts", says why).
// Chrome does not refuse preloads from a file, so this check tests the
// mechanism, not Safari.
const preloaded = `[...document.querySelectorAll('link[rel=preload]')]
  .map(link => [link.getAttribute('href'), link.as, link.type, link.crossOrigin].join(' '))`;
async function preloading(chrome, file) {
  const listed = readFileSync(file, 'utf8').match(/<script [^>]*data-fonts=["']([^"']*)["']/)?.[1].split(' ') ?? [];
  if (!listed.length) return ['no fonts listed on the inline script'];
  const problems = [];
  const opened = await chrome.withPage(pathToFileURL(file).href, {}, page => page.evaluate(preloaded));
  if (opened.length) problems.push(`opened from a file, ${opened.length} fonts preloaded`);
  const server = await serve(dirname(file));
  try {
    const over = await chrome.withPage(`http://127.0.0.1:${server.address().port}/${basename(file)}`, {},
      page => page.evaluate(preloaded));
    const wanted = listed.map(href => `${href} font font/woff2 anonymous`);
    if (over.join('\n') !== wanted.join('\n')) problems.push(`over HTTP, ${over.join(', ')} preloaded, not ${wanted.join(', ')}`);
  } finally {
    server.close();
  }
  return problems;
}

// What tex8web-page.js needs to lay out the page once, there before it
// runs. No stylesheet is linked after a script in the head, apart from
// the inline font script (prerender.mjs says why), and the empty deferred
// script comes right before tex8web-page.js (page.lua). The faces of thin
// spaces, in the page's <noscript> block (assets.lua), are loaded: with
// scripts on, no face of a stylesheet has a data: source, as such a face
// loads at the first glyph lookup and its arrival restyles the whole page,
// and each face of the block is added by tex8web-head.js and loaded at
// DOMContentLoaded. With scripts on and off, U+2009 is a sixth of each
// face's quad wide, measured at 400px: the quad of Latin Modern's 10pt TFM
// files, and an em in TeX Gyre and XCharter (fonts/make-thin-spaces.py).
// Over HTTP, as Chrome refuses a stylesheet's cssRules on a page opened
// from a file.
const thinFaces = `(() => {
  const block = document.getElementById('tex8web-thin-spaces').textContent;
  return [...block.matchAll(/font-family: "([^"]+)";([^{}]*?) unicode-range/g)].map(([, family, descriptors]) =>
    [family, /bold/.test(descriptors) ? 'bold' : 'normal', /italic/.test(descriptors) ? 'italic' : 'normal']);
})()`;
const thinWidths = `Promise.all((${thinFaces}).map(async ([family, weight, style]) => {
  const span = document.body.appendChild(document.createElement('span'));
  Object.assign(span.style, { fontFamily: '"' + family + '"', fontWeight: weight, fontStyle: style, fontSize: '400px' });
  span.textContent = '\\u2009';
  // (rejected when a face for all characters is missing, as the page's
  // fonts are cut down to the faces and characters its text uses)
  await document.fonts.load(getComputedStyle(span).font, '\\u2009').catch(() => {});
  const width = span.getBoundingClientRect().width / 400;
  span.remove();
  return [family, weight, style, width];
}))`;
const thinLoaded = `addEventListener('DOMContentLoaded', () => {
  window.thinLoaded = [...document.fonts].filter(face => /2009/i.test(face.unicodeRange) && face.status === 'loaded').length;
});`;
const quads = { 'Latin Modern Roman normal normal': 1, 'Latin Modern Roman bold normal': 1.15,
  'Latin Modern Roman normal italic': 1.022211, 'Latin Modern Roman bold italic': 1.1822,
  'Latin Modern Mono normal normal': 1.05, 'Latin Modern Sans normal normal': 1, 'Latin Modern Sans bold normal': 1.1,
  'Latin Modern Sans normal italic': 1, 'Latin Modern Sans bold italic': 1.1 };
async function fontsFirst(chrome, file) {
  const problems = [];
  const widths = (measured, when) => {
    for (const [family, weight, style, width] of measured) {
      const want = (quads[`${family} ${weight} ${style}`] ?? (family.startsWith('Latin Modern') ? NaN : 1)) / 6;
      if (!(Math.abs(width - want) <= 0.003)) problems.push(`${when}, U+2009 in ${family} ${weight} ${style}: ${width.toFixed(4)}em, not ${want.toFixed(4)}`);
    }
  };
  const off = await chrome.withPage(pathToFileURL(file).href, { javascript: false }, page => page.evaluate(thinWidths));
  // (Latin Modern's nine faces, and those of the document's other font)
  if (off.length <= 9) return [`${off.length} faces of thin spaces, not more than Latin Modern's nine`];
  widths(off, 'scripts off');
  const server = await serve(dirname(file));
  try {
    await chrome.withPage(`http://127.0.0.1:${server.address().port}/${basename(file)}`, { before: thinLoaded }, async page => {
      const [loaded, data, late, turn] = await page.evaluate(`[window.thinLoaded, [...document.styleSheets]
        .flatMap(sheet => [...sheet.cssRules]).filter(rule => /@font-face[^}]*url\\("?data:/.test(rule.cssText)).length,
        [...document.querySelectorAll('head script:not(#tex8web-fonts) ~ link[rel=stylesheet]')].map(link => link.getAttribute('href')),
        document.querySelector('script[src="tex8web-page.js"]').previousElementSibling?.matches('script[defer][src="data:text/javascript,"]')]`);
      if (late.length) problems.push(`linked after a script: ${late.join(', ')}`);
      if (!turn) problems.push('no empty deferred script right before tex8web-page.js');
      if (loaded !== off.length) problems.push(`${loaded} of ${off.length} faces of thin spaces loaded at DOMContentLoaded`);
      if (data) problems.push(`${data} faces with a data: source in the stylesheets`);
      widths(await page.evaluate(thinWidths), 'scripts on');
    });
  } finally {
    server.close();
  }
  return problems;
}

// Each face of thin spaces has the heights of the face it stands in for
// (fonts/make-thin-spaces.py), so that a line is as tall in either. While
// a face is loading, Chrome takes a loaded face of its family for a line's
// heights (font_fallback_list.cc), such as a face of thin spaces added by
// tex8web-head.js, and keeps it in a paragraph that draws no glyph of the
// face, such as one of math alone. Each face is loaded under a family of
// its own and measured in a line of its own. Faces of the stylesheet whose
// file the page leaves out, as it cuts its fonts down to the faces its
// text uses, are skipped. Over HTTP, for the stylesheet's cssRules.
const thinLines = `(async () => {
  const shape = (weight, style) => (/bold|700/.test(weight) ? 'bold' : 'normal') + ' ' + (/italic/.test(style) ? 'italic' : 'normal');
  const files = new Map([...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
    .filter(rule => rule instanceof CSSFontFaceRule && !rule.style.getPropertyValue('unicode-range'))
    .map(rule => [rule.style.getPropertyValue('font-family').replace(/"/g, '') + ' '
      + shape(rule.style.getPropertyValue('font-weight'), rule.style.getPropertyValue('font-style')),
      /url\\("?([^")]+)/.exec(rule.style.getPropertyValue('src'))[1]]));
  let probes = 0;
  const height = async source => {
    const family = 'tex8web-probe-' + probes++;
    const face = new FontFace(family, source);
    if (!await face.load().then(() => true, () => false)) return;
    document.fonts.add(face);
    const line = document.body.appendChild(document.createElement('div'));
    Object.assign(line.style, { font: '400px ' + family, lineHeight: 'normal' });
    line.appendChild(document.createElement('span')).style.display = 'inline-block';
    const result = line.getBoundingClientRect().height;
    line.remove();
    document.fonts.delete(face);
    return result;
  };
  const block = document.getElementById('tex8web-thin-spaces').textContent;
  const lines = [];
  for (const [, family, descriptors, data] of block.matchAll(/font-family: "([^"]+)";([^{}]*?) unicode-range: [^;]+; src: url\\("([^"]+)"\\)/g)) {
    const name = family + ' ' + shape(/font-weight: (\\w+)/.exec(descriptors)?.[1], /font-style: (\\w+)/.exec(descriptors)?.[1]);
    const file = files.get(name);
    const whole = file && await height('url(' + file + ')');
    if (whole !== undefined) lines.push([name, await height('url(' + data + ')'), whole]);
  }
  return lines;
})()`;
async function thinHeights(chrome, file) {
  const server = await serve(dirname(file));
  try {
    const lines = await chrome.withPage(`http://127.0.0.1:${server.address().port}/${basename(file)}`, {}, page => page.evaluate(thinLines));
    const problems = lines.filter(([, thin, whole]) => Math.abs(thin - whole) > 0.5)
      .map(([name, thin, whole]) => `a line in ${name} ${thin.toFixed(1)}px tall in its face of thin spaces, ${whole.toFixed(1)}px in its own face`);
    // (a face of Latin Modern and one of the document's other font, at least)
    if (!lines.some(([name]) => name.startsWith('Latin Modern')) || !lines.some(([name]) => !name.startsWith('Latin Modern'))) {
      problems.push(`faces measured: ${lines.map(([name]) => name).join(', ')}, not one of Latin Modern and one of another font`);
    }
    return problems;
  } finally {
    server.close();
  }
}

// The first wheel listener on the window, the document, its root, or the
// body is added in the head, before the page is styled (tex8web-head.js)
const wheelListeners = `{
  window.wheelListeners = [];
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, ...rest) {
    if (type === 'wheel' && [window, document, document.documentElement, document.body].includes(this)) {
      wheelListeners.push(document.body ? new Error().stack.split('\\n')[2]?.trim() : 'the head');
    }
    return add.call(this, type, ...rest);
  };
}`;
async function wheeling(chrome, file) {
  const problems = [];
  for (const width of [390, 1600]) {
    const [first] = await chrome.withPage(pathToFileURL(file).href, { width, before: wheelListeners },
      page => page.evaluate('wheelListeners'));
    if (first !== 'the head') problems.push(`${width}px: the first wheel listener ${first ? `added ${first}` : 'missing'}`);
  }
  return problems;
}

// For a reader whose default font size is 20px: the text at \WebLikePDF's
// size, 10.95pt over 12pt of that default, and the controls and the table
// of contents at the default. The wide layout starts where the text and,
// on each side, a column and its gaps from the text and the edge fit.
async function sizing(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { width: 1600, fontSize: 20 }, async page => {
    const problems = [];
    const sizes = await page.evaluate(`(() => {
      const size = selector => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize);
      const box = document.createElement('div');
      box.style.width = 'calc(var(--tex8web-textwidth) + 2 * (var(--tex8web-margin) + var(--tex8web-gap) + var(--tex8web-margin-edge)))';
      document.body.append(box);
      const wide = box.getBoundingClientRect().width;
      box.remove();
      return { text: size('body'), controls: size('.tex8web-controls'), toc: size('#tex8web-toc .tableofcontents'), wide,
        edge: getComputedStyle(document.documentElement).getPropertyValue('--tex8web-edge').trim() };
    })()`);
    // (the fades' width, which a property of the same name declared later
    // would replace)
    if (sizes.edge !== '2.5em') problems.push(`--tex8web-edge ${sizes.edge}, not 2.5em`);
    const wanted = { text: 0.9125 * 20, controls: 20, toc: 0.875 * 20 };
    for (const [what, px] of Object.entries(wanted)) {
      if (Math.abs(sizes[what] - px) > 0.01) problems.push(`${what} at ${sizes[what]}px, not ${px}px`);
    }
    for (const [width, layout] of [[Math.ceil(sizes.wide) + 1, 'wide'], [Math.floor(sizes.wide) - 1, 'narrow']]) {
      await page.resize(width, 900);
      await page.frame();
      const found = await page.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--tex8web-layout').trim()`);
      if (found !== layout) problems.push(`${width}px wide: the ${found} layout, not the ${layout} one (room from ${sizes.wide}px)`);
    }
    return problems;
  });
}

// The space in test-boxseps's tables, boxes, arrays, and description lists,
// in pt of its 10.95pt text: \tabcolsep, \fboxsep, \fboxrule, \arraycolsep,
// tcolorbox's boxsep plus middle, and \labelsep, each set away from its
// default, and smaller in a group for the second table, an \fbox, and a
// \colorbox. Only the space beside a column that the source sets with
// @{} stays 0. mathtools' starred matrices are spaced as amsmath's. A
// label starts at the margin, also when made with \MakeUppercase. A
// \framebox in \small is as wide as in the body. A box's text starts
// after its padding in an indented paragraph, as \WebLikePDF indents it.
// Within half a px, or a px for each frame, which Chrome draws in whole
// px.
const spaces = `(() => {
  const pt = parseFloat(getComputedStyle(document.body).fontSize) / 10.95;
  const all = selector => [...document.querySelectorAll(selector)];
  const px = (el, property) => el ? parseFloat(getComputedStyle(el)[property]) : NaN;
  const box = el => el ? el.getBoundingClientRect() : {};
  // (the left of an element's first character that is not a space)
  const first = el => {
    const walk = el && document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk?.nextNode()) {
      const at = walk.currentNode.textContent.search(/\\S/);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(walk.currentNode, at), range.setEnd(walk.currentNode, at + 1);
      return range.getBoundingClientRect().left;
    }
    return NaN;
  };
  const found = [];
  const add = (what, value, wanted, frames = 0) => found.push([what, value / pt, wanted, (frames || 0.5) / pt]);
  const sides = (what, el, wanted, sides = ['left', 'right']) => {
    for (const side of sides) add(what + ' ' + side, px(el, 'padding-' + side), wanted[side] ?? wanted);
  };
  const [wide, narrow] = all('table.tabular');
  sides('a cell', wide?.querySelector('td.td11'), 12);
  sides('a cell before @{}', narrow?.querySelector('td.td10'), { left: 2, right: 0 });
  sides('a cell after @{}', narrow?.querySelector('td.td01'), { left: 0, right: 2 });
  const [framed, tight, small] = all('span.fbox');
  for (const [what, el, sep] of [['an \\\\fbox', framed, 6], ['an \\\\fbox in a group', tight, 0],
      ['an \\\\fbox in \\\\small', small, 6], ['an \\\\fbox alone', document.querySelector('div.fbox'), 6],
      ['a \\\\colorbox', document.getElementById('colorbox1'), 6], ['an \\\\fcolorbox', document.getElementById('colorbox2'), 6],
      ['a \\\\colorbox in a group', document.getElementById('colorbox3'), 0]]) {
    sides(what, el, sep, ['top', 'right', 'bottom', 'left']);
  }
  for (const [what, el] of [['an \\\\fbox', framed], ['an \\\\fcolorbox', document.getElementById('colorbox2')]]) {
    add(what + "'s frame", px(el, 'border-top-width'), 2, 1);
  }
  // (3cm, with \\fboxsep and \\fboxrule inside)
  const [framebox, smallFramebox] = all('.framebox-l');
  add('a \\\\framebox[3cm]', box(framebox).width, 72.27 * 3 / 2.54);
  add('a \\\\framebox[3cm] in \\\\small', box(smallFramebox).width, 72.27 * 3 / 2.54);
  const colorbox = document.getElementById('colorbox1');
  if (colorbox) colorbox.closest('p').style.textIndent = '2em';
  add('a \\\\colorbox in an indented paragraph', first(colorbox) - box(colorbox).left, 6);
  const lower = document.querySelector('.tcolorbox .lowerbox');
  add('a tcolorbox above its middle line', box(lower).top - box(lower?.previousElementSibling).bottom, 72.27 / 25.4 + 6);
  add('a tcolorbox below its middle line', px(lower, 'padding-top'), 72.27 / 25.4 + 6);
  all('dl.description').forEach((dl, i) => {
    const label = dl.querySelector('dt > span'), text = dl.querySelector('dd p');
    const range = document.createRange();
    const start = text?.firstChild?.textContent.search(/\\S/);
    if (start >= 0) range.setStart(text.firstChild, start), range.setEnd(text.firstChild, start + 1);
    add(\`description \${i + 1}'s label after the margin\`, first(dl.querySelector('dt')) - box(dl).left, 0);
    add(\`description \${i + 1}'s text after the label\`, (start >= 0 ? range.getBoundingClientRect().left : NaN) - box(label).right, 10.95 * (i + 1));
  });
  // (the fixture's tables in order: array, pmatrix, the @{} array, the
  // array in \left(, and the six starred matrices)
  const tables = all('mjx-mtable');
  const [array, matrix, given] = tables.map(table => [...table.querySelectorAll('mjx-mtd')]);
  sides('an array', array?.[0], 10);
  sides('a pmatrix', matrix?.[0], { left: 0, right: 10 });
  sides('an array with @{\\\\hspace{2em}}', given?.[0], { left: 10, right: 0 });
  sides('an @{\\\\hspace{2em}} column', given?.[1], 0);
  ['matrix*', 'pmatrix*', 'bmatrix*', 'Bmatrix*', 'vmatrix*', 'Vmatrix*'].forEach((name, i) =>
    sides('a ' + name, tables[4 + i]?.querySelector('mjx-mtd'), { left: 0, right: 10 }));
  // pmatrix*[r]'s rows as far apart as pmatrix's, and its first column's
  // entries, -1 and 3, ending at the same place
  const rowGap = table => {
    const [one, two] = table ? table.querySelectorAll('mjx-mtr') : [];
    return box(two).top - box(one).top;
  };
  add("a pmatrix*'s rows apart, less a pmatrix's", rowGap(tables[5]) - rowGap(tables[1]), 0);
  const end = cell => box([...(cell?.querySelectorAll('mjx-c') ?? [])].pop()).right;
  const starred = [...(tables[5]?.querySelectorAll('mjx-mtd') ?? [])];
  add("a pmatrix*[r]'s first column, its right ends apart", end(starred[0]) - end(starred[2]), 0);
  return found;
})()`;
async function spacing(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, {}, async page =>
    (await page.evaluate(spaces)).filter(([, value, wanted, slack]) => !(Math.abs(value - wanted) <= slack))
      .map(([what, value, wanted]) => `${what}: ${value.toFixed(2)}pt, not ${wanted.toFixed(2)}pt`));
}

// The rows and columns of test's cases environments, in pt of its 10.95pt
// text. In amsmath's cases, a row's baseline is 1.2 \baselineskip below
// the last. In mathtools' variants, a row's baseline is \baselineskip plus
// \jot below the last, also with text after the &. The two columns are a
// \quad apart. A dcases without a second column has no space after its
// rows. Each baseline is found with a zero-size inline-block. Within
// 0.1pt, as none of these lengths is rounded to a whole px.
const cased = `(() => {
  const pt = parseFloat(getComputedStyle(document.body).fontSize) / 10.95;
  const baseline = cell => {
    const probe = document.createElement('tex8web-probe');
    probe.style.cssText = 'display: inline-block; width: 0; height: 0';
    cell.prepend(probe);
    const y = probe.getBoundingClientRect().bottom;
    probe.remove();
    return y;
  };
  const px = (el, property) => parseFloat(getComputedStyle(el)[property]);
  const tables = [...document.querySelectorAll('mjx-mtable')]
    .filter(table => /cases/.test(table.getAttribute('data-tex8web-env')));
  const found = [];
  tables.forEach((table, i) => {
    const env = table.getAttribute('data-tex8web-env');
    const rows = [...table.querySelectorAll('mjx-mtr')];
    const [one, two] = rows.map(row => row.querySelector('mjx-mtd'));
    // (but the first dcases, whose fraction is taller than a row's strut)
    if (i !== 1) found.push([\`\${env} \${i}'s rows apart\`, (baseline(two) - baseline(one)) / pt, env === 'cases' ? 1.2 * 13.6 : 13.6 + 3]);
    const cells = rows[0].querySelectorAll('mjx-mtd');
    if (cells[1]?.textContent) {
      found.push([\`\${env} \${i}'s columns apart\`, (px(cells[0], 'paddingRight') + px(cells[1], 'paddingLeft')) / pt, 10.95]);
    } else {
      const last = [...table.querySelectorAll('mjx-c')].pop();
      found.push([\`\${env} \${i} after its rows\`, (table.getBoundingClientRect().right - last.getBoundingClientRect().right) / pt, 0]);
    }
  });
  return {envs: tables.map(table => table.getAttribute('data-tex8web-env')).join(' '), found};
})()`;
async function casing(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, {}, async page => {
    const {envs, found} = await page.evaluate(cased);
    const wanted = 'cases dcases cases* dcases* dcases rcases rcases* drcases drcases*';
    if (envs !== wanted) return [`the environments ${envs}, not ${wanted}`];
    return found.filter(([, value, wanted]) => !(Math.abs(value - wanted) <= 0.1))
      .map(([what, value, wanted]) => `${what}: ${value.toFixed(2)}pt, not ${wanted.toFixed(2)}pt`);
  });
}

// Each entry of an author-year bibliography from the margin, in pt of the
// 10pt text: its first line at 0, and its second at \bibhang, which is
// natbib's 1em or biblatex's \parindent of 15pt. Each entry is long enough
// to wrap. Within half a px.
const hangs = { 'test-natbib-authoryear': 10, 'test-biblatex-authoryear': 15 };
const hanging = `(() => {
  const pt = parseFloat(getComputedStyle(document.body).fontSize) / 10;
  const dl = document.querySelector('dl.tex8web-bibhang');
  const margin = dl?.getBoundingClientRect().left;
  return [...(dl?.querySelectorAll(':scope > dd') ?? [])].map(dd => {
    const rects = [];
    const walk = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(walk.currentNode);
      rects.push(...[...range.getClientRects()].filter(r => r.width > 0 && /\\S/.test(walk.currentNode.textContent)));
    }
    const tops = [...new Set(rects.map(r => Math.round(r.top)))].sort((a, b) => a - b);
    const line = top => (Math.min(...rects.filter(r => Math.round(r.top) === top).map(r => r.left)) - margin) / pt;
    return [line(tops[0]), tops.length > 1 ? line(tops[1]) : NaN, 0.5 / pt];
  });
})()`;
async function hang(chrome, file, doc) {
  return chrome.withPage(pathToFileURL(file).href, {}, async page => {
    const entries = await page.evaluate(hanging);
    if (!entries.length) return ['no author-year bibliography'];
    return entries.flatMap(([first, second, slack], i) => [['first', first, 0], ['second', second, hangs[doc.name]]]
      .filter(([, value, wanted]) => !(Math.abs(value - wanted) <= slack))
      .map(([which, value, wanted]) => `entry ${i + 1}'s ${which} line: ${value.toFixed(2)}pt from the margin, not ${wanted}pt`));
  });
}

// The viewer shows a picture with the mirrors of the picture and of the
// rotations around it (text.pictures in text.lua), without their angles:
// in test-reflectbox's figures, the picture's transform in the viewer, for
// a picture mirrored itself, a drawn and an included one mirrored around a
// rotation, and one mirrored twice, around and inside a rotation
const mirrors = [["img[alt='figure']", 'matrix(-1, 0, 0, 1, 0, 0)'], ["img[src$='x.svg']", 'matrix(-1, 0, 0, 1, 0, 0)'],
  ["img[alt='viewed rotated']", 'matrix(-1, 0, 0, 1, 0, 0)'], ["img[alt='viewed twice']", 'none']];
async function mirroring(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, {}, async page => {
    const problems = [];
    const open = 'document.querySelector(\'.tex8web-viewer\').matches(\':popover-open\')';
    for (const [selector, want] of mirrors) {
      const focused = await page.evaluate(`(() => {
        const img = document.querySelector(${JSON.stringify(`figure ${selector}.tex8web-zoomable`)});
        if (!img) return false;
        img.scrollIntoView({ block: 'center' });
        img.focus();
        return document.activeElement === img;
      })()`);
      if (!focused) {
        problems.push(`${selector}: no picture in a figure that opens the viewer`);
        continue;
      }
      await page.press('Enter', 13);
      const shown = await until(() => page.evaluate(`${open} && getComputedStyle(document.querySelector('.tex8web-viewer img')).transform`));
      if (shown !== want) problems.push(`${selector}: ${shown ? `the transform ${shown} in the viewer` : 'no viewer'} (not ${want})`);
      await page.press('Escape', 27);
      if (!await until(() => page.evaluate(`!${open}`))) return [...problems, `${selector}: Escape: the viewer still open`];
    }
    return problems;
  });
}

// In dark mode, the viewer shows a picture as the page does
// (css/tex8web.css, text.pictures): the same content and filter, for a
// picture in a figure in each fixture: in test-boxgfx, one with a dark
// copy, and in test-picgfx, one that holds an \includegraphics and has no
// dark copy, shown as it is
const darkViewed = { 'test-boxgfx': 'img[style*="-dark.svg"]', 'test-picgfx': 'img.tex8web-graphic' };
async function darkViewing(chrome, file, doc) {
  return chrome.withPage(pathToFileURL(file).href, { colorScheme: 'dark' }, async page => {
    const seen = await page.evaluate(`(() => {
      const img = document.querySelector(${JSON.stringify(`figure ${darkViewed[doc.name]}.tex8web-zoomable`)});
      if (!img) return false;
      img.scrollIntoView({ block: 'center' });
      img.focus();
      const style = getComputedStyle(img);
      return document.activeElement === img && [style.content, style.filter];
    })()`);
    if (!seen) return [`no picture ${darkViewed[doc.name]} in a figure that opens the viewer`];
    await page.press('Enter', 13);
    const shown = await until(() => page.evaluate(`document.querySelector('.tex8web-viewer').matches(':popover-open')
      && (style => [style.content, style.filter])(getComputedStyle(document.querySelector('.tex8web-viewer img')))`));
    return JSON.stringify(shown) === JSON.stringify(seen) ? []
      : [`${darkViewed[doc.name]}: ${shown ? `the content and filter ${shown.join(', ')} in the viewer` : 'no viewer'} in dark mode, not ${seen.join(', ')}`];
  });
}

// A reader's request for more contrast, in light and dark mode: on a
// white or default dark page, also with a text color and no page color
// (blue, set as assets.lua and page.lua write it), the controls' muted
// gray with a contrast of at least 7 to the page, and the # links' faint
// gray of at least 4.5, as WCAG's AAA levels for text and large text, and
// without the request at least 4.5 and 3. On a colored page, whose text
// may have less contrast, each gray with more contrast than without the
// request
const luminance = rgb => {
  const [r, g, b] = rgb.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
async function contrasting(chrome, file, doc) {
  const problems = [], plain = doc.name === 'test';
  for (const [colorScheme, blue] of [['light', false], ['dark', false], ...plain ? [['light', true], ['dark', true]] : []]) {
    const got = {}, where = blue ? `${colorScheme}, blue text` : colorScheme;
    for (const moreContrast of [false, true]) {
      await chrome.withPage(pathToFileURL(file).href, { colorScheme, moreContrast }, async page => {
        if (blue) await page.evaluate(`document.documentElement.classList.add('tex8web-text-color');
          document.documentElement.style.setProperty('--tex8web-text-color', '#0000FF')`);
        const [bg, ...grays] = await page.evaluate(`[getComputedStyle(document.body).backgroundColor,
          ...['--tex8web-muted', '--tex8web-faint'].map(name => {
            const probe = document.createElement('span');
            probe.style.color = 'var(' + name + ')';
            document.body.append(probe);
            const color = getComputedStyle(probe).color;
            probe.remove();
            return color;
          })]`);
        got[moreContrast] = grays.map(color => contrast(rgba(color).slice(0, 3), rgba(bg).slice(0, 3)));
      });
    }
    ['muted', 'faint'].forEach((name, i) => {
      const [before, more] = [got[false][i], got[true][i]], say = n => n.toFixed(2);
      if (plain) {
        const [least, most] = [[4.5, 7], [3, 4.5]][i];
        if (before < least - 0.05) problems.push(`${where}: the ${name} gray at ${say(before)} to the page, under ${least}`);
        if (more < most - 0.05) problems.push(`${where}, more contrast: the ${name} gray at ${say(more)} to the page, under ${most}`);
      } else if (more <= before) problems.push(`${where}, more contrast: the ${name} gray at ${say(more)} to the page, not over ${say(before)}`);
    });
  }
  return problems;
}

// A page color in each mode (css/tex8web.css): the page's background in
// light mode and dark mode, as #RRGGBB where it is the document's color
// and as an oklab lightness where it is made from it; and the box dvisvgm
// draws in the page color behind a picture, seen at a place in the
// picture with nothing drawn (x and y as parts of its width and height),
// the same as the page beside the picture in the mode of the dark copy;
// and on the dark page, black text in a pale box, black in both modes,
// and a colored heading's copy in the table of contents in the color of
// the heading
const pageColored = {
  'test-pagecolor': { light: '#F6EFDE', dark: 1.24 - 0.9530, copy: 'dark', blank: [0.725, 0.15] },
  'test-pagecolor-dark': { light: 1.24 - 0.2708, dark: '#1C2738', copy: 'light', blank: [0.85, 0.15], black: true, toc: true },
};
async function pageColoring(chrome, file, doc) {
  const problems = [], want = pageColored[doc.name];
  for (const colorScheme of ['light', 'dark']) {
    await chrome.withPage(pathToFileURL(file).href, { colorScheme, javascript: false }, async page => {
      const shown = rgba(await page.evaluate('getComputedStyle(document.body).backgroundColor')).slice(0, 3);
      const lightness = oklab(shown)[0];
      if (want.black) {
        const black = await page.evaluate(`[...document.querySelectorAll('main [style*="--tex8web-black"]')].map(e => getComputedStyle(e).color)`);
        if (!black.length || black.some(color => hex(rgba(color).slice(0, 3)) !== '#000000')) {
          problems.push(`${colorScheme} mode: black text in ${black.join(', ') || 'no element'}`);
        }
      }
      if (want.toc) {
        const [heading, copy] = await page.evaluate(`['main h3', '.tex8web-toc .tableofcontents']
          .map(where => (e => e && getComputedStyle(e).color)(document.querySelector(where + ' [style*="color"]')))`);
        if (!copy || copy !== heading) problems.push(`${colorScheme} mode: the colored heading's copy in the table of contents in ${copy}, not ${heading}`);
      }
      if (typeof want[colorScheme] === 'string' ? hex(shown) !== want[colorScheme] : Math.abs(lightness - want[colorScheme]) > 0.01) {
        problems.push(`${colorScheme} mode: the page is ${hex(shown)}, of lightness ${lightness.toFixed(3)} (not ${typeof want[colorScheme] === 'string' ? want[colorScheme] : want[colorScheme].toFixed(3)})`);
      }
      if (colorScheme !== want.copy) return;
      const box = await page.evaluate(`(img => {
        if (!img) return null;
        img.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = img.getBoundingClientRect();
        return { y: Math.floor(r.top + scrollY), h: Math.ceil(r.height), x: Math.round(r.left), w: r.width };
      })(document.querySelector('img[style*="-dark.svg"]'))`);
      if (!box) return problems.push('no picture with a dark copy');
      const { width, channels, rows } = decode(Buffer.from(await page.screenshot(box.y, box.h, false), 'base64'));
      const pixel = (x, y) => [...rows.subarray((y * width + x) * channels, (y * width + x) * channels + 3)];
      const inside = pixel(Math.round(box.x + box.w * want.blank[0]), Math.round(box.h * want.blank[1])), beside = pixel(box.x - 8, Math.round(box.h * want.blank[1]));
      if (Math.max(...inside.map((v, i) => Math.abs(v - beside[i]))) > 2) {
        problems.push(`${colorScheme} mode: the picture's page is ${hex(inside)}, beside the page's ${hex(beside)}`);
      }
    });
  }
  // (a theme switch to dark mode and back: on the first frame, the new
  // page's background and text under the cover's filter, modeled as in the
  // recolor check, show as the old ones: the background up to 0.02 in
  // OKLab, as the filter clips a saturated page's channels, and the text
  // up to 0.03, as the filter keeps its luma and not its hue)
  const switches = await chrome.withPage(pathToFileURL(file).href, { before: `localStorage.removeItem('tex8web-theme')` }, page => page.evaluate(`(async () => {
    const read = () => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color];
    const out = [];
    for (let i = 0; i < 2; i++) {
      const old = read();
      document.querySelector('.tex8web-theme').click();
      const cover = document.querySelector('.tex8web-cover');
      out.push({ old, now: read(), filter: cover && getComputedStyle(cover).backdropFilter });
      while (document.querySelector('.tex8web-cover')) await new Promise(requestAnimationFrame);
    }
    return out;
  })()`));
  switches.forEach(({ old, now, filter }, i) => {
    const where = `the switch to ${['dark', 'light'][i]} mode`;
    if (!filter || filter === 'none') return problems.push(`${where}: no filtered cover`);
    [0.02, 0.03].forEach((limit, j) => {
      const shown = filtered(filter, over(now[j], now[0])), was = over(old[j], old[0]);
      const jump = oklabDistance(shown, was);
      if (jump > limit) problems.push(`${where}: the page's ${['background', 'text'][j]} ${hex(was)} shown as ${hex(shown)} under the cover (${filter}): ${jump.toFixed(3)} in OKLab`);
    });
  });
  return problems;
}

// In dark mode, the colored text of test-color, on the page and outside a
// colored box, has a contrast of 4.5 or more with the page (WCAG's ratio)
async function darkTexting(chrome, file) {
  return chrome.withPage(pathToFileURL(file).href, { colorScheme: 'dark', javascript: false }, async page => {
    const colors = await page.evaluate(`[...document.querySelectorAll('main [style*="color"]')]
      .filter(e => /(^|;)\\s*color:\\s*light-dark/.test(e.getAttribute('style')) && e.textContent.trim()
        && ![...document.querySelectorAll('main [style*="background"]')].some(box => box.contains(e)))
      .map(e => [e.textContent.trim(), getComputedStyle(e).color, getComputedStyle(document.body).backgroundColor])`);
    const problems = colors.length < 10 ? [`${colors.length} colored texts outside boxes (not 10 or more)`] : [];
    for (const [text, color, background] of colors) {
      const ratio = contrast(rgba(color).slice(0, 3), rgba(background).slice(0, 3));
      if (ratio < 4.5) problems.push(`"${text}" in ${color}: a contrast of ${ratio.toFixed(2)} in dark mode`);
    }
    return problems;
  });
}

// In dark mode, the pale blue of a tcolorbox (blue!5, with a chroma of
// about 0.02) keeps its hue (css/tex8web.css, oklab(from …))
async function paleBoxing(chrome, file) {
  const hue = rgb => { const [, a, b] = oklab(rgb); return Math.atan2(b, a) * 180 / Math.PI; };
  // (the box is the first element in main with that background in light
  // mode, found again by its place in dark mode)
  const at = await chrome.withPage(pathToFileURL(file).href, { javascript: false }, page => page.evaluate(`[...document.querySelectorAll('main *')]
    .findIndex(e => getComputedStyle(e).backgroundColor === 'rgb(242, 242, 255)')`));
  if (at < 0) return ['no box in blue!5'];
  const shown = { light: 'rgb(242, 242, 255)', dark: await chrome.withPage(pathToFileURL(file).href, { colorScheme: 'dark', javascript: false },
    page => page.evaluate(`getComputedStyle(document.querySelectorAll('main *')[${at}]).backgroundColor`)) };
  const [light, dark] = [shown.light, shown.dark].map(css => hue(rgba(css).slice(0, 3)));
  return Math.abs(light - dark) > 10 ? [`blue!5's hue ${light.toFixed(0)} in light mode and ${dark.toFixed(0)} in dark mode (${shown.dark})`] : [];
}

// The pages copied into a folder, each in a folder, and made a site by
// tex8web --site (js/site.mjs), then compared with the pages before, screen
// by screen, opened from disk, by shots.mjs, whose Chrome holds a build
// slot like a build
async function siting(chrome, docs) {
  const top = join(testDir(docs[0], 'page'), 'site'), pages = join(top, 'pages'), site = join(top, 'site');
  const folder = doc => join(site, basename(testDir(doc)));
  rmSync(top, { recursive: true, force: true });
  for (const doc of docs) cpSync(dirname(pageFile(doc)), join(pages, basename(testDir(doc))), { recursive: true });
  const shared = await run(join(root, 'bin/tex8web'), ['--site', '-d', site, pages], { slot: true });
  if (shared.code !== 0) return [`tex8web --site exited with ${shared.code}: ${shared.log.trim()}`];
  const problems = [];
  await pool(docs, workers, async doc => {
    const shots = await run(process.execPath, [join(root, 'test/shots.mjs'), '--expect', 'look', join(top, 'compare', basename(testDir(doc))),
      dirname(pageFile(doc)), folder(doc)], { slot: true, total: 3600 });
    const lines = shots.log.trim().split('\n');
    if (shots.code === 1) problems.push(`${doc.name} looks different: ${lines.filter(line => /: (screens .* differ|differs from screen|only in )/.test(line)).join('; ')}`);
    else if (shots.code !== 0) problems.push(`${doc.name}: shots.mjs exited with ${shots.code}: ${lines.filter(line => !/^\s+at /.test(line)).pop()}`);
  });
  return problems;
}

// Each check, with the fixtures it runs on, which must have its feature:
// - viewer: an SVG and a raster picture (test-photo.tex)
// - bar, fade, browsing, wheel, recolor, recolorControls, brackets, and
//   one filter: test.tex's long page, with its display that scrolls, its
//   previews, its term, and its sections' subsections
// - the other filter: a titled box
// - partTerm: a term in a part's heading
// - untabled: a page with two sections and no table of contents
// - search: definitions with emphasized words, in the definition style,
//   in the plain style, and with more letters in a term than around its
//   math; numbers that begin alike; σ, Σ, ∈, a minus sign, scripts, and a
//   fraction in formulas; a phrase across an emphasis; a section not in
//   the table of contents; a footnote's mark before a numbered equation;
//   an index; a glossary; a matrix in each of two rows of an alignment;
//   and a term split by a paragraph's last tie (test-search.tex)
// - searchLazy: formulas below the first screen, a theorem with math in
//   its head, numbered equations, a row's \\ with a space, and a product
//   of letters, found and followed untypeset (test-search-lazy.tex)
// - transitions: a page with an up link, and the page above it
// - band: a long page with a long table of contents, a section taller
//   than the column, and cross-references (test-tocband.tex)
// - above: a page with a link to an equation before its first heading
//   (test-tocabove.tex)
// - contents, isolated, and lazy: a page with subsections before its first
//   section
// - tint: a page with a run-in heading in its table of contents
//   (test-lawreview.tex)
// - clip: two short footnotes with marks a line apart, a line with five
//   long footnotes, two long footnotes at the page's end, a first page's
//   footer, and a search field (test-sidenote-clip.tex)
// - phoneClip: footnotes of 1, 4, 6, and 7 lines on a phone, a long one,
//   one whose fifth line ends in a formula broken onto its sixth, and one
//   of six lines with a tall display (test-phone-long-notes.tex)
// - fit: a short page whose one section with subsections is not the first
//   (test-lawreview.tex)
// - jumps: a long page with sections, subsections, and subsubsections
//   (test-complex.tex)
// - wayBack, jumpStop, jumpMarks, bursts, and returnVisit: sections with
//   subsections, several screens apart, with links in the text to a
//   theorem, an equation, a citation, and a section, and a table of
//   contents that fits a wide window 900px tall (test-jumps.tex)
// - settle: a short page with two headings above a quarter of a phone's
//   window at the top
// - ending: two pages, each with a heading that stays below the window's
//   top quarter at the end, and one with two (test-complex.tex and
//   test-lawreview.tex)
// - sizes: \WebLikePDF at a size other than 12pt, and a table of contents
// - spaces: a document with each length that spaces tables, boxes, arrays,
//   and description lists set away from its default
// - hang: author-year bibliographies, with entries that wrap
// - mirror: mirrored pictures in figures, around and inside rotations
// - darkViewer: in figures, a picture with a dark copy, and one that
//   holds an \includegraphics and is shown as it is
// - pageColor: a page color with a picture, on a light page and on a
//   dark page
// - darkText: colored text on the page, in at least 10 colors
// - paleBox: a tcolorbox in blue!5
// - anchorlessNotes: the footnotes of phoneClip, with paragraphs after
//   them
// - anchorlessColumns: a multicols block in two columns, with a paragraph
//   that runs from the first column into the second, and a paragraph
//   after it in the second column
// - keep: a plain paragraph of "the first text", several screens long on
//   a phone held sideways
// - cardPlace, cardPass, cardNote, cardTap, cardCopy, and cardFocus:
//   links to a long theorem, to an equation, one that wraps, footnote
//   marks and a \thanks mark, a footnote in a table, theorems that end in
//   a display and in a list, and a box that ends in a display
//   (test-previewcards.tex)
// - cardPart: a footnote of nine lines with a link to it in a short
//   footnote, and a cut footnote, with text to scroll by
//   (test-sidenote-hover.tex)
// - cardHang: a reference to a theorem with a label in a \makebox of no
//   width hung in each margin (test-makebox-zero-hyperref.tex)
// - noteTarget, noteScroll, and targetReload: the same, with a citation
//   right before its bibliography
// - entryTarget: a citation in each of tex4ht's forms of a bibliography
// - copyMath: inline formulas with a fraction, scripts, break points, and
//   a phantom, displays, a numbered alignment, matrices, tall delimiters
//   and a brace, a reference, bold, and italic text beside formulas, and
//   fractions, scripts on groups, limits, roots, cases, an array, accents,
//   enclosures, and scripts before a base, prerendered and typeset in the
//   browser (test-copymath.tex)
// - site: pages of several text widths, test-sans in sans serif, and
//   test-pagella in TeX Gyre Pagella, as wide as test-sans, as in
//   test/run.mjs's site check
const each = check => async (chrome, docs) => {
  const problems = [];
  for (const doc of docs) problems.push(...(await check(chrome, pageFile(doc), doc)).map(p => `${doc.name}: ${p}`));
  return problems;
};
const checks = {
  viewer: [['test-article', 'test-photo'], each(viewing)],
  mirror: [['test-reflectbox'], each(mirroring)],
  darkViewer: [Object.keys(darkViewed), each(darkViewing)],
  pageColor: [Object.keys(pageColored), each(pageColoring)],
  contrast: [['test', 'test-pagecolor', 'test-pagecolor-dark'], each(contrasting)],
  darkText: [['test-color'], each(darkTexting)],
  paleBox: [['test-tcolorbox-breakable'], each(paleBoxing)],
  touch: [['test-photo'], each(touching)],
  bar: [['test'], each(async (...args) => [...await naming(...args), ...await hiding(...args), ...await landing(...args)])],
  narrow: [['test', 'test-complex'], each(narrowing)],
  anchorless: [['test', 'test-complex'], each(async (chrome, file, doc) => [
    ...await narrowing(chrome, file, doc, anchorless),
    ...(await narrowing(chrome, file, doc, anchorless, gap)).map(problem => `above a display: ${problem}`)])],
  anchorlessNotes: [['test-phone-long-notes'], each((chrome, file, doc) => narrowing(chrome, file, doc, anchorless, afterNotes, undefined, true))],
  anchorlessColumns: [['test-multicols-place'], each((chrome, file, doc) => narrowing(chrome, file, doc, anchorless, columnsThird, columnsTwoThirds))],
  keep: [['test-multicols-place'], each(keeping)],
  reload: [['test', 'test-complex'], each(reloading)],
  fade: [['test'], each(fading)],
  theme: [['test-generic'], each(themed)],
  reshape: [['test-generic'], each(reshaping)],
  recolor: [['test'], each(recoloring)],
  recolorControls: [['test'], each(controlRecoloring)],
  pictureFade: [['test-dark-picture-graphic'], each(pictureFading)],
  target: [['test-generic', 'test-index'], each(targeting)],
  tint: [['test-lawreview'], each(tinting)],
  clip: [['test-sidenote-clip'], each(clipping)],
  phoneClip: [['test-phone-long-notes'], each(phoneClipping)],
  filter: [['test', 'test-tcolorbox'], each(filtering)],
  partTerm: [['test-term'], each(partTerm)],
  untabled: [['test-gencontents-short'], each(untabled)],
  search: [['test-search'], each(searching)],
  searchKeys: [['test-search'], each(searchKeys)],
  searchForms: [['test-search'], each(searchForms)],
  searchMotion: [['test-search'], each(searchMotion)],
  searchCard: [['test-previewcards'], each(searchCard)],
  searchRows: [['test-search-rows'], each(searchRows)],
  brackets: [['test'], each(bracketing)],
  wayBack: [['test-jumps'], each(wayingBack)],
  jumpStop: [['test-jumps'], each(jumpStopping)],
  returnVisit: [['test-jumps'], each(returnVisiting)],
  jumpMarks: [['test-jumps'], each(jumpMarking)],
  bursts: [['test-jumps'], each(bursting)],
  keyboard: [['test-photo'], each(keying)],
  lazy: [['test-tocsub'], lazily],
  searchLazy: [['test-search-lazy'], searchLazy],
  contents: [['test-tocsub'], each(opening)],
  reach: [['test-tocsub'], each(reaching)],
  placing: [['test'], each(placing)],
  above: [['test-tocabove'], each(rising)],
  band: [['test-tocband'], each(banding)],
  browsing: [['test'], each(async (...args) => [...await browsing(...args), ...await following(...args)])],
  settle: [['test-thechap-culver'], each(settling)],
  ending: [['test-complex', 'test-lawreview'], ending],
  jumps: [['test-complex'], each(jumping)],
  headAfterHead: [['test-headspace'], each(headAfterHead(['after-the-part', 'after-the-section', 'after-the-subsection', 'a-paragraph']))],
  back: [['test'], each(returning)],
  isolated: [['test-tocsub'], each(isolating)],
  fit: [['test-lawreview'], each(fitting)],
  preloads: [['test'], each(preloading)],
  fontsFirst: [['test-thinspace-times'], each(fontsFirst)],
  thinHeights: [['test-thinspace-times'], each(thinHeights)],
  wheel: [['test'], each(wheeling)],
  transitions: [['test-photo', 'test-generic'], navigating],
  sizes: [['test-likepdf'], each(sizing)],
  spaces: [['test-boxseps'], each(spacing)],
  cases: [['test'], each(casing)],
  hang: [Object.keys(hangs), each(hang)],
  cardPlace: [['test-previewcards'], each(cardPlacing)],
  cardScroll: [['test-previewcards'], each(cardScrolling)],
  cardPass: [['test-previewcards'], each(cardPassing)],
  cardNote: [['test-previewcards'], each(cardNoting)],
  cardPart: [['test-sidenote-hover'], each(cardParting)],
  cardTap: [['test-previewcards'], each(cardTapping)],
  cardCopy: [['test-previewcards'], each(cardCopying)],
  cardHang: [['test-makebox-zero-hyperref'], each(cardHanging)],
  cardFocus: [['test-previewcards'], each(cardFocusing)],
  noteTarget: [['test-previewcards'], each(noteTargeting)],
  noteScroll: [['test-previewcards'], each(noteScrolling)],
  targetReload: [['test-previewcards'], each(targetReloading)],
  copyLink: [['test-previewcards'], each(linkCopying)],
  copyMath: [['test-copymath'], each(mathCopying)],
  entryTarget: [['test-previewcards', 'test-biblatex-authoryear', 'test-natbib'], each(entryTargeting)],
  site: [['test-sans', 'test-pagella', 'test-photo', 'test-complex', 'test-lawreview'], siting],
};

const unknown = process.argv.slice(2).filter(name => !(name in checks));
if (unknown.length) {
  console.error(`no check named ${unknown.join(', ')}; the checks are ${Object.keys(checks).join(', ')}`);
  process.exit(2);
}
const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(checks);
const wanted = [...new Set(names.flatMap(name => checks[name][0]))];
const docs = new Map(select(wanted).map(doc => [doc.name, doc]));
const pageFile = doc => join(testDir(doc, 'page'), 'html', 'index.html');

// The fixtures are built and prerendered before any check runs, as a build
// slows the machine and a check that waits for a state would take longer.
// The builds are npm test's, reused if their stamp is unchanged, and
// copied, as a check writes files beside the page it drives.
const built = new Map(await pool([...docs.values()], workers, async doc => {
  const code = (await build(doc, join(testDir(doc), 'html'), join(testDir(doc), 'aux'), { TEX8WEB_MATHML: '1' })).code;
  const copy = join(testDir(doc, 'page'), 'html');
  rmSync(copy, { recursive: true, force: true });
  if (code === 0) cpSync(join(testDir(doc), 'html'), copy, { recursive: true });
  return [doc.name, code === 0];
}));

const chrome = await launch();
let failures = 0;
for (const name of names) {
  const [fixtures, run] = checks[name];
  const missing = fixtures.filter(fixture => !built.get(fixture));
  const problems = missing.length ? missing.map(fixture => `${fixture}: build failed`)
    : await run(chrome, fixtures.map(fixture => docs.get(fixture))).catch(error => [error.message]);
  console.log([`${problems.length ? 'not ok' : 'ok'} - ${name} (${fixtures.join(', ')})`, ...problems.map(p => `    ${p}`)].join('\n'));
  failures += problems.length ? 1 : 0;
}
chrome.close();
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
