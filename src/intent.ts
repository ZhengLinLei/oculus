// Cursor kinematics and click-intent prediction, used by the `clickIntent` signal and the debug view. Pure and DOM-free, so it runs in
// Node tests. A transparent heuristic, not a trained model: each candidate's score is a weighted sum of
// named factors, so the overlay can show why it predicts what it predicts.

export interface Sample { t: number; x: number; y: number }
export interface Motion {
  x: number; y: number;
  /** Velocity in px/s. */
  vx: number; vy: number; speed: number;
  /** Acceleration along the direction of motion, px/s²; negative means braking. */
  accel: number;
  /** Degrees, 0 = right, clockwise. */
  heading: number;
  /** Displacement over path length in the recent window, 0..1. */
  straightness: number;
  t: number;
}
export interface Rect { x: number; y: number; width: number; height: number }
export interface Candidate<Id> { id: Id; rect: Rect; disabled?: boolean }
export interface Factors { inside: number; dwell: number; heading: number; landing: number; braking: number; proximity: number }
export interface RankedTarget<Id> { id: Id; disabled: boolean; probability: number; factors: Factors }
export interface ClickPrediction<Id> { none: number; ranked: RankedTarget<Id>[] }

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));

/** Motion over the most recent samples (oldest first). */
export function kinematics(samples: readonly Sample[], windowMs = 120): Motion | null {
  const last = samples.at(-1);
  if (!last) return null;
  const recent = samples.filter(sample => last.t - sample.t <= windowMs);
  const first = recent[0];
  const dt = (last.t - first.t) / 1000;
  const vx = dt > 0 ? (last.x - first.x) / dt : 0;
  const vy = dt > 0 ? (last.y - first.y) / dt : 0;
  const speed = Math.hypot(vx, vy);
  const earlier = samples.filter(sample => last.t - sample.t > windowMs && last.t - sample.t <= 2 * windowMs);
  let accel = 0;
  if (earlier.length >= 2) {
    const a = earlier[0];
    const b = earlier[earlier.length - 1];
    const span = (b.t - a.t) / 1000;
    const previous = span > 0 ? Math.hypot(b.x - a.x, b.y - a.y) / span : speed;
    accel = (speed - previous) / ((last.t - b.t) / 1000 || 1);
  }
  let path = 0;
  for (let index = 1; index < recent.length; index++) {
    path += Math.hypot(recent[index].x - recent[index - 1].x, recent[index].y - recent[index - 1].y);
  }
  const straightness = path > 0 ? Math.hypot(last.x - first.x, last.y - first.y) / path : 1;
  const heading = (Math.atan2(vy, vx) * 180 / Math.PI + 360) % 360;
  return { x: last.x, y: last.y, vx, vy, speed, accel, heading, straightness, t: last.t };
}

/**
 * Where the pointer will be after `horizonMs`, and where it would stop if it keeps braking.
 * Velocity is damped so long horizons do not overshoot.
 */
export function predictPoint(motion: Motion | null, horizonMs = 250) {
  if (!motion) return null;
  const h = horizonMs / 1000;
  const factor = (1 - Math.exp(-h * 3)) / 3;
  const ahead = { x: motion.x + motion.vx * factor, y: motion.y + motion.vy * factor };
  // Stopping point: v² / 2|a| while braking, otherwise a short glide. Capped to keep it on screen.
  const braking = motion.accel < -200 ? -motion.accel : 2500;
  const distance = Math.min(600, motion.speed * motion.speed / (2 * braking));
  const unit = motion.speed > 0 ? { x: motion.vx / motion.speed, y: motion.vy / motion.speed } : { x: 0, y: 0 };
  return { ahead, stop: { x: motion.x + unit.x * distance, y: motion.y + unit.y * distance }, horizonMs };
}

function distanceToRect(point: { x: number; y: number }, rect: Rect) {
  const dx = Math.max(rect.x - point.x, 0, point.x - (rect.x + rect.width));
  const dy = Math.max(rect.y - point.y, 0, point.y - (rect.y + rect.height));
  return Math.hypot(dx, dy);
}

/** Probability that the next click (within about a second) lands on each candidate, plus `none`. */
export function clickProbabilities<Id>(motion: Motion | null, candidates: readonly Candidate<Id>[],
  { hoveredId, hoverMs = 0 }: { hoveredId?: Id | null; hoverMs?: number } = {}): ClickPrediction<Id> {
  if (!motion || !candidates.length) return { none: 1, ranked: [] };
  const prediction = predictPoint(motion)!;
  const moving = clamp((motion.speed - 40) / 400);
  const scored = candidates.map(candidate => {
    const { rect } = candidate;
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const distance = distanceToRect(motion, rect);
    const stopDistance = distanceToRect(prediction.stop, rect);
    const toTarget = { x: center.x - motion.x, y: center.y - motion.y };
    const length = Math.hypot(toTarget.x, toTarget.y) || 1;
    const alignment = motion.speed > 0 ? (toTarget.x * motion.vx + toTarget.y * motion.vy) / (length * motion.speed) : 0;
    const size = Math.sqrt(rect.width * rect.height);
    const factors: Factors = {
      inside: distance === 0 ? 1 : 0,
      dwell: hoveredId != null && candidate.id === hoveredId ? clamp(hoverMs / 700) : 0,
      heading: moving * Math.max(0, alignment) * clamp(1 - distance / 900),
      landing: Math.exp(-stopDistance / Math.max(30, size * 0.6)),
      braking: distance < 250 && motion.accel < -300 ? clamp(-motion.accel / 3000) * Math.max(0, alignment) : 0,
      proximity: Math.exp(-distance / 140)
    };
    let logit = -2.2 + 2.0 * factors.inside + 1.6 * factors.dwell + 1.4 * factors.heading +
      1.8 * factors.landing + 1.0 * factors.braking + 0.8 * factors.proximity;
    // Passing through at speed is not intent.
    if (factors.inside && motion.speed > 900) logit -= 1.2;
    return { id: candidate.id, logit, factors, disabled: Boolean(candidate.disabled) };
  });
  // "None": idle reading or fast travel across the page.
  const noneLogit = 0.6 + 0.8 * clamp((motion.speed - 1200) / 1200) + (motion.speed < 20 && hoveredId == null ? 0.8 : 0);
  const max = Math.max(noneLogit, ...scored.map(item => item.logit));
  const weights = scored.map(item => Math.exp(item.logit - max));
  const noneWeight = Math.exp(noneLogit - max);
  const total = noneWeight + weights.reduce((sum, weight) => sum + weight, 0);
  const ranked = scored.map((item, index) => ({ id: item.id, disabled: item.disabled, probability: weights[index] / total, factors: item.factors }))
    .sort((a, b) => b.probability - a.probability);
  return { none: noneWeight / total, ranked };
}

