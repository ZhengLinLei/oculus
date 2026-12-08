import assert from 'node:assert/strict';
import test from 'node:test';
import { validEvent } from '@zhenglinlei/oculus/contracts';
import { attentionBands, clickProblems, formFieldReport, helpReport, intentReport, presenceReport, scrollAt } from '../analytics/signals.js';

const btn = id => ({ kind: 'btn', id });

test('counts dead, error and touch problems per target, missed taps on the control they missed', () => {
  const rows = clickProblems([
    { kind: 'dead_click', target: btn('pay') },
    { kind: 'dead_click', target: btn('pay') },
    { kind: 'error_click', target: btn('pay') },
    { kind: 'rage_tap', taps: 4, target: btn('menu') },
    { kind: 'tap_miss', control: btn('menu'), distance: 12 },
    { kind: 'click' }
  ]);
  assert.deepEqual(rows, [
    { target: 'btn/pay', dead: 2, error: 1, rage: 0, miss: 0, total: 3 },
    { target: 'btn/menu', dead: 0, error: 0, rage: 1, miss: 1, total: 2 }
  ]);
});

test('reports click prediction precision, lead time and calibration buckets', () => {
  const report = intentReport([
    { kind: 'click_intent', target: btn('pay'), probability: 0.72, clicked: true, leadMs: 300 },
    { kind: 'click_intent', target: btn('pay'), probability: 0.78, clicked: false, leadMs: 0 },
    { kind: 'click_intent', target: btn('help'), probability: 0.95, clicked: true, leadMs: 500 }
  ]);
  assert.equal(report.predicted, 3);
  assert.equal(report.clicked, 2);
  assert.equal(report.precision, 2 / 3);
  assert.equal(report.leadMs, 400);
  assert.deepEqual(report.targets.map(row => [row.target, row.predicted, row.clicked]), [['btn/pay', 2, 1], ['btn/help', 1, 1]]);
  assert.deepEqual(report.buckets.map(bucket => [bucket.from, bucket.predicted, bucket.clicked]), [[0.7, 2, 1], [0.9, 1, 1]]);
  assert.equal(intentReport([]).precision, null);
});

test('summarizes form fields and attributes abandonment to the last edited field', () => {
  const form = { kind: 'form', id: 'signup' };
  const rows = formFieldReport([
    { kind: 'form_field', target: form, field: 'email', durationMs: 4000, corrections: 2, invalid: true, filled: true },
    { kind: 'form_field', target: form, field: 'email', durationMs: 2000, corrections: 0, invalid: false, filled: false },
    { kind: 'form_field', target: form, field: 'alias', durationMs: 1000, corrections: 0, invalid: false, filled: true },
    { kind: 'form_abandon', target: form, field: 'email' }
  ]);
  assert.equal(rows[0].field, 'email');
  assert.equal(rows[0].visits, 2);
  assert.equal(rows[0].meanMs, 3000);
  assert.equal(rows[0].corrections, 2);
  assert.equal(rows[0].invalidRate, 0.5);
  assert.equal(rows[0].emptyRate, 0.5);
  assert.equal(rows[0].abandoned, 1);
  assert.equal(rows[1].field, 'alias');
});

test('counts help offers by trigger', () => {
  assert.deepEqual(helpReport([
    { kind: 'help', state: 'shown', trigger: 'frustrated' },
    { kind: 'help', state: 'accepted', trigger: 'frustrated' },
    { kind: 'help', state: 'shown', trigger: 'rage_click' },
    { kind: 'help', state: 'dismissed', trigger: 'rage_click' },
    { kind: 'help', state: 'shown', trigger: 'frustrated' }
  ]), [
    { trigger: 'frustrated', shown: 2, accepted: 1, dismissed: 0, held_out: 0 },
    { trigger: 'rage_click', shown: 1, accepted: 0, dismissed: 1, held_out: 0 }
  ]);
});

