import { moodWeightTerms, validMoodModel, validMoodWeights } from '../contracts/index.js';
import type { FastKind, MoodInput, MoodModel, MoodWeights } from '../contracts/index.js';

export type { FastKind, MoodInput, MoodModel, MoodWeights } from '../contracts/index.js';
/** Signals the SDK derives elsewhere (see `InsightCapture`) that the mood engine also weighs. */
export type MoodSignal = 'dead_click' | 'error_click' | 'rage_tap' | 'tap_miss' | 'zoom';
export type MoodName = 'frustrated' | 'confused' | 'lost' | 'away';
type ClassName = 'none' | 'lost' | 'confused' | 'frustrated';

export interface MoodTarget {
  label: string;
  tag: string;
  disabled: boolean;
  invalid: boolean;
  rect: { x: number; y: number; width: number; height: number };
}

export interface MoodReading {
  time: number;
  mood: MoodName | null;
  /** Intensity 0..1 of the dominant mood. */
  score: number;
  /** Smoothed 0..1 reaction strength, suitable for a CSS variable. */
  reaction: number;
  scores: { lost: number; confused: number; away: number; frustrated: number };
  fast: number;
  fastKind: FastKind | null;
  /** The most recent kind of input: pointer (mouse or pen), touch or keyboard. Null before any input. */
  input: MoodInput | null;
  /** The weights that produced this reading (see `MoodEngine.model`). */
  model: string;
  /** Client pixels, and 0..1 relative to the observed scope. */
  pointer: { x: number; y: number; nx: number; ny: number } | null;
  /** The element last pressed (within 2 s) or under the pointer. */
  target: MoodTarget | null;
  features: Record<string, number>;
}

export type MoodClassifier = (features: Record<string, number>) => Partial<Record<ClassName, number>>;

/** Positions, timings and element facts only. Observations never carry text values or key contents. */
export type MoodObservation =
  | { type: 'move'; time: number; x: number; y: number; target?: MoodTarget | null }
  | { type: 'press'; time: number; x: number; y: number; target: MoodTarget | null; interactive: boolean; touch?: boolean }
  | { type: 'scroll'; time: number; dy: number }
  /**
   * A key category, never the key itself: `deletion` (Backspace/Delete), `activation` (Enter or Space on a control,
   * with that control as `target`) and `escape`.
   */
  | { type: 'key'; time: number; deletion: boolean; invalidField: boolean; activation?: boolean; escape?: boolean; target?: MoodTarget | null }
  /** Keyboard focus moved to `target` with Tab (`backward` for Shift+Tab). */
  | { type: 'focus'; time: number; target: MoodTarget | null; backward: boolean }
  /** A signal the SDK derived: a dead or error click, a rage or missed tap, a pinch-zoom. */
  | { type: 'signal'; time: number; signal: MoodSignal }
  | { type: 'progress'; time: number }
  | { type: 'visibility'; time: number; hidden: boolean }
  | { type: 'leave'; time: number }
  | { type: 'enter'; time: number };

export interface MoodEngineOptions {
  /** Sliding window for features, default 8000 ms. */
  windowMs?: number;
  /** Moods that raise `reaction`. Default frustrated, confused and lost. 'away' never does. */
  reactTo?: MoodName[];
  /**
   * Replaces the built-in class strengths; fast signals still apply. A custom classifier also ignores `weights`
   * and models from the receiver, and readings report the model `custom`.
   */
  classifier?: MoodClassifier;
  /** Weights for the built-in classifier, layered over the defaults. A model from the receiver wins over them. */
  weights?: MoodWeights;
  /** Label for these weights on readings and `mood` events. Default `default`, or `custom` with `weights`. */
  model?: string;
  /** Typical pointer speed of this person in px/s, used for `paceRatio`. */
  baselineSpeed?: number;
  /** The observed area, for normalized pointer coordinates. */
  bounds?: () => { x: number; y: number; width: number; height: number } | null;
  /**
   * This person's resting level of each mood model, learned from earlier visits (see `MoodEngine.resting`).
   * Scores are measured above it, so someone who always fidgets is not read as frustrated. Fast signals are not
   * affected. Default 0 for each.
   */
  resting?: Partial<MoodResting>;
  /** Learn `resting` while the person is active. Default true. */
  personalize?: boolean;
}

