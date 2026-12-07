function latestAt(events, time) {
  let left = 0;
  let right = events.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (events[middle].time <= time) left = middle + 1;
    else right = middle;
  }
  return events[left - 1];
}

const isPointerPosition = event => ['pointer', 'pointer_down', 'pointer_up', 'click'].includes(event.kind) &&
  event.activation !== 'other';
export const actionKinds = new Set([
  'click', 'open', 'form_start', 'form_submit', 'form_abandon', 'account_created', 'copy', 'paste',
  'action_result', 'gesture', 'business', 'component', 'replay_scroll'
]);

export function preparePageReplay(events, first) {
  const layouts = [];
  const scrolling = [];
  const positions = [];
  const actions = [];
  let previousScroll;
  for (const event of events) {
    if (event.kind === 'replay_layout') {
      layouts.push(event);
      if (!previousScroll || previousScroll.x !== event.layout.scrollX || previousScroll.y !== event.layout.scrollY) {
        scrolling.push({ time: event.time, x: event.layout.scrollX, y: event.layout.scrollY });
      }
      previousScroll = { x: event.layout.scrollX, y: event.layout.scrollY };
    }
    if (event.kind === 'replay_scroll') {
      scrolling.push(event);
      previousScroll = event;
    }
    if (isPointerPosition(event)) positions.push(event);
    if (actionKinds.has(event.kind)) actions.push(event);
  }
  return { layouts, scrolling, positions, actions, first };
}

export function replayAt(replay, elapsed) {
  const time = replay.first + elapsed;
  return {
    layout: latestAt(replay.layouts, time)?.layout,
    scroll: latestAt(replay.scrolling, time),
    pointer: latestAt(replay.positions, time),
    action: latestAt(replay.actions, time),
    time
  };
}

export function drawPage(canvas, frame) {
  const { layout, scroll, pointer, time, action } = frame;
  if (!layout) return false;
  const { width, height } = canvas.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext('2d');
  const scale = Math.min(width / layout.width, height / layout.height);
  context.setTransform(pixelRatio * scale, 0, 0, pixelRatio * scale,
    (width - layout.width * scale) * pixelRatio / 2, (height - layout.height * scale) * pixelRatio / 2);
  context.beginPath();
  context.rect(0, 0, layout.width, layout.height);
  context.clip();
  context.fillStyle = layout.background;
  context.fillRect(0, 0, layout.width, layout.height);
  const x = scroll?.x ?? layout.scrollX;
  const y = scroll?.y ?? layout.scrollY;
  for (const block of layout.blocks) {
    const left = block.x - (block.fixed ? 0 : x);
    const top = block.y - (block.fixed ? 0 : y);
    if (left > layout.width || top > layout.height || left + block.width < 0 || top + block.height < 0) continue;
    context.fillStyle = block.background;
    context.fillRect(left, top, block.width, block.height);
    context.strokeStyle = block.border;
    context.strokeRect(left, top, block.width, block.height);
    if (block.label && block.width > 8) {
      context.fillStyle = block.foreground;
      context.font = block.fontSize + 'px system-ui, sans-serif';
      context.textBaseline = 'middle';
      context.fillText(block.label, left + 4, top + Math.min(block.height / 2, block.fontSize), block.width - 8);
    }
  }
  if (pointer && pointer.width && pointer.height &&
      (pointer.pointer !== 'touch' || time - pointer.time <= 400)) {
    const px = pointer.x * layout.width / pointer.width;
    const py = pointer.y * layout.height / pointer.height;
    context.beginPath();
    context.arc(px, py, 5 / scale, 0, Math.PI * 2);
    context.fillStyle = pointer.pointer === 'touch' ? '#e8710a' : '#1a73e8';
    context.fill();
    context.lineWidth = 2 / scale;
    context.strokeStyle = '#ffffff';
    context.stroke();
  }
  if (action?.kind === 'click' && action.activation !== 'other' && action.width &&
      action.height && time - action.time <= 650) {
    context.beginPath();
    context.arc(action.x * layout.width / action.width, action.y * layout.height / action.height, 11 / scale, 0, Math.PI * 2);
    context.strokeStyle = '#d93025';
    context.lineWidth = 2 / scale;
    context.stroke();
  }
  return true;
}

const seconds = ms => ms >= 60_000 ? Math.floor(ms / 60_000) + ' min ' + Math.round(ms % 60_000 / 1000) + ' s' : (ms / 1000).toFixed(1) + ' s';

