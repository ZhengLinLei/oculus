import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { DEFAULT_MOOD_WEIGHTS, MoodEngine, defaultMoodClassifier, moodClassifier, resolveMoodWeights } from '@zhenglinlei/oculus';
import { moodWeightTerms, validEvent, validMoodModel, validMoodWeights } from '@zhenglinlei/oculus/contracts';
import { EventQueue } from '../.oculus-build/src/transport.js';
import { demoHandler } from '../demo/server.mjs';
import { moodEvaluation, suggestMoodModel } from '../analytics/mood-analytics.js';

// Features where every term has evidence, so each weight matters.
const features = {
  disabledPresses: 1, pressesSameSpot: 3, pressesOnNothing: 1, nearMisses: 1, deletes: 4, invalidRetypes: 1, shake: 0.2,
  deadClicks: 1, tapMisses: 1, keyRepeats: 3, circling: 1, hoverMs: 2500, turnBacks: 1, zooms: 1, escapes: 1,
  focusReversals: 1, revisits: 1, scrollReversals: 1, sectionsOpened: 2, focusRevisits: 1, msSinceProgress: 0
};

test('the default weights list every contract term and reproduce the built-in classifier', () => {
  for (const [mood, terms] of Object.entries(moodWeightTerms)) assert.deepEqual(Object.keys(DEFAULT_MOOD_WEIGHTS[mood]).sort(), [...terms].sort());
  assert.deepEqual(moodClassifier(DEFAULT_MOOD_WEIGHTS)(features), defaultMoodClassifier(features));
  assert.ok(validMoodWeights(DEFAULT_MOOD_WEIGHTS));
});

test('weights layer term by term, later layers win, and invalid layers are ignored', () => {
  const front = { frustrated: { deadClicks: 2, scale: 0.5 } };
  const server = { frustrated: { deadClicks: 0.1 }, lost: { revisits: 1 } };
  const resolved = resolveMoodWeights(front, server, { frustrated: { unknownTerm: 1 } }, { confused: { zooms: 99 } });
  assert.equal(resolved.frustrated.deadClicks, 0.1);
  assert.equal(resolved.frustrated.scale, 0.5);
  assert.equal(resolved.lost.revisits, 1);
  assert.equal(resolved.confused.zooms, DEFAULT_MOOD_WEIGHTS.confused.zooms);
  assert.equal(validMoodModel({ model: 'x y', weights: {} }), false);
  assert.equal(validMoodModel({ model: 'v2', weights: { lost: { scale: -1 } } }), false);
  assert.equal(validMoodModel({ model: 'v2', weights: { lost: { scale: 2 } } }), true);
  // Scale 0 silences a model; a larger scale raises it.
  assert.equal(moodClassifier({ confused: { scale: 0 } })(features).confused, 0);
  assert.ok(moodClassifier({ confused: { scale: 2 } })(features).confused > defaultMoodClassifier(features).confused);
});

test('the engine uses front-end weights until the receiver sends a model, which wins; null goes back', () => {
  const presses = engine => {
    for (let index = 0; index < 3; index++) engine.push({ type: 'press', time: 100 * index, x: 10, y: 10, target: null, interactive: false });
    return engine.evaluate(400);
  };
  const plain = presses(new MoodEngine()).scores.frustrated;
  const front = new MoodEngine({ weights: { frustrated: { pressesOnNothing: 2 } }, model: 'page-v1' });
  const frontReading = presses(front);
  assert.ok(frontReading.scores.frustrated > plain);
  assert.equal(frontReading.model, 'page-v1');
  const served = new MoodEngine({ weights: { frustrated: { pressesOnNothing: 2 } }, model: 'page-v1' });
  assert.equal(served.useModel({ model: 'server-v3', weights: { frustrated: { scale: 0 } } }), true);
  const servedReading = presses(served);
  assert.equal(servedReading.scores.frustrated, 0);
  assert.equal(servedReading.model, 'server-v3');
  assert.equal(served.useModel({ model: 'bad label!', weights: {} }), false);
  assert.equal(served.useModel(null), true);
  assert.equal(served.model, 'page-v1');
  assert.equal(new MoodEngine().model, 'default');
  assert.equal(new MoodEngine({ weights: { lost: { scale: 2 } } }).model, 'custom');
  // A custom classifier is the integrator's own model: the receiver cannot override it.
  const custom = new MoodEngine({ classifier: () => ({ frustrated: 0.9 }) });
  assert.equal(custom.useModel({ model: 'server-v3', weights: {} }), false);
  assert.equal(custom.model, 'custom');
});

test('mood events carry the model, and receivers that predate it get it stripped', async () => {
  const event = { id: '6f1c2b8e-7a4d-4f2e-9b1a-000000000001', time: 1, page: 'home', pageViewId: '1bc9de63-9407-4e42-9dc8-7637bc948dce', kind: 'mood', mood: 'lost', score: 0.6 };
  assert.ok(validEvent({ ...event, model: 'labels-202612081200' }));
  assert.ok(!validEvent({ ...event, model: 'not a label' }));
  const { legacyEvent } = await import('@zhenglinlei/oculus/contracts');
  assert.equal(legacyEvent({ ...event, model: 'v2' }).model, undefined);
});