/** Resting level of each modelled mood, 0..MAX_RESTING. */
export type MoodResting = Record<'frustrated' | 'confused' | 'lost', number>;
/** A resting level never exceeds this, so a person who is often frustrated can still be recognized. */
export const MAX_RESTING = 0.3;
/** Active time over which `resting` moves halfway to the current level. */
const RESTING_HALF_LIFE_MS = 10 * 60_000;
const ACTIVE_MS = 2000;

/** Score at which a mood is recognized and `reaction` is full. */
export const MOOD_ALERT = 0.65;
/** Score at which `reaction` starts to rise. */
export const MOOD_REACTION_START = 0.30;
const MOOD_ON = 0.5;
const MOOD_OFF = 0.4;
const MOOD_HOLD_MS = 1000;
const REACTION_RISE_MS = 100;
const REACTION_HOLD_MS = 1000;
const REACTION_DECAY_MS = 3000;
const PRESS_TARGET_MS = 2000;
const DEFAULT_BASELINE = 600;
const STOP_RADIUS = 30;
const STOP_MS = 300;
const PLACE_RADIUS = 80;
const SEGMENT_GAP_MS = 500;
const MIN_SEGMENT_PX = 3;

type Move = { time: number; x: number; y: number; target: MoodTarget | null };
type Press = Extract<MoodObservation, { type: 'press' }>;
type Segment = { time: number; length: number; speed: number; heading: number };

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
/** Maps an unbounded non-negative evidence sum to 0..1. */
const saturate = (evidence: number) => 1 - Math.exp(-Math.max(0, evidence));
/** Weight of an observation `age` ms old, halving every `halfLife` ms. */
const decay = (age: number, halfLife: number) => 0.5 ** (age / halfLife);
const angleBetween = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const sameTarget = (a: MoodTarget | null, b: MoodTarget | null) => !!a && !!b && a.tag === b.tag && a.label === b.label &&
  a.rect.x === b.rect.x && a.rect.y === b.rect.y;
const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places;
/** Keyboard focus has no position to compare, so the same control is the same tag and label. */
const sameFocus = (a: MoodTarget | null, b: MoodTarget | null) => !!a && !!b && a.tag === b.tag && a.label === b.label;

/** Built-in weights of the default classifier. Each multiplies one evidence term; `scale` multiplies the sum. */
export const DEFAULT_MOOD_WEIGHTS: ResolvedMoodWeights = {
  frustrated: {
    scale: 1, disabledPresses: 0.55, pressesSameSpot: 0.35, pressesOnNothing: 0.25, nearMisses: 0.4, deletes: 0.15,
    invalidRetypes: 0.3, shake: 0.8, deadClicks: 0.45, tapMisses: 0.4, keyRepeats: 0.35
  },
  confused: { scale: 1, circling: 0.9, hoverMs: 0.5, turnBacks: 0.45, zooms: 0.3, escapes: 0.3, focusReversals: 0.3 },
  lost: { scale: 1, revisits: 0.3, scrollReversals: 0.35, sectionsOpened: 0.35, focusRevisits: 0.3 }
};

/** Every weight set, each term present. */
export type ResolvedMoodWeights = { [M in keyof typeof moodWeightTerms]: { [T in typeof moodWeightTerms[M][number]]: number } };

/**
 * Layers partial weights over the defaults, later layers winning term by term. Layers that fail validation
 * (unknown terms, values outside 0..MAX_MOOD_WEIGHT) are ignored as a whole.
 */
export function resolveMoodWeights(...layers: Array<MoodWeights | null | undefined>): ResolvedMoodWeights {
  const result: ResolvedMoodWeights = {
    frustrated: { ...DEFAULT_MOOD_WEIGHTS.frustrated }, confused: { ...DEFAULT_MOOD_WEIGHTS.confused }, lost: { ...DEFAULT_MOOD_WEIGHTS.lost }
  };
  for (const layer of layers) {
    if (!layer || !validMoodWeights(layer)) continue;
    for (const mood of Object.keys(layer) as Array<keyof ResolvedMoodWeights>) {
      Object.assign(result[mood], layer[mood]);
    }
  }
  return result;
}

