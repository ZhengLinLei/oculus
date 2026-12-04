import { friction, sessionsOf } from './analytics.js';

const DAY = 86_400_000;
const day = time => new Date(Math.floor(time / DAY) * DAY).toISOString().slice(0, 10);
const timeOf = event => event.time - (event.kind === 'section_visible' ? event.durationMs ?? 0 : 0);

export function eventName(event) {
  return event.kind === 'business' ? 'business/' + event.name : event.kind;
}

export function accepts(event, selector) {
  const [kind, target] = selector.split('@');
  return eventName(event) === kind && (!target || target === event.target?.id);
}

function byVisitor(events) {
  const groups = new Map();
  for (const event of events) {
    if (!groups.has(event.visitorId)) groups.set(event.visitorId, []);
    groups.get(event.visitorId).push(event);
  }
  return [...groups.values()];
}

function ordered(source) {
  return [...source].sort((a, b) => timeOf(a) - timeOf(b));
}

function outcome(source, steps, windowMs) {
  const events = source.filter(event => steps.some(step => accepts(event, step.event)));
  let best = { depths: [], total: undefined };
  let bestRank = -1;
  for (let begin = 0; begin < events.length; begin++) {
    if (!accepts(events[begin], steps[0].event)) continue;
    const start = timeOf(events[begin]);
    const memo = new Map();

    function search(stepIndex, position) {
      if (stepIndex === steps.length) return { depths: [], required: 0, optional: 0, complete: true };
      const key = stepIndex + ':' + position;
      if (memo.has(key)) return memo.get(key);
      const step = steps[stepIndex];
      let index = position;
      while (index < events.length && timeOf(events[index]) - start <= windowMs && !accepts(events[index], step.event)) index++;
      const found = index < events.length && timeOf(events[index]) - start <= windowMs;
      let branch = { depths: [null], required: 0, optional: 0, complete: false };
      if (found) {
        const following = search(stepIndex + 1, index + 1);
        branch = {
          depths: [timeOf(events[index]) - start, ...following.depths],
          required: following.required + Number(!step.optional),
          optional: following.optional + Number(!!step.optional),
          complete: following.complete
        };
      }
      if (step.optional) {
        const skipped = search(stepIndex + 1, position);
        if (!found || skipped.required > branch.required || (skipped.complete && !branch.complete)) {
          branch = { ...skipped, depths: [null, ...skipped.depths] };
        }
      }
      memo.set(key, branch);
      return branch;
    }

    const tail = search(1, begin + 1);
    const depths = [0, ...tail.depths];
    const total = tail.complete ? depths.findLast(value => value !== null) : undefined;
    const rank = Number(tail.complete) * 1000 + tail.required * 20 + tail.optional;
    if (rank > bestRank || (rank === bestRank && total !== undefined && total < best.total)) {
      best = { depths, total };
      bestRank = rank;
    }
  }
  return best;
}

export function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

function weightedPercentile(values, fraction) {
  if (!values.length) return null;
  const total = values.reduce((sum, item) => sum + item.weight, 0);
  let cumulative = 0;
  for (const { value, weight } of [...values].sort((a, b) => a.value - b.value)) {
    cumulative += weight;
    if (cumulative >= fraction * total) return value;
  }
  return values.at(-1).value;
}

export function funnelReport(events, steps, { scope = 'session', windowMs = Infinity } = {}) {
  if (!steps.length || steps.length > 16 || steps[0].optional || steps.some(step => !step.event)) {
    throw new RangeError('Use one to sixteen named steps, starting with a required step');
  }
  if (!(windowMs > 0)) throw new RangeError('Use a positive funnel window');
  const units = scope === 'visitor' ? byVisitor(events) : sessionsOf(events);
  const hits = steps.map(() => 0);
  const durations = [];
  let abandoned = 0;
  let recovered = 0;
  let unitsWeighted = 0;
  let conversions = 0;
  for (const unit of units) {
    const list = ordered(unit);
    const weight = scope === 'visitor' ? 1 : 1 / (list[0].sessionRate ?? 1);
    unitsWeighted += weight;
    const result = outcome(list, steps, windowMs);
    for (let index = 0; index < result.depths.length; index++) {
      if (result.depths[index] !== null) hits[index] += weight;
    }
    if (result.total !== undefined) {
      durations.push({ value: result.total, weight });
      conversions += weight;
    }
    if (list.some(event => event.kind === 'form_abandon')) {
      abandoned += weight;
      const firstAbandon = list.find(event => event.kind === 'form_abandon');
      if (list.some(event => event.time >= firstAbandon.time && accepts(event, steps.at(-1).event))) recovered += weight;
    }
  }
  return {
    units: unitsWeighted, hits, conversions,
    medianMs: weightedPercentile(durations, .5), p90Ms: weightedPercentile(durations, .9), abandoned, recovered
  };
}

