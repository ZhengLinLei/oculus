import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { OculusProvider, useMood, useOculus } from '@zhenglinlei/oculus/react';

test('the React bindings render on the server without touching browser APIs', () => {
  const seen = [];
  function Probe() {
    seen.push([useOculus(), useMood()]);
    return createElement('span', null, 'ok');
  }
  const html = renderToString(createElement(OculusProvider, { endpoint: '/api', page: 'checkout', moodConsent: true },
    createElement(Probe)));
  assert.equal(html, '<span>ok</span>');
  assert.deepEqual(seen, [[null, null]]);
});

test('the React bindings import the core from the package instead of bundling a second copy', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../dist/react.mjs', import.meta.url), 'utf8');
  assert.match(source, /from "\.\/oculus\.mjs"/);
  assert.doesNotMatch(source, /class Oculus/);
});