/**
 * The transparent built-in classifier with the given weights. Each mood is a saturating weighted sum of named
 * features, so a reading can always be explained by the features that produced it.
 */
export function moodClassifier(weights: MoodWeights = {}): MoodClassifier {
  const { frustrated: w, confused: c, lost: l } = resolveMoodWeights(weights);
  return f => {
    const frustrated = saturate(w.scale * (
      w.disabledPresses * f.disabledPresses + w.pressesSameSpot * Math.max(0, f.pressesSameSpot - 2) +
      w.pressesOnNothing * f.pressesOnNothing + w.nearMisses * f.nearMisses + w.deletes * Math.max(0, f.deletes - 3) +
      w.invalidRetypes * f.invalidRetypes + w.shake * f.shake +
      // Clicks that did nothing, taps that missed, and the same key pressed on a control that does not respond.
      w.deadClicks * (f.deadClicks ?? 0) + w.tapMisses * (f.tapMisses ?? 0) + w.keyRepeats * Math.max(0, (f.keyRepeats ?? 0) - 2)));
    const confused = saturate(c.scale * (
      c.circling * Math.max(0, f.circling - 0.5) + c.hoverMs * Math.max(0, (f.hoverMs - 1500) / 1000) + c.turnBacks * f.turnBacks +
      // Zooming in to read, backing out with Escape, and tabbing back and forth.
      c.zooms * (f.zooms ?? 0) + c.escapes * (f.escapes ?? 0) + c.focusReversals * (f.focusReversals ?? 0)));
    // Searching (revisits, scroll reversals, opening section after section) is amplified by a lack of
    // progress; a long pause alone, such as reading, is not lost.
    const stall = clamp((f.msSinceProgress - 20_000) / 40_000);
    const lost = saturate(l.scale * (l.revisits * f.revisits + l.scrollReversals * f.scrollReversals +
      l.sectionsOpened * Math.max(0, f.sectionsOpened - 1) + l.focusRevisits * (f.focusRevisits ?? 0)) * (0.6 + 0.8 * stall));
    return { none: 1 - Math.max(frustrated, confused, lost), frustrated, confused, lost };
  };
}

/** The built-in classifier with the built-in weights. */
export const defaultMoodClassifier: MoodClassifier = moodClassifier();

/** Pure, DOM-free mood recognition over a stream of observations. */
export class MoodEngine {
  baselineSpeed: number;
  /** Learned resting level of each modelled mood; store it with the pace baseline to carry it across visits. */
  resting: MoodResting;
  private readonly personalize: boolean;
  private readonly windowMs: number;
  private readonly reactTo: ReadonlySet<MoodName>;
  private classifier: MoodClassifier;
  private readonly custom: boolean;
  private readonly frontWeights?: MoodWeights;
  private readonly frontModel: string;
  /** The weights in use: `default`, the front-end label, the receiver's model, or `custom` for a custom classifier. */
  model: string;
  private readonly bounds?: MoodEngineOptions['bounds'];
  private moves: Move[] = [];
  private presses: Press[] = [];
  private scrolls: { time: number; dy: number }[] = [];
  private keys: { time: number; deletion: boolean; invalidField: boolean; activation: boolean; escape: boolean; target: MoodTarget | null }[] = [];
  private focuses: { time: number; target: MoodTarget | null; backward: boolean }[] = [];
  private signals: { time: number; signal: MoodSignal }[] = [];
  private input: MoodInput | null = null;
  private progress: number[] = [];
  private firstTime?: number;
  private lastProgress?: number;
  private lastActivity?: number;
  private hidden = false;
  private leftAt?: number;
  private mood: MoodName | null = null;
  private calmSince?: number;
  private reaction = 0;
  private reactionHeld = 0;
  private lastEvaluation?: number;

  constructor(options: MoodEngineOptions = {}) {
    this.windowMs = options.windowMs ?? 8000;
    this.reactTo = new Set(options.reactTo ?? ['frustrated', 'confused', 'lost']);
    this.custom = typeof options.classifier === 'function';
    this.frontWeights = options.weights && validMoodWeights(options.weights) ? options.weights : undefined;
    this.frontModel = options.model ?? (this.frontWeights ? 'custom' : 'default');
    this.classifier = options.classifier ?? (this.frontWeights ? moodClassifier(this.frontWeights) : defaultMoodClassifier);
    this.model = this.custom ? 'custom' : this.frontModel;
    this.baselineSpeed = options.baselineSpeed && options.baselineSpeed > 0 ? options.baselineSpeed : DEFAULT_BASELINE;
    this.bounds = options.bounds;
    this.resting = parseResting(options.resting);
    this.personalize = options.personalize !== false;
  }