export function retentionReport(events, anchor = 'first_seen', offsets = [1, 7, 30], until = Date.now()) {
  const cohorts = new Map();
  for (const visitor of byVisitor(events)) {
    const list = ordered(visitor).filter(event => event.time <= until);
    const origin = anchor === 'first_seen' ? list[0] : list.find(event => accepts(event, anchor));
    if (!origin) continue;
    const startDay = Math.floor(origin.time / DAY);
    const observedDays = new Set(list.map(event => Math.floor(event.time / DAY)));
    const dates = cohorts.get(startDay) ?? { date: day(origin.time), visitors: 0, offsets: offsets.map(() => ({ eligible: 0, returned: 0 })) };
    dates.visitors++;
    offsets.forEach((offset, index) => {
      if (startDay + offset >= Math.floor(until / DAY)) return;
      dates.offsets[index].eligible++;
      if (observedDays.has(startDay + offset)) dates.offsets[index].returned++;
    });
    cohorts.set(startDay, dates);
  }
  return [...cohorts.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export function visitorActivity(events, feature, now = Date.now()) {
  return byVisitor(events).map(visitor => {
    const list = ordered(visitor);
    return {
      visitor: list[0].visitorId,
      sessions: new Set(list.map(event => event.sessionId)).size,
      daysSinceLastVisit: Math.max(0, Math.floor((now - list.at(-1).time) / DAY)),
      featureUses: feature ? list.filter(event => accepts(event, feature)).length : 0
    };
  });
}

export function pathsAround(events, selector, direction, radius = 3) {
  const counts = new Map();
  for (const source of sessionsOf(events)) {
    const session = source.filter(event => !['pointer', 'page_visible', 'section_visible'].includes(event.kind));
    const index = direction === 'before' ? session.findLastIndex(event => accepts(event, selector)) :
      session.findIndex(event => accepts(event, selector));
    if (index < 0) continue;
    const path = (direction === 'before' ? session.slice(Math.max(0, index - radius), index + 1)
      : session.slice(index, index + radius + 1))
      .map(event => event.kind === 'page_view' ? event.page : eventName(event) + (event.target ? '@' + event.target.id : ''));
    const key = path.join(' → ');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

export function segmentReport(events) {
  const counts = new Map();
  for (const session of sessionsOf(events)) {
    for (const signal of new Set(friction(session).map(row => row.signal))) counts.set(signal, (counts.get(signal) ?? 0) + 1);
    if (session.filter(event => event.kind === 'form_start').length && !session.some(event => event.kind === 'account_created')) {
      counts.set('Form started without observed signup', (counts.get('Form started without observed signup') ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

export function trendReport(events, selector) {
  const dates = new Map();
  for (const event of events) {
    const date = day(event.time);
    const bucket = dates.get(date) ?? { date, sessions: new Set(), matching: new Set(), count: 0 };
    const session = event.visitorId + '/' + event.sessionId;
    bucket.sessions.add(session);
    if (accepts(event, selector)) {
      bucket.count++;
      bucket.matching.add(session);
    }
    dates.set(date, bucket);
  }
  return [...dates.values()].sort((a, b) => a.date.localeCompare(b.date)).map(bucket => ({
    date: bucket.date,
    sessions: bucket.sessions.size,
    count: bucket.count,
    converted: bucket.matching.size,
    interval: wilson(bucket.matching.size, bucket.sessions.size)
  }));
}

export function wilson(successes, total) {
  if (!total) return null;
  const rate = successes / total;
  const z = 1.96;
  const denominator = 1 + z ** 2 / total;
  const center = (rate + z ** 2 / (2 * total)) / denominator;
  const margin = z * Math.sqrt((rate * (1 - rate) + z ** 2 / (4 * total)) / total) / denominator;
  return [Math.max(0, center - margin), Math.min(1, center + margin)];
}

export function variants(events, exposure, conversion, minimum = 5) {
  const rows = new Map();
  for (const visitor of byVisitor(events)) {
    const list = ordered(visitor);
    const exposures = list.filter(event => accepts(event, exposure));
    const groups = new Set(exposures.map(event => event.properties?.variant).filter(value => typeof value === 'string'));
    if (groups.size !== 1) continue;
    const variant = groups.values().next().value;
    const entry = rows.get(variant) ?? { variant, visitors: 0, conversions: 0 };
    entry.visitors++;
    if (list.some(event => event.time >= exposures[0].time && accepts(event, conversion))) entry.conversions++;
    rows.set(variant, entry);
  }
  return [...rows.values()].filter(row => row.visitors >= minimum)
    .map(row => ({ ...row, interval: wilson(row.conversions, row.visitors) }));
}

export function csv(rows) {
  return rows.map(row => row.map(value => {
    let text = String(value ?? '');
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}

export function releaseChanges(events, conversion, minimum = 5) {
  const versions = new Map();
  for (const session of sessionsOf(events)) {
    const byView = new Map();
    for (const event of session) {
      if (!byView.has(event.pageViewId)) byView.set(event.pageViewId, []);
      byView.get(event.pageViewId).push(event);
    }
    for (const list of byView.values()) {
      const version = list.find(event => eventName(event) === 'business/release_view')?.properties?.release;
      if (typeof version !== 'string') continue;
      const view = list[0];
      const sections = new Set(list.flatMap(event => event.kind === 'section_visible' && event.target ? [event.target.id]
        : event.section?.id ? [event.section.id] : []));
      for (const section of sections) {
        const key = JSON.stringify([version, view.page, section]);
        const group = versions.get(key) ?? { version, page: view.page, section, views: 0, converted: 0 };
        group.views++;
        if (list.some(event => accepts(event, conversion))) group.converted++;
        versions.set(key, group);
      }
    }
  }
  return [...versions.values()].filter(row => row.views >= minimum);
}

export function healthReport(events, minimumAudience = 1) {
  const pages = new Map();
  for (const event of events) {
    const page = pages.get(event.page) ?? { page: event.page, views: 0, missing: 0, points: 0, errors: 0, audience: new Set(), samples: new Map(), inp: new Map(), actions: [] };
    page.audience.add(event.visitorId);
    if (event.kind === 'page_view') page.views++;
    if (event.kind === 'click') {
      page.points++;
      if (!event.control && !event.target) page.missing++;
    }
    if (event.kind === 'frontend_error') page.errors++;
    if (event.kind === 'performance' && ['LCP', 'INP'].includes(event.name)) {
      const samples = event.name === 'LCP' ? page.samples : page.inp;
      const key = JSON.stringify([event.visitorId, event.sessionId, event.pageViewId]);
      const previous = samples.get(key);
      if (!previous || event.time >= previous.time) samples.set(key, event);
    }
    if (event.kind === 'action_result') page.actions.push(event.durationMs);
    pages.set(event.page, page);
  }
  return [...pages.values()].filter(row => row.audience.size >= minimumAudience).map(({ audience, samples, inp, actions, ...page }) => ({
    ...page, lcpP75Ms: percentile([...samples.values()].map(item => item.value), .75),
    inpP75Ms: percentile([...inp.values()].map(item => item.value), .75), actionP90Ms: percentile(actions, .9)
  }));
}

export function compareCohorts(events, selector, conversion, minimum = 5) {
  const groups = new Map();
  for (const unit of byVisitor(events)) {
    const list = ordered(unit);
    const exposure = list.find(event => accepts(event, selector));
    const label = exposure ? 'Observed exposure' : 'No observed exposure';
    const group = groups.get(label) ?? { label, visitors: 0, conversions: 0 };
    group.visitors++;
    if (list.some(event => event.time >= (exposure?.time ?? list[0].time) && accepts(event, conversion))) group.conversions++;
    groups.set(label, group);
  }
  return [...groups.values()].filter(row => row.visitors >= minimum)
    .map(row => ({ ...row, interval: wilson(row.conversions, row.visitors) }));
}

export function keyboardNavigation(events) {
  const edges = new Map();
  const checkpoints = new Map();
  for (const session of sessionsOf(events)) {
    let previous;
    for (const event of session) {
      if (previous && (previous.pageViewId !== event.pageViewId || event.time - previous.time > 5000 ||
        event.kind === 'pointer_down' || event.kind === 'focus' && event.input !== 'keyboard')) previous = undefined;
      if (event.kind === 'click' && event.keyboard === true && event.target) {
        const label = event.target.kind + '/' + event.target.id;
        const key = JSON.stringify([event.page, label]);
        const row = checkpoints.get(key) ?? { page: event.page, target: label, focuses: 0, activations: 0 };
        row.activations++;
        checkpoints.set(key, row);
      }
      if (event.kind !== 'focus' || event.input !== 'keyboard' || !event.target) continue;
      const label = event.target.kind + '/' + event.target.id;
      const key = JSON.stringify([event.page, label]);
      const row = checkpoints.get(key) ?? { page: event.page, target: label, focuses: 0, activations: 0 };
      row.focuses++;
      checkpoints.set(key, row);
      if (previous && event.direction) {
        const from = previous.target.kind + '/' + previous.target.id;
        const edgeKey = JSON.stringify([event.page, from, label, event.direction]);
        const edge = edges.get(edgeKey) ?? { page: event.page, from, to: label, direction: event.direction, count: 0 };
        edge.count++;
        edges.set(edgeKey, edge);
      }
      previous = event;
    }
  }
  return {
    edges: [...edges.values()].sort((a, b) => b.count - a.count),
    checkpoints: [...checkpoints.values()].sort((a, b) => b.focuses - a.focuses)
  };
}

export function timelineMarkers(events) {
  const seen = new Set();
  const dates = new Map();
  for (const event of [...events].sort((a, b) => a.time - b.time)) {
    const name = eventName(event);
    const props = event.properties;
    if (name !== 'business/release_view' && name !== 'business/experiment_exposure') continue;
    const label = name === 'business/release_view' ? props?.release : [props?.experiment, props?.variant].filter(Boolean).join('/');
    if (!label || typeof label !== 'string') continue;
    const category = name === 'business/release_view' ? 'Release' : 'Experiment';
    const key = category + ':' + label;
    if (seen.has(key)) continue;
    seen.add(key);
    const date = day(event.time);
    if (!dates.has(date)) dates.set(date, []);
    dates.get(date).push(category + ' ' + label);
  }
  return dates;
}

export function releaseDeltas(events, baseline, compared, conversion, minimum = 5) {
  const rows = releaseChanges(events, conversion, minimum);
  const releases = new Map(rows.map(row => [JSON.stringify([row.version, row.page, row.section]), row]));
  const modified = new Set(events.filter(event => eventName(event) === 'business/release_change' &&
    event.properties?.release === compared && event.target?.kind === 'section')
    .map(event => JSON.stringify([event.page, event.target.id])));
  return rows.flatMap(row => {
    if (row.version !== compared || baseline === compared) return [];
    const reference = releases.get(JSON.stringify([baseline, row.page, row.section]));
    if (!reference) return [];
    const prior = reference.converted / reference.views;
    const current = row.converted / row.views;
    const previousInterval = wilson(reference.converted, reference.views);
    const currentInterval = wilson(row.converted, row.views);
    return [{
      page: row.page, section: row.section, changed: modified.has(JSON.stringify([row.page, row.section])),
      baselineViews: reference.views, comparedViews: row.views,
      baselineRate: prior, comparedRate: current, delta: current - prior,
      signal: currentInterval[1] < previousInterval[0] ? 'Lower observed completion' :
        currentInterval[0] > previousInterval[1] ? 'Higher observed completion' : 'Intervals overlap'
    }];
  }).sort((a, b) => Number(b.changed) - Number(a.changed) || a.delta - b.delta);
}
