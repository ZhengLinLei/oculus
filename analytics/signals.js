// Report maths for the derived signals: clicks without effect, click prediction, form fields, touch trouble,
// help offers, presence (reloads, AFK, away) and the attention map. Pure functions over stored events.
import { eventWeight } from './analytics.js';

const key = target => target ? target.kind + '/' + target.id : '(page)';
const byViews = events => {
  const views = new Map();
  for (const event of events) {
    if (!views.has(event.pageViewId)) views.set(event.pageViewId, []);
    views.get(event.pageViewId).push(event);
  }
  for (const list of views.values()) list.sort((a, b) => a.time - b.time);
  return views;
};

/** Dead clicks, error clicks, rage taps and missed taps per target, most affected first. */
export function clickProblems(events) {
  const rows = new Map();
  const columns = { dead_click: 'dead', error_click: 'error', rage_tap: 'rage', tap_miss: 'miss' };
  for (const event of events) {
    const column = columns[event.kind];
    if (!column) continue;
    const label = event.kind === 'tap_miss' ? key(event.control) : key(event.target);
    const row = rows.get(label) ?? { target: label, dead: 0, error: 0, rage: 0, miss: 0, total: 0 };
    row[column] += eventWeight(event);
    row.total += eventWeight(event);
    rows.set(label, row);
  }
  return [...rows.values()].sort((a, b) => b.total - a.total || a.target.localeCompare(b.target));
}

/**
 * Click prediction quality: how often a predicted click came, per target and per probability bucket
 * (calibration: a well-calibrated predictor's 70–80 % bucket is clicked about 75 % of the time).
 */
export function intentReport(events) {
  const predictions = events.filter(event => event.kind === 'click_intent');
  const targets = new Map();
  const buckets = [0.5, 0.6, 0.7, 0.8, 0.9].map(from => ({ from, to: Math.round((from + 0.1) * 10) / 10, predicted: 0, clicked: 0, expected: 0 }));
  let clicked = 0;
  let other = 0;
  let lead = 0;
  for (const event of predictions) {
    const row = targets.get(key(event.target)) ?? { target: key(event.target), predicted: 0, clicked: 0, other: 0, probability: 0 };
    row.predicted++;
    row.probability += event.probability;
    if (event.clickedOther) {
      row.other++;
      other++;
    }
    if (event.clicked) {
      row.clicked++;
      clicked++;
      lead += event.leadMs;
    }
    targets.set(row.target, row);
    const bucket = buckets.find(item => event.probability >= item.from && event.probability < item.to) ?? buckets.at(-1);
    bucket.predicted++;
    bucket.expected += event.probability;
    if (event.clicked) bucket.clicked++;
  }
  return {
    predicted: predictions.length,
    clicked,
    other,
    precision: predictions.length ? clicked / predictions.length : null,
    // Among predictions the visitor acted on (clicked the target or something else): how often the target.
    decided: clicked + other ? clicked / (clicked + other) : null,
    visitors: visitorAccuracy(predictions),
    leadMs: clicked ? lead / clicked : null,
    targets: [...targets.values()].map(row => ({ ...row, probability: row.probability / row.predicted }))
      .sort((a, b) => b.predicted - a.predicted),
    buckets: buckets.filter(bucket => bucket.predicted)
  };
}

/**
 * Per visitor: the SDK's own record of how predictable they are (`accuracy` on their latest prediction, before it
 * resolved, and the model's probability vs the one fitted to them). Least predictable first.
 */
function visitorAccuracy(predictions) {
  const latest = new Map();
  for (const event of predictions) {
    if (event.accuracy === undefined) continue;
    const entry = latest.get(event.visitorId) ?? { visitor: event.visitorId, predictions: 0, last: null };
    entry.predictions++;
    if (!entry.last || event.time >= entry.last.time) entry.last = event;
    latest.set(event.visitorId, entry);
  }
  return [...latest.values()].map(({ visitor, predictions: count, last }) => ({
    visitor, predictions: count, accuracy: last.accuracy, probability: last.probability, adjusted: last.adjusted ?? last.probability
  })).sort((a, b) => a.accuracy - b.accuracy);
}