  /**
   * Applies a model from the receiver over the front-end weights, term by term; `null` goes back to the front-end
   * weights. Ignored with a custom classifier and for invalid models. Returns whether it was applied.
   */
  useModel(model: MoodModel | null): boolean {
    if (this.custom || model !== null && !validMoodModel(model)) return false;
    this.classifier = model ? moodClassifier(resolveMoodWeights(this.frontWeights, model.weights)) :
      this.frontWeights ? moodClassifier(this.frontWeights) : defaultMoodClassifier;
    this.model = model ? model.model : this.frontModel;
    return true;
  }

  push(observation: MoodObservation): void {
    const { time } = observation;
    this.firstTime ??= time;
    switch (observation.type) {
      case 'move':
        this.moves.push({ time, x: observation.x, y: observation.y, target: observation.target ?? null });
        this.leftAt = undefined;
        this.input = 'pointer';
        break;
      case 'press':
        this.presses.push(observation);
        this.input = observation.touch ? 'touch' : 'pointer';
        break;
      case 'scroll':
        if (observation.dy) this.scrolls.push({ time, dy: observation.dy });
        break;
      case 'key':
        this.keys.push({
          time, deletion: observation.deletion, invalidField: observation.invalidField, activation: !!observation.activation,
          escape: !!observation.escape, target: observation.target ?? null
        });
        if (observation.activation || observation.escape) this.input = 'keyboard';
        break;
      case 'focus':
        this.focuses.push({ time, target: observation.target, backward: observation.backward });
        this.input = 'keyboard';
        break;
      case 'signal':
        this.signals.push({ time, signal: observation.signal });
        if (observation.signal === 'rage_tap' || observation.signal === 'tap_miss') this.input = 'touch';
        break;
      case 'progress':
        this.lastProgress = time;
        this.progress.push(time);
        return;
      case 'visibility':
        this.hidden = observation.hidden;
        return;
      case 'leave':
        this.leftAt = time;
        return;
      case 'enter':
        this.leftAt = undefined;
        break;
    }
    this.lastActivity = time;
  }

  evaluate(now: number): MoodReading {
    this.prune(now);
    const features = this.features(now);
    const model = this.personal(now, this.classify(features));
    const fastScores: Record<FastKind, number> = {
      shake: features.shake, orbit: features.orbit, rage: features.rage, disabled: features.disabledFast, error: features.errorFast
    };
    let fastKind: FastKind | null = null;
    let fast = 0;
    for (const kind of Object.keys(fastScores) as FastKind[]) {
      if (fastScores[kind] > fast) { fast = fastScores[kind]; fastKind = kind; }
    }
    if (fast < 0.25) fastKind = null;
    const scores = {
      lost: round(model.lost),
      confused: round(Math.max(model.confused, fastScores.orbit)),
      away: round(this.awayScore(now, features)),
      frustrated: round(Math.max(model.frustrated, fastScores.shake, fastScores.rage, fastScores.disabled, fastScores.error))
    };
    const mood = this.selectMood(now, scores);
    const dominant = mood ?? (['frustrated', 'confused', 'lost'] as const)
      .reduce((best, name) => scores[name] > scores[best] ? name : best, 'frustrated' as MoodName);
    const reaction = this.react(now, scores, mood);
    const last = this.moves.at(-1);
    return {
      time: now, mood, score: scores[dominant], reaction: round(reaction), scores,
      fast: round(fast), fastKind, input: this.input, model: this.model,
      pointer: last ? { x: last.x, y: last.y, ...this.normalize(last.x, last.y) } : null,
      target: this.currentTarget(now), features
    };
  }

