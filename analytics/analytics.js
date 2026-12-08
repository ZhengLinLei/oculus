/** @type {Array<[string, (event: any) => boolean]>} */
const stages = [
  ['Section visible', event => event.kind === 'section_visible'],
  ['Interaction', event => event.kind === 'click' || event.kind === 'open'],
  ['Form started', event => event.kind === 'form_start'],
  ['Account created', event => event.kind === 'account_created']
];

export function viewportGroup(width) {
  if (!width) return 'Unknown';
  if (width < 600) return 'Compact';
  if (width < 1024) return 'Medium';
  return 'Wide';
}

export function sessionsOf(events) {
  const groups = new Map();
  for (const event of events) {
    const key = event.visitorId + '/' + event.sessionId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  return [...groups.values()].map(group => group.sort((a, b) => a.time - b.time));
}

function firstSessions(events) {
  const first = new Map();
  for (const session of sessionsOf(events)) {
    const entry = session[0];
    const current = first.get(entry.visitorId);
    if (!current || entry.time < current.time) first.set(entry.visitorId, entry);
  }
  return first;
}

function funnelDepth(session) {
  let index = 0;
  const time = event => event.kind === 'section_visible' ? event.time - (event.durationMs ?? 0) : event.time;
  for (const event of [...session].sort((a, b) => time(a) - time(b))) {
    if (stages[index]?.[1](event)) index++;
  }
  return index;
}

function sessionDevice(session) {
  const pointer = session.find(event => event.pointer === 'touch' || event.pointer === 'pen' || event.pointer === 'mouse')?.pointer;
  const viewport = session.find(event => event.viewport?.width || event.width);
  const keyboard = session.some(event => event.kind === 'focus' && event.input === 'keyboard');
  return viewportGroup(viewport?.viewport?.width || viewport?.width) + ' / ' + (keyboard ? (pointer ? pointer + ' + keyboard' : 'keyboard') : pointer ?? 'unknown input');
}

export function funnels(events, reference) {
  const first = firstSessions(reference);
  const rows = new Map();
  for (const session of sessionsOf(events)) {
    const entry = session[0];
    const device = sessionDevice(session);
    const visit = first.get(entry.visitorId)?.sessionId === entry.sessionId ? 'First observed' : 'Returning';
    const key = device + ':' + visit;
    const row = rows.get(key) ?? { device, visit, sessions: 0, stages: stages.map(() => 0) };
    const weight = 1 / (entry.sessionRate ?? 1);
    row.sessions += weight;
    const reached = funnelDepth(session);
    for (let index = 0; index < reached; index++) row.stages[index] += weight;
    rows.set(key, row);
  }
  return { stages: stages.map(([label]) => label), rows: [...rows.values()] };
}

function supportsControl(event, target) {
  const match = event.control ?? event.target;
  return match?.kind === target.kind && match.id === target.id;
}

export const moodSignals = { frustrated: 'Frustration', confused: 'Confusion', lost: 'Lost navigation' };

export function friction(events) {
  const rows = new Map();
  const add = (signal, target) => {
    const key = signal + ':' + target;
    const row = rows.get(key) ?? { signal, target, count: 0 };
    row.count++;
    rows.set(key, row);
  };
  for (const session of sessionsOf(events)) {
    let recentClicks = new Map();
    const views = [];
    let viewId;
    let tap;
    let lastDepth;
    const sections = new Map();
    for (const event of session) {
      if (event.kind === 'page_view') views.push(event);
      if (viewId !== event.pageViewId) {
        viewId = event.pageViewId;
        recentClicks = new Map();
        tap = undefined;
        lastDepth = undefined;
        sections.clear();
      }
      if (event.kind === 'scroll') {
        if (lastDepth !== undefined && event.depth - lastDepth >= .25) add('Deep scroll jump', event.page);
        if (lastDepth !== undefined && lastDepth - event.depth >= .1) add('Scroll reversal', event.page);
        lastDepth = event.depth;
      }
      if (event.kind === 'section_visible' && event.target) {
        const previous = sections.get(event.target.id);
        if (previous !== undefined && event.time - event.durationMs - previous >= 1000) {
          add('Section revisit', event.target.id);
        }
        sections.set(event.target.id, event.time);
      }
      if (event.kind === 'action_result' && event.durationMs >= 1500 && event.target) {
        const label = event.target.kind + '/' + event.target.id;
        const priorClicks = session.filter(click => click.kind === 'click' && supportsControl(click, event.target) &&
          click.time >= event.time - event.durationMs && click.time <= event.time);
        if (priorClicks.length >= 2) add('Repeated activation during slow feedback', label);
      }
      if (event.kind === 'click' && event.pointer === 'touch' &&
          (event.interactive === false || (event.interactive === undefined && !event.control && !event.target))) {
        if (tap && event.time - tap.time <= 1000 && Math.hypot(event.x - tap.x, event.y - tap.y) <= 24) {
          add('Repeated tap outside a control', event.section?.id ?? event.page);
          tap = undefined;
        } else tap = event;
      }
      if (event.kind === 'mood' && moodSignals[event.mood]) {
        add(moodSignals[event.mood], event.target ? event.target.kind + '/' + event.target.id : event.section?.id ?? event.page);
      }
      if (event.kind === 'form_abandon' && event.target) {
        add('Form abandonment', event.target.id);
      }
      if (event.kind !== 'click' || event.activation === 'other') continue;
      const control = event.control ?? event.target;
      if (!['a', 'btn'].includes(control?.kind)) continue;
      const label = control.kind + '/' + control.id;
      const prior = recentClicks.get(label) ?? [];
      const cluster = prior.filter(click => event.time - click.time <= 1000 &&
        Math.hypot(event.x - click.x, event.y - click.y) <= 24);
      cluster.push(event);
      if (cluster.length === 3) {
        add('Repeated clicks or taps', label);
        recentClicks.delete(label);
      } else {
        recentClicks.set(label, cluster);
      }
    }
    for (let index = 2; index < views.length; index++) {
      const [before, middle, after] = views.slice(index - 2, index + 1);
      if (before.page === after.page && before.page !== middle.page && after.time - middle.time <= 5000) {
        add('Quick return', middle.page);
      }
    }
  }
  return [...rows.values()].sort((a, b) => b.count - a.count);
}

export function eventWeight(event) {
  return 1 / ((event.sampleRate ?? 1) * (event.sessionRate ?? 1));
}

export function sectionMaps(events, page, section, metric, size = 12) {
  const maps = new Map();
  for (const event of events) {
    if (event.page !== page || event.section?.id !== section ||
        event.kind !== metric || event.activation === 'other') continue;
    const group = viewportGroup(event.width);
    const map = maps.get(group) ?? { group, count: 0, cells: Array(size * size).fill(0) };
    const x = Math.min(size - 1, Math.floor(event.section.x * size));
    const y = Math.min(size - 1, Math.floor(event.section.y * size));
    map.cells[y * size + x] += eventWeight(event);
    map.count++;
    maps.set(group, map);
  }
  return [...maps.values()].sort((a, b) => a.group.localeCompare(b.group));
}

export function gestureCounts(events) {
  const totals = new Map();
  for (const event of events) {
    if (event.kind !== 'gesture') continue;
    const { kind, direction, scale } = event.gesture;
    const label = kind === 'swipe' ? 'Swipe ' + direction
      : kind === 'pinch' ? (scale < 1 ? 'Pinch in' : 'Pinch out') : kind === 'drag' ? 'Drag' : kind === 'rotate' ? 'Rotate' : 'Long press';
    totals.set(label, (totals.get(label) ?? 0) + 1);
  }
  return [...totals].sort((a, b) => b[1] - a[1]);
}
