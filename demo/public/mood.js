import { mountShell, toast } from '/shell.js';

mountShell({ range: false });

const $ = id => document.getElementById(id);
const SDK = window.OculusSDK ?? {};
const stage = $('stage');
const checkout = $('checkout');
const hud = $('hud');
const hudSvg = $('hud-svg');
const hudTag = $('hud-tag');
const hudTarget = $('hud-target');
const fakeCursor = $('fake-cursor');
const moods = ['frustrated', 'confused', 'lost', 'away'];
const colors = { frustrated: '#d93025', confused: '#f9ab00', lost: '#9334e6', away: '#9aa0a6', reaction: '#202124' };
const INTERACTIVE = 'button, a[href], input, select, textarea, summary, label, [role="button"], [role="link"], [role="checkbox"], [tabindex]';
const WINDOW_MS = 30_000;
const started = performance.now();

// ───────── Stage content ─────────
const items = ['Ridgeline notebook', 'Dot-grid refill', 'Pencil, HB', 'Pencil, 2B', 'Elastic band', 'Pocket ruler', 'Cover sleeve', 'Index tabs',
  'Graph refill', 'Fine liner 0.3', 'Fine liner 0.5', 'Eraser', 'Sharpener', 'Pen loop', 'Sticker sheet', 'Map pocket', 'Twine bookmark',
  'Weatherproof pouch', 'Ruled refill', 'Blank refill', 'Archive box', 'Gift wrap', 'Gift card', 'Shipping insurance'];
const prices = [9.5, 4.25, 1.2, 1.2, .8, 2.9, 6, 1.75, 4.25, 2.4, 2.4, .95, 1.1, 2.2, 3.5, 3.9, 1.8, 11, 4.25, 4.25, 7.5, 2, 5, 2.04];
$('order-list').replaceChildren(...items.map((name, index) => {
  const row = document.createElement('li');
  row.innerHTML = '<span></span><span></span>';
  row.children[0].textContent = name;
  row.children[1].textContent = '$' + prices[index].toFixed(2);
  return row;
}));

const terms = $('terms');
const pay = $('pay');
terms.addEventListener('change', () => { pay.disabled = !terms.checked; });
for (const id of ['email', 'postal']) {
  const input = $(id);
  const wrap = input.closest('.mock-field');
  const check = () => {
    const invalid = !!input.value && !input.checkValidity();
    wrap.classList.toggle('invalid', invalid);
    input.setAttribute('aria-invalid', String(invalid));
  };
  input.addEventListener('blur', check);
  input.addEventListener('change', check);
  input.addEventListener('input', () => { if (input.checkValidity()) check(); });
}
checkout.addEventListener('submit', event => {
  event.preventDefault();
  let ok = true;
  for (const id of ['email', 'postal']) {
    const input = $(id);
    const invalid = !input.checkValidity();
    input.closest('.mock-field').classList.toggle('invalid', invalid);
    input.setAttribute('aria-invalid', String(invalid));
    ok &&= !invalid;
  }
  if (!ok) { $('pay-note').textContent = 'Fix the highlighted fields to continue.'; return; }
  pay.classList.add('done');
  pay.textContent = 'Paid $97.54';
  $('pay-note').textContent = 'Simulated payment complete.';
});
function resetStage() {
  checkout.reset();
  pay.disabled = true;
  pay.classList.remove('done');
  pay.textContent = 'Pay $97.54';
  $('pay-note').textContent = 'Payments on this stage are simulated.';
  for (const field of checkout.querySelectorAll('.mock-field')) field.classList.remove('invalid');
  for (const input of checkout.querySelectorAll('input')) input.removeAttribute('aria-invalid');
  for (const details of stage.querySelectorAll('details')) details.open = false;
  $('order-list').scrollTop = 0;
}
$('stage-reset').onclick = resetStage;