  private prune(now: number): void {
    const oldest = now - this.windowMs;
    const keep = <T extends { time: number }>(list: T[]) => {
      let index = 0;
      while (index < list.length && list[index].time < oldest) index++;
      return index ? list.slice(index) : list;
    };
    this.moves = keep(this.moves);
    this.presses = keep(this.presses);
    this.scrolls = keep(this.scrolls);
    this.keys = keep(this.keys);
    this.focuses = keep(this.focuses);
    this.signals = keep(this.signals);
    this.progress = this.progress.filter(time => time >= oldest);
  }

  private classify(features: Record<string, number>): Record<Exclude<ClassName, 'none'>, number> {
    let result: Partial<Record<ClassName, number>> = {};
    try {
      result = this.classifier(features) ?? {};
    } catch {
      result = defaultMoodClassifier(features);
    }
    const strength = (name: ClassName) => clamp(Number.isFinite(result[name]) ? result[name]! : 0);
    return { frustrated: strength('frustrated'), confused: strength('confused'), lost: strength('lost') };
  }

  /**
   * Learns the resting level from model scores while the person is active and visible, then measures the scores
   * above it. The level moves slowly and is capped, so a burst of frustration barely moves it.
   */
  private personal(now: number, model: MoodResting): MoodResting {
    const elapsed = this.lastEvaluation === undefined ? 0 : clamp(now - this.lastEvaluation, 0, 1000);
    const active = !this.hidden && this.leftAt === undefined && this.lastActivity !== undefined && now - this.lastActivity <= ACTIVE_MS;
    const result = { ...model };
    for (const name of ['frustrated', 'confused', 'lost'] as const) {
      if (this.personalize && active && elapsed) {
        const weight = 1 - decay(elapsed, RESTING_HALF_LIFE_MS);
        this.resting[name] = clamp(this.resting[name] + (model[name] - this.resting[name]) * weight, 0, MAX_RESTING);
      }
      const rest = this.resting[name];
      result[name] = rest > 0 ? clamp((model[name] - rest) / (1 - rest)) : model[name];
    }
    return result;
  }

  private awayScore(now: number, features: Record<string, number>): number {
    if (this.hidden) return 1;
    const outside = this.leftAt === undefined ? 0 : 0.6 + 0.4 * clamp((now - this.leftAt) / 5000);
    const idle = clamp((features.idleMs - 10_000) / 10_000);
    return Math.max(outside, idle);
  }

  private selectMood(now: number, scores: MoodReading['scores']): MoodName | null {
    let candidate: MoodName | null = null;
    if (scores.away >= MOOD_ALERT) candidate = 'away';
    else {
      for (const name of ['frustrated', 'confused', 'lost'] as const) {
        if (scores[name] >= MOOD_ON && (!candidate || scores[name] > scores[candidate])) candidate = name;
      }
    }
    const current = this.mood;
    const currentScore = current ? scores[current] : 0;
    if (candidate && candidate !== current &&
        (!current || candidate === 'away' || currentScore < MOOD_OFF || scores[candidate] > currentScore + 0.1)) {
      this.mood = candidate;
      this.calmSince = undefined;
    } else if (current && (candidate === current || currentScore >= MOOD_OFF && current !== 'away')) {
      this.calmSince = undefined;
    } else if (current) {
      this.calmSince ??= now;
      if (now - this.calmSince >= MOOD_HOLD_MS) {
        this.mood = null;
        this.calmSince = undefined;
      }
    }
    return this.mood;
  }

  private react(now: number, scores: MoodReading['scores'], mood: MoodName | null): number {
    let strongest = 0;
    for (const name of this.reactTo) if (name !== 'away') strongest = Math.max(strongest, scores[name]);
    const target = mood === 'away' || this.hidden ? 0
      : clamp((strongest - MOOD_REACTION_START) / (MOOD_ALERT - MOOD_REACTION_START));
    const elapsed = this.lastEvaluation === undefined ? 0 : clamp(now - this.lastEvaluation, 0, 1000);
    this.lastEvaluation = now;
    if (target >= this.reaction) {
      this.reaction = Math.min(target, this.reaction + elapsed / REACTION_RISE_MS);
      this.reactionHeld = now;
    } else if (now - this.reactionHeld >= REACTION_HOLD_MS || this.hidden) {
      this.reaction = Math.max(target, this.reaction - elapsed / REACTION_DECAY_MS);
    }
    return this.reaction;
  }

