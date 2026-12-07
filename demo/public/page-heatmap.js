// Heatmaps drawn over the recorded page instead of an abstract square: the latest masked DOM snapshot of a page is
// rebuilt in a sandboxed frame at full document height, and points are mapped to document coordinates (through the
// annotated section they fell in when possible, otherwise through the view's scroll offset).
import { buildDomSnapshot, prepareDomReplay, replayPolicy } from './page-replay.js';
import { viewportGroup, eventWeight } from './analytics.js';
import { scrollAt } from './signals-analytics.js';

const MAX_HEIGHT = 16_000;
const CONTROL = 'a[href], button, input, select, textarea, label, summary, img, svg, [role="button"], [role="link"], [role="tab"], ' +
  '[oculus-btn], [oculus-a], [oculus-img], [oculus-tag], [oculus-form]';

/** Complete DOM snapshots per page view of `page`, newest first, with the view's events. */
export function pageSnapshots(events, page) {
  const views = new Map();
  for (const event of events) {
    if (event.page !== page) continue;
    if (!views.has(event.pageViewId)) views.set(event.pageViewId, []);
    views.get(event.pageViewId).push(event);
  }
  const found = [];
  for (const list of views.values()) {
    if (!list.some(event => event.kind === 'dom_snapshot')) continue;
    list.sort((a, b) => a.time - b.time);
    const snapshot = prepareDomReplay(list).snapshots.at(-1);
    if (snapshot) found.push({ snapshot, events: list, group: viewportGroup(snapshot.viewport?.width) });
  }
  return found.sort((a, b) => b.snapshot.time - a.snapshot.time);
}

/** Pages that have at least one complete DOM snapshot. */
export function renderablePages(events) {
  return [...new Set(events.filter(event => event.kind === 'dom_snapshot' && event.part === 0).map(event => event.page))].sort();
}

const renders = new WeakMap();
const sheetCache = new Map();

/**
 * Text of the snapshot's linked style sheets, when the dashboard may read them (same origin or CORS), with
 * relative `url()` references made absolute. Sheets that cannot be read stay links.
 */
