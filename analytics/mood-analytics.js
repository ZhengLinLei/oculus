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
