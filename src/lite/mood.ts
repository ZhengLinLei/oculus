// Lite build stand-in for ../mood.ts. The constants stay so addons that read them still load.
import type { MoodEngineOptions } from '../mood.js';
import { unavailable } from './notice.js';

export const MOOD_ALERT = 0.65;
export const MOOD_REACTION_START = 0.30;

export class MoodEngine {
  constructor(_options?: MoodEngineOptions) { unavailable('MoodEngine'); }
}

export function defaultMoodClassifier(_features: Record<string, number>): never {
  return unavailable('defaultMoodClassifier');
}

export function moodClassifier(): never {
  return unavailable('moodClassifier');
}

export function resolveMoodWeights(): never {
  return unavailable('resolveMoodWeights');
}

export const DEFAULT_MOOD_WEIGHTS = {};