// ───────── Reader ─────────
let reading = null;
let lastMood = 'neutral';
const history = [];
const reader = SDK.createMoodReader ? SDK.createMoodReader({ scope: stage, stepMs: 250, onReading: onReading }) : null;
if (reader) {
  reader.start();
  // The lab has no tracker, so it asks the demo server for its model itself, as the SDK does on GET /version.
  fetch('/api/version').then(response => response.json()).then(answer => {
    if (answer.mood && reader.useModel?.(answer.mood)) $('reading-time').title = 'Weights: ' + answer.mood.model + ' (server)';
  }).catch(() => {});
} else {
  $('reader-notice').hidden = false;
  $('reading-time').textContent = 'No reader in this SDK build.';
}

const fmt = value => typeof value === 'number' && Number.isFinite(value) ? (value >= 1 ? value.toFixed(2) : value.toFixed(2).replace(/^0/, '')) : '.00';
const moodName = r => r?.mood ?? 'neutral';
const title = mood => mood[0].toUpperCase() + mood.slice(1);
const clock = ms => {
  const seconds = (ms - started) / 1000;
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + (seconds % 60).toFixed(1).padStart(4, '0');
};

function onReading(next) {
  reading = next;
  const now = performance.now();
  history.push({ at: now, reaction: next.reaction ?? 0, ...Object.fromEntries(moods.map(mood => [mood, next.scores?.[mood] ?? 0])) });
  while (history.length && now - history[0].at > WINDOW_MS) history.shift();
  const mood = moodName(next);
  if (mood !== lastMood) {
    logLine('<span class="mono time"></span><span class="grow"><span class="from"></span> → <span class="to"></span> <span class="note"></span></span>', row => {
      row.querySelector('.time').textContent = clock(now);
      row.querySelector('.from').textContent = lastMood;
      const to = row.querySelector('.to');
      to.textContent = mood;
      to.className = 'to mood-' + mood;
      row.querySelector('.note').textContent = [fmt(next.score), next.fastKind, next.target?.label].filter(Boolean).join(' · ');
    });
    lastMood = mood;
  }
  renderReading(next, mood);
  autoState(next, now);
}

function renderReading(next, mood) {
  $('reading-time').textContent = 'Updated ' + clock(performance.now()) + ' · every 250 ms';
  const moodEl = $('reading-mood');
  moodEl.textContent = title(mood);
  moodEl.className = 'reading-mood mood-' + mood;
  $('reading-score').textContent = (next.score ?? 0).toFixed(2);
  $('reading-reaction').textContent = (next.reaction ?? 0).toFixed(2);
  $('reading-fast').textContent = next.fastKind ? title(next.fastKind) : 'None';
  const chip = $('live-chip');
  chip.className = 'mood-chip mood-' + mood;
  chip.lastChild.textContent = title(mood) + (next.mood ? ' ' + (next.score ?? 0).toFixed(2) : '');
  const body = $('features');
  const entries = Object.entries(next.features ?? {});
  body.replaceChildren(...(entries.length ? entries.map(([key, value]) => {
    const row = document.createElement('tr');
    const name = document.createElement('td');
    name.textContent = key;
    const cell = document.createElement('td');
    cell.className = 'num';
    cell.textContent = typeof value === 'number' ? (Number.isInteger(value) ? value.toLocaleString() : value.toFixed(3)) : String(value);
    row.append(name, cell);
    return row;
  }) : [emptyRow('No features in this reading.')]));
  drawSpark();
}

function emptyRow(text) {
  const row = document.createElement('tr');
  const cell = row.insertCell();
  cell.colSpan = 2;
  cell.className = 'empty';
  cell.textContent = text;
  return row;
}
$('features').append(emptyRow('Move the pointer over the stage to start.'));

function logLine(html, fill) {
  const log = $('mood-log');
  log.querySelector('.placeholder')?.remove();
  const row = document.createElement('li');
  row.innerHTML = html;
  fill(row);
  log.prepend(row);
  while (log.children.length > 60) log.lastChild.remove();
}
function logNote(text) {
  logLine('<span class="mono time"></span><span class="grow note"></span>', row => {
    row.querySelector('.time').textContent = clock(performance.now());
    row.querySelector('.note').textContent = text;
  });
}
function clearLog() {
  const placeholder = document.createElement('li');
  placeholder.className = 'placeholder muted';
  placeholder.style.justifyContent = 'center';
  placeholder.textContent = 'Mood transitions will be listed here.';
  $('mood-log').replaceChildren(placeholder);
}
clearLog();
$('log-clear').onclick = clearLog;

