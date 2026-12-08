import assert from 'node:assert/strict';
import test from 'node:test';
import { isUuid } from '@zhenglinlei/oculus/contracts';
import { randomId } from '../.oculus-build/src/uuid.js';

test('randomId falls back to getRandomValues where randomUUID is missing (plain HTTP, Safari < 15.4)', t => {
  const native = crypto.randomUUID;
  t.after(() => { crypto.randomUUID = native; });
  assert.ok(isUuid(randomId()));
  crypto.randomUUID = undefined;
  const ids = new Set(Array.from({ length: 2000 }, randomId));
  assert.equal(ids.size, 2000);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok([...ids].every(isUuid));
});
