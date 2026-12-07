import { eventWeight } from './analytics.js';
import { renderInsights } from '/insights.js';
import { renderHeatmaps } from '/heatmaps.js';
import { renderSignals } from '/signals.js';
import { sessionReplay } from '/replay.js';
import { mountShell, getRange, onRangeChange, icon, emptyState } from '/shell.js';
import { lineChart, stackedChart, dayKey, dayRange, formatDay } from '/charts.js';

mountShell();

const $ = id => document.getElementById(id);
const chart = $('chart');
const context = chart.getContext('2d');
const grid = 16;
const replay = sessionReplay();
const moodModule = import('/mood-analytics.js').catch(() => null);
const moodColors = { frustrated: '#d93025', confused: '#f9ab00', lost: '#9334e6' };
let events = [];
let visible = [];
let previous = [];
let angle = -Math.PI / 4;
let dragX;
let loading = false;
let replayLink = new URLSearchParams(location.search).get('session');
let trendMetric = 'sessions';
let lastLoaded = 0;

function options(select, values, placeholder) {
  const selected = select.value;
  select.replaceChildren(new Option(placeholder, ''),
    ...[...new Set(values)].map(id => new Option(id.slice(0, 12), id)));
  if (values.includes(selected)) select.value = selected;
}

function formatDuration(ms) {
  if (ms >= 60_000) return Math.floor(ms / 60_000) + 'm ' + String(Math.round(ms % 60_000 / 1000)).padStart(2, '0') + 's';
  return (ms / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' s';
}

const trendMetrics = {
  visitors: { label: 'Visitors', compute: list => new Set(list.map(event => event.visitorId)).size },
  sessions: { label: 'Sessions', compute: list => new Set(list.map(event => event.sessionId)).size },
  page_views: { label: 'Page views', compute: list => list.filter(event => event.kind === 'page_view').length },
  clicks: { label: 'Clicks / taps', compute: list => list.filter(event => event.kind === 'click').length }
};

function deltaNode(current, before) {
  const span = document.createElement('span');
  if (!Number.isFinite(getRange().from)) { span.textContent = 'All recorded data'; return span; }
  if (!before) { span.textContent = current ? 'No prior-period data' : '—'; return span; }
  const change = (current - before) / before;
  span.className = 'delta ' + (Math.abs(change) < .005 ? 'flat' : change > 0 ? 'up' : 'down');
  span.innerHTML = Math.abs(change) < .005 ? '' : icon(change > 0 ? 'up' : 'down');
  span.append(Math.abs(change * 100).toFixed(1) + '%');
  const wrap = document.createElement('span');
  wrap.append(span, ' vs previous period');
  return wrap;
}

function renderHeadline() {
  const host = $('headline');
  host.replaceChildren();
  for (const [key, metric] of Object.entries(trendMetrics)) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'scorecard selectable';
    card.setAttribute('aria-pressed', String(key === trendMetric));
    const label = document.createElement('span');
    label.className = 'sc-label';
    label.textContent = metric.label;
    const value = document.createElement('span');
    value.className = 'sc-value';
    const current = metric.compute(visible);
    value.textContent = current.toLocaleString();
    const foot = document.createElement('span');
    foot.className = 'sc-foot';
    foot.append(deltaNode(current, metric.compute(previous)));
    card.append(label, value, foot);
    card.onclick = () => { trendMetric = key; renderHeadline(); renderTrend(); };
    host.append(card);
  }
}

function renderTrend() {
  const range = getRange();
  const first = visible.length ? Math.min(...visible.map(event => event.time)) : Date.now();
  const days = dayRange(Number.isFinite(range.from) ? range.from : first, range.to);
  const byDay = new Map(days.map(day => [day, []]));
  for (const event of visible) byDay.get(dayKey(event.time))?.push(event);
  const metric = trendMetrics[trendMetric];
  const values = days.map(day => metric.compute(byDay.get(day)));
  const series = [{ name: metric.label, color: '#1a73e8', values, area: true }];
  if (Number.isFinite(range.from)) {
    const priorDays = dayRange(range.previousFrom, range.from - 1).slice(-days.length);
    const prior = new Map(priorDays.map(day => [day, []]));
    for (const event of previous) prior.get(dayKey(event.time))?.push(event);
    series.push({ name: 'Previous period', color: '#9aa0a6', values: priorDays.map(day => metric.compute(prior.get(day))), dashed: true, width: 1.5 });
  }
  lineChart($('trend'), { labels: days, series, height: 260, formatLabel: formatDay, label: metric.label + ' per day' });
  $('trend-legend').innerHTML = series.map(item => '<span><i class="line" style="--c:' + item.color + '"></i>' + item.name + '</span>').join('');
  $('trend-caption').textContent = range.label;
}

