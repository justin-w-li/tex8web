// tex8web's page script: the up link, the theme button, the table of
// contents (its button, the bar on a narrow screen, and the current entry),
// the search, smooth scrolling to links, the short scroll to a
// footnote or a bibliography entry, footnotes beside their marks, preview
// cards, copying a heading's # link, copying text with math, opened
// pictures, the fade at the edges of what scrolls sideways, the reader's
// place on a reload, and, in Safari, the reader's place as the width
// changes. page.lua and text.lua build the elements used here, and
// tex8web-head.js adds tex8web-js to <html> before the page is drawn.
// The page is readable without this script (css/tex8web.css).
(() => {
  // the page's labels, from js/labels.json (assets.add_script), with each
  // {name} in a label replaced by values[name]
  const labels = TEX8WEB_LABELS;
  const filled = (key, values) => labels[key].replace(/\{(\w+)\}/g, (_, name) => values[name]);
  const root = document.documentElement;
  const target = a => document.getElementById(decodeURIComponent(a.hash.slice(1)));
  // a footnote's id, for aria-controls and aria-describedby (tex4ht gives a
  // footnote none)
  let noteIds = 0;
  const noteId = note => (note.id ||= `tex8web-note-${++noteIds}`);
  const layout = () => getComputedStyle(root).getPropertyValue('--tex8web-layout').trim();
  // twice css/tex8web.css's --tex8web-fade (in seconds), in ms: after the
  // fades end
  const faded = () => 2000 * parseFloat(getComputedStyle(root).getPropertyValue('--tex8web-fade'));
  // an element's text, without the assistive MathML MathJax may add, which
  // repeats the formula
  const text = el => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll('.tex8web-permalink, mjx-assistive-mml').forEach(node => node.remove());
    return copy.textContent.replace(/\s+/g, ' ').trim();
  };
  // a copy of a formula, or of an element with formulas, as shown in the
  // bar, a search result, or a card: no formula that holds parts that
  // scroll (fade(), below) is a stop for the keyboard there, and a copy has
  // none of its original's fade marks, which fade() sets again where a
  // part of it scrolls
  const settled = copy => {
    for (const el of [copy, ...copy.querySelectorAll('mjx-container, mjx-wide-part')]) {
      if (!el.matches('mjx-container, mjx-wide-part')) continue;
      if (el.localName === 'mjx-container' && el.querySelector('mjx-wide-part')) el.removeAttribute('tabindex');
      el.classList.remove('tex8web-scrolls');
      el.style.removeProperty('--tex8web-hidden-left');
      el.style.removeProperty('--tex8web-hidden-right');
    }
    return copy;
  };
  // the line of a formula that MathJax in the browser has not typeset yet,
  // as ui/lazy leaves one out of view (the search reads its TeX)
  let untypeset = () => '';
  // an element as one line of text with copies of its typeset math, without
  // the styles of the text around it, and without a final period (a
  // theorem's head has one)
  const shown = el => {
    const line = document.createDocumentFragment();
    const add = el => {
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) line.append(node.textContent.replace(/\s+/g, ' '));
        // (skips comments, such as one a config writes with \HCode)
        else if (node.nodeType !== Node.ELEMENT_NODE) continue;
        else if (node.matches('mjx-container')) line.append(node.querySelector(':scope > mjx-lazy') ? untypeset(node) : settled(node.cloneNode(true)));
        else if (!node.matches('.tex8web-permalink, mjx-assistive-mml')) add(node);
      }
    };
    add(el);
    line.querySelectorAll('mjx-assistive-mml').forEach(node => node.remove());
    line.normalize();
    const last = line.lastChild;
    if (last?.nodeType === Node.TEXT_NODE) last.textContent = last.textContent.replace(/\.?\s*$/, '');
    return line;
  };
  // a link in the table of contents as its entry reads: number and title,
  // read by text() or another reader
  const entryText = (a, read = text) => [a.parentElement.querySelector('.tocnumber')?.textContent.trim(), read(a)]
    .filter(Boolean).join(' ');
  const entryShown = a => {
    const line = shown(a);
    const number = a.parentElement.querySelector('.tocnumber')?.textContent.trim();
    if (number) line.prepend(`${number} `);
    return line;
  };

  // a page's address without its fragment, with a folder's index.html as
  // the folder, as a server gives it (same as in tex8web-head.js)
  const page = url => url.split('#')[0].replace(/\/index\.html$/, '/');

  // the reader's own scrolling (tex8web-head.js)
  const scrolled = handler => addEventListener('tex8web-scrolled', handler);

  // a field the reader types in, where a key is text and not a shortcut
  const typing = el => el?.isContentEditable || el?.matches?.('textarea, select, input:not([type="checkbox"], [type="radio"])');
  // a key pressed with a shortcut's Command or Control; not Option or
  // AltGr (Control and Alt on Windows), with which many layouts type [
  const shortcut = event => event.metaKey || (event.ctrlKey && !event.altKey);

  // A tap beside an auto popover closes it and does nothing else. The
  // popover closes on the tap's pointerup but lets its click through, and
  // Safari on iPhone sends that click after the popover has closed. A tap
  // on the button that opened it leaves it open until its click closes it.
  const beside = el => {
    let outside = false;
    document.addEventListener('pointerdown', event => {
      outside = el.popover === 'auto' && el.matches(':popover-open') && !el.contains(event.target);
    }, true);
    document.addEventListener('click', event => {
      if (outside && !el.matches(':popover-open')) {
        event.preventDefault();
        event.stopPropagation();
      }
      outside = false;
    }, true);
  };

  // The page under an open sheet (the narrow drawer and its cover, the
  // search on a phone) stays still: the wheel and a swipe over the sheet
  // move only what scrolls under the pointer inside it, and nothing when
  // that is at its end (overscroll-behavior), unless free(event). A swipe
  // that moved the page on a phone also moved Safari's address bar.
  const keepStill = (sheets, active, free = () => false) => {
    const hold = event => {
      if (!active() || free(event)) return;
      for (let el = event.target; el; el = el.parentElement) {
        const style = getComputedStyle(el);
        if ((el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(style.overflowY))
          || (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(style.overflowX))) return;
        if (sheets.includes(el)) break;
      }
      event.preventDefault();
    };
    for (const sheet of sheets) {
      sheet.addEventListener('wheel', hold, { passive: false });
      sheet.addEventListener('touchmove', hold, { passive: false });
    }
  };

  // the scroll position set by restore() or anchor(), which is not the
  // reader's scrolling. bar() reads it at the next scroll event only.
  let kept;
  // puts the reader's line back after a width change (anchor()), once more
  // after sidenotes() cuts the notes on a narrow screen, which are in the
  // text there
  let reanchor = () => {};
  // whether the hashchange being handled is Back or Forward to the reader's
  // place (restore()), which contents() does not take for a followed link
  let returned = false;

  // The up link goes back in history when the last other page before this
  // one is the page above, so the reader's place there is kept. Without the
  // Navigation API, the link loads the page.
  function up() {
    const a = document.querySelector('.tex8web-up');
    if (!a || !window.navigation) return;
    a.addEventListener('click', event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const here = page(location.href);
      const before = navigation.entries().slice(0, navigation.currentEntry.index).reverse()
        .find(entry => page(entry.url ?? '') !== here);
      if (before?.url && page(before.url) === page(a.href)) {
        event.preventDefault();
        navigation.traverseTo(before.key);
      }
    });
  }

  // the theme: as the reader last chose on any tex8web page (applied by
  // tex8web-head.js before the page is drawn), or else the system's. The
  // switch fades, and its icon's sun and moon reshape into each other,
  // unless the reader prefers reduced motion.
  function theme() {
    const button = document.querySelector('.tex8web-theme');
    if (!button) return;
    const system = matchMedia('(prefers-color-scheme: dark)');
    const current = () => root.dataset.theme || (system.matches ? 'dark' : 'light');
    const label = () => {
      button.title = labels[current() === 'dark' ? 'switchToLight' : 'switchToDark'];
      button.setAttribute('aria-label', button.title);
    };
    const motion = matchMedia('(prefers-reduced-motion: no-preference)');
    // the icon at s from 0 (sun) to 1 (moon): each number of the sun's disc
    // moved toward the moon's (page.lua), and the rays turned by up to 45
    // degrees as they shrink. d is set frame by frame, as Safari does not
    // animate CSS d
    const icon = button.querySelector('svg');
    const [disc, rays] = icon.querySelectorAll('.tex8web-sun');
    const sun = disc.getAttribute('d'), numbers = d => d.match(/-?[\d.]+/g).map(Number);
    const from = numbers(sun), to = numbers(icon.querySelector('.tex8web-moon').getAttribute('d'));
    const round = v => +v.toFixed(2);
    const at = (r, a) => `${round(12 + r * Math.cos(a))} ${round(12 + r * Math.sin(a))}`;
    const draw = s => {
      let i = 0;
      disc.setAttribute('d', sun.replace(/-?[\d.]+/g, () => { const v = from[i] + (to[i] - from[i]) * s; i++; return round(v); }));
      let d = '';
      for (let k = 0; k < 8; k++) d += `M${at(8, (k + s) * Math.PI / 4)}L${at(8 + 1.9 * (1 - s), (k + s) * Math.PI / 4)}`;
      rays.setAttribute('d', d);
      rays.setAttribute('opacity', Math.min(1, (1 - s) * 5));
    };
    // over 300 ms, slow at both ends and timed from the first frame drawn,
    // as the frames right after the restyle can come late. A switch during
    // a reshaping starts from where it got to. Between reshapings,
    // css/tex8web.css shows the sun or the moon by the color scheme.
    let shown = current() === 'dark' ? 1 : 0, run = 0;
    const reshape = () => {
      const start = shown, end = current() === 'dark' ? 1 : 0, mine = ++run;
      const settle = () => {
        shown = end;
        icon.classList.remove('tex8web-morphing');
        draw(0);
      };
      if (!motion.matches) return settle();
      icon.classList.add('tex8web-morphing');
      draw(start);
      const ease = t => t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      let t0;
      const frame = now => {
        if (run !== mine) return;
        t0 ??= now;
        const t = Math.min(1, (now - t0) / 300);
        shown = start + (end - start) * ease(t);
        if (t < 1) {
          draw(shown);
          requestAnimationFrame(frame);
        } else settle();
      };
      requestAnimationFrame(frame);
    };
    const flip = () => {
      root.dataset.theme = current() === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('tex8web-theme', root.dataset.theme); } catch {}
      label();
    };
    // the switch fades from a cover over the page (css/tex8web.css) that
    // makes the new theme look like the old. The root's class names the old
    // theme while the cover is there. The cover starts to fade two frames
    // later, once the restyled page is drawn under it. The page's grays
    // then move to their new colors with the fade. Holding and starting
    // their animations restyles only the animated elements
    const fromThemes = ['tex8web-from-light', 'tex8web-from-dark'];
    // (a move cancelled since, as its element lost :hover or a theme's
    // class, would apply again if paused or started)
    const hold = moves => {
      for (const move of moves) {
        if (move.playState === 'idle') continue;
        move.pause();
        move.currentTime = 0;
      }
    };
    const controls = document.querySelectorAll('.tex8web-controls .tex8web-control');
    const recolors = () => document.getAnimations().filter(move => move.animationName?.startsWith('tex8web-recolor'));
    // graphics, which look the same in both themes, show through holes in
    // the cover, as its filter would turn them over. A picture with a dark
    // copy (its style names the copy: text.lua) stays under the cover, as
    // text does. On a narrow screen a hole leaves out the bar's box, which
    // is above the graphic and under the cover
    const graphics = document.querySelectorAll('main img:not([style*="--tex8web-light-picture"])');
    const bar = document.querySelector('.tex8web-controls');
    const outside = ([l, t, r, b], [L, T, R, B]) => r <= L || R <= l || b <= T || B <= t ? [[l, t, r, b]]
      : [[l, t, r, T], [l, B, r, b], [l, Math.max(t, T), L, Math.min(b, B)], [R, Math.max(t, T), r, Math.min(b, B)]]
        .filter(([l, t, r, b]) => l < r && t < b);
    // (the open search is in the top layer, above the page's cover, so it
    // gets a cover of its own: css/tex8web.css)
    const search = document.getElementById('tex8web-search');
    let covers = [], moves = [], marked = [];
    button.addEventListener('click', () => {
      // (each control's colors as shown, from which it moves with the fade
      // on a wide screen, above the cover: css/tex8web.css. Each graphic in
      // the window, with the color shown behind its transparent parts, its
      // own or an ancestor's,
      // which moves to its new one with the fade, and the open search's
      // line. All are read before any is written, for Safari's restyles)
      const shown = motion.matches && layout() === 'wide' && [...controls].map(control => getComputedStyle(control))
        .map(({ color, backgroundColor, outlineColor }) => ({ color, background: backgroundColor, outline: outlineColor }));
      const searching = motion.matches && search?.matches(':popover-open'), line = searching && getComputedStyle(search).outlineColor;
      const holes = [], behind = new Map();
      if (motion.matches) {
        // (around the cover's box, the window, or the page's width on a
        // pinch-zoomed phone: a path of 99999px cut no holes in Chrome 159)
        holes.push(`M0 0H${Math.max(innerWidth, root.clientWidth)}V${Math.max(innerHeight, root.clientHeight)}H0Z`);
        const { left, top, right, bottom } = bar.getBoundingClientRect(), wide = layout() === 'wide';
        for (const graphic of graphics) {
          const box = graphic.getBoundingClientRect();
          if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) continue;
          let color = 'rgba(0, 0, 0, 0)';
          for (let el = graphic; el && color === 'rgba(0, 0, 0, 0)'; el = el.parentElement) color = getComputedStyle(el).backgroundColor;
          behind.set(graphic, color);
          const rect = [box.left, box.top, box.right, box.bottom];
          for (const [l, t, r, b] of wide ? [rect] : outside(rect, [left, top, right, bottom])) {
            holes.push(`M${l} ${t}H${r}V${b}H${l}Z`);
          }
        }
      }
      if (shown) controls.forEach((control, i) => {
        for (const [name, value] of Object.entries(shown[i])) control.style.setProperty(`--tex8web-shown-${name}`, value);
      });
      for (const graphic of marked) graphic.style.removeProperty('--tex8web-shown-background');
      marked = [...behind.keys()];
      for (const [graphic, color] of behind) graphic.style.setProperty('--tex8web-shown-background', color);
      if (searching) search.style.setProperty('--tex8web-shown-outline', line);
      for (const cover of covers) cover.remove();
      root.classList.remove(...fromThemes);
      // (the moves of a switch still fading go on under the new class, as
      // their names stay: they start again from the new cover)
      hold(moves);
      if (motion.matches) {
        const mine = covers = [document.body, ...searching ? [search] : []].map(parent => {
          const cover = parent.appendChild(document.createElement('div'));
          cover.className = 'tex8web-cover';
          return cover;
        });
        mine[0].style.clipPath = `path(evenodd, '${holes.join('')}')`;
        root.classList.add(`tex8web-from-${current()}`);
        mine[0].addEventListener('transitionend', () => {
          for (const cover of mine) cover.remove();
          if (covers !== mine) return;
          root.classList.remove(...fromThemes);
          for (const graphic of marked) graphic.style.removeProperty('--tex8web-shown-background');
          marked = [];
        });
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const mineMoves = moves = recolors();
          hold(mineMoves);
          for (const cover of mine) cover.classList.add('tex8web-fading');
          // (a fade's start time can be a frame later than this frame's. A
          // click before then removes the covers, and their fades never start)
          const [fade, ...fades] = mine.map(cover => cover.getAnimations()[0]);
          fade?.ready.then(() => {
            for (const move of [...mineMoves, ...fades]) if (move && move.playState !== 'idle') move.startTime = fade.startTime;
          }, () => {});
        }));
      }
      flip();
      reshape();
      // (held from the click, as WebKit starts their clocks at the restyle:
      // the first frame drew them part way, and the hold then put them back)
      if (motion.matches) hold(moves = recolors());
    });
    system.addEventListener('change', () => {
      label();
      if (!root.dataset.theme) reshape();
    });
    label();
  }

  // On a wide screen, the table of contents button hides or shows the column
  // (css/tex8web.css), as the reader last chose on any tex8web page (applied
  // by tex8web-head.js). On a narrow screen, the button opens the drawer
  // through its popovertarget.
  function column() {
    const button = document.querySelector('.tex8web-contents');
    if (!button) return;
    let timer;
    const label = () => {
      if (layout() !== 'wide') {
        button.title = labels.contents;
        button.removeAttribute('aria-expanded');
      } else {
        const hidden = root.classList.contains('tex8web-toc-hidden');
        button.title = hidden ? labels.showContents : labels.hideContents;
        button.setAttribute('aria-expanded', String(!hidden));
      }
      button.setAttribute('aria-label', button.title);
    };
    button.addEventListener('click', event => {
      if (layout() !== 'wide') return;
      // cancelling the click cancels the popovertarget's opening
      event.preventDefault();
      clearTimeout(timer);
      root.classList.add('tex8web-toggling');
      timer = setTimeout(() => root.classList.remove('tex8web-toggling'), faded());
      const hidden = root.classList.toggle('tex8web-toc-hidden');
      try {
        if (hidden) localStorage.setItem('tex8web-contents', 'hidden');
        else localStorage.removeItem('tex8web-contents');
      } catch {}
      label();
    });
    addEventListener('resize', label);
    label();
  }

  // the controls, in a bar across the top on a narrow screen
  // (css/tex8web.css): hidden while the reader scrolls down, shown as soon as
  // they scroll up. A link's jump is not the reader's scrolling: after a
  // followed link, Back or Forward, or a load with a hash, the bar is hidden
  // until the reader scrolls, as the target lands where the bar would be,
  // unless the page is at its very top. When the window goes from wide to
  // narrow, the bar is hidden unless the page is at its top or the search
  // is open.
  function bar() {
    const controls = document.querySelector('.tex8web-controls');
    if (!controls) return;
    const top = () => scrollY <= controls.offsetHeight;
    let was = layout(), width = innerWidth, last = scrollY;
    // A bar still clear stays clear while the page scrolls down from the
    // top, until the scroll stops for 100ms. A swipe from the top then hides
    // the bar, after 10px, before its line and background fade in.
    let previous = scrollY, drawing;
    const atTop = () => {
      clearTimeout(drawing);
      const swiping = settled && was === 'narrow' && root.classList.contains('tex8web-top') && scrollY > previous;
      previous = scrollY;
      root.classList.toggle('tex8web-top', scrollY <= 0 || swiping);
      if (swiping) drawing = setTimeout(atTop, 100);
    };
    let jumped = false;
    const away = () => controls.classList.toggle('tex8web-away', was === 'narrow' && scrollY > 0);
    const jump = () => {
      jumped = true;
      away();
    };
    // (target() throws on a hash that does not decode, as a reader may type)
    try {
      jumped = performance.getEntriesByType('navigation')[0]?.type === 'navigate' && Boolean(target(location));
    } catch {}
    document.addEventListener('click', event => {
      const a = event.target.closest?.('a[href*="#"]');
      if (a && !event.defaultPrevented && here(a)) jump();
    });
    addEventListener('hashchange', jump);
    addEventListener('popstate', jump);
    scrolled(() => { jumped = false; });
    // The browser restores the reader's place, or scrolls to a link's #,
    // right before the load event, and fires the scroll event a frame later.
    // That scroll is not the reader's, so the bar keeps its state, without
    // transitions, until two frames after the load.
    let settled = false;
    controls.style.transition = 'none';
    atTop();
    // (a load with a hash: the bar hidden a frame before transitions return)
    const settle = () => requestAnimationFrame(() => {
      if (jumped) away();
      requestAnimationFrame(() => {
        settled = true;
        last = scrollY;
        controls.style.transition = '';
      });
    });
    if (document.readyState === 'complete') settle();
    else addEventListener('load', settle);
    // Hidden only on a narrow screen: the browser may restyle the page for a
    // narrow screen before the resize event, and a bar already hidden would
    // then vanish instead of fading. Ignored: the scrolling that keeps the
    // reader's place as the width changes, and the return to that place on
    // a reload and on Back and Forward (restore()). Safari on iOS bounces past the page's ends and
    // jitters a pixel or two back as its own bars grow or shrink, so a
    // change of direction counts only after 10px. tex8web-top changes after
    // the handler reads the layout, which would restyle the bar between it
    // and tex8web-away: the bar's line would then fade in as the bar leaves
    // the top, with the transition of a bar in view.
    addEventListener('scroll', () => {
      // (back at the top, tex8web-top comes first, restyled, so a hidden bar
      // loses its line and background at once and comes back without them)
      if (scrollY <= 0 && !root.classList.contains('tex8web-top')) {
        atTop();
        getComputedStyle(controls).borderBottomColor;
      }
      const end = document.documentElement.scrollHeight - innerHeight;
      const ours = scrollY === kept;
      kept = undefined;
      if (innerWidth !== width || !settled || ours) {
        width = innerWidth;
        last = scrollY;
      } else if (jumped) {
        away();
        last = scrollY;
      } else if (scrollY < 0) {
        // (Safari's bounce past the top: the bar comes back at once, and
        // the bounce back down does not hide it)
        controls.classList.remove('tex8web-away');
        last = scrollY;
      } else {
        // (near the top, a bar in view follows every pixel; a hidden bar
        // stays hidden while the page scrolls down; the bar stays while the
        // search is open, as the page under an empty search scrolls)
        const hidden = controls.classList.contains('tex8web-away');
        if (scrollY >= 0 && scrollY <= end && (Math.abs(scrollY - last) >= 10 || top() && !hidden)) {
          controls.classList.toggle('tex8web-away', was === 'narrow' && scrollY > last && !pop?.matches(':popover-open')
            && (!top() || hidden || root.classList.contains('tex8web-top') && scrollY >= 10));
          last = scrollY;
        }
      }
      atTop();
    }, { passive: true });
    // The layouts switch at once when the window crosses the breakpoint.
    // With transitions, the table of contents column would slide away as a
    // drawer, and the bar would slide in.
    const toc = document.getElementById('tex8web-toc');
    addEventListener('resize', () => {
      const now = layout();
      if (now !== was) {
        for (const el of [toc, controls]) {
          if (!el) continue;
          el.style.transition = 'none';
          requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transition = ''; }));
        }
      }
      if (now === 'wide') controls.classList.remove('tex8web-away');
      else if (was === 'wide') controls.classList.toggle('tex8web-away', !top() && !pop?.matches(':popover-open'));
      was = now;
    });
    // The search's opening shows the bar at once, so that the search's
    // field takes the place of a bar that is there, and a closing keeps it
    // shown. A followed result closes the search as it leaves
    // (tex8web-leaving): the bar is then hidden as for a jump.
    const pop = document.getElementById('tex8web-search');
    pop?.addEventListener('beforetoggle', event => {
      if (event.newState === 'closed' && pop.classList.contains('tex8web-leaving')) return jump();
      if (!controls.classList.contains('tex8web-away')) return;
      controls.style.transition = 'none';
      controls.classList.remove('tex8web-away');
      requestAnimationFrame(() => requestAnimationFrame(() => { controls.style.transition = ''; }));
    });
  }

  // The reader's place, kept in the state of each history entry, with the
  // width, the page's height, and the address's #: at another width or
  // height, other text would be there. The place is written once the
  // scrolling stops, at most once a second (Safari throws after 100 writes
  // in 30 s), and as a link is followed. It is put back where the browser does not keep it:
  // - Back or Forward within the page: Chrome scrolls to the address's #
  //   target, not to the place. That scroll starts after popstate, which is
  //   too early to put the place back, and before hashchange, where an
  //   instant scroll stops it, also a smooth one (smooth()). In Safari, the
  //   page is already at the place, and the scroll does nothing.
  // - A reload, or Back or Forward to the page loaded again: Chrome returns
  //   to the place on a reload before the web fonts arrive (no fonts are
  //   preloaded from disk: tex8web-fonts.js), and its scroll anchoring then
  //   moves the page as they swap in, further on each reload. Safari's Back
  //   shows the place, then scrolls to the address's # target about 100 ms
  //   after the load. So the place is put back each time the page leaves
  //   it, once the page has its height again, until a second after the
  //   fonts are loaded, or until the reader scrolls, clicks, or follows a
  //   link.
  function restore() {
    // (with the address's #: Safari keeps an entry's state when
    // location.replace() goes to another # in it, and a place written at
    // the old # is not the new address's)
    const here = () => [scrollY, innerWidth, root.scrollHeight, location.hash];
    const fits = place => {
      const [y, width, height, hash] = place ?? [];
      return width === innerWidth && height === root.scrollHeight && hash === location.hash ? y : null;
    };
    // A reload's place is saved by path at pagehide, in sessionStorage: a
    // history.state written at pagehide is dropped in Chrome, and spoils the
    // next page's view transition (tex8web-head.js).
    const key = `tex8web-place ${location.pathname}`;
    addEventListener('pagehide', () => {
      try { sessionStorage.setItem(key, JSON.stringify(here())); } catch {}
    });
    const type = performance.getEntriesByType('navigation')[0]?.type;
    let saved = history.state?.place;
    if (type === 'reload') try { saved = JSON.parse(sessionStorage.getItem(key)); } catch {}
    // (a loaded page's place stays until it is put back or the reader moves)
    let waiting = (type === 'reload' || type === 'back_forward') && Boolean(saved);
    let timer, written = -Infinity;
    const write = () => {
      clearTimeout(timer);
      if (waiting) return;
      written = performance.now();
      history.replaceState({ ...history.state, place: here() }, '');
    };
    addEventListener('scroll', () => {
      clearTimeout(timer);
      timer = setTimeout(write, Math.max(150, written + 1000 - performance.now()));
    }, { passive: true });
    // (in the capture phase, before near() follows the link; not for a link
    // in the table of contents or a search result, which replace the entry:
    // a held ] clicks one 30 times a second)
    document.addEventListener('click', event => {
      if (event.target.closest?.('a[href]:not(#tex8web-toc a, #tex8web-search a)')) write();
    }, true);
    // A hashchange to an entry with a place for its # is Back or Forward:
    // the entry that a followed link adds has no state yet (HTML, "navigate
    // to a fragment"), and the one it replaces keeps the old # (Safari),
    // though Chrome fires popstate for both.
    // A hashchange that a script dispatches, as the search's, is not
    // trusted. A write still pending at popstate is dropped, as it would
    // take Chrome's scroll to the # for the place.
    addEventListener('popstate', () => clearTimeout(timer));
    addEventListener('hashchange', event => {
      const y = event.isTrusted ? fits(history.state?.place) : null;
      returned = y !== null;
      if (!returned) return;
      const moved = Math.abs(scrollY - y) > 1;
      scrollTo({ top: y, behavior: 'instant' });
      if (moved) kept = scrollY;
    });
    if (!waiting) return;
    const hold = () => {
      const y = fits(saved);
      if (!waiting || y === null || Math.abs(scrollY - y) <= 1) return;
      scrollTo({ top: y, behavior: 'instant' });
      kept = scrollY;
    };
    const move = () => {
      waiting = false;
      removeEventListener('scroll', hold);
    };
    scrolled(move);
    addEventListener('hashchange', move);
    addEventListener('pointerdown', move);
    addEventListener('scroll', hold, { passive: true });
    // (fonts.ready after the load: the fonts may not be requested yet)
    new Promise(done => document.readyState === 'complete' ? done() : addEventListener('load', done, { once: true }))
      .then(() => document.fonts.ready)
      .then(() => requestAnimationFrame(() => {
        hold();
        setTimeout(move, 1000);
      }));
  }

  // A jump: the page's scroll to a place in it, from a followed link, a
  // search result, or the way back (back()). It runs until no scroll event
  // came for 150 ms, or for 400 ms after its start, as a phone's smooth
  // scroll starts up to 180 ms after the tap. A scroll by the reader during
  // a jump ends it where the page is: Chrome's smooth scroll goes on under
  // the wheel and a swipe, and PageDown landed it elsewhere. Its target
  // then leaves the address, so that a reload opens where the reader is.
  // A jump whose scroll has stopped, in the 150 ms before it ends, keeps
  // its target.
  // Back and Forward, which land at once (restore()), are no jump.
  // A jump's marks, its target's highlight (css/tex8web.css) and a followed
  // result's (search()), go at the first click on the page after the jump:
  // the target gets tex8web-seen, which a later jump to it takes away. A
  // followed link also takes away a result's mark.
  function jumps() {
    // moved: the time of the jump's last scroll event
    let jumping = false, timer, moved = null;
    const land = ms => {
      clearTimeout(timer);
      timer = setTimeout(() => { jumping = false; }, ms);
    };
    const jump = () => {
      jumping = true;
      moved = null;
      land(400);
    };
    addEventListener('scroll', () => {
      if (!jumping) return;
      moved = performance.now();
      land(150);
    }, { passive: true });
    // (a link to the target already in the address changes no hash)
    document.addEventListener('click', event => {
      const a = event.target.closest?.('a[href*="#"]');
      if (!a || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
        || !(here(a) || a.getAttribute('href') === '#')) return;
      if (a.hash && a.hash === location.hash) here(a).classList.remove('tex8web-seen');
      CSS.highlights?.delete('tex8web-found');
      jump();
    });
    // (the search's hashchange comes after replaceState, which leaves
    // :target where it was: the target left is seen)
    addEventListener('hashchange', event => {
      if (returned) return;
      document.querySelector(':target')?.classList[event.isTrusted ? 'remove' : 'add']('tex8web-seen');
      jump();
    });
    addEventListener('tex8web-jump', jump);
    scrolled(() => {
      if (!jumping) return;
      clearTimeout(timer);
      jumping = false;
      if (moved !== null && performance.now() - moved > 50) return;
      scrollTo({ top: scrollY, behavior: 'instant' });
      if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
    });
    // (not a click on the controls, in the search, or on a heading's #,
    // which leave the reading where it is)
    document.addEventListener('click', event => {
      if (jumping || event.target.closest?.('.tex8web-controls, #tex8web-search, .tex8web-permalink')) return;
      document.querySelector(':target')?.classList.add('tex8web-seen');
      CSS.highlights?.delete('tex8web-found');
    }, true);
  }

  // The way back: an arrow beside the search button that scrolls back to
  // the place a jump left (jumps()), once. It shows once the jump's scroll
  // has stopped, and only when the jump moved the page more than half a
  // window; a jump to where the reader is offers nothing and keeps the way
  // back already offered. Jumps in a run, each starting within a second of
  // the last one's end, as ] pressed several times, are one jump: the place
  // kept is the one the first left. The arrow goes when its place is in
  // view again. A place is the block on the reading line, a quarter down
  // the window, and its top in the window, so that the way back lands
  // there after a change of width.
  //
  // The return visit takes the same button, with a bookmark. The place
  // where the reader left the page is kept in localStorage when the page is
  // hidden, by the page's address, with the start of its block's text. A
  // reload and Back or Forward keep the place themselves (restore()), so
  // only another visit offers it: if it is more than half a window away,
  // and its block still starts with that text. A visit in which the reader
  // neither scrolled nor jumped keeps the place left before it. A jump
  // away replaces the offer.
  function back() {
    const search = document.querySelector('.tex8web-search-button');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tex8web-control tex8web-back';
    button.hidden = true;
    const icons = {
      back: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 14 4.5 9.5 9 5M4.5 9.5h10a4.75 4.75 0 0 1 0 9.5H11"/></svg>',
      left: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 4.5h8a2 2 0 0 1 2 2V20l-6-4.25L6 20V6.5a2 2 0 0 1 2-2Z"/></svg>'
    };
    button.innerHTML = icons.back;
    search.before(button);
    // (the blocks' tops grow in the document's order, but for notes beside
    // the text, so the first block below the line is found by halving)
    let blocks;
    const all = () => blocks ??= document.querySelectorAll('main :is(h1, h2, h3, h4, h5, h6, p, pre, tr)');
    const spot = () => {
      const list = all(), line = innerHeight / 4;
      let low = 0, high = list.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (list[mid].getBoundingClientRect().bottom > line) high = mid;
        else low = mid + 1;
      }
      const el = list[low];
      return { y: scrollY, el, top: el?.getBoundingClientRect().top };
    };
    const yOf = at => at.el ? scrollY + at.el.getBoundingClientRect().top - at.top : at.y;
    const far = at => Math.abs(scrollY - yOf(at)) >= innerHeight / 2;
    // the section of a place: the last heading above its reading line
    const name = (y, left) => {
      let heading = null;
      for (const h of document.querySelectorAll('main :is(h1, h2, h3, h4, h5, h6)')) {
        if (h.getBoundingClientRect().top + scrollY > y + innerHeight / 4) break;
        heading = h;
      }
      if (!heading) return left ? labels.returnToPlace : labels.backToTop;
      return filled(left ? 'returnTo' : 'backTo', { name: text(heading) });
    };
    // offered: the place, pending until the jump's scroll stops, with the
    // way back offered before it. run: the place the run of jumps left,
    // until a second after its last scroll stopped.
    let offered = null, run = null, quiet;
    const show = () => {
      button.hidden = !offered || offered.pending;
      if (button.hidden) return;
      const left = offered.left === true;
      if (button.classList.contains('tex8web-return') !== left) {
        button.classList.toggle('tex8web-return', left);
        button.innerHTML = left ? icons.left : icons.back;
      }
      button.title = name(yOf(offered.at), left);
      button.setAttribute('aria-label', button.title);
    };
    const settle = () => {
      if (run?.until === Infinity) run.until = performance.now() + 1000;
      if (offered?.pending) offered = far(offered.at) ? { at: offered.at } : offered.before;
      if (offered && !far(offered.at)) offered = null;
      show();
    };
    let moved = false;
    const offer = at => {
      moved = true;
      if (offered?.pending) at = offered.at;
      else if (run && performance.now() < run.until) at = run.at;
      run = { at, until: Infinity };
      offered = { at, pending: true, before: offered?.pending ? offered.before : offered };
      show();
      clearTimeout(quiet);
      quiet = setTimeout(settle, 400);
    };
    addEventListener('scroll', () => {
      clearTimeout(quiet);
      quiet = setTimeout(settle, 150);
    }, { passive: true });
    // (in the capture phase, before the link moves the page: a link in the
    // text or the table of contents, or a search result. A heading's #
    // copies its address and does not move the page.)
    document.addEventListener('click', event => {
      const a = event.target.closest?.('a[href]');
      if (!a || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
        || a.matches('.tex8web-permalink') || !(a.closest('#tex8web-search') || here(a) || a.getAttribute('href') === '#')) return;
      const at = spot();
      setTimeout(() => offer(at));
    }, true);
    button.addEventListener('click', () => {
      const y = yOf(offered.at);
      offered = run = null;
      moved = true;
      show();
      if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
      root.classList.add('tex8web-smooth');
      dispatchEvent(new Event('tex8web-jump'));
      scrollTo({ top: y });
    });

    // the return visit (visibilitychange comes before pagehide, also as
    // the page is left, in Chrome and Safari)
    const key = `tex8web-left ${page(location.href)}`;
    const start = el => el.textContent.trim().slice(0, 40);
    scrolled(() => { moved = true; });
    document.addEventListener('visibilitychange', () => {
      const at = moved && document.hidden && spot();
      if (!at?.el) return;
      try {
        localStorage.setItem(key, JSON.stringify({ i: Array.prototype.indexOf.call(all(), at.el), text: start(at.el), top: at.top }));
      } catch {}
    });
    if (performance.getEntriesByType('navigation')[0]?.type !== 'navigate') return;
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(key)); } catch {}
    if (!kept) return;
    // (once the fonts have given the page its height)
    document.fonts.ready.then(() => requestAnimationFrame(() => {
      const el = all()[kept.i];
      const at = { el, top: kept.top };
      if (!el || start(el) !== kept.text || offered || !far(at)) return;
      offered = { at, left: true };
      show();
    }));
  }

  // The line a quarter down the window, read once the scrolling stops, is
  // put back where it was when the width changes. Scroll anchoring in Chrome
  // and Firefox keeps the top of the block that crosses the window's top,
  // so in a long paragraph the line moves by up to a screen as the
  // paragraph wraps again. Safari has no scroll anchoring. The line is put
  // back after the anchoring, which still keeps the place as fonts and
  // pictures load.
  function anchor() {
    let line, width = innerWidth, timer, resized = false;
    // Firefox has only caretPositionFromPoint. A collapsed range there has
    // a box with height in text, as in Chrome and Safari.
    const caret = (x, y) => {
      if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
      const at = document.caretPositionFromPoint(x, y);
      if (!at) return null;
      const range = document.createRange();
      range.setStart(at.offsetNode, at.offset);
      return range;
    };
    // Between blocks, the caret is put in the nearest text, in Safari as in
    // Chrome. A caret in math has an empty box, so the element at the caret
    // is read instead. The element at the point would be the block around
    // both, as the page's main element when the next block is a display.
    const read = () => {
      resized = false;
      const box = document.body.getBoundingClientRect(), x = (box.left + box.right) / 2, y = innerHeight / 4;
      const range = caret(x, y);
      let at = range, below = y;
      if (!range?.getBoundingClientRect().height) {
        const node = range ? range.startContainer.childNodes[range.startOffset] ?? range.startContainer
          : document.elementFromPoint(x, y);
        at = node instanceof Element ? node : node?.parentElement;
      }
      // A multicols block from the window's top to the line may change its
      // number of columns with the width (css/tex8web.css), and a column
      // after the first then moves below the first. A line in the same
      // column as the block's first line of text at the window's top or
      // below it stays below that first line, so the line is kept. Any
      // other line, in another column or past the block, may move above
      // or far below it, so that first line is kept instead, which stays as
      // far from the text above the block. A text that starts above the top
      // may run on into the next column, so the place is the first
      // character of its first line box at the top or below it, found by a
      // search over the characters' boxes (a point on the line may be under
      // the bar).
      const block = [...document.querySelectorAll('div.tex8web-multicols')].find(block => {
        const box = block.getBoundingClientRect();
        return box.bottom > 0 && box.top < y;
      });
      if (block) {
        const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: text =>
          /\S/.test(text.data) && !text.parentElement.closest('mjx-container')
            ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
        for (let text; (text = walk.nextNode());) {
          const range = document.createRange();
          range.selectNodeContents(text);
          const rows = [...range.getClientRects()];
          const row = rows.findIndex(box => box.height && box.bottom > 0);
          if (row < 0) continue;
          // whether the first character from k on that is not blank is on
          // that line box or a later one, with the range set to it
          const after = k => {
            const i = text.data.slice(k).search(/\S/);
            if (i < 0) return true;
            range.setStart(text, k + i);
            range.setEnd(text, k + i + 1);
            const glyph = range.getBoundingClientRect();
            const across = (glyph.left + glyph.right) / 2, down = (glyph.top + glyph.bottom) / 2;
            return rows.findIndex(part => across >= part.left - 0.5 && across <= part.right + 0.5
              && down >= part.top - 0.5 && down <= part.bottom + 0.5) >= row;
          };
          let low = 0, high = text.length;
          while (low < high) {
            const mid = (low + high) >> 1;
            if (after(mid)) high = mid;
            else low = mid + 1;
          }
          after(low);
          // the block's column at a box's left edge, from its number of
          // columns as laid out on a screen (the pseudo-algorithm of CSS
          // Multi-column Layout), each column with half of the gap on
          // either side, so that a line's start or end is well inside it
          const style = getComputedStyle(block), edges = block.getBoundingClientRect(), gap = parseFloat(style.columnGap);
          const start = edges.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
          const room = edges.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight) - start;
          const n = Math.max(1, Math.min(Number(style.columnCount), Math.floor((room + gap) / (parseFloat(style.columnWidth) + gap))));
          const column = part => Math.floor((part.getBoundingClientRect().left - start + gap / 2) / ((room + gap) / n));
          if (!at || !block.contains(at.startContainer ?? at) || column(at) !== column(range)) {
            at = range;
            below = 0;
          }
          break;
        }
      }
      // The line keeps its distance from a quarter of the window, or from
      // the top for a multicols block's first line, so that a line a
      // quarter down stays a quarter down when a phone is turned.
      if (at) line = { at, fraction: below / innerHeight, top: at.getBoundingClientRect().top - below };
    };
    addEventListener('scroll', () => {
      clearTimeout(timer);
      timer = setTimeout(read, 150);
    }, { passive: true });
    const put = () => {
      scrollBy({ top: line.at.getBoundingClientRect().top - line.fraction * innerHeight - line.top, behavior: 'instant' });
      kept = scrollY;
    };
    // (once: a later placing, as when a note opens, is not a width change)
    reanchor = () => {
      if (!resized) return;
      resized = false;
      put();
    };
    // not when only the height changes, as on iOS when Safari's bars grow
    // or shrink during scrolling
    addEventListener('resize', () => {
      if (innerWidth === width) return;
      width = innerWidth;
      if (!line) return;
      put();
      resized = true;
    });
  }

  // Scrolling to a link's target is smooth once the reader has followed a
  // link (css/tex8web.css), so the return to the reader's place on a reload
  // is not.
  function smooth() {
    document.addEventListener('click', event => {
      if (event.target.closest?.('a[href*="#"]')) root.classList.add('tex8web-smooth');
    });
  }

  // A link to a footnote, a \thanks note, a mark in the text on the way
  // back, or a bibliography entry scrolls the page only as far as it takes
  // to show the target whole, two lines of text from the window's edges,
  // and not at all when the target is all on screen. On a wide screen a
  // footnote is beside its mark, and the jump to the note's top would take
  // the line being read off the screen. A target taller than the window
  // keeps the jump. The link is followed here, so that :target, the
  // history, and hashchange are as for any link; its instant jump is undone
  // before the next frame is drawn, and the shorter scroll is smooth when
  // the page's jumps are (css/tex8web.css).
  function near() {
    // the target's parts to show: the note, the mark, or the entry's label
    // and text (the targets highlighted in css/tex8web.css)
    const parts = el => {
      const note = el.closest('.footnotetext');
      if (note) return [note];
      if (el.matches('.footnote-mark > a, a:has(> .thank-mark)')) return [el];
      const entry = el.closest('.thebibliography dt, .thebibliography dd');
      if (!entry) return null;
      return entry.matches('dt') ? [entry, entry.nextElementSibling] : [entry.previousElementSibling, entry];
    };
    document.addEventListener('click', event => {
      const a = event.target.closest?.('a[href*="#"]');
      if (!a || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const shown = here(a) && parts(target(a));
      if (!shown) return;
      const boxes = shown.map(el => el.getBoundingClientRect());
      const top = Math.min(...boxes.map(box => box.top)), bottom = Math.max(...boxes.map(box => box.bottom));
      if (bottom - top > innerHeight) return;
      // two lines of the text, or less where the window has no room for them
      const probe = document.createElement('div');
      probe.style.cssText = 'position: absolute; height: 2lh';
      document.body.append(probe);
      const margin = Math.min(probe.offsetHeight, (innerHeight - bottom + top) / 2);
      probe.remove();
      const by = top < 0 ? top - margin : bottom > innerHeight ? bottom - innerHeight + margin : 0;
      const y = scrollY;
      event.preventDefault();
      root.style.scrollBehavior = 'auto';
      location.href = a.href;
      scrollTo({ top: y, behavior: 'instant' });
      root.style.removeProperty('scroll-behavior');
      if (by) scrollBy({ top: by });
    });
  }

  // footnotes beside the text (floated there by css/tex8web.css on a wide
  // screen): each with its first line on the baseline of its mark's line,
  // or below the footnote above it, and the first page's footer (text.lua)
  // level with the top of the title block before it. A note's line is the
  // median step between its lines: its computed line height is about 1px
  // short where its words are smaller than its paragraph's text. A note
  // may move down by up to `tolerance` lines. A cluster is a run of notes
  // where each, whole, would push the next down; where one would move
  // further, every note of the cluster is cut to the room from its mark to
  // the next mark, at least `least` lines, and the last to the most of the
  // others. A note is cut after its last line whose text ends within that
  // room, or after its first `least` lines, and is whole if every line
  // fits. On a narrow screen, where each note is after its paragraph, a
  // note `narrowShown` and `narrowHidden` lines tall or more, in its line
  // pitch and rounded, is cut after its last line that ends within
  // `narrowShown` lines, rounded, or after its first line.
  // A cut note has an edge and an ellipsis after its last word shown
  // (css/tex8web.css), and holds a button that opens it in place and
  // pushes the notes below down (the disclosure pattern of WAI-ARIA, as the
  // note's role takes no aria-expanded); a click on the note does the same,
  // and a link to it opens it. Placed again whenever the layout changes
  // (pictures, fonts, the width), first every measure, then every change,
  // as Safari restyles the whole page for a measure after a change. The
  // place of each ellipsis is measured once the notes are cut, in one more
  // pass. css/tex8web.css stops stacking them while tex8web-sidenotes is on
  // the root.
  function sidenotes() {
    const tolerance = 3, least = 3, narrowShown = 5, narrowHidden = 2;
    // an empty box on a line's baseline (css/tex8web.css)
    const probe = () => {
      const span = document.createElement('span');
      span.className = 'tex8web-baseline';
      span.setAttribute('aria-hidden', 'true');
      return span;
    };
    const notes = [...document.querySelectorAll('.tex8web-sidenote')]
      .map(note => {
        if (note.matches('.tex8web-footer')) return { note, mark: note.previousElementSibling ?? note };
        const back = note.querySelector('.footnote-mark a'), mark = back && target(back);
        const first = note.querySelector(':scope > p:first-child');
        if (!mark || !first) return { note, mark };
        const probes = [probe(), probe()];
        mark.before(probes[0]);
        first.prepend(probes[1]);
        return { note, mark, probes };
      })
      .filter(({ mark }) => mark);
    if (!notes.length) return;
    // the boxes of a note's words, with their text nodes, and of its
    // formulas and pictures, from the note's top left
    const boxesOf = note => {
      const box = note.getBoundingClientRect(), range = document.createRange(), boxes = [];
      const add = (r, text) => {
        if (r.width && r.height) boxes.push({ top: r.top - box.top, bottom: r.bottom - box.top, right: r.right - box.left, text });
      };
      const walker = document.createTreeWalker(note, NodeFilter.SHOW_TEXT);
      for (let t; (t = walker.nextNode());) {
        if (!t.data.trim() || t.parentElement.closest('mjx-container, svg, .tex8web-note-toggle')) continue;
        range.selectNodeContents(t);
        for (const r of range.getClientRects()) add(r, t);
      }
      // (a formula's rects, one for each line it is broken across)
      for (const el of note.querySelectorAll('mjx-container, img, svg')) {
        if (!el.parentElement.closest('mjx-container, svg')) for (const r of el.getClientRects()) add(r);
      }
      return boxes;
    };
    // boxes in lines, where their middles are less than half a line apart
    const linesOf = (boxes, line) => {
      const lines = [];
      for (const b of boxes.map(b => ({ ...b, mid: (b.top + b.bottom) / 2 })).sort((a, b) => a.mid - b.mid)) {
        const last = lines.at(-1);
        if (last && b.mid - last.at < line / 2) {
          last.top = Math.min(last.top, b.top);
          last.bottom = Math.max(last.bottom, b.bottom);
        } else lines.push({ at: b.mid, top: b.top, bottom: b.bottom });
      }
      return lines.map(({ top, bottom }) => ({ top, bottom, mid: (top + bottom) / 2 }));
    };
    // the median step between the bottoms of a note's lines of words,
    // without its raised marks; its line height for a note of one line
    const pitch = (boxes, line) => {
      const lines = linesOf(boxes.filter(b => b.text && !b.text.parentElement.closest('sup')), line);
      const steps = lines.slice(1).map((l, i) => l.bottom - lines[i].bottom).sort((a, b) => a - b);
      return steps.length ? steps[steps.length >> 1] : line;
    };
    // n cut between its last line shown and the next, within its cap: its
    // cap becomes its height with the edge, and mid the middle of that
    // line. The first `fewest` lines, `least` beside the text, are shown
    // whole, as their glyph boxes may reach below that many lines' pitch.
    // No cap if every line fits
    const cutLines = (n, fewest = least) => {
      const lines = linesOf(n.boxes, n.line);
      let k = 1;
      while (k < lines.length && (k < fewest || lines[k].bottom <= n.cap)) k++;
      if (k === lines.length) {
        n.cap = 0;
        return;
      }
      const [shown, next] = [lines[k - 1], lines[k]];
      // (no lower than half a line's leading below the last line shown:
      // the float for the ellipsis may move that line's last words to a
      // line of their own, above a display that follows)
      const between = shown.bottom <= next.top
        ? Math.min((shown.bottom + next.top) / 2, shown.bottom + Math.max(0, n.line - (shown.bottom - shown.top)) / 2)
        : (shown.mid + next.mid) / 2;
      n.cap = Math.max(shown.bottom, Math.min(n.cap, between)) + n.edge;
      n.mid = shown.mid;
    };
    // the ellipsis of a cut note: after the rightmost word or formula of
    // its last line shown, at the word's top, in its size. Measured with
    // the floats that keep room for it in place, which may move that
    // line's last words to the next line. Its left is from the padding
    // box, inside a narrow note's side bar
    const ellipsis = n => {
      let right = 0, word = null;
      for (const b of boxesOf(n.note)) {
        if (Math.abs((b.top + b.bottom) / 2 - n.mid) >= n.line / 2) continue;
        right = Math.max(right, b.right);
        if (b.text && b.right >= (word?.right ?? 0)) word = b;
      }
      return { end: `${right - n.note.clientLeft}px`, 'end-top': `${word ? word.top : n.mid - n.line / 2}px`,
        'end-height': `${word ? word.bottom - word.top : n.line}px`,
        'end-size': getComputedStyle(word ? word.text.parentElement : n.note).fontSize };
    };
    const names = ['room', 'cap', 'mid', 'end', 'end-top', 'end-height', 'end-size'];
    // the notes beside the text, with their measures, by note, and the cut
    // ones open
    let laid = [], byNote = new Map();
    const opened = new Set();
    const write = () => {
      let below = -Infinity;
      for (const n of laid) {
        n.top = Math.max(n.mark, below);
        below = n.top + (n.cap && !opened.has(n.note) ? n.cap : n.full) + n.space;
      }
      const unmeasured = [];
      notes.forEach(({ note }) => {
        const n = byNote.get(note), cut = n?.cap && !opened.has(note);
        let button = note.querySelector(':scope > .tex8web-note-toggle');
        if (!n?.cap) {
          button?.remove();
          button = null;
          if (!n) return;
        } else if (!button) {
          button = document.createElement('button');
          button.type = 'button';
          button.className = 'tex8web-note-toggle';
          button.setAttribute('aria-label', labels.wholeNote);
          button.setAttribute('aria-controls', noteId(note));
          note.append(button);
        }
        button?.setAttribute('aria-expanded', String(!cut));
        if (!n.narrow) note.style.top = `${n.top - n.at}px`;
        note.classList.toggle('tex8web-clipped', Boolean(cut));
        if (cut) {
          note.style.setProperty('--tex8web-sidenote-cap', `${n.cap}px`);
          note.style.setProperty('--tex8web-sidenote-mid', `${n.mid}px`);
          if (!n.end) unmeasured.push(n);
        } else note.style.removeProperty('--tex8web-sidenote-cap');
        // (the page ends below the last note and its space)
        if (n === laid.at(-1) && n.top > n.at) note.style.setProperty('--tex8web-sidenote-room', `${n.top - n.at}px`);
        else note.style.removeProperty('--tex8web-sidenote-room');
      });
      for (const n of unmeasured) n.end = ellipsis(n);
      for (const n of unmeasured) {
        for (const [name, value] of Object.entries(n.end)) n.note.style.setProperty(`--tex8web-sidenote-${name}`, value);
      }
    };
    const place = () => {
      for (const { note } of notes) {
        note.style.top = '';
        for (const name of names) note.style.removeProperty(`--tex8web-sidenote-${name}`);
        note.classList.remove('tex8web-clipped');
      }
      const narrow = [];
      laid = notes.flatMap(({ note, mark, probes }) => {
        const style = getComputedStyle(note), lineHeight = parseFloat(getComputedStyle(note.querySelector('p') ?? note).lineHeight);
        const tall = step => note.offsetHeight >= (narrowShown + narrowHidden - 0.5) * step;
        // (a narrow note too short to cut, by its line height, is not
        // measured)
        if (style.float === 'none' && !tall(lineHeight)) return [];
        const boxes = boxesOf(note), line = pitch(boxes, lineHeight);
        // (a cut note's padding and border below its text)
        const edge = parseFloat(style.getPropertyValue('--tex8web-sidenote-padding')) + parseFloat(style.getPropertyValue('--tex8web-sidenote-border'));
        if (style.float === 'none') {
          if (tall(line)) narrow.push({ note, narrow: true, boxes, edge, line, cap: parseFloat(style.paddingTop) + (narrowShown + 0.5) * line });
          return [];
        }
        const box = note.getBoundingClientRect();
        // (where the note's top goes for its first baseline to be level
        // with its mark's line's)
        const level = probes ? probes[0].getBoundingClientRect().top - probes[1].getBoundingClientRect().top + box.top
          : mark.getBoundingClientRect().top;
        return [{ note, at: box.top, mark: level, full: box.height, space: parseFloat(style.marginBottom), boxes, edge, line }];
      });
      byNote = new Map([...laid, ...narrow].map(n => [n.note, n]));
      let below = -Infinity, cluster = [];
      const clusters = [cluster];
      for (const n of laid) {
        if (below <= n.mark && cluster.length) clusters.push(cluster = []);
        n.top = Math.max(n.mark, below);
        below = n.top + n.full + n.space;
        cluster.push(n);
      }
      for (const c of clusters) {
        const cut = !c.every(n => n.top - n.mark <= tolerance * n.line);
        c.forEach((n, i) => {
          n.cap = cut && i < c.length - 1 ? Math.max(least * n.line, c[i + 1].mark - n.mark - n.space) : 0;
        });
        if (cut) c.at(-1).cap = Math.max(...c.map(n => n.cap));
        for (const n of c) if (n.full <= n.cap) n.cap = 0;
      }
      for (const n of laid) if (n.cap) cutLines(n);
      for (const n of narrow) cutLines(n, 1);
      for (const note of opened) if (!byNote.get(note)?.cap) opened.delete(note);
      write();
      reanchor();
    };
    root.classList.add('tex8web-sidenotes');
    new ResizeObserver(place).observe(document.body);
    document.fonts.addEventListener('loadingdone', place);
    const open = note => {
      opened.add(note);
      write();
    };
    // Closing a note can leave the page's end above the window's bottom,
    // and Chrome then scrolls the page up under the reader. The page keeps
    // its height until the reader scrolls up to where its end is in view,
    // or the window is resized.
    let held = null;
    const release = () => {
      held = null;
      root.style.removeProperty('min-height');
    };
    // When a narrow note is closed with its top above the window, the text
    // after it moves up by the height the note loses, so the page is
    // scrolled up as far.
    const close = note => {
      const y = scrollY, height = root.scrollHeight, before = note.getBoundingClientRect();
      release();
      opened.delete(note);
      write();
      if (byNote.get(note)?.narrow && before.top < 0) {
        scrollBy({ top: note.getBoundingClientRect().bottom - before.bottom, behavior: 'instant' });
        return;
      }
      const end = root.scrollHeight;
      if (end >= y + innerHeight) return;
      root.style.minHeight = `${height}px`;
      held = end;
      scrollTo({ top: y, behavior: 'instant' });
    };
    addEventListener('scroll', () => {
      if (held !== null && scrollY + innerHeight <= held) release();
    }, { passive: true });
    addEventListener('resize', () => {
      if (held !== null) release();
    });
    // a click on a cut note, or Enter or Space on its button, opens or
    // closes it; a click on a link, a picture, or another control in it
    // acts on that, and a drag selects text. A click closes an opened note
    // only after the time a double click takes, unless a second click
    // comes, as a double click selects a word. (A drag is told by the
    // pointer's path, not the selection: a click on a word a double click
    // selected keeps it)
    let pressed = [0, 0], closing;
    document.addEventListener('pointerdown', event => {
      pressed = [event.clientX, event.clientY];
    });
    document.addEventListener('click', event => {
      const note = event.target.closest?.('.tex8web-sidenote'), toggle = note?.querySelector(':scope > .tex8web-note-toggle');
      const control = toggle && event.target.closest('a[href], button, input, select, textarea, summary, label, [tabindex], [role="button"]');
      if (event.detail > 1) clearTimeout(closing);
      if (!toggle || (control && control !== toggle && note.contains(control)) || event.detail > 1
          || (event.detail && Math.hypot(event.clientX - pressed[0], event.clientY - pressed[1]) > 4)) return;
      if (!opened.has(note)) open(note);
      else if (event.detail) closing = setTimeout(() => close(note), 300);
      else close(note);
    });
    // a link followed to a cut note, as its mark, opens it, before the
    // scroll to it (near(), registered after this)
    document.addEventListener('click', event => {
      const a = event.target.closest?.('a[href*="#"]');
      if (!a || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const note = here(a) && target(a).closest('.tex8web-clipped');
      if (note && !note.contains(a)) open(note);
    });
    // a link reached with Tab in the hidden part of a cut note opens it
    document.addEventListener('focusin', event => {
      const note = event.target.closest?.('.tex8web-clipped');
      if (!note || event.target.matches('.tex8web-note-toggle')
          || event.target.getBoundingClientRect().bottom <= note.getBoundingClientRect().bottom) return;
      open(note);
    });
  }

  // An inline formula whose parts scroll (mjx-wide-part, tex8web.js) is a
  // stop for the keyboard (fade, below), and so is a link with such a
  // formula, as an entry of the table of contents. The parts are in the
  // formula's hidden output, which the arrow keys do not reach, so they
  // scroll the parts here, and a formula in a link that scrolls whole
  // (tex8web-wide). An arrow with a modifier, as Alt+Left for Back or
  // Shift+Right for a selection, is left to the browser.
  const wideBoxes = 'mjx-wide-part, mjx-container[tex8web-wide]';
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const step = {ArrowLeft: -40, ArrowRight: 40}[event.key];
    const target = step && event.target.closest?.('mjx-container[tabindex], a[href]');
    const parts = target ? target.querySelectorAll(target.localName === 'a' ? wideBoxes : 'mjx-wide-part') : [];
    if (!parts.length) return;
    event.preventDefault();
    for (const part of parts) part.scrollBy({left: step});
  });
  // In a page typeset in the browser, with the speech turned on in
  // MathJax's menu, MathJax's explorer takes the arrow keys on a formula,
  // to select its pieces in turn, and stops the event above. After each
  // key, each part that scrolls shows what is selected in it, from its
  // start when it is wider than the part. The explorer marks a selected
  // piece with a class, or with an attribute when it draws a box around it.
  document.addEventListener('keydown', event => {
    const math = event.target.closest?.('mjx-container.mjx-explorer-active');
    if (!math?.querySelector('mjx-wide-part')) return;
    setTimeout(() => {
      for (const part of math.querySelectorAll('mjx-wide-part')) {
        const chosen = [...part.querySelectorAll('.mjx-selected, [data-sre-enclosed]')].map(el => el.getBoundingClientRect());
        if (!chosen.length) continue;
        const box = part.getBoundingClientRect();
        const left = Math.min(...chosen.map(r => r.left)), right = Math.max(...chosen.map(r => r.right));
        if (left < box.left) part.scrollLeft -= box.left - left;
        else if (right > box.right) part.scrollLeft += Math.min(right - box.right, left - box.left);
      }
    });
  }, true);

  // What scrolls sideways fades out at each edge with more hidden past it
  // (css/tex8web.css). Each such element is marked with how much is hidden
  // on each side. The marks are updated when the layout changes, and by a
  // scroll listener on each element, so scrolling the page runs none of
  // these listeners.
  const scrolling = 'mjx-container[display], mjx-container[tex8web-wide], mjx-wide-part, div.tabular, div.longtable, div.supertabular, pre, div.alltt, div.verbatiminput, div.listing, div.listinginput, div.verbatimtabinput, .tex8web-boxed-listing > code';
  const listening = new WeakSet(), stops = new WeakSet();
  function fade(elements) {
    // All measured, then all marked: a mark between two measures would make
    // the second restyle the page, a third of a second on a phone for a long
    // page's displays.
    const hidden = elements.map(element => {
      const width = element.scrollWidth - element.clientWidth;
      return width > 0 ? [width, element.scrollLeft] : null;
    });
    elements.forEach((element, i) => {
      element.classList.toggle('tex8web-scrolls', Boolean(hidden[i]));
      if (!hidden[i]) return;
      const [width, left] = hidden[i];
      element.style.setProperty('--tex8web-hidden-left', `${left}px`);
      element.style.setProperty('--tex8web-hidden-right', `${width - left}px`);
      if (listening.has(element)) return;
      listening.add(element);
      element.addEventListener('scroll', () => fade([element]), { passive: true });
    });
    // A formula is a stop for the keyboard only while a part of it
    // scrolls. MathJax's menu, in a page typeset in the browser, makes each
    // formula a stop already, and that stop is kept. A copy in the bar's
    // button, a search result's link, or a card is not a stop (settled),
    // and nor is a formula in a link, which is the stop: a stop in a link
    // takes Enter from it. Chrome makes a box that scrolls a stop when
    // nothing in it is one, and so a formula in a link that scrolls whole
    // is marked as none.
    for (const element of elements) {
      if (element.matches('mjx-container[tex8web-wide]:not([tabindex])') && element.closest('a[href]')) element.tabIndex = -1;
    }
    const formulas = new Set(elements.filter(element => element.localName === 'mjx-wide-part')
      .map(part => part.closest('mjx-container'))
      .filter(math => !math.closest('.tex8web-where, .tex8web-search-results, .tex8web-preview, a[href]')));
    for (const math of formulas) {
      const scrolls = Boolean(math.querySelector('mjx-wide-part.tex8web-scrolls'));
      if (scrolls && !math.hasAttribute('tabindex')) {
        math.tabIndex = 0;
        stops.add(math);
      } else if (!scrolls && stops.has(math)) {
        math.removeAttribute('tabindex');
        stops.delete(math);
      }
    }
  }

  function edges() {
    // queried each time: MathJax in the browser makes the math's containers
    // later, as ui/lazy brings the math into view
    const all = () => fade([...document.querySelectorAll(scrolling)]);
    new ResizeObserver(all).observe(document.body);
    // late fonts change the math's width, but not always the page's size
    document.fonts.addEventListener('loadingdone', all);
  }

  // the table of contents: the entry of the section being read (the last
  // heading above a line, or the heading a link led to) is marked, and its
  // section's subsections shown. Above the first heading, no entry is
  // marked. On a narrow screen, the marked entry is copied into the bar
  // (css/tex8web.css). The drawer closes when a link is followed. A
  // chevron after each section with subsections shows or hides them with a
  // slide. Sections the reader opens stay open. The section being read
  // opens on reaching it and closes on leaving it.
  function contents() {
    const toc = document.getElementById('tex8web-toc');
    if (!toc) return;
    const entries = [...toc.querySelectorAll('a[href^="#"]')]
      .map(a => ({ a, heading: target(a) }))
      .filter(entry => entry.heading);
    if (!entries.length) return;
    const where = document.querySelector('.tex8web-where');
    const isSection = el => el.matches('.sectionToc, .likesectionToc, .chapterToc, .likechapterToc, .appendixToc, .partToc, .likepartToc');
    const motion = matchMedia('(prefers-reduced-motion: no-preference)');
    // tex4ht's entries are siblings, between <br />s: a section's, then its
    // subsections'
    const under = section => {
      const rows = [];
      for (let el = section.nextElementSibling; el && !isSection(el); el = el.nextElementSibling) {
        if (el.matches('span')) rows.push(el);
      }
      return rows;
    };
    // A section's subsections shown or hidden at once. The function returned
    // slides them from their former state, so that the layout at its end
    // can be measured first.
    // (shutRows: the rows last closed, whose closing slide hides them at its
    // end. A slide's finish event is queued, and cancelling the slide does
    // not take it back: [ and ] in a burst opened a section again before
    // its closing slide's event, which then hid its rows.)
    const shutRows = new WeakSet();
    const show = (section, open) => {
      const rows = under(section);
      section.querySelector('.tex8web-toc-more')?.setAttribute('aria-expanded', open);
      // the first entries, subsections before any section, are shown by the
      // class on each entry
      if (!isSection(section)) section.classList.toggle('tex8web-open', open);
      for (const row of rows) {
        row.getAnimations().forEach(animation => animation.cancel());
        shutRows[open ? 'delete' : 'add'](row);
        row.classList.toggle('tex8web-open', open);
      }
      return duration => slide(rows, open, duration);
    };
    // each row clipped to its box as it grows, with clip-path, which animates
    const slide = (rows, open, duration = faded() / 2) => {
      rows.forEach(row => row.classList.add('tex8web-open'));
      for (const row of rows) {
        const top = getComputedStyle(row).paddingTop;
        const shut = { height: '0px', paddingTop: '0px', clipPath: 'inset(0)' };
        const full = { height: `${row.getBoundingClientRect().height - parseFloat(top)}px`, paddingTop: top, clipPath: 'inset(0)' };
        const animation = row.animate(open ? [shut, full] : [full, shut], { duration, easing: 'ease', fill: 'forwards' });
        animation.onfinish = () => {
          if (shutRows.has(row)) row.classList.remove('tex8web-open');
          animation.cancel();
        };
      }
    };
    for (const section of toc.querySelectorAll('.tableofcontents > span')) {
      if (!isSection(section) || !under(section).length) continue;
      const link = section.querySelector('a');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tex8web-toc-more';
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-label', filled('subsectionsOf', { name: link ? entryText(link) : section.textContent.trim() }));
      section.append(button);
    }
    // sections the reader opened
    const kept = new Set();
    // followed: the entry a link led to, kept until the reader scrolls or
    // its heading, once seen, leaves the screen
    let current, opened, followed, seen;
    // aimed: the target of a link followed, until the scrolling stops (aim()),
    // or the root for a link to the page's top, such as the title's;
    // down: the page scrolls down to it
    let aimed, down;
    // The bar's text stays as it is while the bar is out of view on a
    // narrow screen, so that it does not change as the bar slides away. It
    // is written again as the bar comes back: the class changes in a scroll
    // event, and the observer runs before the next frame is drawn. A bar
    // with keyboard focus stays in view (css/tex8web.css).
    const controls = where?.closest('.tex8web-controls');
    let stale = false;
    const name = () => {
      if (!where) return;
      stale = controls.classList.contains('tex8web-away') && !controls.querySelector(':focus-visible');
      if (stale) return;
      where.hidden = !current;
      if (current) where.replaceChildren(entryShown(current.a));
    };
    if (where) {
      const shown = () => { if (stale) name(); };
      new MutationObserver(shown).observe(controls, { attributeFilter: ['class'] });
      controls.addEventListener('focusin', shown);
    }
    // the layout, read once and on each resize: layout() in update(), after
    // its changes, would restyle the whole page
    let wide = layout() === 'wide';
    addEventListener('resize', () => { wide = layout() === 'wide'; });
    // Under the open drawer, a transparent cover above the bar takes the
    // pointer, so that the bar and the text do not show their hover under
    // the dim (on a narrow screen only: css/tex8web.css). A popover's
    // ::backdrop takes no pointer events, and inert on <main> restyles the
    // whole page (25 ms on a long page in Chrome on a laptop). The cover is
    // no popover, as Chrome throws on a popover shown during another's
    // beforetoggle, and one shown after the drawer is would be above it.
    const cover = document.createElement('div');
    cover.className = 'tex8web-toc-cover';
    cover.hidden = true;
    toc.after(cover);
    toc.addEventListener('beforetoggle', event => { cover.hidden = event.newState !== 'open'; });
    keepStill([toc, cover], () => !wide && toc.matches(':popover-open'));
    // an entry's row, and its section's: for subsections before the first
    // section, the first entry
    const rowOf = a => a.closest('.tableofcontents > span');
    const sectionOf = a => {
      let section = rowOf(a);
      while (section.previousElementSibling && !isSection(section)) section = section.previousElementSibling;
      return section;
    };
    // the first entry's row when it is not a section: its rows and those of
    // the entries after it, up to the first section, are shown while no
    // entry is marked
    let lead = sectionOf(entries[0].a);
    if (isSection(lead)) lead = null;
    // clock: the motion of place(), whose progress the box's scrolling
    // follows. again: place() is called again when it ends. still: no
    // motion before the reader's first input, as the page loads and is
    // scrolled back to the reader's place. browsed: the section of the
    // marked entry when the reader last scrolled the box or followed a link
    // in it. atTop: the page is at its top or above its first heading's
    // line (update()).
    let clock, frame, again, still = true, browsed, atTop = true;
    for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
      addEventListener(type, () => { still = false; }, { capture: true, passive: true, once: true });
    }
    // The current entry's section is opened and the others closed, except
    // those the reader opened. While a link scrolls the page, the sections
    // are the link's target's, so they change only once: the section of the
    // target's entry, or of the last entry before the target. The box is
    // then scrolled to show the section's entry, its open subsections, and
    // the entry, or the entry alone if they do not fit. Within those
    // bounds, the entry stays where it is between a fifth and three fifths
    // of the way down, and is brought to a third from outside them. The box
    // moves only as those bounds require while a link scrolls the page. It
    // does so too after the reader scrolls the box or follows a link in it,
    // until the entry leaves its section or the box. At the page's top, the
    // box is at its top. The scroll is measured with the sections as they end,
    // and follows the rows' slides at their progress, so that the entries
    // in view move with them. A change while one moves waits for its end.
    const place = now => {
      if (clock && !now) {
        again = true;
        return;
      }
      const entry = !aimed ? current : entries.findLast(entry => entry.heading === aimed
        || entry.heading.compareDocumentPosition(aimed) & Node.DOCUMENT_POSITION_FOLLOWING);
      const section = entry ? sectionOf(entry.a) : lead, from = toc.scrollTop, slides = [];
      if (section !== opened) {
        if (opened && !kept.has(opened)) slides.push(show(opened, false));
        if (section && !kept.has(section)) slides.push(show(section, true));
        opened = section;
      }
      // Nothing to scroll in the hidden column or the closed drawer, which
      // are not drawn. Their entries' boxes would lay out the whole page.
      if (wide ? root.classList.contains('tex8web-toc-hidden') : !toc.matches(':popover-open')) return;
      if (!(section ?? toc.querySelector('.tableofcontents')).getClientRects().length) return;
      cancelAnimationFrame(frame);
      const edge = parseFloat(getComputedStyle(toc).scrollPaddingTop);
      const origin = toc.getBoundingClientRect().top + toc.clientTop - toc.scrollTop;
      const span = el => {
        const box = el.getBoundingClientRect();
        return [box.top - origin - edge, box.bottom - origin + edge - toc.clientHeight];
      };
      // (no entry marked: the box at its top)
      let to = 0;
      if (entry) {
        const shown = under(section).filter(row => row.getClientRects().length);
        const [top] = span(section), [, bottom] = span(shown.at(-1) ?? section);
        const row = rowOf(entry.a).getClientRects().length ? rowOf(entry.a) : section, [first, last] = span(row);
        // the entry's top in the box, and the box's height
        const box = row.getBoundingClientRect(), at = box.top - origin - from, high = toc.clientHeight;
        // (kept while a link scrolls the page: its entry may be out of view
        // only as the section above it closes, and the box shows it below)
        if (now || (!aimed && (at < edge || at + box.height > high - edge)) || section !== browsed) browsed = null;
        const want = browsed || aimed || (at >= high / 5 && at <= 3 * high / 5) ? from : from + at - high / 3;
        // (a section taller than the box keeps its entry in view until the
        // marked entry is three fifths of the box down it, so that the box
        // does not move at each of its headings)
        to = atTop && !aimed && !followed ? Math.max(0, last)
          : bottom <= top ? Math.min(top, Math.max(want, bottom))
          : Math.min(first, Math.max(last, from + at - top <= 3 * high / 5 ? Math.min(want, top) : want));
      }
      to = Math.max(0, Math.min(to, toc.scrollHeight - toc.clientHeight));
      if (!slides.length && Math.abs(to - from) < 2) to = from;
      const moving = !now && !still && motion.matches && !toc.classList.contains('tex8web-toc-all');
      // longer for longer moves, so that they read as one motion
      const duration = faded() / 2 * Math.min(2, Math.max(1.25, Math.abs(to - from) / 100));
      if (moving) slides.forEach(slide => slide(duration));
      toc.scrollTop = moving ? from : to;
      if (!moving || (!slides.length && to === from)) return;
      // (the motion's own clock in its frames: clock is cleared as it
      // finishes, before the frame callbacks)
      const tick = clock = new Animation(new KeyframeEffect(null, null, { duration, easing: 'ease', fill: 'forwards' }));
      tick.play();
      const step = () => {
        toc.scrollTop = from + (to - from) * tick.effect.getComputedTiming().progress;
        if (tick.playState !== 'finished') frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
      tick.finished.then(() => {
        clock = null;
        if (again) {
          again = false;
          place();
        }
      });
    };
    // the reader scrolling the box stops its scrolling, and the box holds
    // still while the entry stays in its section (place()); changes still
    // wait for the slides' end
    for (const type of ['wheel', 'touchstart', 'keydown']) {
      toc.addEventListener(type, () => {
        cancelAnimationFrame(frame);
        browsed = current && sectionOf(current.a);
      }, { passive: true });
    }
    const update = () => {
      // The line is a quarter down the screen, and moves to the bottom over
      // the last screen of scrolling, or over all of it if shorter, so that
      // each heading crosses it, the last at the end.
      const max = root.scrollHeight - innerHeight, ramp = Math.min(max, innerHeight);
      const line = innerHeight / 4 + (ramp > 0 ? 0.75 * innerHeight * Math.max(0, scrollY - max + ramp) / ramp : 0);
      if (followed) {
        const box = followed.heading.getBoundingClientRect();
        if (box.bottom > 0 && box.top < innerHeight) seen = true;
        else if (seen) followed = null;
      }
      let reading = entries[0];
      for (const entry of entries) {
        if (entry.heading.getBoundingClientRect().top > line) break;
        reading = entry;
        // not past the entry the page scrolls down to, which it would
        // otherwise leave for once the scrolling stops
        if (down && entry.heading === aimed) break;
      }
      const before = reading.heading.getBoundingClientRect().top > line;
      reading = followed || (before ? null : reading);
      // (the box goes to its top as the page reaches its top, once, so that
      // Safari's bounce there moves nothing)
      const above = scrollY <= 0 || before;
      if (reading === current) {
        if (above !== atTop) {
          atTop = above;
          place();
        }
        return;
      }
      atTop = above;
      current?.a.removeAttribute('aria-current');
      current = reading;
      current?.a.setAttribute('aria-current', 'location');
      name();
      toc.querySelector('.tex8web-reading')?.classList.remove('tex8web-reading');
      if (current) sectionOf(current.a).classList.add('tex8web-reading');
      place();
    };
    // A followed link: the entries track the page as it scrolls there, and
    // the link's entry is marked once the scrolling stops, as a heading on
    // the last screen may never reach the line. Links followed faster than
    // their scrolls, as [ and ] pressed in a burst, may leave the page short
    // of the last one's target: the page then goes on to a heading of the
    // table of contents, or to the top (retry), twice at most, with an
    // instant scroll. Chrome may skip the scroll to the top for a # that
    // comes as a smooth scroll ends, and a smooth scroll begun during
    // another may end off its target by the distance between two earlier
    // targets. A target the page did not reach is not marked.
    let pending = false, timer, tries = 0, retry = null;
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (aimed && aimed === retry) {
          const top = aimed.getBoundingClientRect().top, room = parseFloat(getComputedStyle(aimed).scrollMarginTop) || 0;
          const end = scrollY >= root.scrollHeight - innerHeight - 1;
          if (Math.abs(top - room) > 4 && !(end && top > room) && tries < 2) {
            tries++;
            dispatchEvent(new Event('tex8web-jump'));
            aimed.scrollIntoView({ block: 'start', behavior: 'instant' });
            wait();
            return;
          }
        }
        const box = aimed !== root && aimed?.getBoundingClientRect();
        if (!box || (box.bottom > 0 && box.top < innerHeight)) follow(aimed);
        else update();
        aimed = null;
        place();
      }, 150);
    };
    const aim = heading => {
      tries = 0;
      followed = null;
      aimed = heading;
      down = heading?.getBoundingClientRect().top > 0;
      update();
      place();
      wait();
    };
    const soon = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; update(); });
    };
    addEventListener('scroll', () => {
      if (aimed) wait();
      soon();
    }, { passive: true });
    const follow = heading => {
      followed = entries.find(entry => entry.heading === heading);
      seen = false;
      update();
    };
    // the heading in the address, where a hash typed by the reader may not
    // decode
    const hashed = () => {
      try {
        return target(location);
      } catch { return null; }
    };
    update();
    // A page loaded with a hash: its heading, if it is on screen once the
    // page is scrolled to it, or back to the reader's place on a reload
    // (bar())
    const loaded = () => requestAnimationFrame(() => requestAnimationFrame(() => {
      const box = hashed()?.getBoundingClientRect();
      if (box && box.bottom > 0 && box.top < innerHeight) follow(hashed());
    }));
    if (document.readyState === 'complete') loaded();
    else addEventListener('load', loaded);
    // (not the empty hash a link to the page's top leaves)
    addEventListener('hashchange', () => {
      if (returned) release();
      else if (location.hash || aimed !== root) aim(hashed());
    });
    // also a link to the heading already in the address, which changes no
    // hash; not one a preview card's first tap kept from being followed.
    // A link in the table of contents replaces the page's entry in history,
    // as a search result does (search()), so that Back leaves the page.
    document.addEventListener('click', event => {
      const a = event.target.closest?.('a[href*="#"]');
      retry = null;
      if (!a || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const heading = a.getAttribute('href') === '#' ? root : here(a);
      if (!heading) return;
      if (toc.contains(a)) retry = heading;
      // the box held where the reader clicked in it (place())
      const entry = toc.contains(a) && entries.find(entry => entry.heading === heading);
      browsed = entry ? sectionOf(entry.a) : null;
      aim(heading);
      if (toc.contains(a)) {
        event.preventDefault();
        location.replace(a.href);
      }
    });
    // [ and ] follow the entry before or after the one being read, as a
    // click on it does; in the middle of a section, [ goes to its start
    addEventListener('keydown', event => {
      const step = { '[': -1, ']': 1 }[event.key];
      if (!step || shortcut(event) || event.defaultPrevented || typing(event.target)
        || document.querySelector('.tex8web-viewer:popover-open')) return;
      let at = !aimed ? entries.indexOf(current) : entries.findLastIndex(entry => entry.heading === aimed
        || entry.heading.compareDocumentPosition(aimed) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (step < 0 && !aimed && current?.heading.getBoundingClientRect().top < 0) at++;
      // [ at the first heading or above it goes to the page's top, as the
      // document's title in the table of contents does
      if (at + step < 0 && aimed !== root && scrollY > 0) {
        const top = Object.assign(document.createElement('a'), { href: '#', hidden: true });
        toc.append(top);
        top.click();
        top.remove();
        return;
      }
      entries[at + step]?.a.click();
    });
    const release = () => {
      if (!aimed && !followed) return;
      aimed = followed = null;
      clearTimeout(timer);
      update();
      place();
    };
    scrolled(release);
    // a change of width during a link's scroll ends it where the page is,
    // as the reader's scrolling does
    let width = innerWidth;
    addEventListener('resize', () => {
      if (innerWidth !== width && aimed) release();
      width = innerWidth;
    });
    // MathJax in the browser typesets an entry's math after the bar's copy
    // is made, and an entry in the closed drawer only when the drawer opens
    if (where) {
      new MutationObserver(name)
        .observe(toc.querySelector('.tableofcontents'), { childList: true, subtree: true });
    }
    toc.addEventListener('click', event => {
      const button = event.target.closest('.tex8web-toc-more');
      if (button) {
        const open = button.getAttribute('aria-expanded') !== 'true';
        kept[open ? 'add' : 'delete'](button.parentElement);
        const slides = show(button.parentElement, open);
        if (motion.matches) slides();
      }
      if (event.target.closest('a') && toc.matches(':popover-open')) toc.hidePopover();
    });
    // Every entry is shown, without chevrons, when all entries fit in the
    // column or drawer without scrolling (css/tex8web.css). Measured with all
    // entries shown, so the result does not depend on what is open. The box
    // is measured at its height with a phone's URL bar shown: the box grows
    // as the URL bar hides during scrolling, which must not change what is
    // shown. Measured again when fonts arrive and when MathJax in the
    // browser typesets the entries, which changes their heights but not the
    // box's.
    const list = toc.querySelector('.tableofcontents');
    const fit = () => {
      const top = toc.scrollTop;
      toc.classList.add('tex8web-toc-all');
      toc.style.marginBottom = 'calc(100dvh - 100svh)';
      // (the space after the last entry may be hidden)
      const fits = toc.scrollHeight - parseFloat(getComputedStyle(toc).paddingBottom) <= toc.clientHeight;
      toc.style.marginBottom = '';
      toc.classList.toggle('tex8web-toc-all', fits);
      toc.scrollTop = top;
    };
    document.fonts.addEventListener('loadingdone', fit);
    // Fonts, pictures, and math that arrive after the first update() move
    // the headings without a scroll.
    new ResizeObserver(soon).observe(document.body);
    // The hidden column is not scrolled either, so its entry is scrolled to
    // when the column is shown, or when the window is widened while the
    // drawer is closed: the box's height then grows from 0.
    let height = 0;
    new ResizeObserver(([entry]) => {
      fit();
      if (!height && entry.contentRect.height) place(true);
      height = entry.contentRect.height;
    }).observe(toc);
    new MutationObserver(fit).observe(list, { childList: true, subtree: true });
    // the fades at the box's ends (css/tex8web.css): how much of the entries
    // is hidden above and below the box, its padding aside. The padding is
    // read when the box or the entries change size, not on each scroll.
    let pad = [0, 0];
    const ends = () => {
      const below = toc.scrollHeight - toc.clientHeight - toc.scrollTop;
      toc.style.setProperty('--tex8web-hidden-top', `${Math.max(0, toc.scrollTop - pad[0])}px`);
      toc.style.setProperty('--tex8web-hidden-bottom', `${Math.max(0, below - pad[1])}px`);
      // whether entries are hidden past the box's end, its padding aside,
      // as in fit() (css/tex8web.css)
      toc.classList.toggle('tex8web-toc-scrolls', toc.scrollHeight - pad[1] > toc.clientHeight);
    };
    toc.addEventListener('scroll', ends, { passive: true });
    // The math that scrolls in the entries (edges()) is measured here too:
    // the drawer's opening and a section's entries shown do not resize the
    // body.
    const sized = new ResizeObserver(() => {
      fade([...toc.querySelectorAll(scrolling)]);
      const style = getComputedStyle(toc);
      pad = [parseFloat(style.paddingTop), parseFloat(style.paddingBottom)];
      ends();
    });
    sized.observe(toc);
    sized.observe(list);
    // The closed drawer is not scrolled (update()), so its entry is scrolled
    // to as it opens, in the frame before it is first drawn. A microtask
    // after beforetoggle runs while the drawer is still closed when the
    // button opens it, and Chrome dispatches toggle a frame late. Whether
    // all entries fit is measured first: the closed drawer's empty box fits
    // them all, and the ResizeObserver measures the open drawer only after
    // the frame's callbacks.
    // A class keeps a closing drawer drawn until it has slid out
    // (css/tex8web.css says why a transition of display does not). The
    // drawer closed while it opens cancels the opening's transition as
    // the closing's starts, so the class stays while a transition runs.
    toc.addEventListener('beforetoggle', event => {
      if (event.newState === 'open') requestAnimationFrame(() => { fit(); place(true); });
      else if (getComputedStyle(toc).transitionDuration !== '0s') toc.classList.add('tex8web-closing');
    });
    const closed = event => {
      if (event.target === toc && event.propertyName === 'translate'
        && !toc.getAnimations().some(animation => animation.transitionProperty === 'translate')) toc.classList.remove('tex8web-closing');
    };
    toc.addEventListener('transitionend', closed);
    toc.addEventListener('transitioncancel', closed);
    beside(toc);
  }

  // The search: the button at the top right opens a popover with a field
  // and, under it, the results, in groups. First what has each typed word
  // in its label: terms and definitions, headings, theorems and boxes with
  // # links, and numbered equations. A term is a \WebTerm, an entry of a
  // printed index or glossary, or a word emphasized in a definition. Then
  // each match of what is typed in the text and the math, with the words
  // around it and its place: the theorem or box it is in, or else its
  // section. Words match where a word starts, or inside words when nothing
  // starts with them. In a group, a label that is all of what is typed
  // comes first, then the document's order. The focus stays in the field
  // (a combobox). From 48rem the popover is a sidebar at the window's top
  // right, and below it spans the window's top (css/tex8web.css).
  function search() {
    const pop = document.getElementById('tex8web-search');
    if (!pop) return;
    const button = document.querySelector('.tex8web-search-button');
    const input = pop.querySelector('.tex8web-search-field');
    const body = pop.querySelector('.tex8web-search-body');
    const results = pop.querySelector('.tex8web-search-results');
    const status = pop.querySelector('.tex8web-search-status');
    const toc = document.getElementById('tex8web-toc');
    const list = toc?.querySelector('.tableofcontents');
    const main = document.querySelector('main') ?? document.body;
    // the count of results, for screen readers, once typing pauses
    let speaking;
    const say = message => {
      clearTimeout(speaking);
      speaking = setTimeout(() => { status.textContent = message; }, 500);
    };
    // (the folding, tex8web-search.js)
    const { fold, folded, symbol, begins, lineFolded, MATH, UPPER, LOWER, ITALIC, SIGN, DISPLAY } = tex8webSearch;

    // numbered theorems and boxes, found by their # links (page.lua)
    const theorems = '.newtheorem, .tcolorbox';
    const theoremLinks = '.newtheorem .head > .tex8web-permalink, .tcolorbox > .tcolorbox-title > .tex8web-permalink';
    const heads = 'h1, h2, h3, h4, h5, h6, .partHead, .likepartHead, .head, .tcolorbox-title';
    // The labels. A label's group is 0 for terms and definitions, 1 for
    // headings, 2 for theorems and boxes, and 3 for equations. An item with
    // a block lands on its region's text, as a match in the text. (A
    // generator, which yields between pieces of work: see indexing.)
    function* collect() {
      const all = [];
      const term = (el, href, label, show, more) => all.push({ el, href, label, show, group: 0, ...more });
      // the headings: the table of contents' entries, or else each heading
      // with a # link (page.lua)
      if (list) {
        for (const a of list.querySelectorAll('a[href^="#"]')) {
          const el = target(a);
          if (el) all.push({ el, href: a.hash, label: entryText(a, labelText), name: labelText(a), show: () => entryShown(a), group: 1 });
          if (due()) yield;
        }
      } else {
        for (const link of main.querySelectorAll(':is(h1.partHead, h1.likepartHead, h2, h3, h4, h5, h6) .tex8web-permalink')) {
          const el = link.closest('h1, h2, h3, h4, h5, h6'), title = el.cloneNode(true);
          title.querySelectorAll('.titlemark').forEach(mark => mark.remove());
          all.push({ el, href: link.hash, label: labelText(el), name: labelText(title), show: () => shown(el), group: 1 });
          if (due()) yield;
        }
      }
      for (const link of document.querySelectorAll(theoremLinks)) {
        if (due()) yield;
        const head = link.parentElement, box = head.closest(theorems), label = labelText(head).replace(/\.$/, '');
        const group = /^definition\b/i.test(label) ? 0 : 2;
        all.push({ el: head, box, href: link.hash, label, name: /\(([^()]*)\)$/.exec(label)?.[1], show: () => shown(head), group });
        if (group) continue;
        // The words emphasized in a definition: its text in a font style or
        // weight other than the body's, as \emph is upright in an italic
        // body, where tex4ht leaves it bare between italic spans. The body's
        // font is that of most of the pieces of text, which math and line
        // breaks split, and then of most characters: a definition may have
        // more characters in its term than in the words around its math.
        // Each term is its outermost element without text in the body's
        // style, or else its text alone.
        const texts = [], sizes = new Map();
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode());) {
          if (!node.data.trim() || node.parentElement.closest(`${heads}, mjx-container`)) continue;
          const style = getComputedStyle(node.parentElement), font = `${style.fontStyle} ${style.fontWeight}`;
          texts.push([node, font]);
          const [pieces, length] = sizes.get(font) ?? [0, 0];
          sizes.set(font, [pieces + 1, length + node.data.length]);
        }
        const body = [...sizes].reduce((a, b) => (b[1][0] - a[1][0] || b[1][1] - a[1][1]) > 0 ? b : a, [null, [0, 0]])[0];
        const plain = new Set();
        for (const [node, font] of texts) {
          if (font !== body) continue;
          for (let el = node.parentElement; el !== box && !plain.has(el); el = el.parentElement) plain.add(el);
        }
        let last, prior;
        for (const [node, font] of texts) {
          if (font === body || last?.contains(node)) continue;
          let el = node;
          while (el.parentElement !== box && !plain.has(el.parentElement)) el = el.parentElement;
          last = el;
          const word = (el === node ? node.data.replace(/\s+/g, ' ') : labelText(el)).replace(/^[\s-]+|[\s,.-]+$/g, '');
          // (a \WebTerm is found at its own anchor, below)
          const marked = el === node ? node.parentElement.closest('.tex8web-term[id]')
            : el.closest('.tex8web-term[id]') ?? el.querySelector('.tex8web-term[id]');
          if (!/\p{L}/u.test(word) || marked) continue;
          // (a term that the nowrap span of a paragraph's last two words
          // splits, as "spatial" and "Poisson-process", is one term; not
          // two terms of two list items)
          const between = document.createRange(), before = prior?.item.rest ?? prior?.item.el;
          const wrapped = x => (x.nodeType === Node.ELEMENT_NODE ? x : x.parentElement).closest('.tex8web-nowrap');
          const split = prior?.font === font && (wrapped(el) || wrapped(before));
          if (split) {
            between.setStartAfter(before);
            between.setEndBefore(el);
          }
          if (split && !between.toString().trim()) {
            const { item } = prior, show = item.show;
            item.label += ` ${word}`;
            item.rest = el;
            item.show = () => {
              const line = document.createDocumentFragment();
              line.append(show(), ' ', el === node ? word : shown(el));
              return line;
            };
            continue;
          }
          term(el, link.hash, word, el === node ? () => document.createTextNode(word) : () => shown(el), { region: el, block: box });
          prior = { item: all.at(-1), font };
        }
      }
      // not a term in a heading or a theorem's head, which is found as that
      // heading or theorem
      for (const el of document.querySelectorAll('.tex8web-term[id]')) {
        if (!el.closest(heads)) term(el, `#${el.id}`, labelText(el), () => shown(el), { region: el });
        if (due()) yield;
      }
      // a printed index's entries (makeidx), as "entry, subentry", each at
      // each of its links back to the text
      const path = [];
      for (const el of main.querySelectorAll('.index-item, .index-subitem, .index-subsubitem')) {
        if (due()) yield;
        const part = document.createElement('span');
        for (const node of el.childNodes) {
          if (node.nodeName === 'A') break;
          part.append(node.cloneNode(true));
        }
        part.normalize();
        if (part.lastChild?.nodeType === Node.TEXT_NODE) part.lastChild.data = part.lastChild.data.replace(/[\s,]+$/, '');
        path.length = el.matches('.index-item') ? 0 : el.matches('.index-subitem') ? 1 : 2;
        path.push(part);
        const parts = [...path];
        const show = () => {
          const line = document.createElement('span');
          parts.forEach((part, i) => line.append(i ? ', ' : '', part.cloneNode(true)));
          return shown(line);
        };
        for (const a of el.querySelectorAll('a[href^="#"]')) {
          const anchor = target(a);
          if (anchor) term(anchor, a.hash, parts.map(labelText).join(', '), show);
        }
      }
      // a glossary's entries (glossaries), at the anchor before each name
      for (const a of main.querySelectorAll('a[id^="glo_"]')) {
        if (due()) yield;
        let name = a.nextSibling;
        while (name && (name.nodeType === Node.COMMENT_NODE || !name.textContent.trim())) name = name.nextSibling;
        if (name?.nodeType === Node.ELEMENT_NODE) term(a, `#${a.id}`, labelText(name), () => shown(name), { region: name });
        else if (name) term(a, `#${a.id}`, name.data.trim(), () => document.createTextNode(name.data.trim()), { region: name });
      }
      // numbered equations: tex4ht's anchors before a display, one for each
      // number, in its tags' order (page.lua marks them). On a page typeset
      // in the browser, the numbers are those of its TeX's \tag, which tex4ht
      // writes for each.
      // (a math item's node is read when it is used, as ui/lazy may have
      // typeset it since)
      const numbered = typesetHere
        ? [...window.MathJax?.startup?.document?.math ?? []].filter(math => math.display)
          .map(math => [math, [...math.math.matchAll(/\\tag(\*?)\s*\{([^{}]*)\}/g)].map(([, star, n]) => star ? n : `(${n})`)])
        : [...main.querySelectorAll('mjx-labels')].map(tags => [tags.closest('mjx-container'), [...tags.querySelectorAll('mjx-mtr')].map(text).filter(Boolean)]);
      for (const [formula, numbers] of numbered) {
        if (due()) yield;
        let display = typesetHere ? formula.start.node : formula;
        if (!numbers.length || !main.contains(display)) continue;
        if (display.parentElement.matches('.mathjax-env, .mathjax-block')) display = display.parentElement;
        let anchors = [];
        for (let a = display.previousElementSibling; a?.matches('a[id]:empty'); a = a.previousElementSibling) {
          if (a.matches('.tex8web-eq-anchor')) anchors.unshift(a);
        }
        if (!anchors.length) anchors = [...display.previousElementSibling?.querySelectorAll(':scope > a.tex8web-eq-anchor-end') ?? []];
        // (the last ones: a footnote's anchor before the display is marked too)
        anchors.slice(-numbers.length).forEach((a, i) => {
          const label = filled('equation', { n: numbers[i] });
          if (numbers[i]) {
            all.push({ el: a, href: `#${a.id}`, label, name: numbers[i].replace(/^\((.*)\)$/, '$1'),
              show: () => document.createTextNode(label), group: 3 });
          }
        });
      }
      // (a fresh slice for the sort, and for the walk below, which do not
      // pause: each takes about 4 and 7 ms on a long page)
      yield;
      all.sort((a, b) => a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
      // a term or equation is shown with the theorem or box it is in, or
      // else its section, and a term is listed once for each
      let heading, theorem;
      const seen = new Set(), kept = [];
      for (const [order, item] of all.entries()) {
        if (due()) yield;
        item.order = order;
        item.key = folded(item.label);
        item.whole = new Set([item.key, folded(item.name ?? item.label)]);
        item.symbols = new Set([...item.label].filter(c => c >= '\x80').map(symbol));
        if (item.group === 1) heading = item;
        else if (item.box) {
          theorem = item;
          item.section = heading;
        }
        else if (theorem?.box.contains(item.el)) item.where = theorem;
        else item.where = heading;
        // (a term counts as the kind of the theorem it is in)
        const box = !item.group && !item.box && (item.el.nodeType === Node.ELEMENT_NODE ? item.el : item.el.parentElement).closest('.newtheorem, .tcolorbox, .proof');
        if (box) item.within = kindOfBox(box);
        const once = `${item.key}\n${item.where?.label}`;
        if (item.group || item.box || (!seen.has(once) && seen.add(once))) kept.push(item);
      }
      return kept;
    }

    // The index of the text and the math in main, made on first use. T is
    // their text, folded, with one space for each run of white space, no
    // space in a formula but those of its text, and a line break between
    // blocks, which no match crosses. Each of T's characters has its part,
    // its offset there, and whether a word starts there. A part is a text
    // node, or a formula with its characters; the offset is in the text,
    // or in the formula's characters.
    const blockTags = new Set(['p', 'li', 'dt', 'dd', 'td', 'th', 'figcaption', 'caption', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'div', 'section', 'figure', 'table', 'tr', 'ul', 'ol', 'dl', 'aside', 'blockquote', 'pre']);
    const skipped = new Set(['script', 'style']);
    // (links and marks that are not the text: a # link, a footnote's mark,
    // and the end of a proof)
    const notText = '.tex8web-permalink, .footnote-mark, .tex8web-qed';
    // a formula's characters as shown, each with its token: the letters of
    // an mi, mn, mo, or mtext (as Var, 12, max, or a text's words), or else
    // the character alone. Not those of a phantom, which is not shown, nor an
    // equation's numbers, which are found as the equation.
    const characters = math => {
      const chars = [];
      let skip;
      for (const el of math.querySelectorAll('mjx-c, mjx-stretchy-v, mjx-stretchy-h, mjx-mphantom, mjx-labels')) {
        if (skip?.contains(el)) continue;
        if (el.localName === 'mjx-mphantom' || el.localName === 'mjx-labels') skip = el;
        else if (el.className.startsWith('mjx-c')) {
          const parent = el.parentElement, tag = parent.localName, text = tag === 'mjx-mtext';
          chars.push({ el, char: String.fromCodePoint(parseInt(el.className.slice(5), 16)),
            token: text || tag === 'mjx-mi' || tag === 'mjx-mn' || tag === 'mjx-mo' ? parent : el, text });
        }
      }
      return chars;
    };
    let items, index;
    // A page typeset in the browser (no prerendering) is read from each
    // formula's TeX, as ui/lazy typesets a formula only once it is in
    // view, and replaces its placeholder then: what is found does not
    // depend on what was typeset, and a search typesets nothing. Each
    // formula is MathJax's math item, by the node it is in on the page
    // now: its container, or, while ui/lazy typesets it, the text node
    // that MathItem.removeFromDocument leaves in its place until the new
    // container goes in (mathjax/core.js).
    const typesetHere = !!document.getElementById('MathJax-script');
    let mathItems = new Map();
    const mapItems = () => {
      mathItems = new Map([...window.MathJax?.startup?.document?.math ?? []].map(item => [item.start.node, item]));
    };
    // (a container typeset since the map was made is mapped again)
    const itemAt = node => {
      if (!typesetHere) return null;
      if (!mathItems.has(node) && node.localName === 'mjx-container') mapItems();
      return mathItems.get(node);
    };
    const texLineOf = node => tex8webSearch.texLine(itemAt(node)?.math ?? '') ?? '';
    // an element's text, with each formula read from its TeX
    const plainText = el => {
      let out = '';
      const walk = node => {
        for (let child = node.firstChild; child; child = child.nextSibling) {
          if (itemAt(child)) out += texLineOf(child);
          else if (child.nodeType === Node.TEXT_NODE) out += child.data;
          else if (child.nodeType === Node.ELEMENT_NODE && !child.matches('.tex8web-permalink, mjx-assistive-mml')) walk(child);
        }
      };
      walk(el);
      return out.replace(/\s+/g, ' ').trim();
    };
    const labelText = el => typesetHere ? plainText(el) : text(el);
    untypeset = texLineOf;
    // the kind of a theorem, box, or proof: its head's first word
    const kindOfBox = box => folded(/\p{L}+/u.exec(box.querySelector('.head, .tcolorbox-title')?.textContent ?? '')?.[0] ?? '');
    // a character's case, as the search's flags (tex8web-search.js)
    const casesOf = new Map();
    const caseOf = c => {
      let flag = casesOf.get(c);
      if (flag === undefined) {
        const d = c.normalize('NFKD');
        casesOf.set(c, flag = d !== d.toLowerCase() ? UPPER : d !== d.toUpperCase() ? LOWER : 0);
      }
      return flag;
    };
    function* build() {
      const headings = new Map(), boxes = new Map();
      for (const item of items) {
        if (item.group === 1) headings.set(item.el, item);
        else if (item.box) boxes.set(item.box, item);
      }
      // a match all in a listed heading, theorem's head, or term, or in the
      // printed index, is not listed: it is found as that
      // (each with its items)
      const regions = new Map([...main.querySelectorAll('.theindex')].map(el => [el, []]));
      for (const item of items) {
        const region = item.region ?? (item.group === 1 || item.box ? item.el : null);
        for (const el of [region, item.rest]) if (el) regions.set(el, [...regions.get(el) ?? [], item]);
      }
      const regionIds = new Map(), regionItems = [[]];
      for (const [el, list] of regions) regionIds.set(el, regionItems.push(list) - 1);
      // the theorems, boxes, and proofs, by their kinds, and the number of
      // proofs not in a proof, whose text the kind proof finds
      const kindIds = new Map(), kinds = [null];
      let proofs = 0;
      for (const el of main.querySelectorAll('.newtheorem, .tcolorbox, .proof')) {
        const kind = kindOfBox(el);
        kindIds.set(el, kinds.push(kind) - 1);
        if (kind === 'proof' && !el.matches('.tcolorbox') && !el.parentElement.closest('.proof')) proofs++;
        if (due()) yield;
      }
      const breaks = new Set(main.querySelectorAll('.head, .tcolorbox-title'));
      // The parts, in order, with the block, place, region, and theorem
      // around each, tracked on the way down. The walk does not pause, as
      // ui/lazy replaces a formula's node when it typesets it: a formula's
      // characters are read below, from its TeX or its node, which a
      // prerendered page does not replace.
      yield;
      if (typesetHere) mapItems();
      const parts = [], stack = [];
      let block = main, heading = null, box = null, region = null, kind = 0;
      for (let node = main.firstChild; node;) {
        const item = itemAt(node);
        if (item) {
          // (a display's block is its parent, as typesetting replaces it)
          parts.push({ node, item, tex: true, block: item.display ? node.parentElement : block, place: box ?? heading, region, kind });
        } else if (node.nodeType === Node.TEXT_NODE) {
          if (node.length) parts.push({ node, block, place: box ?? heading, region: region ?? (regions.has(node) ? node : null), kind });
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          heading = headings.get(node) ?? heading;
          const name = node.localName;
          if (name === 'mjx-container') {
            parts.push({ node, math: true, block: node.hasAttribute('display') ? node : block, place: box ?? heading, region, kind });
          } else if (node.firstChild && !skipped.has(name) && !node.hidden && !node.matches(notText)) {
            stack.push(block, box, region, kind);
            if (blockTags.has(name) || breaks.has(node)) block = node;
            box = boxes.get(node) ?? box;
            if (!region && regions.has(node)) region = node;
            kind = kindIds.get(node) ?? kind;
            node = node.firstChild;
            continue;
          }
        }
        while (node !== main && !node.nextSibling) {
          node = node.parentNode;
          if (node !== main) {
            kind = stack.pop();
            region = stack.pop();
            box = stack.pop();
            block = stack.pop();
          }
        }
        node = node === main ? null : node.nextSibling;
      }
      let size = 1 << 16, n = 0, codes = new Uint16Array(size), partOf = new Int32Array(size), offOf = new Int32Array(size);
      let starts = new Uint8Array(size), flags = new Uint8Array(size), lineOf = new Int32Array(size), last = null;
      // a character of T, the run it is in (its formula's token, or null in
      // the text), its flags, and its line in a formula, or -1
      const push = (code, part, offset, run, flag, line) => {
        if (n === size) {
          size *= 2;
          [codes, partOf, offOf, starts, flags, lineOf] = [codes, partOf, offOf, starts, flags, lineOf].map(old => {
            const grown = new old.constructor(size);
            grown.set(old);
            return grown;
          });
        }
        starts[n] = begins(code, n ? codes[n - 1] : 10, n > 1 ? codes[n - 2] : 10, run === last) ? 1 : 0;
        codes[n] = code;
        partOf[n] = part;
        offOf[n] = offset;
        flags[n] = flag;
        lineOf[n] = line;
        last = run;
        n++;
      };
      const space = code => code === 32 || code === 160 || (code >= 0x2000 && code <= 0x200a);
      // A formula's line: the innermost row of a table that holds all of
      // the formula but its numbers, so that each line of an aligned
      // display has its own, or else the formula
      const lines = [], lineIds = new Map(), whole = new Map();
      const glyphs = el => [...el.querySelectorAll('mjx-c')].filter(c => !c.closest('mjx-labels')).length;
      const lineFor = (el, math) => {
        let key = math;
        for (let row = el.closest('mjx-mtr, mjx-mlabeledtr'); row && math.contains(row); row = row.parentElement.closest('mjx-mtr, mjx-mlabeledtr')) {
          const table = row.closest('mjx-mtable');
          if (!whole.has(table)) whole.set(table, glyphs(table) === glyphs(math));
          if (whole.get(table)) {
            key = row;
            break;
          }
        }
        let id = lineIds.get(key);
        if (id === undefined) lineIds.set(key, id = lines.push({ inline: !math.hasAttribute('display') }) - 1);
        return id;
      };
      const formulas = [], texLines = new Map();
      block = null;
      for (const [p, part] of parts.entries()) {
        if (due()) yield;
        if (part.block !== block) {
          block = part.block;
          if (n && codes[n - 1] === 32) {
            codes[n - 1] = 10;
            partOf[n - 1] = -1;
          } else if (n && codes[n - 1] !== 10) push(10, -1, 0, null, 0, -1);
        }
        if (part.tex) {
          // (each row of a display its own line; c.t and c.te are a
          // character's places in T)
          Object.assign(part, tex8webSearch.texChars(part.item.math, part.item.display));
          part.from = n;
          const display = part.item.display ? DISPLAY : 0;
          part.chars.forEach((c, k) => {
            let id = texLines.get(`${p} ${c.row}`);
            if (id === undefined) texLines.set(`${p} ${c.row}`, id = lines.push({ inline: !display }) - 1);
            if (c.gap && k && codes[n - 1] !== 32) {
              push(32, p, k, null, MATH | display, id);
              last = null;
            }
            const code = c.char.codePointAt(0);
            let flag = MATH | display | caseOf(c.char.normalize('NFKC')) | (c.sign ? SIGN : 0);
            if (c.italic || (code >= 0x1D400 && code <= 0x1D7FF)) flag |= ITALIC;
            const f = code < 128 ? c.char.toLowerCase() : fold(c.char);
            c.t = n;
            for (let j = 0; j < f.length; j++) push(f.charCodeAt(j), p, k, c.token, flag, id);
            c.te = n;
          });
          part.to = n;
          formulas.push({ from: part.from, to: n, part });
          continue;
        }
        if (part.math) {
          part.chars = characters(part.node);
          part.from = n;
          const math = part.node, display = math.hasAttribute('display') ? DISPLAY : 0;
          // (the cells of a matrix are words apart: 1 0 is not 10)
          const cells = math.querySelector('mjx-mtd') ? part.chars.map(c => c.el.closest('mjx-mtd')) : null;
          part.chars.forEach(({ char, token, text, el }, k) => {
            let flag = MATH | display;
            if (cells && k && cells[k] !== cells[k - 1] && codes[n - 1] !== 32) {
              push(32, p, k, null, flag, lineFor(el, math));
              last = null;
            }
            // (a transpose's ⊤ after a letter, a digit, or a closing
            // bracket is a T, as X^T finds X^⊤ and XT finds it too)
            if ((char === '⊤' || char === '⊺') && k && /[\p{L}\p{N})\]′]/u.test(part.chars[k - 1].char.normalize('NFKC'))) {
              char = 'T';
              flag |= SIGN;
            }
            const code = char.codePointAt(0);
            // a space only in a formula's text, as \text{for all}; not an
            // invisible operator, as the function application after sin. A
            // space still ends a word, as lim in \liminf.
            if (space(code)) {
              if (text && codes[n - 1] !== 32) push(32, p, k, null, flag, lineFor(el, math));
              last = null;
            } else if (!((code >= 0x2061 && code <= 0x2064) || (code >= 0x200b && code <= 0x200d))) {
              // (a math letter is italic by its code point, as a prerendered
              // formula has no mjx-mi, or in an mjx-mi of one character)
              const mi = el.parentElement.localName === 'mjx-mi' && el.parentElement.children.length === 1;
              if ((code >= 0x1D400 && code <= 0x1D7FF) || code === 0x210E || mi) flag |= ITALIC;
              flag |= caseOf(char.normalize('NFKC'));
              const f = code < 128 ? char.toLowerCase() : fold(char), line = lineFor(el, math);
              for (let j = 0; j < f.length; j++) push(f.charCodeAt(j), p, k, token, flag, line);
            }
          });
          part.to = n;
          formulas.push({ from: part.from, to: n, part });
          continue;
        }
        part.from = n;
        const s = part.node.data;
        for (let i = 0; i < s.length; i++) {
          const code = s.charCodeAt(i);
          if (space(code) || code === 10 || code === 9 || code === 13 || code === 0x202f) {
            if (n && codes[n - 1] !== 32 && codes[n - 1] !== 10) push(32, p, i, null, 0, -1);
          } else if (code < 128) {
            push(code >= 65 && code <= 90 ? code + 32 : code, p, i, null, code >= 65 && code <= 90 ? UPPER : code >= 97 && code <= 122 ? LOWER : 0, -1);
          } else {
            const c = String.fromCodePoint(s.codePointAt(i)), f = fold(c), flag = caseOf(c);
            for (let j = 0; j < f.length; j++) push(f.charCodeAt(j), p, i, null, flag, -1);
            if (code >= 0xd800 && code < 0xdc00) i++;
          }
        }
      }
      let T = '';
      for (let i = 0; i < n; i += 8192) {
        if (due()) yield;
        T += String.fromCharCode(...codes.subarray(i, Math.min(n, i + 8192)));
      }
      // each character's region and theorem, by its part
      const regionOf = new Int32Array(n), boxOf = new Int32Array(n);
      for (let i = 0; i < n; i++) {
        if (i % 8192 === 0 && due()) yield;
        const part = parts[partOf[i]];
        if (!part) continue;
        regionOf[i] = regionIds.get(part.region) ?? 0;
        boxOf[i] = part.kind;
      }
      return { T, n, parts, partOf, offOf, starts, flags, lineOf, lines, region: regionOf, regions: regionItems, boxOf, boxes: kinds, proofs, formulas,
        read: f => f.part.tex ? f.part.line : mathText(f.part.node), readFonts: f => f.part.tex ? f.part.line : mathText(f.part.node, false, true),
        owner: (f, line) => f.part.tex ? texOwners(f, line) : owners(f, line), inside: joined,
        spell: (s, e) => text(rangeOf(s, e).cloneContents()) };
    }
    // the search's page (tex8web-search.js), with the number of proofs,
    // whose text a kind finds, and whether matches fit one row (fits)
    let context;
    // The index is made while the page is idle, once the fonts have loaded
    // and a frame is drawn, and on a page typeset in the browser once
    // MathJax has found the math; then each formula's lines, which a
    // formula query reads. Each piece of work pauses once its slice's time
    // is used (due): 7 ms at most, or what the browser's idle period has
    // left. Safari has no requestIdleCallback, so there a slice runs after
    // each frame. The pointer reaching the search button, a touch on it, or
    // a search makes the rest of the index at once.
    let jobs = null, budget = Infinity, early = false, mathFound = !typesetHere;
    const due = () => performance.now() > budget;
    function* indexing() {
      early = !mathFound;
      if (typesetHere) mapItems();
      items = yield* collect();
      index = yield* build();
      context = { index, items, proofs: index.proofs };
      yield;
      for (const f of index.formulas) {
        tex8webSearch.prepareFormula(index, f);
        if (due()) yield;
      }
    }
    const ready = () => {
      jobs ??= indexing();
      budget = Infinity;
      while (!context && !jobs.next().done);
    };
    const idle = window.requestIdleCallback ?? (go => requestAnimationFrame(() => setTimeout(go)));
    const slice = deadline => {
      budget = performance.now() + Math.min(7, deadline?.timeRemaining() ?? 7);
      if (!jobs.next().done) idle(slice);
    };
    const found = typesetHere ? new Promise(go => {
      const script = document.getElementById('MathJax-script'), wait = () => MathJax.startup.promise.then(go, go);
      if (window.MathJax?.startup?.promise) wait();
      else {
        script.addEventListener('load', wait);
        script.addEventListener('error', go);
      }
    }) : Promise.resolve();
    found.then(() => {
      mathFound = true;
      // (an index begun before MathJax found the math is made again)
      if (jobs && early) {
        jobs = context = items = index = null;
        if (!results.hidden || !kindsBox.hidden) render();
      }
    });
    document.fonts.ready.then(() => requestAnimationFrame(() => found.then(() => {
      jobs ??= indexing();
      idle(slice);
    })));
    button.addEventListener('pointerenter', ready);
    button.addEventListener('pointerdown', ready);
    // the atom a formula's element is in: a child of the formula's row, of
    // a table's cell, or of a style's row, as \displaystyle makes in each
    // cell of an alignment
    const atomOf = (el, math) => {
      while (el.parentElement !== math && !/^mjx-(math|mtd|mstyle)$/.test(el.parentElement.localName)) el = el.parentElement;
      return el;
    };
    // (mathText reads the nodes of childNodes)
    const oneLine = nodes => lineFolded(mathText({ childNodes: nodes }));
    // The range of T each place of a formula's line is drawn by, made on
    // its first match. The atoms' own lines are found in order in the
    // formula's line, where another character that only the whole adds
    // goes with the atom before it. An atom drawn out of the line's order,
    // as a cell of an aligned display, is looked for from the line's start
    // in places no atom has yet. Each atom's parts then take their own
    // places, down to the glyph, so that a match in a fraction, a root, or
    // a script marks only what it matched. When no atom is found, each
    // place is drawn by the whole formula.
    const owners = ({ part }, line) => {
      const atoms = [];
      for (let i = part.from; i < part.to; i++) {
        const atom = atomOf(part.chars[index.offOf[i]].el, part.node), last = atoms.at(-1);
        // (a cell of a matrix in a cell is part of the matrix's atom)
        if (last?.[0].contains(atom)) last[2] = i + 1;
        else if (atom.contains(last?.[0])) [last[0], last[2]] = [atom, i + 1];
        else atoms.push([atom, i, i + 1]);
      }
      const owner = new Array(line.length).fill(null);
      if (!atoms.length) return owner.fill([part.from, part.to]);
      const free = (c, from) => {
        let i = line.indexOf(c, from);
        while (i >= 0 && owner[i]) i = line.indexOf(c, i + 1);
        return i;
      };
      let at = 0;
      for (const atom of atoms) {
        for (const c of oneLine([atom[0]])) {
          let i = free(c, at);
          if (i < 0) i = free(c, 0);
          // (a character found nowhere free is left to its neighbors)
          if (i < 0) continue;
          atom[3] ??= i;
          at = i + c.length;
          atom[4] = at;
          owner.fill(atom, i, at);
        }
      }
      // (an opening bracket that only the whole adds goes with the atom
      // after it)
      for (let i = line.length - 1; i >= 0; i--) if (!owner[i] && '([{'.includes(line[i])) owner[i] = owner[i + 1];
      for (let i = 0; i < line.length; i++) owner[i] ??= owner[i - 1] ?? atoms[0];
      const glyphs = (from, to) => lineFolded(part.chars.slice(index.offOf[from], index.offOf[to - 1] + 1).map(c => c.char).join(''));
      const refine = (node, a, b, from, to) => {
        if (to - from <= 1) return;
        const kids = [];
        for (const kid of node.children) {
          let s = -1, e = -1;
          for (let i = from; i < to; i++) {
            if (!kid.contains(part.chars[index.offOf[i]].el)) continue;
            if (s < 0) s = i;
            e = i + 1;
          }
          if (s >= 0) kids.push([kid, s, e]);
        }
        if (kids.length === 1) return refine(kids[0][0], a, b, kids[0][1], kids[0][2]);
        const taken = new Uint8Array(b - a);
        for (const kid of kids) {
          for (const t of new Set([oneLine([kid[0]]), glyphs(kid[1], kid[2])])) {
            if (!t) continue;
            let i = line.indexOf(t, a);
            while (i >= 0 && i + t.length <= b && taken.subarray(i - a, i - a + t.length).some(Boolean)) i = line.indexOf(t, i + 1);
            if (i < 0 || i + t.length > b) continue;
            taken.fill(1, i - a, i - a + t.length);
            owner.fill(kid, i, i + t.length);
            refine(kid[0], i, i + t.length, kid[1], kid[2]);
            break;
          }
        }
      };
      for (const atom of atoms) if (atom[4] > atom[3]) refine(atom[0], atom[3], atom[4], atom[1], atom[2]);
      return owner.map(([, s, e]) => [s, e]);
    };
    // For a formula read from its TeX, the range of T each place of its
    // line is drawn by: its characters found in order in the line, where a
    // sign of a script, a brace, or a space goes with the place before
    const texOwners = ({ part }, line) => {
      const owner = new Array(line.length).fill(null), { chars } = part;
      for (let i = 0, k = 0; i < line.length;) {
        let j = k, t = '';
        for (; j < Math.min(chars.length, k + 4); j++) if ((t = lineFolded(chars[j].char)) && line.startsWith(t, i)) break;
        if (j < Math.min(chars.length, k + 4)) {
          owner.fill([chars[j].t, chars[j].te], i, i + t.length);
          k = j + 1;
          i += t.length;
        } else i++;
      }
      for (let i = 0; i < line.length; i++) owner[i] ??= owner[i - 1] ?? [part.from, part.to];
      return owner;
    };
    // the places in a formula's line inside a word of a token, as the a and
    // x of max, made on its first match at a word's start. A word may be
    // found inside another token too, as max in m, a, and x.
    const joined = ({ part }, line) => {
      const inside = new Uint8Array(line.length), words = new Set();
      let token = null, text = '';
      for (const c of [...part.chars, {}]) {
        if (c.token === token) {
          text += c.char;
          continue;
        }
        for (const word of text.split(/\s+/)) if ([...word].length > 1) words.add(lineFolded(word));
        token = c.token;
        text = c.char;
      }
      for (const word of words) for (let i = line.indexOf(word); i >= 0; i = line.indexOf(word, i + 1)) inside.fill(1, i + 1, i + word.length);
      return inside;
    };
    // A row's text is laid out before it is drawn, from widths: the words
    // of the text in the rows' font, and the atoms of a formula as the page
    // lays them out, scaled to the rows' size. Each width is measured once
    // and kept. (rowFont: the rows' font, size, and line, read at each
    // drawing of the results.)
    let rowFont = null, canvas = null;
    const wordWidths = new Map();
    const textWidth = s => {
      const words = s.split(' ');
      let w = wordWidths.get(' ') * (words.length - 1);
      for (const word of words) {
        let ww = wordWidths.get(word);
        if (ww === undefined) wordWidths.set(word, ww = canvas.measureText(word).width);
        w += ww;
      }
      return w;
    };
    const readFont = () => {
      const style = getComputedStyle(results), font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      if (rowFont?.font === font) return;
      canvas ??= document.createElement('canvas').getContext('2d');
      canvas.font = font;
      wordWidths.clear();
      wordWidths.set(' ', canvas.measureText(' ').width);
      const size = parseFloat(style.fontSize), line = parseFloat(style.lineHeight), x = canvas.measureText('x');
      // (the baseline's place in a row's line, from the font's ascent and
      // descent, as the line box centers them)
      const base = (line - x.fontBoundingBoxAscent - x.fontBoundingBoxDescent) / 2 + x.fontBoundingBoxAscent;
      rowFont = { font, size, base, dots: canvas.measureText('…').width, joint: textWidth(' … ') };
      // (the atoms' widths are scaled to the rows' font)
      edges = new WeakMap();
      scales = new WeakMap();
      widths = new WeakMap();
    };
    // a formula's atoms, through the lines a long one is broken into
    const atomsOf = inner => [...inner.children].flatMap(c => c.localName === 'mjx-linebox' ? [...c.children] : [c])
      .filter(c => c.localName !== 'mjx-break');
    // An atom's baseline on the page, from a glyph on it: a glyph's box is
    // its padding, TeX's height over its depth, on a zero line. Not a glyph
    // raised, lowered, or in a fraction, a root, or a table.
    const level = 'mjx-script, mjx-under, mjx-over, mjx-num, mjx-den, mjx-row, mjx-itable, mjx-table, mjx-mtable, mjx-mtr, '
      + 'mjx-mtd, mjx-mfrac, mjx-msqrt, mjx-mroot, mjx-sqrt, mjx-root, [style*="vertical-align"]';
    const baseOf = atom => {
      for (const c of atom.localName === 'mjx-c' ? [atom] : atom.querySelectorAll('mjx-c')) {
        const off = c.closest(level);
        if (off && (off === atom || atom.contains(off))) continue;
        const r = c.getBoundingClientRect();
        if (r.height) return r.top + parseFloat(getComputedStyle(c).paddingTop);
      }
      return null;
    };
    // The atoms' edges and heights, from their formula's mjx-math, and
    // scaled to the rows: l and r, their edges; line, the number of the
    // line a long formula is broken into; top and bottom, and above and below the
    // baseline (null when no glyph is on it); and blank, script, and glyph
    // for tex8webSearch's trimPiece.
    let edges = new WeakMap(), scales = new WeakMap(), widths = new WeakMap();
    const scaleOf = math => {
      let k = scales.get(math);
      if (k === undefined) scales.set(math, k = rowFont.size / parseFloat(getComputedStyle(math.parentElement).fontSize));
      return k;
    };
    // a formula's whole width, scaled to the rows: the sum of its lines',
    // as the page may wrap it
    const widthIn = math => {
      let w = widths.get(math);
      if (w === undefined) widths.set(math, w = [...math.getClientRects()].reduce((sum, r) => sum + r.width, 0) * scaleOf(math));
      return w;
    };
    const edgesOf = (atoms, math) => {
      const fresh = atoms.filter(atom => !edges.has(atom));
      if (fresh.length) {
        const k = scaleOf(math);
        const at = math.querySelector('mjx-math').getBoundingClientRect().left;
        for (const atom of fresh) {
          const r = atom.getBoundingClientRect(), base = baseOf(atom);
          edges.set(atom, { l: (r.left - at) * k, r: (r.right - at) * k, box: atom.parentElement.localName === 'mjx-linebox' ? atom.parentElement : null,
            top: r.top * k, bottom: r.bottom * k, above: base === null ? null : (base - r.top) * k, below: base === null ? null : (r.bottom - base) * k,
            blank: atom.localName !== 'mjx-c' && !atom.querySelector('mjx-c, mjx-stretchy-v, mjx-stretchy-h'),
            script: atom.localName === 'mjx-c' && (atom.hasAttribute('size') || /vertical-align/.test(atom.getAttribute('style') ?? '')),
            glyph: atom.localName === 'mjx-c' ? atom.textContent : '' });
        }
      }
      // (a formula the page wrapped at an mjx-break goes on at the left: a
      // new line starts where an atom starts left of the one before)
      const list = atoms.map(atom => edges.get(atom));
      list.forEach((edge, i) => {
        const prior = list[i - 1];
        edge.line = !prior ? 0 : prior.line + (edge.box !== prior.box || edge.l < prior.r - 1 ? 1 : 0);
      });
      return list;
    };
    // Whether atoms shown in a row are taller than its line allows
    // (tex8webSearch.tallness): an atom with no glyph on the baseline, as a
    // fraction, takes its neighbor's baseline; with none, the math's whole
    // height decides
    const tallOf = list => {
      let above = 0, below = 0, known = false, top = Infinity, bottom = -Infinity;
      list.forEach((edge, i) => {
        if (edge.bottom <= edge.top) return;
        top = Math.min(top, edge.top);
        bottom = Math.max(bottom, edge.bottom);
        const near = edge.above === null ? list.slice(0, i).reverse().concat(list.slice(i + 1)).find(other => other.above !== null) : edge;
        if (!near) return;
        // (a neighbor's baseline, moved to this atom's place on the page)
        const base = edge.above === null ? near.top + near.above : edge.top + edge.above;
        above = Math.max(above, base - edge.top);
        below = Math.max(below, edge.bottom - base);
        known = true;
      });
      if (!known) return bottom - top > 28 ? tex8webSearch.tallness(bottom - top, 0, Infinity) : null;
      return tex8webSearch.tallness(above, below, rowFont.base);
    };
    // The atoms a match in a display shows: those of the first match's row
    // of a table, across its cells (the cells' atoms may sit in an
    // mjx-mstyle, as an aligned display's right-hand ones do), or else
    // those of the row of the level that holds every match. across: the
    // table's row.
    const lineAtoms = (math, hit) => {
      const td = hit[0].closest('mjx-mtd'), across = td && math.contains(td) ? td.parentElement : null;
      if (across) {
        const flat = c => c.localName === 'mjx-mstyle' ? [...c.children] : [c];
        return { atoms: [...across.children].filter(c => c.localName === 'mjx-mtd').flatMap(c => [...c.children].flatMap(flat)), across };
      }
      let atom = atomOf(hit[0], math);
      const end = atomOf(hit.at(-1), math);
      while (!atom.parentElement.contains(end)) atom = atom.parentElement;
      const cell = atom.parentElement;
      return { atoms: cell.localName === 'mjx-math' ? atomsOf(cell) : [...cell.children], across };
    };
    // The piece of a formula a row shows, for its matches (marks): the
    // formula whole, when it is in the text and has 24 glyphs at most, or
    // else pieces of the atoms of its line. side: where the row's match is
    // when none is in the formula (1 after it, -1 before). Kept on the row.
    const formulaShown = (row, part, marks, side, room) => {
      if (row.shown.has(part)) return row.shown.get(part);
      const { offOf } = index, math = part.node, display = math.hasAttribute('display');
      const hit = [];
      for (const [s, e] of marks) for (let k = Math.max(part.from, s); k < Math.min(part.to, e); k++) hit.push(part.chars[offOf[k]].el);
      let shown;
      if (!display && part.chars.length <= 24) {
        const atoms = atomsOf(math.querySelector('mjx-math')), list = edgesOf(atoms, math);
        shown = { whole: true, width: tex8webSearch.atomWidth(list, 0, list.length), tall: tallOf(list) };
      } else {
        const near = hit.length ? hit : [part.chars[side > 0 ? part.chars.length - 1 : 0].el];
        const { atoms, across } = lineAtoms(math, near), list = edgesOf(atoms, math);
        const at = [...new Set(hit.map(el => atoms.findIndex(atom => atom === el || atom.contains(el))))].filter(n => n >= 0).sort((x, y) => x - y);
        const { dots, joint } = rowFont;
        const pieces = display && row.alone
          ? tex8webSearch.displayPieces(list, at.length ? at : [0], room - 2 * dots, joint, !!across)
          : [tex8webSearch.formulaPiece(list, at, room - 2 * dots, side > 0)];
        const more = (x, y) => list.slice(x, y).some(edge => !edge.blank);
        const width = pieces.reduce((w, [x, y]) => w + tex8webSearch.atomWidth(list, x, y), 0) + joint * (pieces.length - 1)
          + (more(0, pieces[0][0]) ? dots : 0) + (more(pieces.at(-1)[1], list.length) ? dots : 0);
        // (the math's em in the rows, for the gaps between cells)
        const em = parseFloat(getComputedStyle(math.querySelector('mjx-math')).fontSize) * scaleOf(math);
        shown = { atoms, list, pieces, more, width, display, em, tall: tallOf(pieces.flatMap(([x, y]) => list.slice(x, y))) };
      }
      row.shown.set(part, shown);
      return shown;
    };
    // the text of T's x to y in a text node's part, with its spaces as one
    const pieceOf = (part, x, y) => {
      const { offOf } = index, data = part.node.data;
      return data.slice(offOf[x], offOf[y - 1] + (data.codePointAt(offOf[y - 1]) > 0xffff ? 2 : 1)).replace(/\s+/g, ' ');
    };
    // a formula read from its TeX: the text of its characters x to y
    const texOf = (part, x, y) => {
      const { offOf } = index, { data, chars } = part, last = chars[offOf[y - 1]];
      return data.slice(chars[offOf[x]].at, last.at + last.char.length);
    };
    // the drawn width of T's x to y in a row
    const widthOf = (row, x, y) => {
      const { parts, partOf } = index;
      let w = 0;
      for (let p = x, q; p < y; p = q) {
        const part = parts[partOf[p]];
        for (q = p; q < y && partOf[q] === partOf[p];) q++;
        if (!part) continue;
        if (part.tex) w += textWidth(texOf(part, p, q));
        else if (part.chars) w += formulaShown(row, part, row.marks, p < row.marks[0][0] ? 1 : -1, row.room).width;
        else w += textWidth(pieceOf(part, p, q));
      }
      return w;
    };
    // A row of the text: its marks (the matches, each with a folded ending,
    // and a phrase's words as one), the other rows' matches it shows
    // (also), and its pieces, laid out by tex8webSearch.excerptOf, or, for
    // a line of a display alone in its block, by the atoms. A row of first
    // words (first) marks nothing.
    const rowLayout = (hit, room, { first = false, more = false } = {}) => {
      const { T, n, parts, partOf } = index, marks = [];
      for (const [s, e] of hit.parts) {
        const end = tex8webSearch.markEnd(T, e), prior = marks.at(-1);
        if (prior && !T.slice(prior[1], s).trim()) prior[1] = Math.max(prior[1], end);
        else marks.push([s, end]);
      }
      let from = first ? hit.s : T.lastIndexOf('\n', hit.s - 1) + 1, next = T.indexOf('\n', hit.s), to = next < 0 ? n : next;
      const part = parts[partOf[hit.s]];
      // (a display's rows are one block: a row shows its own)
      if (index.flags[hit.s] & DISPLAY) {
        const { lineOf } = index, line = lineOf[hit.s];
        while (lineOf[from] !== line) from++;
        while (lineOf[to - 1] !== line) to--;
      }
      const row = { marks, also: first ? [] : (hit.also ?? []).filter(([s]) => !marks.some(([ms, me]) => s >= ms && s < me)),
        room, shown: new Map(), from, to, first, more, alone: !!part?.chars && partOf[from] === partOf[to - 1] };
      if (row.alone && !part.tex && part.node.hasAttribute('display')) {
        row.pieces = [[from, to]];
        formulaShown(row, part, marks, 1, room);
        return row;
      }
      const { dots, joint } = rowFont;
      row.pieces = tex8webSearch.excerptOf(index, marks, { from, to, room, dots, joint, more, width: (x, y) => widthOf(row, x, y) });
      return row;
    };
    // An aria-hidden "…", which a screen reader would read as a word
    const ellipsis = (text = '…') => {
      const span = document.createElement('span');
      span.setAttribute('aria-hidden', 'true');
      span.textContent = text;
      return span;
    };
    // A deep copy of a node, its nodes in the set hits marked as matched,
    // so that a row's marks never change the page
    const cloneWith = (node, hits) => {
      const copy = node.cloneNode(false);
      if (hits.has(node)) copy.classList.add('tex8web-search-hit');
      for (const child of node.childNodes) copy.append(cloneWith(child, hits));
      return copy;
    };
    // A copy of a formula's atoms x to y, with the page's gap between two
    // cells; a display's piece is marked, as its line grows to fit it
    const copyOf = (math, atoms, x, y, shown, hits) => {
      const copy = document.createElement('mjx-container'), inner = document.createElement('mjx-math');
      copy.className = 'MathJax';
      copy.setAttribute('jax', 'CHTML');
      if (shown.display) copy.classList.add('tex8web-search-display');
      inner.className = math.querySelector('mjx-math').className;
      for (let k = x; k < y; k++) {
        if (k > x && atoms[k].parentElement !== atoms[k - 1].parentElement) {
          const gap = shown.list[k].l - shown.list[k - 1].r;
          if (gap > 0.5) inner.append(Object.assign(document.createElement('mjx-mspace'), { style: `width: ${(gap / shown.em).toFixed(3)}em` }));
        }
        inner.append(cloneWith(atoms[k], hits));
      }
      copy.append(inner);
      return settled(copy);
    };
    // A row's words drawn from its layout: each piece's text, with its
    // marks and the other rows' matches, its formulas copied with their
    // matched glyphs marked, and "…" where the text goes on. A last period or comma before a "…" is left out.
    const draw = row => {
      const { T, parts, partOf, offOf } = index;
      const line = document.createElement('span');
      line.className = 'tex8web-search-line';
      const marks = row.first ? [] : [...row.marks.map(([s, e]) => [s, e, false]), ...row.also.map(([s, e]) => [s, e, true])].sort((x, y) => x[0] - y[0]);
      const { from, to } = row;
      if (row.pieces[0][0] > from) line.append(ellipsis());
      row.pieces.forEach(([a, b], number) => {
        if (number) line.append(' ', ellipsis(), ' ');
        for (let p = a, q; p < b; p = q) {
          const part = parts[partOf[p]];
          for (q = p; q < b && partOf[q] === partOf[p];) q++;
          if (!part) continue;
          if (!part.chars || part.tex) {
            const piece = part.tex ? (x, y) => texOf(part, x, y) : (x, y) => pieceOf(part, x, y);
            let at = p;
            for (const [ms, me, other] of marks) {
              const x = Math.max(at, ms), y = Math.min(q, me);
              if (y <= x) continue;
              if (x > at) line.append(piece(at, x));
              const mark = document.createElement('mark');
              mark.append(piece(x, y));
              line.append(mark);
              at = y;
            }
            if (at < q) line.append(piece(at, q));
            continue;
          }
          const math = part.node, shown = formulaShown(row, part, row.marks, p < row.marks[0][0] ? 1 : -1, row.room);
          // (another row's match is marked in a formula of the text, not in
          // a display's piece, which this row's matches choose)
          const hit = new Set();
          for (const [ms, me, other] of marks) {
            if (other && shown.display) continue;
            for (let k = Math.max(p, ms); k < Math.min(q, me); k++) hit.add(part.chars[offOf[k]].el);
          }
          const copies = [];
          if (shown.whole) {
            const copy = settled(cloneWith(math, hit));
            copy.querySelector('mjx-assistive-mml')?.remove();
            copies.push(copy);
            line.append(copy);
          } else {
            const { atoms, pieces, more } = shown;
            if (more(0, pieces[0][0])) line.append(ellipsis());
            pieces.forEach(([x, y], k) => {
              if (k) line.append(' ', ...more(pieces[k - 1][1], x) ? [ellipsis(), ' '] : []);
              const copy = copyOf(math, atoms, x, y, shown, hit);
              copies.push(copy);
              line.append(copy);
            });
            if (more(pieces.at(-1)[1], atoms.length)) line.append(ellipsis());
          }
          if (shown.tall) {
            for (const copy of copies) {
              copy.classList.add('tex8web-search-tall');
              if (shown.tall.zoom < 1) copy.style.zoom = shown.tall.zoom.toFixed(3);
            }
          }
        }
      });
      const end = row.pieces.at(-1)[1];
      if (end < to || row.more) {
        const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT,
          { acceptNode: t => t.parentElement.closest('mjx-container, [aria-hidden]') || !t.data.trim() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
        let last = null;
        while (texts.nextNode()) last = texts.currentNode;
        if (last && last.parentNode === line && last === line.lastChild) last.data = last.data.replace(/[.,;:]\s*$/u, '');
        line.append(ellipsis());
      }
      // (merged: two "…" that meet)
      for (const dot of line.querySelectorAll(':scope > [aria-hidden]')) {
        let prior = dot.previousSibling;
        while (prior?.nodeType === Node.TEXT_NODE && !prior.data.trim()) prior = prior.previousSibling;
        if (prior?.nodeType === Node.ELEMENT_NODE && prior.matches('[aria-hidden]') && prior.textContent === '…') dot.remove();
      }
      return line;
    };
    // the range of T's characters s to e on the page
    const rangeOf = (s, e) => {
      const { parts, partOf, offOf } = index, range = document.createRange();
      const set = (i, end) => {
        const part = parts[partOf[i]];
        if (part.tex) return end ? range.setEndAfter(part.item.start.node) : range.setStartBefore(part.item.start.node);
        if (!part.chars) {
          const at = offOf[i], wide = part.node.data.codePointAt(at) > 0xffff;
          return end ? range.setEnd(part.node, at + (wide ? 2 : 1)) : range.setStart(part.node, at);
        }
        // a character's text, or a stretchy delimiter, which holds its pieces
        const el = part.chars[offOf[i]].el, text = el.firstChild?.nodeType === Node.TEXT_NODE && el.firstChild;
        if (text) end ? range.setEnd(text, text.length) : range.setStart(text, 0);
        else end ? range.setEndAfter(el) : range.setStartBefore(el);
      };
      set(s, false);
      set(e - 1, true);
      return range;
    };

    // A label's text with nodes for its places, as filled() fills strings
    const nodes = (key, values) => {
      const fragment = document.createDocumentFragment();
      for (const piece of labels[key].split(/(\{\w+\})/)) fragment.append(/^\{\w+\}$/.test(piece) ? values[piece.slice(1, -1)] : piece);
      return fragment;
    };
    // a row's line under it: its place, read as "in" its place, or the
    // head of a statement
    const under = (content, place = true) => {
      const span = document.createElement('span');
      span.className = 'tex8web-search-where';
      if (place) span.append(Object.assign(document.createElement('span'), { className: 'tex8web-search-hidden', textContent: `${labels.placeIn} ` }));
      span.append(content);
      return span;
    };
    const elementOf = part => {
      const node = part.tex ? part.item.start.node : part.node;
      return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    };
    // The parts by their nodes, and where each statement's or proof's text
    // starts: its first letter or digit after its head, out of a list's
    // label, with the brackets before it; and the proofs' places. Made on
    // first use and kept with the index.
    let partFor = null, firsts = null, proofPlaces = null;
    const partsByNode = () => {
      if (partFor?.index === index) return;
      partFor = new Map(index.parts.map((part, p) => [part.node, p]));
      partFor.index = index;
      firsts = new Map();
      proofPlaces = new Map();
    };
    const firstOf = box => {
      partsByNode();
      if (firsts.has(box)) return firsts.get(box);
      const { T, n, parts, partOf } = index;
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
        acceptNode: node => node.nodeType === Node.ELEMENT_NODE && (node.matches('.head, .tcolorbox-title, dt, .tex8web-label, .tex8web-permalink, .footnote-mark')
          || (node.localName.startsWith('mjx-') && node.localName !== 'mjx-container')) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
      });
      let at = -1;
      for (let node; at < 0 && (node = walker.nextNode());) {
        const p = partFor.get(node);
        if (p === undefined) continue;
        for (let i = parts[p].from; i < n && partOf[i] === p; i++) {
          if (/[\p{L}\p{N}]/u.test(T[i])) {
            // (with an opening bracket or quote before it, as "(c) is true")
            at = i;
            while (at > 0 && partOf[at - 1] === p && /[([{“‘"']/u.test(T[at - 1])) at--;
            break;
          }
        }
      }
      firsts.set(box, at);
      return at;
    };
    // A row of a statement's or a proof's first words: up to the end of its
    // paragraph, with "…" when its text goes on (into a display)
    const firstWords = (box, room) => {
      const at = firstOf(box);
      if (at < 0) return null;
      const { T, n, parts, partOf } = index;
      let e = at;
      while (e < n && /[\p{L}\p{N}]/u.test(T[e])) e++;
      const end = T.indexOf('\n', at), next = end < 0 ? null : parts[partOf[end + 1]];
      return draw(rowLayout({ s: at, e, parts: [[at, e]] }, room, { first: true, more: !!next && box.contains(elementOf(next)) }));
    };
    // A proof's box, and its place: its own heading ("Proof of the main
    // lemma"); for a proof named as a statement before it ("Proof
    // (Gauss–Markov)", maybe after a remark), that statement; a name no
    // statement has; for an unnamed proof, the statement just before it
    // (past empty paragraphs), or else its section (section)
    const proofBox = el => {
      const box = el.closest('.newtheorem, .tcolorbox, .proof');
      return box && (box.parentElement.closest('.proof') ?? box);
    };
    const proofPlace = (box, section) => {
      partsByNode();
      if (proofPlaces.has(box)) return proofPlaces.get(box);
      const said = labelText(box.querySelector('.head, .tcolorbox-title') ?? box).replace(/[\s.:]+$/, '');
      const kind = /^\p{L}+/u.exec(said)?.[0] ?? said, name = new RegExp(`^${kind}\\s*\\((.*)\\)$`, 'u').exec(said)?.[1].trim();
      const of = item => ({ show: () => nodes('proofOf', { proof: kind, name: item.show() }), href: section?.href });
      let item = null;
      if (name) item = items.filter(item => item.box && item.name?.trim() === name && item.box.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1);
      else if (said === kind) {
        let prior = box.previousElementSibling;
        while (prior && !prior.matches('.newtheorem, .tcolorbox') && !prior.textContent.trim()) prior = prior.previousElementSibling;
        item = prior && items.find(item => item.box === prior);
      }
      const place = item ? of(item) : said !== kind ? { show: () => document.createTextNode(said), href: section?.href }
        : section && { show: () => nodes('proofIn', { proof: kind, name: section.show() }), href: section.href };
      proofPlaces.set(box, place);
      return place;
    };
    // A match's place: its footnote, what its proof proves, or the theorem,
    // box, or section it is in
    const placeOf = s => {
      const part = index.parts[index.partOf[s]], el = elementOf(part), note = el.closest('.footnotetext');
      if (note) {
        const at = note.querySelector('a[id]');
        return { show: () => document.createTextNode(filled('footnote', { n: text(note.querySelector('.footnote-mark')) })), href: at && `#${at.id}` };
      }
      return index.boxes[index.boxOf[s]] === 'proof' ? proofPlace(proofBox(el), part.place) ?? part.place : part.place;
    };

    // What a statement's row shows on top: the terms a definition marks
    // (\WebTerm), or else the words it sets in another font, each once
    const termsOf = item => {
      if (!item.box || item.group !== 0) return [];
      const inside = items.filter(term => term.where === item && !term.box && term.group === 0);
      const marked = inside.filter(term => term.el.classList?.contains('tex8web-term')), seen = new Set();
      return (marked.length ? marked : inside).filter(term => !seen.has(term.key) && seen.add(term.key));
    };
    // a statement's head split into its kind and number, and its name
    const split = item => {
      const line = item.show(), name = document.createDocumentFragment(), number = document.createDocumentFragment();
      let into = number;
      for (const node of [...line.childNodes]) {
        if (into === number && node.nodeType === Node.TEXT_NODE && node.data.includes('(')) {
          const at = node.data.indexOf('(');
          number.append(node.data.slice(0, at).trimEnd());
          into = name;
          name.append(node.data.slice(at + 1));
          continue;
        }
        into.append(node);
      }
      const last = name.lastChild;
      if (last?.nodeType === Node.TEXT_NODE) last.data = last.data.replace(/\)\s*$/, '');
      return { name, number };
    };
    // The labels that name two statements, as one restated in an appendix:
    // each shows its section
    let twice = null;
    const restated = item => {
      if (twice?.items !== items) {
        const seen = new Set();
        twice = new Set(items.filter(item => item.box && (seen.has(item.key) || !seen.add(item.key))).map(item => item.key));
        twice.items = items;
      }
      return twice.has(item.key);
    };
    // A statement's two lines: on top its terms, its name, or its first
    // words; under them its head, without the name on top, and its section
    // when its label is not its own
    const said = (item, room) => {
      const top = document.createElement('span');
      top.className = 'tex8web-search-line';
      let head = item.show();
      const terms = termsOf(item);
      if (terms.length) terms.forEach((term, i) => top.append(i ? ', ' : '', term.show()));
      else if (item.name) {
        const { name, number } = split(item);
        top.append(name);
        head = number;
      } else {
        const words = firstWords(item.box, room);
        if (!words) return null;
        top.append(...words.childNodes);
        top.first = true;
      }
      if (restated(item) && item.section) head = nodes('statementIn', { name: head, place: item.section.show() });
      return [top, head];
    };
    // How often a defined term is used (tex8webSearch.uses), with an
    // abbreviation given in parentheses right after a marked term, as
    // "positive semi-definite (PSD)". Counted once for each word and kept.
    let usesFor = null;
    const usesOf = term => {
      if (usesFor?.index !== index) {
        usesFor = new Map();
        usesFor.index = index;
      }
      let n = usesFor.get(term.key);
      if (n === undefined) {
        partsByNode();
        const after = term.el.nodeType === Node.ELEMENT_NODE && term.el.classList.contains('tex8web-term') ? term.el.nextSibling : null;
        const abbreviation = after?.nodeType === Node.TEXT_NODE ? /^\s*\(([A-Z][A-Za-z]{1,6})\)/.exec(after.data)?.[1] ?? null : null;
        usesFor.set(term.key, n = tex8webSearch.uses(index, term.label, abbreviation, partFor.get(after) ?? -1));
      }
      return n;
    };
    // The words a query typed, marked in a label's copy (node), as in a
    // row of text (tex8webSearch.labelMarks); a formula's glyph by its class
    const markLabel = (node, terms, item) => {
      const units = [], key = [];
      const walk = n => {
        if (n.nodeType === Node.TEXT_NODE) {
          let k = 0;
          for (const c of n.data) {
            const f = /\s/.test(c) ? ' ' : folded(c);
            for (let j = 0; j < f.length; j++) {
              key.push(f[j]);
              units.push({ text: n, at: k, size: c.length });
            }
            k += c.length;
          }
        } else if (n.localName === 'mjx-c') {
          const f = folded(n.textContent.normalize('NFKC'));
          for (let j = 0; j < f.length; j++) {
            key.push(f[j]);
            units.push({ el: n });
          }
        } else if (n.localName !== 'mjx-assistive-mml') n.childNodes.forEach(walk);
      };
      walk(node);
      const runs = [];
      for (const k of [...tex8webSearch.labelMarks(key.join(''), terms, item)].sort((x, y) => x - y)) {
        const unit = units[k];
        if (unit.el) {
          unit.el.classList.add('tex8web-search-hit');
          continue;
        }
        const run = runs.at(-1);
        if (run && run.text === unit.text && run.end >= unit.at) run.end = Math.max(run.end, unit.at + unit.size);
        else runs.push({ text: unit.text, start: unit.at, end: unit.at + unit.size });
      }
      // (from the end, so that the places before stay good)
      for (const { text, start, end } of runs.reverse()) {
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, end);
        range.surroundContents(document.createElement('mark'));
      }
    };

    // The empty search: the page's kinds of results, each with its count,
    // sections and terms on a line of their own and then the theorems' and
    // boxes' kinds by name. A click puts the kind before the query, keeps
    // the focus in the field, and one Backspace then takes it away again.
    const kindsBox = document.createElement('div');
    kindsBox.id = 'tex8web-search-kinds';
    kindsBox.className = 'tex8web-search-kinds';
    kindsBox.setAttribute('role', 'group');
    kindsBox.setAttribute('aria-label', labels.searchKinds);
    kindsBox.hidden = true;
    body.prepend(kindsBox);
    let kindsOf = null, added = null;
    const drawKinds = () => {
      if (kindsOf === items) return;
      kindsOf = items;
      const printed = new Map([['section', labels.kindSection], ['term', labels.kindTerm], ['equation', labels.kindEquation]]);
      for (const item of items) {
        const kind = tex8webSearch.kindOfItem(item);
        if (!printed.has(kind)) printed.set(kind, /\p{L}+/u.exec(item.label)?.[0] ?? kind);
      }
      if (index.proofs) {
        const box = [...main.querySelectorAll('.newtheorem, .tcolorbox, .proof')].find(box => kindOfBox(box) === 'proof');
        printed.set('proof', /\p{L}+/u.exec(labelText(box.querySelector('.head, .tcolorbox-title')))?.[0] ?? 'proof');
      }
      const first = kind => ['section', 'term'].includes(kind) ? ['section', 'term'].indexOf(kind) : 2;
      const list = [...tex8webSearch.kinds(items, index.proofs)]
        .sort((a, b) => first(a[0]) - first(b[0]) || printed.get(a[0]).localeCompare(printed.get(b[0])));
      kindsBox.replaceChildren(...list.flatMap(([kind, n], i) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'tex8web-search-kind';
        chip.dataset.kind = `${kind}: `;
        chip.setAttribute('aria-description', chip.dataset.kind.trim());
        const count = Object.assign(document.createElement('span'), { textContent: ` ${n.toLocaleString('en')}` });
        chip.append(printed.get(kind), count);
        // (a line of its own for sections and terms: a break as wide as
        // the list)
        const breaks = i && first(kind) === 2 && first(list[i - 1][0]) < 2;
        return breaks ? [Object.assign(document.createElement('span'), { className: 'tex8web-search-break' }), chip] : [chip];
      }));
    };
    // (the field keeps the focus)
    kindsBox.addEventListener('pointerdown', event => event.preventDefault());
    kindsBox.addEventListener('click', event => {
      const chip = event.target.closest('.tex8web-search-kind');
      if (!chip) return;
      input.value = added = chip.dataset.kind;
      input.focus();
      render();
      say(filled('kindAdded', { kind: added.trim() }));
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Backspace' && added && input.value === added && input.selectionStart === input.value.length) {
        event.preventDefault();
        input.value = '';
        render();
      }
      added = null;
    });
    input.addEventListener('blur', () => { added = null; });
    input.addEventListener('input', () => { added = null; });

    // The rows' room: the width of a row's text, inside the rows' inset
    // from the list's sides, and that of a row with "N uses" at its end
    // (css/tex8web.css, in rem)
    let roomFor = 0;
    const rooms = () => {
      const style = getComputedStyle(results), width = results.clientWidth, rem = parseFloat(getComputedStyle(root).fontSize);
      const inset = parseFloat(style.getPropertyValue('--tex8web-search-inset')) * rem;
      const uses = parseFloat(style.getPropertyValue('--tex8web-search-uses')) * rem;
      roomFor = width;
      // (closed, the list has no width: the rows are laid out again as it
      // opens, by the list's ResizeObserver)
      const room = (width || 24 * rem) - 2 * inset;
      return { room, uses: room - uses };
    };

    const count = (k, one, many) => filled(k === 1 ? one : many, { n: k.toLocaleString('en') });
    // the targets of the results that land on text: a text match, or a word
    // in a definition
    let targets = [];
    // One row is highlighted: the row under the mouse once it moves, or the
    // row the arrow keys reached (lit: 'mouse', 'keys', or '' for none).
    // The mouse counts only when it moves, not when the rows scroll under
    // it. The row the mouse left is kept (left) for the arrows to go on
    // from. Enter follows the highlighted row, or else the first.
    let chosen = null, lit = '', left = -1, pointed = '';
    const choices = () => [...results.querySelectorAll('[role="option"]')];
    const choose = (row, how) => {
      chosen?.setAttribute('aria-selected', 'false');
      chosen = row;
      lit = row ? how : '';
      if (!row) return input.removeAttribute('aria-activedescendant');
      row.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', row.id);
      if (how === 'keys') row.scrollIntoView({ block: 'nearest' });
    };
    const forget = () => {
      left = -1;
      choose(null);
    };
    results.addEventListener('pointermove', event => {
      const at = `${event.screenX},${event.screenY}`;
      if (event.pointerType === 'touch' || at === pointed) return;
      pointed = at;
      const row = event.target.closest('[role="option"]');
      if (row && (row !== chosen || lit !== 'mouse')) choose(row, 'mouse');
    });
    // (the mouse's highlight goes as the pointer leaves the search, the
    // tab is hidden, or the window loses the focus)
    const away = () => {
      pointed = '';
      if (lit !== 'mouse') return;
      left = choices().indexOf(chosen);
      choose(null);
    };
    pop.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') away(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) away(); });
    addEventListener('blur', away);
    // A row: an option with a link that holds its line and, under it, its
    // place or a statement's head, and "N uses" after the link. A
    // statement's row is named by its top line and described by the rest.
    // kind: the row's group of results, with a line before each new one.
    let options = 0, group;
    const option = (rows, { line, below, href, land, kind, uses = 0, statement = false }) => {
      const li = document.createElement('li');
      li.id = `tex8web-search-result-${options++}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      // (the text's matches, which the page checks read)
      li.classList.toggle('tex8web-search-split', group !== undefined && kind !== group);
      li.classList.toggle('tex8web-search-text', kind === 'text');
      group = kind;
      const a = document.createElement('a');
      a.href = href ?? '#';
      if (land) a.dataset.target = targets.push(land) - 1;
      a.append(line);
      if (below) a.append(' ', below);
      li.append(a);
      const described = [];
      if (statement) {
        line.id = `${li.id}-name`;
        li.setAttribute('aria-labelledby', line.id);
        below.id = `${li.id}-under`;
        described.push(below.id);
      }
      if (uses) {
        const span = document.createElement('span');
        span.className = 'tex8web-search-uses';
        span.id = `${li.id}-uses`;
        span.setAttribute('aria-hidden', 'true');
        span.textContent = count(uses, 'use', 'uses');
        li.append(span);
        li.classList.add('tex8web-search-counted');
        described.push(span.id);
      }
      if (described.length) li.setAttribute('aria-describedby', described.join(' '));
      rows.push(li);
      return li;
    };
    // The rows after the first 24 that show math are drawn after the
    // first paint, in slices of 4 ms: copying a formula costs about 0.1 ms.
    // (a timer set in a frame's callback runs after that frame is painted)
    let later = [], laterTimer = 0;
    const drawLater = () => {
      laterTimer = 0;
      const t0 = performance.now(), batch = [];
      // (every row of a slice laid out, which reads the page's layout,
      // before any is drawn)
      while (later.length && performance.now() - t0 < 4) {
        const [span, hit, room] = later.shift();
        if (span.isConnected) batch.push([span, rowLayout(hit, room)]);
      }
      for (const [span, row] of batch) span.replaceWith(draw(row));
      if (later.length) laterTimer = setTimeout(drawLater, 0);
    };
    const rowOf = (hit, room, number) => {
      const { T, flags } = index, from = T.lastIndexOf('\n', hit.s - 1) + 1, to = T.indexOf('\n', hit.s);
      let math = false;
      for (let i = from; i < (to < 0 ? index.n : to) && !math; i++) math = (flags[i] & tex8webSearch.MATH) > 0;
      if (number < 24 || !math) return draw(rowLayout(hit, room));
      const span = document.createElement('span');
      span.className = 'tex8web-search-line';
      later.push([span, hit, room]);
      laterTimer ||= requestAnimationFrame(() => { laterTimer = setTimeout(drawLater, 0); });
      return span;
    };
    // At most 60 results that are not text and 100 rows of the text. A
    // render for a new width (quiet) does not say the count again.
    function render(quiet = false) {
      const value = input.value, empty = !value.replaceAll('\\', '').trim();
      forget();
      later = [];
      const show = rows => {
        results.replaceChildren(...rows);
        results.hidden = !rows.length;
        kindsBox.hidden = !empty;
        body.hidden = results.hidden && kindsBox.hidden;
        // (the kinds alone leave the page below them, on a phone)
        body.classList.toggle('tex8web-search-start', !kindsBox.hidden);
        input.setAttribute('aria-expanded', String(choices().length > 0));
        if (kindsBox.hidden) input.removeAttribute('aria-describedby');
        else input.setAttribute('aria-describedby', kindsBox.id);
        modal();
      };
      if (empty) {
        ready();
        drawKinds();
        show([]);
        say('');
        return;
      }
      ready();
      // (the list shown before it is measured: hidden, it has no width)
      body.hidden = results.hidden = false;
      readFont();
      const { room, uses: usesRoom } = rooms(), { dots } = rowFont, lead = textWidth('nnn');
      // (matches of a paragraph share a row when they fit it with "…" on
      // both sides and three characters before, the least lead-in that
      // tex8webSearch.excerptOf tries but none. A formula counts its whole
      // width, up to the row's: reading its atoms for every pair of
      // matches costs more than the rows drawn.)
      const { parts, partOf } = index;
      context.fits = (s, e) => {
        let w = 2 * dots + lead;
        for (let p = s, q; p < e && w <= room; p = q) {
          const part = parts[partOf[p]];
          for (q = p; q < e && partOf[q] === partOf[p];) q++;
          if (!part) continue;
          if (part.tex) w += textWidth(texOf(part, p, q));
          else if (part.chars) w += Math.min(widthIn(part.node), room);
          else w += textWidth(pieceOf(part, p, q));
        }
        return w <= room;
      };
      const result = tex8webSearch.search(context, value) ?? { found: [], rows: [], notes: {}, terms: [] };
      const { rows: lined, notes, kind, terms } = result;
      const rows = [], spoken = [];
      options = 0;
      group = undefined;
      targets = [];
      // (hidden from screen readers, which hear them in the status)
      const note = (content, className) => {
        const li = document.createElement('li');
        li.className = 'tex8web-search-note';
        if (className) li.classList.add(className);
        li.setAttribute('aria-hidden', 'true');
        li.append(content);
        rows.push(li);
      };
      // (what the results are for, when not what was typed)
      if (notes.missing) {
        spoken.push(filled('noSuch', { name: notes.missing.kind, n: notes.missing.number }));
        note(spoken.at(-1));
      }
      const shownFor = notes.corrected ?? notes.shownFor;
      if (shownFor) {
        note(nodes('showingFor', { text: Object.assign(document.createElement('span'), { className: 'tex8web-search-shown', textContent: shownFor }) }));
        spoken.push(filled('showingFor', { text: shownFor }));
      } else if (notes.anyCase) {
        note(labels.caseIgnored);
        spoken.push(labels.caseIgnored);
      }
      // A definition whose term has a row has none of its own, and a
      // statement shown by its first words none when its text has a row
      const defined = new Set(result.found.filter(item => tex8webSearch.kindOfItem(item) === 'term' && item.where?.box).map(item => item.where));
      const placed = new Set(lined.map(hit => index.parts[index.partOf[hit.s]]?.place));
      const found = result.found.filter(item => !(item.box && item.group === 0 && defined.has(item))
        && !(item.box && !item.name && !termsOf(item).length && placed.has(item)));
      // ("thm 2" marks no 2: it was found by its number)
      const marking = terms.length && !(kind && terms.length === 1 && /^\(?\d[\d.]*\)?$/.test(terms[0].text));
      for (const item of found.slice(0, 60)) {
        const used = tex8webSearch.kindOfItem(item) === 'term' ? item : termsOf(item)[0];
        const uses = used ? usesOf(used) : 0;
        const lines = item.box && said(item, uses ? usesRoom : room);
        let line, below;
        if (lines) {
          line = lines[0];
          below = under(lines[1], false);
          if (marking && !line.first) markLabel(line, terms, null);
        } else {
          line = document.createElement('span');
          line.className = 'tex8web-search-name';
          line.append(item.show());
          if (marking) markLabel(line, terms, item);
          if (item.where) below = under(item.where.show());
        }
        option(rows, { line, below, href: item.href, kind: item.group, uses, statement: !!lines, land: item.block && {
          href: item.href, block: item.block, range: () => {
            const range = document.createRange(), region = item.region, rest = item.rest ?? region;
            range.selectNodeContents(region);
            range.setEnd(rest, rest.nodeType === Node.TEXT_NODE ? rest.length : rest.childNodes.length);
            // (a bare word, without the spaces around it)
            if (region.nodeType === Node.TEXT_NODE) range.setStart(region, region.data.search(/\S/));
            if (rest.nodeType === Node.TEXT_NODE) range.setEnd(rest, rest.data.trimEnd().length);
            return range;
          },
        } });
      }
      if (found.length > 60) note(filled('moreMatches', { n: (found.length - 60).toLocaleString('en') }));
      // "proof:" alone lists the proofs, by their first words and what they
      // prove; a match on a proof's head shows its first words
      let listed = 0;
      const row = (at, line, s, e) => {
        const part = index.parts[index.partOf[at]], place = placeOf(at);
        option(rows, { line, below: place && under(place.show()), href: place?.href, kind: 'text',
          land: { href: place?.href, block: part.block, range: () => rangeOf(s, e) } });
      };
      if (kind === 'proof' && !terms.length) {
        // (as counted for the kinds: a box titled Proof is not a proof)
        for (const box of main.querySelectorAll('.newtheorem, .proof')) {
          if (listed === 100) break;
          if (kindOfBox(box) !== 'proof' || box.parentElement.closest('.proof')) continue;
          const at = firstOf(box);
          if (at < 0) continue;
          row(at, firstWords(box, room), at, at + 1);
          listed++;
        }
      }
      // (a proof whose text has a row has no row for its head)
      const heads = lined.slice(0, 100).map(hit => {
        const el = elementOf(index.parts[index.partOf[hit.s]]);
        return index.boxes[index.boxOf[hit.s]] === 'proof' && el.closest('.head') ? proofBox(el) : null;
      });
      const texts = new Set(lined.slice(0, 100).map((hit, k) => !heads[k] && index.boxes[index.boxOf[hit.s]] === 'proof'
        && proofBox(elementOf(index.parts[index.partOf[hit.s]]))));
      lined.slice(0, 100).forEach((hit, number) => {
        const [s, e] = hit.parts[0], head = heads[number];
        if (head && texts.has(head)) return;
        row(hit.s, (head && firstWords(head, room)) || rowOf(hit, room, number), s, e);
      });
      const matches = lined.reduce((sum, row) => sum + row.count, 0);
      const left = matches - lined.slice(0, 100).reduce((sum, row) => sum + row.count, 0);
      if (left > 0) note(filled('moreMatches', { n: left.toLocaleString('en') }));
      const total = found.length + matches + listed;
      if (!total) note(labels.noMatches);
      show(rows);
      body.scrollTop = 0;
      if (!quiet) say([...spoken, total ? count(total, 'result', 'results') : labels.noMatches].join(' '));
    }
    input.addEventListener('input', () => {
      CSS.highlights?.delete('tex8web-found');
      render();
    });
    input.addEventListener('keydown', event => {
      if (results.hidden || event.isComposing) return;
      if (event.key === 'Enter') (chosen ?? choices()[0])?.querySelector('a').click();
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const rows = choices(), n = rows.length, down = event.key === 'ArrowDown';
        if (!n) return;
        // (from nothing, Down goes to the first row and Up to the last; the
        // arrows wrap)
        const from = lit ? rows.indexOf(chosen) : left;
        left = -1;
        choose(rows[from < 0 ? (down ? 0 : n - 1) : (from + (down ? 1 : -1) + n) % n], 'keys');
      }
    });

    // A result is followed as a link to its place, which replaces the
    // page's entry in history, as the table of contents' links do
    // (contents()), and the search closes. On a narrow screen the search
    // leaves with the bar (bar()). A result that lands on text is scrolled
    // to as a link's target is, an em below the window's top; to its
    // block's start instead when that is less than a third of the window
    // above it. The text stays marked until the field changes or the first
    // click after the jump (jumps()). With a phone's keyboard up, the scroll
    // waits until the keyboard has left (its resize of the visual viewport, about 25 ms
    // after the blur on an iPhone): Safari on iPhone dropped a smooth
    // scroll begun while the keyboard was leaving, and the page jumped.
    // The keyboard is told by its size, not by the field's focus, which
    // Safari takes from the field before a tapped result's click.
    // (a phone's keyboard, as the room it takes from the window: pinch zoom
    // also shrinks the visual viewport, by its scale)
    const keyboard = () => Math.max(0, root.clientHeight - visualViewport.height * visualViewport.scale);
    results.addEventListener('click', event => {
      const a = event.target.closest('a');
      if (!a || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      followed = true;
      const up = keyboard() > 100;
      pop.classList.toggle('tex8web-leaving', layout() !== 'wide');
      pop.hidePopover();
      CSS.highlights?.delete('tex8web-found');
      let done = false;
      const go = () => {
        if (done) return;
        done = true;
        follow(a);
      };
      if (!up) return go();
      visualViewport.addEventListener('resize', go, { once: true });
      setTimeout(go, 500);
    });
    const follow = a => {
      const land = targets[a.dataset.target];
      if (!land) return location.replace(a.href);
      const { href, block, range } = land, text = range();
      // (text in the hidden part of a cut footnote: the note opened first)
      const note = text.startContainer.parentElement?.closest('.tex8web-clipped');
      if (note && text.getBoundingClientRect().bottom > note.getBoundingClientRect().bottom) {
        note.querySelector(':scope > .tex8web-note-toggle').click();
      }
      root.classList.add('tex8web-smooth');
      if (href) {
        const old = location.href;
        history.replaceState(history.state, '', href);
        dispatchEvent(new HashChangeEvent('hashchange', { oldURL: old, newURL: location.href }));
      } else dispatchEvent(new Event('tex8web-jump'));
      const top = text.getBoundingClientRect().top, start = block.getBoundingClientRect().top;
      // (css/tex8web.css's --tex8web-text-em)
      const em = parseFloat(getComputedStyle(root).fontSize) * (parseFloat(getComputedStyle(root).getPropertyValue('--tex8web-pdf-scale')) || 1);
      scrollTo({ top: scrollY + (top - start < innerHeight / 3 ? start : top) - em });
      // (around a formula read from its TeX, a static range, which stays
      // around the formula that ui/lazy typesets in its place as it comes
      // into view: a live range collapses as the old node is replaced)
      const { startContainer, startOffset, endContainer, endOffset } = text;
      const whole = startContainer.childNodes[startOffset]?.localName === 'mjx-container' || endContainer.childNodes[endOffset - 1]?.localName === 'mjx-container';
      const mark = whole ? new StaticRange({ startContainer, startOffset, endContainer, endOffset }) : text;
      if (window.Highlight) CSS.highlights.set('tex8web-found', new Highlight(mark));
    };

    // (the popover is manual at every width: a click or tap beside it
    // leaves it open, so that the reader can copy from the page into it)
    const fine = matchMedia('(pointer: fine)'), full = matchMedia('not (min-width: 48rem)');
    const motion = matchMedia('(prefers-reduced-motion: no-preference)');
    let opening = false, followed = false;
    // With a phone's keyboard up, only the visual viewport shrinks (Safari
    // on iPhone, and Chrome on Android by default). The open search is
    // told where the visual viewport starts and how tall the keyboard is
    // (css/tex8web.css). Without the keyboard, or on a page zoomed in by a
    // pinch, the search stays at the layout viewport's top, with the bar
    // and the controls: a fast swipe that bounced at the page's top left
    // Safari's visual viewport off the top, and the search part way down.
    // With the keyboard up, the visual viewport's top is at most the
    // keyboard's height down: during a fast swipe Safari on iOS 27
    // reported tops up to three times as far, and the search followed them
    // off the screen.
    let frame = 0;
    const visible = () => {
      frame = 0;
      const { offsetTop, scale } = visualViewport, room = keyboard();
      const top = room > 100 && scale < 1.01 ? Math.min(Math.max(offsetTop, 0), room) : 0;
      pop.style.setProperty('--tex8web-visible-top', `${top}px`);
      pop.style.setProperty('--tex8web-keyboard', `${room}px`);
    };
    // A finger that moves the page under the search puts a phone's
    // keyboard away, as a phone's own search fields do: with the keyboard
    // up, Safari on iOS 27 moved the window's fixed parts, the bar and the
    // search, down the screen while the page scrolled.
    const dismiss = event => {
      if (document.activeElement === input && keyboard() > 100 && !pop.contains(event.target)) input.blur();
    };
    // The back gesture of Android closes the search, as it closes an auto
    // popover: a manual popover has no close watcher of its own.
    let watcher = null;
    const viewed = () => { frame ||= requestAnimationFrame(visible); };
    // Opening, the search closes the drawer (the drawer opens over an open
    // search, which stays open under its dim), and a short selection on the
    // page is searched for. On a touch screen a kept query opens without
    // the keyboard. Closing forgets the highlighted row, and the focus
    // goes back to the button, unless a result was followed.
    pop.addEventListener('beforetoggle', event => {
      const open = event.newState === 'open';
      const listen = open ? 'addEventListener' : 'removeEventListener';
      visualViewport[listen]('resize', viewed);
      visualViewport[listen]('scroll', viewed);
      document[listen]('touchmove', dismiss, { passive: true });
      watcher?.destroy();
      watcher = null;
      if (open) {
        if (window.CloseWatcher) (watcher = new CloseWatcher()).onclose = () => pop.hidePopover();
        visible();
        followed = false;
        pop.classList.remove('tex8web-leaving', 'tex8web-closing');
        if (toc?.matches(':popover-open')) toc.hidePopover();
        const selection = getSelection(), picked = selection.toString().trim();
        if (picked && picked.length <= 64 && !picked.includes('\n') && !pop.contains(selection.anchorNode)) {
          input.value = picked;
          render();
        } else if (!input.value.replaceAll('\\', '').trim()) render();
        input.autofocus = !input.value || fine.matches;
        // (without the field's focus, the search's own: a screen reader is
        // then inside it, and no keyboard comes up)
        pop.autofocus = !input.autofocus;
        opening = true;
        // (the start of the opening's motion: css/tex8web.css)
        pop.classList.add('tex8web-opening');
      } else {
        cancelAnimationFrame(frame);
        frame = 0;
        forget();
        if (motion.matches) pop.classList.add('tex8web-closing');
        if (!pop.contains(document.activeElement)) return;
        if (followed) document.activeElement.blur();
        else button.focus({ preventScroll: true, focusVisible: false });
      }
    });
    pop.addEventListener('toggle', event => {
      opening = false;
      if (event.newState === 'open') requestAnimationFrame(() => requestAnimationFrame(() => pop.classList.remove('tex8web-opening')));
    });
    // (a closing search drawn until its last transition has ended, as the
    // drawer is: css/tex8web.css)
    const closed = () => {
      if (!pop.getAnimations({ subtree: true }).length) pop.classList.remove('tex8web-closing');
    };
    pop.addEventListener('transitionend', closed);
    pop.addEventListener('transitioncancel', closed);
    // (reopened, the search selects the query kept from before, so that
    // typing replaces it)
    input.addEventListener('focus', () => { if (opening) input.select(); });
    // A tap on the field without the keyboard up focuses it without
    // scrolling: Safari on iPhone scrolled the page under the search to
    // reveal the field, which is at the window's top, and scrolled it back
    // as the keyboard left, over a followed result's scroll. The first tap
    // after the search opened selects the kept query, as the focus does
    // above; a later tap puts the caret at the text's end.
    let tapped = false;
    pop.addEventListener('toggle', () => { tapped = false; });
    input.addEventListener('touchend', event => {
      if (document.activeElement === input || event.touches.length) return;
      event.preventDefault();
      input.focus({ preventScroll: true });
      if (tapped) input.setSelectionRange(input.value.length, input.value.length);
      else input.select();
      tapped = true;
    });
    // / and Command- or Control-K open the search at its field, and / goes
    // back to the field of an open search, closing the drawer over it;
    // Command- or Control-K closes it. None of these keys acts while the
    // picture viewer is open. Escape closes the search, unless a card or
    // the drawer is open, which Escape closes first.
    // Escape keeps the query, which a search field's Escape would clear.
    // (In the capture phase: a card's Escape closes it before the bubble
    // phase.)
    addEventListener('keydown', event => {
      if (event.isComposing || document.querySelector('.tex8web-viewer:popover-open')) return;
      const shown = pop.matches(':popover-open');
      if (event.key === 'Escape') {
        if (!shown) return;
        // (the card closes; the field's Escape would clear the query, and
        // the search's close watcher would close the search too)
        if (document.querySelector('.tex8web-preview:popover-open')) {
          event.preventDefault();
          return;
        }
        // (the drawer over the search, which the field's Escape, with the
        // focus left in it, does not close)
        if (toc?.matches(':popover-open')) {
          event.preventDefault();
          toc.hidePopover();
          return;
        }
        event.preventDefault();
        pop.hidePopover();
        return;
      }
      const k = event.key?.toLowerCase() === 'k' && shortcut(event) && !event.shiftKey;
      if (!k && (event.key !== '/' || shortcut(event) || typing(event.target))) return;
      event.preventDefault();
      if (k && event.repeat) return;
      if (k && shown) return pop.hidePopover();
      if (!shown) pop.showPopover();
      else if (toc?.matches(':popover-open')) toc.hidePopover();
      input.focus();
      input.select();
    }, true);
    // Below 48rem, the page under the search's row and results does not
    // scroll, and the field's text does when it is wider than the field. A
    // swipe that moved the page on a phone also moved the search with the
    // window's top.
    keepStill([pop], () => full.matches, event => event.target === input && input.scrollWidth > input.clientWidth);
    // Below 48rem, the search with results covers the page, which is then
    // left out for screen readers (aria-modal), and Tab goes around the
    // search instead of onto the page under it. The page is not made inert,
    // which restyles all of it (viewer()), at the first character typed and
    // again when the field is emptied. With the query empty, the page shows
    // below the field and stays usable.
    function modal() {
      if (full.matches && !results.hidden) pop.setAttribute('aria-modal', 'true');
      else pop.removeAttribute('aria-modal');
    }
    full.addEventListener('change', modal);
    pop.addEventListener('keydown', event => {
      if (event.key !== 'Tab' || !pop.hasAttribute('aria-modal')) return;
      const stops = [...pop.querySelectorAll('input, button, a[href]')].filter(el => el.checkVisibility());
      const at = stops.indexOf(document.activeElement), last = stops.length - 1;
      if (event.shiftKey ? at > 0 : at > -1 && at < last) return;
      event.preventDefault();
      stops[event.shiftKey ? last : 0]?.focus();
    });
    // A list that fits does not scroll, so that Safari does not bounce it
    // and the wheel over it moves the page beside the sidebar. A sidebar as
    // tall as the window has square corners (css/tex8web.css). The math
    // that scrolls sideways in the results is measured here too (edges()).
    // A change of the list's width lays the rows out again first, with the
    // highlighted row and the list's scroll kept.
    const sized = new ResizeObserver(() => {
      const width = results.clientWidth;
      if (width && width !== roomFor && !results.hidden) {
        const keep = chosen?.id, how = lit, top = body.scrollTop;
        render(true);
        body.scrollTop = top;
        const row = keep && document.getElementById(keep);
        if (row) choose(row, how);
      }
      const scrolls = body.scrollHeight > body.clientHeight + 1, full = pop.offsetHeight >= innerHeight - 1;
      pop.classList.toggle('tex8web-search-scrolls', scrolls);
      pop.classList.toggle('tex8web-full', full);
      if (!scrolls) body.scrollTop = 0;
      fade([...results.querySelectorAll(scrolling)]);
    });
    sized.observe(pop);
    sized.observe(results);
  }

  // preview cards: pointing at a link to something on the page (a \ref,
  // \eqref, \cite, footnote mark, or section), or reaching the link with
  // Tab, shows a copy of the target in a card. On a touch screen, the first
  // tap shows the card, and the second tap, or a tap on the card, follows
  // the link. On a wide screen, a link to a footnote beside the text tints
  // the footnote in place of a card while any of it is on screen.
  const here = a => a.pathname === location.pathname && a.hash && target(a);
  const previewable = 'a[href*="#"]:not(.tex8web-permalink, #tex8web-toc a, #tex8web-search a, .footnotetext .footnote-mark a, .tex8web-preview a)';
  const blank = el => !el.textContent.trim() && !el.querySelector('img, svg, mjx-container');
  // the last of el's nodes that shows anything, if it is an element: not a
  // space, a comment, or an empty anchor
  const endOf = el => {
    let node = el.lastChild;
    while (node && (node.nodeType === Node.ELEMENT_NODE ? blank(node) && !node.matches('img, svg, mjx-container')
      : node.nodeType !== Node.TEXT_NODE || !node.data.trim())) node = node.previousSibling;
    return node?.nodeType === Node.ELEMENT_NODE ? node : null;
  };

  // a link's target: a theorem, box, or table, an equation (tex4ht's anchor
  // is right before it), a reference (its label and entry), a figure, a
  // footnote, or a heading and the element after it
  function previewOf(a) {
    let el = target(a);
    const next = el.nextElementSibling;
    if (el.matches('a:empty') && next?.matches('.mathjax-env, .mathjax-block')) return [next];
    const heading = el.closest('h1, h2, h3, h4, h5, h6');
    if (heading) {
      let after = heading.nextElementSibling;
      while (after && blank(after)) after = after.nextElementSibling;
      return [heading, after].filter(Boolean);
    }
    el = el.closest('.newtheorem, .tcolorbox, .table, figure, aside, dt, dd, li') || el;
    if (el.matches('dt') && el.nextElementSibling?.matches('dd')) return [el, el.nextElementSibling];
    if (el.matches('dd') && el.previousElementSibling?.matches('dt')) return [el.previousElementSibling, el];
    return [el];
  }

  // a copy of el for the card, without ids, which the page already has,
  // except a box's, which its colors and frame are styled by. The card is
  // last on the page, so getElementById still finds the original box. A
  // footnote is copied as in the text, not beside it.
  function copyOf(el) {
    const copy = el.cloneNode(true);
    if (!copy.matches('.tcolorbox')) copy.removeAttribute('id');
    copy.querySelectorAll('[id]').forEach(child => child.removeAttribute('id'));
    copy.querySelectorAll('.tex8web-permalink').forEach(child => child.remove());
    copy.classList.remove('tex8web-sidenote', 'tex8web-clipped');
    copy.style.top = '';
    copy.querySelector(':scope > .tex8web-note-toggle')?.remove();
    settled(copy);
    // a picture's tabindex and role, for opening it: the copy has no
    // listeners
    copy.querySelectorAll('[tabindex][role="button"]').forEach(child => {
      child.removeAttribute('tabindex');
      child.removeAttribute('role');
    });
    return copy;
  }

  function previews() {
    const card = document.createElement('div');
    card.className = 'tex8web-preview';
    card.id = 'tex8web-preview';
    card.popover = 'manual';
    card.setAttribute('role', 'tooltip');
    document.body.append(card);
    // whether the card scrolls (css/tex8web.css): its box changes size
    // when its content goes over or under its greatest height
    new ResizeObserver(() => card.classList.toggle('tex8web-preview-scrolls', card.scrollHeight > card.clientHeight + 1)).observe(card);
    // shown: the link whose card, or tinted footnote, is shown. tapped:
    // the page's scroll when a tap showed the card
    let shown, tinted, tapped = null, timer;
    const hide = () => {
      clearTimeout(timer);
      if (!shown) return;
      shown.removeAttribute('aria-describedby');
      if (tinted) tinted.classList.remove('tex8web-pointed');
      else card.hidePopover();
      shown = tinted = tapped = null;
    };
    // the left and right edges of the text: the body's content box
    const column = () => {
      const box = document.body.getBoundingClientRect(), style = getComputedStyle(document.body);
      return [box.left + parseFloat(style.paddingLeft), box.right - parseFloat(style.paddingRight)];
    };
    // the footnote of a's target if it is beside the text and at least a
    // line of it in view: the tint shows where it is, and a scroll shows
    // the rest. Not one in a table, figure, box, or formula, at the end of
    // the page
    const beside = a => {
      const note = target(a).closest('.tex8web-sidenote');
      if (!note) return null;
      const box = note.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(note.querySelector('p') ?? note).lineHeight) || 1;
      return box.left >= column()[1] && Math.min(box.bottom, innerHeight) - Math.max(box.top, 0) >= line ? note : null;
    };
    // y, the pointer's height in the window, picks the line of a link that
    // wraps; the keyboard's card is placed from the first line
    const show = (a, y) => {
      hide();
      shown = a;
      tinted = beside(a);
      if (tinted) {
        tinted.classList.add('tex8web-pointed');
        a.setAttribute('aria-describedby', noteId(tinted));
        return;
      }
      card.replaceChildren(...previewOf(a).map(copyOf));
      // no space below the last line: the bottom margins of the elements
      // that end the card, such as a display's at the end of a theorem,
      // which collapses through the paragraph and the theorem. Not inside
      // a formula, or inside an element with a padding or border below, as
      // a box, where that space shows
      for (let end = card.lastElementChild; end;) {
        end.style.setProperty('margin-bottom', '0', 'important');
        const style = getComputedStyle(end);
        end = end.localName !== 'mjx-container' && !parseFloat(style.paddingBottom)
          && !parseFloat(style.borderBottomWidth) ? endOf(end) : null;
      }
      // (a link back to a, a footnote's mark, would only scroll to a)
      for (const back of card.querySelectorAll('a[href]')) if (here(back) && target(back) === a) back.removeAttribute('href');
      // at most as wide as the text, so that a long card's text lines up
      // with the page's, and its border and padding hang out on both sides
      const [left, right] = column();
      card.style.maxWidth = `${right - left}px`;
      card.style.left = card.style.top = '0';
      card.style.paddingLeft = card.style.paddingRight = '';
      card.showPopover();
      // room in the padding for the text of a \makebox of no width that
      // passes the card's text, as a label hung in the margin, which the
      // card's scroll would cut. Not text that a table or a display in the
      // card clips
      const hung = [...card.querySelectorAll('.tex8web-makebox > span')]
        .filter(text => text.parentElement.closest(`${scrolling}, .tex8web-preview`) === card).map(text => text.getBoundingClientRect());
      if (hung.length) {
        const start = card.getBoundingClientRect().left + card.clientLeft, padded = getComputedStyle(card);
        const before = start + parseFloat(padded.paddingLeft) - Math.min(...hung.map(r => r.left));
        const after = Math.max(...hung.map(r => r.right)) - (start + card.clientWidth - parseFloat(padded.paddingRight));
        if (before > 0) card.style.paddingLeft = `${parseFloat(padded.paddingLeft) + before}px`;
        if (after > 0) card.style.paddingRight = `${parseFloat(padded.paddingRight) + after}px`;
      }
      // a copy has its original's fade marks, but the card may be wider
      fade([...card.querySelectorAll(scrolling)]);
      const lines = [...a.getClientRects()];
      const line = lines.find(box => y >= box.top && y <= box.bottom) || lines[0];
      const width = card.offsetWidth, height = card.offsetHeight, style = getComputedStyle(card);
      const inset = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
      // its point at 1/e of its width over the middle of the line, kept
      // over the text and its border and padding, and in the window
      const x = Math.max(left - inset, Math.min((line.left + line.right) / 2 - width / Math.E, right + inset - width));
      card.style.left = `${Math.max(0, Math.min(x, root.clientWidth - width))}px`;
      const below = line.bottom + 6 + height <= innerHeight || line.top - 6 - height < 0;
      card.style.top = `${below ? line.bottom + 6 : line.top - 6 - height}px`;
      a.setAttribute('aria-describedby', card.id);
    };
    const link = el => {
      const a = el.closest?.(previewable);
      return a && here(a) ? a : null;
    };
    document.addEventListener('pointerover', event => {
      const a = link(event.target);
      if (event.pointerType === 'touch' || !(a || card.contains(event.target))) return;
      clearTimeout(timer);
      if (a && a !== shown) timer = setTimeout(() => show(a, event.clientY), 50);
    });
    // (a pointer that leaves a link before its card opens stops the card,
    // also when no card is shown)
    document.addEventListener('pointerout', event => {
      const to = event.relatedTarget, from = link(event.target);
      if (!from && !card.contains(event.target)) return;
      if (to && (card.contains(to) || link(to) === (shown || from))) return;
      clearTimeout(timer);
      timer = setTimeout(hide, 200);
    });
    // input: the last key pressed, or the type of the last pointer. A card
    // opens on focus only after Tab. A click or a tap focuses a link too,
    // and a link followed to a link (a footnote's mark) focuses its target,
    // which Safari marks as focus-visible.
    let input;
    document.addEventListener('focusin', event => {
      const a = link(event.target);
      if (a && input === 'Tab' && a.matches(':focus-visible')) show(a);
      else if (!card.contains(event.target)) hide();
    });
    // A touch beside the card closes it at once, since Safari on iOS sends
    // no click for a tap on plain text. That tap's click, caught in the
    // capture phase, does nothing else. A later click from the keyboard is
    // not blocked: its detail, the click count, is 0.
    let closing = null;
    document.addEventListener('pointerdown', event => {
      input = event.pointerType;
      closing = input === 'touch' && shown && !card.contains(event.target) && !link(event.target)
        ? event.target : null;
      if (closing) hide();
    });
    document.addEventListener('click', event => {
      const a = link(event.target);
      if (event.target === closing && event.detail) {
        event.preventDefault();
        event.stopPropagation();
      } else if (a && input === 'touch' && a !== shown) {
        event.preventDefault();
        show(a, event.clientY);
        tapped = scrollY;
      } else if (!card.contains(event.target)) {
        hide();
      }
    }, true);
    // A tap on the card, but not on a link in it, follows the card's link.
    // A mouse click does nothing, so that the card's text can be selected.
    // (A listener on the card itself: Safari on iOS sends a click for a tap
    // only inside an element with one)
    card.addEventListener('click', event => {
      if (input === 'touch' && !event.target.closest('a[href]')) shown.click();
    });
    document.addEventListener('keydown', event => {
      input = event.key;
      if (event.key === 'Escape') hide();
    });
    // but not on the scroll that brings a focused link into view, nor on a
    // scroll of a few px after a tap: Safari on iOS does not focus a tapped
    // link, and a finger may move the page between two taps
    addEventListener('scroll', () => {
      if (shown !== document.activeElement && !(tapped !== null && Math.abs(scrollY - tapped) < 10)) hide();
    }, { passive: true });
  }

  // A click on a # link, or a tap on the heading that is its link on a
  // narrow screen (css/tex8web.css), copies the link's address and puts it
  // in the address bar, in place of the history entry's, with no scroll:
  // the heading is already on screen. :target does not change, so the
  // highlight stays on the last link's target. Once the copy is done, as a
  // page opened from a file may be refused the clipboard, the # turns into
  // a check for 1.5 s on a wide screen, and "Link copied" shows as long by
  // the heading on a narrow one. On both, the heading is tinted as long
  // (a theorem's head, or a box whole, as its :target highlight). A click
  // with a modifier key, as to open a new tab, is left to the browser. The note is a live region on every
  // screen, so screen readers say it; it is emptied once it fades. A
  // second copy empties it and fills it in the next task, as most screen
  // readers do not say a text that is set again unchanged.
  function permalinks() {
    const note = document.createElement('div');
    note.className = 'tex8web-copied';
    note.setAttribute('role', 'status');
    document.body.append(note);
    // checked: the # link that holds a check; tap: the x of the last click
    // or tap, if a pointer made it; tinted: the heading tinted with the note
    let timer, checked = null, tap = null, tinted = null;
    // the # as it was, at once, as soon as its check has faded: the # stays
    // transparent while it holds a check (css/tex8web.css), and its color
    // transition applies only then, so that a later change of theme or
    // width does not fade the # either
    const unchecked = () => {
      checked?.classList.remove('tex8web-checked');
      checked?.querySelector('svg').remove();
      checked = null;
    };
    const untinted = () => {
      tinted?.classList.remove('tex8web-tint', 'tex8web-tinted');
      tinted = null;
    };
    // On a narrow screen, the note is a callout over the tapped heading's
    // first line, its point at the tap, or under its last line where the
    // window's top or the controls bar leaves no room above. Near the
    // column's edge, it meets the edge, with a square corner and its point
    // down its side. block: the tinted heading or box
    const place = (a, block) => {
      const heading = a.parentElement;
      // the heading's lines, from its text and math, without the #
      const range = document.createRange(), lines = [];
      const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (a.contains(n) || !n.textContent.trim() || n.parentElement.closest('mjx-container')) continue;
        range.selectNodeContents(n);
        lines.push(...[...range.getClientRects()].filter(r => r.width && r.height));
      }
      lines.push(...[...heading.querySelectorAll('mjx-container, img')].map(el => el.getBoundingClientRect()));
      const box = block.getBoundingClientRect(), style = getComputedStyle(block);
      const left = box.left + parseFloat(style.paddingLeft), right = box.right - parseFloat(style.paddingRight);
      // (a box: from its frame's top to its title's bottom)
      const first = block !== heading || !lines.length ? box.top : Math.min(...lines.map(r => r.top));
      const last = block !== heading || !lines.length ? heading.getBoundingClientRect().bottom
        : Math.max(...lines.map(r => r.bottom));
      const bar = document.querySelector('.tex8web-controls:not(.tex8web-away)')?.getBoundingClientRect();
      const roof = Math.max(0, bar?.bottom ?? 0);
      // (the point is 7px high; a corner's radius 6px, or a squircle's
      // 10.8px, which leaves the edge as late, and the point 10px wide, in
      // css/tex8web.css)
      const [width, height, point, near] = [note.offsetWidth, note.offsetHeight, 7, 11];
      const below = first - height - point < roof;
      note.toggleAttribute('data-below', below);
      const at = tap ?? (left + right) / 2;
      const corner = at - left < near ? 'left' : right - at < near ? 'right' : null;
      const x = corner === 'left' ? left : corner === 'right' ? right - width
        : Math.min(Math.max(at - width / 2, left), right - width);
      if (corner) note.dataset.corner = corner;
      else delete note.dataset.corner;
      note.style.setProperty('--tex8web-point', `${at - x}px`);
      note.style.left = `${x + scrollX}px`;
      note.style.top = `${(below ? last + point : first - height - point) + scrollY}px`;
    };
    const show = a => {
      clearTimeout(timer);
      if (checked !== a) unchecked();
      untinted();
      // (not shown empty, at the last place, until it is filled)
      note.classList.remove('tex8web-shown');
      note.textContent = '';
      timer = setTimeout(() => {
        note.textContent = labels.linkCopied;
        note.classList.add('tex8web-shown');
        const heading = a.parentElement;
        tinted = heading.matches('.tcolorbox-title') ? heading.parentElement : heading;
        tinted.classList.add('tex8web-tint', 'tex8web-tinted');
        if (layout() === 'wide') {
          const style = getComputedStyle(a), font = `${style.fontStyle} ${style.fontWeight} 100px ${style.fontFamily}`;
          if (!a.querySelector('svg')) a.append(check(font));
          a.classList.add('tex8web-checked');
          checked = a;
        } else place(a, tinted);
        timer = setTimeout(() => {
          note.classList.remove('tex8web-shown');
          checked?.classList.remove('tex8web-checked');
          tinted?.classList.remove('tex8web-tinted');
          timer = setTimeout(() => {
            unchecked();
            timer = setTimeout(() => {
              note.textContent = '';
              untinted();
            }, faded() / 2);
          }, faded() / 2);
        }, 1500);
      });
    };
    // A check three quarters as high as the # in a font, with strokes 1.5
    // times as wide as the #'s bars, in ems: a check as high and as thin
    // as the # looks larger and lighter than the open #. Its weight (the
    // middle of its two strokes, by their lengths) is on the #'s (the
    // centroid of the glyph's ink), lowered by 6% of the #'s height, where
    // it looks centered. It follows the # and is moved back by a negative
    // margin, then gives the room back on its right, so that the line
    // keeps its width. The #'s bars are measured as its other strokes
    // slant: the median of the short runs of ink down the columns of the
    // glyph drawn 100px high, each run the sum of its pixels' coverage.
    const check = font => {
      const canvas = document.createElement('canvas'), c = canvas.getContext('2d');
      c.font = font;
      const glyph = c.measureText('#');
      const left = -glyph.actualBoundingBoxLeft, top = -glyph.actualBoundingBoxAscent;
      const right = glyph.actualBoundingBoxRight, height = glyph.actualBoundingBoxDescent - top;
      canvas.width = Math.ceil(right - left) + 2;
      canvas.height = Math.ceil(height) + 2;
      // (a new size resets the context's font)
      c.font = font;
      c.fillText('#', 1 - left, 1 - top);
      const ink = c.getImageData(0, 0, canvas.width, canvas.height).data, runs = [];
      let mass = 0, mx = 0, my = 0;
      for (let x = 0; x < canvas.width; x++) {
        let sum = 0;
        for (let y = 0; y <= canvas.height; y++) {
          const alpha = y < canvas.height ? ink[4 * (y * canvas.width + x) + 3] / 255 : 0;
          // (less is noise, which a browser that guards against
          // fingerprinting, as Safari in a private window, adds to a
          // canvas read back)
          if (alpha > 0.05) {
            sum += alpha;
            mass += alpha;
            mx += alpha * (x + 0.5);
            my += alpha * (y + 0.5);
          } else if (sum) {
            if (sum < height / 4) runs.push(sum);
            sum = 0;
          }
        }
      }
      runs.sort((p, q) => p - q);
      // (a canvas that reads back filled or random, as in Tor Browser, has
      // ink in a corner, where none was drawn, and one that reads back
      // empty has no runs: then the bars of Latin Modern's #, a twentieth
      // of its height, and the middle of its box)
      const broken = ink[3] / 255 > 0.05 || !runs.length;
      const stroke = 1.5 * (broken ? height / 20 : runs[runs.length >> 1]);
      const center = broken ? [(left + right) / 2, top + height / 2] : [mx / mass - 1 + left, my / mass - 1 + top];
      // the corners of the check's path in a box 1 high, half a stroke
      // inside its box: a short arm at 45 degrees and a long one steeper
      const side = 0.75 * height, inner = side - stroke, width = 1.111 * inner + stroke;
      const points = [[0, 0.556], [0.444, 1], [1.111, 0]].map(([x, y]) => [stroke / 2 + x * inner, stroke / 2 + y * inner]);
      const length = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
      const [l1, l2] = [length(points[0], points[1]), length(points[1], points[2])];
      const weight = [0, 1].map(i => (l1 * (points[0][i] + points[1][i]) + l2 * (points[1][i] + points[2][i])) / 2 / (l1 + l2));
      // (the svg's top left, from the glyph's origin, with y down)
      const [x0, y0] = [center[0] - weight[0], center[1] - weight[1] + 0.06 * height];
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', `M${points.map(p => p.join(' ')).join('L')}`);
      svg.append(path);
      svg.setAttribute('viewBox', `0 0 ${width} ${side}`);
      svg.setAttribute('stroke-width', stroke);
      svg.setAttribute('aria-hidden', 'true');
      const em = n => `${n / 100}em`;
      Object.assign(svg.style, { width: em(width), height: em(side), marginLeft: em(x0 - glyph.width),
        marginRight: em(glyph.width - x0 - width), verticalAlign: em(-(y0 + side)) });
      return svg;
    };
    // (in the capture phase, so that the other features' click listeners
    // see the click as handled; after previews(), whose tap that closes a
    // card is not followed)
    document.addEventListener('click', event => {
      const a = event.target.closest?.('a.tex8web-permalink');
      if (!a || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      // (a click from the keyboard has no place)
      tap = event.detail ? event.clientX : null;
      history.replaceState(history.state, '', a.href);
      navigator.clipboard?.writeText(a.href).then(() => show(a), () => {});
    }, true);
  }

  // A formula as text in one line, as x^2, a_{ij}, x_i^2, (a+b)/(c+d),
  // ∑_{i=1}^n x_i, √(x+1), and (1 2; 3 4) for a matrix, with plain letters
  // for math italic ones. Bold, double-struck, and other letters keep
  // their forms. mathText(math) reads an mjx-container, or a copy of a part
  // of one, and changes nothing in it; with lines, each row of a table that
  // makes up a display is a line of its own. Equation numbers, the
  // assistive MathML, and a \phantom are left out. The text is the same
  // for math typeset in the browser and prerendered, where "Fewer
  // elements" (CONTRIBUTING.md) leaves a token of one character as its
  // mjx-c, and a script after its base as a sibling: an mjx-script, or an
  // mjx-c raised or lowered by its own vertical-align. A raised script is
  // a superscript. An mjx-script that holds an mjx-spacer holds both, the
  // superscript first.
  const mathText = (() => {
    // (the atoms' text, tex8web-search.js)
    const { kindOf, atom, part, scripts, withScripts, accented, root, write, line, styled } = tex8webSearch;
    // invisible times, separator, and plus. Function application becomes
    // a space before what it applies to, as exp x
    const INVISIBLE = /[⁢-⁤]/g, APPLY = '⁡';
    // the combining mark of an accent above or below (accented)
    const ABOVE = { 'ˆ': '̂', '^': '̂', 'ˇ': '̌', '˘': '̆', '˜': '̃', '~': '̃', '¯': '̄',
      'ˉ': '̄', '‾': '̅', '―': '̅', '˙': '̇', '¨': '̈', '´': '́', 'ˊ': '́', '`': '̀',
      'ˋ': '̀', '˚': '̊', '→': '⃗', '⃗': '⃗' };
    const BELOW = { '_': '̲', '‾': '̲', '―': '̲', '¯': '̱', 'ˍ': '̱' };
    // braces above or below, kept as characters after the group
    const BRACES = new Set('⏞⏟⎴⎵⏜⏝⏠⏡');
    const SKIP = /^mjx-(assistive-mml|mphantom|labels|break)$/;

    // the character that an mjx-c, or a symbol drawn in pieces, stands
    // for, named in its class: MathJax draws … as ". . .", and ‖ as ∥.
    // For the search's fonts, a capital in a calligraphic font (a class
    // that ends in -C or -CB, as the page's math fonts name it) is the
    // script letter.
    let script = false;
    const char = el => {
      const code = el.className.match(/\bmjx-c([0-9A-F]+)\b/i)?.[1];
      if (!code) return el.textContent;
      const c = String.fromCodePoint(parseInt(code, 16));
      return script && /^[A-Z]$/.test(c) && /(?:^|\s)[A-Z]+-CB?(?:\s|$)/.test(el.className)
        ? styled(c, 's') : c;
    };
    const chars = node => node.nodeType === Node.TEXT_NODE ? node.data
      : node.nodeType !== Node.ELEMENT_NODE || SKIP.test(node.localName) ? ''
      : /^mjx-(c|stretchy-[vh])$/.test(node.localName) ? char(node)
      : [...node.childNodes].map(chars).join('');
    // a length in an element's style, in em (in calc(), its first number)
    const lengths = {};
    const style = (el, name) => {
      const m = el.getAttribute('style')?.match(lengths[name] ??= new RegExp(`(?:^|;)\\s*${name}:\\s*(?:calc\\()?\\s*(-?[\\d.]+)`));
      return m ? +m[1] : null;
    };
    const raised = el => style(el, 'vertical-align') > 0;
    // a cell's padding on one side, in em: .4em from MathJax's CSS, or the
    // table's spacing in its style, as 0 between the halves of an alignment
    const padding = (cell, side) => {
      if (cell.hasAttribute('extra')) return 0;
      const length = cell.style[`padding${side}`];
      return length ? parseFloat(length) || 0 : 0.4;
    };
    const isRow = el => /^mjx-m(labeled)?tr$/.test(el.localName);
    const isCell = el => el.localName === 'mjx-mtd';
    const own = (node, selector) => node.querySelector(`:scope > ${selector}`);
    // whether a table makes up its formula, or a cell of a table
    const alone = table => {
      for (let n = table; n.parentElement && !/^mjx-(math|container|mtd)$/.test(n.localName); n = n.parentElement) {
        if ([...n.parentElement.childNodes].some(k => k !== n && chars(k).trim())) return false;
      }
      return true;
    };

    const token = text => {
      const t = text.replace(INVISIBLE, '');
      return t === APPLY ? [atom('', 'a')] : t ? [atom(t)] : [];
    };

    // the scripts { sup, sub } in an mjx-script, by its role: both, apart
    // at its mjx-spacer, or one
    // (a script of one character is an mjx-c, raised by itself)
    const scriptOf = (el, role) => {
      if (el.localName === 'mjx-c') return { [role]: token(char(el)) };
      if (el.localName !== 'mjx-script') return { [role]: seq([el], false) };
      const kids = [...el.childNodes];
      const at = kids.findIndex(k => k.localName === 'mjx-spacer');
      return at < 0 ? { [role]: seq(kids, false) } : { sup: seq(kids.slice(0, at), false), sub: seq(kids.slice(at + 1), false) };
    };
    // MathJax's mmultiscripts: its scripts before or after the base, in
    // three rows, superscripts, a spacer, and subscripts
    const multi = el => {
      const rows = [...el.children];
      return { sup: seq(rows.slice(0, 1), false), sub: seq(rows.slice(2, 3), false) };
    };

    // the atoms of a list of nodes: rows apart by "; ", or on lines of
    // their own, and a space between cells with a gap between them
    function seq(nodes, lines) {
      const out = [];
      let prev = null, base = 0;
      for (const kid of nodes) {
        if (prev && isRow(prev) && isRow(kid)) out.push(lines ? atom('\n', 'nl') : atom('; ', 's'));
        else if (prev && isCell(prev) && isCell(kid) && padding(prev, 'Right') + padding(kid, 'Left') > 0.05) out.push(atom(' ', 's'));
        const atoms = one(kid, lines);
        if (atoms[0]?.k === '^') out.push(...withScripts(out.splice(base), atoms[0]));
        else {
          // (an empty element is a base too, as in {}^{14}C)
          if (atoms.length || kid.nodeType === Node.ELEMENT_NODE) base = out.length;
          out.push(...atoms);
        }
        if (kid.nodeType === Node.ELEMENT_NODE) prev = kid;
      }
      return out;
    }

    // the atoms of one node
    function one(node, lines) {
      if (node.nodeType === Node.TEXT_NODE) return node.data ? [atom(node.data, /\n/.test(node.data) ? 's' : kindOf(node.data.trim()))] : [];
      if (node.nodeType !== Node.ELEMENT_NODE || SKIP.test(node.localName)) return [];
      const tag = node.localName, kids = [...node.childNodes], elements = [...node.children];
      if (tag === 'mjx-c') {
        const t = char(node);
        return t && style(node, 'vertical-align') !== null ? [{ k: '^', [raised(node) ? 'sup' : 'sub']: [atom(t)] }] : token(t);
      }
      if (/^mjx-(mi|mo|ms|stretchy-[vh])$/.test(tag)) return token(chars(node));
      if (tag === 'mjx-mn') return chars(node) ? [atom(chars(node), 'n')] : [];
      if (tag === 'mjx-mtext') {
        const t = chars(node);
        return t ? [atom(t, /\s/.test(t) ? 's' : 'i')] : [];
      }
      if (tag === 'mjx-mspace') return style(node, 'width') >= 0.5 ? [atom(' ', 's')] : [];
      if (tag === 'mjx-mtable') return seq(kids, lines && alone(node));
      if (tag === 'mjx-script') return [{ k: '^', ...scriptOf(node, raised(node) ? 'sup' : 'sub') }];
      const limits = /^mjx-m(under|over|underover)$/.test(tag);
      // a base with its script last: msub, msup, msubsup, and scripts
      // under and over placed as scripts, as ∑ in the text
      if (/^mjx-msu(b|p|bsup)$/.test(tag) || (limits && node.getAttribute('limits') === 'false')) {
        if (elements.length < 2) return seq(kids, lines);
        return withScripts(seq(elements.slice(0, -1), false), scriptOf(elements.at(-1), /sub$|under$/.test(tag) ? 'sub' : 'sup'));
      }
      if (limits) {
        // munderover: mjx-over, then mjx-box > mjx-munder; munder: mjx-row >
        // mjx-base, mjx-row > mjx-under; mover: mjx-over, mjx-base
        const inner = tag === 'mjx-munderover' ? own(node, 'mjx-box > mjx-munder') : node;
        const base = inner && (own(inner, 'mjx-row > mjx-base') || own(inner, 'mjx-base'));
        if (!base) return seq(kids, lines);
        const under = own(inner, 'mjx-row > mjx-under'), over = own(node, 'mjx-over');
        let atoms = seq([base], false);
        const above = over && ABOVE[chars(over).trim()], below = under && BELOW[chars(under).trim()];
        if (above || below) atoms = [accented(atoms, (above ?? '') + (below ?? ''))];
        const brace = el => el && BRACES.has(chars(el).trim()) && chars(el).trim();
        if (brace(under) || brace(over)) atoms = [atom(write(atoms) + (brace(over) || brace(under)), 'g')];
        const parts = { sub: !below && !brace(under) && under ? seq([under], false) : null,
          sup: !above && !brace(over) && over ? seq([over], false) : null };
        return parts.sub || parts.sup ? withScripts(atoms, parts) : atoms;
      }
      if (tag === 'mjx-mfrac') {
        // (its own parts, not those of a fraction inside it)
        const mine = name => [...node.querySelectorAll(name)].find(el => el.closest('mjx-mfrac') === node);
        const num = mine('mjx-num'), den = mine('mjx-den');
        if (!num || !den) return seq(kids, lines);
        const n = seq([num], false), d = seq([den], false);
        // a fraction without a line, as a binomial coefficient, has its
        // parts apart. A bevelled one, as \nicefrac, has no mjx-frac
        if (mine('mjx-frac') && !mine('mjx-line')) return [...n, atom(' ', 's'), ...d];
        return [atom(`${part(n, 'numerator')}/${part(d, 'denominator')}`, 'f')];
      }
      if (tag === 'mjx-msqrt' || tag === 'mjx-mroot') {
        const box = own(node, 'mjx-sqrt > mjx-box');
        if (!box) return seq(kids, lines);
        const index = own(node, 'mjx-root');
        return [root(index ? seq([index], false) : [], seq([box], false))];
      }
      if (tag === 'mjx-mmultiscripts') {
        const before = own(node, 'mjx-prescripts'), after = own(node, 'mjx-scripts');
        const base = seq(elements.filter(el => el !== before && el !== after), false);
        return [...before ? [atom(scripts(multi(before)), 's')] : [], ...after ? withScripts(base, multi(after)) : base];
      }
      return seq(kids, lines);
    }

    return (math, lines = false, fonts = false) => {
      script = fonts;
      try {
        return line(seq([...math.childNodes], lines));
      } finally {
        script = false;
      }
    };
  })();

  // A copy of a selection with math holds each formula in one line
  // (mathText, above), in the line of the text around it. A display has
  // lines of its own, a line for each row of a table that makes up the
  // display, with each number a space after its row. A browser's copy
  // follows the boxes of the layout, so each stacked part, each number,
  // and the assistive MathML MathJax may add start a line of their own.
  // So the copy is made here, from a copy of the selection with each
  // formula replaced by its text, laid out off the screen for its
  // innerText.
  function copying() {
    // a formula's text, or a display's lines
    const flat = math => {
      if (!math.hasAttribute('display')) return document.createTextNode(mathText(math));
      // (mjx-labels has a row for each row of its table, empty for a row
      // without a number. A copy of a selection that starts in the table
      // holds only its last rows, so the rows are paired from the end. One
      // that starts after the table holds numbers alone)
      for (const labels of math.querySelectorAll('mjx-labels')) {
        const rows = [...labels.parentElement.querySelectorAll(':scope > mjx-table > mjx-itable > *')].reverse();
        const numbers = [...labels.querySelectorAll(':scope > mjx-itable > *')].map(label => label.textContent);
        if (!rows.length) {
          labels.replaceWith(numbers.filter(Boolean).join('\n'));
          continue;
        }
        numbers.reverse().forEach((number, i) => {
          if (number && rows[i]) rows[i].append(` ${number}`);
        });
        labels.remove();
      }
      const lines = document.createElement('div');
      for (const line of mathText(math, true).split('\n').filter(line => line.trim())) {
        lines.append(Object.assign(document.createElement('div'), { textContent: line }));
      }
      return lines;
    };
    const element = node => node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    document.addEventListener('copy', event => {
      const selection = getSelection();
      if (!event.clipboardData || selection.isCollapsed) return;
      const box = document.createElement('div');
      let found = false;
      for (let i = 0; i < selection.rangeCount; i++) {
        const range = selection.getRangeAt(i);
        let part = range.cloneContents();
        const within = element(range.commonAncestorContainer).closest('mjx-container');
        if (within) {
          const math = within.cloneNode(false);
          math.append(part);
          part = flat(math);
          found = true;
        } else {
          for (const math of part.querySelectorAll('mjx-container')) {
            math.replaceWith(flat(math));
            found = true;
          }
        }
        box.append(part);
      }
      if (!found) return;
      // (fixed, so that the page's height and scrolling stay as they are;
      // with the white space of the element the selection is in, which
      // keeps the lines of a selection inside a pre element)
      box.style.cssText = `position: fixed; top: 0; left: 0; opacity: 0; pointer-events: none;
        white-space: ${getComputedStyle(element(selection.getRangeAt(0).commonAncestorContainer)).whiteSpace}`;
      document.body.append(box);
      // The HTML keeps the links and pictures, by their full address, and
      // the bold and italic text, which tex4ht marks by a class.
      // (all read before any is set, which would restyle the box each time)
      const fonts = [...box.querySelectorAll('*')].map(el => {
        const { fontWeight, fontStyle } = getComputedStyle(el);
        return [el, { fontWeight, fontStyle }];
      });
      for (const [el, font] of fonts) Object.assign(el.style, font);
      box.querySelectorAll('a[href]').forEach(a => { a.href = a.href; });
      // (a picture's dark copy is named in its style by a relative address,
      // and would show wherever the HTML is pasted)
      box.querySelectorAll('img[src]').forEach(img => {
        img.src = img.src;
        img.style.removeProperty('content');
      });
      event.clipboardData.setData('text/plain', box.innerText);
      event.clipboardData.setData('text/html', box.innerHTML);
      box.remove();
      event.preventDefault();
    });
  }

  // opened pictures: a picture in a figure or display math, or over twice as
  // tall as the text (not an icon in a line), and not a link, opens on a
  // click over the page, as large as the screen allows (css/tex8web.css).
  // There the wheel or a pinch zooms around the pointer, from half to 4
  // times (half leaves room to overshoot when zooming out). A double-click
  // zooms in or back to the start, and dragging moves the picture. A click
  // beside it, or Escape, closes it.
  function viewer() {
    if (!HTMLElement.prototype.showPopover) return;
    // a popover covering the page, instead of a modal <dialog>: a modal
    // makes the rest of the page inert, which restyles all of it on opening
    // and closing (20ms on a long page in Chrome on a laptop). The cover,
    // the darkened page around the picture, takes the pointer.
    const cover = document.createElement('div');
    cover.className = 'tex8web-viewer';
    cover.popover = 'auto';
    cover.setAttribute('role', 'dialog');
    cover.setAttribute('aria-modal', 'true');
    cover.tabIndex = -1;
    const plate = document.createElement('div');
    plate.className = 'tex8web-plate';
    const picture = document.createElement('img');
    picture.draggable = false;
    plate.append(picture);
    cover.append(plate);
    // The plate (the picture's background, fitted to the screen at zoom 1)
    // is at x, y, zoom times as large. It is laid out at `laid` times, with
    // the rest a transform, drawn smoothly by the GPU, until the zoom stops
    // for a moment and the plate is laid out again (an SVG drawn sharp
    // again). It opens at zoom `home`: 1, or a bitmap's natural size if the
    // screen has room for it, instead of larger and blurred.
    let zoom = 1, laid = 1, home = 1, x = 0, y = 0, fitted, natural, seen, timer;
    const show = () => { plate.style.transform = `translate(${x}px, ${y}px) scale(${zoom / laid})`; };
    const lay = () => {
      plate.classList.remove('tex8web-easing');
      laid = zoom;
      plate.style.setProperty('--tex8web-zoom', laid);
      show();
    };
    // stops a double-click's eased zoom where it has got to, so the next
    // move starts from there
    const settle = () => {
      if (!plate.classList.contains('tex8web-easing')) return;
      const now = new DOMMatrix(getComputedStyle(plate).transform);
      plate.classList.remove('tex8web-easing');
      [x, y, zoom] = [now.e, now.f, now.a * laid];
      show();
    };
    // fitted: the plate's size at zoom 1
    const measure = () => {
      const box = plate.getBoundingClientRect();
      fitted = [box.width / laid, box.height / laid];
      home = natural ? Math.min(1, natural / (picture.getBoundingClientRect().width / laid)) : 1;
    };
    // anywhere, as long as the picture covers the middle of the screen, so
    // zooming in on a point of the picture never moves it from there
    const place = (left, top) => {
      x = Math.min(innerWidth / 2, Math.max(innerWidth / 2 - fitted[0] * zoom, left));
      y = Math.min(innerHeight / 2, Math.max(innerHeight / 2 - fitted[1] * zoom, top));
      seen = [innerWidth, innerHeight];
      show();
    };
    // to zoom `to` at left, top, easing there (css/tex8web.css) or not
    const go = (to, left, top, ease = false) => {
      if (ease) plate.classList.add('tex8web-easing');
      zoom = to;
      place(left, top);
      clearTimeout(timer);
      timer = setTimeout(lay, ease ? faded() : 150);
    };
    // around the point px, py, which stays in place
    const zoomTo = (to, px, py, ease) => {
      settle();
      to = Math.min(4, Math.max(home / 2, to));
      go(to, px - (px - x) * to / zoom, py - (py - y) * to / zoom, ease);
    };
    const center = ease => go(home, (innerWidth - fitted[0] * home) / 2, (innerHeight - fitted[1] * home) / 2, ease);
    // Closing gives the focus back to the picture, as a popover does. After
    // a click, the picture would then show a focus ring, and Space, which
    // pages down, would open it again. So the focus stays only when the
    // keyboard opened the viewer.
    let clicked;
    const open = (img, byKey) => {
      const box = img.getBoundingClientRect();
      clicked = byKey ? null : img;
      // the same src, the dark copy of a TikZ picture, and the class of a
      // picture shown as it is, which css/tex8web.css puts on white in dark
      // mode (text.pictures)
      picture.setAttribute('src', img.getAttribute('src'));
      picture.style.content = img.style.content;
      picture.classList.toggle('tex8web-graphic', img.classList.contains('tex8web-graphic'));
      picture.alt = img.alt;
      // (a picture mirrored or turned over: text.pictures in text.lua, which
      // puts a mirror around a rotation on its span.rotatebox. The viewer
      // shows the mirrors of the picture and of those spans, without the
      // rotations, which it never shows.)
      const mirror = [1, 1];
      for (let el = img; el; el = el.parentElement?.closest('.rotatebox')) {
        const signs = /scale\((-?1), (-?1)\)/.exec(el.style.transform);
        if (signs) [mirror[0], mirror[1]] = [mirror[0] * signs[1], mirror[1] * signs[2]];
      }
      picture.style.transform = mirror.includes(-1) ? `scale(${mirror.join(', ')})` : '';
      // (a TikZ picture's ratio, which a stretched one needs: text.pictures
      // in text.lua)
      picture.style.aspectRatio = img.style.aspectRatio;
      plate.style.setProperty('--tex8web-ratio', box.width / box.height);
      natural = /\.svg$/i.test(img.getAttribute('src')) ? 0 : img.naturalWidth;
      zoom = 1;
      lay();
      cover.showPopover();
      cover.focus();
      measure();
      center();
      lay();
    };
    // marked once each picture has its size, with a listener on each: Safari
    // on iOS may not pass a tap on an img, which is not clickable, up to the
    // document
    const mark = img => {
      if (img.closest('a') || !(img.closest('figure, .mathjax-block')
        || img.offsetHeight > 2 * parseFloat(getComputedStyle(img).fontSize))) return;
      img.classList.add('tex8web-zoomable');
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      // (a name for the button: TikZ pictures have an empty alt)
      if (!img.alt) img.setAttribute('aria-label', labels.openPicture);
      img.addEventListener('click', () => open(img));
      img.addEventListener('keydown', event => {
        // not Space after a click, which pages down, nor with a modifier
        if ((event.key !== 'Enter' && event.key !== ' ') || event.shiftKey || event.ctrlKey
          || event.altKey || event.metaKey || !img.matches(':focus-visible')) return;
        event.preventDefault();
        open(img, true);
      });
    };
    for (const img of document.images) {
      if (img.complete) mark(img);
      else img.addEventListener('load', () => mark(img), { once: true });
    }
    document.body.append(cover);
    // The page behind is not inert, as it is behind a modal dialog, so Tab
    // is blocked to keep the keyboard off it. Escape fades the viewer out
    // instead of the popover's closing, which is the keydown's default
    // action.
    document.addEventListener('keydown', event => {
      if (!cover.matches(':popover-open') || !['Tab', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Escape') close();
    });
    // on a resize, turning a phone for example: the same zoom relative to
    // home, with the same point at the middle of the screen
    addEventListener('resize', () => {
      if (!cover.matches(':popover-open')) return;
      settle();
      const fx = (seen[0] / 2 - x) / (fitted[0] * zoom), fy = (seen[1] / 2 - y) / (fitted[1] * zoom);
      const further = zoom / home;
      lay();
      measure();
      zoom = Math.min(4, further * home);
      lay();
      place(innerWidth / 2 - fx * fitted[0] * zoom, innerHeight / 2 - fy * fitted[1] * zoom);
    });
    cover.addEventListener('wheel', event => {
      event.preventDefault();
      // A trackpad pinch comes as a wheel event with ctrl, in smaller steps.
      // A mouse wheel with ctrl is held to 100px a notch.
      const pixels = event.deltaY * [1, 16, innerHeight][event.deltaMode];
      const step = Math.max(-100, Math.min(100, pixels)) * (event.ctrlKey ? 0.01 : 0.002);
      zoomTo(zoom * Math.exp(-step), event.clientX, event.clientY);
    }, { passive: false });
    // Safari's pinch on a trackpad, which is not a wheel event. Its pinch on
    // a touch screen is handled by the pointer events below.
    const pointers = new Map();
    let pinched;
    cover.addEventListener('gesturestart', event => {
      event.preventDefault();
      pinched = zoom;
    });
    cover.addEventListener('gesturechange', event => {
      event.preventDefault();
      if (!pointers.size) zoomTo(pinched * event.scale, event.clientX, event.clientY);
    });
    // Dragging moves the picture. Two fingers also zoom as they spread or
    // close. The click at the end of a drag is ignored.
    let dragged = false, touch = false, tapped = -Infinity, from, last;
    const both = () => {
      const [a, b = a] = pointers.values();
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, apart: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    cover.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      // A first finger starts afresh: a pointer Safari on iOS lost track of,
      // or a press held for its menu, is not still down.
      if (event.isPrimary) {
        pointers.clear();
        dragged = false;
        touch = event.pointerType === 'touch';
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      cover.setPointerCapture(event.pointerId);
      from = last = both();
    });
    cover.addEventListener('pointermove', event => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const now = both();
      if (!dragged && pointers.size === 1 && Math.hypot(now.x - from.x, now.y - from.y) <= 4) return;
      dragged = true;
      cover.classList.add('tex8web-dragging');
      settle();
      if (pointers.size > 1 && last.apart) zoomTo(zoom * now.apart / last.apart, last.x, last.y);
      place(x + now.x - last.x, y + now.y - last.y);
      last = now;
    });
    // on pointerup, pointercancel, or the viewer closing mid-drag
    cover.addEventListener('lostpointercapture', event => {
      pointers.delete(event.pointerId);
      if (pointers.size) last = both();
      else cover.classList.remove('tex8web-dragging');
    });
    // by position, not target: the cover holds the pointer capture, so the
    // click goes to the cover
    const on = event => {
      const box = picture.getBoundingClientRect();
      return event.clientX >= box.left && event.clientX <= box.right
        && event.clientY >= box.top && event.clientY <= box.bottom;
    };
    // waits as long as the fade out takes, which is 0 if the reader prefers
    // reduced motion
    const close = () => {
      if (cover.classList.contains('tex8web-closing')) return;
      cover.classList.add('tex8web-closing');
      setTimeout(() => {
        cover.hidePopover();
        cover.classList.remove('tex8web-closing');
        clicked?.blur();
      }, 1000 * parseFloat(getComputedStyle(cover).transitionDuration));
    };
    const twice = event => {
      if (!on(event)) return;
      if (zoom > home) center(true);
      else zoomTo(2.5 * home, event.clientX, event.clientY, true);
    };
    // a double tap found from its two clicks: Safari on iOS sends no
    // dblclick where touch-action is none
    cover.addEventListener('click', event => {
      if (dragged) return;
      if (!on(event)) close();
      else if (touch && event.timeStamp - tapped < 300) {
        tapped = -Infinity;
        twice(event);
      } else tapped = event.timeStamp;
    });
    cover.addEventListener('dblclick', event => { if (!touch) twice(event); });
  }

  // each feature separately: tex8web-head.js has already marked the page as
  // scripted, so one failed feature would leave the other features'
  // controls dead and the table of contents collapsed
  for (const feature of [up, theme, column, bar, restore, jumps, back, anchor, smooth, sidenotes, edges, search, contents, near, previews, permalinks, copying, viewer]) {
    try {
      feature();
    } catch (error) {
      console.error(`tex8web: ${feature.name} failed`, error);
    }
  }
})();
