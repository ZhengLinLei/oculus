import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';
import { Oculus } from '@zhenglinlei/oculus';
import { demoHandler } from '../demo/server.mjs';

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
}

function browser(t, fail = false) {
  const handler = demoHandler();
  const batches = [];
  const keepalive = [];
  const document = Object.assign(new EventTarget(), { hidden: false });
  const timers = new Map();
  let nextTimer = 0;
  const window = Object.assign(new EventTarget(), {
    innerWidth: 390, innerHeight: 844,
    setInterval: () => 1,
    clearInterval() {},
    setTimeout(callback, ms) {
      timers.set(++nextTimer, { callback, ms });
      return nextTimer;
    },
    clearTimeout(id) { timers.delete(id); }
  });
  class BrowserElement {
    isConnected = true;
    parentElement = null;
    constructor(attributes = { 'oculus-btn': 'signup' }, tagName = 'BUTTON', parent = null) {
      this.attributes = attributes;
      this.tagName = tagName;
      this.parentElement = parent;
    }
    getAttribute(name) { return this.attributes[name] ?? null; }
    getBoundingClientRect() { return { left: 20, top: 100, width: 200, height: 200 }; }
    closest() { return null; }
  }
  class BrowserAbortController extends AbortController {
    constructor() {
      super();
      setMaxListeners(0, this.signal);
    }
  }
  const globals = {
    AbortController: BrowserAbortController, Element: BrowserElement,
    document, window, location: { href: 'http://localhost/demo' }, crypto: webcrypto,
    localStorage: storage(), sessionStorage: storage(),
    async fetch(input, options = {}) {
      const url = new URL(input);
      const method = options.method ?? 'GET';
      if (method === 'POST') {
        batches.push(JSON.parse(options.body));
        keepalive.push(Boolean(options.keepalive));
        if (fail) {
          fail = false;
          return new Response(null, { status: 503 });
        }
      }
      const request = Readable.from(options.body ? [Buffer.from(options.body)] : []);
      Object.assign(request, { method, url: url.pathname + url.search });
      let status;
      let output;
      await handler(request, {
        writeHead(code) { status = code; },
        end(value) { output = value; }
      });
      return new Response(output, { status });
    }
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }

  const button = new BrowserElement();
  return {
    batches,
    keepalive,
    BrowserElement,
    fire(type, details = {}, target = button) {
      const event = new Event(type);
      Object.defineProperty(event, 'target', { value: target });
      Object.assign(event, {
        pointerType: 'mouse', pointerId: 1, isPrimary: true,
        clientX: 120, clientY: 200, detail: 1, ...details
      });
      document.dispatchEvent(event);
    },
    runTimer(ms) {
      const match = [...timers].find(([, timer]) => timer.ms === ms);
      assert.ok(match, 'Expected a ' + ms + ' ms timer');
      const [id, timer] = match;
      timers.delete(id);
      timer.callback();
    }
  };
}

test('the SDK sends bounded batches, retries, and reads the resulting history', async t => {
  const { batches } = browser(t, true);
  const sdk = new Oculus('/api');
  sdk.track('open');
  assert.equal(await sdk.flush(), true);
  assert.equal(batches.length, 0);
  sdk.start('home');
  for (let index = 0; index < 43; index++) sdk.track('open', { kind: 'img', id: 'preview' });
  assert.equal(await sdk.flush(), false);
  assert.equal(await sdk.flush(), true);
  assert.deepEqual(batches.map(batch => batch.events.length), [40, 40, 4]);
  assert.deepEqual(batches[0], batches[1]);
  sdk.pageView('checkout');
  sdk.track('account_created');
  const history = await sdk.history();
  assert.equal(history.sessions.length, 1);
  assert.equal(history.sessions[0].eventCount, 47);
  assert.equal(batches.at(-1).events.at(-1).page, 'checkout');
  sdk.track('open');
  sdk.stop();
  assert.equal(await sdk.flush(), true);
  await assert.rejects(sdk.history(), /Start Oculus/);
});


test('records observed click and no-click outcomes, and censors a page change', async t => {
  const { batches, fire, runTimer } = browser(t);
  const sdk = new Oculus('/api');
  sdk.start('home');
  fire('pointermove');
  runTimer(1200);
  fire('click');
  fire('pointermove');
  runTimer(1200);
  runTimer(2000);
  fire('pointermove');
  runTimer(1200);
  sdk.pageView('checkout');
  assert.equal(await sdk.flush(), true);
  const rows = batches.flatMap(batch => batch.events);
  assert.equal(rows.filter(row => row.kind === 'pointer_pause').length, 3);
  assert.deepEqual(rows.filter(row => row.kind === 'pointer_pause_outcome').map(row => row.clicked), [true, false]);
  sdk.stop();
});