function render() {
  const range = getRange();
  const visitor = $('visitor').value;
  const matching = events.filter(event => !visitor || event.visitorId === visitor);
  const inRange = matching.filter(event => event.time >= range.from);
  options($('session'), inRange.map(event => event.sessionId), 'All sessions');
  if (replayLink && matching.some(event => event.sessionId === replayLink)) {
    if (![...$('session').options].some(option => option.value === replayLink)) $('session').add(new Option(replayLink.slice(0, 12), replayLink));
    $('session').value = replayLink;
    replayLink = null;
    requestAnimationFrame(() => $('replay').scrollIntoView({ block: 'start' }));
  }
  const session = $('session').value;
  visible = (session ? matching : inRange).filter(event => !session || event.sessionId === session);
  previous = session ? [] : matching.filter(event => event.time >= range.previousFrom && event.time < range.from);

  const counts = new Map();
  const sections = new Map();
  let time = 0;
  let maxDepth = 0;
  for (const event of visible) {
    counts.set(event.kind, (counts.get(event.kind) ?? 0) + 1);
    if (event.kind === 'page_visible') time += event.durationMs;
    if (event.kind === 'scroll') maxDepth = Math.max(maxDepth, event.depth);
    if (event.kind === 'section_visible' && event.target) {
      sections.set(event.target.id, (sections.get(event.target.id) ?? 0) + event.durationMs);
    }
  }
  $('metrics').replaceChildren();
  const metrics = [
    ['Visitors', new Set(visible.map(event => event.visitorId)).size],
    ['Sessions', new Set(visible.map(event => event.sessionId)).size],
    ['Page views', counts.get('page_view') ?? 0],
    ['Visible time', formatDuration(time)],
    ['Max scroll', Math.round(maxDepth * 100) + '%'],
    ['Clicks / taps', counts.get('click') ?? 0],
    ['Long pauses', counts.get('pointer_pause') ?? 0],
    ['Rapid reversals', counts.get('rapid_reversal') ?? 0],
    ['Hover without click', counts.get('hover_without_click') ?? 0],
    ['Copies / pastes', (counts.get('copy') ?? 0) + ' / ' + (counts.get('paste') ?? 0)],
    ['Opens', counts.get('open') ?? 0],
    ['Accounts', counts.get('account_created') ?? 0]
  ];
  for (const [label, value] of metrics) {
    const group = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = typeof value === 'number' ? value.toLocaleString() : value;
    group.append(term, description);
    $('metrics').append(group);
  }
  renderHeadline();
  renderTrend();

  const peak = Math.max(1, ...sections.values());
  $('sections').replaceChildren(...(sections.size ? [...sections].sort((a, b) => b[1] - a[1]).map(([id, ms]) => {
    const item = document.createElement('li');
    item.innerHTML = '<span class="grow cell-target"></span><span class="progress" style="width:96px"><i></i></span><span class="num" style="min-width:56px;text-align:right"></span>';
    item.children[0].textContent = id;
    item.querySelector('.progress i').style.width = (100 * ms / peak) + '%';
    item.children[2].textContent = formatDuration(ms);
    return item;
  }) : [listEmpty('Section timings appear after annotated sections are seen.')]));

  $('latest').replaceChildren(...(visible.length ? visible.slice(-12).reverse().map(event => {
    const item = document.createElement('li');
    const at = document.createElement('span');
    at.className = 'time';
    at.textContent = new Date(event.time).toLocaleTimeString();
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = event.kind.replaceAll('_', ' ');
    const target = document.createElement('span');
    target.className = 'grow muted';
    target.textContent = event.target ? event.target.kind + '/' + event.target.id : event.page;
    item.append(at, kind, target);
    return item;
  }) : [listEmpty('Start recording on the demo store to see activity.')]));

  renderPauseRates();
  renderInsights(visible, events);
  renderSessions(session ? matching : inRange, session);
  replay.update(session, visible, events);
  void renderMood();
  renderSignals(visible);
  draw();
  void renderHeatmaps(visible, events);
}

function listEmpty(text) {
  const item = document.createElement('li');
  item.className = 'muted';
  item.style.justifyContent = 'center';
  item.textContent = text;
  return item;
}

