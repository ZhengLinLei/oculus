import assert from 'node:assert/strict';
import test from 'node:test';
import { MoodEngine, MOOD_ALERT } from '@zhenglinlei/oculus';

const rect = (x, y, width = 120, height = 40) => ({ x, y, width, height });
const control = (label, extra = {}) => ({ label, tag: 'button', disabled: false, invalid: false, rect: rect(400, 300), ...extra });
const payButton = control('Pay', { disabled: true });

/** Feeds observations in time order and evaluates every `step` ms, returning all readings. */
function replay(observations, { from = 0, until, step = 250, engine = new MoodEngine() } = {}) {
  const pending = [...observations].sort((a, b) => a.time - b.time);
  const readings = [];
  for (let now = from; now <= until; now += step) {
    while (pending.length && pending[0].time <= now) engine.push(pending.shift());
    readings.push(engine.evaluate(now));
  }
  return { engine, readings };
}

/** Straight, steady pointer travel between points at about 600 px/s, sampled every 30 ms. */
function travel(points, start, speed = 600) {
  const moves = [];
  let time = start;
  for (let index = 1; index < points.length; index++) {
    const [a, b] = [points[index - 1], points[index]];
    const steps = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / speed * 1000 / 30));
    for (let step = 0; step < steps; step++) {
      time += 30;
      moves.push({ type: 'move', time, x: a.x + (b.x - a.x) * step / steps, y: a.y + (b.y - a.y) * step / steps });
    }
  }
  return moves;
}

function neutralSession() {
  const observations = [];
  // Reading down a page: move to a control, press it, make progress, scroll on.
  for (let index = 0; index < 8; index++) {
    const start = index * 2500;
    const y = 200 + (index % 3) * 60;
    const x = 150 + index * 90;
    observations.push(...travel([{ x: x - 200, y: y + 150 }, { x, y }], start));
    const target = control('Step ' + index, { rect: rect(x - 40, y - 15) });
    observations.push({ type: 'move', time: start + 1100, x, y, target });
    observations.push({ type: 'press', time: start + 1300, x, y, target, interactive: true });
    observations.push({ type: 'progress', time: start + 1300 });
    for (let scroll = 0; scroll < 3; scroll++) observations.push({ type: 'scroll', time: start + 1600 + scroll * 100, dy: 60 });
  }
  return observations;
}

test('neutral browsing stays without a mood and below the reaction threshold', () => {
  const { readings } = replay(neutralSession(), { until: 20_000 });
  assert.ok(readings.every(reading => reading.mood === null), JSON.stringify(readings.find(reading => reading.mood)));
  assert.ok(Math.max(...readings.map(reading => reading.reaction)) < 0.2);
});

test('three rapid presses on a disabled pay button are frustration within 500 ms', () => {
  const presses = [0, 150, 300].map(offset => ({
    type: 'press', time: 1000 + offset, x: 450, y: 320, target: payButton, interactive: false
  }));
  const { readings } = replay(presses, { from: 1000, until: 1500, step: 100 });
  const reading = readings.find(item => item.mood === 'frustrated' && item.score > MOOD_ALERT);
  assert.ok(reading, 'expected frustration above the alert line by 1500 ms');
  assert.ok(reading.time <= 1500);
  assert.ok(['disabled', 'rage'].includes(reading.fastKind));
  assert.ok(reading.score > MOOD_ALERT);
  assert.equal(reading.target.label, 'Pay');
  assert.ok(reading.features.disabledPresses > 1.5);
});

test('a shaking pointer is a fast shake signal', () => {
  const moves = [];
  for (let index = 0; index < 48; index++) {
    // A triangle wave of 40 px legs at 1,600 px/s.
    const phase = index % 4;
    moves.push({ type: 'move', time: 25 * index, x: 500 + [0, 40, 0, -40][phase], y: 300 });
  }
  const { readings } = replay(moves, { until: 1200, step: 100 });
  const last = readings.at(-1);
  assert.equal(last.fastKind, 'shake');
  assert.equal(last.mood, 'frustrated');
  assert.ok(last.features.shake > 0.9);
  assert.equal(last.features.orbit, 0);
});

