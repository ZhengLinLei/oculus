import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import test from 'node:test';
import { demoHandler } from '../demo/server.mjs';

test('a concurrent burst accepts each event once across mixed sessions', async () => {
  const handler = demoHandler();
  const visitorId = randomUUID();
  const accepted = [];
  const count = 12;
  const batchesPerSession = 12;
  const eventsPerBatch = 40;
  const time = Date.now();
  const requests = [];
  for (let session = 0; session < count; session++) {
    const sessionId = randomUUID();
    const pageViewId = randomUUID();
    for (let batchNumber = 0; batchNumber < batchesPerSession; batchNumber++) {
      const batch = { version: 1, visitorId, sessionId, events: Array.from({ length: eventsPerBatch }, (_, index) => ({
        id: randomUUID(), kind: 'page_view', page: 'burst', pageViewId, time: time + batchNumber * eventsPerBatch + index
      })) };
      for (let repeat = 0; repeat < 2; repeat++) {
        const request = Object.assign(Readable.from([Buffer.from(JSON.stringify(batch))]), { method: 'POST', url: '/api/events' });
        requests.push(handler(request, {
          writeHead(status) { assert.equal(status, 200); },
          end(body) { accepted.push(JSON.parse(body).accepted); }
        }));
      }
    }
  }
  await Promise.all(requests);
  assert.equal(accepted.length, count * batchesPerSession * 2);
  assert.equal(accepted.reduce((sum, item) => sum + item, 0), count * batchesPerSession * eventsPerBatch);
});