test('reports reloads, departures, returns with time away, AFK stretches and zooms', () => {
  const summary = presenceReport([
    { kind: 'page_view', navigation: 'navigate' },
    { kind: 'lifecycle', state: 'visible' },
    { kind: 'lifecycle', state: 'hidden' },
    { kind: 'lifecycle', state: 'visible', awayMs: 5000 },
    { kind: 'idle', durationMs: 90000 },
    { kind: 'lifecycle', state: 'leave' },
    { kind: 'page_view', navigation: 'reload' },
    { kind: 'page_view', navigation: 'back_forward' },
    { kind: 'lifecycle', state: 'restored', awayMs: 2000 },
    { kind: 'zoom', scale: 1.5 }
  ]);
  assert.deepEqual(summary, {
    views: 3, reloads: 1, backForward: 1, leaves: 1, returns: 2, awayMs: 7000, idleStretches: 1, idleMs: 90000, zooms: 1
  });
});

test('finds the scroll offset at a moment from replay scroll events', () => {
  const view = [
    { kind: 'replay_scroll', time: 100, x: 0, y: 200 },
    { kind: 'replay_scroll', time: 300, x: 0, y: 900 }
  ];
  assert.deepEqual(scrollAt(view, 50), { x: 0, y: 0 });
  assert.deepEqual(scrollAt(view, 200), { x: 0, y: 200 });
  assert.deepEqual(scrollAt(view, 400), { x: 0, y: 900 });
});

test('attention bands count on-screen time while visible and not AFK, and how many views reached each band', () => {
  const view = (id, events) => events.map(event => ({ page: 'home', pageViewId: id, ...event }));
  const { bands, views } = attentionBands([
    ...view('a', [
      { kind: 'page_view', time: 0, viewport: { width: 1000, height: 100 } },
      // Hidden for 2 s, AFK for 1 s: 7 s of the 10 s at the top count.
      { kind: 'lifecycle', state: 'hidden', time: 2000 },
      { kind: 'lifecycle', state: 'visible', time: 4000, awayMs: 2000 },
      { kind: 'idle', time: 6000, durationMs: 1000 },
      { kind: 'replay_scroll', time: 10000, x: 0, y: 100 },
      { kind: 'click', time: 12000 }
    ]),
    view('b', [
      { kind: 'page_view', time: 0, viewport: { width: 1000, height: 100 } },
      { kind: 'click', time: 1000 }
    ])
  ].flat(), 'home', 100);
  assert.equal(views, 2);
  assert.deepEqual(bands, [
    { top: 0, seconds: 8, reach: 1 },
    { top: 100, seconds: 2, reach: 0.5 }
  ]);
});

test('separates predictions that went to another control and reports each visitor\'s record', () => {
  const report = intentReport([
    { kind: 'click_intent', visitorId: 'v1', time: 1, target: btn('pay'), probability: 0.8, clicked: false, clickedOther: true, accuracy: 0.8, adjusted: 0.8, leadMs: 0 },
    { kind: 'click_intent', visitorId: 'v1', time: 2, target: btn('pay'), probability: 0.8, clicked: false, clickedOther: true, accuracy: 0.6, adjusted: 0.62, leadMs: 0 },
    { kind: 'click_intent', visitorId: 'v1', time: 3, target: btn('pay'), probability: 0.8, clicked: false, accuracy: 0.45, adjusted: 0.46, leadMs: 0 },
    { kind: 'click_intent', visitorId: 'v2', time: 4, target: btn('pay'), probability: 0.7, clicked: true, accuracy: 0.9, adjusted: 0.84, leadMs: 200 }
  ]);
  assert.equal(report.other, 2);
  assert.equal(report.decided, 1 / 3);
  assert.equal(report.targets[0].other, 2);
  assert.deepEqual(report.visitors.map(row => [row.visitor, row.predictions, row.accuracy, row.adjusted]),
    [['v1', 3, 0.45, 0.46], ['v2', 1, 0.9, 0.84]]);
});

