// Aggregates `mood` events (see contracts) for dashboards. Pure and DOM-free, so it also runs in Node.
import { sessionsOf } from './analytics.js';
import { accepts } from './reports.js';

const MOODS = ['frustrated', 'confused', 'lost'];
const TRIGGERS = ['shake', 'orbit', 'rage', 'disabled'];
const DAY_MS = 86_400_000;
const TOP_TARGETS = 10;

const emptyCounts = () => ({ frustrated: 0, confused: 0, lost: 0 });

/**
 * @param {Array<object>} events stored events; only `kind: 'mood'` (state starts) are counted
 * @returns {{ total: number, byMood: Record<string, number>, byTrigger: Record<string, number>,
 *   topTargets: Array<{ target: string, count: number, frustrated: number, confused: number, lost: number }>,
 *   sessionsAffected: number, timeline: Array<{ day: string, frustrated: number, confused: number, lost: number }> }}
 * `byTrigger.none` counts states recognized without a fast signal. Targets are `kind/id` labels.
 */
export function moodSummary(events) {
  const byMood = emptyCounts();
  const byTrigger = Object.fromEntries([...TRIGGERS, 'none'].map(trigger => [trigger, 0]));
  const targets = new Map();
  const sessions = new Set();
  const days = new Map();
  let total = 0;
  for (const event of events ?? []) {
    if (event?.kind !== 'mood' || !MOODS.includes(event.mood)) continue;
    total++;
    byMood[event.mood]++;
    byTrigger[TRIGGERS.includes(event.trigger) ? event.trigger : 'none']++;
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
    topTargets: [...targets.values()].sort((a, b) => b.count - a.count || a.target.localeCompare(b.target)).slice(0, TOP_TARGETS),
    sessionsAffected: sessions.size,
    timeline: [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
  };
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