export function actionLabel(event) {
  if (event.kind === 'replay_scroll') return 'Scroll · ' + event.y + ' px down';
  if (event.kind === 'page_view') {
    const how = { reload: 'reloaded the page', back_forward: 'came back with back/forward', prerender: 'prerendered', navigate: 'opened' }[event.navigation];
    return 'Page view · ' + event.page + (how ? ' · ' + how : '');
  }
  if (event.kind === 'lifecycle') {
    if (event.state === 'leave') return 'Left the page';
    if (event.state === 'hidden') return 'Switched away (tab hidden)';
    if (event.state === 'restored') return 'Came back (restored)' + (event.awayMs !== undefined ? ' after ' + seconds(event.awayMs) : '');
    return event.awayMs !== undefined ? 'Came back after ' + seconds(event.awayMs) : 'Page visible';
  }
  if (event.kind === 'idle') return 'AFK · no input for ' + seconds(event.durationMs);
  if (event.kind === 'click_intent') {
    return 'Predicted click ' + Math.round(event.probability * 100) + '% · ' + (event.clicked ? 'clicked' : 'no click') + (event.target ? ' · ' + event.target.id : '');
  }
  if (event.kind === 'form_field') {
    return 'Field ' + event.field + ' · ' + seconds(event.durationMs) + (event.corrections ? ' · ' + event.corrections + ' corrections' : '') +
      (event.invalid ? ' · invalid' : '') + (event.filled ? '' : ' · left empty');
  }
  if (event.kind === 'form_abandon' && event.field) return 'Form abandoned at ' + event.field + (event.target ? ' · ' + event.target.id : '');
  if (event.kind === 'rage_tap') return 'Rage tap · ' + event.taps + ' taps' + (event.target ? ' · ' + event.target.id : '');
  if (event.kind === 'tap_miss') return 'Missed tap · ' + event.distance + ' px from ' + event.control.id;
  if (event.kind === 'zoom') return 'Pinch-zoom · ' + event.scale + '×';
  if (event.kind === 'help') return 'Help ' + event.state + ' · ' + event.trigger + (event.target ? ' · ' + event.target.id : '');
  if (event.kind === 'mood') {
    const where = event.target ? ' · ' + (typeof event.target === 'string' ? event.target : event.target.id ?? event.target.label ?? '') : '';
    return 'Mood · ' + (event.mood ?? 'unknown') + (typeof event.score === 'number' ? ' ' + event.score.toFixed(2) : '') +
      (event.trigger ? ' · ' + event.trigger : '') + where;
  }
  if (event.kind === 'gesture') return 'Touch gesture · ' + event.gesture.kind.replaceAll('_', ' ');
  const action = event.kind === 'click' && event.keyboard ? 'Keyboard activation' : (event.name ?? event.kind).replaceAll('_', ' ');
  const target = event.control ?? event.target;
  return action + (target ? ' · ' + target.id : '');
}

export function movementAnalysis(events) {
  const ratio = (label, matching, observed) => ({
    label, matching, observed, percent: observed ? Math.round(matching / observed * 100) : null
  });
  const motion = events.filter(event => event.kind === 'pointer' && event.speed > 0);
  const completedPauses = events.filter(event => event.kind === 'pointer_pause_outcome');
  const hovers = events.filter(event => event.kind === 'hover' && ['a', 'btn'].includes(event.target?.kind));
  const nonActivating = events.filter(event => event.kind === 'hover_without_click');
  const clicks = events.filter(event => event.kind === 'click');
  const sectionViews = new Set(events.filter(event => event.kind === 'section_visible').map(event => event.target?.id).filter(Boolean));
  const selections = new Set(clicks.map(event => event.section?.id).filter(Boolean));
  return {
    pauses: events.filter(event => event.kind === 'pointer_pause').length,
    reversals: events.filter(event => event.kind === 'rapid_reversal').length,
    rows: [
      ratio('Fast movement at 500 CSS px/s or above', motion.filter(event => event.speed >= 500).length, motion.length),
      ratio('Completed pauses followed by a click', completedPauses.filter(event => event.clicked).length, completedPauses.length),
      ratio('Button or link hovers lasting at least 800 ms without a click', Math.min(hovers.length, nonActivating.length), hovers.length),
      ratio('Visible sections with a click', [...sectionViews].filter(section => selections.has(section)).length, sectionViews.size)
    ]
  };
}

// DOM replay: rebuilds recorded `dom_snapshot` / `dom_mutations` events inside a sandboxed document.
// The receiver already validated payloads; the player re-checks every element and attribute anyway, and only uses
// DOM APIs (never innerHTML), so recorded text can never become markup.
const SVG = 'http://www.w3.org/2000/svg';
const blockedTags = new Set(['script', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base',
  'meta', 'link', 'style', 'template', 'portal', 'param', 'title', 'head', 'html', 'body']);
const svgTags = new Set(['svg', 'path', 'g', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'use', 'defs',
  'symbol', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'text', 'tspan', 'image', 'filter',
  'fegaussianblur', 'feoffset', 'feblend', 'fecolormatrix', 'title', 'desc', 'marker', 'foreignobject']);