test('records primary touch gestures and tap activation without hover or pause events', async t => {
  const { batches, fire } = browser(t);
  const sdk = new Oculus('/api');
  sdk.start('home');
  const touch = { pointerType: 'touch', pointerId: 2 };
  fire('pointerover', touch);
  fire('pointerdown', touch);
  fire('pointermove', { ...touch, isPrimary: false });
  fire('pointermove', touch);
  fire('pointerup', touch);
  fire('click', touch);
  fire('pointerdown', touch);
  fire('pointercancel', touch);
  assert.equal(await sdk.flush(), true);
  const rows = batches.flatMap(batch => batch.events).slice(1);
  assert.deepEqual(rows.map(row => row.kind), [
    'pointer_down', 'pointer', 'pointer_up', 'click', 'pointer_down', 'pointer_cancel'
  ]);
  assert.ok(rows.every(row => row.pointer === 'touch' && row.width === 390 && row.height === 844));
  assert.equal(rows[3].activation, 'pointer');
  sdk.stop();
});


test('captures relative section positions and records form abandonment only for unfinished attempts', async t => {
  const { batches, fire, BrowserElement } = browser(t);
  const section = new BrowserElement({ 'oculus-section': 'intro' }, 'SECTION');
  const form = new BrowserElement({ 'oculus-form': 'signup' }, 'FORM', section);
  const field = new BrowserElement({}, 'INPUT', form);
  const sdk = new Oculus('/api');
  sdk.start('home');
  fire('click', {}, field);
  fire('input', {}, field);
  fire('input', {}, field);
  fire('submit', {}, form);
  sdk.pageView('settings');
  fire('input', {}, field);
  sdk.pageView('done');
  assert.equal(await sdk.flush(), true);
  const rows = batches.flatMap(batch => batch.events);
  assert.deepEqual(rows.find(row => row.kind === 'click').section, { id: 'intro', x: .5, y: .5 });
  assert.deepEqual(rows.filter(row => row.kind.startsWith('form_')).map(row => [row.kind, row.page]), [
    ['form_start', 'home'], ['form_submit', 'home'], ['form_start', 'settings'], ['form_abandon', 'settings']
  ]);
  sdk.stop();
});

test('uses registered properties, exposes capability negotiation and excludes marked subtrees', async t => {
  const { batches, fire, BrowserElement } = browser(t);
  const registry = { release_view: { release: { type: 'enum', values: ['current'], required: true } } };
  const sdk = new Oculus('/api', { events: registry, excludedIds: ['secret'] });
  assert.equal((await sdk.capabilities()).maxBatch, 40);
  sdk.start('home');
  assert.throws(() => sdk.trackEvent('release_view', { release: 'unexpected' }));
  sdk.trackEvent('release_view', { release: 'current' });
  const marked = new BrowserElement({ 'oculus-section': 'secret' }, 'SECTION');
  const nested = new BrowserElement({ 'oculus-btn': 'child' }, 'BUTTON', marked);
  fire('click', {}, nested);
  assert.equal(await sdk.flush(), true);
  assert.deepEqual(batches.flatMap(batch => batch.events).map(event => event.kind), ['page_view', 'business']);
  sdk.stop();
});

test('does not send a dispatched flush after a synchronous stop', async t => {
  const { batches } = browser(t);
  const sdk = new Oculus('/api');
  sdk.start('home');
  const flush = sdk.flush();
  sdk.stop();
  assert.equal(await flush, false);
  assert.deepEqual(batches, []);
});

test('restores a failed opt-in queue on reload and keeps namespaces separate', async t => {
  const { batches } = browser(t, true);
  const namespace = 'project-a';
  const original = new Oculus('/api', { namespace, offlineBufferMs: 180_000 });
  original.start('first');
  original.track('open');
  assert.equal(await original.flush(), false);

  const other = new Oculus('/api', { namespace: 'project-b', offlineBufferMs: 180_000 });
  other.start('other');
  assert.equal(await other.flush(), true);
  other.stop();

  const reloaded = new Oculus('/api', { namespace, offlineBufferMs: 180_000 });
  reloaded.start('reloaded');
  assert.equal(await reloaded.flush(), true);
  assert.notEqual(batches[0].visitorId, batches[1].visitorId);
  assert.equal(batches[0].visitorId, batches[2].visitorId);
  assert.deepEqual(batches[2].events.slice(0, 2), batches[0].events);
  assert.equal(batches[2].events[2].page, 'reloaded');
  reloaded.stop();
  original.stop();
});

test('reports keyboard focus direction and activation without exporting keys, and accepts opt-in INP', async t => {
  const { batches, fire } = browser(t);
  const sdk = new Oculus('/api', { focus: true, performance: true });
  sdk.start('home');
  fire('keydown', { key: 'Tab', shiftKey: true });
  fire('focusin');
  fire('keydown', { key: 'Enter' });
  fire('click', { detail: 0 });
  sdk.recordINP(123);
  assert.equal(await sdk.flush(), true);
  const rows = batches.flatMap(batch => batch.events);
  const focus = rows.find(row => row.kind === 'focus');
  assert.equal(focus.direction, 'backward');
  assert.equal(focus.input, 'keyboard');
  assert.equal(rows.find(row => row.kind === 'click').keyboard, true);
  assert.equal(rows.find(row => row.name === 'INP').value, 123);
  assert.ok(!JSON.stringify(rows).includes('"key"'));
  sdk.stop();
});

