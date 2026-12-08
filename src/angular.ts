// Angular bindings, shipped as `@zhenglinlei/oculus/angular` (dist/angular.mjs) with @angular/core and @angular/router
// as peer dependencies. They use only functional APIs (providers, inject, signals), so they need no
// decorators and no Angular compiler step. The bundle imports the core from ./oculus.mjs.
import { DestroyRef, ENVIRONMENT_INITIALIZER, ElementRef, InjectionToken, afterNextRender, effect, inject, isSignal, makeEnvironmentProviders, signal } from '@angular/core';
import type { EnvironmentProviders, Signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Oculus, createMoodReader } from './index.js';
import type { MoodReaderOptions, MoodReading, OculusOptions } from './index.js';

type Input<T> = T | Signal<T>;

export interface OculusConfig {
  /** Base URL of the ingestion API, as for `new Oculus(endpoint)`. */
  endpoint: string;
  /** SDK options, read once. */
  options?: OculusOptions;
  /** Label of the first page. With `provideOculusRouter`, routes set it afterwards. Default 'page'. */
  page?: string;
  /** Capture only while true: pass the visitor's analytics consent. Default true. */
  enabled?: Input<boolean>;
  /** The visitor's separate consent for mood recognition; needs `options.mood` too. Default false. */
  moodConsent?: Input<boolean>;
}

/** Starts, stops and relabels one tracker as consent and the page change. */
class Controller {
  private started: string | null = null;
  enabled = true;
  constructor(readonly tracker: Oculus, public page: string) {}

  update(change: { enabled?: boolean; page?: string }): void {
    if (change.enabled !== undefined) this.enabled = change.enabled;
    if (change.page !== undefined) this.page = change.page;
    if (!this.enabled) {
      if (this.started !== null) this.tracker.stop();
      this.started = null;
    } else if (this.started === null) {
      this.tracker.start(this.page);
      this.started = this.page;
    } else if (this.started !== this.page) {
      this.tracker.pageView(this.page);
      this.started = this.page;
    }
  }
}

/** The app's tracker, or null during server-side rendering. */
export const OCULUS = new InjectionToken<Oculus | null>('Oculus');
const CONTROLLER = new InjectionToken<Controller | null>('Oculus controller');

function initializer(run: () => void) {
  return { provide: ENVIRONMENT_INITIALIZER, multi: true, useValue: run };
}

function bind<T>(value: Input<T> | undefined, apply: (value: T) => void): void {
  if (value === undefined) return;
  if (isSignal(value)) effect(() => apply(value()));
  else apply(value);
}

/**
 * Adds a tracker to the application: `bootstrapApplication(App, { providers: [provideOculus({ … })] })`.
 * Capture starts when `enabled` is true and stops when it turns false. Nothing runs on the server.
 */
export function provideOculus(config: OculusConfig): EnvironmentProviders {
  return makeEnvironmentProviders([
    {
      provide: OCULUS,
      useFactory: () => typeof window === 'undefined' ? null : new Oculus(config.endpoint, config.options)
    },
    {
      provide: CONTROLLER,
      useFactory: () => {
        const tracker = inject(OCULUS);
        return tracker && new Controller(tracker, config.page ?? 'page');
      }
    },
    initializer(() => {
      const controller = inject(CONTROLLER);
      if (!controller) return;
      inject(DestroyRef).onDestroy(() => controller.tracker.stop());
      bind(config.moodConsent ?? false, mood => controller.tracker.consent({ mood }));
      bind(config.enabled ?? true, enabled => controller.update({ enabled }));
    })
  ]);
}

/**
 * Records a page view after each completed navigation. `label` maps the final URL to a stable page
 * label; return null to skip a URL. Example: `url => url.split('?')[0].replace(/\/\d+/g, '/:id').slice(1) || 'home'`.
 */
export function provideOculusRouter(label: (url: string) => string | null): EnvironmentProviders {
  return makeEnvironmentProviders([
    initializer(() => {
      const controller = inject(CONTROLLER, { optional: true });
      if (!controller) return;
      const subscription = inject(Router).events.subscribe(event => {
        if (!(event instanceof NavigationEnd)) return;
        const page = label(event.urlAfterRedirects);
        if (page) controller.update({ page });
      });
      inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
    })
  ]);
}

/** The application's tracker, or null on the server. Call in an injection context. */
export function injectOculus(): Oculus | null {
  return inject(OCULUS, { optional: true }) ?? null;
}

export interface InjectMoodOptions extends Omit<MoodReaderOptions, 'scope' | 'onReading'> {
  /** What to observe: 'host' for the component's element, an element or ElementRef, or a function returning one (for viewChild). Default: the document. */
  scope?: 'host' | Element | ElementRef<Element> | (() => Element | ElementRef<Element> | undefined);
}

/**
 * Runs an on-device mood reader for the lifetime of the calling component and returns its latest
 * reading as a signal (null until the first one). It starts after the first render, only in the
 * browser, and updates only when the state, fast signal or rounded reaction changes. It sends nothing;
 * telemetry comes from `options.mood` in `provideOculus`.
 */
export function injectMood({ scope, ...options }: InjectMoodOptions = {}): Signal<MoodReading | null> {
  const reading = signal<MoodReading | null>(null);
  const host = scope === 'host' ? inject(ElementRef) : null;
  const destroyRef = inject(DestroyRef);
  const oculus = inject(OCULUS, { optional: true });
  afterNextRender(() => {
    const target = host ?? (typeof scope === 'function' ? scope() : scope);
    const element = target instanceof ElementRef ? target.nativeElement : target;
    let last = '';
    const reader = createMoodReader({
      ...options,
      scope: element instanceof Element ? element : document,
      onReading: next => {
        const key = next.mood + ':' + next.fastKind + ':' + Math.round(next.reaction * 20);
        if (key === last) return;
        last = key;
        reading.set(next);
      }
    });
    // The receiver's mood model, as the provided tracker knows it.
    const disconnect = oculus?.connectMoodReader(reader);
    reader.start();
    destroyRef.onDestroy(() => {
      disconnect?.();
      reader.stop();
    });
  });
  return reading.asReadonly();
}