/** Per form field: visits, median-free mean time, corrections, invalid and empty rates, and abandonment at the field. */
export function formFieldReport(events) {
  const rows = new Map();
  const row = (form, field) => {
    const label = key(form) + ' · ' + field;
    if (!rows.has(label)) rows.set(label, { form: key(form), field, visits: 0, time: 0, corrections: 0, invalid: 0, empty: 0, abandoned: 0 });
    return rows.get(label);
  };
  for (const event of events) {
    if (event.kind === 'form_field') {
      const entry = row(event.target, event.field);
      entry.visits++;
      entry.time += event.durationMs;
      entry.corrections += event.corrections;
      if (event.invalid) entry.invalid++;
      if (!event.filled) entry.empty++;
    }
    if (event.kind === 'form_abandon' && event.field) row(event.target, event.field).abandoned++;
  }
  return [...rows.values()].map(entry => ({
    ...entry,
    meanMs: entry.visits ? entry.time / entry.visits : 0,
    invalidRate: entry.visits ? entry.invalid / entry.visits : 0,
    emptyRate: entry.visits ? entry.empty / entry.visits : 0
  })).sort((a, b) => b.abandoned - a.abandoned || b.invalid - a.invalid || b.corrections - a.corrections || b.visits - a.visits);
}

/** Help offers by trigger: shown, accepted, dismissed and held out (the control group). */
export function helpReport(events) {
  const rows = new Map();
  for (const event of events) {
    if (event.kind !== 'help') continue;
    const entry = rows.get(event.trigger) ?? { trigger: event.trigger, shown: 0, accepted: 0, dismissed: 0, held_out: 0 };
    entry[event.state]++;
    rows.set(event.trigger, entry);
  }
  return [...rows.values()].sort((a, b) => b.shown - a.shown);
}

/**
 * Whether help helps: for each offer group (accepted, dismissed, ignored, and held out, which saw no offer), how
 * often the visitor progressed, got stuck again, left, or did nothing in the window. `lift` compares the progress
 * rate of visitors who were offered help (accepted, dismissed or ignored) with the held-out group; it is null until
 * the held-out group has at least `minHeldOut` outcomes. Groups chose themselves except the held-out one, so only
 * the offered-versus-held-out comparison says whether offering help changes anything.
 */
export function helpOutcomeReport(events, minHeldOut = 10) {
  const groups = new Map(['accepted', 'dismissed', 'ignored', 'held_out'].map(offer =>
    [offer, { offer, total: 0, progressed: 0, stuck: 0, left: 0, timeout: 0, timeMs: 0 }]));
  for (const event of events) {
    if (event.kind !== 'help_outcome' || !groups.has(event.offer)) continue;
    const group = groups.get(event.offer);
    group.total++;
    if (event.outcome in group) group[event.outcome]++;
    if (event.outcome === 'progressed') group.timeMs += event.durationMs;
  }
  const rows = [...groups.values()].map(group => ({
    ...group,
    progressRate: group.total ? group.progressed / group.total : null,
    meanTimeToProgressMs: group.progressed ? group.timeMs / group.progressed : null
  }));
  const offered = rows.filter(row => row.offer !== 'held_out');
  const offeredTotal = offered.reduce((sum, row) => sum + row.total, 0);
  const offeredRate = offeredTotal ? offered.reduce((sum, row) => sum + row.progressed, 0) / offeredTotal : null;
  const heldOut = groups.get('held_out');
  const heldOutRate = heldOut.total ? heldOut.progressed / heldOut.total : null;
  return {
    rows: rows.filter(row => row.total),
    offeredRate,
    heldOutRate,
    lift: offeredRate !== null && heldOutRate !== null && heldOut.total >= minHeldOut ? offeredRate - heldOutRate : null
  };
}