test('circling around a control without pressing is confusion from an orbit', () => {
  const moves = [];
  for (let time = 0; time <= 3600; time += 30) {
    const angle = time / 1200 * 2 * Math.PI;
    moves.push({ type: 'move', time, x: 460 + 80 * Math.cos(angle), y: 320 + 80 * Math.sin(angle) });
  }
  const { readings } = replay(moves, { until: 3600 });
  const last = readings.at(-1);
  assert.equal(last.mood, 'confused');
  assert.equal(last.fastKind, 'orbit');
  assert.ok(last.features.circling > 2);
  assert.ok(last.scores.lost < last.scores.confused);
});

test('back-and-forth scrolling, revisits and opening section after section become lost', () => {
  const observations = [];
  const places = [{ x: 100, y: 100 }, { x: 700, y: 250 }, { x: 300, y: 600 }];
  for (let leg = 0; leg < 12; leg++) {
    const start = leg * 1800;
    observations.push(...travel([places[leg % 3], places[(leg + 1) % 3]], start, 900));
    const direction = leg % 2 ? -1 : 1;
    for (let scroll = 0; scroll < 3; scroll++) {
      observations.push({ type: 'scroll', time: start + 1000 + scroll * 120, dy: 120 * direction });
    }
    if (leg % 3 === 2) {
      const section = { ...control('Section ' + leg), tag: 'summary' };
      observations.push({ type: 'press', time: start + 1500, x: 300, y: 600, target: section, interactive: true });
    }
  }
  const { readings } = replay(observations, { until: 21_600 });
  const last = readings.at(-1);
  assert.equal(last.mood, 'lost', JSON.stringify(last.scores));
  assert.ok(last.features.scrollReversals > 2);
  assert.ok(last.features.revisits > 0);
  assert.ok(last.features.msSinceProgress > 20_000);
});

test('a hidden tab is away and never raises the reaction', () => {
  const observations = [{ type: 'visibility', time: 0, hidden: true }];
  for (let index = 0; index < 6; index++) {
    observations.push({ type: 'press', time: 100 + index * 120, x: 450, y: 320, target: payButton, interactive: false });
  }
  const { readings } = replay(observations, { until: 2000, step: 100 });
  assert.ok(readings.slice(1).every(reading => reading.mood === 'away'));
  assert.ok(readings.every(reading => reading.reaction === 0));
  assert.equal(readings.at(-1).scores.away, 1);
});

test('reaction rises quickly, holds briefly once calm and then decays', () => {
  const presses = [0, 150, 300, 450].map(offset => ({
    type: 'press', time: 1000 + offset, x: 450, y: 320, target: payButton, interactive: false
  }));
  // Gentle, straight movement keeps the visitor present while calm.
  const calm = travel([{ x: 100, y: 500 }, { x: 900, y: 500 }, { x: 100, y: 520 }, { x: 900, y: 520 }], 2000, 250);
  const { readings } = replay([...presses, ...calm], { from: 1000, until: 12_000, step: 250 });
  const at = time => readings.find(reading => reading.time === time);
  assert.equal(at(1500).reaction, 1);
  const peakEnd = readings.findLast(reading => reading.reaction === 1).time;
  assert.ok(peakEnd >= 2500, 'held at full strength for about a second after the fast signal ended');
  assert.ok(at(12_000).reaction < 0.1);
  assert.equal(at(12_000).mood, null);
});

test('an external classifier can replace the built-in class strengths', () => {
  const seen = [];
  const engine = new MoodEngine({ classifier: features => { seen.push(features); return { none: 0.1, lost: 0.9 }; } });
  engine.push({ type: 'move', time: 0, x: 10, y: 10 });
  const reading = engine.evaluate(250);
  assert.equal(reading.mood, 'lost');
  assert.equal(reading.scores.lost, 0.9);
  assert.ok('speed' in seen[0] && 'msSinceProgress' in seen[0]);
});

