// Lite build stand-in for ../mood-reader.ts.
import type { MoodReader, MoodReaderOptions } from '../mood-reader.js';
import { unavailable } from './notice.js';

export function createMoodReader(_options?: MoodReaderOptions): MoodReader {
  return unavailable('createMoodReader');
}