// Sparkline
$('spark-legend').innerHTML = [['reaction', 'Reaction'], ['frustrated', 'F'], ['confused', 'C'], ['lost', 'L'], ['away', 'A']]
  .map(([key, label]) => '<span><i class="line" style="--c:' + colors[key] + '"></i>' + label + '</span>').join('');
function drawSpark() {
  const canvas = $('spark');
  const { width, height } = canvas.getBoundingClientRect();
  if (!width) return;
  const ratio = devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const pad = 6;
  context.strokeStyle = '#e8eaed';
  context.lineWidth = 1;
  for (const level of [.25, .5, .75]) {
    const y = pad + (height - 2 * pad) * (1 - level);
    context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke();
  }
  const now = performance.now();
  const x = at => width - (now - at) / WINDOW_MS * width;
  const y = value => pad + (height - 2 * pad) * (1 - Math.min(1, Math.max(0, value)));
  for (const key of ['away', 'lost', 'confused', 'frustrated', 'reaction']) {
    context.beginPath();
    history.forEach((point, index) => index ? context.lineTo(x(point.at), y(point[key])) : context.moveTo(x(point.at), y(point[key])));
    context.strokeStyle = colors[key];
    context.lineWidth = key === 'reaction' ? 2.25 : 1.5;
    context.globalAlpha = key === 'away' ? .6 : 1;
    context.stroke();
    context.globalAlpha = 1;
  }
}

// ───────── Adaptive UI state ─────────
const rank = { neutral: 0, confused: 1, frustrated: 2 };
let uiState = 'neutral';
let pinned = null;
let strongSince = 0;
function rawState(next) {
  if (next?.mood === 'frustrated') return 'frustrated';
  if (next?.mood === 'confused' || next?.mood === 'lost') return 'confused';
  return 'neutral';
}
function autoState(next, now) {
  const raw = rawState(next);
  if (rank[raw] >= rank[uiState]) { strongSince = now; if (raw !== uiState) setUi(raw); }
  else if (now - strongSince > 1500) setUi(raw);
  else applyUi();
}
function setUi(state) {
  uiState = state;
  applyUi();
}
function applyUi() {
  const effective = pinned ?? uiState;
  checkout.dataset.ui = effective;
  checkout.style.setProperty('--ui-intensity', pinned ? '1' : String(Math.max(.4, Math.min(1, reading?.reaction ?? 1))));
  for (const button of $('ui-state').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.state === effective));
  $('ui-auto').setAttribute('aria-pressed', String(!pinned));
  $('ui-caption').textContent = pinned
    ? 'Pinned to ' + pinned + '. Press 0 or select Auto to follow live readings.'
    : 'Following live readings. Press 1, 2 or 3 to pin a state, 0 for auto.';
}
function pin(state) {
  pinned = state;
  applyUi();
}
for (const button of $('ui-state').querySelectorAll('button')) button.onclick = () => pin(button.dataset.state);
$('ui-auto').onclick = () => pin(null);
document.addEventListener('keydown', event => {
  if (event.target instanceof Element && event.target.closest('input, textarea, select') || event.metaKey || event.ctrlKey || event.altKey) return;
  const map = { 1: 'neutral', 2: 'confused', 3: 'frustrated' };
  if (event.key in map) pin(map[event.key]);
  if (event.key === '0') pin(null);
});
applyUi();

// ───────── HUD overlay ─────────
const pointer = { x: 0, y: 0, inside: false, pressed: false };
let scripted = null;
function track(event) {
  if (scripted && event.isTrusted) return;
  const box = stage.getBoundingClientRect();
  pointer.x = event.clientX - box.left;
  pointer.y = event.clientY - box.top;
  pointer.inside = true;
}
stage.addEventListener('pointermove', track, true);
stage.addEventListener('pointerdown', event => { track(event); if (!(scripted && event.isTrusted)) pointer.pressed = true; }, true);
addEventListener('pointerup', event => { if (!(scripted && event.isTrusted)) pointer.pressed = false; }, true);
stage.addEventListener('pointerleave', event => { if (!(scripted && event.isTrusted)) pointer.inside = false; });