function renderSessions(list, selected) {
  const groups = new Map();
  for (const event of list) {
    const row = groups.get(event.sessionId) ?? { id: event.sessionId, visitor: event.visitorId, first: event.time, last: event.time, events: 0, pages: new Set(), moods: 0, friction: 0 };
    row.first = Math.min(row.first, event.time);
    row.last = Math.max(row.last, event.time);
    row.events++;
    if (event.page) row.pages.add(event.page);
    if (event.kind === 'mood') row.moods++;
    if (['form_abandon', 'rapid_reversal', 'hover_without_click'].includes(event.kind)) row.friction++;
    groups.set(event.sessionId, row);
  }
  const rows = [...groups.values()].sort((a, b) => b.first - a.first).slice(0, 50);
  const body = $('session-list');
  body.replaceChildren();
  if (!rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = 7;
    cell.className = 'empty';
    cell.append(emptyState('No sessions in this date range', 'Turn on recording in the demo store, or generate synthetic sessions from Reports.', 'history'));
    return;
  }
  const time = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  for (const row of rows) {
    const tr = body.insertRow();
    if (row.id === selected) tr.className = 'selected';
    tr.insertCell().textContent = time.format(row.first);
    const visitor = tr.insertCell();
    visitor.className = 'cell-target';
    visitor.textContent = (row.visitor ?? '').slice(0, 8);
    tr.insertCell().textContent = [...row.pages].join(', ');
    const count = tr.insertCell();
    count.className = 'num';
    count.textContent = row.events.toLocaleString();
    const duration = tr.insertCell();
    duration.className = 'num';
    duration.textContent = formatDuration(row.last - row.first);
    const signals = tr.insertCell();
    const chips = document.createElement('span');
    chips.className = 'signals';
    if (row.moods) chips.insertAdjacentHTML('beforeend', '<span class="badge red">' + row.moods + ' mood</span>');
    if (row.friction) chips.insertAdjacentHTML('beforeend', '<span class="badge amber">' + row.friction + ' friction</span>');
    signals.append(chips);
    const action = tr.insertCell();
    action.className = 'cell-actions';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-small btn-text';
    button.innerHTML = icon('play', 'icon xs') + 'Replay';
    button.setAttribute('aria-label', 'Replay session ' + row.id.slice(0, 8));
    action.append(button);
    tr.onclick = () => {
      if (![...$('session').options].some(option => option.value === row.id)) $('session').add(new Option(row.id.slice(0, 12), row.id));
      $('session').value = row.id;
      render();
      $('replay').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  }
}

async function renderMood() {
  const module = await moodModule;
  const cards = $('mood-cards');
  const legend = $('mood-legend');
  legend.innerHTML = Object.entries(moodColors).map(([mood, color]) => '<span><i style="--c:' + color + '"></i>' + mood[0].toUpperCase() + mood.slice(1) + '</span>').join('');
  document.querySelector('.mood-grid').hidden = !module?.moodSummary;
  if (!module?.moodSummary) {
    cards.replaceChildren(emptyState('Mood analytics unavailable', 'This server does not provide /mood-analytics.js yet.', 'mood'));
    $('mood-chart').replaceChildren();
    $('mood-targets').replaceChildren();
    return;
  }
  const summary = module.moodSummary(visible);
  const sessions = new Set(visible.map(event => event.sessionId)).size;
  const before = previous.length ? module.moodSummary(previous) : null;
  cards.replaceChildren();
  const entries = [
    ['Frustrated', summary.byMood?.frustrated ?? 0, before?.byMood?.frustrated, moodColors.frustrated],
    ['Confused', summary.byMood?.confused ?? 0, before?.byMood?.confused, moodColors.confused],
    ['Lost', summary.byMood?.lost ?? 0, before?.byMood?.lost, moodColors.lost],
    ['Sessions affected', summary.sessionsAffected ?? 0, before?.sessionsAffected, '#1a73e8']
  ];
  for (const [label, value, prior, color] of entries) {
    const card = document.createElement('div');
    card.className = 'scorecard accent';
    card.style.setProperty('--sc-accent', color);
    card.innerHTML = '<span class="sc-label"></span><span class="sc-value"></span><span class="sc-foot"></span>';
    card.children[0].textContent = label;
    card.children[1].textContent = value.toLocaleString();
    if (label === 'Sessions affected' && sessions) card.children[2].textContent = Math.round(100 * value / sessions) + '% of ' + sessions + ' sessions';
    else if (prior !== undefined && prior !== null) {
      const delta = deltaNode(value, prior);
      delta.querySelector('.delta')?.classList.add(value > prior ? 'bad' : 'good');
      card.children[2].append(delta);
    } else card.children[2].textContent = 'Moments detected';
    cards.append(card);
  }
  const timeline = summary.timeline ?? [];
  if (timeline.length) {
    stackedChart($('mood-chart'), {
      labels: timeline.map(row => row.day), formatLabel: formatDay, height: 220, label: 'Mood moments per day',
      series: Object.entries(moodColors).map(([mood, color]) => ({ name: mood[0].toUpperCase() + mood.slice(1), color, values: timeline.map(row => row[mood] ?? 0) }))
    });
  } else $('mood-chart').replaceChildren(emptyState('No mood moments yet', 'Mood events appear when visitors show frustrated, confused or lost behaviour. Try the scenarios in Mood lab.', 'mood'));

  const triggers = Object.entries(summary.byTrigger ?? {}).filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]);
  $('mood-triggers').replaceChildren(...triggers.map(([trigger, count]) => {
    const chip = document.createElement('span');
    chip.className = 'chip static';
    chip.textContent = (trigger === 'none' ? 'no fast signal' : trigger.replaceAll('_', ' ')) + ' · ' + count;
    return chip;
  }));

  const coverage = $('mood-coverage');
  coverage.replaceChildren(...(summary.coverage ?? []).map(row => {
    const tr = document.createElement('tr');
    for (const [index, value] of [row.input, row.views, row.moods, row.per100 ?? '—'].entries()) {
      const cell = tr.insertCell();
      cell.textContent = typeof value === 'number' ? value.toLocaleString() : value;
      if (index) cell.className = 'num';
    }
    return tr;
  }));

  const body = $('mood-targets');
  body.replaceChildren();
  const targets = summary.topTargets ?? [];
  if (!targets.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = 3;
    cell.className = 'empty';
    cell.textContent = 'No targets with mood moments in this range.';
    return;
  }
  for (const row of targets.slice(0, 8)) {
    const tr = body.insertRow();
    const name = tr.insertCell();
    name.className = 'cell-target';
    name.textContent = typeof row.target === 'string' ? row.target : row.target?.kind ? row.target.kind + '/' + row.target.id : String(row.target ?? 'unknown');
    const count = tr.insertCell();
    count.className = 'num';
    count.textContent = row.count;
    const mix = tr.insertCell();
    const bar = document.createElement('span');
    bar.className = 'mix-bar';
    bar.title = Object.keys(moodColors).map(mood => mood + ' ' + (row[mood] ?? 0)).join(' · ');
    for (const [mood, color] of Object.entries(moodColors)) {
      const part = document.createElement('b');
      part.style.background = color;
      part.style.width = (100 * (row[mood] ?? 0) / Math.max(1, row.count)) + '%';
      bar.append(part);
    }
    mix.append(bar);
  }
}

