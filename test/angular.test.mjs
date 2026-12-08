import '@angular/compiler';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { ApplicationRef, createEnvironmentInjector, Injector, provideZonelessChangeDetection, runInInjectionContext, signal, ɵINJECTOR_SCOPE } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { OCULUS, injectOculus, provideOculus, provideOculusRouter } from '@zhenglinlei/oculus/angular';

// A root injector like the one bootstrapApplication creates, with a recording tracker in place of Oculus.
function app(config, { tracker, router } = {}) {
  const providers = [
    { provide: ɵINJECTOR_SCOPE, useValue: 'root' }, provideZonelessChangeDetection(),
    provideOculus(config), provideOculusRouter(url => url.split('?')[0].slice(1) || 'home')
  ];
  if (tracker) providers.push({ provide: OCULUS, useValue: tracker });
  if (router) providers.push({ provide: Router, useValue: router });
  return createEnvironmentInjector(providers, Injector.NULL);
}

function recorder() {
  const calls = [];
  const tracker = {};
  for (const name of ['start', 'stop', 'pageView', 'consent']) tracker[name] = (...args) => { calls.push([name, ...args]); };
  return { tracker, calls };
}

test('provideOculus follows consent signals, router navigations and the app lifetime', async () => {
  globalThis.window = {};
  const { tracker, calls } = recorder();
  const events = new Subject();
  const enabled = signal(false);
  const moodConsent = signal(false);
  const injector = app({ endpoint: '/api', page: 'home', enabled, moodConsent }, { tracker, router: { events } });
  const flush = () => injector.get(ApplicationRef).tick();
  flush();
  assert.deepEqual(calls, [['consent', { mood: false }]]);
  enabled.set(true);
  moodConsent.set(true);
  flush();
  events.next(new NavigationEnd(1, '/cart?step=2', '/cart?step=2'));
  events.next(new NavigationEnd(2, '/cart', '/cart'));
  enabled.set(false);
  flush();
  enabled.set(true);
  flush();
  assert.deepEqual(calls.slice(1), [
    ['consent', { mood: true }], ['start', 'home'], ['pageView', 'cart'], ['stop'], ['start', 'cart']
  ]);
  assert.equal(runInInjectionContext(injector, injectOculus), tracker);
  injector.destroy();
  assert.deepEqual(calls.at(-1), ['stop']);
  delete globalThis.window;
});

test('nothing is created during server-side rendering', () => {
  assert.equal(typeof window, 'undefined');
  const injector = app({ endpoint: '/api' }, { router: { events: new Subject() } });
  assert.equal(runInInjectionContext(injector, injectOculus), null);
  injector.destroy();
});

test('the Angular bindings import the core from the package instead of bundling a second copy', async () => {
  const source = await readFile(new URL('../dist/angular.mjs', import.meta.url), 'utf8');
  assert.match(source, /from "\.\/oculus\.mjs"/);
  assert.doesNotMatch(source, /class Oculus/);
});
