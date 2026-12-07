import type { CaptureContext } from './context.js';

const SCROLL_INTERVAL_MS = 100;

/** Scroll depth, plus exact scroll offsets for replay when replay is enabled. */
export class ScrollCapture {
  private lastScroll = 0;
  private replayTimer?: number;
  private replayPosition?: { x: number; y: number };

  constructor(private readonly context: CaptureContext) {}

  attach(listen: AddEventListenerOptions): void {
    window.addEventListener('scroll', this.scroll, listen);
  }

  /** Records a throttled replay offset that has not been sent yet. */
  flush(): void {
    if (this.replayTimer !== undefined) this.recordReplayScroll();
  }

  /** Starts a new page view. */
  reset(): void {
    this.stop();
    this.lastScroll = 0;
    this.replayPosition = undefined;
  }

  stop(): void {
    window.clearTimeout(this.replayTimer);
    this.replayTimer = undefined;
  }

  private recordReplayScroll = (): void => {
    this.stop();
    const position = { x: Math.round(window.scrollX), y: Math.round(window.scrollY) };
    if (this.replayPosition?.x === position.x && this.replayPosition.y === position.y) return;
    this.replayPosition = position;
    this.context.emit({ kind: 'replay_scroll', ...position });
  };

  private scroll = (): void => {
    const now = performance.now();
    const replay = this.context.settings.replay || !!this.context.settings.domReplay;
    const sinceLast = now - this.lastScroll;
    if (sinceLast < SCROLL_INTERVAL_MS) {
      // Throttled: make sure replay still receives the final offset.
      if (replay && this.replayTimer === undefined) {
        this.replayTimer = window.setTimeout(this.recordReplayScroll, SCROLL_INTERVAL_MS - sinceLast);
      }
      return;
    }
    this.lastScroll = now;
    const available = document.documentElement.scrollHeight - window.innerHeight;
    const depth = available > 0 ? Math.max(0, Math.min(1, window.scrollY / available)) : 0;
    this.context.emit({ kind: 'scroll', depth });
    if (replay) this.recordReplayScroll();
  };
}