function renderPauseRates() {
  const targets = new Map();
  for (const event of visible) {
    if (event.kind !== 'pointer_pause_outcome' || !event.target) continue;
    const label = event.target.kind + '/' + event.target.id;
    const row = targets.get(label) ?? { outcomes: 0, clicks: 0 };
    row.outcomes++;
    if (event.clicked) row.clicks++;
    targets.set(label, row);
  }
  const body = $('pause-rates');
  body.replaceChildren();
  if (!targets.size) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = 4;
    cell.className = 'empty';
    cell.textContent = 'No completed pause outcomes for this selection yet.';
    return;
  }
  const percentage = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
  for (const [label, { outcomes, clicks }] of [...targets].sort((a, b) => b[1].outcomes - a[1].outcomes)) {
    const row = body.insertRow();
    [label, outcomes, clicks, percentage.format(clicks / outcomes)].forEach((value, index) => {
      const cell = row.insertCell();
      cell.textContent = value;
      cell.className = index ? 'num' : 'cell-target';
    });
  }
}

function draw() {
  const { width, height } = chart.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  chart.width = Math.round(width * pixelRatio);
  chart.height = Math.round(height * pixelRatio);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const scale = Math.min(width * .6, height * .92);
  const depth = (x, y) => s * (x - .5) + c * (y - .5);
  const project = ([x, y, z = 0]) => [
    width / 2 + (c * (x - .5) - s * (y - .5)) * scale,
    height * .65 + depth(x, y) * scale * .46 - z * scale
  ];

  function shape(points, fill, stroke) {
    context.beginPath();
    points.forEach((point, index) => {
      const [x, y] = project(point);
      if (index) context.lineTo(x, y);
      else context.moveTo(x, y);
    });
    if (fill) {
      context.closePath();
      context.fillStyle = fill;
      context.fill();
    }
    if (stroke) {
      context.strokeStyle = stroke;
      context.stroke();
    }
  }

  shape([[0, 0], [1, 0], [1, 1], [0, 1]], '#ffffff', '#dadce0');
  for (let index = 1; index < grid; index++) {
    const unit = index / grid;
    shape([[0, unit], [1, unit]], null, '#eceff1');
    shape([[unit, 0], [unit, 1]], null, '#eceff1');
  }

  const metric = $('metric').value;
  const bins = new Map();
  const cellIndex = normalized => Math.max(0, Math.min(grid - 1, Math.floor(normalized * grid)));
  let samples = 0;
  for (const event of visible) {
    if (event.kind !== metric || !event.width || !event.height || event.activation === 'other') continue;
    const x = cellIndex(event.x / event.width);
    const y = cellIndex(event.y / event.height);
    const key = y * grid + x;
    const entry = bins.get(key) ?? { x, y, count: 0 };
    entry.count += eventWeight(event);
    bins.set(key, entry);
    samples++;
  }
  const peak = Math.max(0, ...[...bins.values()].map(entry => entry.count));
  for (const { x, y, count } of [...bins.values()].sort((a, b) => depth(a.x, a.y) - depth(b.x, b.y))) {
    const x0 = (x + .1) / grid;
    const y0 = (y + .1) / grid;
    const x1 = (x + .9) / grid;
    const y1 = (y + .9) / grid;
    const z = .48 * count / peak;
    const floor = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const top = floor.map(([a, b]) => [a, b, z]);
    const front = s >= 0 ? [1, 2] : [0, 3];
    const side = c >= 0 ? [2, 3] : [0, 1];
    shape([floor[front[0]], floor[front[1]], top[front[1]], top[front[0]]], '#1967d2');
    shape([floor[side[0]], floor[side[1]], top[side[1]], top[side[0]]], '#4285f4');
    shape(top, '#aecbfa', '#1a73e8');
  }
  $('chart-status').textContent = samples
    ? samples.toLocaleString() + ' plotted · ' + Math.round(peak) + ' weighted in the busiest cell'
    : 'No points for this selection yet.';
}

