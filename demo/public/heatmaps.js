// Heatmaps on the recorded page: interaction density in 3D (columns standing on the page), section heatmaps (the
// section itself, cropped from the page, with density or per-element heat) and the attention map (how long each
// part of the page was on screen, and how many views reached it). Falls back to the abstract charts when a page
// has no DOM snapshot (the `domReplay` option is off).
import { sectionMaps, viewportGroup } from './analytics.js';
import { attentionBands } from './signals-analytics.js';
import { documentPoints, drawDensity, drawElements, elementTotals, mountRender, pageSnapshots, renderablePages } from './page-heatmap.js';

const $ = id => document.getElementById(id);
let current = [];
let all = [];
let angle = -0.5;
let tilt = 58;
let drag;
let densityToken = 0;
const stableHosts = new Map();

function host(key) {
  if (!stableHosts.has(key)) {
    const element = document.createElement('div');
    element.className = 'page-host';
    stableHosts.set(key, element);
  }
  return stableHosts.get(key);
}

function pointsFor(events, page, metric, filter = () => true) {
  return events.filter(event => event.page === page && event.kind === metric && event.activation !== 'other' && filter(event));
}

function note(text) {
  const element = document.createElement('p');
  element.className = 'caption heat-note';
  element.textContent = text;
  return element;
}

// ── Page selection shared by the density and attention cards ──

function syncPages() {
  const select = $('heat-page');
  const pages = renderablePages(all);
  const selected = select.value;
  select.replaceChildren(...pages.map(page => new Option(page, page)));
  select.disabled = !pages.length;
  if (pages.includes(selected)) select.value = selected;
  return select.value;
}

// ── 3D density on the page ──

function heatColor(share) {
  const stops = [[66, 133, 244], [52, 168, 83], [251, 188, 4], [217, 48, 37]];
  const position = Math.min(0.999, Math.max(0, share)) * (stops.length - 1);
  const index = Math.floor(position);
  const mix = position - index;
  return stops[index].map((channel, i) => Math.round(channel + (stops[index + 1][i] - channel) * mix));
}