test('the synthetic data includes valid mood events that the dashboard summary aggregates', async () => {
  const { syntheticBatches } = await import('../demo/synthetic.mjs');
  const { moodSummary } = await import('../analytics/mood-analytics.js');
  const { validBatch, exampleRegistry } = await import('@zhenglinlei/oculus/contracts');
  const batches = syntheticBatches(Date.UTC(2026, 11, 7));
  assert.ok(batches.every(batch => validBatch(batch, exampleRegistry)));
  const events = batches.flatMap(({ visitorId, sessionId, events }) => events.map(event => ({ ...event, visitorId, sessionId })));
  const summary = moodSummary(events);
  assert.equal(summary.total, events.filter(event => event.kind === 'mood').length);
  assert.ok(summary.byMood.frustrated && summary.byMood.confused && summary.byMood.lost);
  assert.equal(summary.byTrigger.none, summary.byMood.lost);
  assert.deepEqual(summary.topTargets.map(row => row.target).sort(), ['btn/signup', 'form/signup']);
  assert.ok(summary.topTargets[0].count >= summary.topTargets[1].count);
  assert.ok(summary.sessionsAffected > 0 && summary.sessionsAffected <= batches.length);
  assert.equal(summary.timeline.reduce((sum, row) => sum + row.frustrated + row.confused + row.lost, 0), summary.total);
  assert.deepEqual(moodSummary([]), {
    total: 0, byMood: { frustrated: 0, confused: 0, lost: 0 },
    byTrigger: { shake: 0, orbit: 0, rage: 0, disabled: 0, error: 0, none: 0 },
    coverage: [
      { input: 'pointer', views: 0, moods: 0, per100: null },
      { input: 'touch', views: 0, moods: 0, per100: null },
      { input: 'keyboard', views: 0, moods: 0, per100: null }
    ],
    topTargets: [], sessionsAffected: 0, timeline: []
  });
});

test('mood states feed friction signals and are attributed to the funnel step reached', async () => {
  const { friction } = await import('../analytics/analytics.js');
  const { moodByStep } = await import('../analytics/mood-analytics.js');
  const base = { visitorId: 'v', page: 'checkout', pageViewId: 'p' };
  const session = (sessionId, extra) => [
    { ...base, sessionId, kind: 'page_view', time: 1 },
    { ...base, sessionId, kind: 'form_start', time: 2, target: { kind: 'form', id: 'pay' } },
    ...extra
  ];
  const events = [
    ...session('a', [{ ...base, sessionId: 'a', kind: 'mood', mood: 'frustrated', score: .9, trigger: 'disabled', time: 3, target: { kind: 'btn', id: 'pay' } }]),
    ...session('b', [{ ...base, sessionId: 'b', kind: 'business', name: 'purchase', time: 3 }])
  ];
  assert.deepEqual(friction(events).find(row => row.signal === 'Frustration'), { signal: 'Frustration', target: 'btn/pay', count: 1 });
  const { rows, outcome } = moodByStep(events, [{ event: 'page_view' }, { event: 'form_start' }, { event: 'business/purchase' }]);
  assert.deepEqual(rows.map(row => [row.step, row.reached, row.frustrated]),
    [['(before first step)', 2, 0], ['page_view', 2, 0], ['form_start', 2, 1], ['business/purchase', 1, 0]]);
  assert.deepEqual(outcome, { frustrated: { sessions: 1, converted: 0 }, calm: { sessions: 1, converted: 1 } });
});

