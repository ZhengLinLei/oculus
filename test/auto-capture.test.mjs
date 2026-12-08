import assert from 'node:assert/strict';
import { setMaxListeners } from 'node:events';
import test from 'node:test';
import { Oculus, inspectAutoTargets, routeLabel } from '@zhenglinlei/oculus';
import { validBatch, validEvent } from '@zhenglinlei/oculus/contracts';
import { h, installDom } from './fixtures/fake-dom.mjs';

function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

/** Fake DOM plus a receiver that records every batch. */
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
      return new Response('{"version":1,"accepted":1}', { status: 200 });
    }
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  const fire = (type, target, details = {}) => {
    const event = new Event(type);
    Object.defineProperty(event, 'target', { value: target });
    Object.assign(event, { pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX: 60, clientY: 20, detail: 1, ...details });
    dom.document.dispatchEvent(event);
  };
  const events = () => batches.flatMap(batch => batch.events);
  return { ...dom, batches, fire, events };
}

test('derives automatic IDs in priority order and never from private or ignored elements', t => {
  const { document } = installDom(t);
  const card = (...children) => h('div', {}, ...children);
  document.body.append(
    h('nav', { 'aria-label': 'Primary' }, h('a', { href: '/pricing' }, 'Pricing')),
    h('main', {},
      h('button', { 'data-testid': 'add-to-cart', id: 'ignored-id' }, 'Add'),
      h('button', { id: 'checkout-button' }, 'Checkout'),
      h('button', { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }, 'Buy now'),
      h('button', { id: 'ember1234' }, 'Contact alice@example.com about order 123456'),
      h('a', { href: '/x' }, 'A link with far too much visible text to be used as a label'),
      h('div', { role: 'tab', 'aria-label': 'Délivery options' }),
      h('label', { for: 'news' }, 'Subscribe to news'),
      h('input', { type: 'checkbox', id: 'news' }),
      h('label', { for: 'pw' }, 'Password'),
      h('input', { type: 'password', id: 'pw' }),
      h('input', { type: 'text', value: 'typed by the visitor' }),
      h('input', { type: 'submit', value: 'Send' }),
      h('select', { autocomplete: 'cc-exp-month' }),
      h('section', {}, h('button', {}, 'Unnamed section')),
      h('section', { 'aria-labelledby': 'plans-title' }, h('h2', { id: 'plans-title' }, 'Our plans')),
      h('div', { 'oculus-exclude': '' }, h('button', {}, 'Excluded')),
      h('div', { 'data-oculus-mask': '' }, h('button', {}, 'Masked')),
      card(h('button', { class: 'ad' }, 'Ignored')),
      h('button', { 'oculus-btn': 'annotated' }, 'Annotated')
    ),
    h('footer', {}, 'Footer')
  );
  const found = inspectAutoTargets(document, { ignore: ['.ad'] });
  const ids = Object.fromEntries(found.map(({ target, via }) => [target.id, via]));
  assert.deepEqual(Object.keys(ids).filter(id => !id.includes('.h')), [
    'nav.primary', 'a.pricing', 'main', 'btn.add-to-cart', 'btn.checkout-button', 'btn.buy-now', 'btn.contact-about-order',
    'tab.delivery-options', 'label.subscribe-to-news', 'checkbox.news', 'label.password', 'btn.send',
    'btn.unnamed-section', 'section.our-plans', 'footer'
  ].filter(id => id !== 'label.password'));
  assert.equal(ids['btn.add-to-cart'], 'testid');
  assert.equal(ids['btn.checkout-button'], 'id');
  assert.equal(ids['nav.primary'], 'name');
  assert.equal(ids['btn.buy-now'], 'text');
  // Long text falls back to a structural hash; nothing came from the private, excluded, masked or ignored elements.
  assert.ok(found.some(({ target, via }) => /^a\.h[0-9a-z]+$/.test(target.id) && via === 'path'));
  const serialized = JSON.stringify(found.map(item => item.target));
  for (const secret of ['alice', 'example.com', '123456', 'typed', 'excluded', 'masked', 'ignored', 'annotated', 'password']) {
    assert.ok(!serialized.toLowerCase().includes(secret), secret);
  }
  assert.ok(found.every(({ target }) => target.source === 'auto' && validEvent({
    id: '00000000-0000-4000-8000-000000000000', pageViewId: '00000000-0000-4000-8000-000000000001',
    time: 1, page: 'home', kind: 'open', target
  })));

  const withoutText = inspectAutoTargets(document, { useText: false }).map(({ target }) => target.id);
  assert.ok(!withoutText.includes('btn.buy-now'));
  assert.ok(withoutText.includes('btn.add-to-cart'));
});

