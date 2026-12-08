// Aggregates `mood` events (see contracts) for dashboards. Pure and DOM-free, so it also runs in Node.
import { sessionsOf } from './analytics.js';
import { accepts } from './reports.js';

const MOODS = ['frustrated', 'confused', 'lost'];
const TRIGGERS = ['shake', 'orbit', 'rage', 'disabled', 'error'];
const INPUTS = ['pointer', 'touch', 'keyboard'];
const DAY_MS = 86_400_000;
const TOP_TARGETS = 10;

const emptyCounts = () => ({ frustrated: 0, confused: 0, lost: 0 });

/**
 * @param {Array<object>} events stored events; only `kind: 'mood'` (state starts) are counted
 * @returns {{ total: number, byMood: Record<string, number>, byTrigger: Record<string, number>,
 *   coverage: Array<{ input: string, views: number, moods: number, per100: number | null }>,
 *   topTargets: Array<{ target: string, count: number, frustrated: number, confused: number, lost: number }>,
 *   sessionsAffected: number, timeline: Array<{ day: string, frustrated: number, confused: number, lost: number }> }}
 * `byTrigger.none` counts states recognized without a fast signal. Targets are `kind/id` labels.
 * `coverage` compares, per kind of input, page views and the moods recognized in them: keyboard and touch produce
 * fewer of the signals the reader weighs, so a low rate there is not evidence that those visitors were fine.
 */
