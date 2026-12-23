if (location.protocol !== 'file:') {
  for (const href of document.currentScript.dataset.fonts?.match(/\S+/g) ?? []) {
    document.head.append(Object.assign(document.createElement('link'),
      { rel: 'preload', as: 'font', type: 'font/woff2', crossOrigin: '', href }));
  }
}
// the reader's theme in the color-scheme meta tag (page.lua), for a page
// drawn before the stylesheet applies
try {
  const theme = localStorage.getItem('tex8web-theme');
  if (theme) document.querySelector('meta[name="color-scheme"]').content = theme;
} catch {}