async function linkedSheets(snapshot) {
  const found = new Map();
  await Promise.all(snapshot.styles.filter(style => style.href).map(async ({ href }) => {
    if (!sheetCache.has(href)) {
      sheetCache.set(href, fetch(href, { credentials: 'omit' }).then(response => response.ok ? response.text() : null).catch(() => null));
    }
    const text = await sheetCache.get(href);
    if (typeof text !== 'string' || /@import|expression\(|javascript:/i.test(text)) return;
    found.set(href, text.replace(/url\(\s*(['"]?)(?!data:|https?:|#)([^'")]+)\1\s*\)/g, (_, quote, path) => {
      try { return 'url("' + new URL(path, href).href + '")'; } catch { return 'none'; }
    }));
  }));
  return found;
}

/**
 * The frame is as tall as the whole document, so viewport-height units would grow with it (a 100vh hero would
 * fill the page). Rewrites vh, svh, lvh, dvh, vmin and vmax to the pixels of the recorded viewport.
 */
export function freezeViewportUnits(snapshot, fetched = new Map()) {
  const width = snapshot.viewport?.width ?? 1280;
  const height = snapshot.viewport?.height ?? 800;
  const units = { vh: height, svh: height, lvh: height, dvh: height, vmin: Math.min(width, height), vmax: Math.max(width, height) };
  const rewrite = text => text.replace(/(-?\d*\.?\d+)(s|l|d)?(vh|vmin|vmax)\b/g, (match, number, prefix, unit) => {
    const size = unit === 'vh' ? units[(prefix ?? '') + 'vh'] : units[unit];
    return size === undefined ? match : Math.round(Number(number) * size) / 100 + 'px';
  });
  return {
    ...snapshot,
    styles: snapshot.styles.map(style => typeof style.text === 'string' ? { text: rewrite(style.text) }
      : fetched.has(style.href) ? { text: rewrite(fetched.get(style.href)) } : style),
    nodes: snapshot.nodes.map(node => node.attrs?.style ? { ...node, attrs: { ...node.attrs, style: rewrite(node.attrs.style) } } : node)
  };
}

/**
 * Rebuilds `snapshot` inside `host` (once per snapshot: later calls reuse it, so live refreshes do not flicker).
 * Resolves to `{ doc, width, height, layer }`, where `layer` is the element to put overlays in, in document pixels.
 */
export function mountRender(host, snapshot) {
  const cached = renders.get(host);
  // A frame that was taken out of the document (or moved) lost its rebuilt page: rebuild it then.
  if (cached?.id === snapshot.id && (!cached.built || cached.frame.contentDocument?.documentElement?.dataset.oculusRender === snapshot.id)) {
    return cached.promise;
  }
  host.replaceChildren();
  const layer = document.createElement('div');
  layer.className = 'page-layer';
  const frame = document.createElement('iframe');
  frame.title = 'Recorded page (masked, scripts disabled)';
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('tabindex', '-1');
  frame.setAttribute('aria-hidden', 'true');
  const width = snapshot.viewport?.width ?? 1280;
  frame.style.cssText = `width:${width}px;height:${snapshot.viewport?.height ?? 800}px;border:0;display:block;pointer-events:none;background:#fff`;
  layer.style.width = width + 'px';
  layer.append(frame);
  host.append(layer);
  const entry = { id: snapshot.id, frame, built: false, promise: null };
  renders.set(host, entry);
  const promise = new Promise(resolve => {
    frame.addEventListener('load', async () => {
      const doc = frame.contentDocument;
      buildDomSnapshot(doc, freezeViewportUnits(snapshot, await linkedSheets(snapshot)));
      // Let same-origin style sheets and web fonts arrive before measuring.
      const sheets = [...doc.querySelectorAll('link[rel="stylesheet"]')]
        .map(link => new Promise(done => { link.addEventListener('load', done); link.addEventListener('error', done); }));
      await Promise.race([Promise.all(sheets), new Promise(done => setTimeout(done, 1500))]);
      await doc.fonts?.ready?.catch(() => {});
      // The frame is as tall as the document, so it never scrolls itself.
      const style = doc.createElement('style');
      style.textContent = 'html,body{overflow:hidden!important;height:auto!important;min-height:0!important}';
      doc.head.append(style);
      const height = Math.min(MAX_HEIGHT, Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0, snapshot.viewport?.height ?? 0));
      frame.style.height = height + 'px';
      layer.style.height = height + 'px';
      doc.documentElement.dataset.oculusRender = snapshot.id;
      entry.built = true;
      resolve({ doc, width, height, layer, frame });
    }, { once: true });
    frame.srcdoc = '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="' +
      replayPolicy(snapshot.origin).replace(/"/g, '&quot;') + '"></head><body></body></html>';
  });
  entry.promise = promise;
  return promise;
}

const sectionRect = (doc, id) => {
  try {
    return doc.querySelector('[oculus-section="' + CSS.escape(id) + '"]')?.getBoundingClientRect();
  } catch {
    return undefined;
  }
};

/**
 * Document coordinates of each event in the render: through its annotated section when that section exists in the
 * render (exact even across layouts), otherwise its viewport position plus the view's scroll offset.
 */
export function documentPoints(render, events, allEvents) {
  const byView = new Map();
  for (const event of allEvents) {
    if (event.kind !== 'replay_scroll') continue;
    if (!byView.has(event.pageViewId)) byView.set(event.pageViewId, []);
    byView.get(event.pageViewId).push(event);
  }
  for (const list of byView.values()) list.sort((a, b) => a.time - b.time);
  const sections = new Map();
  const points = [];
  for (const event of events) {
    const weight = eventWeight(event);
    if (event.section) {
      if (!sections.has(event.section.id)) sections.set(event.section.id, sectionRect(render.doc, event.section.id));
      const rect = sections.get(event.section.id);
      if (rect?.width) {
        points.push({ x: rect.left + event.section.x * rect.width, y: rect.top + event.section.y * rect.height, weight, event });
        continue;
      }
    }
    if (!event.width || !event.height || !Number.isFinite(event.x)) continue;
    const scroll = scrollAt(byView.get(event.pageViewId) ?? [], event.time);
    const scale = render.width / event.width;
    points.push({ x: event.x * scale, y: event.y + scroll.y, weight, event });
  }
  return points;
}

/** Light-to-hot ramp for density: transparent blue, through yellow, to red. */
function ramp(value) {
  const stops = [[0, [26, 115, 232, 0]], [0.25, [26, 115, 232, 150]], [0.5, [52, 168, 83, 180]], [0.75, [251, 188, 4, 200]], [1, [217, 48, 37, 220]]];
  for (let index = 1; index < stops.length; index++) {
    const [to, b] = stops[index];
    const [from, a] = stops[index - 1];
    if (value <= to) {
      const mix = (value - from) / (to - from);
      return a.map((channel, i) => Math.round(channel + (b[i] - channel) * mix));
    }
  }
  return stops.at(-1)[1];
}

/** A smooth density layer (Gaussian splats, coloured by a heat ramp) on a canvas in document pixels. */
export function drawDensity(canvas, width, height, points, { radius = 28, region } = {}) {
  const area = region ?? { x: 0, y: 0, width, height };
  const scale = Math.min(1, 2400 / Math.max(area.width, area.height));
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  canvas.style.width = area.width + 'px';
  canvas.style.height = area.height + 'px';
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!points.length) return 0;
  const peak = Math.max(...points.map(point => point.weight));
  const r = radius * scale;
  for (const point of points) {
    const x = (point.x - area.x) * scale;
    const y = (point.y - area.y) * scale;
    if (x < -r || y < -r || x > canvas.width + r || y > canvas.height + r) continue;
    const gradient = context.createRadialGradient(x, y, 0, x, y, r);
    const alpha = Math.min(1, 0.18 * point.weight / peak + 0.06);
    gradient.addColorStop(0, `rgba(0,0,0,${alpha})`);
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    context.fillStyle = gradient;
    context.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  let max = 0;
  for (let index = 3; index < image.data.length; index += 4) max = Math.max(max, image.data[index]);
  for (let index = 0; index < image.data.length; index += 4) {
    const value = image.data[index + 3] / (max || 1);
    const [red, green, blue, alpha] = ramp(value);
    image.data[index] = red;
    image.data[index + 1] = green;
    image.data[index + 2] = blue;
    image.data[index + 3] = value < 0.02 ? 0 : alpha;
  }
  context.putImageData(image, 0, 0);
  return points.length;
}

/**
 * Totals per page element: each point is attributed to the control (or image) under it in the render, so the
 * heat takes the element's own shape. Annotated targets are matched by their `oculus-*` attribute first.
 */
export function elementTotals(render, points, region) {
  const totals = new Map();
  // A container as large as most of the area (a form wrapping the whole section) says nothing about where people
  // clicked: such points are left out rather than painting the whole area.
  const limit = region ? region.width * region.height * 0.4 : Infinity;
  const small = element => {
    const rect = element?.getBoundingClientRect();
    return rect && rect.width * rect.height <= limit ? element : null;
  };
  const add = (element, point) => {
    const entry = totals.get(element) ?? { element, count: 0, weight: 0 };
    entry.count++;
    entry.weight += point.weight;
    totals.set(element, entry);
  };
  for (const point of points) {
    const target = point.event.control ?? point.event.target;
    let element;
    if (target && target.kind !== 'section' && !target.source) {
      try {
        element = small(render.doc.querySelector('[oculus-' + target.kind + '="' + CSS.escape(target.id) + '"]'));
      } catch { /* invalid selector */ }
    }
    if (!element) element = small(render.doc.elementFromPoint(point.x, point.y)?.closest(CONTROL));
    if (element) add(element, point);
  }
  return [...totals.values()].sort((a, b) => b.weight - a.weight);
}

/** Draws each element's own box (with its border radius) filled by its share of the heat, with its count. */
export function drawElements(canvas, width, height, totals, { region } = {}) {
  const area = region ?? { x: 0, y: 0, width, height };
  const scale = Math.min(1, 2400 / Math.max(area.width, area.height));
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  canvas.style.width = area.width + 'px';
  canvas.style.height = area.height + 'px';
  const context = canvas.getContext('2d');
  context.setTransform(scale, 0, 0, scale, -area.x * scale, -area.y * scale);
  context.clearRect(area.x, area.y, area.width, area.height);
  context.fillStyle = 'rgba(32,33,36,.28)';
  context.fillRect(area.x, area.y, area.width, area.height);
  const peak = Math.max(1e-9, ...totals.map(entry => entry.weight));
  for (const { element, count, weight } of totals) {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const share = weight / peak;
    const [red, green, blue] = ramp(0.25 + share * 0.75);
    let radius = 0;
    try { radius = parseFloat(element.ownerDocument.defaultView.getComputedStyle(element).borderTopLeftRadius) || 0; } catch { /* keep square */ }
    context.beginPath();
    context.roundRect?.(rect.left, rect.top, rect.width, rect.height, Math.min(radius, rect.width / 2, rect.height / 2)) ??
      context.rect(rect.left, rect.top, rect.width, rect.height);
    // Clear the dimming over the element, then tint it.
    context.save();
    context.globalCompositeOperation = 'destination-out';
    context.fill();
    context.restore();
    context.fillStyle = `rgba(${red},${green},${blue},${0.25 + share * 0.45})`;
    context.fill();
    context.lineWidth = 2;
    context.strokeStyle = `rgb(${red},${green},${blue})`;
    context.stroke();
    const label = String(count);
    context.font = '600 12px system-ui, sans-serif';
    const labelWidth = context.measureText(label).width + 10;
    context.fillStyle = '#202124';
    context.fillRect(rect.right - labelWidth, rect.top - 16, labelWidth, 16);
    context.fillStyle = '#fff';
    context.fillText(label, rect.right - labelWidth + 5, rect.top - 4);
  }
  return totals.length;
}