function column(x, y, size, height, share) {
  const [red, green, blue] = heatColor(share);
  const shade = factor => `rgb(${Math.round(red * factor)},${Math.round(green * factor)},${Math.round(blue * factor)})`;
  const bar = document.createElement('div');
  bar.className = 'd3-bar';
  bar.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px`;
  const faces = [
    ['top', `width:${size}px;height:${size}px;transform:translateZ(${height}px);background:${shade(1)}`],
    ['south', `top:${size}px;width:${size}px;height:${height}px;transform-origin:top;transform:rotateX(90deg);background:${shade(.78)}`],
    ['north', `top:${-height}px;width:${size}px;height:${height}px;transform-origin:bottom;transform:rotateX(-90deg);background:${shade(.62)}`],
    ['east', `left:${size}px;width:${height}px;height:${size}px;transform-origin:left;transform:rotateY(-90deg);background:${shade(.7)}`],
    ['west', `left:${-height}px;width:${height}px;height:${size}px;transform-origin:right;transform:rotateY(90deg);background:${shade(.55)}`]
  ];
  for (const [name, style] of faces) {
    const face = document.createElement('i');
    face.className = name;
    face.style.cssText = style;
    bar.append(face);
  }
  return bar;
}

function placePlane(plane, width, height) {
  const stage = $('density-stage');
  const box = stage.getBoundingClientRect();
  const foreshortened = height * Math.cos(tilt * Math.PI / 180) + width * 0.35;
  const scale = Math.min(box.width * 0.9 / Math.max(width, height * 0.35), box.height * 0.92 / foreshortened);
  plane.style.transform = `translate(-50%, -50%) scale(${scale}) rotateX(${tilt}deg) rotateZ(${angle}rad)`;
}

async function renderDensity() {
  const token = ++densityToken;
  const page = $('heat-page').value;
  const stage = $('density-stage');
  const fallback = $('chart');
  const entry = page && pageSnapshots(all, page)[0];
  if (!entry) {
    stage.hidden = true;
    fallback.hidden = false;
    return;
  }
  stage.hidden = false;
  fallback.hidden = true;
  let plane = stage.querySelector('.d3-plane');
  if (!plane) {
    plane = document.createElement('div');
    plane.className = 'd3-plane';
    const page = host('density');
    const heat = document.createElement('canvas');
    heat.className = 'd3-heat';
    const bars = document.createElement('div');
    bars.className = 'd3-bars';
    plane.append(page, heat, bars);
    stage.append(plane);
  }
  const render = await mountRender(host('density'), entry.snapshot);
  if (token !== densityToken) return;
  const { width, height } = render;
  plane.style.width = width + 'px';
  plane.style.height = height + 'px';
  const metric = $('metric').value;
  const points = documentPoints(render, pointsFor(current, page, metric), all).filter(point => point.y >= 0 && point.y <= height);
  drawDensity(plane.querySelector('.d3-heat'), width, height, points, { radius: Math.max(18, width / 50) });
  // Columns: the busiest cells of a grid over the page, height by weighted count.
  const cell = Math.max(24, Math.round(width / 28));
  const bins = new Map();
  for (const point of points) {
    const key = Math.floor(point.x / cell) + ':' + Math.floor(point.y / cell);
    bins.set(key, (bins.get(key) ?? 0) + point.weight);
  }
  const ranked = [...bins].sort((a, b) => b[1] - a[1]).slice(0, 160);
  const peak = ranked[0]?.[1] ?? 1;
  const bars = plane.querySelector('.d3-bars');
  bars.replaceChildren(...ranked.map(([key, weight]) => {
    const [col, row] = key.split(':').map(Number);
    const size = cell * 0.7;
    return column(col * cell + cell * 0.15, row * cell + cell * 0.15, size, Math.max(4, width * 0.22 * weight / peak), weight / peak);
  }));
  placePlane(plane, width, height);
  $('chart-status').textContent = points.length
    ? points.length.toLocaleString() + ' plotted on ' + page + ' (' + entry.group.toLowerCase() + ' render, ' + width + ' px wide) · ' +
      Math.round(peak) + ' weighted in the busiest cell · drag to rotate and tilt'
    : 'No ' + metric.replaceAll('_', ' ') + ' on ' + page + ' for this selection yet.';
}

// ── Section heatmaps ──

const sectionFigures = new Map();

/** One persistent figure per section render, so refreshes redraw the heat without reloading the page frame. */
function sectionRecord(key) {
  if (!sectionFigures.has(key)) {
    const figure = document.createElement('figure');
    const caption = document.createElement('figcaption');
    const viewport = document.createElement('div');
    viewport.className = 'section-render';
    const inner = document.createElement('div');
    inner.className = 'section-inner';
    const canvas = document.createElement('canvas');
    canvas.className = 'section-heat';
    const pageHost = host('section:' + key);
    inner.append(pageHost, canvas);
    viewport.append(inner);
    const missing = note('');
    missing.hidden = true;
    figure.append(caption, viewport, missing);
    sectionFigures.set(key, { figure, caption, viewport, inner, canvas, pageHost, missing });
  }
  return sectionFigures.get(key);
}

async function drawSectionFigure(record, section, snapshotEntry, points, display) {
  const render = await mountRender(record.pageHost, snapshotEntry.snapshot);
  let rect;
  try {
    rect = render.doc.querySelector('[oculus-section="' + CSS.escape(section) + '"]')?.getBoundingClientRect();
  } catch { /* invalid id */ }
  const found = Boolean(rect?.width && rect.height);
  record.viewport.hidden = !found;
  record.missing.hidden = found;
  if (!found) {
    record.missing.textContent = 'Section "' + section + '" is not in the recorded page.';
    return;
  }
  const region = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  const mapped = points.map(event => ({
    x: rect.left + event.section.x * rect.width, y: rect.top + event.section.y * rect.height, weight: 1 / ((event.sampleRate ?? 1) * (event.sessionRate ?? 1)), event
  }));
  const frameWidth = Math.min(560, $('section-maps').clientWidth || 560);
  const scale = frameWidth / rect.width;
  record.viewport.style.width = rect.width * scale + 'px';
  record.viewport.style.height = rect.height * scale + 'px';
  record.inner.style.transform = `scale(${scale}) translate(${-rect.left}px, ${-rect.top}px)`;
  record.canvas.style.left = rect.left + 'px';
  record.canvas.style.top = rect.top + 'px';
  if (display === 'elements') drawElements(record.canvas, render.width, render.height, elementTotals(render, mapped, region), { region });
  else drawDensity(record.canvas, render.width, render.height, mapped, { region, radius: Math.max(14, rect.width / 30) });
}

async function renderSectionMaps() {
  const selection = $('map-section').value;
  const display = $('section-maps');
  if (!selection) {
    display.replaceChildren(note('Interact with an annotated section to populate its maps.'));
    return;
  }
  const [page, section] = JSON.parse(selection);
  const snapshots = pageSnapshots(all, page);
  display.classList.toggle('rendered', snapshots.length > 0);
  if (!snapshots.length) return false;
  const metric = $('map-metric').value;
  const min = Math.max(1, Number($('map-min').value) || 1);
  const mode = $('map-display').value;
  const groups = sectionMaps(current, page, section, metric).filter(group => group.count >= min);
  if (!groups.length) {
    display.replaceChildren(note('No matching points for this section and metric.'));
    return true;
  }
  const work = groups.map(({ group, count }) => {
    const entry = snapshots.find(item => item.group === group) ?? snapshots[0];
    const record = sectionRecord([page, section, group, entry.snapshot.id].join('|'));
    const title = document.createElement('strong');
    title.textContent = group;
    record.caption.replaceChildren(title, count + ' samples · ' + (entry.group === group ? 'drawn on a ' + group.toLowerCase() + ' render' : 'no ' + group.toLowerCase() + ' render, drawn on ' + entry.group.toLowerCase()));
    const points = current.filter(event => event.page === page && event.section?.id === section && event.kind === metric &&
      event.activation !== 'other' && viewportGroup(event.width) === group);
    return { record, entry, points };
  });
  // The frames must be in the document to load; keep them in place when the same figures are already shown.
  const figures = work.map(item => item.record.figure);
  const shown = [...display.children];
  if (shown.length !== figures.length || shown.some((child, index) => child !== figures[index])) display.replaceChildren(...figures);
  await Promise.all(work.map(({ record, entry, points }) => drawSectionFigure(record, section, entry, points, mode)));
  return true;
}

// ── Attention map ──

async function renderAttention() {
  const page = $('heat-page').value;
  const stage = $('attention-stage');
  const status = $('attention-status');
  const entry = page && pageSnapshots(all, page)[0];
  if (!entry) {
    stage.replaceChildren(note('Attention maps need a recorded page (domReplay) and scroll offsets (replay or domReplay).'));
    status.textContent = '';
    return;
  }
  const pageHost = host('attention');
  let frame = stage.querySelector('.attention-frame');
  if (!frame) {
    frame = document.createElement('div');
    frame.className = 'attention-frame';
    const inner = document.createElement('div');
    inner.className = 'attention-inner';
    const canvas = document.createElement('canvas');
    canvas.className = 'attention-heat';
    inner.append(pageHost, canvas);
    frame.append(inner);
    stage.replaceChildren(frame);
  }
  // Mount once the host is in the document: a detached frame never loads.
  const render = await mountRender(pageHost, entry.snapshot);
  const { width, height } = render;
  const { bands, views, bandPx } = attentionBands(current, page, 40);
  const inner = frame.querySelector('.attention-inner');
  const scale = Math.min(1, (stage.clientWidth || 800) / width);
  inner.style.transform = `scale(${scale})`;
  inner.style.width = width + 'px';
  inner.style.height = height + 'px';
  frame.style.height = height * scale + 'px';
  const canvas = frame.querySelector('.attention-heat');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, width, height);
  const peak = Math.max(1e-9, ...bands.map(band => band.seconds));
  for (const band of bands) {
    if (band.top > height) break;
    const share = band.seconds / peak;
    const [red, green, blue] = heatColor(share);
    // Cold parts of the page are dimmed; hot parts get a warm tint.
    context.fillStyle = share < 0.15 ? `rgba(32,33,36,${0.55 - share * 2})` : `rgba(${red},${green},${blue},${0.12 + share * 0.28})`;
    context.fillRect(0, band.top, width, bandPx);
  }
  if (bands.length * bandPx < height) {
    context.fillStyle = 'rgba(32,33,36,.6)';
    context.fillRect(0, bands.length * bandPx, width, height - bands.length * bandPx);
  }
  // Reach lines: the deepest band that the given share of views reached.
  context.font = '600 22px system-ui, sans-serif';
  for (const share of [0.75, 0.5, 0.25]) {
    const band = [...bands].reverse().find(item => item.reach >= share);
    if (!band) continue;
    const y = band.top + bandPx;
    context.setLineDash([12, 8]);
    context.lineWidth = 3;
    context.strokeStyle = '#202124';
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
    context.setLineDash([]);
    const label = Math.round(share * 100) + '% of views reached here';
    const labelWidth = context.measureText(label).width + 20;
    context.fillStyle = '#202124';
    context.fillRect(width - labelWidth - 12, y - 34, labelWidth, 32);
    context.fillStyle = '#fff';
    context.fillText(label, width - labelWidth - 2, y - 11);
  }
  const total = bands.reduce((sum, band) => Math.max(sum, band.seconds), 0);
  status.textContent = views
    ? views + ' page views of ' + page + ' · hottest band on screen ' + Math.round(total) + ' s in total · AFK and hidden time excluded'
    : 'No page views of ' + page + ' in this selection.';
}

/** Draws every heatmap card for `events` (the dashboard selection); `reference` is every loaded event. */
export async function renderHeatmaps(events, reference) {
  current = events;
  all = reference;
  syncPages();
  await Promise.all([renderDensity(), renderAttention()]);
}

/** Section maps on the page render. Resolves false when the section's page has no render, so the caller falls back. */
export function renderSectionHeatmaps(events = current, reference = all) {
  current = events;
  all = reference;
  return renderSectionMaps();
}

// 3D interaction: drag horizontally to rotate, vertically to tilt; the rotate buttons step the angle.
const stage = $('density-stage');
stage.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  drag = { x: event.clientX, y: event.clientY };
  stage.setPointerCapture(event.pointerId);
});
stage.addEventListener('pointermove', event => {
  if (!drag) return;
  angle += (event.clientX - drag.x) / 160;
  tilt = Math.min(78, Math.max(0, tilt - (event.clientY - drag.y) / 4));
  drag = { x: event.clientX, y: event.clientY };
  const plane = stage.querySelector('.d3-plane');
  if (plane) placePlane(plane, parseFloat(plane.style.width), parseFloat(plane.style.height));
});
stage.addEventListener('lostpointercapture', () => { drag = undefined; });
for (const [id, delta] of [['left', -0.2], ['right', 0.2]]) {
  $(id).addEventListener('click', () => {
    angle += delta;
    const plane = stage.querySelector('.d3-plane');
    if (plane) placePlane(plane, parseFloat(plane.style.width), parseFloat(plane.style.height));
  });
}
$('heat-page').addEventListener('change', () => { void renderDensity(); void renderAttention(); });
$('metric').addEventListener('change', () => void renderDensity());
new ResizeObserver(() => {
  const plane = stage.querySelector('.d3-plane');
  if (plane && !stage.hidden) placePlane(plane, parseFloat(plane.style.width), parseFloat(plane.style.height));
}).observe(stage);
