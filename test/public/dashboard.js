import { eventWeight } from './analytics.js';
import { renderInsights } from '/insights.js';
import { sessionReplay } from '/replay.js';

const $ = id => document.getElementById(id);
const chart = $('chart');
const context = chart.getContext('2d');
const grid = 16;
const replay = sessionReplay();
let events = [];
let visible = [];
let angle = -Math.PI / 4;
let dragX;
let loading = false;
let replayLink = new URLSearchParams(location.search).get('session');

function options(select, values, placeholder) {
  const selected = select.value;
  select.replaceChildren(new Option(placeholder, ''),
    ...[...new Set(values)].map(id => new Option(id.slice(0, 12), id)));
  if (values.includes(selected)) select.value = selected;
}

function formatDuration(ms) {
  return (ms / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' s';
}

function render() {
  const visitor = $('visitor').value;
  const matching = events.filter(event => !visitor || event.visitorId === visitor);
  options($('session'), matching.map(event => event.sessionId), 'All sessions');
  if (replayLink && matching.some(event => event.sessionId === replayLink)) {
    $('session').value = replayLink;
    replayLink = null;
  }
  const session = $('session').value;
  visible = matching.filter(event => !session || event.sessionId === session);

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
    description.textContent = value;
    group.append(term, description);
    $('metrics').append(group);
  }

  const sectionRows = [...sections].sort((a, b) => b[1] - a[1])
    .map(([id, ms]) => id + ' · ' + formatDuration(ms));
  renderList($('sections'), sectionRows, 'Section timings will appear here.');
  const latest = visible.slice(-12).reverse().map(event => {
    const target = event.target ? event.target.kind + '/' + event.target.id : event.page;
    return new Date(event.time).toLocaleTimeString() + ' · ' + event.kind.replaceAll('_', ' ') + ' · ' + target;
  });
  renderList($('latest'), latest, 'Start recording on the demo page to see activity.');
  renderPauseRates();
  renderInsights(visible, events);
  replay.update(session, visible, events);
  draw();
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
    cell.textContent = 'No completed pause outcomes for this selection yet.';
    return;
  }
  const percentage = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
  for (const [label, { outcomes, clicks }] of [...targets].sort((a, b) => b[1].outcomes - a[1].outcomes)) {
    const row = body.insertRow();
    for (const value of [label, outcomes, clicks, percentage.format(clicks / outcomes)]) {
      row.insertCell().textContent = value;
    }
  }
}

function renderList(list, rows, empty) {
  list.replaceChildren(...(rows.length ? rows : [empty]).map(text => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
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

  shape([[0, 0], [1, 0], [1, 1], [0, 1]], '#182a42');
  for (let index = 0; index <= grid; index++) {
    const unit = index / grid;
    shape([[0, unit], [1, unit]], null, '#304666');
    shape([[unit, 0], [unit, 1]], null, '#304666');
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
    const x0 = (x + .08) / grid;
    const y0 = (y + .08) / grid;
    const x1 = (x + .92) / grid;
    const y1 = (y + .92) / grid;
    const z = .48 * count / peak;
    const floor = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const top = floor.map(([a, b]) => [a, b, z]);
    const front = s >= 0 ? [1, 2] : [0, 3];
    const side = c >= 0 ? [2, 3] : [0, 1];
    shape([floor[front[0]], floor[front[1]], top[front[1]], top[front[0]]], '#206b74');
    shape([floor[side[0]], floor[side[1]], top[side[1]], top[side[0]]], '#33928d');
    shape(top, '#9af4d1', '#79dbb6');
  }
  $('chart-status').textContent = samples
    ? samples + ' plotted · ' + Math.round(peak) + ' weighted in the busiest cell · Drag or use the rotation buttons.'
    : 'No points for this selection yet.';
}

async function refresh() {
  if (loading) return;
  loading = true;
  try {
    const response = await fetch('/api/demo/events');
    if (!response.ok) throw new Error('Fetch failed');
    events = await response.json();
    $('status').textContent = events.length.toLocaleString() + ' events loaded · updates every three seconds';
    options($('visitor'), events.map(event => event.visitorId), 'All visitors');
    render();
  } catch {
    $('status').textContent = 'Could not load events. Retrying…';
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
void refresh();
setInterval(refresh, 3000);