function labelOf(element) {
  const text = value => value?.replace(/\s+/g, ' ').trim() || '';
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName)) {
    return text(element.getAttribute('aria-label')) || text(element.labels?.[0]?.querySelector('span')?.textContent) ||
      text(element.labels?.[0]?.textContent) || text(element.placeholder) || element.type;
  }
  return text(element.getAttribute('aria-label')) || text(element.textContent) || element.tagName.toLowerCase();
}
function slug(text) {
  const value = text.toUpperCase().replace(/\s+/g, '-');
  return value.length > 26 ? value.slice(0, 25) + '…' : value;
}

function frame() {
  requestAnimationFrame(frame);
  hud.classList.toggle('on', pointer.inside);
  if (!pointer.inside) return;
  const box = stage.getBoundingClientRect();
  const { x, y } = pointer;
  const mood = reader ? moodName(reading) : 'neutral';
  hud.className = 'hud on mood-' + mood;

  const half = 22;
  const arm = 9;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const cx = x + sx * half;
    const cy = y + sy * half;
    return 'M' + cx + ' ' + (cy - sy * arm) + 'V' + cy + 'H' + (cx - sx * arm);
  }).join('');
  let svg = '<path class="bracket" d="' + corners + '"/>' +
    '<path class="cross" d="M' + (x - 8) + ' ' + y + 'H' + (x - 3) + 'M' + (x + 3) + ' ' + y + 'H' + (x + 8) +
    'M' + x + ' ' + (y - 8) + 'V' + (y - 3) + 'M' + x + ' ' + (y + 3) + 'V' + (y + 8) + '"/>';

  // Target under the pointer: hit-test so disabled controls are found too.
  const hit = document.elementFromPoint(box.left + x, box.top + y);
  const element = hit && stage.contains(hit) ? hit.closest(INTERACTIVE) : null;
  if (element && stage.contains(element) && element !== stage) {
    const rect = element.getBoundingClientRect();
    const r = { x: rect.left - box.left - 4, y: rect.top - box.top - 4, w: rect.width + 8, h: rect.height + 8 };
    const a = 7;
    svg += '<rect class="tbox" x="' + r.x + '" y="' + r.y + '" width="' + r.w + '" height="' + r.h + '" rx="2"/>';
    svg += '<path class="tbracket" d="' +
      'M' + r.x + ' ' + (r.y + a) + 'V' + r.y + 'H' + (r.x + a) +
      'M' + (r.x + r.w - a) + ' ' + r.y + 'H' + (r.x + r.w) + 'V' + (r.y + a) +
      'M' + (r.x + r.w) + ' ' + (r.y + r.h - a) + 'V' + (r.y + r.h) + 'H' + (r.x + r.w - a) +
      'M' + (r.x + a) + ' ' + (r.y + r.h) + 'H' + r.x + 'V' + (r.y + r.h - a) + '"/>';
    const nx = Math.min(r.x + r.w, Math.max(r.x, x));
    const ny = Math.min(r.y + r.h, Math.max(r.y, y));
    if (Math.hypot(nx - x, ny - y) > half) svg += '<path class="leader" d="M' + x + ' ' + y + 'L' + nx + ' ' + ny + '"/>';
    const flags = [];
    if (element.matches(':disabled')) flags.push('DISABLED');
    if (element.getAttribute('aria-invalid') === 'true' || element.closest('.invalid')) flags.push('INVALID');
    const box2 = element.matches('label') ? element.querySelector('input') : element;
    if (box2?.type === 'checkbox') flags.push(box2.checked ? 'CHECKED' : 'UNCHECKED');
    if (element.matches('summary')) flags.push(element.parentElement.open ? 'OPEN' : 'CLOSED');
    if (pointer.pressed) flags.push('PRESSED');
    const label = '▸ ' + element.tagName + '-' + slug(labelOf(element)) + (flags.length ? ' · ' + flags.join(' · ') : '');
    if (hudTarget.textContent !== label) hudTarget.textContent = label;
    // Prefer below the target so in-flow hints above it stay readable.
    const below = r.y + r.h + 24 < box.height;
    const tx = Math.min(Math.max(0, r.x), box.width - hudTarget.offsetWidth - 4);
    hudTarget.style.transform = 'translate(' + tx + 'px,' + (below ? r.y + r.h + 3 : r.y - 21) + 'px)';
  } else hudTarget.textContent = '';
  hudSvg.innerHTML = svg;

  const score = reading?.score ?? 0;
  $('hud-chip').textContent = reader ? mood.toUpperCase() + '-' + score.toFixed(2) : 'NO READER';
  $('hud-xy').textContent = 'X' + fmt(x / box.width).padStart(4, ' ') + ' Y' + fmt(y / box.height);
  const scores = reading?.scores ?? {};
  $('hud-scores').textContent = 'L ' + fmt(scores.lost) + ' C ' + fmt(scores.confused) + ' A ' + fmt(scores.away) +
    ' F ' + fmt(scores.frustrated) + ' I ' + fmt(reading?.reaction);
  const flip = x > box.width - 230;
  hudTag.classList.toggle('flip', flip);
  // The readout sits beside the bracket, vertically centred on the pointer, so text above and below stays readable.
  const tagHeight = hudTag.offsetHeight || 52;
  const tagY = Math.min(box.height - tagHeight - 2, Math.max(2, y - tagHeight / 2));
  hudTag.style.transform = flip
    ? 'translate(calc(' + (x - half - 8) + 'px - 100%),' + tagY + 'px)'
    : 'translate(' + (x + half + 8) + 'px,' + tagY + 'px)';
}
requestAnimationFrame(frame);
new ResizeObserver(drawSpark).observe($('spark'));

