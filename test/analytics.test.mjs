import assert from 'node:assert/strict';
import test from 'node:test';
import { TouchGestures } from '../.oculus-build/src/gestures.js';
import { friction, funnels, gestureCounts, sectionMaps } from '../analytics/analytics.js';

const position = (x, y = 0) => ({ x, y });

test('classifies a swipe, a long press, and a pinch, and discards cancelled touches', () => {
  const gestures = new TouchGestures();
  gestures.down(1, position(100), 0);
  assert.deepEqual(gestures.end(1, position(20), 210, false), {
    gesture: { kind: 'swipe', direction: 'left', distance: 80 }, durationMs: 210
  });
  gestures.down(1, position(20), 250);
  assert.deepEqual(gestures.end(1, position(23), 960, false), {
    gesture: { kind: 'long_press' }, durationMs: 710
  });
  gestures.down(1, position(100), 1000);
  gestures.down(2, position(200), 1020);
  gestures.move(2, position(235));
  assert.equal(gestures.end(1, position(100), 1100, false), undefined);
  assert.deepEqual(gestures.end(2, position(235), 1130, false), {
    gesture: { kind: 'pinch', scale: 1.35 }, durationMs: 130
  });
  gestures.down(1, position(0), 1300);
  assert.equal(gestures.end(1, position(200), 1400, true), undefined);
});

const event = (kind, time, props = {}) => ({
  visitorId: 'v1', sessionId: 's1', pageViewId: 'home1', page: 'home', kind, time, ...props
});

test('counts ordered funnel stages and classifies returns using the full reference set', () => {
  const first = [
    event('page_view', 100),
    event('section_visible', 110),
    event('click', 120, { width: 1200, pointer: 'mouse' })
  ];
  const second = [
    event('page_view', 300, { viewport: { width: 390, height: 844 } }),
    event('click', 330, { pointer: 'touch' }),
    event('form_start', 335),
    event('account_created', 340),
    event('section_visible', 400, { durationMs: 90 })
  ].map(item => ({ ...item, sessionId: 's2' }));
  assert.deepEqual(funnels(second, [...first, ...second]).rows, [{
    device: 'Compact / touch', visit: 'Returning', sessions: 1, stages: [1, 1, 1, 1]
  }]);
  assert.deepEqual(funnels(first, first).rows[0].stages, [1, 1, 0, 0]);
});

test('summarizes repeated taps, explicit abandonment and quick returns', () => {
  const tap = { target: { kind: 'btn', id: 'apply' }, pointer: 'touch', x: 25, y: 30 };
  const events = [
    event('page_view', 100),
    event('click', 200, tap),
    event('click', 500, tap),
    event('click', 800, tap),
    event('form_abandon', 1100, { target: { kind: 'form', id: 'signup' } }),
    event('page_view', 2100, { page: 'info', pageViewId: 'info1' }),
    event('page_view', 2800, { pageViewId: 'home2' })
  ];
  assert.deepEqual(friction(events), [
    { signal: 'Repeated clicks or taps', target: 'btn/apply', count: 1 },
    { signal: 'Form abandonment', target: 'signup', count: 1 },
    { signal: 'Quick return', target: 'info', count: 1 }
  ]);
});

test('compares the same section coordinate across viewport groups and summarizes gestures', () => {
  const section = { id: 'intro', x: .75, y: .25 };
  const events = [
    event('click', 100, { width: 390, section }),
    event('click', 110, { width: 1280, section }),
    event('click', 120, { width: 390, section, activation: 'other' }),
    event('click', 130, { width: 390, section, page: 'other' }),
    event('gesture', 150, { gesture: { kind: 'pinch', scale: .8 } })
  ];
  const groups = sectionMaps(events, 'home', 'intro', 'click', 2);
  assert.deepEqual(groups, [
    { group: 'Compact', count: 1, cells: [0, 1, 0, 0] },
    { group: 'Wide', count: 1, cells: [0, 1, 0, 0] }
  ]);
  assert.deepEqual(gestureCounts(events), [['Pinch in', 1]]);
});
