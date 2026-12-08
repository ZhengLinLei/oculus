import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { Oculus, createMoodReader } from '@zhenglinlei/oculus';
import { VERSION } from '@zhenglinlei/oculus/contracts';

const dist = new URL('../dist/', import.meta.url);

test('dist has the classic script, its minified copy, an ES module, the lite core, the bindings and the addons', async () => {
  const files = await readdir(dist, { recursive: true });
  assert.deepEqual(files.filter(file => /\.(?:mjs|cjs|js)$/.test(file)).sort(),
    ['angular.mjs', 'debug.mjs', 'help.mjs', 'oculus-debug.js', 'oculus-help.js', 'oculus-lite.min.js', 'oculus-lite.mjs', 'oculus.js', 'oculus.min.js', 'oculus.mjs', 'react.mjs']);
});

test('the classic debug addon reads window.OculusSDK and defines window.OculusDebug', async () => {
  const addon = await readFile(new URL('oculus-debug.js', dist), 'utf8');
  assert.throws(() => runInNewContext(addon, {}), /needs oculus\.js/);
  const context = { location: { search: '' } };
  runInNewContext(await readFile(new URL('oculus.js', dist), 'utf8'), context);
  runInNewContext(addon, context);
  assert.equal(typeof context.OculusDebug.attachDebug, 'function');
  assert.equal(typeof context.OculusDebug.attachedDebug, 'function');
});

test('the debug ES module shares the core module', async () => {
  const source = await readFile(new URL('debug.mjs', dist), 'utf8');
  assert.deepEqual([...new Set([...source.matchAll(/from\s*["']([^"']+)["']/g)].map(match => match[1]))], ['./oculus.mjs']);
  const debug = await import('@zhenglinlei/oculus/debug');
  assert.equal(typeof debug.attachDebug, 'function');
});

test('the help component ships as an ES module sharing the core and as a classic script', async () => {
  const source = await readFile(new URL('help.mjs', dist), 'utf8');
  assert.deepEqual([...new Set([...source.matchAll(/from\s*["']([^"']+)["']/g)].map(match => match[1]))], ['./oculus.mjs']);
  assert.equal(typeof (await import('@zhenglinlei/oculus/help')).attachHelp, 'function');
  const context = {};
  runInNewContext(await readFile(new URL('oculus.js', dist), 'utf8'), context);
  runInNewContext(await readFile(new URL('oculus-help.js', dist), 'utf8'), context);
  assert.equal(typeof context.OculusHelp.attachHelp, 'function');
});

for (const file of ['oculus.js', 'oculus.min.js']) {
  test(file + ' works from a plain script tag and from require', async () => {
    const context = {};
    runInNewContext(await readFile(new URL(file, dist), 'utf8'), context);
    assert.equal(typeof context.Oculus, 'function');
    assert.equal(context.Oculus, context.OculusSDK.Oculus);
    assert.equal(context.OculusSDK.VERSION, VERSION);
    assert.equal(typeof context.OculusSDK.createMoodReader, 'function');
    const required = createRequire(import.meta.url)(new URL(file, dist).pathname);
    assert.deepEqual(Object.keys(required).sort(), Object.keys(context.OculusSDK).sort());
  });
}

test('import resolves to the ES module with the same exports as the classic script', async () => {
  const esm = await import(new URL('oculus.mjs', dist).href);
  assert.equal(esm.Oculus, Oculus);
  assert.equal(esm.createMoodReader, createMoodReader);
  assert.deepEqual(Object.keys(esm).sort(), Object.keys(createRequire(import.meta.url)('@zhenglinlei/oculus')).sort());
});
