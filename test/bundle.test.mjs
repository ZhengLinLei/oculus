import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { Oculus } from 'oculus';
import { VERSION } from 'oculus/contracts';

test('one dist JavaScript file provides classic browser and package entry points', async () => {
  const dist = new URL('../dist/', import.meta.url);
  const files = await readdir(dist, { recursive: true });
  assert.deepEqual(files.filter(file => /\.(?:mjs|cjs|js)$/.test(file)), ['oculus.js']);
  const context = {};
  runInNewContext(await readFile(new URL('oculus.js', dist), 'utf8'), context);
  assert.equal(typeof context.Oculus, 'function');
  assert.equal(context.Oculus, context.OculusSDK.Oculus);
  assert.equal(context.OculusSDK.VERSION, VERSION);
  assert.equal(createRequire(import.meta.url)('oculus').Oculus, Oculus);
});