test('SDK signals feed mood: an error click is a fast signal, dead clicks and missed taps add frustration, zooms confusion', () => {
  const error = replay([{ type: 'signal', time: 1000, signal: 'error_click' }], { until: 1500 });
  const reading = error.readings.at(-1);
  assert.equal(reading.fastKind, 'error');
  assert.equal(reading.mood, 'frustrated');

  const dead = replay([1000, 1800, 2600].map(time => ({ type: 'signal', time, signal: 'dead_click' })), { until: 3000 });
  assert.ok(dead.readings.at(-1).scores.frustrated >= 0.5, 'three dead clicks in a row');
  const oneDead = replay([{ type: 'signal', time: 1000, signal: 'dead_click' }], { until: 1500 });
  assert.ok(oneDead.readings.at(-1).scores.frustrated < 0.5, 'one dead click alone is not frustration');

  const rageTap = replay([{ type: 'signal', time: 1000, signal: 'rage_tap' }], { until: 1200 });
  assert.equal(rageTap.readings.at(-1).fastKind, 'rage');
  assert.equal(rageTap.readings.at(-1).input, 'touch');

  const zooms = replay([1000, 3000, 5000].map(time => ({ type: 'signal', time, signal: 'zoom' })), { until: 5200 });
  assert.ok(zooms.readings.at(-1).scores.confused > zooms.readings[0].scores.confused);
});

test('keyboard users: repeated activation is rage, tabbing back and forth confusion, coming back by Tab lost', () => {
  const pay = control('Pay');
  const keys = [0, 250, 500, 750].map(offset => ({ type: 'key', time: 1000 + offset, deletion: false, invalidField: false, activation: true, target: pay }));
  const rage = replay(keys, { until: 1800 });
  assert.equal(rage.readings.at(-1).fastKind, 'rage');
  assert.equal(rage.readings.at(-1).input, 'keyboard');

  const targets = ['Name', 'Email', 'Plan', 'Coupon'].map(label => control(label));
  const tabs = [];
  let time = 1000;
  // Forward through four controls and back, three times, without activating anything.
  for (let round = 0; round < 3; round++) {
    for (const target of targets) tabs.push({ type: 'focus', time: time += 400, target, backward: false });
    for (const target of [...targets].reverse().slice(1)) tabs.push({ type: 'focus', time: time += 400, target, backward: true });
  }
  const wandering = replay(tabs, { until: time + 200 }).readings.at(-1);
  assert.ok(wandering.features.focusReversals > 0);
  assert.ok(wandering.features.focusRevisits > 0);
  assert.ok(Math.max(wandering.scores.confused, wandering.scores.lost) >= 0.5, JSON.stringify(wandering.scores));

  // Tabbing straight through a form is not a mood.
  const straight = targets.map((target, index) => ({ type: 'focus', time: 1000 + index * 600, target, backward: false }));
  const calm = replay(straight, { until: 4000 }).readings.at(-1);
  assert.equal(calm.mood, null);
  assert.equal(calm.input, 'keyboard');
});

test('personal baseline: a resting level learned from a fidgety person lowers model scores, not fast signals', () => {
  // Someone who opens section after section while browsing normally keeps a little "lost" evidence going.
  const fidget = [];
  for (let index = 0; index <= 20; index++) {
    const time = index * 3000;
    fidget.push({ type: 'move', time, x: 200 + (index % 5) * 120, y: 300 });
    fidget.push({ type: 'press', time, x: 200, y: 300, target: control('Section ' + (index % 4)), interactive: true });
  }
  const plain = replay(fidget, { until: 60_000, step: 500, engine: new MoodEngine({ personalize: false }) }).readings.at(-1);
  const learned = new MoodEngine({ resting: { lost: 0.25, frustrated: 0.2 } });
  const personal = replay(fidget, { until: 60_000, step: 500, engine: learned }).readings.at(-1);
  assert.ok(plain.scores.lost > 0.35, JSON.stringify(plain.scores));
  assert.ok(personal.scores.lost < plain.scores.lost - 0.1, `${personal.scores.lost} vs ${plain.scores.lost}`);
  assert.ok(learned.resting.lost > 0.2 && learned.resting.lost <= 0.3);

  // Learning is slow and capped: a minute of activity barely moves a fresh baseline.
  const fresh = new MoodEngine();
  replay(fidget, { until: 60_000, step: 500, engine: fresh });
  assert.ok(fresh.resting.lost > 0 && fresh.resting.lost < 0.05, String(fresh.resting.lost));
  assert.deepEqual(new MoodEngine({ resting: { lost: 9, confused: -1, frustrated: 'x' } }).resting, { frustrated: 0, confused: 0, lost: 0.3 });

  // A shake is still a shake for someone with a high resting frustration.
  const shake = [];
  for (let index = 0; index < 48; index++) shake.push({ type: 'move', time: 25 * index, x: 500 + [0, 40, 0, -40][index % 4], y: 300 });
  const reading = replay(shake, { until: 1200, step: 100, engine: new MoodEngine({ resting: { frustrated: 0.3 } }) }).readings.at(-1);
  assert.equal(reading.fastKind, 'shake');
  assert.equal(reading.mood, 'frustrated');
});

