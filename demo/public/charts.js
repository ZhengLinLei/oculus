// Small SVG chart helpers shared by the console pages (line and stacked bar).
// Responsive: they re-render on container resize and show a hover tooltip.

const ns = 'http://www.w3.org/2000/svg';
const charts = new WeakMap();

function niceMax(value) {
  if (value <= 0) return 4;
  const raw = value / 4;
  const exponent = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / exponent;
  const step = Math.max(1, (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * exponent);
  return step * 4;
}

function el(tag, attributes = {}, parent) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent?.append(node);
  return node;
}

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

function frame(container, spec) {
  container.classList.add('chart-wrap');
  let state = charts.get(container);
  if (!state) {
    state = { spec };
    state.observer = new ResizeObserver(() => draw(container));
    state.observer.observe(container);
    charts.set(container, state);
  }
  state.spec = spec;
  draw(container);
}

function draw(container) {
  const { spec } = charts.get(container);
  const width = Math.max(240, container.clientWidth);
  const height = spec.height ?? 240;
  const pad = { top: 12, right: 12, bottom: 28, left: 44 };
  const innerWidth = width - pad.left - pad.right;
  const innerHeight = height - pad.top - pad.bottom;
  const labels = spec.labels;
  const totals = spec.type === 'stacked'
    ? labels.map((_, index) => spec.series.reduce((sum, series) => sum + (series.values[index] ?? 0), 0))
    : spec.series.flatMap(series => series.values);
  const max = niceMax(Math.max(0, ...totals));
  const y = value => pad.top + innerHeight - value / max * innerHeight;
  const slot = labels.length ? innerWidth / labels.length : innerWidth;
  const x = index => spec.type === 'stacked' ? pad.left + slot * index + slot / 2
    : pad.left + (labels.length > 1 ? innerWidth * index / (labels.length - 1) : innerWidth / 2);

  const svg = el('svg', { viewBox: '0 0 ' + width + ' ' + height, width, height, role: 'img', 'aria-label': spec.label ?? 'Chart' });
  for (let tick = 0; tick <= 4; tick++) {
    const value = max * tick / 4;
    el('line', { class: tick ? 'grid-line' : 'axis-line', x1: pad.left, x2: width - pad.right, y1: y(value), y2: y(value) }, svg);
    const text = el('text', { x: pad.left - 8, y: y(value) + 4, 'text-anchor': 'end' }, svg);
    text.textContent = compact.format(value);
  }
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(innerWidth / 72))));
  labels.forEach((label, index) => {
    if (index % every && index !== labels.length - 1) return;
    if (index === labels.length - 1 && index % every && labels.length - 1 - Math.floor(index / every) * every < every / 2) return;
    const text = el('text', { x: x(index), y: height - 8, 'text-anchor': labels.length === 1 ? 'middle' : index === 0 && spec.type !== 'stacked' ? 'start' : index === labels.length - 1 && spec.type !== 'stacked' ? 'end' : 'middle' }, svg);
    text.textContent = spec.formatLabel ? spec.formatLabel(label) : label;
  });

  if (spec.type === 'stacked') {
    const barWidth = Math.max(2, Math.min(36, slot * .64));
    labels.forEach((_, index) => {
      let base = 0;
      for (const series of spec.series) {
        const value = series.values[index] ?? 0;
        if (!value) continue;
        el('rect', { x: x(index) - barWidth / 2, y: y(base + value), width: barWidth, height: Math.max(1, y(base) - y(base + value)), fill: series.color }, svg);
        base += value;
      }
    });
  } else {
    for (const series of spec.series) {
      if (!series.values.length) continue;
      const points = series.values.map((value, index) => x(index) + ',' + y(value)).join(' ');
      if (series.area) {
        el('polygon', { points: x(0) + ',' + y(0) + ' ' + points + ' ' + x(series.values.length - 1) + ',' + y(0), fill: series.color, opacity: .08 }, svg);
      }
      el('polyline', { points, fill: 'none', stroke: series.color, 'stroke-width': series.width ?? 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': series.dashed ? '4 4' : '' }, svg);
      if (series.values.length <= 31 && !series.dashed) {
        series.values.forEach((value, index) => el('circle', { cx: x(index), cy: y(value), r: 2.5, fill: series.color }, svg));
      }
    }
  }

  const rule = el('line', { x1: 0, x2: 0, y1: pad.top, y2: pad.top + innerHeight, stroke: '#9aa0a6', 'stroke-dasharray': '3 3', visibility: 'hidden' }, svg);
  const overlay = el('rect', { x: pad.left, y: pad.top, width: innerWidth, height: innerHeight, fill: 'transparent' }, svg);
  let tip = container.querySelector('.chart-tooltip');
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'chart-tooltip';
    tip.hidden = true;
  }
  const hide = () => { tip.hidden = true; rule.setAttribute('visibility', 'hidden'); };
  overlay.addEventListener('pointerleave', hide);
  overlay.addEventListener('pointermove', event => {
    if (!labels.length) return;
    const box = svg.getBoundingClientRect();
    const px = (event.clientX - box.left) * width / box.width;
    const index = spec.type === 'stacked'
      ? Math.min(labels.length - 1, Math.max(0, Math.floor((px - pad.left) / slot)))
      : Math.min(labels.length - 1, Math.max(0, Math.round((px - pad.left) / Math.max(1, innerWidth) * (labels.length - 1))));
    rule.setAttribute('x1', x(index));
    rule.setAttribute('x2', x(index));
    rule.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const title = document.createElement('strong');
    title.textContent = spec.formatLabel ? spec.formatLabel(labels[index], true) : labels[index];
    tip.append(title);
    for (const series of spec.series) {
      const row = document.createElement('div');
      row.className = 'row';
      const swatch = document.createElement('i');
      swatch.style.setProperty('--c', series.color);
      const name = document.createElement('span');
      name.textContent = series.name;
      name.style.flex = '1';
      const value = document.createElement('b');
      value.textContent = (series.values[index] ?? 0).toLocaleString();
      value.style.fontWeight = '500';
      row.append(swatch, name, value);
      tip.append(row);
    }
    tip.hidden = false;
    const left = x(index) / width * box.width;
    tip.style.left = Math.min(box.width - tip.offsetWidth - 4, Math.max(4, left + 12)) + 'px';
    tip.style.top = '8px';
  });
  container.replaceChildren(svg, tip);
  hide();
}

export function lineChart(container, spec) { frame(container, { ...spec, type: 'line' }); }
export function stackedChart(container, spec) { frame(container, { ...spec, type: 'stacked' }); }

export function dayKey(time) {
  const date = new Date(time);
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
}

export function dayRange(from, to) {
  const days = [];
  const cursor = new Date(from);
  cursor.setHours(0, 0, 0, 0);
  const end = new Date(to);
  end.setHours(0, 0, 0, 0);
  while (cursor <= end && days.length < 400) {
    days.push(dayKey(cursor.getTime()));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

const dayShort = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayLong = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
export function formatDay(key, long) {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (Number.isNaN(date.getTime())) return key;
  return (long ? dayLong : dayShort).format(date);
}
