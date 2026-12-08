import { moodNames } from '../../contracts/index.js';
import type { ReportedMood, Target } from '../../contracts/index.js';
import { createMoodReader } from '../mood-reader.js';
import type { MoodReader, MoodReaderOptions } from '../mood-reader.js';
import type { MoodModel, MoodReading, MoodSignal } from '../mood.js';
import type { CaptureContext } from './context.js';

/** Reports when a recognized behavioural state starts (`mood`) and how long it lasted (`mood_end`). */
export class MoodCapture {
  private reader?: MoodReader;
  private active?: { mood: ReportedMood; since: number; target?: Target };
  private model?: MoodModel | null;

  constructor(private readonly context: CaptureContext, private readonly options: MoodReaderOptions) {}

  start(): void {
    if (this.reader) return;
    const { onReading } = this.options;
    this.reader = createMoodReader({
      ...this.options,
      onReading: reading => {
        this.observe(reading);
        onReading?.(reading);
      }
    });
    if (this.model !== undefined) this.reader.useModel(this.model);
    this.reader.start();
  }

  /** The receiver's model (or null for none). Applied now and kept for the next start. */
  useModel(model: MoodModel | null): void {
    this.model = model;
    this.reader?.useModel(model);
  }

  /** A signal derived elsewhere in the SDK (dead click, error click, rage or missed tap, zoom). */
  signal(signal: MoodSignal): void {
    this.reader?.push({ type: 'signal', signal, time: (this.options.clock ?? (() => performance.now()))() });
  }

  /** Forgets this visitor's learned baseline (pace and resting mood levels). */
  forget(): void {
    const key = this.options.baselineKey === undefined ? 'oculus.mood-baseline' : this.options.baselineKey;
    if (!key) return;
    try {
      localStorage.removeItem(key);
    } catch {
      // Nothing stored.
    }
  }

  stop(): void {
    this.end();
    this.reader?.stop();
    this.reader = undefined;
  }

  /** Closes the state at a page boundary; a state that continues starts again on the new page. */
  end(): void {
    const active = this.active;
    if (!active) return;
    this.active = undefined;
    this.context.emit({ kind: 'mood_end', mood: active.mood, durationMs: Math.round(performance.now() - active.since) }, active.target);
  }

  private observe(reading: MoodReading): void {
    const reacted: readonly string[] = this.options.reactTo ?? moodNames;
    const mood = moodNames.find(name => name === reading.mood && reacted.includes(name));
    if (mood === this.active?.mood) return;
    this.end();
    if (!mood) return;
    const target = this.targetOf(reading);
    this.active = { mood, since: performance.now(), target };
    this.context.emit({
      kind: 'mood', mood, score: Math.round(reading.score * 100) / 100, trigger: reading.fastKind ?? undefined,
      input: reading.input ?? undefined, model: reading.model
    }, target);
  }

  /** The annotated element at the reading's target (or pointer), if it is not excluded. */
  private targetOf(reading: MoodReading): Target | undefined {
    const rect = reading.target?.rect;
    const point = rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : reading.pointer;
    if (!point || typeof document.elementFromPoint !== 'function') return;
    const element = document.elementFromPoint(point.x, point.y);
    if (!element || this.context.scope.isExcluded(element)) return;
    return this.context.scope.resolve(element)?.target;
  }
}