  private normalize(x: number, y: number): { nx: number; ny: number } {
    const rect = this.bounds?.();
    if (!rect || !rect.width || !rect.height) return { nx: 0, ny: 0 };
    return { nx: round(clamp((x - rect.x) / rect.width)), ny: round(clamp((y - rect.y) / rect.height)) };
  }

  private currentTarget(now: number): MoodTarget | null {
    const press = this.presses.at(-1);
    if (press?.target && now - press.time <= PRESS_TARGET_MS) return press.target;
    return this.moves.at(-1)?.target ?? null;
  }

  private segments(moves: Move[]): Segment[] {
    const segments: Segment[] = [];
    for (let index = 1; index < moves.length; index++) {
      const a = moves[index - 1];
      const b = moves[index];
      const elapsed = b.time - a.time;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (elapsed <= 0 || elapsed > SEGMENT_GAP_MS || length < MIN_SEGMENT_PX) continue;
      segments.push({ time: b.time, length, speed: length * 1000 / elapsed, heading: Math.atan2(b.y - a.y, b.x - a.x) });
    }
    return segments;
  }

  private features(now: number): Record<string, number> {
    const moves = this.moves;
    const segments = this.segments(moves);
    const recent = segments.filter(segment => now - segment.time <= 1000);
    const speed = recent.length ? recent.reduce((sum, s) => sum + s.speed, 0) / recent.length : 0;
    if (speed > 50) this.baselineSpeed = this.baselineSpeed * 0.98 + speed * 0.02;

    const path = segments.reduce((sum, s) => sum + s.length, 0);
    const first = moves[0];
    const last = moves.at(-1);
    const displacement = first && last ? Math.hypot(last.x - first.x, last.y - first.y) : 0;
    const straightness = path < 20 ? 1 : clamp(displacement / path);

    let reversals = 0;
    let shakeReversals = 0;
    let winding = 0;
    let turnBacks = 0;
    let jerk = 0;
    // Fastest segment 250 to 700 ms before each one, kept as a monotonic window so the scan stays linear.
    const fastest: number[] = [];
    let windowNext = 0;
    for (let index = 1; index < segments.length; index++) {
      const previous = segments[index - 1];
      const segment = segments[index];
      const turn = angleBetween(previous.heading, segment.heading);
      jerk += Math.abs(segment.speed - previous.speed);
      if (Math.abs(turn) > Math.PI * 5 / 9) reversals++;
      if (now - segment.time <= 1000 && Math.abs(turn) > Math.PI * 2 / 3 && segment.speed > 250 && previous.speed > 250) shakeReversals++;
      // Reversals are back-and-forth, not rotation, so only gentler turns count towards winding.
      if (now - segment.time <= 3000 && Math.abs(turn) < Math.PI * 2 / 3) winding += turn;
      while (windowNext < segments.length && segments[windowNext].time <= segment.time - 250) {
        while (fastest.length && segments[fastest.at(-1)!].speed <= segments[windowNext].speed) fastest.pop();
        fastest.push(windowNext++);
      }
      while (fastest.length && segments[fastest[0]].time < segment.time - 700) fastest.shift();
      if (Math.abs(turn) > Math.PI * 2 / 3) {
        const earlierSpeed = fastest.length ? segments[fastest[0]].speed : 0;
        if (earlierSpeed > 150 && previous.speed < 0.5 * earlierSpeed && segment.speed < earlierSpeed) {
          turnBacks += decay(now - segment.time, 4000);
        }
      }
    }
    const wiggle = segments.length > 1 ? reversals / (segments.length - 1) : 0;
    const meanSpeed = segments.length ? segments.reduce((sum, s) => sum + s.speed, 0) / segments.length : 0;
    // Mean change in speed between segments, relative to the mean speed.
    jerk = segments.length > 1 ? clamp(jerk / (segments.length - 1) / Math.max(1, meanSpeed)) : 0;
    const shake = clamp((shakeReversals - 2) / 4);

    // Orbiting: consistent turning over the last 3 s within a bounded area, with no press.
    const orbitMoves = moves.filter(move => now - move.time <= 3000);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const move of orbitMoves) {
      minX = Math.min(minX, move.x); maxX = Math.max(maxX, move.x);
      minY = Math.min(minY, move.y); maxY = Math.max(maxY, move.y);
    }
    const span = orbitMoves.length ? Math.hypot(maxX - minX, maxY - minY) : 0;
    const pressedRecently = this.presses.some(press => now - press.time <= 3000);
    const circling = Math.abs(winding) / (2 * Math.PI);
    const orbit = span >= 30 && span <= 500 && !pressedRecently ? clamp((circling - 0.75) / 1) : 0;

