import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { sectionReferences } from '../server/references.mjs';

test('section screenshots are scoped to a release and use an allowed image format', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'oculus-reference-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const handle = await sectionReferences(folder);
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64');
  async function request(method, release, type, data) {
    const req = Object.assign(Readable.from(data ? [data] : []), { method, headers: { 'content-type': type } });
    const response = {};
    await handle(req, {
      writeHead(status, headers) { Object.assign(response, { status, headers }); },
      end(body) { response.body = body; }
    }, new URL('http://localhost/reference?page=product&section=hero&release=' + release));
    return response;
  }
  assert.equal((await request('PUT', 'v1', 'text/html', image)).status, 415);
  assert.equal((await request('PUT', 'v1', 'image/png', Buffer.from('bad'))).status, 415);
  assert.equal((await request('PUT', 'v1', 'image/png', image)).status, 200);
  assert.equal((await request('GET', 'v2')).status, 404);
  const found = await request('GET', 'v1');
  assert.equal(found.headers['Content-Type'], 'image/png');
  assert.deepEqual(found.body, image);
});