async function refresh() {
  if (loading) return;
  loading = true;
  try {
    const response = await fetch('/api/demo/events');
    if (!response.ok) throw new Error('Fetch failed');
    events = await response.json();
    lastLoaded = Date.now();
    $('status').textContent = events.length.toLocaleString() + ' events · live, refreshes every 3 seconds';
    $('live-dot').className = 'dot live';
    options($('visitor'), events.map(event => event.visitorId), 'All visitors');
    render();
  } catch {
    $('status').textContent = 'Could not load events. Retrying…';
    $('live-dot').className = 'dot off';
  } finally {
    loading = false;
  }
}

function rotate(delta) {
  angle += delta;
  draw();
}
$('left').onclick = () => rotate(-.2);
$('right').onclick = () => rotate(.2);
$('visitor').onchange = () => {
  $('session').value = '';
  render();
};
$('session').onchange = render;
$('metric').onchange = draw;
onRangeChange(() => { $('session').value = ''; render(); });
chart.onpointerdown = event => {
  if (!event.isPrimary || event.button !== 0) return;
  dragX = event.clientX;
  chart.setPointerCapture(event.pointerId);
};
chart.onpointermove = event => {
  if (dragX === undefined || !event.isPrimary) return;
  rotate((event.clientX - dragX) / 160);
  dragX = event.clientX;
};
chart.onlostpointercapture = () => { dragX = undefined; };
new ResizeObserver(draw).observe(chart);

// Highlight the in-page tab for the section in view.
const tabs = [...document.querySelectorAll('#section-tabs a')];
const anchors = tabs.map(tab => document.querySelector(tab.hash)).filter(Boolean);
function spy() {
  let current = anchors[0];
  for (const anchor of anchors) if (anchor.getBoundingClientRect().top < 220) current = anchor;
  if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) current = anchors.at(-1);
  for (const tab of tabs) tab.setAttribute('aria-current', String(tab.hash === '#' + current?.id));
}
addEventListener('scroll', spy, { passive: true });
spy();

void refresh();
setInterval(refresh, 3000);
