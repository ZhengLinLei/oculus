import { actionLabel, domPlayer, drawPage, movementAnalysis, prepareDomReplay, preparePageReplay, replayAt } from './page-replay.js';

const pointKinds = new Set(['pointer', 'pointer_down', 'pointer_up', 'pointer_cancel', 'click']);
const colors = { mouse: '#1a73e8', touch: '#e8710a', pen: '#9334e6', unknown: '#5f6368' };
const LABEL_KEY = 'oculus.replay.labels';
const analytics = import('/mood-analytics.js').catch(() => null);
const moodColors = { frustrated: '#d93025', confused: '#f9ab00', lost: '#9334e6', away: '#9aa0a6', none: '#5f6368' };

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
  const markers = document.getElementById('replay-markers');
  const labelForm = document.getElementById('replay-label-form');
  const labelMood = document.getElementById('replay-label-mood');
  const labelStart = document.getElementById('replay-label-start');
  const labelEnd = document.getElementById('replay-label-end');
  const labelStatus = document.getElementById('replay-label-status');
  const labelList = document.getElementById('replay-label-list');
  const evaluation = document.getElementById('replay-evaluation');
  const groups = {
    Navigation: ['page_view', 'viewport_change'],
    Presence: ['lifecycle', 'idle'],
    Scroll: ['replay_scroll', 'scroll'],
    Actions: ['click', 'copy', 'paste'],
    Visibility: ['page_visible', 'section_visible'],
    Gestures: ['gesture', 'pointer_cancel'],
    Application: ['business', 'component', 'action_result', 'form_start', 'form_submit', 'account_created', 'open', 'help'],
    Forms: ['form_field'],
    Prediction: ['click_intent'],
    Touch: ['rage_tap', 'tap_miss', 'zoom'],
    Friction: ['form_abandon', 'hover_without_click', 'pointer_pause', 'rapid_reversal', 'dead_click', 'error_click', 'rage_tap', 'tap_miss'],
    Mood: ['mood']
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
  let domReplay;
  let domStage;
  let comparisonReplay;
  let compareEvents = [];
  let comparison = [];
  let notes = [];
  /** Human labels for every session, in event time: `{ sessionId, pageViewId, start, end, mood }`. */
  let labels = readLabels();
  let labelOpen;
  let initialView = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('view');

  function stop() {
    cancelAnimationFrame(frame);
    frame = undefined;
    play.textContent = 'Play';
  }

  /** The sandboxed frame and cursor overlay for DOM replay, created next to the canvas on first use. */
  function stage() {
    if (domStage) return domStage;
    const wrapper = document.createElement('div');
    wrapper.className = 'replay-dom';
    wrapper.style.cssText = 'position:relative;overflow:hidden;width:100%;background:#f1f3f4;border-radius:8px';
    const frame = document.createElement('iframe');
    frame.title = 'Recorded page (masked, scripts disabled)';
    frame.style.cssText = 'position:absolute;left:0;top:0;border:0;background:#fff;transform-origin:0 0;pointer-events:none';
    const cursor = document.createElement('div');
    cursor.style.cssText = 'position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;' +
      'background:#1a73e8;border:2px solid #fff;box-shadow:0 0 0 1px #1a73e8;pointer-events:none;display:none';
    const ring = document.createElement('div');
    ring.style.cssText = 'position:absolute;width:22px;height:22px;margin:-13px 0 0 -13px;border-radius:50%;' +
      'border:2px solid #d93025;pointer-events:none;display:none';
    wrapper.append(frame, cursor, ring);
    canvas.parentElement.insertBefore(wrapper, canvas);
    domStage = { wrapper, frame, cursor, ring, player: domPlayer(frame) };
    return domStage;
  }

  function drawDom(current) {
    const { wrapper, frame, cursor, ring, player } = stage();
    const { width, height } = canvas.getBoundingClientRect();
    wrapper.hidden = false;
    canvas.hidden = true;
    wrapper.style.height = Math.max(240, height || 420) + 'px';
    const time = pageReplay.first + elapsed;
    player.render(domReplay, time, current?.scroll);
    const viewport = player.viewport(domReplay) ?? { width: 1280, height: 720 };
    const box = wrapper.getBoundingClientRect();
    const scale = Math.min((box.width || width) / viewport.width, (box.height || height) / viewport.height);
    const left = ((box.width || width) - viewport.width * scale) / 2;
    const top = ((box.height || height) - viewport.height * scale) / 2;
    frame.style.transform = 'translate(' + left + 'px,' + top + 'px) scale(' + scale + ')';
    const place = (element, point) => {
      if (!point?.width || !point.height) { element.style.display = 'none'; return; }
      element.style.display = 'block';
      element.style.left = left + point.x * viewport.width / point.width * scale + 'px';
      element.style.top = top + point.y * viewport.height / point.height * scale + 'px';
    };
    const pointer = current?.pointer;
    place(cursor, pointer && (pointer.pointer !== 'touch' || time - pointer.time <= 400) ? pointer : undefined);
    const action = current?.action;
    place(ring, action?.kind === 'click' && action.activation !== 'other' && time - action.time <= 650 ? action : undefined);
  }

  function draw() {
    const current = pageReplay && replayAt(pageReplay, elapsed);
    const dom = mode?.value === 'dom' && domReplay?.snapshots.length;
    if (dom) drawDom(current);
    else if (domStage) {
      domStage.wrapper.hidden = true;
      canvas.hidden = false;
    }
    if (dom) { /* drawn in the frame */ } else if (mode?.value !== 'page' || !current?.layout || !drawPage(canvas, current)) {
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
    context.fillStyle = '#ffffff';
    context.fillRect(left, top, plotWidth, plotHeight);
    context.strokeStyle = '#dadce0';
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
      context.fillStyle = point.kind === 'click' ? '#202124' : color;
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
    if (!view) { renderMarkers(); return; }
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
    renderMarkers(view);
    nextFriction.disabled = !view.events.some(entry => groups.Friction.includes(entry.kind) && entry.time - view.first > elapsed);
  }

  /** A shaded stretch of the timeline: AFK (no input) or away (tab hidden or page left). */
  function segment(className, from, to, label) {
    const start = Math.max(0, from);
    const end = Math.min(duration, to);
    if (end <= start) return;
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'segment ' + className;
    element.style.left = (100 * start / duration) + '%';
    element.style.width = (100 * (end - start) / duration) + '%';
    element.title = label;
    element.setAttribute('aria-label', label);
    element.onclick = () => { seek(start); renderTracks(); };
    markers.append(element);
  }

  /** Flags at the start or end of the view: reloads, back/forward returns, leaving the page and coming back. */
  function flag(className, at, label) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'flag ' + className;
    element.style.left = (100 * Math.min(duration, Math.max(0, at)) / duration) + '%';
    element.title = label;
    element.setAttribute('aria-label', label);
    element.textContent = className === 'reload' ? '↻' : className === 'return' ? '↩' : className === 'leave' ? '⇥' : '•';
    element.onclick = () => { seek(at); renderTracks(); };
    markers.append(element);
  }

  function renderPresence(view) {
    let hiddenAt;
    for (const entry of view.events) {
      const at = entry.time - view.first;
      if (entry.kind === 'idle') segment('idle', at - entry.durationMs, at, actionLabel(entry));
      if (entry.kind === 'page_view' && (entry.navigation === 'reload' || entry.navigation === 'back_forward')) flag('reload', at, actionLabel(entry));
      if (entry.kind === 'lifecycle' && (entry.state === 'hidden' || entry.state === 'leave')) {
        hiddenAt ??= at;
        if (entry.state === 'leave') flag('leave', at, actionLabel(entry));
      }
      if (entry.kind === 'lifecycle' && (entry.state === 'visible' || entry.state === 'restored')) {
        const from = entry.awayMs !== undefined ? at - entry.awayMs : hiddenAt;
        // The first `visible` of a page view is the page opening, not a return.
        if (from !== undefined) {
          segment('away', from, at, actionLabel(entry));
          flag('return', at, actionLabel(entry));
        }
        hiddenAt = undefined;
      }
    }
    // Left and never came back in this view: shade to the end.
    if (hiddenAt !== undefined) segment('away', hiddenAt, duration, 'Away until the end of this view');
  }

  function renderMarkers(view) {
    if (!markers) return;
    markers.replaceChildren();
    if (!view || !duration) return;
    renderPresence(view);
    for (const label of labels.filter(label => label.pageViewId === selected)) {
      labelSegment(label.mood, label.start - view.first, label.end - view.first, 'Your label: ' + label.mood);
    }
    if (labelOpen) labelSegment(labelOpen.mood + ' open', labelOpen.at, Math.max(labelOpen.at + 1, elapsed), 'Label in progress: ' + labelOpen.mood);
    for (const entry of view.events) {
      const mood = entry.kind === 'mood';
      if (!mood && !groups.Friction.includes(entry.kind)) continue;
      const at = entry.time - view.first;
      if (at < 0 || at > duration) continue;
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.className = mood ? 'mood' : 'friction';
      marker.style.left = (100 * at / duration) + '%';
      marker.style.setProperty('--c', mood ? moodColors[entry.mood] ?? '#5f6368' : '#5f6368');
      const label = (at / 1000).toFixed(1) + ' s · ' + actionLabel(entry);
      marker.title = label;
      marker.setAttribute('aria-label', label);
      marker.onclick = () => { seek(at); renderTracks(); };
      markers.append(marker);
    }
  }

  function labelSegment(mood, from, to, text) {
    segment('label ' + mood, from, to, text);
    const element = markers.lastElementChild;
    if (element?.classList.contains('label')) element.style.setProperty('--c', moodColors[mood.split(' ')[0]] ?? '#5f6368');
  }

  function readLabels() {
    try {
      const stored = JSON.parse(localStorage.getItem(LABEL_KEY) ?? '[]');
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  }

  function saveLabels() {
    try { localStorage.setItem(LABEL_KEY, JSON.stringify(labels)); } catch { /* memory only */ }
  }

  function renderLabels(view) {
    if (!labelForm) return;
    labelForm.hidden = !view;
    labelEnd.disabled = !labelOpen;
    labelStart.textContent = labelOpen ? 'Restart at playhead' : 'Start at playhead';
    labelList.replaceChildren();
    for (const label of labels.filter(label => label.pageViewId === selected)) {
      const item = document.createElement('li');
      item.style.setProperty('--c', moodColors[label.mood] ?? '#5f6368');
      const swatch = document.createElement('i');
      const text = document.createElement('span');
      const from = (label.start - view.first) / 1000;
      text.textContent = label.mood + ' · ' + from.toFixed(1) + '–' + ((label.end - view.first) / 1000).toFixed(1) + ' s';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn-small secondary';
      remove.textContent = 'Remove';
      remove.onclick = () => {
        labels = labels.filter(other => other !== label);
        saveLabels();
        renderTracks();
        renderEvaluation();
      };
      item.append(swatch, text, remove);
      labelList.append(item);
    }
    renderEvaluation();
  }

  /** Precision and recall of recognized states against every label made in this browser, by threshold. */
  async function renderEvaluation() {
    if (!evaluation) return;
    const module = await analytics;
    const relevant = labels.filter(label => compareEvents.some(event => event.pageViewId === label.pageViewId));
    evaluation.hidden = !module || !relevant.length;
    if (evaluation.hidden) return;
    const result = module.moodEvaluation(compareEvents, relevant);
    document.getElementById('replay-evaluation-intro').textContent = result.views + ' labelled page view' + (result.views === 1 ? '' : 's') +
      ' · ' + ['frustrated', 'confused', 'lost', 'none'].map(mood => result.labels[mood] + ' ' + mood).join(', ') +
      '. Unlabelled time in a labelled view counts as none. Bold rows are the best threshold (F1) per state.';
    const table = document.getElementById('replay-evaluation-table');
    const head = document.createElement('tr');
    for (const text of ['Threshold', 'Frustrated P / R', 'Confused P / R', 'Lost P / R']) {
      const cell = document.createElement('th');
      cell.textContent = text;
      head.append(cell);
    }
    const percent = value => value === null ? '—' : Math.round(100 * value) + '%';
    const rows = result.sweep.map(row => {
      const line = document.createElement('tr');
      const cells = [row.threshold.toFixed(2), ...['frustrated', 'confused', 'lost'].map(mood => {
        const { precision, recall, tp, fp, fn } = row.moods[mood];
        return percent(precision) + ' / ' + percent(recall) + ' (' + tp + ' ✓ ' + fp + ' ✗ ' + fn + ' missed)';
      })];
      if (['frustrated', 'confused', 'lost'].some(mood => result.best[mood]?.threshold === row.threshold)) line.className = 'best';
      for (const text of cells) {
        const cell = document.createElement('td');
        cell.textContent = text;
        line.append(cell);
      }
      return line;
    });
    table.replaceChildren(head, ...rows);
    await renderModel(module, result);
  }

  /** The model the demo server serves, and the one the labels suggest. */
  async function renderModel(module, result) {
    const current = document.getElementById('replay-model-current');
    const box = document.getElementById('replay-model-suggestion');
    const publish = document.getElementById('replay-model-publish');
    const remove = document.getElementById('replay-model-remove');
    const minimum = document.getElementById('replay-model-min');
    if (!current || !module.suggestMoodModel) return;
    let served = null;
    try {
      served = (await (await fetch('/api/demo/mood-model')).json()).mood;
    } catch {
      current.textContent = 'This server does not publish mood models.';
      return;
    }
    current.textContent = served
      ? 'Serving ' + served.model + ': ' + JSON.stringify(served.weights)
      : 'No model served: the SDK uses the weights configured in the page, or the built-in defaults.';
    remove.disabled = !served;
    const suggestion = module.suggestMoodModel(result, served, { minLabels: Number(minimum.value) || 5 });
    const lines = [
      ...suggestion.changes.map(change => change.mood + ': best threshold ' + change.threshold.toFixed(2) + ' → scale ×' +
        change.factor + ' = ' + change.scale),
      ...suggestion.skipped.map(skip => skip.mood + ': unchanged (' + skip.reason + ')')
    ];
    const list = document.createElement('ul');
    list.className = 'replay-label-list';
    for (const line of lines) {
      const item = document.createElement('li');
      item.textContent = line;
      list.append(item);
    }
    box.replaceChildren(list);
    publish.disabled = !suggestion.changes.length;
    publish.onclick = async () => {
      const { changes, skipped, ...model } = suggestion;
      const response = await fetch('/api/demo/mood-model', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(model) });
      status.textContent = response.ok ? 'Published ' + model.model + '. New page views use it.' : 'The server refused the model.';
      renderEvaluation();
    };
    remove.onclick = async () => {
      await fetch('/api/demo/mood-model', { method: 'DELETE' });
      status.textContent = 'Removed the server model. New page views use the page weights.';
      renderEvaluation();
    };
    minimum.onchange = () => renderEvaluation();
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
    domReplay = view ? prepareDomReplay(view.events) : undefined;
    if (mode) {
      const hasLayout = !!pageReplay?.layouts.length;
      const hasDom = !!domReplay?.snapshots.length;
      let domOption = [...(mode.options ?? [])].find(option => option.value === 'dom');
      if (hasDom && !domOption) {
        domOption = new Option('DOM replay (masked)', 'dom');
        mode.add?.(domOption, 0);
      }
      if (domOption) domOption.disabled = !hasDom;
      const pageOption = [...(mode.options ?? [])].find(option => option.value === 'page');
      if (pageOption) pageOption.disabled = !hasLayout;
      const available = hasDom ? 'dom' : hasLayout ? 'page' : 'trajectory';
      if (changed || mode.value === 'dom' && !hasDom || mode.value === 'page' && !hasLayout) mode.value = available;
      mode.disabled = !hasLayout && !hasDom;
    }
    renderAnalysis(view);
    findComparison();
    renderBranches(viewId);
    if (changed) labelOpen = undefined;
    renderLabels(view);
    if (noteForm) {
      noteForm.hidden = !view;
      try { notes = JSON.parse(localStorage.getItem(noteKey()) ?? '[]'); } catch { notes = []; }
    }
    const lastMarker = tracks && view?.events.findLast(event =>
      event.kind === 'replay_layout' || event.kind === 'dom_mutations' || Object.values(groups).some(kinds => kinds.includes(event.kind)));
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
      : domReplay?.snapshots.length
        ? 'Masked DOM recording with scroll, cursor and actions.' + (domReplay.snapshots.some(snapshot => snapshot.truncated) ? ' The snapshot was truncated at the size limit.' : '')
      : pageReplay?.layouts.length
        ? 'Page layout, scroll, and actions are recorded for this view.'
        : points.length
        ? points.length + ' points · Mouse in blue, touch in orange, pen in purple, clicks in dark grey.'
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
  if (labelStart) labelStart.onclick = () => {
    if (!selected) return;
    labelOpen = { at: Math.round(elapsed), mood: labelMood.value };
    labelStatus.textContent = 'Labelling ' + labelOpen.mood + ' from ' + (labelOpen.at / 1000).toFixed(1) + ' s. Seek to where it ends.';
    renderLabels(views.get(selected));
    renderTracks();
  };
  if (labelMood) labelMood.onchange = () => { if (labelOpen) labelOpen.mood = labelMood.value; renderTracks(); };
  if (labelForm) labelForm.onsubmit = event => {
    event.preventDefault();
    const view = views.get(selected);
    if (!view || !labelOpen) return;
    const [from, to] = [labelOpen.at, Math.round(elapsed)].sort((a, b) => a - b);
    labels = [...labels, { sessionId: session, pageViewId: selected, start: view.first + from, end: view.first + Math.max(to, from + 250), mood: labelOpen.mood }];
    labelStatus.textContent = 'Labelled ' + labelOpen.mood + ' ' + (from / 1000).toFixed(1) + '–' + (to / 1000).toFixed(1) + ' s.';
    labelOpen = undefined;
    saveLabels();
    renderLabels(view);
    renderTracks();
  };
  const exportLabels = document.getElementById('replay-label-export');
  if (exportLabels) exportLabels.onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(labels, null, 2)], { type: 'application/json' }));
    link.download = 'oculus-mood-labels.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  new ResizeObserver(draw).observe(canvas);
  return { update };
}