test('classifies a synthesized mouse click after a touch as a tap', async t => {
  const { batches, fire } = browser(t);
  const sdk = new Oculus('/api');
  sdk.start('home');
  fire('pointerdown', { pointerType: 'touch' });
  fire('pointerup', { pointerType: 'touch' });
  fire('click', { pointerType: 'mouse' });
  assert.equal(await sdk.flush(), true);
  assert.equal(batches.at(-1).events.at(-1).pointer, 'touch');
  sdk.stop();
});

test('disabled session sampling omits the entire session and persists its decision', async t => {
  const { batches } = browser(t);
  const tracker = new Oculus('/api', { sessionRate: 0 });
  tracker.start('home');
  tracker.track('open');
  assert.equal(await tracker.flush(), true);
  tracker.stop();
  const resumed = new Oculus('/api');
  resumed.start('home');
  resumed.track('open');
  assert.equal(await resumed.flush(), true);
  assert.equal(batches.length, 0);
  resumed.stop();
});

test('a cooperating child emits into the provided session without persisting its identity', async t => {
  const { batches } = browser(t);
  const parent = new Oculus('/api');
  parent.start('parent');
  const context = parent.frameSession();
  const child = new Oculus('/api', { namespace: 'child-storage' });
  child.start('child', context);
  assert.equal(await child.flush(), true);
  assert.equal(await parent.flush(), true);
  assert.equal(batches[0].visitorId, batches[1].visitorId);
  assert.equal(batches[0].sessionId, batches[1].sessionId);
  assert.equal(localStorage.getItem('oculus.visitor.v1:child-storage'), null);
  assert.equal(sessionStorage.getItem('oculus.session.v1:child-storage'), null);
  child.stop();
  parent.stop();
});

test('two tabs share the visitor ID and flush separate sessions concurrently', async t => {
  const { batches } = browser(t);
  const first = new Oculus('/api');
  first.start('one');
  const firstTabStorage = sessionStorage;
  globalThis.sessionStorage = storage();
  const second = new Oculus('/api');
  second.start('two');
  assert.deepEqual(await Promise.all([first.flush(), second.flush()]), [true, true]);
  assert.equal(batches[0].visitorId, batches[1].visitorId);
  assert.notEqual(batches[0].sessionId, batches[1].sessionId);
  second.stop();
  globalThis.sessionStorage = firstTabStorage;
  first.stop();
});

test('an event the receiver rejects is isolated, dropped and reported instead of blocking the queue', async t => {
  const { batches } = browser(t);
  const metrics = [];
  // The client registry knows an event the receiver's registry does not, so the receiver answers 400.
  const sdk = new Oculus('/api', { events: { client_only: {} }, diagnostics: value => metrics.push(value), queueMetrics: true });
  sdk.start('home');
  sdk.trackEvent('client_only');
  assert.equal(await sdk.flush(), true);
  sdk.track('open');
  assert.equal(await sdk.flush(), true);
  // The rejected request is split until only the refused event is dropped.
  const kinds = batches.map(batch => batch.events.map(event => event.kind));
  assert.deepEqual(kinds, [['page_view', 'business'], ['page_view'], ['business'], ['delivery_health'], ['open']]);
  assert.equal(batches[3].events[0].dropped, 1);
  assert.equal(metrics.at(-1).dropped, 1);
  sdk.stop();
});

test('reset forgets the visitor and the next start uses new identifiers', async t => {
  const { batches } = browser(t);
  const sdk = new Oculus('/api');
  sdk.start('home');
  assert.equal(await sdk.flush(), true);
  sdk.reset();
  assert.equal(localStorage.getItem('oculus.visitor.v1'), null);
  sdk.start('home');
  assert.equal(await sdk.flush(), true);
  assert.notEqual(batches[0].visitorId, batches[1].visitorId);
  assert.notEqual(batches[0].sessionId, batches[1].sessionId);
  sdk.stop();
});

test('leaving the page reports it and sends with keepalive even while the page is still visible', async t => {
  const { batches, keepalive } = browser(t);
  const sdk = new Oculus('/api', { lifecycle: true });
  sdk.start('home');
  assert.equal(await sdk.flush(), true);
  assert.ok(keepalive.every(value => !value), 'visible pages send without keepalive');
  const sent = batches.length;
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(await sdk.flush(), true);
  const after = batches.slice(sent).flatMap(batch => batch.events);
  assert.ok(after.some(event => event.kind === 'lifecycle' && event.state === 'leave'));
  assert.ok(keepalive.slice(sent).every(Boolean), 'requests made while leaving use keepalive');
  sdk.stop();
});
