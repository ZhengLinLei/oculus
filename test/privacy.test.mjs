import assert from 'node:assert/strict';
import { setMaxListeners } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { Oculus, eventKinds } from '@zhenglinlei/oculus';
import { h, installDom } from './fixtures/fake-dom.mjs';

// Every value a visitor could consider private carries one of these markers. None may reach the receiver in any
// form, whatever the SDK records.
const SECRETS = ['PWSECRET', 'MAILSECRET', 'NOTESECRET', 'CARDSECRET', 'EXCLUDEDSECRET', 'QUERYSECRET', 'CLIPSECRET',
  'IDSECRET', 'MASKSECRET', 'TYPEDSECRET'];
const manifestUrl = new URL('./fixtures/privacy-fields.json', import.meta.url);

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
      if (options.method === 'POST') bodies.push({ url: String(input), body: String(options.body) });
      return new Response(JSON.stringify({ versions: [1], maxBatch: 40, kinds: [...eventKinds] }), { status: 200 });
    }
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  const fire = (type, target, details = {}) => {
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, 'target', { value: target });
    Object.assign(event, { pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX: 60, clientY: 20, detail: 1, ...details });
    dom.document.dispatchEvent(event);
  };
  return { ...dom, bodies, fire };
}

/** Field paths per event kind: top-level keys, and the keys of nested objects that have a fixed shape. */
function fieldsOf(events) {
  const open = new Set(['properties', 'attrs', 'nodes', 'mutations', 'styles', 'cells', 'factors']);
  const fields = {};
  for (const event of events) {
    const set = new Set(fields[event.kind] ?? []);
    for (const [key, value] of Object.entries(event)) {
      set.add(key);
      if (!open.has(key) && value && typeof value === 'object' && !Array.isArray(value)) {
        for (const inner of Object.keys(value)) set.add(key + '.' + inner);
      }
    }
    fields[event.kind] = [...set].sort();
  }
  return Object.fromEntries(Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)));
}

test('no private value reaches the receiver with every capture feature on', async t => {
  const { document, window, location, bodies, fire } = browser(t);
  window.getComputedStyle = () => ({ backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)', borderRadius: '0px', getPropertyValue: () => '' });
  location.href = 'http://localhost/account/settings?email=QUERYSECRET&token=QUERYSECRET#QUERYSECRET';
  const password = h('input', { type: 'password', name: 'password', id: 'password', 'data-user': 'IDSECRET@example.com' });
  password.value = 'PWSECRET';
  const email = h('input', { type: 'email', name: 'email', placeholder: 'MAILSECRET' });
  email.value = 'MAILSECRET@example.com';
  const card = h('input', { autocomplete: 'cc-number', name: 'card' });
  card.value = 'CARDSECRET 4111';
  const note = h('textarea', { name: 'note' }, 'NOTESECRET');
  note.value = 'NOTESECRET';
  const save = h('button', { type: 'submit', 'oculus-btn': 'save' }, 'Save');
  const form = h('form', { 'oculus-form': 'settings', action: '/save?token=QUERYSECRET' }, password, email, card, note, save);
  const excluded = h('section', { 'oculus-exclude': '' }, h('p', {}, 'EXCLUDEDSECRET'), h('button', {}, 'EXCLUDEDSECRET pay'));
  const masked = h('p', { 'data-oculus-mask': '' }, 'MASKSECRET');
  const dead = h('div', { class: 'card' }, h('span', {}, 'Plain text'));
  document.body.append(h('main', { 'oculus-section': 'settings' }, form, excluded, masked, dead));

  const sdk = new Oculus('/api', {
    autoCapture: true, domReplay: true, replay: true, mood: true, focus: true, lifecycle: true, touchSignals: true
  });
  sdk.consent({ mood: true });
  sdk.start('settings');
  for (const field of [password, email, card, note]) {
    fire('focusin', field);
    fire('pointerdown', field);
    fire('click', field);
    for (const key of ['T', 'Y', 'P', 'Backspace']) fire('keydown', field, { key });
    fire('input', field, { data: 'TYPEDSECRET', inputType: 'insertText' });
    fire('change', field);
    fire('focusout', field);
  }
  fire('copy', note, { clipboardData: { getData: () => 'CLIPSECRET' } });
  fire('paste', email, { clipboardData: { getData: () => 'CLIPSECRET' } });
  fire('click', excluded.childNodes[1]);
  fire('click', masked);
  for (let index = 0; index < 4; index++) fire('click', dead.childNodes[0]);
  fire('click', save);
  fire('submit', form);
  assert.equal(await sdk.flush(), true);
  sdk.stop();

  assert.ok(bodies.length > 0);
  for (const { url, body } of bodies) {
    for (const secret of SECRETS) {
      assert.ok(!body.includes(secret), `${secret} was sent: ${body.slice(Math.max(0, body.indexOf(secret) - 200), body.indexOf(secret) + 60)}`);
      assert.ok(!url.includes(secret), `${secret} in the request URL`);
    }
  }

  // The manifest of sent fields: a new field is a privacy decision, so it must be added here on purpose
  // (OCULUS_UPDATE_FIELDS=1 npm test) and reviewed in the diff.
  const events = bodies.flatMap(({ body }) => JSON.parse(body).events);
  const fields = fieldsOf(events);
  if (process.env.OCULUS_UPDATE_FIELDS) await writeFile(manifestUrl, JSON.stringify(fields, null, 2) + '\n');
  const expected = JSON.parse(await readFile(manifestUrl, 'utf8'));
  for (const [kind, list] of Object.entries(fields)) {
    const unknown = list.filter(field => !(expected[kind] ?? []).includes(field));
    assert.deepEqual(unknown, [], `new fields on ${kind}: review them, then run OCULUS_UPDATE_FIELDS=1 npm test`);
  }
});
