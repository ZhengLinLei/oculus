import type { CaptureContext } from './context.js';

const CLS_GAP_MS = 1000;
const CLS_WINDOW_MS = 5000;

type LayoutShift = PerformanceEntry & { hadRecentInput: boolean; value: number };

/** Opt-in paint and layout-shift observations and coarse frontend error categories. */
export class HealthCapture {
  private observers: PerformanceObserver[] = [];

  constructor(private readonly context: CaptureContext) {}

  attach(listen: AddEventListenerOptions): void {
    const { settings } = this.context;
    if (settings.errors) {
      window.addEventListener('error', () => this.context.emit({ kind: 'frontend_error', source: 'script' }), listen);
      window.addEventListener('unhandledrejection', () => this.context.emit({ kind: 'frontend_error', source: 'promise' }), listen);
    }
    if (settings.performance) this.observePaintAndLayout();
  }

  recordINP(value: number): void {
    if (this.context.settings.performance) this.context.emit({ kind: 'performance', name: 'INP', value });
  }

  stop(): void {
    for (const observer of this.observers) observer.disconnect();
    this.observers = [];
  }

  private observePaintAndLayout(): void {
    if (typeof PerformanceObserver === 'undefined') return;
    for (const [type, name] of [['paint', 'FCP'], ['largest-contentful-paint', 'LCP'], ['layout-shift', 'CLS']] as const) {
      if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
      // CLS is the largest session window: shifts less than 1 s apart, spanning at most 5 s.
      let windowValue = 0;
      let largestWindow = 0;
      let windowStart = 0;
      let lastShift = 0;
      const observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (name === 'FCP' && entry.name !== 'first-contentful-paint') continue;
          if (name === 'CLS') {
            const shift = entry as LayoutShift;
            if (shift.hadRecentInput) continue;
            if (!windowValue || entry.startTime - lastShift > CLS_GAP_MS || entry.startTime - windowStart > CLS_WINDOW_MS) {
              windowStart = entry.startTime;
              windowValue = 0;
            }
            lastShift = entry.startTime;
            windowValue += shift.value;
            if (windowValue <= largestWindow) continue;
            largestWindow = windowValue;
          }
          this.context.emit({ kind: 'performance', name, value: name === 'CLS' ? largestWindow : Math.round(entry.startTime) });
        }
      });
      observer.observe({ type, buffered: true });
      this.observers.push(observer);
    }
  }
}
