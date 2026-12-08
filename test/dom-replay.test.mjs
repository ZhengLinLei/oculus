import assert from 'node:assert/strict';
import { setMaxListeners } from 'node:events';
import test from 'node:test';
import { Oculus } from '@zhenglinlei/oculus';
import { MAX_DOM_PARTS, validBatch, validDomMutation, validDomNode, validEvent } from '@zhenglinlei/oculus/contracts';
import { applyDomMutation, buildDomSnapshot, domPlayer, prepareDomReplay, replayPolicy } from '../demo/public/page-replay.js';
import { Document, Element, Text, h, installDom } from './fixtures/fake-dom.mjs';

function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

function browser(t) {
  const dom = installDom(t);
  const bodies = [];
  class BrowserAbortController extends AbortController {
    constructor() { super(); setMaxListeners(0, this.signal); }
  }
  const globals = {
    AbortController: BrowserAbortController, localStorage: storage(), sessionStorage: storage(),
    async fetch(input, options = {}) {
      if (options.method === 'POST') bodies.push(options.body);
      return new Response('{"version":1,"accepted":1}', { status: 200 });
    }
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  const batches = () => bodies.map(body => JSON.parse(body));
  const events = () => batches().flatMap(batch => batch.events);
  return { ...dom, bodies, batches, events };
}

const envelope = { id: '00000000-0000-4000-8000-000000000000', pageViewId: '00000000-0000-4000-8000-000000000001', time: 1, page: 'home' };
const snapshotId = '00000000-0000-4000-8000-000000000002';

function privatePage(document) {
  const field = h('input', { type: 'email', name: 'email', value: 'jane@example.com', placeholder: 'Your e-mail' });
  field.value = 'jane@example.com';
  const password = h('input', { type: 'password', id: 'pw' });
  password.value = 'hunter2';
  const card = h('input', { autocomplete: 'cc-number' });
  card.value = '4111111111111111';
  const area = h('textarea', {}, 'My private note');
  area.value = 'My private note';
  const consent = h('input', { type: 'checkbox' });
  consent.checked = true;
  document.head.append(h('style', {}, 'body { color: rgb(1, 2, 3) }'), h('link', { rel: 'stylesheet', href: '/app.css?v=3' }),
    h('link', { rel: 'stylesheet', href: 'https://cdn.example.net/x.css' }));
  document.body.append(
    h('h1', { class: 'title', onclick: 'steal()' }, 'Hello Jane Doe'),
    h('a', { href: 'javascript:alert(1)' }, 'bad link'),
    h('a', { href: '/account?token=abc#top' }, 'Account'),
    h('script', {}, 'alert(1)'),
    h('img', { src: 'https://tracker.example.net/pixel.gif', alt: 'Jane avatar' }),
    h('img', { src: '/logo.png', alt: 'Logo' }),
    h('iframe', { src: 'https://ads.example.net', srcdoc: '<script>x()</script>' }),
    h('form', { action: '/login' }, field, password, card, area, consent),
    h('section', { 'oculus-exclude': '', class: 'billing' }, h('p', {}, 'Billing address 1 Main Street')),
    h('div', { 'oculus-replay-unmask': '' },
      h('p', {}, 'Public pricing'),
      h('p', { 'data-oculus-mask': '' }, 'Still secret'),
      h('svg', { viewBox: '0 0 10 10' }, h('use', { href: '#icon-cart' })))
  );
}

test('the snapshot masks text and values, strips scripts, handlers and script URLs, and uses placeholders', async t => {
  const { document, events } = browser(t);
  privatePage(document);
  const sdk = new Oculus('/api', { domReplay: true });
  sdk.start('home');
  assert.equal(await sdk.flush(), true);
  const snapshot = events().find(event => event.kind === 'dom_snapshot');
  assert.ok(validEvent(snapshot));
  const payload = JSON.stringify(snapshot);
  for (const secret of ['Jane', 'jane', 'hunter2', '4111', 'private', 'Billing', 'Main Street', 'Still secret',
    'onclick', 'steal', 'javascript', 'alert', 'script', 'tracker', 'srcdoc', 'token', '/login', 'cdn.example.net']) {
    assert.ok(!payload.includes(secret), secret);
  }
  const nodes = snapshot.nodes;
  const text = value => nodes.find(node => node.text === value);
  assert.ok(text('***** **** ***'), 'masked heading keeps the length and spaces');
  assert.ok(text('Public pricing'), 'unmasked area keeps its text');
  assert.ok(text('***** ******'), 'a mask inside an unmasked area wins');
  const byTag = tag => nodes.filter(node => node.tag === tag);
  const [email, password, card, area, consent] = byTag('input').concat(byTag('textarea')).sort((a, b) => a.id - b.id);
  assert.equal(email.value, '****************');
  assert.equal(email.attrs.placeholder, '**** ******');
  assert.equal(password.value, undefined);
  assert.equal(card.value, undefined);
  assert.equal(area.value, '***************');
  assert.equal(consent.checked, undefined, 'checked state is masked outside unmasked areas');
  assert.ok(!nodes.some(node => node.parent === area.id), 'textarea content is only its masked value');
  assert.deepEqual(byTag('img').map(node => node.placeholder), ['image', 'image']);
  assert.equal(byTag('div').find(node => node.placeholder === 'frame').width, 120);
  assert.equal(byTag('section')[0].placeholder, 'excluded');
  assert.equal(byTag('a')[0].attrs, undefined);
  assert.equal(byTag('a')[1].attrs.href, 'http://localhost/account');
  assert.equal(byTag('use')[0].attrs.href, '#icon-cart');
  assert.deepEqual(snapshot.styles, [{ text: 'body { color: rgb(1, 2, 3) }' }, { href: 'http://localhost/app.css?v=3' }]);
  assert.equal(snapshot.origin, 'http://localhost');
  sdk.stop();
});

test('mutations are batched, sanitized and rebuild the same page in the player', async t => {
  const { document, runTimers, events } = browser(t);
  const list = h('ul', { class: 'cart' }, h('li', {}, 'First'));
  document.body.append(h('main', { 'oculus-replay-unmask': '' }, list), h('div', { 'oculus-exclude': '' }, h('p', {}, 'x')));
  const sdk = new Oculus('/api', { domReplay: true });
  sdk.start('home');
  const second = h('li', { onclick: 'x()' }, 'Second');
  list.append(second);
  list.insertBefore(h('li', {}, 'Zero'), list.childNodes[0]);
  list.childNodes[1].childNodes[0].data = 'First!';
  list.setAttribute('class', 'cart open');
  list.setAttribute('onmouseover', 'evil()');
  document.body.childNodes[1].append(h('p', {}, 'hidden change'));
  second.remove();
  await Promise.resolve();
  runTimers();
  assert.equal(await sdk.flush(), true);
  const recorded = events();
  assert.ok(recorded.every(event => validEvent(event)));
  const mutations = recorded.filter(event => event.kind === 'dom_mutations').flatMap(event => event.mutations);
  assert.ok(!JSON.stringify(mutations).includes('evil') && !JSON.stringify(mutations).includes('hidden'));
  assert.ok(mutations.some(mutation => mutation.op === 'attr' && mutation.value === 'cart open'));

  // Rebuild with the player into a second document and compare the visible structure.
  const replay = prepareDomReplay(recorded);
  assert.equal(replay.snapshots.length, 1);
  const target = new Document();
  target.createElement = tag => new Element(tag);
  target.createElementNS = (ns, tag) => new Element(tag);
  target.createTextNode = data => new Text(data);
  const map = buildDomSnapshot(target, replay.snapshots[0]);
  for (const event of replay.mutations) for (const mutation of event.mutations) applyDomMutation(target, target.body, map, mutation);
  const items = target.body.querySelectorAll('li').map(item => item.textContent);
  assert.deepEqual(items, ['Zero', 'First!']);
  assert.equal(target.body.querySelector('ul').getAttribute('class'), 'cart open');
  assert.equal(target.body.querySelector('ul').getAttribute('onmouseover'), null);
  assert.match(replayPolicy('http://localhost'), /script-src 'none'/);
  sdk.stop();
});

test('large pages are chunked within batch limits and truncated at the snapshot budget', async t => {
  const { document, bodies, events } = browser(t);
  for (let index = 0; index < 3000; index++) document.body.append(h('div', { class: 'row row-' + (index % 7) }, 'Line of product text ' + index));
  const sdk = new Oculus('/api', { domReplay: { maxSnapshotBytes: 200 * 1024 } });
  sdk.start('home');
  assert.equal(await sdk.flush(), true);
  const parts = events().filter(event => event.kind === 'dom_snapshot');
  assert.ok(parts.length > 3 && parts.length <= MAX_DOM_PARTS);
  assert.ok(parts.every((part, index) => part.part === index && part.parts === parts.length));
  assert.equal(parts[0].truncated, true);
  assert.ok(bodies.every(body => new TextEncoder().encode(body).length <= 48 * 1024));
  assert.ok(bodies.map(body => JSON.parse(body)).every(batch => validBatch(batch)));
  const total = parts.reduce((sum, part) => sum + JSON.stringify(part.nodes ?? []).length, 0);
  assert.ok(total <= 205 * 1024, 'budget plus array separators');
  sdk.stop();
});

test('validation rejects executable or malformed DOM payloads', () => {
  const node = (extra) => ({ id: 2, parent: 1, tag: 'div', ...extra });
  assert.ok(validDomNode(node({ attrs: { class: 'a', style: 'scroll-behavior: smooth; color: red', href: 'https://x.test/a' } })));
  assert.ok(validDomNode({ id: 3, parent: 2, text: 'A regular expression (regex) in text' }));
  const rejected = [
    { id: 2, parent: 1, tag: 'script' },
    { id: 2, parent: 1, tag: 'IFRAME' },
    node({ attrs: { onclick: 'x()' } }),
    node({ attrs: { OnLoad: 'x()' } }),
    node({ attrs: { href: 'javascript:alert(1)' } }),
    node({ attrs: { href: ' java\tscript:alert(1)' } }),
    node({ attrs: { 'xlink:href': 'data:text/html,<b>' } }),
    node({ attrs: { href: '/relative' } }),
    node({ attrs: { srcdoc: '<p>' } }),
    node({ attrs: { value: 'secret' } }),
    node({ attrs: { style: 'width: expression(alert(1))' } }),
    node({ attrs: { style: 'background: url(\\6a avascript:alert(1))' } }),
    node({ value: 'plain text' }),
    { id: 3, parent: 2, text: '<script>alert(1)</script>' },
    { id: 0, parent: 0, tag: 'div' },
    { id: 2, parent: 2, tag: 'div' },
    node({ extra: true })
  ];
  for (const payload of rejected) assert.equal(validDomNode(payload), false, JSON.stringify(payload));
  assert.equal(validDomMutation({ op: 'attr', id: 2, name: 'onerror', value: 'x()' }), false);
  assert.equal(validDomMutation({ op: 'attr', id: 2, name: 'class', value: null }), true);
  assert.equal(validDomMutation({ op: 'style', styles: [{ text: '@import url(https://evil.test/x.css);' }] }), false);
  assert.equal(validDomMutation({ op: 'style', styles: [{ href: 'javascript:alert(1)' }] }), false);
  assert.equal(validDomMutation({ op: 'add', nodes: [{ id: 5, parent: 1, tag: 'embed' }] }), false);
  assert.equal(validDomMutation({ op: 'value', id: 5, value: 'abc' }), false);
  const snapshot = { ...envelope, kind: 'dom_snapshot', snapshot: snapshotId, part: 0, parts: 1, nodes: [{ id: 1, parent: 0, tag: 'body' }] };
  assert.ok(validEvent(snapshot));
  assert.equal(validEvent({ ...snapshot, part: 1 }), false);
  assert.equal(validEvent({ ...snapshot, parts: MAX_DOM_PARTS + 1 }), false);
  assert.equal(validEvent({ ...snapshot, origin: 'javascript:alert(1)' }), false);
  assert.equal(validEvent({ ...snapshot, nodes: Array.from({ length: 1001 }, (_, index) => ({ id: index + 1, parent: 0, tag: 'p' })) }), false);
  assert.equal(validEvent({ ...envelope, kind: 'dom_mutations', snapshot: snapshotId, mutations: [] }), false);
});

test('a mutation burst over the budget pauses recording and resumes with a fresh snapshot', async t => {
  const { document, runTimers, events } = browser(t);
  document.body.append(h('main', {}, h('p', {}, 'start')));
  const sdk = new Oculus('/api', { domReplay: { maxMutationBytesPerMinute: 2048 } });
  sdk.start('home');
  for (let index = 0; index < 200; index++) document.body.append(h('div', { class: 'burst' }, 'row ' + index));
  await Promise.resolve();
  runTimers(); // the flush exceeds the budget and schedules a resume
  runTimers(); // the resume takes a new snapshot
  assert.equal(await sdk.flush(), true);
  const recorded = events();
  assert.equal(recorded.filter(event => event.kind === 'dom_mutations').length, 0);
  const snapshots = new Set(recorded.filter(event => event.kind === 'dom_snapshot').map(event => event.snapshot));
  assert.equal(snapshots.size, 2);
  sdk.stop();
});

test('the player keeps the rebuilt page across identical reloads, even with the playhead before the snapshot', () => {
  const doc = new Document();
  doc.createElement = tag => new Element(tag);
  doc.createElementNS = (ns, tag) => new Element(tag);
  doc.createTextNode = data => new Text(data);
  const listeners = {};
  const frame = {
    contentDocument: doc, contentWindow: { scrollTo() {} },
    setAttribute() {}, addEventListener: (type, listener) => { listeners[type] = listener; }
  };
  const replay = () => ({
    snapshots: [{ id: 'snap', time: 1005, viewport: { width: 800, height: 600 }, styles: [], nodes: [
      { id: 1, parent: 0, tag: 'body' }, { id: 2, parent: 1, tag: 'p' }, { id: 3, parent: 2, text: 'Hello' }
    ] }],
    mutations: []
  });
  const player = domPlayer(frame);
  player.render(replay(), 1000);
  listeners.load();
  // The fake DOM has no replaceChildren, so every rebuild adds another paragraph: count them.
  const built = () => doc.body.querySelectorAll('p').length;
  assert.equal(built(), 1);
  // The dashboard reloads events every few seconds: new objects, same snapshot, same playhead.
  player.render(replay(), 1000);
  player.render(replay(), 1000);
  assert.equal(built(), 1);
  // Seeking backwards still rebuilds.
  player.render(replay(), 2000);
  player.render(replay(), 1500);
  assert.equal(built(), 2);
});