/** Reloads, back/forward returns, departures and returns, AFK time and pinch-zooms. */
export function presenceReport(events) {
  const summary = { views: 0, reloads: 0, backForward: 0, leaves: 0, returns: 0, awayMs: 0, idleStretches: 0, idleMs: 0, zooms: 0 };
  for (const event of events) {
    if (event.kind === 'page_view') {
      summary.views++;
      if (event.navigation === 'reload') summary.reloads++;
      if (event.navigation === 'back_forward') summary.backForward++;
    }
    if (event.kind === 'lifecycle' && event.state === 'leave') summary.leaves++;
    if (event.kind === 'lifecycle' && event.awayMs !== undefined) {
      summary.returns++;
      summary.awayMs += event.awayMs;
    }
    if (event.kind === 'idle') {
      summary.idleStretches++;
      summary.idleMs += event.durationMs;
    }
    if (event.kind === 'zoom') summary.zooms++;
  }
  return summary;
}

/** The scroll offset of a page view at `time`, from its replay scroll events (0 before the first). */
export function scrollAt(viewEvents, time) {
  let y = 0;
  let x = 0;
  for (const event of viewEvents) {
    if (event.time > time) break;
    if (event.kind === 'replay_scroll') ({ x, y } = event);
  }
  return { x, y };
}

/**
 * Attention by document height: for each band of `bandPx` pixels, the seconds it was on screen while the page was
 * visible and the visitor was not idle, summed over the page's views, and the share of views that reached it.
 * Needs `replay_scroll` (the `replay` or `domReplay` option) and the viewport height from `page_view`.
 */
export function attentionBands(events, page, bandPx = 50) {
  const views = [...byViews(events.filter(event => event.page === page)).values()];
  const seconds = [];
  const reached = [];
  let counted = 0;
  for (const list of views) {
    const start = list.find(event => event.kind === 'page_view');
    const height = start?.viewport?.height;
    if (!height) continue;
    counted++;
    const end = list.at(-1).time;
    // Time ranges that do not count: tab hidden, page left, AFK.
    const muted = [];
    let hiddenAt;
    for (const event of list) {
      if (event.kind === 'idle') muted.push([event.time - event.durationMs, event.time]);
      if (event.kind === 'lifecycle' && (event.state === 'hidden' || event.state === 'leave')) hiddenAt ??= event.time;
      if (event.kind === 'lifecycle' && (event.state === 'visible' || event.state === 'restored') && hiddenAt !== undefined) {
        muted.push([hiddenAt, event.time]);
        hiddenAt = undefined;
      }
    }
    if (hiddenAt !== undefined) muted.push([hiddenAt, end]);
    const visibleMs = (from, to) => {
      let total = to - from;
      for (const [a, b] of muted) total -= Math.max(0, Math.min(to, b) - Math.max(from, a));
      return Math.max(0, total);
    };
    const positions = [{ time: start.time, y: 0 }, ...list.filter(event => event.kind === 'replay_scroll').map(event => ({ time: event.time, y: event.y }))];
    let deepest = 0;
    positions.forEach((position, index) => {
      const until = positions[index + 1]?.time ?? end;
      const ms = visibleMs(position.time, until);
      const first = Math.floor(position.y / bandPx);
      const last = Math.floor((position.y + height - 1) / bandPx);
      deepest = Math.max(deepest, last);
      if (!ms) return;
      for (let band = first; band <= last; band++) seconds[band] = (seconds[band] ?? 0) + ms / 1000;
    });
    for (let band = 0; band <= deepest; band++) reached[band] = (reached[band] ?? 0) + 1;
  }
  const bands = Array.from({ length: Math.max(seconds.length, reached.length) }, (_, band) => ({
    top: band * bandPx, seconds: seconds[band] ?? 0, reach: counted ? (reached[band] ?? 0) / counted : 0
  }));
  return { bandPx, views: counted, bands };
}
