import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import test from 'node:test';
import { eventKinds } from '@zhenglinlei/oculus/contracts';
import { demoHandler } from '../demo/server.mjs';

function open() {
  const handler = demoHandler();
  async function request(url, method, body) {
    const incoming = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
    Object.assign(incoming, { url, method });
    let status;
    let output;
    await handler(incoming, {
      writeHead(code) { status = code; },
      end(value) { output = value; }
    });
    return { status, json: () => JSON.parse(output) };
  }
  return {
    get: path => request(path, 'GET'),
    send: batch => request('/api/events', 'POST', JSON.stringify(batch))
  };
}

function event(properties = {}) {
  return {
    id: randomUUID(), time: 1000, page: 'demo', pageViewId: randomUUID(),
    kind: 'page_view', ...properties
  };
}

test('loads both pages and their browser modules', async () => {
  const { get } = open();
  for (const path of ['/', '/dashboard', '/demo/return', '/reports', '/reports.js', '/report-ui.js', '/demo.js', '/dashboard.js', '/page-replay.js', '/replay.js', '/analytics.js', '/insights.js', '/style.css',
    '/dist/oculus.js']) {
    assert.equal((await get(path)).status, 200, path);
  }
});

test('rejects invalid batches and deduplicates replayed events', async () => {
  const { get, send } = open();
  const visitorId = randomUUID();
  const sessionId = randomUUID();
  const first = event();
  const second = event({
    kind: 'pointer', x: 25, y: 30, width: 390, height: 844, pointer: 'touch', speed: 500, time: 1500
  });
  const batch = { version: 1, visitorId, sessionId, events: [first, second] };
  assert.equal((await send({ ...batch, events: [first, { ...second, width: undefined }] })).status, 400);
  assert.deepEqual(await (await get('/api/demo/events')).json(), []);
  assert.deepEqual(await (await send(batch)).json(), { version: 1, accepted: 2 });
  assert.deepEqual(await (await send(batch)).json(), { version: 1, accepted: 0 });
  assert.deepEqual(await (await get('/api/sessions?visitorId=' + visitorId)).json(), {
    version: 1, visitorId, nextCursor: null,
    sessions: [{ sessionId, firstSeen: 1000, lastSeen: 1500, eventCount: 2 }]
  });
});

test('paginates history by visitor', async () => {
  const { get, send } = open();
  const visitorId = randomUUID();
  const ids = Array.from({ length: 21 }, () => randomUUID());
  for (const sessionId of ids) {
    assert.equal((await send({ version: 1, visitorId, sessionId, events: [event()] })).status, 200);
  }
  const route = '/api/sessions?visitorId=' + visitorId;
  const first = await (await get(route)).json();
  assert.deepEqual(first.sessions.map(row => row.sessionId), ids.slice(1).reverse());
  const second = await (await get(route + '&cursor=' + first.nextCursor)).json();
  assert.deepEqual(second.sessions.map(row => row.sessionId), ids.slice(0, 1));
  assert.equal(second.nextCursor, null);
  assert.deepEqual((await (await get('/api/sessions?visitorId=' + randomUUID())).json()).sessions, []);
});


test('accepts new gesture, geometry and form contracts while rejecting out-of-range geometry', async () => {
  const { send } = open();
  const ids = { version: 1, visitorId: randomUUID(), sessionId: randomUUID() };
  const gesture = event({
    kind: 'gesture', gesture: { kind: 'swipe', direction: 'left', distance: 150 }, durationMs: 200,
    section: { id: 'gallery', x: .3, y: .2 }
  });
  const form = event({ kind: 'form_abandon', target: { kind: 'form', id: 'signup' } });
  assert.equal((await send({ ...ids, events: [{ ...gesture, section: { id: 'gallery', x: 1.1, y: .2 } }] })).status, 400);
  assert.deepEqual(await (await send({ ...ids, events: [gesture, form] })).json(), { version: 1, accepted: 2 });
});


test('the demo can generate synthetic experiment and release data', async () => {
  const handler = demoHandler();
  let seeded;
  await handler({ method: 'POST', url: '/api/demo/seed' }, {
    writeHead(status) { assert.equal(status, 200); },
    end(body) { seeded = JSON.parse(body); }
  });
  assert.ok(seeded.accepted >= 100);
});


test('the original protocol fixture still ingests and the receiver advertises its supported version', async () => {
  const { get, send } = open();
  const original = JSON.parse(await readFile(new URL('./fixtures/protocol-v1-original.json', import.meta.url), 'utf8'));
  const capabilities = await get('/api/version');
  assert.deepEqual(await capabilities.json(), { versions: [1], maxBatch: 40, kinds: [...eventKinds] });
  assert.equal((await send({ ...original, version: 2 })).status, 400);
  const response = await send(original);
  assert.deepEqual(await response.json(), { version: 1, accepted: 2 });
  assert.deepEqual(await (await send(original)).json(), { version: 1, accepted: 0 });
});


test('accepts replay geometry and rejects screenshot URLs and executable markup fields', async () => {
  const { send } = open();
  const ids = { version: 1, visitorId: randomUUID(), sessionId: randomUUID() };
  const block = { x: 12, y: 200, width: 300, height: 45, background: '#101020',
    foreground: 'rgb(255, 255, 255)', border: 'transparent', fontSize: 16, label: 'Demo form' };
  const snapshot = event({ kind: 'replay_layout', layout: {
    width: 390, height: 844, scrollX: 0, scrollY: 0, background: '#ffffff', blocks: [block]
  } });
  const commands = { ...ids, events: [snapshot, event({ kind: 'replay_scroll', x: 0, y: 500 })] };
  assert.deepEqual(await (await send(commands)).json(), { version: 1, accepted: 2 });
  for (const unsafe of [{ ...block, src: 'https://other.invalid/tracking' }, { ...block, background: 'url(secret)' }]) {
    const malicious = { ...snapshot, layout: { ...snapshot.layout, blocks: [unsafe] } };
    assert.equal((await send({ ...ids, events: [malicious] })).status, 400);
  }
});
