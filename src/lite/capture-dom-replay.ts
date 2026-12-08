// Lite build stand-in for ../capture/dom-replay.ts: masked DOM replay is left out, so the option only warns.
import type { CaptureContext } from '../capture/context.js';
import { needsFullBuild } from './notice.js';

export class DomReplayCapture {
  constructor(private readonly context: CaptureContext) {}
  attach(_listen: AddEventListenerOptions): void {
    if (this.context.settings.domReplay) needsFullBuild('DOM replay (the `domReplay` option)');
  }
  beginPage(): void {}
  flush(): void {}
  stop(): void {}
}