test('auto targets refine annotated sections, annotations win, and sections are positioned', async t => {
  const { document, fire, events } = browser(t);
  const button = h('button', { 'data-testid': 'buy' }, h('span', {}, 'Buy'));
  const annotated = h('button', { 'oculus-btn': 'confirm' }, h('span', {}, 'Confirm'));
  const section = h('section', { 'oculus-section': 'checkout' }, button, annotated);
  document.body.append(section);
  const sdk = new Oculus('/api', { autoCapture: true });
  sdk.start('checkout');
  fire('click', button.childNodes[0]);
  fire('click', annotated.childNodes[0]);
  assert.equal(await sdk.flush(), true);
  const clicks = events().filter(event => event.kind === 'click');
  assert.deepEqual(clicks[0].target, { kind: 'btn', id: 'btn.buy', source: 'auto' });
  assert.deepEqual(clicks[0].control, { kind: 'btn', id: 'btn.buy', source: 'auto' });
  assert.equal(clicks[0].section.id, 'checkout');
  assert.deepEqual(clicks[1].target, { kind: 'btn', id: 'confirm' });
  sdk.stop();
});

test('without autoCapture, unannotated elements stay unlabeled', async t => {
  const { document, fire, events } = browser(t);
  const button = h('button', { 'data-testid': 'buy' }, 'Buy');
  document.body.append(button);
  const sdk = new Oculus('/api');
  sdk.start('home');
  fire('click', button);
  assert.equal(await sdk.flush(), true);
  assert.equal(events().find(event => event.kind === 'click').target, undefined);
  sdk.stop();
});

test('route detection labels SPA paths and records a page view per path change', async t => {
  const { window, batches, events } = browser(t);
  assert.equal(routeLabel('/orders/7c9e6679-7425-40de-944b-e07fc1f90ae7/items/42'), '/orders/:id/items/:id');
  assert.equal(routeLabel('/users/jane@example.com/Settings'), '/users/:id/settings');
  assert.equal(routeLabel('/'), '/');
  const sdk = new Oculus('/api', { autoCapture: { routes: true } });
  sdk.start();
  window.history.pushState(null, '', '/orders/7c9e6679-7425-40de-944b-e07fc1f90ae7');
  window.history.replaceState(null, '', '/orders/7c9e6679-7425-40de-944b-e07fc1f90ae7?tab=2');
  window.history.pushState(null, '', '/cart');
  assert.equal(await sdk.flush(), true);
  assert.deepEqual(events().filter(event => event.kind === 'page_view').map(event => event.page), ['/products/:id', '/orders/:id', '/cart']);
  assert.ok(batches.every(batch => validBatch(batch)));
  sdk.stop();

  const custom = new Oculus('/api', { namespace: 'custom', autoCapture: { routes: location => location.pathname === '/cart' ? 'cart' : undefined } });
  custom.start('landing');
  window.history.pushState(null, '', '/somewhere');
  window.history.pushState(null, '', '/cart');
  assert.equal(await custom.flush(), true);
  assert.deepEqual(events().filter(event => event.kind === 'page_view').slice(3).map(event => event.page), ['landing', 'cart']);
  custom.stop();
});
