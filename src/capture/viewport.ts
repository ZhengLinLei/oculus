import type { CaptureContext } from './context.js';

const RESIZE_SETTLE_MS = 150;

/** Settled viewport size and orientation changes. */
export class ViewportCapture {
  private timer?: number;

  constructor(private readonly context: CaptureContext) {}

  attach(listen: AddEventListenerOptions): void {
    if (this.context.settings.lifecycle) window.addEventListener('resize', this.resize, listen);
  }

  stop(): void {
    window.clearTimeout(this.timer);
  }

  private resize = (): void => {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      const { innerWidth: width, innerHeight: height } = window;
      this.context.emit({ kind: 'viewport_change', width, height, orientation: width > height ? 'landscape' : 'portrait' });
    }, RESIZE_SETTLE_MS);
  };
}