const scriptUrl = /(?:java|vb|live)script:|data:text\/html/i;

function safeAttribute(name, value) {
  if (typeof value !== 'string' || /^on/i.test(name) || !/^[a-zA-Z_:][-a-zA-Z0-9_:.]{0,63}$/.test(name)) return false;
  if (['srcdoc', 'value', 'formaction', 'action', 'http-equiv', 'srcset'].includes(name.toLowerCase())) return false;
  return !scriptUrl.test(value.replace(/[\s\x00-\x1f]/g, ''));
}

/** Groups DOM replay events of one page view into complete snapshots and their mutations, in time order. */
export function prepareDomReplay(events) {
  const snapshots = new Map();
  const mutations = [];
  for (const event of events) {
    if (event.kind === 'dom_snapshot') {
      const snapshot = snapshots.get(event.snapshot) ?? { id: event.snapshot, time: event.time, parts: new Array(event.parts), nodes: [], styles: [] };
      snapshot.time = Math.min(snapshot.time, event.time);
      snapshot.parts[event.part] = event;
      if (event.part === 0) Object.assign(snapshot, { viewport: event.viewport, scroll: event.scroll, origin: event.origin, html: event.html, truncated: !!event.truncated });
      snapshots.set(event.snapshot, snapshot);
    }
    if (event.kind === 'dom_mutations') mutations.push(event);
  }
  const complete = [...snapshots.values()].filter(snapshot => snapshot.parts.every(Boolean)).map(snapshot => {
    for (const part of snapshot.parts) {
      snapshot.nodes.push(...(part.nodes ?? []));
      snapshot.styles.push(...(part.styles ?? []));
    }
    delete snapshot.parts;
    return snapshot;
  }).sort((a, b) => a.time - b.time);
  const ids = new Set(complete.map(snapshot => snapshot.id));
  return { snapshots: complete, mutations: mutations.filter(event => ids.has(event.snapshot)).sort((a, b) => a.time - b.time) };
}

/** Creates one recorded node in `doc`. Placeholders become hatched boxes of the recorded size. */
export function createDomNode(doc, node, svg = false) {
  if (typeof node.text === 'string') return doc.createTextNode(node.text);
  let tag = String(node.tag);
  if (blockedTags.has(tag.toLowerCase()) && !(svg && tag.toLowerCase() === 'title')) tag = 'div';
  const inSvg = svg || tag === 'svg';
  const element = inSvg && svgTags.has(tag.toLowerCase()) ? doc.createElementNS(SVG, tag) : doc.createElement(tag);
  for (const [name, value] of Object.entries(node.attrs ?? {})) {
    if (!safeAttribute(name, value)) continue;
    try { element.setAttribute(name, value); } catch { /* invalid name for this document */ }
  }
  if (node.placeholder) {
    element.setAttribute('data-oculus-placeholder', node.placeholder);
    element.setAttribute('style', (element.getAttribute('style') ?? '') + ';display:inline-block;box-sizing:border-box;' +
      'width:' + node.width + 'px;height:' + node.height + 'px;background:repeating-linear-gradient(45deg,#eceff1 0 6px,#cfd8dc 6px 12px);');
  }
  if (typeof node.value === 'string' && 'value' in element) element.value = node.value;
  if (typeof node.checked === 'boolean' && 'checked' in element) element.checked = node.checked;
  return element;
}

/** Appends recorded nodes (document order, each after its parent) under `root`; parent 0 is `root`. */
export function insertDomNodes(doc, root, map, nodes, next) {
  nodes.forEach((node, index) => {
    const parent = node.parent === 0 ? root : map.get(node.parent);
    if (!parent) return;
    const created = createDomNode(doc, node, parent.namespaceURI === SVG);
    map.set(node.id, created);
    const before = index === 0 && next !== undefined ? map.get(next) : null;
    parent.insertBefore(created, before && before.parentNode === parent ? before : null);
  });
}

/** Applies one recorded change. Unknown IDs are ignored, which keeps a partially recorded page playable. */
export function applyDomMutation(doc, root, map, mutation) {
  const node = mutation.id === undefined ? undefined : map.get(mutation.id);
  switch (mutation.op) {
    case 'add': return insertDomNodes(doc, root, map, mutation.nodes, mutation.next);
    case 'remove': node?.remove(); map.delete(mutation.id); return;
    case 'attr':
      if (!node?.setAttribute) return;
      if (mutation.value === null) node.removeAttribute(mutation.name);
      else if (safeAttribute(mutation.name, mutation.value)) node.setAttribute(mutation.name, mutation.value);
      return;
    case 'text': if (node) node.data = mutation.text; return;
    case 'value':
      if (node && 'value' in node) node.value = mutation.value;
      if (node && typeof mutation.checked === 'boolean') node.checked = mutation.checked;
      return;
    case 'scroll': if (node) { node.scrollLeft = mutation.x; node.scrollTop = mutation.y; } return;
    case 'style': return appendStyles(doc, mutation.styles);
  }
}