test('the queue reads the model from GET /version, keeps it for the tab and notifies listeners', async t => {
  const store = new Map();
  let served = { model: 'server-v1', weights: { frustrated: { scale: 0.7 } } };
  let asked = 0;
  globalThis.window ??= { setTimeout, clearTimeout };
  globalThis.sessionStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) };
  globalThis.fetch = async () => {
    asked++;
    return Response.json({ versions: [1], maxBatch: 40, kinds: ['page_view'], ...(served ? { mood: served } : {}) });
  };
  t.after(() => { delete globalThis.fetch; delete globalThis.sessionStorage; delete globalThis.window; });
  const queue = new EventQueue(new URL('http://localhost/api/'), {}, 'buffer', () => {});
  queue.signal = new AbortController().signal;
  const seen = [];
  queue.onMoodModel(model => seen.push(model?.model ?? null));
  queue.prepare();
  queue.prepare();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(asked, 1, 'one request while one is under way');
  assert.deepEqual(seen, ['server-v1']);
  assert.equal(queue.moodModel.weights.frustrated.scale, 0.7);

  // Another page in the same tab reads it from storage without asking.
  const next = new EventQueue(new URL('http://localhost/api/'), {}, 'buffer', () => {});
  next.signal = new AbortController().signal;
  next.prepare();
  assert.equal(next.moodModel.model, 'server-v1');
  assert.equal(asked, 1);

  // An invalid model is treated as none; negotiation off never asks.
  store.clear();
  served = { model: 'v2', weights: { frustrated: { scale: 50 } } };
  const strict = new EventQueue(new URL('http://localhost/api/'), {}, 'buffer', () => {});
  strict.signal = new AbortController().signal;
  strict.prepare();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(strict.moodModel, null);
  const off = new EventQueue(new URL('http://localhost/api/'), { negotiate: false }, 'buffer', () => {});
  off.signal = new AbortController().signal;
  off.prepare();
  assert.equal(off.moodModel, undefined);
  assert.equal(asked, 2);
});

test('labels suggest a stricter scale, and the demo server publishes it on GET /version', async () => {
  const mood = (time, score) => ({ kind: 'mood', pageViewId: 'a', time, mood: 'frustrated', score });
  // Recognized states at 0.55 are false alarms; those at 0.8 match the labels.
  const events = [mood(1000, 0.55), mood(5000, 0.55), mood(10_000, 0.8), mood(20_000, 0.8)];
  const labels = [{ pageViewId: 'a', start: 9000, end: 11_000, mood: 'frustrated' }, { pageViewId: 'a', start: 19_000, end: 21_000, mood: 'frustrated' }];
  const evaluation = moodEvaluation(events, labels, { toleranceMs: 100 });
  assert.equal(evaluation.best.frustrated.threshold, 0.6);
  const suggestion = suggestMoodModel(evaluation, { model: 'v1', weights: { frustrated: { deadClicks: 1 } } }, { minLabels: 2, model: 'v2' });
  // ln(0.5) / ln(0.4) = 0.756: a score of 0.6 becomes 0.5.
  assert.deepEqual(suggestion.changes, [{ mood: 'frustrated', threshold: 0.6, factor: 0.756, scale: 0.756 }]);
  assert.deepEqual(suggestion.weights, { frustrated: { deadClicks: 1, scale: 0.756 } });
  assert.equal(1 - (1 - 0.6) ** suggestion.changes[0].factor > 0.499, true);
  assert.deepEqual(suggestion.skipped.map(skip => skip.mood), ['confused', 'lost']);
  assert.equal(suggestMoodModel(evaluation, null, { minLabels: 5 }).changes.length, 0);

  const handler = demoHandler();
  const call = async (url, method = 'GET', body) => {
    const incoming = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
    Object.assign(incoming, { url, method });
    let status;
    let output;
    await handler(incoming, { writeHead(code) { status = code; }, end(value) { output = value; } });
    return { status, body: JSON.parse(output) };
  };
  const { changes, skipped, ...model } = suggestion;
  assert.equal((await call('/api/version')).body.mood, undefined);
  assert.equal((await call('/api/demo/mood-model', 'PUT', '{"model":"v2","weights":{"lost":{"scale":11}}}')).status, 400);
  assert.equal((await call('/api/demo/mood-model', 'PUT', JSON.stringify(model))).status, 200);
  assert.deepEqual((await call('/api/version')).body.mood, model);
  assert.equal((await call('/api/mood-model', 'PUT', JSON.stringify(model))).status, 404, 'demo ingest API has no management routes');
  assert.equal((await call('/api/demo/mood-model', 'DELETE')).status, 200);
  assert.equal((await call('/api/version')).body.mood, undefined);
});