// ───────── Scenarios: scripted pointer traces dispatched as real events ─────────
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Stopped', 'AbortError')); }, { once: true });
});
const nextFrame = signal => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(new DOMException('Stopped', 'AbortError'));
  // rAF for smooth motion; the timer keeps traces running in throttled background tabs.
  let done = false;
  const settle = () => {
    if (done) return;
    done = true;
    if (signal.aborted) reject(new DOMException('Stopped', 'AbortError'));
    else resolve();
  };
  requestAnimationFrame(settle);
  setTimeout(settle, 34);
});
const ease = t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

function createDriver(signal) {
  const at = { x: 0, y: 0 };
  let buttons = 0;
  function hitAt(x, y) {
    const box = stage.getBoundingClientRect();
    const clientX = box.left + x;
    const clientY = box.top + y;
    let target = document.elementFromPoint(clientX, clientY);
    if (!target || !stage.contains(target)) target = stage;
    // Disabled controls swallow mouse events; deliver to the parent so listeners still see them.
    const disabled = target.closest(':disabled');
    return { clientX, clientY, target: disabled ? disabled.parentElement : target };
  }
  function emit(type, extra = {}) {
    const { clientX, clientY, target } = hitAt(at.x, at.y);
    const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX, clientY, screenX: clientX, screenY: clientY, buttons, button: 0, ...extra };
    const pointerType = { pointermove: 'mousemove', pointerdown: 'mousedown', pointerup: 'mouseup' }[type];
    target.dispatchEvent(new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true, width: 1, height: 1, pressure: buttons ? .5 : 0 }));
    if (pointerType) target.dispatchEvent(new MouseEvent(pointerType, init));
    return target;
  }
  function place() {
    fakeCursor.style.transform = 'translate(' + (at.x - 3) + 'px,' + (at.y - 2) + 'px)';
  }
  const driver = {
    get at() { return { ...at }; },
    center(element, fx = .5, fy = .5) {
      const box = stage.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      return { x: rect.left - box.left + rect.width * fx, y: rect.top - box.top + rect.height * fy };
    },
    jump(x, y) { at.x = x; at.y = y; place(); emit('pointermove'); },
    async path(fn, ms) {
      const begin = performance.now();
      for (;;) {
        await nextFrame(signal);
        const t = Math.min(1, (performance.now() - begin) / ms);
        const point = fn(t);
        at.x = point.x; at.y = point.y;
        place();
        emit('pointermove');
        if (t >= 1) break;
      }
    },
    async move(x, y, ms = 600, curve = ease) {
      const from = { ...at };
      const bend = (Math.random() - .5) * .25;
      await driver.path(t => {
        const k = curve(t);
        const nx = from.x + (x - from.x) * k;
        const ny = from.y + (y - from.y) * k;
        const arc = Math.sin(Math.PI * k) * bend;
        return { x: nx - (y - from.y) * arc, y: ny + (x - from.x) * arc };
      }, ms);
    },
    wait: ms => sleep(ms, signal),
    async click(hold = 60) {
      buttons = 1;
      fakeCursor.classList.add('press');
      const target = emit('pointerdown');
      const focusable = target.closest('input, textarea, select, button, summary, a[href]');
      if (focusable && !focusable.matches(':disabled')) focusable.focus({ preventScroll: true });
      await sleep(hold, signal);
      buttons = 0;
      emit('pointerup');
      fakeCursor.classList.remove('press');
      const { clientX, clientY, target: clickTarget } = hitAt(at.x, at.y);
      clickTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, clientX, clientY, button: 0, detail: 1 }));
    },
    async type(input, text) {
      for (const key of text) {
        input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        input.value += key;
        input.dispatchEvent(new InputEvent('input', { data: key, inputType: 'insertText', bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
        await sleep(55 + Math.random() * 60, signal);
      }
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    async scroll(element, dy, ms = 700) {
      const from = element.scrollTop;
      const begin = performance.now();
      for (;;) {
        await nextFrame(signal);
        const t = Math.min(1, (performance.now() - begin) / ms);
        const { clientX, clientY } = hitAt(at.x, at.y);
        element.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX, clientY, deltaY: dy / 12 }));
        element.scrollTop = from + dy * ease(t);
        if (t >= 1) break;
      }
    }
  };
  return driver;
}

