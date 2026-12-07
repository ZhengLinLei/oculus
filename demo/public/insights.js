import { friction, funnels, gestureCounts, sectionMaps } from './analytics.js';
import { renderSectionHeatmaps } from '/heatmaps.js';

const $ = id => document.getElementById(id);
const gridSize = 12;
let current = [];
let reference = [];
const overlays = new Map();

function table(bodyId, rows, columns, empty, numericFrom = columns - 1) {
  const body = $(bodyId);
  body.replaceChildren();
  if (!rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = columns;
    cell.className = 'empty';
    cell.textContent = empty;
    return;
  }
  for (const row of rows) {
    const element = body.insertRow();
    row.forEach((value, index) => {
      const cell = element.insertCell();
      cell.textContent = typeof value === 'number' ? Math.round(value * 10) / 10 : value;
      if (index >= numericFrom) cell.className = 'num';
    });
  }
}

const heat = value => {
  // Light-to-dark blue ramp: #e8f0fe → #1a73e8 → #174ea6.
  const stops = [[232, 240, 254], [174, 203, 250], [102, 157, 246], [26, 115, 232], [23, 78, 166]];
  const position = Math.min(.999, Math.max(0, value)) * (stops.length - 1);
  const index = Math.floor(position);
  const mix = position - index;
  const [a, b] = [stops[index], stops[index + 1]];
  return 'rgb(' + a.map((channel, i) => Math.round(channel + (b[i] - channel) * mix)).join(',') + ')';
};

/** Section maps on the recorded page when it has a render; the square grid below otherwise. */
async function maps() {
  const rendered = await renderSectionHeatmaps(current, reference);
  $('map-overlay-field').hidden = rendered !== false;
  if (rendered !== false) return;
  squareMaps();
}

function squareMaps() {
  const selection = $('map-section').value;
  const display = $('section-maps');
  display.replaceChildren();
  if (!selection) {
    display.replaceChildren(emptyNote('Interact with an annotated section to populate its maps.'));
    return;
  }
  const [page, section] = JSON.parse(selection);
  const metric = $('map-metric').value;
  const min = Math.max(1, Number($('map-min').value) || 1);
  const mode = $('map-scale').value;
  const groups = sectionMaps(current, page, section, metric, gridSize).filter(group => group.count >= min);
  if (!groups.length) {
    display.replaceChildren(emptyNote('No matching points for this section and metric.'));
    return;
  }
  const sharedPeak = Math.max(...groups.flatMap(group => group.cells));
  for (const { group, count, cells } of groups) {
    const figure = document.createElement('figure');
    const caption = document.createElement('figcaption');
    const total = cells.reduce((sum, cell) => sum + cell, 0);
    const peak = Math.max(...cells);
    const maximum = mode === 'shared' ? sharedPeak : mode === 'share' ? total : peak;
    const detail = count + ' samples · ' +
      (mode === 'share' ? (100 * peak / total).toFixed(1) + '% in peak cell' : 'weighted peak ' + Math.round(peak));
    const title = document.createElement('strong');
    title.textContent = group;
    caption.append(title, detail);
    const canvas = document.createElement('canvas');
    const size = 240;
    canvas.width = canvas.height = size;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', group + ' · ' + detail + ' in section ' + section);
    const context = canvas.getContext('2d');
    const overlay = overlays.get(selection);
    if (overlay) context.drawImage(overlay, 0, 0, size, size);
    const cellSize = size / gridSize;
    for (const [index, points] of cells.entries()) {
      if (overlay && !points) continue;
      context.fillStyle = points ? heat(points / maximum) : '#f1f3f4';
      if (overlay && points) context.globalAlpha = .75;
      context.fillRect(index % gridSize * cellSize, Math.floor(index / gridSize) * cellSize, cellSize - 1, cellSize - 1);
      context.globalAlpha = 1;
    }
    figure.append(caption, canvas);
    display.append(figure);
  }
}

function emptyNote(text) {
  const note = document.createElement('p');
  note.className = 'caption';
  note.style.gridColumn = '1 / -1';
  note.style.padding = '24px 0';
  note.style.textAlign = 'center';
  note.textContent = text;
  return note;
}

function funnelBars(rows) {
  const host = $('funnel-bars');
  if (!host) return;
  const labels = ['Sessions', 'Section visible', 'Interaction', 'Form started', 'Account created'];
  const totals = labels.map((_, index) => rows.reduce((sum, row) => sum + (index ? row.stages[index - 1] : row.sessions), 0));
  host.style.setProperty('--steps', labels.length);
  host.replaceChildren(...labels.map((label, index) => {
    const step = document.createElement('div');
    step.className = 'funnel-step';
    const head = document.createElement('div');
    const value = document.createElement('div');
    value.className = 'value';
    value.textContent = Math.round(totals[index]).toLocaleString();
    const rate = document.createElement('div');
    rate.className = 'rate';
    rate.textContent = index === 0 ? 'Entered' : totals[index - 1] ? Math.round(100 * totals[index] / totals[index - 1]) + '% of previous' : '—';
    head.append(value, rate);
    const area = document.createElement('div');
    area.className = 'bar-area';
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.style.height = (totals[0] ? 100 * totals[index] / totals[0] : 0) + '%';
    bar.style.opacity = String(1 - index * .12);
    area.append(bar);
    const name = document.createElement('div');
    name.className = 'step-name';
    name.textContent = label;
    name.title = label;
    step.append(head, area, name);
    return step;
  }));
}

export function renderInsights(events, loaded) {
  current = events;
  reference = loaded;
  const { rows } = funnels(events, loaded);
  table('funnel-rows', rows.map(row => [
    row.device, row.visit, row.sessions,
    ...row.stages.map((count, index) => {
      const previous = index ? row.stages[index - 1] : row.sessions;
      return count + (previous ? ' (' + Math.round(100 * count / previous) + '%)' : '');
    })
  ]), 7, 'No sessions yet.', 2);
  funnelBars(rows);

  table('friction-rows', friction(events).map(row => [row.signal, row.target, row.count]), 3, 'No friction signals yet.', 2);
  table('gesture-rows', gestureCounts(events), 2, 'No completed gestures yet.');

  const menu = $('map-section');
  const currentSection = menu.value;
  const sections = new Map();
  for (const event of events) {
    if (!event.section || !['pointer', 'click', 'pointer_down', 'dead_click', 'error_click', 'rage_tap', 'tap_miss'].includes(event.kind)) continue;
    const key = JSON.stringify([event.page, event.section.id]);
    sections.set(key, event.page + ' / ' + event.section.id);
  }
  menu.replaceChildren(...[...sections].map(([key, label]) => new Option(label, key)));
  menu.disabled = !sections.size;
  if (sections.has(currentSection)) menu.value = currentSection;
  maps();
}

$('map-section').onchange = maps;
$('map-metric').onchange = maps;
$('map-min').onchange = maps;
$('map-scale').onchange = maps;
$('map-display').onchange = maps;

$('map-overlay').onchange = async event => {
  const section = $('map-section').value;
  const file = event.target.files[0];
  if (!file || !section) return;
  try {
    const bitmap = await createImageBitmap(file);
    overlays.get(section)?.close();
    overlays.set(section, bitmap);
    maps();
  } catch {
    $('section-maps').textContent = 'The selected screenshot could not be decoded.';
  } finally {
    event.target.value = '';
  }
};
