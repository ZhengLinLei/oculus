import assert from 'node:assert/strict';
import { setMaxListeners } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import * as full from '@zhenglinlei/oculus';
import * as lite from '@zhenglinlei/oculus/lite';
import { h, installDom } from './fixtures/fake-dom.mjs';

function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

function browser(t) {
  const dom = installDom(t);
  const batches = [];
  class BrowserAbortController extends AbortController {
    constructor() { super(); setMaxListeners(0, this.signal); }
  }
  const globals = {
    AbortController: BrowserAbortController, localStorage: storage(), sessionStorage: storage(),
    async fetch(input, options = {}) {
      if (options.method === 'POST') batches.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ versions: [1], maxBatch: 40, kinds: [...full.eventKinds] }), { status: 200 });
    }
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  const fire = (type, target) => {
    const event = new Event(type);
    Object.defineProperty(event, 'target', { value: target });
    Object.assign(event, { pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX: 60, clientY: 20, detail: 1 });
    dom.document.dispatchEvent(event);
  };
  return { ...dom, fire, events: () => batches.flatMap(batch => batch.events) };
}

test('the lite build has the same API and records the same core events', async t => {
  assert.deepEqual(Object.keys(lite).sort(), Object.keys(full).sort());
  const { document, fire, events } = browser(t);
  const button = h('button', { 'oculus-btn': 'buy' }, 'Buy');
  document.body.append(button);
  const warnings = [];
  t.mock.method(console, 'warn', message => warnings.push(message));
  const sdk = new lite.Oculus('/api', { mood: true, domReplay: true });
  sdk.consent({ mood: true });
  sdk.start('home');
  fire('click', button);
  assert.equal(await sdk.flush(), true);
  assert.deepEqual(events().find(event => event.kind === 'click').target, { kind: 'btn', id: 'buy' });
  assert.ok(!events().some(event => event.kind === 'dom_snapshot'));
  assert.ok(warnings.some(message => /mood recognition/.test(message)), warnings.join('\n'));
  assert.ok(warnings.some(message => /DOM replay/.test(message)), warnings.join('\n'));
  sdk.reset();
  assert.throws(() => lite.createMoodReader(), /not included in this build/);
  assert.throws(() => new lite.MoodEngine(), /not included in this build/);
  assert.equal(lite.MOOD_ALERT, full.MOOD_ALERT);
});

test('the lite bundle is markedly smaller than the full one', async () => {
  const size = async name => gzipSync(await readFile(new URL('../dist/' + name, import.meta.url))).length;
  const [fullSize, liteSize] = [await size('oculus.min.js'), await size('oculus-lite.min.js')];
  assert.ok(liteSize < fullSize * 0.8, `${liteSize} vs ${fullSize}`);
});