test('the engine stays fast with a dense window of observations', () => {
  // 120 Hz pointer, presses, scrolls and keys for 8 s: a worst case for the window.
  const engine = new MoodEngine();
  for (let time = 0; time < 8000; time += 8) {
    engine.push({ type: 'move', time, x: 400 + 300 * Math.sin(time / 90), y: 300 + 200 * Math.cos(time / 130), target: time % 400 < 200 ? control('A') : null });
    if (time % 160 === 0) engine.push({ type: 'press', time, x: 400, y: 300, target: control('B'), interactive: time % 320 === 0 });
    if (time % 96 === 0) engine.push({ type: 'scroll', time, dy: time % 192 ? 40 : -40 });
    if (time % 200 === 0) engine.push({ type: 'key', time, deletion: true, invalidField: false });
  }
  engine.evaluate(8000);
  const runs = 50;
  const started = performance.now();
  for (let index = 0; index < runs; index++) engine.evaluate(8000 + index);
  const each = (performance.now() - started) / runs;
  // The reader evaluates every 250 ms; a few ms per evaluation even here leaves the main thread free.
  assert.ok(each < 8, `${each.toFixed(2)} ms per evaluation`);
});

test('mood evaluation scores recognized states against replay labels and sweeps the threshold', async () => {
  const { moodEvaluation } = await import('../analytics/mood-analytics.js');
  const mood = (pageViewId, time, value, score) => ({ kind: 'mood', pageViewId, sessionId: 's', time, mood: value, score });
  const events = [
    mood('a', 1000, 'frustrated', 0.9),   // inside a frustrated label
    mood('a', 9000, 'frustrated', 0.55),  // outside any label: none
    mood('a', 20_000, 'confused', 0.7),   // inside a lost label
    mood('b', 5000, 'lost', 0.8),         // inside a lost label
    mood('c', 5000, 'frustrated', 0.99)   // view without labels: not evaluated
  ];
  const labels = [
    { pageViewId: 'a', start: 500, end: 3000, mood: 'frustrated' },
    { pageViewId: 'a', start: 18_000, end: 25_000, mood: 'lost' },
    { pageViewId: 'b', start: 4000, end: 8000, mood: 'lost' },
    { pageViewId: 'b', start: 20_000, end: 22_000, mood: 'frustrated' },
    { pageViewId: 'b', start: 0, end: 1, mood: 'bogus' }
  ];
  const result = moodEvaluation(events, labels, { thresholds: [0.5, 0.6], toleranceMs: 500 });
  assert.equal(result.views, 2);
  assert.deepEqual(result.labels, { frustrated: 2, confused: 0, lost: 2, none: 0 });
  const [low, high] = result.sweep;
  assert.deepEqual(low.moods.frustrated, { tp: 1, fp: 1, fn: 1, precision: 0.5, recall: 0.5, f1: 0.5 });
  assert.deepEqual(high.moods.frustrated, { tp: 1, fp: 0, fn: 1, precision: 1, recall: 0.5, f1: 0.667 });
  assert.deepEqual(low.moods.lost, { tp: 1, fp: 0, fn: 1, precision: 1, recall: 0.5, f1: 0.667 });
  assert.equal(low.moods.confused.precision, 0);
  assert.equal(low.moods.confused.recall, null);
  assert.deepEqual(result.best.frustrated, { threshold: 0.6, precision: 1, recall: 0.5, f1: 0.667 });
  assert.equal(result.confusion.confused.lost, 1);
  assert.equal(result.confusion.frustrated.none, 1);
});
