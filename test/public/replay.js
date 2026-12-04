import { actionLabel, drawPage, movementAnalysis, preparePageReplay, replayAt } from './page-replay.js';

const pointKinds = new Set(['pointer', 'pointer_down', 'pointer_up', 'pointer_cancel', 'click']);
const colors = { mouse: '#9af4d1', touch: '#fac082', pen: '#c9a9ff', unknown: '#e5e9f4' };

export function replayBranches(events, page) {
  const groups = new Map();
  for (const event of events) {
    if (event.kind !== 'page_view') continue;
    const key = JSON.stringify([event.visitorId, event.sessionId]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  const sources = new Map();
  const destinations = new Map();
  const add = (counter, label) => counter.set(label, (counter.get(label) ?? 0) + 1);
  for (const views of groups.values()) {
    views.sort((a, b) => a.time - b.time);
    for (let index = 0; index < views.length; index++) {
      if (views[index].page !== page) continue;
      if (index > 0) add(sources, views[index - 1].page);
      if (index + 1 < views.length) add(destinations, views[index + 1].page);
    }
  }
  const sorted = counter => [...counter].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { sources: sorted(sources), destinations: sorted(destinations) };
}

export function sessionReplay() {
  const canvas = document.getElementById('replay-chart');
  const context = canvas.getContext('2d');
  const page = document.getElementById('replay-page');
  const play = document.getElementById('replay-play');
  const timeline = document.getElementById('replay-time');
  const clock = document.getElementById('replay-clock');
  const status = document.getElementById('replay-status');
  const mode = document.getElementById('replay-mode');
  const second = document.getElementById('replay-second');
  const jumps = document.querySelectorAll?.('[data-replay-jump]') ?? [];
  const currentAction = document.getElementById('replay-action');
  const analysis = document.getElementById('replay-analysis');
  const speed = document.getElementById('replay-speed');
  const search = document.getElementById('replay-search');
  const nextFriction = document.getElementById('replay-friction');
  const link = document.getElementById('replay-link');
  const tracks = document.getElementById('replay-tracks');
  const compare = document.getElementById('replay-compare');
  const navigation = document.getElementById('replay-navigation');
  const branches = document.getElementById('replay-branches');
  const compareLabel = document.getElementById('replay-compare-label');
  const secondary = document.getElementById('replay-secondary');
  const noteForm = document.getElementById('replay-note-form');
  const noteField = document.getElementById('replay-note');
  const groups = {
    Navigation: ['page_view', 'lifecycle', 'viewport_change'],
    Scroll: ['replay_scroll', 'scroll'],
    Actions: ['click', 'copy', 'paste'],
    Visibility: ['page_visible', 'section_visible'],
    Gestures: ['gesture', 'pointer_cancel'],
    Application: ['business', 'component', 'action_result', 'form_start', 'form_submit', 'account_created', 'open'],
    Friction: ['form_abandon', 'hover_without_click', 'pointer_pause', 'rapid_reversal']
  };

  let session = '';
  let selected = '';
  let views = new Map();
  let points = [];
  let duration = 0;
  let elapsed = 0;
  let frame;
  let started;
  let viewport;
  let pageReplay;
  let comparisonReplay;
  let compareEvents = [];
  let comparison = [];
  let notes = [];
  let initialView = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('view');

  function stop() {
    cancelAnimationFrame(frame);
    frame = undefined;
    play.textContent = 'Play';
  }

  function draw() {
    const current = pageReplay && replayAt(pageReplay, elapsed);
    if (mode?.value !== 'page' || !current?.layout || !drawPage(canvas, current)) {
      drawPlot(canvas, context, viewport, points);
    }
    if (secondary && !secondary.hidden) {
      const other = comparisonReplay && replayAt(comparisonReplay, elapsed);
      if (mode?.value !== 'page' || !other?.layout || !drawPage(secondary, other)) {
        drawPlot(secondary, secondary.getContext('2d'), comparison[0], comparison);
      }
    }
    if (currentAction) {
      const entry = current?.action;
      currentAction.textContent = entry ? ((entry.time - pageReplay.first) / 1000).toFixed(2) + ' s · ' + actionLabel(entry)
        : 'No action at this position yet.';
    }
  }

  function drawPlot(canvas, context, viewport, points) {
    const { width, height } = canvas.getBoundingClientRect();
    const pixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    if (!viewport) return;

    const scale = Math.min(Math.max(0, width - 32) / viewport.width, Math.max(0, height - 32) / viewport.height);
    const plotWidth = viewport.width * scale;
    const plotHeight = viewport.height * scale;
    const left = (width - plotWidth) / 2;
    const top = (height - plotHeight) / 2;
    context.fillStyle = '#182a42';
    context.fillRect(left, top, plotWidth, plotHeight);
    context.strokeStyle = '#304666';
    context.strokeRect(left, top, plotWidth, plotHeight);
    context.save();
    context.beginPath();
    context.rect(left, top, plotWidth, plotHeight);
    context.clip();
    context.lineWidth = 2;

    let previous;
    for (const point of points) {
      if (point.at > elapsed) break;
      const x = left + point.x / point.width * plotWidth;
      const y = top + point.y / point.height * plotHeight;
      const color = colors[point.pointer] ?? colors.unknown;
      if (previous && point.pointer === previous.pointer && point.at - previous.at <= 500 &&
          !['pointer_up', 'pointer_cancel', 'click'].includes(previous.kind) &&
          point.kind !== 'pointer_down') {
        context.beginPath();
        context.moveTo(previous.canvasX, previous.canvasY);
        context.lineTo(x, y);
        context.strokeStyle = color;
        context.stroke();
      }
      context.beginPath();
      context.arc(x, y, point.kind === 'click' ? 5 : 2, 0, Math.PI * 2);
      context.fillStyle = point.kind === 'click' ? '#fff' : color;
      context.fill();
      previous = { ...point, canvasX: x, canvasY: y };
    }
    context.restore();
  }

  function render() {
    timeline.value = String(Math.round(elapsed));
    if (second && document.activeElement !== second) second.value = (elapsed / 1000).toFixed(2);
    clock.value = (elapsed / 1000).toFixed(1) + ' s / ' + (duration / 1000).toFixed(1) + ' s';
    draw();
  }

  function seek(at) {
    stop();
    elapsed = Math.min(duration, Math.max(0, at));
    render();
  }

  function renderTracks() {
    if (!tracks) return;
    tracks.replaceChildren();
    const view = views.get(selected);
    if (!view) return;
    const term = search.value.toLowerCase();
    for (const [label, kinds] of Object.entries(groups)) {
      const events = view.events.filter(event => kinds.includes(event.kind) &&
        !(event.kind === 'scroll' && pageReplay?.layouts.length) &&
        (event.kind + ' ' + (event.name ?? '') + ' ' + (event.target?.id ?? '')).toLowerCase().includes(term));
      if (!events.length) continue;
      const group = document.createElement('details');
      const heading = document.createElement('summary');
      heading.textContent = label + ' (' + events.length + ')';
      group.open = !!term;
      group.append(heading);
      for (const entry of events.slice(-100)) {
        const button = document.createElement('button');
        const at = entry.time - view.first;
        button.textContent = (at / 1000).toFixed(2) + ' s · ' + actionLabel(entry);
        button.onclick = () => seek(at);
        group.append(button);
      }
      tracks.append(group);
    }
    if (notes.length) {
      const group = document.createElement('details');
      const heading = document.createElement('summary');
      heading.textContent = 'Local notes (' + notes.length + ')';
      group.append(heading);
      for (const note of notes.filter(note => note.text.toLowerCase().includes(term))) {
        const button = document.createElement('button');
        button.textContent = (note.at / 1000).toFixed(1) + ' s · ' + note.text;
        button.onclick = () => seek(note.at);
        group.append(button);
      }
      tracks.append(group);
    }
    nextFriction.disabled = !view.events.some(entry => groups.Friction.includes(entry.kind) && entry.time - view.first > elapsed);
  }

  const noteKey = () => 'oculus.replay.notes:' + session + ':' + selected;

  function findComparison() {
    if (!compare) return;
    const base = views.get(selected);
    const alternatives = compareEvents.filter(event => event.sessionId === compare.value).sort((a, b) => a.time - b.time);
    const first = alternatives.find(event => event.page === base?.page) ?? alternatives[0];
    const relevant = first ? alternatives.filter(event => event.pageViewId === first.pageViewId) : [];
    comparison = relevant.filter(event => pointKinds.has(event.kind) && event.width && event.height && event.activation !== 'other')
      .map(event => ({ ...event, at: event.time - first.time }));
    comparisonReplay = first ? preparePageReplay(relevant, first.time) : undefined;
    secondary.hidden = !comparison.length && !comparisonReplay?.layouts.length;
  }

  function renderBranches(viewId) {
    if (!branches) return;
    const view = views.get(viewId);
    navigation.hidden = !view;
    branches.replaceChildren();
    if (!view) return;
    const transitions = replayBranches(compareEvents, view.page);
    const order = [...views.entries()].sort((a, b) => a[1].first - b[1].first);
    const current = order.findIndex(([id]) => id === viewId);
    for (const [label, rows, nearby] of [
      ['Arrivals from', transitions.sources, order[current - 1]],
      ['Departures to', transitions.destinations, order[current + 1]]
    ]) {
      const area = document.createElement('section');
      const heading = document.createElement('h4');
      const list = document.createElement('ul');
      heading.textContent = label;
      area.append(heading, list);
      for (const [route, count] of rows.slice(0, 8)) {
        const item = document.createElement('li');
        item.textContent = route + ' · ' + count;
        list.append(item);
      }
      if (!rows.length) {
        const item = document.createElement('li');
        item.textContent = 'No transitions observed.';
        list.append(item);
      }
      if (nearby) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.textContent = 'Replay ' + nearby[1].page + ' in this session';
        button.onclick = () => { page.value = nearby[0]; load(nearby[0]); };
        area.append(button);
      }
      branches.append(area);
    }
  }

  function renderAnalysis(view) {
    if (!analysis) return;
    analysis.replaceChildren();
    if (!view) return;
    const { rows, pauses, reversals } = movementAnalysis(view.events);
    const heading = document.createElement('h3');
    heading.textContent = 'Movement and decision signals';
    const intro = document.createElement('p');
    intro.textContent = pauses + ' pointer pauses · ' + reversals + ' rapid direction changes. Percentages describe recorded behavior.';
    const list = document.createElement('dl');
    list.className = 'metrics';
    for (const { label, percent, matching, observed } of rows) {
      const item = document.createElement('div');
      const name = document.createElement('dt');
      name.textContent = label;
      const value = document.createElement('dd');
      value.textContent = percent === null ? '—' : percent + '%';
      const sample = document.createElement('small');
      sample.textContent = matching + ' / ' + observed + ' observed';
      item.append(name, value, sample);
      list.append(item);
    }
    analysis.append(heading, intro, list);
  }

  function load(viewId) {
    const changed = selected !== viewId;
    selected = viewId;
    const view = views.get(viewId);
    points = (view?.points ?? []).slice().sort((a, b) => a.time - b.time)
      .map(event => ({ ...event, at: event.time - view.first }));
    viewport = points[0];
    pageReplay = view ? preparePageReplay(view.events, view.first) : undefined;
    if (mode) {
      const hasLayout = !!pageReplay?.layouts.length;
      mode.options[0].disabled = !hasLayout;
      if (changed || !hasLayout) mode.value = hasLayout ? 'page' : 'trajectory';
      mode.disabled = !hasLayout;
    }
    renderAnalysis(view);
    findComparison();
    renderBranches(viewId);
    if (noteForm) {
      noteForm.hidden = !view;
      try { notes = JSON.parse(localStorage.getItem(noteKey()) ?? '[]'); } catch { notes = []; }
    }
    const lastMarker = tracks && view?.events.findLast(event =>
      event.kind === 'replay_layout' || Object.values(groups).some(kinds => kinds.includes(event.kind)));
    duration = Math.max(points.at(-1)?.at ?? 0, comparison.at(-1)?.at ?? 0, comparisonReplay?.actions.length ? comparisonReplay.actions.at(-1).time - comparisonReplay.first : 0, lastMarker ? lastMarker.time - view.first : 0);
    timeline.max = String(duration);
    play.disabled = timeline.disabled = duration === 0;
    for (const jump of jumps) jump.disabled = duration === 0;
    if (second) {
      second.max = (duration / 1000).toFixed(3);
      second.disabled = duration === 0;
    }
    if (changed) {
      stop();
      elapsed = 0;
    }
    elapsed = Math.min(elapsed, duration);
    if (link) link.disabled = !session;
    status.textContent = !session
      ? 'Select a session to play its recorded pointer movements.'
      : pageReplay?.layouts.length
        ? 'Page layout, scroll, and actions are recorded for this view.'
        : points.length
        ? points.length + ' points · Mouse in green, touch in orange, pen in purple, clicks in white.'
        : 'No pointer events for this page view.';
    render();
    renderTracks();
  }

  function update(sessionId, events, reference = events) {
    if (session !== sessionId) {
      selected = '';
      elapsed = 0;
      stop();
    }
    session = sessionId;
    compareEvents = reference;
    if (compare) {
      const current = compare.value;
      const candidates = [...new Set(reference.filter(event => event.sessionId !== session && pointKinds.has(event.kind)).map(event => event.sessionId))];
      compare.replaceChildren(new Option('No comparison', ''), ...candidates.map(id => new Option(id.slice(0, 12), id)));
      if (candidates.includes(current)) compare.value = current;
      compareLabel.hidden = !session || !candidates.length;
      if (!session) compare.value = '';
    }
    views = new Map();
    if (session) {
      for (const event of events) {
        const view = views.get(event.pageViewId) ?? { page: event.page, first: event.time, points: [], events: [] };
        view.events.push(event);
        view.first = Math.min(view.first, event.time);
        if (pointKinds.has(event.kind) && event.width && event.height &&
            !(event.kind === 'click' && event.activation === 'other')) view.points.push(event);
        views.set(event.pageViewId, view);
      }
    }
    for (const view of views.values()) view.events.sort((a, b) => a.time - b.time);
    page.replaceChildren(...[...views].map(([id, view]) => new Option(
      view.page + ' · ' + new Date(view.first).toLocaleTimeString(), id
    )));
    page.disabled = !views.size;
    if (initialView && views.has(initialView)) {
      page.value = initialView;
      initialView = null;
    } else page.value = views.has(selected) ? selected : (views.keys().next().value ?? '');
    load(page.value);
  }

  function advance(now) {
    elapsed = Math.min((now - started) * Number(speed?.value ?? 1), duration);
    render();
    if (elapsed < duration) frame = requestAnimationFrame(advance);
    else { stop(); renderTracks(); }
  }

  play.onclick = () => {
    if (frame !== undefined) return stop();
    if (elapsed >= duration) elapsed = 0;
    started = performance.now() - elapsed / Number(speed?.value ?? 1);
    play.textContent = 'Pause';
    frame = requestAnimationFrame(advance);
  };
  timeline.oninput = () => { seek(timeline.valueAsNumber); renderTracks(); };
  if (speed) speed.onchange = stop;
  if (mode) mode.onchange = draw;
  if (second) {
    const goToSecond = () => {
      if (!Number.isFinite(second.valueAsNumber)) return;
      seek(second.valueAsNumber * 1000);
      second.value = (elapsed / 1000).toFixed(2);
      renderTracks();
    };
    second.onchange = goToSecond;
    second.onkeydown = event => { if (event.key === 'Enter') goToSecond(); };
  }
  for (const button of jumps) {
    button.onclick = () => { seek(elapsed + Number(button.dataset.replayJump)); renderTracks(); };
  }
  if (search) search.oninput = renderTracks;
  if (nextFriction) nextFriction.onclick = () => {
    const view = views.get(selected);
    const entry = view?.events.find(event => groups.Friction.includes(event.kind) && event.time - view.first > elapsed);
    if (entry) seek(entry.time - view.first);
    renderTracks();
  };
  if (link) link.onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.origin + location.pathname + '?session=' + encodeURIComponent(session));
      status.textContent = 'Replay link copied.';
    } catch {
      status.textContent = 'Clipboard unavailable.';
    }
  };
  page.onchange = () => load(page.value);
  if (compare) compare.onchange = () => { stop(); load(selected); };
  if (noteForm) noteForm.onsubmit = event => {
    event.preventDefault();
    const text = noteField.value.trim();
    if (!selected || !text) return;
    notes = [...notes, { at: Math.round(elapsed), text }].slice(-30);
    localStorage.setItem(noteKey(), JSON.stringify(notes));
    noteField.value = '';
    renderTracks();
  };
  new ResizeObserver(draw).observe(canvas);
  return { update };
}