/**
 * Scores predictions against actual clicks: for each click, the prediction made `leadMs` earlier.
 * Call `record` every frame and `click` on pointerdown.
 */
export function predictionTracker<Id>({ leadMs = 300, keepMs = 2000 } = {}) {
  const history: { time: number; result: ClickPrediction<Id> }[] = [];
  const stats = { clicks: 0, top1: 0, probabilitySum: 0 };
  return {
    stats,
    record(time: number, result: ClickPrediction<Id>) {
      history.push({ time, result });
      while (history.length && time - history[0].time > keepMs) history.shift();
    },
    click(time: number, id: Id | null) {
      const before = history.filter(entry => time - entry.time >= leadMs).at(-1);
      if (!before) return null;
      stats.clicks++;
      const top = before.result.ranked[0];
      const predictsTop = !!top && top.probability > before.result.none;
      const hit = id != null && predictsTop && top.id === id;
      if (hit) stats.top1++;
      const assigned = id != null ? before.result.ranked.find(item => item.id === id)?.probability ?? 0 : before.result.none;
      stats.probabilitySum += assigned;
      return { hit, assigned, predicted: predictsTop ? top.id : null };
    }
  };
}

/**
 * How well the predictor has done for one visitor: decayed counts of resolved predictions (`n`), of those that
 * came true (`hits`) and the sum of the probabilities it gave them (`expected`). Recent outcomes weigh more.
 */
export interface IntentCalibration { n: number; hits: number; expected: number }

/** Pseudo-observations of the prior: a new visitor is assumed to match the model until outcomes say otherwise. */
const CALIBRATION_PRIOR = 3;
/** Weight kept by older outcomes at each new one (about the last 20 predictions matter). */
const CALIBRATION_DECAY = 0.95;
const DEFAULT_MEAN = 0.7;


export const newCalibration = (): IntentCalibration => ({ n: 0, hits: 0, expected: 0 });

/**
 * Records a resolved prediction: `hit` when the visitor clicked the predicted control, a miss when they clicked
 * something else. Predictions the visitor did not act on at all are not evidence and should not be recorded.
 */
export function updateCalibration(state: IntentCalibration, probability: number, hit: boolean,
  decay = CALIBRATION_DECAY): IntentCalibration {
  return {
    n: state.n * decay + 1,
    hits: state.hits * decay + (hit ? 1 : 0),
    expected: state.expected * decay + probability
  };
}

/**
 * The visitor's accuracy (share of predictions that came true, smoothed toward the model's own mean) and the
 * model's mean probability over the same predictions. Equal values mean the model is calibrated for this visitor.
 */
export function calibrationAccuracy(state: IntentCalibration): { accuracy: number; mean: number; n: number } {
  const mean = state.n > 0 ? state.expected / state.n : DEFAULT_MEAN;
  return { accuracy: (state.hits + CALIBRATION_PRIOR * mean) / (state.n + CALIBRATION_PRIOR), mean, n: state.n };
}

/**
 * The probability adjusted to this visitor, scaled by how their accuracy compares with what the model expected
 * (`ratio = accuracy / mean`). Below 1 the probability shrinks in proportion: the model said 80 %, this visitor
 * follows predictions 70 % of the time where the model expected 98 %, so 80 % × 0.71 ≈ 57 %. Above 1 the
 * remaining doubt shrinks instead, so the result stays below 100 %. Going to the predicted control raises it,
 * going elsewhere lowers it.
 */
export function adjustProbability(probability: number, state: IntentCalibration): number {
  const { accuracy, mean } = calibrationAccuracy(state);
  const p = Math.min(1, Math.max(0, probability));
  const ratio = accuracy / Math.max(0.01, mean);
  return ratio <= 1 ? p * ratio : 1 - (1 - p) / ratio;
}

/** Parses a stored calibration, or returns undefined when it is missing or malformed. */
export function parseCalibration(text: string | null): IntentCalibration | undefined {
  try {
    const value = JSON.parse(text ?? '');
    const valid = [value?.n, value?.hits, value?.expected].every(item => Number.isFinite(item) && item >= 0) &&
      value.hits <= value.n + 1e-9 && value.expected <= value.n + 1e-9;
    return valid ? { n: value.n, hits: value.hits, expected: value.expected } : undefined;
  } catch {
    return undefined;
  }
}