    // Hovering one control without pressing it.
    let hoverMs = 0;
    const hovered = last?.target ?? null;
    if (hovered && !hovered.disabled) {
      let since = last!.time;
      for (let index = moves.length - 1; index >= 0 && sameTarget(moves[index].target, hovered); index--) since = moves[index].time;
      const pressedSince = this.presses.some(press => press.time >= since && sameTarget(press.target, hovered));
      hoverMs = pressedSince ? 0 : now - since;
    }

    // Returning to a place where the pointer rested before, after resting somewhere else, without pressing there.
    const stops: { x: number; y: number; time: number }[] = [];
    for (let anchor = 0, index = 1; anchor < moves.length; index++) {
      const next = moves[index];
      const origin = moves[anchor];
      if (next && Math.hypot(next.x - origin.x, next.y - origin.y) <= STOP_RADIUS) continue;
      if ((next?.time ?? now) - origin.time >= STOP_MS) stops.push({ x: origin.x, y: origin.y, time: origin.time });
      anchor = index;
    }
    let revisits = 0;
    for (const [index, stop] of stops.entries()) {
      const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
      const earlier = stops.slice(0, index).reverse().find(previous => near(previous, stop) <= PLACE_RADIUS);
      if (!earlier || stop.time - earlier.time < 1500) continue;
      const elsewhere = stops.some(other => other.time > earlier.time && other.time < stop.time && near(other, stop) >= 200);
      const pressed = this.presses.some(press => press.time >= earlier.time && press.time <= stop.time && near(press, stop) <= PLACE_RADIUS);
      if (elsewhere && !pressed) revisits += decay(now - stop.time, 4000);
    }

    // Back-and-forth scrolling: a direction change after a leg of at least 80 px.
    let scrollReversals = 0;
    let direction = 0;
    let leg = 0;
    for (const scroll of this.scrolls) {
      const sign = Math.sign(scroll.dy);
      if (sign === direction) { leg += Math.abs(scroll.dy); continue; }
      if (direction && leg >= 80) scrollReversals += decay(now - scroll.time, 5000);
      direction = sign;
      leg = Math.abs(scroll.dy);
    }

    let disabledPresses = 0;
    let disabledRecent = 0;
    let pressesOnNothing = 0;
    let nearMisses = 0;
    let sectionsOpened = 0;
    for (const [index, press] of this.presses.entries()) {
      const age = now - press.time;
      if (press.target?.disabled) {
        disabledPresses += decay(age, 2500);
        if (age <= 1500) disabledRecent++;
      } else if (!press.interactive) {
        pressesOnNothing += decay(age, 2500);
        const hit = this.presses.slice(index + 1).find(next => next.interactive && next.time - press.time <= 1500);
        if (hit && Math.hypot(hit.x - press.x, hit.y - press.y) <= 60) nearMisses += decay(age, 2500);
      } else if (!this.progress.some(time => Math.abs(time - press.time) <= 100)) {
        sectionsOpened += decay(age, 6000);
      }
    }
    const recentPresses = this.presses.filter(press => now - press.time <= 1200);
    let pressesSameSpot = 0;
    for (const press of recentPresses) {
      pressesSameSpot = Math.max(pressesSameSpot,
        recentPresses.filter(other => Math.hypot(other.x - press.x, other.y - press.y) <= 40).length);
    }
    // Four or more presses on one spot within 1.2 s; triple clicks to select text stay below.
    const pointerRage = pressesSameSpot >= 4 ? Math.min(1, 0.6 + 0.15 * (pressesSameSpot - 3)) : 0;

