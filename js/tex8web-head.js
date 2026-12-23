// tex8web: loaded in <head> without defer (page.lua), so that the reader's
// theme and hidden table of contents, saved by tex8web-page.js, apply before
// the page is drawn, the pagereveal listener exists before pagereveal
// fires, and a reload's target is not highlighted. tex8web-top marks the
// page as scrolled to its top; tex8web-page.js updates the class on scroll.
document.documentElement.classList.add('tex8web-js', 'tex8web-top');
try {
  const theme = localStorage.getItem('tex8web-theme');
  if (theme) {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="color-scheme"]').content = theme;
  }
  if (localStorage.getItem('tex8web-contents') === 'hidden') {
    document.documentElement.classList.add('tex8web-toc-hidden');
  }
} catch {}

// A reload returns the reader to their place, not to the address's target,
// so no target is highlighted until the next link. Chrome sets :target from
// the address after the DOMContentLoaded listeners run, before the next
// task, so the hash is left out of the address until that task, unless a
// link changed the address first.
if (performance.getEntriesByType('navigation')[0]?.type === 'reload' && location.hash) {
  const url = location.href, bare = url.split('#')[0];
  history.replaceState(history.state, '', bare);
  addEventListener('DOMContentLoaded', () => setTimeout(() => {
    if (location.href === bare) history.replaceState(history.state, '', url);
  }), { once: true });
}

// the reader's own scrolling, told apart from a followed link's smooth
// scroll, which fires only scroll events: a tex8web-scrolled event on the
// window, which tex8web-page.js listens to. A tap, as on the bar, and
// scrolling the table of contents leave the page where the link led. The
// listeners are added here, before the page is styled: WebKit restyles
// every element when the window's first wheel listener is added, as its
// event regions are part of each element's style.
{
  const keys = [' ', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
  for (const type of ['wheel', 'touchmove', 'keydown']) {
    addEventListener(type, event => {
      if (type === 'keydown' ? !keys.includes(event.key) || event.target.closest?.('input, textarea')
        : event.target.closest?.('#tex8web-toc')) return;
      dispatchEvent(new Event('tex8web-scrolled'));
    }, { passive: true });
  }
}

// direction of the view transition between two tex8web pages of a site
// (@view-transition in css/tex8web.css): back to the page above (\WebUp) or
// back in history, else forward. The direction is known only on the old
// page, so the pageswap handler stores it in sessionStorage for the new one.
{
  // as in tex8web-page.js
  const page = url => url.split('#')[0].replace(/\/index\.html$/, '/');
  addEventListener('pageswap', event => {
    const { entry, from, navigationType } = event.activation ?? {};
    if (!event.viewTransition || !entry) return;
    const up = document.querySelector('.tex8web-up');
    const back = up && page(entry.url) === page(up.href)
      || navigationType === 'traverse' && entry.index < from?.index;
    const to = page(entry.url), type = back ? 'back' : 'forward';
    try { sessionStorage.setItem('tex8web-transition', JSON.stringify({ to, type })); } catch {}
  });
  addEventListener('pagereveal', event => {
    try {
      const { to, type } = JSON.parse(sessionStorage.getItem('tex8web-transition')) ?? {};
      sessionStorage.removeItem('tex8web-transition');
      if (event.viewTransition && to === page(location.href)) event.viewTransition.types.add(`tex8web-${type}`);
    } catch {}
  });
}

// the faces of thin spaces, inactive in their <noscript> while scripts run
// (assets.lua), added from their bytes, so that they are loaded before the
// page is styled. Faces added by script are taken before the stylesheet's
// of the same family (CSS Fonts 4, "font face set").
for (const [, family, descriptors, unicodeRange, data] of document.getElementById('tex8web-thin-spaces').textContent
  .matchAll(/font-family: "([^"]+)";([^{}]*?) unicode-range: ([^;]+); src: url\("data:[^,]+,([^"]+)"\)/g)) {
  document.fonts.add(new FontFace(family, Uint8Array.from(atob(data), c => c.charCodeAt(0)), {
    weight: /font-weight: (\w+)/.exec(descriptors)?.[1] ?? 'normal',
    style: /font-style: (\w+)/.exec(descriptors)?.[1] ?? 'normal',
    unicodeRange }));
}
