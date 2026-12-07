import assert from 'node:assert/strict';
import test from 'node:test';
import { replayBranches, sessionReplay } from '../demo/public/replay.js';

test('plays, seeks, and switches page views without mixing trajectories', t => {
  const circles = [];
  const context = {
    setTransform() { circles.length = 0; },
    fillRect() {}, strokeRect() {}, save() {}, restore() {}, beginPath() {},
    rect() {}, clip() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
    arc(x, y, radius) { circles.push(radius); }
  };
  const canvas = {
    getContext: () => context,
    getBoundingClientRect: () => ({ width: 400, height: 300 })
  };
  const page = { replaceChildren() {} };
  const button = {};
  const timeline = { get valueAsNumber() { return Number(this.value); } };
  const clock = {};
  const status = {};
  const controls = {
    'replay-chart': canvas, 'replay-page': page, 'replay-play': button,
    'replay-time': timeline, 'replay-clock': clock, 'replay-status': status
  };
  let frame;
  const globals = {
    document: { getElementById: id => controls[id] },
    window: { devicePixelRatio: 1 },
    Option: class {},
    ResizeObserver: class { observe() {} },
    requestAnimationFrame: callback => { frame = callback; return 1; },
    cancelAnimationFrame: () => { frame = undefined; }
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }

  const replay = sessionReplay();
  const point = { kind: 'pointer', x: 10, y: 30, width: 390, height: 844, pointer: 'touch' };
  const events = [
    { ...point, page: 'home', pageViewId: 'first', time: 1000 },
    { ...point, kind: 'click', activation: 'pointer', page: 'home', pageViewId: 'first', time: 1500 },
    { ...point, kind: 'click', activation: 'other', page: 'home', pageViewId: 'first', time: 1600 },
    { ...point, page: 'checkout', pageViewId: 'second', time: 2000 }
  ];

  replay.update('', events);
  assert.equal(button.disabled, true);
  assert.deepEqual(circles, []);

  replay.update('session', events);
  assert.equal(page.value, 'first');
  assert.equal(timeline.max, '500');
  assert.deepEqual(circles, [2]);
  button.onclick();
  assert.equal(button.textContent, 'Pause');
  frame(performance.now() + 600);
  assert.equal(button.textContent, 'Play');
  assert.deepEqual(circles, [2, 5]);

  timeline.value = '250';
  timeline.oninput();
  assert.equal(clock.value, '0.3 s / 0.5 s');
  assert.deepEqual(circles, [2]);
  page.value = 'second';
  page.onchange();
  assert.equal(timeline.max, '0');
  assert.deepEqual(circles, [2]);
});


test('page transitions are counted within each session and ordered by event time', () => {
  const page = (name, time, sessionId = 'one') => ({
    kind: 'page_view', page: name, time, sessionId, visitorId: 'v1'
  });
  const result = replayBranches([page('other', 8, 'two'), page('checkout', 4), page('product', 2),
    page('home', 1), page('home', 5), page('product', 6, 'two')], 'product');
  assert.deepEqual(result, { sources: [['home', 1]], destinations: [['checkout', 1], ['other', 1]] });
});