test('validates the click prediction record fields', () => {
  const base = {
    id: '6f1c2b8e-7a4d-4f2e-9b1a-3c5d7e9f1a2b', time: 1, page: 'home', pageViewId: '0bc9de63-9407-4e42-9dc8-7637bc948dce',
    kind: 'click_intent', target: btn('pay'), probability: 0.8, clicked: false, leadMs: 0
  };
  assert.ok(validEvent(base));
  assert.ok(validEvent({ ...base, clickedOther: true, accuracy: 0.4, adjusted: 0.5 }));
  assert.ok(!validEvent({ ...base, clicked: true, clickedOther: true }));
  assert.ok(!validEvent({ ...base, accuracy: 1.2 }));
  assert.ok(!validEvent({ ...base, adjusted: 'high' }));
});

test('help outcomes compare offered visitors with the held-out control group', async () => {
  const { helpOutcomeReport } = await import('../analytics/signals.js');
  const outcome = (offer, result, durationMs = 1000) => ({ kind: 'help_outcome', trigger: 'frustrated', offer, outcome: result, durationMs });
  const events = [
    ...Array.from({ length: 6 }, () => outcome('accepted', 'progressed', 2000)),
    outcome('accepted', 'stuck'),
    outcome('dismissed', 'progressed', 4000), outcome('dismissed', 'left'),
    ...Array.from({ length: 4 }, () => outcome('held_out', 'progressed')),
    ...Array.from({ length: 6 }, () => outcome('held_out', 'timeout'))
  ];
  const report = helpOutcomeReport(events);
  const accepted = report.rows.find(row => row.offer === 'accepted');
  assert.equal(accepted.progressRate, 6 / 7);
  assert.equal(accepted.meanTimeToProgressMs, 2000);
  assert.equal(report.offeredRate, 7 / 9);
  assert.equal(report.heldOutRate, 0.4);
  assert.ok(Math.abs(report.lift - (7 / 9 - 0.4)) < 1e-9);
  // Too few held-out outcomes: no comparison.
  assert.equal(helpOutcomeReport(events.slice(0, 13)).lift, null);
});

test('validates help outcomes, held-out offers and the mood input', () => {
  const envelope = { id: '6f1c2b8e-7a4d-4f2e-9b1a-3c5d7e9f1a2b', time: 1, page: 'home', pageViewId: '0bc9de63-9407-4e42-9dc8-7637bc948dce' };
  assert.ok(validEvent({ ...envelope, kind: 'help_outcome', trigger: 'error', offer: 'held_out', outcome: 'progressed', durationMs: 5 }));
  assert.ok(!validEvent({ ...envelope, kind: 'help_outcome', trigger: 'frustrated', offer: 'maybe', outcome: 'progressed', durationMs: 5 }));
  assert.ok(!validEvent({ ...envelope, kind: 'help_outcome', trigger: 'frustrated', offer: 'accepted', outcome: 'done', durationMs: 5 }));
  assert.ok(validEvent({ ...envelope, kind: 'help', state: 'held_out', trigger: 'rage' }));
  assert.ok(validEvent({ ...envelope, kind: 'mood', mood: 'frustrated', score: 0.7, trigger: 'error', input: 'keyboard' }));
  assert.ok(!validEvent({ ...envelope, kind: 'mood', mood: 'frustrated', score: 0.7, input: 'voice' }));
});

test('mood coverage counts views and moods per input', async () => {
  const { moodSummary } = await import('../analytics/mood-analytics.js');
  const { coverage } = moodSummary([
    { kind: 'pointer', pageViewId: 'a', pointer: 'mouse' },
    { kind: 'mood', pageViewId: 'a', mood: 'frustrated', input: 'pointer' },
    { kind: 'click', pageViewId: 'b', pointer: 'touch' },
    { kind: 'focus', pageViewId: 'c', input: 'keyboard' },
    { kind: 'focus', pageViewId: 'd', input: 'keyboard' }
  ]);
  assert.deepEqual(coverage, [
    { input: 'pointer', views: 1, moods: 1, per100: 100 },
    { input: 'touch', views: 1, moods: 0, per100: 0 },
    { input: 'keyboard', views: 2, moods: 0, per100: 0 }
  ]);
});
