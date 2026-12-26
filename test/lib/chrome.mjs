// Headless Chrome over the DevTools protocol, for test:visual and
// shots.mjs. The profile directory is removed however the process ends.
//   const chrome = await launch();
//   const page = await chrome.open('file:///…/page.html', { javascript: false });
//   await page.evaluate('document.title'); await page.screenshot(y, height);
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readlinkSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { takeSlot } from './slots.mjs';

const candidates = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);

const sleep = ms => new Promise(done => setTimeout(done, ms));

// calls read() until wanted(value) holds; resolves to that value, or to
// null after ms. For waiting on a state of the page in place of a delay
export async function until(read, wanted = Boolean, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (wanted(value)) return value;
    if (Date.now() >= end) return null;
    await sleep(50);
  }
}

// a DevTools connection: send(method, params) -> result, failing if Chrome
// does not answer in two minutes, as Chrome has then crashed; on(method,
// f) calls f(params) on each of the method's events
async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((done, fail) => { ws.onopen = done; ws.onerror = fail; });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method) listeners.get(message.method)?.(message.params);
    const handler = pending.get(message.id);
    if (!handler) return;
    pending.delete(message.id);
    clearTimeout(handler.timer);
    if (message.error) handler.fail(new Error(message.error.message));
    else handler.done(message.result);
  };
  return {
    send: (method, params = {}) => new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`${method}: no answer from Chrome in 120s`)), 120000);
      pending.set(++id, { done, fail, timer });
      ws.send(JSON.stringify({ id, method, params }));
    }),
    on: (method, f) => listeners.set(method, f),
    close: () => ws.close(),
  };
}

// Waits while Chrome, its process group's leader, runs. If the Node process
// that launched Chrome is gone first, kills the group, and removes the
// profile and Chrome's lock folder once no process of the group runs (up
// to 5 s): a helper may still be writing into the profile. A zombie
// counts as gone: where PID 1 does not reap orphans, as tail in GitHub's
// containers, the killed processes stay zombies, and kill 0 counts them
const watch = `
  my ($parent, $chrome, $profile) = @ARGV;
  while (kill 0 => $chrome) {
    if (getppid != $parent) {
      kill KILL => -$chrome;
      my $end = time + 5;
      select undef, undef, undef, 0.1 while grep(/^\\s*$chrome\\s+[^Z]/, \`ps -A -o pgid=,stat=\`) && time < $end;
      my $lock = readlink "$profile/SingletonSocket";
      rmtree($profile);
      unlink "$profile.log";
      if ($lock) {
        (my $dir = $lock) =~ s{/[^/]*$}{};
        unlink $lock, "$dir/SingletonCookie";
        rmdir $dir;
      }
      exit;
    }
    select undef, undef, undef, 0.1;
  }`;