function appendStyles(doc, styles) {
  for (const style of styles) {
    if (style.href) {
      if (!/^https?:\/\//i.test(style.href)) continue;
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = style.href;
      doc.head.append(link);
    } else if (typeof style.text === 'string') {
      const element = doc.createElement('style');
      element.append(doc.createTextNode(style.text));
      doc.head.append(element);
    }
  }
}

/**
 * The recorded page's CSS animations and transitions ran on the visitor's device; the frame shows their end state
 * instead of replaying them every time it is rebuilt.
 */
export const FREEZE_ANIMATIONS = '*,*::before,*::after{animation-duration:1ms!important;animation-delay:-1ms!important;' +
  'animation-iteration-count:1!important;transition:none!important;scroll-behavior:auto!important}';

/** Rebuilds the snapshot in `doc` (the sandboxed frame's document) and returns the ID map for mutations. */
export function buildDomSnapshot(doc, snapshot) {
  // Keep the Content Security Policy element; replace only previously rebuilt style sheets.
  for (const element of Array.from(doc.head.querySelectorAll('style, link'))) element.remove();
  appendStyles(doc, snapshot.styles);
  appendStyles(doc, [{ text: FREEZE_ANIMATIONS }]);
  for (const [name, value] of Object.entries(snapshot.html ?? {})) if (safeAttribute(name, value)) doc.documentElement.setAttribute(name, value);
  const root = doc.body;
  root.replaceChildren?.();
  const map = new Map();
  const [first] = snapshot.nodes;
  // A whole-body recording has one root `body` node: reuse the frame's body for it.
  if (snapshot.nodes.filter(node => node.parent === 0).length === 1 && first?.tag === 'body') {
    for (const [name, value] of Object.entries(first.attrs ?? {})) if (safeAttribute(name, value)) root.setAttribute(name, value);
    map.set(first.id, root);
    insertDomNodes(doc, root, map, snapshot.nodes.slice(1));
  } else insertDomNodes(doc, root, map, snapshot.nodes);
  return map;
}

/** The Content Security Policy of the replay frame: no scripts, and resources only from the recorded origin. */
export function replayPolicy(origin) {
  const source = /^https?:\/\/[a-z0-9.:[\]-]+$/i.test(origin ?? '') ? ' ' + origin : '';
  return "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'" + source + '; img-src data:' + source +
    '; font-src' + (source || " 'none'") + "; form-action 'none'";
}

/**
 * Plays DOM replay data in a sandboxed iframe (no `allow-scripts`; `allow-same-origin` only so the player can build
 * the document with DOM APIs). Seeking backwards rebuilds from the snapshot.
 */
export function domPlayer(frame) {
  let key = '';
  let snapshot;
  let map;
  let applied = 0;
  let ready = false;
  let pending;
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.addEventListener?.('load', () => { ready = true; if (pending) render(...pending); });

  function load(origin) {
    ready = false;
    key = origin ?? '';
    frame.srcdoc = '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="' +
      replayPolicy(origin).replace(/"/g, '&quot;') + '"></head><body></body></html>';
  }

  function render(dom, time, scroll) {
    // Before the first snapshot arrives (same view, a few ms later), show that snapshot.
    const current = latestAt(dom.snapshots, time) ?? dom.snapshots[0];
    if (!current) return false;
    if ((current.origin ?? '') !== key || !frame.contentDocument) {
      pending = [dom, time, scroll];
      snapshot = undefined;
      load(current.origin);
      return true;
    }
    if (!ready) { pending = [dom, time, scroll]; return true; }
    pending = undefined;
    const doc = frame.contentDocument;
    const changes = dom.mutations.filter(event => event.snapshot === current.id);
    // Compare by ID: the dashboard reloads events every few seconds, which creates new but identical objects.
    if (snapshot?.id !== current.id || time < applied) {
      snapshot = current;
      map = buildDomSnapshot(doc, current);
      // A playhead before the snapshot (the view's first milliseconds) must not count as seeking backwards later.
      applied = Math.min(current.time - 1, time);
    }
    for (const event of changes) {
      if (event.time <= applied || event.time > time) continue;
      for (const mutation of event.mutations) applyDomMutation(doc, doc.body, map, mutation);
    }
    applied = Math.max(applied, time);
    const viewport = current.viewport ?? { width: 1280, height: 720 };
    frame.width = viewport.width;
    frame.height = viewport.height;
    const position = scroll ?? current.scroll;
    if (position) frame.contentWindow?.scrollTo(position.x, position.y);
    return true;
  }

  return { render, viewport: dom => dom.snapshots[0]?.viewport };
}
