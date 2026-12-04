import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { projectStorage } from '../server/project-storage.mjs';

test('migrates a legacy snapshot and only replaces partitions whose contents change', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'oculus-storage-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const first = { id: 'a', time: 1000 };
  const second = { id: 'b', time: 86_401_000 };
  await writeFile(join(folder, 'events.json'), JSON.stringify({
    format: 1, events: [first, second], audit: [{ action: 'export_visitor' }]
  }));
  const storage = await projectStorage(folder, 'config');
  assert.deepEqual(storage.events(), [first, second]);
  assert.equal(storage.audit()[0].action, 'export_visitor');
  const original = await readdir(folder);
  assert.ok(!original.includes('events.json'));
  assert.ok(original.includes('manifest.json'));
  const secondPartition = original.find(file => file.startsWith('day-1-'));
  assert.ok(secondPartition);

  await storage.commit([second], { action: 'delete_visitor', count: 1 });
  assert.deepEqual((await readdir(folder)).sort(), [secondPartition, 'manifest.json'].sort());
  const restored = await projectStorage(folder, 'config');
  assert.deepEqual(restored.events(), [second]);
  assert.equal(restored.audit().at(-1).action, 'delete_visitor');
});
