import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';
import { Oculus } from '@zhenglinlei/oculus';
import { demoHandler } from '../demo/server.mjs';

const INTERACTIVE = /button/;

function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

/** A minimal browser with one disabled, annotated pay button and a controllable mood clock. */
function browser(t) {
  const handler = demoHandler();
  const intervals = [];
  class BrowserElement {
    parentElement = null;
    isConnected = true;
    constructor(tagName, attributes = {}, { disabled = false, text = '' } = {}) {
      Object.assign(this, { tagName, attributes, disabled, textContent: text, style: new Map() });
      this.style.setProperty = (name, value) => this.style.set(name, value);
      this.style.removeProperty = name => this.style.delete(name);
    }
    getAttribute(name) { return this.attributes[name] ?? null; }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    hasAttribute(name) { return name in this.attributes; }
    matches(selector) { return selector === ':disabled' ? this.disabled : false; }
    closest(selector) { return INTERACTIVE.test(selector) && this.tagName === 'BUTTON' ? this : null; }
    getBoundingClientRect() { return { left: 400, top: 300, width: 120, height: 40 }; }
  }
  const root = new BrowserElement('HTML');
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1280, height: 720 });
  const pay = new BrowserElement('BUTTON', { 'oculus-btn': 'pay' }, { disabled: true, text: 'Pay now' });
  const document = Object.assign(new EventTarget(), { hidden: false, documentElement: root, elementFromPoint: () => pay });
  const window = Object.assign(new EventTarget(), {
    innerWidth: 1280, innerHeight: 720,
    setInterval(callback, ms) { intervals.push({ callback, ms }); return intervals.length; },
    clearInterval(id) { if (intervals[id - 1]) intervals[id - 1].callback = () => {}; },
    setTimeout: () => 0, clearTimeout() {}
  });
  class BrowserAbortController extends AbortController {
    constructor() { super(); setMaxListeners(0, this.signal); }
  }
  const globals = {
    AbortController: BrowserAbortController, Element: BrowserElement, document, window,
    location: { href: 'http://localhost/demo' }, crypto: webcrypto, localStorage: storage(), sessionStorage: storage(),
    async fetch(input, options = {}) {
      const url = new URL(input);
      const request = Readable.from(options.body ? [Buffer.from(options.body)] : []);
      Object.assign(request, { method: options.method ?? 'GET', url: url.pathname + url.search });
      let status;
      let output;
      await handler(request, { writeHead(code) { status = code; }, end(value) { output = value; } });
      return new Response(output, { status });
    }
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  let now = 0;
  return {
    root,
    clock: () => now,
    press() {
      const event = new Event('pointerdown');
      Object.defineProperty(event, 'target', { value: pay });
      Object.assign(event, { pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX: 450, clientY: 320 });
      document.dispatchEvent(event);
    },
    /** Advances the mood clock, running the 250 ms reading step. */
    advance(ms) {
      for (let elapsed = 0; elapsed < ms; elapsed += 250) {
        now += 250;
        for (const interval of intervals) if (interval.ms === 250) interval.callback();
      }
    },
    async stored() {
      return (await fetch('http://localhost/api/demo/events')).json();
    }
  };
}

test('mood telemetry requires the option and consent, and the receiver accepts mood events', async t => {
  const page = browser(t);
  const sdk = new Oculus('/api', { mood: { clock: page.clock } });
  sdk.start('checkout');
  for (let index = 0; index < 3; index++) page.press();
  page.advance(500);
  assert.equal(page.root.getAttribute('data-mood'), null, 'no recognition before consent');

  sdk.consent({ mood: true });
  page.advance(250);
  for (let index = 0; index < 4; index++) {
    page.press();
    page.advance(250);
  }
  assert.equal(page.root.getAttribute('data-mood'), 'frustrated');
  assert.equal(page.root.style.get('--mood'), '1');
  // Calm, then idle until the visitor is away, which ends the reported state.
  page.advance(14_000);
  assert.equal(await sdk.flush(), true);

  const events = await page.stored();
  const moods = events.filter(event => event.kind === 'mood');
  assert.equal(moods.length, 1);
  assert.equal(moods[0].mood, 'frustrated');
  assert.ok(moods[0].score >= 0.5 && moods[0].score <= 1);
  assert.equal(Math.round(moods[0].score * 100) / 100, moods[0].score);
  assert.ok(['disabled', 'rage'].includes(moods[0].trigger), JSON.stringify(moods[0]));
  assert.deepEqual(moods[0].target, { kind: 'btn', id: 'pay' });
  const end = events.find(event => event.kind === 'mood_end');
  assert.equal(end.mood, 'frustrated');
  assert.ok(Number.isSafeInteger(end.durationMs));
  assert.ok(!JSON.stringify(events).includes('Pay now'), 'element text is not sent');

  sdk.consent({ mood: false });
  assert.equal(page.root.getAttribute('data-mood'), null);
  sdk.stop();
});

test('the receiver rejects malformed mood events', async t => {
  const page = browser(t);
  const handler = demoHandler();
  const base = { id: webcrypto.randomUUID(), time: 1000, page: 'checkout', pageViewId: webcrypto.randomUUID() };
  const send = async event => {
    const request = Readable.from([Buffer.from(JSON.stringify({
      version: 1, visitorId: webcrypto.randomUUID(), sessionId: webcrypto.randomUUID(), events: [{ ...base, ...event }]
    }))]);
    Object.assign(request, { method: 'POST', url: '/api/events' });
    let status;
    await handler(request, { writeHead(code) { status = code; }, end() {} });
    return status;
  };
  void page;
  assert.equal(await send({ kind: 'mood', mood: 'lost', score: 0.7 }), 200);
  assert.equal(await send({ kind: 'mood', mood: 'away', score: 0.7 }), 400);
  assert.equal(await send({ kind: 'mood', mood: 'lost', score: 1.5 }), 400);
  assert.equal(await send({ kind: 'mood', mood: 'lost', score: 0.7, trigger: 'sigh' }), 400);
  assert.equal(await send({ kind: 'mood', mood: 'lost', score: 0.7, text: 'secret' }), 400);
  assert.equal(await send({ kind: 'mood_end', mood: 'confused', durationMs: 1200 }), 200);
  assert.equal(await send({ kind: 'mood_end', mood: 'confused', durationMs: -1 }), 400);
});