    // Signals derived by the SDK. A rage tap is already a burst of three or more taps; an error after a click is
    // strong evidence on its own.
    let deadClicks = 0;
    let tapMisses = 0;
    let zooms = 0;
    let rageTapRecent = 0;
    let errorRecent = 0;
    for (const { time, signal } of this.signals) {
      const age = now - time;
      if (signal === 'dead_click') deadClicks += decay(age, 4000);
      if (signal === 'tap_miss') tapMisses += decay(age, 3000);
      if (signal === 'zoom') zooms += decay(age, 6000);
      if (signal === 'rage_tap' && age <= 1500) rageTapRecent++;
      if (signal === 'error_click' && age <= 3000) errorRecent++;
    }
    const tapRage = rageTapRecent ? Math.min(1, 0.65 + 0.15 * (rageTapRecent - 1)) : 0;
    const errorFast = errorRecent ? Math.min(1, 0.55 + 0.2 * (errorRecent - 1)) : 0;

    // Keyboard: the same activation key on one control again and again (keyboard rage), Escape, Tab direction
    // changes, and coming back by Tab to a control already passed without activating anything in between.
    const recentActivations = this.keys.filter(key => key.activation && now - key.time <= 1200);
    let keyRepeats = 0;
    for (const key of recentActivations) {
      keyRepeats = Math.max(keyRepeats, recentActivations.filter(other => sameFocus(other.target, key.target)).length);
    }
    const keyRage = keyRepeats >= 4 ? Math.min(1, 0.6 + 0.15 * (keyRepeats - 3)) : 0;
    let escapes = 0;
    for (const key of this.keys) if (key.escape) escapes += decay(now - key.time, 3000);
    let focusReversals = 0;
    let focusRevisits = 0;
    for (const [index, focus] of this.focuses.entries()) {
      const previous = this.focuses[index - 1];
      if (previous && previous.backward !== focus.backward && focus.time - previous.time <= 2000) focusReversals += decay(now - focus.time, 4000);
      let earlier = index - 1;
      while (earlier >= 0 && !sameFocus(this.focuses[earlier].target, focus.target)) earlier--;
      if (earlier < 0 || index - earlier < 3) continue;
      const activated = this.keys.some(key => key.activation && key.time >= this.focuses[earlier].time && key.time <= focus.time);
      if (!activated) focusRevisits += decay(now - focus.time, 5000);
    }
    const rage = Math.max(pointerRage, tapRage, keyRage);
    const disabledFast = disabledRecent ? Math.min(1, 0.4 + 0.25 * (disabledRecent - 1)) : 0;

    let deletes = 0;
    let invalidRetypes = 0;
    for (const key of this.keys) {
      if (key.deletion) deletes += decay(now - key.time, 3000);
      if (key.invalidField) invalidRetypes += decay(now - key.time, 3000) / 4;
    }

    const progressFrom = this.lastProgress ?? this.firstTime ?? now;
    return {
      speed: Math.round(speed), wiggle: round(wiggle), straightness: round(straightness), jerk: round(jerk),
      shake: round(shake), circling: round(circling), orbit: round(orbit), hoverMs: Math.round(hoverMs),
      turnBacks: round(turnBacks), revisits: round(revisits), pressesSameSpot, pressesOnNothing: round(pressesOnNothing),
      disabledPresses: round(disabledPresses), disabledFast: round(disabledFast), rage: round(rage), nearMisses: round(nearMisses),
      sectionsOpened: round(sectionsOpened), scrollReversals: round(scrollReversals), deletes: round(deletes),
      deadClicks: round(deadClicks), errorFast: round(errorFast), tapMisses: round(tapMisses), zooms: round(zooms),
      keyRepeats, escapes: round(escapes), focusReversals: round(focusReversals), focusRevisits: round(focusRevisits),
      invalidRetypes: round(invalidRetypes), msSinceProgress: Math.round(now - progressFrom),
      idleMs: Math.round(now - (this.lastActivity ?? this.firstTime ?? now)),
      paceRatio: round(speed / this.baselineSpeed), hidden: Number(this.hidden), outside: Number(this.leftAt !== undefined)
    };
  }
}

/** Reads a stored resting level, ignoring anything out of range. */
export function parseResting(value: unknown): MoodResting {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const level = (name: string) => {
    const number = Number(source[name]);
    return Number.isFinite(number) ? clamp(number, 0, MAX_RESTING) : 0;
  };
  return { frustrated: level('frustrated'), confused: level('confused'), lost: level('lost') };
}
