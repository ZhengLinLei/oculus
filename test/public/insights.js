import { friction, funnels, gestureCounts, sectionMaps } from './analytics.js';

const $ = id => document.getElementById(id);
const gridSize = 12;
let current = [];
const overlays = new Map();

function table(bodyId, rows, columns, empty) {
  const body = $(bodyId);
  body.replaceChildren();
  if (!rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = columns;
    cell.textContent = empty;
    return;
  }
  for (const row of rows) {
    const element = body.insertRow();
    for (const value of row) element.insertCell().textContent = value;
  }
}

function maps() {
  const selection = $('map-section').value;
  const display = $('section-maps');
  display.replaceChildren();
  if (!selection) {
    display.textContent = 'Interact with an annotated section to populate its maps.';
    return;
  }
  const [page, section] = JSON.parse(selection);
  const metric = $('map-metric').value;
  const min = Math.max(1, Number($('map-min').value) || 1);
  const mode = $('map-scale').value;
  const groups = sectionMaps(current, page, section, metric, gridSize).filter(group => group.count >= min);
  if (!groups.length) {
    display.textContent = 'No matching points for this section and metric.';
    return;
  }
  const sharedPeak = Math.max(...groups.flatMap(group => group.cells));
  for (const { group, count, cells } of groups) {
    const figure = document.createElement('figure');
    const caption = document.createElement('figcaption');
    const total = cells.reduce((sum, cell) => sum + cell, 0);
    const peak = Math.max(...cells);
    const maximum = mode === 'shared' ? sharedPeak : mode === 'share' ? total : peak;
    caption.textContent = group + ' · ' + count + ' samples · ' +
      (mode === 'share' ? (100 * peak / total).toFixed(1) + '% in peak cell' : 'weighted peak ' + Math.round(peak));
    const canvas = document.createElement('canvas');
    const size = 240;
    canvas.width = canvas.height = size;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', caption.textContent + ' in section ' + section);
    const context = canvas.getContext('2d');
    const overlay = overlays.get(selection);
    if (overlay) context.drawImage(overlay, 0, 0, size, size);
    const cellSize = size / gridSize;
    for (const [index, points] of cells.entries()) {
      context.fillStyle = points ? 'rgba(86, 243, 181, ' + (0.18 + .82 * points / maximum) + ')' : overlay ? 'transparent' : '#1c2a42';
      context.fillRect(index % gridSize * cellSize, Math.floor(index / gridSize) * cellSize, cellSize - 1, cellSize - 1);
    }
    figure.append(caption, canvas);
    display.append(figure);
  }
}

export function renderInsights(events, reference) {
  current = events;
  const { rows } = funnels(events, reference);
  table('funnel-rows', rows.map(row => [
    row.device, row.visit, row.sessions,
    ...row.stages.map((count, index) => {
      const previous = index ? row.stages[index - 1] : row.sessions;
      return count + (previous ? ' (' + Math.round(100 * count / previous) + '%)' : '');
    })
  ]), 7, 'No sessions yet.');

  table('friction-rows', friction(events).map(row => [row.signal, row.target, row.count]), 3, 'No friction signals yet.');
  table('gesture-rows', gestureCounts(events), 2, 'No completed gestures yet.');

  const menu = $('map-section');
  const currentSection = menu.value;
  const sections = new Map();
  for (const event of events) {
    if (!event.section || !['pointer', 'click', 'pointer_down'].includes(event.kind)) continue;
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
