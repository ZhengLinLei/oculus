// Lite build stand-in for ../capture/mood.ts: mood recognition is left out, so the option only warns.
import type { MoodReaderOptions } from '../mood-reader.js';
import type { MoodModel, MoodSignal } from '../mood.js';
import type { CaptureContext } from '../capture/context.js';
import { needsFullBuild } from './notice.js';

export class MoodCapture {
  constructor(_context: CaptureContext, _options: MoodReaderOptions) {}
  start(): void { needsFullBuild('mood recognition (the `mood` option)'); }
  signal(_signal: MoodSignal): void {}
  useModel(_model: MoodModel | null): void {}
  forget(): void {}
  stop(): void {}
  end(): void {}
}
