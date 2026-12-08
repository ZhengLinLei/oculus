// React bindings. Shipped as `@zhenglinlei/oculus/react` (dist/react.mjs), with `react` as a peer dependency.
// The bundle imports the core from ./oculus.mjs, the file `import "@zhenglinlei/oculus"` resolves to, so an app gets one copy.
import { createContext, createElement, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Oculus, createMoodReader } from './index.js';
import type { MoodReaderOptions, MoodReading, OculusOptions } from './index.js';

const OculusContext = createContext<Oculus | null>(null);

export interface OculusProviderProps {
  /** Base URL of the ingestion API, as for `new Oculus(endpoint)`. */
  endpoint: string;
  /** Read once, when the tracker is created. */
  options?: OculusOptions;
  /** Stable label of the current page or route. A change records a new page view. */
  page: string;
  /** Capture only while true. Pass the visitor's analytics consent. Default true. */
  enabled?: boolean;
  /** The visitor's separate consent for mood recognition; needs `options.mood` too. Default false. */
  moodConsent?: boolean;
  children?: ReactNode;
}

/** Creates one tracker for the subtree, starts it after mount and stops it on unmount. Safe during SSR. */
export function OculusProvider({ endpoint, options, page, enabled = true, moodConsent = false, children }: OculusProviderProps) {
  const [tracker, setTracker] = useState<Oculus | null>(null);
  const started = useRef<string | null>(null);

  useEffect(() => {
    const instance = new Oculus(endpoint, options);
    setTracker(instance);
    return () => {
      instance.stop();
      started.current = null;
      setTracker(null);
    };
    // The tracker is recreated only when the endpoint changes; options are read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint]);

  useEffect(() => {
    if (!tracker) return;
    if (!enabled) {
      if (started.current !== null) tracker.stop();
      started.current = null;
      return;
    }
    if (started.current === null) tracker.start(page);
    else if (started.current !== page) tracker.pageView(page);
    started.current = page;
  }, [tracker, enabled, page]);

  useEffect(() => {
    tracker?.consent({ mood: moodConsent });
  }, [tracker, moodConsent]);

  return createElement(OculusContext.Provider, { value: tracker }, children);
}

/** The tracker of the nearest `OculusProvider`, or null before mount, during SSR or outside a provider. */
export function useOculus(): Oculus | null {
  return useContext(OculusContext);
}

export interface UseMoodOptions extends Omit<MoodReaderOptions, 'scope' | 'onReading'> {
  /** Element to observe. Omit to observe the whole document. */
  scope?: RefObject<Element | null>;
  /** Set false to pause the reader. Default true. */
  enabled?: boolean;
}

/**
 * Runs an on-device mood reader and returns its latest reading, or null until the first one.
 * The component re-renders only when the state, trigger or rounded reaction changes.
 * This hook does not send telemetry; use the provider's `options.mood` for that.
 */
export function useMood({ scope, enabled = true, ...options }: UseMoodOptions = {}): MoodReading | null {
  const [reading, setReading] = useState<MoodReading | null>(null);
  const settings = useRef(options);
  settings.current = options;
  const oculus = useContext(OculusContext);

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return;
    let last = '';
    const reader = createMoodReader({
      ...settings.current,
      scope: scope?.current ?? document,
      onReading: next => {
        const key = next.mood + ':' + next.fastKind + ':' + Math.round(next.reaction * 20);
        if (key === last) return;
        last = key;
        setReading(next);
      }
    });
    // The receiver's mood model, as the provider's tracker knows it.
    const disconnect = oculus?.connectMoodReader(reader);
    reader.start();
    return () => {
      disconnect?.();
      reader.stop();
    };
  }, [enabled, scope, oculus]);

  return reading;
}