// offline: the directories whose files pages may load. Pages then load
// nothing else, from the network or from other files, and download
// nothing: for pages built from sources that are not trusted, which can
// hold script. netLog: a file for Chrome's log of network events, for the
// test of offline. touch: a Chrome whose pages all have a touch screen, so
// it has no mouse; give it when a touch page is shot
export async function launch({ fontSize, offline, netLog, touch } = {}) {
  const binary = candidates.find(existsSync);
  if (!binary) throw new Error('no Chrome found; set CHROME to its executable');
  // (a Chrome holds a build slot like a build does, until it is closed)
  const release = await takeSlot();
  const profile = mkdtempSync(join(tmpdir(), 'tex8webchrome'));
  // (the default font size in px, as a reader sets it in Chrome's
  // settings, which a screenshot keeps. Offline, WebRTC sends UDP only
  // through a proxy, and there is none: in Chrome 157, the switch
  // --force-webrtc-ip-handling-policy still let STUN's UDP out)
  if (fontSize || offline) {
    mkdirSync(join(profile, 'Default'));
    writeFileSync(join(profile, 'Default', 'Preferences'), JSON.stringify({
      ...fontSize && { webkit: { webprefs: { default_font_size: fontSize } } },
      ...offline && { webrtc: { ip_handling_policy: 'disable_non_proxied_udp' } } }));
  }
  // (Chrome refuses to run as root with its sandbox, as in a container.
  // One raster thread: with several, a picture shown at a few sizes can
  // have its small copies scaled differently in two loads of a page, by up
  // to 22 levels, in Chrome 157. No partial raster: with it, a tile
  // redrawn after a change keeps its old pixels outside the change, so the
  // edges of two touching glyphs in an SVG picture can come out one of two
  // ways, in Chrome 157)
  const proc = spawn(binary, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--num-raster-threads=1',
    '--disable-partial-raster',
    // (no audio output: a test Chrome can open the speaker, and while 55
    // were open on a Mac, coreaudiod used two cores, in Chrome 159.
    // --mute-audio still opens it)
    '--disable-audio-output',
    // (a mouse, as on macOS: headless Chrome on Linux has no pointer, so
    // hover: none and pointer: none match there, and
    // Emulation.setEmulatedMedia ignores hover and pointer. On Linux, in
    // Chrome 156, a capture beyond the window brings the mouse back over
    // touch emulation, so a Chrome for touch screens has none)
    ...touch ? [] : ['--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2'],
    ...process.getuid?.() === 0 ? ['--no-sandbox'] : [],
    // (offline: every host name fails to resolve, with no DNS lookup. The
    // rules map IP addresses too, loopback included, in Chrome 157)
    ...offline ? ['--host-resolver-rules=MAP * ~NOTFOUND'] : [],
    ...netLog ? [`--log-net-log=${netLog}`] : [],
    // (no downloads into the temp folder, which Chrome leaves there: the
    // packages of the default apps, which each new profile downloads, and
    // the components. The manifest of the on-device AI models, a component
    // that --disable-component-update leaves on, is stopped by a component
    // source with no address, in Chromium 156 on Linux)
    '--disable-default-apps', '--disable-component-update', '--component-updater=url-source=data:',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', openSync(`${profile}.log`, 'w')], detached: true });
  // Chrome has a separate process group, so it outlives this process when
  // this process is killed outright, with no handler run, as run() in
  // build.mjs kills a hung command. The watcher, in a third group, ends
  // Chrome then
  const watcher = spawn('perl', ['-MFile::Path=rmtree', '-e', watch, process.pid, proc.pid, profile],
    { stdio: 'ignore', detached: true });
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try { watcher.kill('SIGKILL'); } catch {}
    // (the whole group: on Linux, Chrome's helpers otherwise outlive Chrome
    // and keep writing into the profile)
    try { process.kill(-proc.pid, 'SIGKILL'); } catch {}
    // (Chrome's lock folder in the temp folder, which a killed Chrome
    // leaves: the profile's SingletonSocket links to the socket in it)
    let lock;
    try { lock = readlinkSync(join(profile, 'SingletonSocket')); } catch {}
    try {
      rmSync(`${profile}.log`, { force: true });
      rmSync(profile, { recursive: true, force: true, maxRetries: 10 });
    } catch (e) {
      console.error(`tex8web: Chrome's profile ${profile} is left behind (${e.code})`);
    }
    if (lock) {
      try {
        for (const file of [lock, join(dirname(lock), 'SingletonCookie')]) rmSync(file, { force: true });
        rmdirSync(dirname(lock));
      } catch {}
    }
    release();
  };
  process.on('exit', cleanup);
  // (128 plus the signal, as a shell reports it: shots.mjs's callers read 1
  // as "screens differ")
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(128 + constants.signals[signal]));

  // (up to 30 s: a first start beside builds that use every core is slow)
  let port;
  for (let i = 0; i < 300 && !port && proc.exitCode === null; i++) {
    const file = join(profile, 'DevToolsActivePort');
    if (existsSync(file)) port = readFileSync(file, 'utf8').split('\n')[0];
    else await sleep(100);
  }
  if (!port) {
    const log = readFileSync(`${profile}.log`, 'utf8').trim().split('\n').slice(-10).join('\n');
    throw new Error(`Chrome did not start (${binary}, exit ${proc.exitCode}):\n${log}`);
  }
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const browser = await connect(version.webSocketDebuggerUrl);
  if (offline) await browser.send('Browser.setDownloadBehavior', { behavior: 'deny' });
  // (real paths, as Chrome follows links)
  const allowed = (offline || []).map(dir => realpathSync(dir));
  const mayLoad = url => {
    if (url.startsWith('data:')) return true;
    if (!url.startsWith('file:')) return false;
    try {
      const path = realpathSync(fileURLToPath(url));
      return allowed.some(dir => path === dir || path.startsWith(dir + sep));
    } catch {
      return false;
    }
  };

  async function attach(targetId, url, { javascript = true, width = 1000, height = 900, colorScheme = 'light', reducedMotion = false, forcedColors = false, moreContrast = false, before, touch = false, fontSize, mobile = false }) {
    const page = await connect(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
    // (each tab starts with its page's localStorage empty, as on a first
    // visit: an earlier tab's return visit, tex8web-page.js, showed its
    // bookmark in a later check of the same page. Chrome takes file:///
    // for the origin of every file, and refuses file://)
    const { protocol, origin } = new URL(url);
    if (protocol === 'file:' || protocol.startsWith('http')) {
      await page.send('Storage.clearDataForOrigin', { origin: protocol === 'file:' ? 'file:///' : origin, storageTypes: 'local_storage' });
    }
    // (mobile: a phone in Chrome's device mode, which reads the page's
    // viewport meta tag)
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    // (a touch screen, without a mouse: hover: none, pointer: coarse)
    if (touch) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    const features = [{ name: 'prefers-color-scheme', value: colorScheme },
      ...reducedMotion ? [{ name: 'prefers-reduced-motion', value: 'reduce' }] : [],
      // (Windows' high-contrast mode, as Chrome emulates it)
      ...forcedColors ? [{ name: 'forced-colors', value: 'active' }] : [],
      ...moreContrast ? [{ name: 'prefers-contrast', value: 'more' }] : []];
    await page.send('Emulation.setEmulatedMedia', { features });
    if (!javascript) await page.send('Emulation.setScriptExecutionDisabled', { value: true });
    // (offline, every other request is aborted, so that a navigation away
    // leaves the page in place, not an error page)
    if (offline) {
      page.on('Fetch.requestPaused', ({ requestId, request }) => {
        const may = mayLoad(request.url);
        page.send(may ? 'Fetch.continueRequest' : 'Fetch.failRequest',
          may ? { requestId } : { requestId, errorReason: 'Aborted' }).catch(() => {});
      });
      await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    }
    await page.send('Page.enable');
    // (the default font size in px, for a check without screenshots: a
    // capture beyond the window undoes it. See launch's fontSize)
    if (fontSize) await page.send('Page.setFontSizes', { fontSizes: { standard: fontSize } });
    // (a script to run before the page's own)
    if (before) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: before });
    await page.send('Page.navigate', { url });
    const evaluate = async expression => {
      const r = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    // the load event and the fonts. A font is fetched only once layout needs
    // it, which may be after the load event, so offsetHeight forces a layout
    let loaded = false;
    for (let i = 0; i < 300 && !loaded; i++) {
      loaded = await evaluate(`document.readyState === 'complete'
        && document.documentElement.offsetHeight >= 0 && document.fonts.status === 'loaded'`);
      if (!loaded) await sleep(100);
    }
    if (!loaded) throw new Error(`${url}: not loaded in 30s`);
    const failed = await evaluate(`[...document.fonts].filter(f => f.status === 'error').map(f => f.family)`);
    if (failed.length) throw new Error(`${url}: fonts not loaded: ${failed.join(', ')}`);
    // two frames, for what scripts do after the load (the ResizeObserver of
    // the sidenotes acts a frame later) or after a resize
    const frame = () => evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
    if (javascript) await frame();
    // (not optimizeForSpeed: with it, a repeated capture can antialias a
    // rounded corner one level differently, as in Chrome 156)
    const capture = async (y, h, beyond) => (await page.send('Page.captureScreenshot', { format: 'png',
      captureBeyondViewport: beyond, clip: { x: 0, y, width, height: h, scale: 1 } })).data;
    // a PNG (base64) of the page from y down, h high, once two captures in
    // a row agree: the first capture of a part beyond the window can miss
    // what Chrome has not painted there yet, such as a display. beyond
    // false: a part inside the window, shot without resizing the page
    const screenshot = async (y, h, beyond = true) => {
      let last;
      for (let i = 0; i < 4; i++) {
        const shot = await capture(y, h, beyond);
        if (shot === last) return shot;
        last = shot;
      }
      throw new Error(`${url}: the screen at ${y}px keeps changing`);
    };
    return {
      evaluate,
      frame,
      screenshot,
      // the whole page, one window height at a time, calling shot(i, n)
      // after each of the n screens
      async screens(shot = () => {}) {
        const total = await evaluate('document.documentElement.scrollHeight');
        const shots = [];
        for (let y = 0; y < total; y += height) {
          shots.push(await screenshot(y, Math.min(height, total - y)));
          shot(shots.length, Math.ceil(total / height));
        }
        return shots;
      },
      // the mouse at x, y in the window: type is pressed, moved (with the
      // left button held), released, or wheel. extra adds fields of DevTools'
      // Input.dispatchMouseEvent (clickCount, deltaY)
      async mouse(type, x, y, extra = {}) {
        await page.send('Input.dispatchMouseEvent', { type: `mouse${type[0].toUpperCase()}${type.slice(1)}`,
          x, y, button: type === 'wheel' ? 'none' : 'left', buttons: ['pressed', 'moved'].includes(type) ? 1 : 0,
          clickCount: 1, deltaX: 0, deltaY: 0, ...extra });
      },
      // a key pressed and let go: key and keyCode as in a KeyboardEvent
      // ('Escape', 27), with DevTools' modifiers (8 for Shift), and the text
      // it types, which a button needs to take Enter ('\r')
      async press(key, keyCode, modifiers = 0, text) {
        for (const type of ['keyDown', 'keyUp']) {
          await page.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: keyCode, modifiers,
            ...type === 'keyDown' && text && { text } });
        }
      },
      // a finger's tap at x, y (touch emulation stays on from the first tap)
      async tap(x, y) {
        if (!touch) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
        touch = true;
        await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      },
      // a finger's swipe from x, y by dy pixels (negative: up, which moves
      // the page on), in 10 moves 16 ms apart, then held still for 100 ms
      // so that the release starts no fling, which would swallow the next
      // tap (Input.synthesizeScrollGesture and synthesizePinchGesture do
      // nothing in headless Chromium on Linux)
      async swipe(x, y, dy) {
        if (!touch) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
        touch = true;
        await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let i = 1; i <= 10; i++) {
          await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + dy * i / 10 }] });
          await new Promise(resolve => setTimeout(resolve, 16));
        }
        await new Promise(resolve => setTimeout(resolve, 100));
        await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + dy }] });
        await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      },
      // a new window size, as when a phone is turned
      async resize(w, h) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
      },
      // the browser's caches emptied, the page's memory cache included, so
      // that a picture already on the page loads again in a new img
      async clearCache() {
        await page.send('Network.clearBrowserCache');
      },
      // the text on the clipboard, read by the page once it may (in
      // headless Chrome, a page may write the clipboard but not read it).
      // The grant denies every permission it does not name, writeText's
      // clipboardSanitizedWrite among them. It is reset after the read, as
      // it would hold for every later page of this Chrome
      async clipboard() {
        await browser.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
        try {
          return await evaluate('navigator.clipboard.readText()');
        } finally {
          await browser.send('Browser.resetPermissions');
        }
      },
      // the page on another medium ('print')
      async media(type) {
        await page.send('Emulation.setEmulatedMedia', { media: type, features });
      },
      async close() {
        page.close();
        await browser.send('Target.closeTarget', { targetId });
      },
    };
  }

  const open = async (url, options = {}) => {
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
    // (a tab left open garbles the screenshots of the next tab)
    try {
      return await attach(targetId, url, options);
    } catch (error) {
      await browser.send('Target.closeTarget', { targetId }).catch(() => {});
      throw error;
    }
  };
  // f(tab), with the tab closed after it, however it ends
  const withPage = async (url, options, f) => {
    const tab = await open(url, options);
    try {
      return await f(tab);
    } finally {
      await tab.close();
    }
  };

  return {
    version: version.Browser,
    open,
    withPage,
    async tabs() {
      return (await browser.send('Target.getTargets')).targetInfos.filter(t => t.type === 'page').length;
    },
    close() {
      browser.close();
      cleanup();
    },
  };
}
