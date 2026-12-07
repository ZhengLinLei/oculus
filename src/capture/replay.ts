import { replayLayout } from '../replay-layout.js';
import type { CaptureContext } from './context.js';

const LAYOUT_DEBOUNCE_MS = 350;
const layoutAttributes = ['class', 'style', 'hidden', 'open', 'oculus-replay', 'oculus-replay-text', 'oculus-replay-mask'];

/** Simplified page layout snapshots for replay, recaptured after DOM changes and resizes. */
export class ReplayCapture {
  private observer?: MutationObserver;
  private timer?: number;
  private signature = '';

  constructor(private readonly context: CaptureContext) {}

  attach(listen: AddEventListenerOptions): void {
    if (!this.context.settings.replay || typeof MutationObserver === 'undefined') return;
    this.observer = new MutationObserver(this.schedule);
    this.observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: layoutAttributes });
    window.addEventListener('resize', this.schedule, listen);
  }

  /** Captures the layout for a new page view, even if it matches the previous view. */
  beginPage(): void {
    this.signature = '';
    this.capture();
  }

  stop(): void {
    this.observer?.disconnect();
    window.clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule = (): void => {
    if (this.timer !== undefined) return;
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      this.capture();
    }, LAYOUT_DEBOUNCE_MS);
  };

  private capture(): void {
    if (!this.context.settings.replay || document.hidden) return;
    const layout = replayLayout(element => this.context.scope.isExcluded(element));
    const signature = JSON.stringify([layout.width, layout.height, layout.background, layout.blocks]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.context.emit({ kind: 'replay_layout', layout });
  }
}
