// Builds docs/index.html: the demo store (demo/public/demo.html) as one static page for GitHub Pages.
// The SDK, debug addon and help component load from jsDelivr at this package's version. Nothing is sent
// anywhere: the API base is an unroutable https://demo.oculus.invalid/api/, and a small in-page receiver
// answers its requests (version, events, sessions) from this browser's memory and localStorage.
import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const { name, version } = JSON.parse(await read('package.json'));
const cdn = file => `https://cdn.jsdelivr.net/npm/${name}@${version}/dist/${file}`;
const repo = 'https://github.com/ZhengLinLei/oculus';
const endpoint = 'https://demo.oculus.invalid/api';

/** Replaces `from` once and fails the build when the demo source no longer contains it. */
function swap(text, from, to, where) {
  if (!text.includes(from)) throw new Error(`scripts/pages.mjs: "${from}" not found in ${where}; update the generator`);
  return text.split(from).join(to);
}

// In-page receiver. Runs before the SDK loads (a plain inline script runs before deferred ones) and answers only
// requests to the demo endpoint; every other request goes to the real fetch.
const receiver = `(() => {
  const base = ${JSON.stringify(endpoint + '/')};
  const key = 'oculus.static-demo.sessions.v1';
  const realFetch = window.fetch.bind(window);
  const events = [];
  const load = () => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
  const save = sessions => { try { localStorage.setItem(key, JSON.stringify(sessions)); } catch { /* memory only */ } };
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  // Inspect from the console: oculusDemo.events holds every event this page "sent".
  window.oculusDemo = { events, clear() { events.length = 0; save({}); } };
  window.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (!url.href.startsWith(base)) return realFetch(input, init);
    const route = (init.method || 'GET').toUpperCase() + ' ' + url.pathname.slice(new URL(base).pathname.length);
    const sdk = window.OculusSDK;
    if (route === 'GET version') return reply(200, { versions: [sdk.VERSION], maxBatch: sdk.MAX_BATCH, kinds: sdk.eventKinds });
    if (route === 'POST events') {
      let batch;
      try { batch = JSON.parse(init.body); } catch { return reply(400, { error: 'Invalid JSON' }); }
      if (!sdk.validBatch(batch, sdk.exampleRegistry)) return reply(400, { error: 'Invalid event batch' });
      events.push(...batch.events);
      const sessions = load();
      const times = batch.events.map(event => event.time);
      const session = sessions[batch.sessionId] ||= { visitorId: batch.visitorId, firstSeen: Math.min(...times), lastSeen: 0, eventCount: 0 };
      session.firstSeen = Math.min(session.firstSeen, ...times);
      session.lastSeen = Math.max(session.lastSeen, ...times);
      session.eventCount += batch.events.length;
      save(sessions);
      return reply(200, { version: sdk.VERSION, accepted: batch.events.length });
    }
    if (route === 'GET sessions') {
      const visitorId = url.searchParams.get('visitorId');
      const sessions = Object.entries(load())
        .filter(([, session]) => session.visitorId === visitorId)
        .map(([sessionId, { firstSeen, lastSeen, eventCount }]) => ({ sessionId, firstSeen, lastSeen, eventCount }))
        .sort((a, b) => b.firstSeen - a.firstSeen);
      return reply(200, { version: sdk.VERSION, visitorId, sessions, nextCursor: null });
    }
    return reply(404, { error: 'Not available in the static demo' });
  };
})();`;

let html = await read('demo/public/demo.html');
const css = await read('demo/public/demo.css');
let js = await read('demo/public/demo.js');
const page = 'demo/public/demo.html';

html = swap(html, '<link rel="stylesheet" href="/demo.css">', '<style>\n' + css.trim() + '\n</style>', page);
html = swap(html, '<script defer src="/dist/oculus.js"></script>',
  '<!-- Static demo: no backend. This receiver answers the SDK in the browser; nothing leaves the page. -->\n' +
  `  <script>\n${receiver}\n  </script>\n  <script defer src="${cdn('oculus.min.js')}"></script>`, page);
html = swap(html, 'src="/dist/oculus-debug.js"', `src="${cdn('oculus-debug.js')}"`, page);
html = swap(html, 'src="/dist/oculus-help.js"', `src="${cdn('oculus-help.js')}"`, page);
html = swap(html, 'href="/" oculus-a="logo"', 'href="./" oculus-a="logo"', page);
html = swap(html, 'href="/demo/return"', 'href="?page=return"', page);
html = swap(html, '<a href="/dashboard" target="_blank" rel="noopener" oculus-a="dashboard">Open analytics dashboard <span aria-hidden="true">↗</span></a>',
  `<a href="${repo}" target="_blank" rel="noopener" oculus-a="repository">Oculus on GitHub <span aria-hidden="true">↗</span></a>`, page);
html = swap(html, 'is a fictional store used to demonstrate Oculus.',
  'is a fictional store used to demonstrate Oculus. Static demo: events stay in this browser.', page);

js = swap(js, "new Oculus('/api',", `new Oculus(${JSON.stringify(endpoint)},`, 'demo.js');
js = swap(js, "location.pathname === '/demo/return'", "new URLSearchParams(location.search).get('page') === 'return'", 'demo.js');
js = swap(js, "$('route-link').href = '/';", "$('route-link').href = './';", 'demo.js');
js = swap(js, "'Sent to the local demo.'", "'Recorded in this browser (static demo, no server).'", 'demo.js');
js = swap(js, "/dist/oculus-debug.js'", "the jsDelivr CDN'", 'demo.js');
// A module script is deferred too, and runs after the deferred CDN scripts above it, like /demo.js did.
html = swap(html, '<script defer src="/demo.js"></script>', '<script type="module">\n' + js.trim() + '\n  </script>', page);

const banner = `<!-- Generated by scripts/pages.mjs from demo/public/demo.html (${name}@${version}). Do not edit: run npm run build. -->\n`;
await writeFile(new URL('docs/index.html', root), swap(html, '<!doctype html>\n', '<!doctype html>\n' + banner, page));