const scenarios = {
  async rage(d) {
    const box = stage.getBoundingClientRect();
    d.jump(box.width * .18, box.height * .82);
    await d.wait(250);
    const target = d.center(pay);
    await d.move(target.x, target.y, 900);
    await d.wait(300);
    for (let round = 0; round < 2; round++) {
      for (let index = 0; index < 7; index++) {
        d.jump(target.x + (Math.random() - .5) * 8, target.y + (Math.random() - .5) * 6);
        await d.click(35);
        await d.wait(75 + Math.random() * 50);
      }
      await d.wait(450);
    }
    await d.wait(1800);
  },
  async shake(d) {
    const box = stage.getBoundingClientRect();
    d.jump(box.width * .3, box.height * .3);
    const target = d.center(pay);
    await d.move(target.x - 20, target.y - 50, 800);
    const origin = d.at;
    await d.path(t => ({
      x: origin.x + Math.sin(t * Math.PI * 2 * 9) * 70 * (1 - t * .3),
      y: origin.y + Math.sin(t * Math.PI * 2 * 4.5) * 10
    }), 2000);
    await d.wait(1800);
  },
  async orbit(d) {
    const box = stage.getBoundingClientRect();
    d.jump(box.width * .5, box.height * .12);
    const target = d.center(pay);
    const rx = 110;
    const ry = 56;
    await d.move(target.x + rx, target.y, 800);
    await d.path(t => ({
      x: target.x + Math.cos(t * Math.PI * 2 * 3) * rx,
      y: target.y + Math.sin(t * Math.PI * 2 * 3) * ry
    }), 3600);
    await d.wait(1800);
  },
  async wander(d) {
    const box = stage.getBoundingClientRect();
    const list = $('order-list');
    d.jump(box.width * .5, box.height * .5);
    const spots = [[.15, .2], [.7, .15], [.4, .55], [.85, .6], [.2, .75], [.6, .4]];
    for (const [fx, fy] of spots.slice(0, 3)) {
      await d.move(box.width * fx, box.height * fy, 1100 + Math.random() * 500);
      await d.wait(500 + Math.random() * 500);
    }
    const listPoint = d.center(list, .5, .5);
    await d.move(listPoint.x, listPoint.y, 900);
    await d.scroll(list, 260, 900);
    await d.wait(400);
    await d.scroll(list, -180, 700);
    await d.wait(300);
    await d.scroll(list, 320, 900);
    const summaries = [...stage.querySelectorAll('.faq summary')];
    for (const summary of summaries.slice(0, 2)) {
      const point = d.center(summary, .3, .5);
      await d.move(point.x, point.y, 800);
      await d.click();
      await d.wait(700);
      await d.click();
      await d.wait(300);
    }
    for (const [fx, fy] of spots.slice(3)) {
      await d.move(box.width * fx, box.height * fy, 1200 + Math.random() * 400);
      await d.wait(600 + Math.random() * 600);
    }
    await d.scroll(list, -400, 1000);
    await d.wait(1500);
  },
  async calm(d) {
    resetStage();
    const box = stage.getBoundingClientRect();
    d.jump(box.width * .55, box.height * .1);
    const email = d.center($('email'), .3);
    await d.move(email.x, email.y, 800);
    await d.click();
    await d.type($('email'), 'ana@example.com');
    const postal = d.center($('postal'), .3);
    await d.move(postal.x, postal.y, 600);
    $('email').blur();
    await d.click();
    await d.type($('postal'), '94110');
    const box2 = d.center(terms);
    await d.move(box2.x, box2.y, 700);
    $('postal').blur();
    await d.wait(200);
    await d.click();
    await d.wait(400);
    const target = d.center(pay);
    await d.move(target.x, target.y, 600);
    await d.wait(250);
    await d.click();
    await d.wait(1600);
  }
};