export function moodSummary(events) {
  const byMood = emptyCounts();
  const byTrigger = Object.fromEntries([...TRIGGERS, 'none'].map(trigger => [trigger, 0]));
  const targets = new Map();
  const sessions = new Set();
  const days = new Map();
  const viewInputs = new Map();
  let total = 0;
  for (const event of events ?? []) {
    const input = inputOf(event);
    if (input && event?.pageViewId) {
      const seen = viewInputs.get(event.pageViewId) ?? new Set();
      seen.add(input);
      viewInputs.set(event.pageViewId, seen);
    }
  }
  const coverage = Object.fromEntries(INPUTS.map(input => [input, { views: 0, moods: 0 }]));
  // A view counts once for every kind of input used in it, so each rate is per view that used that input.
  for (const seen of viewInputs.values()) for (const input of seen) coverage[input].views++;
  for (const event of events ?? []) {
    if (event?.kind !== 'mood' || !MOODS.includes(event.mood)) continue;
    total++;
    byMood[event.mood]++;
    byTrigger[TRIGGERS.includes(event.trigger) ? event.trigger : 'none']++;
    if (INPUTS.includes(event.input)) coverage[event.input].moods++;
    if (event.target) {
      const key = event.target.kind + '/' + event.target.id;
      const row = targets.get(key) ?? { target: key, count: 0, ...emptyCounts() };
      row.count++;
      row[event.mood]++;
      targets.set(key, row);
    }
    if (event.sessionId) sessions.add((event.visitorId ?? '') + '/' + event.sessionId);
    if (Number.isFinite(event.time)) {
      const day = new Date(Math.floor(event.time / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
      const row = days.get(day) ?? { day, ...emptyCounts() };
      row[event.mood]++;
      days.set(day, row);
    }
  }
  return {
    total, byMood, byTrigger,
    coverage: INPUTS.map(input => ({
      input, views: coverage[input].views, moods: coverage[input].moods,
      per100: coverage[input].views ? Math.round(1000 * coverage[input].moods / coverage[input].views) / 10 : null
    })),
    topTargets: [...targets.values()].sort((a, b) => b.count - a.count || a.target.localeCompare(b.target)).slice(0, TOP_TARGETS),
    sessionsAffected: sessions.size,
    timeline: [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
  };
}

/** The kind of input an event shows, if any: pointer (mouse or pen), touch, or keyboard. */
function inputOf(event) {
  if (!event) return undefined;
  if (event.kind === 'mood' && INPUTS.includes(event.input)) return event.input;
  if (event.kind === 'focus' && event.input === 'keyboard') return 'keyboard';
  if (event.kind === 'click' && event.keyboard) return 'keyboard';
  if (event.pointer === 'touch') return 'touch';
  if (event.pointer === 'mouse' || event.pointer === 'pen') return 'pointer';
  return undefined;
}

/**
 * Attributes mood states to funnel steps: a state counts against the last step the session had
 * reached when it started (index -1 = before the first step). Steps match in order; optional steps
 * may be skipped. Conversion compares sessions that reached the last step, with and without frustration.
 * @param {Array<object>} events
 * @param {Array<{ event: string, optional?: boolean }>} steps selectors as in `funnelReport`
 */
export function moodByStep(events, steps) {
  const rows = steps.map(step => ({ step: step.event, reached: 0, frustrated: 0, confused: 0, lost: 0 }));
  const before = { step: '(before first step)', reached: 0, frustrated: 0, confused: 0, lost: 0 };
  const outcome = { frustrated: { sessions: 0, converted: 0 }, calm: { sessions: 0, converted: 0 } };
  for (const session of sessionsOf(events ?? [])) {
    const list = [...session].sort((a, b) => a.time - b.time);
    let reached = -1;
    let frustrated = false;
    const seen = new Set();
    before.reached++;
    for (const event of list) {
      for (let next = reached + 1; next < steps.length; next++) {
        if (accepts(event, steps[next].event)) {
          reached = next;
          rows[next].reached++;
          break;
        }
        if (!steps[next].optional) break;
      }
      if (event.kind === 'mood' && MOODS.includes(event.mood)) {
        const key = reached + ':' + event.mood;
        if (!seen.has(key)) {
          seen.add(key);
          (reached < 0 ? before : rows[reached])[event.mood]++;
        }
        if (event.mood === 'frustrated') frustrated = true;
      }
    }
    const group = frustrated ? outcome.frustrated : outcome.calm;
    group.sessions++;
    if (steps.length && reached === steps.length - 1) group.converted++;
  }
  return { rows: [before, ...rows], outcome };
}

const LABELS = [...MOODS, 'none'];
const DEFAULT_THRESHOLDS = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95];

/**
 * Compares recognized states against human labels, such as the ones made while watching a replay, and sweeps the
 * score threshold a state needs to count.
 *
 * Only page views with at least one label are evaluated. Within them, time not covered by a label counts as
 * `none`. A `mood` event is a true positive when a label of the same mood covers its time (± `toleranceMs`), and
 * otherwise a false positive. A labelled stretch is found (recall) when at least one recognized state of its mood
 * falls inside it.
 *
 * @param {Array<object>} events stored events; only `kind: 'mood'` is used
 * @param {Array<{ pageViewId: string, start: number, end: number, mood: string }>} labels times in event time (ms)
 * @param {{ thresholds?: number[], toleranceMs?: number }} [options]
 * @returns {{ views: number, labels: Record<string, number>,
 *   sweep: Array<{ threshold: number, moods: Record<string, { tp: number, fp: number, fn: number,
 *     precision: number | null, recall: number | null, f1: number | null }> }>,
 *   best: Record<string, { threshold: number, precision: number | null, recall: number | null, f1: number } | null>,
 *   confusion: Record<string, Record<string, number>> }}
 * `confusion[recognized][labelled]` counts every recognized state (at the lowest threshold) by the label it fell in.
 */
export function moodEvaluation(events, labels, options = {}) {
  const thresholds = [...(options.thresholds ?? DEFAULT_THRESHOLDS)].filter(Number.isFinite).sort((a, b) => a - b);
  const tolerance = options.toleranceMs ?? 2000;
  const byView = new Map();
  for (const label of labels ?? []) {
    if (!label?.pageViewId || !LABELS.includes(label.mood) || !(label.end >= label.start)) continue;
    const list = byView.get(label.pageViewId) ?? [];
    list.push(label);
    byView.set(label.pageViewId, list);
  }
  const detections = (events ?? []).filter(event => event?.kind === 'mood' && MOODS.includes(event.mood) &&
    byView.has(event.pageViewId) && Number.isFinite(event.time) && Number.isFinite(event.score));
  const covers = (label, time) => time >= label.start - tolerance && time <= label.end + tolerance;
  const labelledAs = event => byView.get(event.pageViewId).find(label => label.mood !== 'none' && covers(label, event.time))?.mood ?? 'none';
  const counts = Object.fromEntries(LABELS.map(mood => [mood, 0]));
  for (const list of byView.values()) for (const label of list) counts[label.mood]++;

  const ratio = (a, b) => b ? Math.round(1000 * a / b) / 1000 : null;
  const sweep = thresholds.map(threshold => {
    const kept = detections.filter(event => event.score >= threshold);
    /** @type {Record<string, { tp: number, fp: number, fn: number, precision: number | null, recall: number | null, f1: number | null }>} */
    const moods = {};
    for (const mood of MOODS) {
      const mine = kept.filter(event => event.mood === mood);
      const tp = mine.filter(event => byView.get(event.pageViewId).some(label => label.mood === mood && covers(label, event.time))).length;
      const fp = mine.length - tp;
      let found = 0;
      for (const [view, list] of byView) {
        for (const label of list) {
          if (label.mood === mood && mine.some(event => event.pageViewId === view && covers(label, event.time))) found++;
        }
      }
      const fn = counts[mood] - found;
      const precision = ratio(tp, tp + fp);
      const recall = ratio(found, counts[mood]);
      const f1 = precision !== null && recall !== null && precision + recall > 0
        ? Math.round(2000 * precision * recall / (precision + recall)) / 1000 : null;
      moods[mood] = { tp, fp, fn, precision, recall, f1 };
    }
    return { threshold, moods };
  });
  /** @type {Record<string, { threshold: number, precision: number | null, recall: number | null, f1: number } | null>} */
  const best = {};
  for (const mood of MOODS) {
    let top = null;
    for (const row of sweep) {
      const { precision, recall, f1 } = row.moods[mood];
      if (f1 !== null && (!top || f1 > top.f1)) top = { threshold: row.threshold, precision, recall, f1 };
    }
    best[mood] = top;
  }
  const confusion = Object.fromEntries(MOODS.map(mood => [mood, Object.fromEntries(LABELS.map(label => [label, 0]))]));
  const lowest = thresholds[0] ?? 0;
  for (const event of detections) if (event.score >= lowest) confusion[event.mood][labelledAs(event)]++;
  return { views: byView.size, labels: counts, sweep, best, confusion };
}

const MOOD_ON = 0.5;

/**
 * Suggests a mood model for the receiver to serve, from an evaluation against labels (`moodEvaluation`). For each
 * state whose best threshold (by F1) is above the recognition threshold (0.5), it lowers that state's `scale` so a
 * score at the best threshold becomes 0.5: with score = 1 − e^(−scale × evidence), the factor is
 * ln(0.5) ÷ ln(1 − best). Other weights of `current` are kept.
 *
 * Only `mood` events at or above 0.5 are reported, so labels can make recognition stricter but cannot show how
 * much more sensitive it should be: a state with low recall needs its term weights raised by hand.
 *
 * @param {ReturnType<typeof moodEvaluation>} evaluation
 * @param {{ model: string, weights: Record<string, Record<string, number>> } | null} [current] the model served now
 * @param {{ model?: string, minLabels?: number }} [options] label for the new model; labelled stretches a state needs
 * @returns {{ model: string, weights: Record<string, Record<string, number>>,
 *   changes: Array<{ mood: string, threshold: number, factor: number, scale: number }>,
 *   skipped: Array<{ mood: string, reason: string }> }}
 */
export function suggestMoodModel(evaluation, current = null, options = {}) {
  const minLabels = options.minLabels ?? 5;
  /** @type {Record<string, Record<string, number>>} */
  const weights = JSON.parse(JSON.stringify(current?.weights ?? {}));
  const changes = [];
  const skipped = [];
  for (const mood of MOODS) {
    const best = evaluation?.best?.[mood];
    const labelled = evaluation?.labels?.[mood] ?? 0;
    if (labelled < minLabels) { skipped.push({ mood, reason: `${labelled} labelled, needs ${minLabels}` }); continue; }
    if (!best) { skipped.push({ mood, reason: 'no recognized state matched a label' }); continue; }
    if (best.threshold <= MOOD_ON) { skipped.push({ mood, reason: 'best at the recognition threshold already' }); continue; }
    const factor = Math.log(0.5) / Math.log(1 - Math.min(best.threshold, 0.99));
    const previous = weights[mood]?.scale ?? 1;
    const scale = Math.round(Math.min(10, Math.max(0.05, previous * factor)) * 1000) / 1000;
    weights[mood] = { ...weights[mood], scale };
    changes.push({ mood, threshold: best.threshold, factor: Math.round(factor * 1000) / 1000, scale });
  }
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  return { model: options.model ?? 'labels-' + stamp, weights, changes, skipped };
}
