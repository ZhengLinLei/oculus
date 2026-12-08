import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { eventKinds } from '@zhenglinlei/oculus/contracts';
import { createReceiver } from '../examples/receiver-sqlite/receiver.mjs';
import { exportEvents } from '../examples/warehouse-export/export.mjs';

async function call(receiver, method, url, body) {
  const request = Object.assign(Readable.from(body ? [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))] : []),
    { method, url, headers: {} });
  let status;
  let result;
  await receiver.handle(request, { writeHead(code) { status = code; }, end(data) { result = data ? JSON.parse(data) : undefined; } });
  return { status, result };
}

const event = (time, kind = 'click', extra = {}) => ({
  id: randomUUID(), time, page: 'checkout', pageViewId: randomUUID(), kind,
  x: 10, y: 20, width: 800, height: 600, pointer: 'mouse', ...extra
});

test('the SQLite receiver example implements ingest, idempotency, history and retention', async () => {
  let clock = Date.UTC(2026, 11, 7);
  const receiver = createReceiver({ file: ':memory:', retentionDays: 30, now: () => clock });
  const visitorId = randomUUID();
  const sessionId = randomUUID();
  const events = [event(clock - 1000), event(clock + 5 * 86_400_000)];
  const batch = { version: 1, visitorId, sessionId, events };
  assert.deepEqual((await call(receiver, 'GET', '/analytics/oculus/version')).result, { versions: [1], maxBatch: 40, kinds: [...eventKinds] });
  assert.deepEqual((await call(receiver, 'POST', '/analytics/oculus/events', batch)).result, { version: 1, accepted: 2 });
  assert.equal((await call(receiver, 'POST', '/analytics/oculus/events', batch)).result.accepted, 0);
  assert.equal((await call(receiver, 'POST', '/events', { ...batch, version: 9 })).status, 400);
  assert.equal((await call(receiver, 'POST', '/events', '{')).status, 400);
  const history = (await call(receiver, 'GET', '/analytics/oculus/sessions?visitorId=' + visitorId)).result;
  assert.deepEqual(history.sessions, [{ sessionId, firstSeen: clock - 1000, lastSeen: clock, eventCount: 2 }]);
  assert.equal(history.nextCursor, null);
  clock += 31 * 86_400_000;
  assert.equal(receiver.purge(), 2);
  receiver.close();
});

test('the warehouse export example writes incremental NDJSON per day with a BigQuery schema', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'oculus-export-'));
  const file = join(folder, 'events.sqlite');
  let clock = Date.UTC(2026, 11, 6, 12);
  const receiver = createReceiver({ file, now: () => clock });
  const visitorId = randomUUID();
  const sessionId = randomUUID();
  const send = events => call(receiver, 'POST', '/events', { version: 1, visitorId, sessionId, events });
  const mood = { id: randomUUID(), time: clock, page: 'checkout', pageViewId: randomUUID(), kind: 'mood', mood: 'frustrated', score: 0.9, trigger: 'rage' };
  assert.equal((await send([event(clock), mood])).result.accepted, 2);
  const out = join(folder, 'out');
  const first = await exportEvents({ db: file, out, batchSize: 1 });
  assert.equal(first.exported, 2);
  assert.deepEqual(first.files, ['events-2026-12-06.ndjson']);
  clock += 86_400_000;
  await send([event(clock)]);
  const second = await exportEvents({ db: file, out });
  assert.equal(second.exported, 1);
  assert.deepEqual(second.files, ['events-2026-12-07.ndjson']);
  assert.equal((await exportEvents({ db: file, out })).exported, 0);
  const rows = (await readFile(join(out, 'events-2026-12-06.ndjson'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows.length, 2);
  assert.ok(rows.some(row => row.mood === 'frustrated'));
  assert.ok((await readdir(out)).includes('bigquery-schema.json'));
  receiver.close();
});