let controller = null;
async function runScenario(name, button) {
  controller?.abort();
  const own = new AbortController();
  controller = own;
  scripted = name;
  stage.classList.add('scripted');
  fakeCursor.hidden = false;
  pointer.inside = true;
  pointer.pressed = false;
  for (const chip of document.querySelectorAll('[data-scenario]')) chip.classList.toggle('running', chip === button);
  $('scenario-stop').disabled = false;
  $('scenario-caption').textContent = 'Running “' + button.textContent.trim() + '”. Move your own pointer off the stage to watch, or select Stop.';
  logNote('Scenario started: ' + button.textContent.trim());
  try {
    await scenarios[name](createDriver(own.signal));
    logNote('Scenario finished: ' + button.textContent.trim());
  } catch (error) {
    if (error.name !== 'AbortError') { console.error(error); toast('Scenario failed: ' + error.message); }
    else logNote('Scenario stopped');
  } finally {
    if (controller === own) {
      controller = null;
      scripted = null;
      stage.classList.remove('scripted');
      fakeCursor.hidden = true;
      fakeCursor.classList.remove('press');
      pointer.pressed = false;
      pointer.inside = false;
      for (const chip of document.querySelectorAll('[data-scenario]')) chip.classList.remove('running');
      $('scenario-stop').disabled = true;
      $('scenario-caption').textContent = 'Replays a scripted pointer trace on the stage with real pointer, mouse, click and scroll events.';
    }
  }
}
for (const button of document.querySelectorAll('[data-scenario]')) button.onclick = () => runScenario(button.dataset.scenario, button);
$('scenario-stop').onclick = () => controller?.abort();

// ───────── Telemetry ─────────
let telemetry = null;
let sent = 0;
$('telemetry').onchange = event => {
  const on = event.currentTarget.checked;
  const status = $('telemetry-status');
  if (!SDK.Oculus) { status.textContent = 'SDK unavailable'; event.currentTarget.checked = false; return; }
  try {
    if (on) {
      telemetry ??= new SDK.Oculus('/api', {
        mood: { scope: stage, stepMs: 250 },
        inspectBatch: body => {
          try { sent += JSON.parse(body).events.filter(item => item.kind === 'mood').length; } catch {}
          status.textContent = 'On · ' + sent + ' mood events sent';
        }
      });
      telemetry.start('mood-lab');
      telemetry.consent?.({ mood: true });
      status.className = 'badge green';
      status.textContent = 'On · ' + sent + ' mood events sent';
      toast('Mood readings are sent to the local demo server.');
    } else {
      telemetry?.consent?.({ mood: false });
      telemetry?.stop();
      status.className = 'badge';
      status.textContent = 'Off';
    }
  } catch (error) {
    status.className = 'badge red';
    status.textContent = 'Error';
    toast('Could not start telemetry: ' + error.message);
    event.currentTarget.checked = false;
  }
};
