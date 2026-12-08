import assert from 'node:assert/strict';
import test from 'node:test';
import { bindReactRouter, bindVueRouter, componentAttributes } from '@zhenglinlei/oculus';

test('router adapters report committed route changes using caller-provided labels', () => {
  const views = [];
  const tracker = { pageView: page => views.push(page) };
  const reactState = (key, state) => ({ location: { key, pathname: '/products/' }, navigation: { state } });
  let reactListener;
  const reactRouter = {
    state: reactState('first', 'idle'),
    subscribe(listener) { reactListener = listener; return () => { reactListener = undefined; }; }
  };
  const stop = bindReactRouter(tracker, reactRouter, () => 'products');
  reactListener(reactState('first', 'idle'));
  reactListener(reactState('second', 'loading'));
  reactListener(reactState('second', 'idle'));
  reactListener(reactState('second', 'idle'));
  stop();
  assert.equal(reactListener, undefined);
  let onRoute;
  const vueRouter = { afterEach(callback) { onRoute = callback; return () => { onRoute = undefined; }; } };
  const detach = bindVueRouter(tracker, vueRouter, route => route.name);
  onRoute({ name: 'checkout' }, {}, new Error('Rejected navigation'));
  onRoute({ name: 'checkout' }, {});
  detach();
  assert.deepEqual(views, ['products', 'checkout']);
});

test('component attributes are ready to spread into component-library parts', () => {
  assert.deepEqual(componentAttributes('dialog', 'content', 'pricing'), { 'oculus-section': 'pricing' });
  assert.deepEqual(componentAttributes('tabs', 'trigger', 'billing'), { 'oculus-btn': 'billing' });
  assert.throws(() => componentAttributes('dialog', 'panel', 'pricing'), /Invalid component annotation/);
});
