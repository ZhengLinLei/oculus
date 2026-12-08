import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { baselineKinds, eventKinds, legacyEvent, validEvent } from '@zhenglinlei/oculus/contracts';
import { EventQueue } from '../.oculus-build/src/transport.js';

const visitor = '989b8248-f73d-436d-92ab-d2b8502d6c6d';
const session = '0bc9de63-9407-4e42-9dc8-7637bc948dce';
let counter = 0;
const event = fields => ({
  id: '6f1c2b8e-7a4d-4f2e-9b1a-' + String(++counter).padStart(12, '0'), time: 1, page: 'home',
  pageViewId: '1bc9de63-9407-4e42-9dc8-7637bc948dce', ...fields
});

test('every kind the validator knows is listed, and the baseline is a subset', async () => {
  const source = await readFile(new URL('../contracts/validation.ts', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('export function validEvent'));
  const cases = new Set([...body.matchAll(/case '([a-z_]+)'/g)].map(match => match[1]));
  for (const kind of eventKinds) assert.ok(cases.has(kind), kind + ' has no validation');
  for (const kind of baselineKinds) assert.ok(eventKinds.includes(kind));
});

test('legacy events drop later kinds and strip later fields', () => {
  assert.equal(legacyEvent(event({ kind: 'dead_click', x: 1, y: 1, width: 10, height: 10, pointer: 'mouse' })), null);
  assert.equal(legacyEvent(event({ kind: 'lifecycle', state: 'leave' })), null);
  const view = legacyEvent(event({ kind: 'page_view', viewport: { width: 10, height: 10 }, navigation: 'reload' }));
  assert.equal(view.navigation, undefined);
  const back = legacyEvent(event({ kind: 'lifecycle', state: 'visible', awayMs: 5 }));
  assert.equal(back.awayMs, undefined);
  const mood = legacyEvent(event({ kind: 'mood', mood: 'frustrated', score: 0.7, trigger: 'error', input: 'keyboard' }));
  assert.deepEqual([mood.trigger, mood.input], [undefined, undefined]);
  const rage = legacyEvent(event({ kind: 'mood', mood: 'frustrated', score: 0.7, trigger: 'rage' }));
  assert.equal(rage.trigger, 'rage');
  for (const item of [view, back, mood, rage]) assert.ok(validEvent(item));
});

function receiver(version) {
  const posted = [];
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    requests.push((options.method ?? 'GET') + ' ' + new URL(url).pathname);
    if ((options.method ?? 'GET') === 'GET') return version();
    posted.push(...JSON.parse(options.body).events.map(item => item.kind));
    return new Response('{}', { status: 200 });
  };
  return { posted, requests };
}

async function send(options, version) {
  globalThis.window ??= { setTimeout, clearTimeout };
  const store = new Map();
  globalThis.sessionStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) };
  const { posted, requests } = receiver(version);
  const queue = new EventQueue(new URL('http://localhost/api/'), options, 'buffer', () => {});
  queue.signal = new AbortController().signal;
  for (const fields of [
    { kind: 'page_view', viewport: { width: 10, height: 10 }, navigation: 'reload' },
    { kind: 'dead_click', x: 1, y: 1, width: 10, height: 10, pointer: 'mouse' },
    { kind: 'scroll', depth: 0.5 }
  ]) queue.append(visitor, session, event(fields));
  assert.equal(await queue.flush(), true);
  return { posted, requests, queue, store };
}

test('a receiver that lists kinds gets exactly those', async t => {
  t.after(() => { delete globalThis.fetch; delete globalThis.sessionStorage; delete globalThis.window; });
  const { posted, queue, requests } = await send({}, () => Response.json({ versions: [1], maxBatch: 40, kinds: ['page_view', 'scroll'] }));
  assert.deepEqual(posted, ['page_view', 'scroll']);
  assert.equal(queue.unsupportedEvents, 1);
  assert.deepEqual(requests, ['GET /api/version', 'POST /api/events']);
});

test('a receiver without a kinds list, or without /version, gets the original contract', async t => {
  t.after(() => { delete globalThis.fetch; delete globalThis.sessionStorage; delete globalThis.window; });
  for (const version of [() => Response.json({ versions: [1], maxBatch: 40 }), () => new Response('', { status: 404 })]) {
    const { posted, queue } = await send({}, version);
    assert.deepEqual(posted, ['page_view', 'scroll']);
    assert.equal(queue.receiverKinds, 'legacy');
  }
});

test('the answer is kept for the tab, and negotiation can be turned off', async t => {
  t.after(() => { delete globalThis.fetch; delete globalThis.sessionStorage; delete globalThis.window; });
  const first = await send({}, () => Response.json({ versions: [1], maxBatch: 40, kinds: eventKinds }));
  assert.equal(first.store.size, 1);
  const off = await send({ negotiate: false }, () => { throw new Error('not asked'); });
  assert.deepEqual(off.posted, ['page_view', 'dead_click', 'scroll']);
  assert.deepEqual(off.requests, ['POST /api/events']);
});

test('an unreachable receiver is asked again later instead of being assumed old', async t => {
  t.after(() => { delete globalThis.fetch; delete globalThis.sessionStorage; delete globalThis.window; });
  globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const queue = new EventQueue(new URL('http://localhost/api/'), {}, 'buffer', () => {});
  queue.signal = new AbortController().signal;
  queue.append(visitor, session, event({ kind: 'scroll', depth: 0.5 }));
  assert.equal(await queue.flush(), false);
  assert.equal(queue.receiverKinds, undefined);
  assert.equal(queue.pendingEvents, 1);
});
