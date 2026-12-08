const { Oculus, createMoodReader, exampleRegistry } = window.OculusSDK;

const $ = id => document.getElementById(id);
// Mood telemetry needs both this option and `consent({ mood: true })` after the visitor agrees.
const oculus = new Oculus('/api', {
  events: exampleRegistry, lifecycle: true, focus: true, detailedTouch: true, performance: true, errors: true,
  queueMetrics: true, replay: true, mood: true,
  // Unannotated controls get derived IDs (marked source: 'auto'); annotations still win.
  autoCapture: true,
  // Masked DOM replay: text is starred except inside oculus-replay-unmask; form values are always masked.
  domReplay: true,
  // Predict clicks from cursor motion and report whether each prediction came true.
  clickIntent: true
  // On by default: idle (AFK after 60 s), dead and error clicks, rage and missed taps, pinch-zoom, form fields.
});
const relatedPage = location.pathname === '/demo/return';
const pageLabel = relatedPage ? 'related-page' : 'field-notes';
if (relatedPage) {
  $('route-link').href = '/';
  $('route-link').textContent = 'Open main page';
  $('route-copy').textContent = 'Returns are free within 30 days. Print the prepaid label from your order confirmation and drop the parcel at any post office.';
  setHeadline(['Returns', 'and', 'exchanges']);
  $('hero-lede').textContent = 'Changed your mind? Send unused notebooks back within 30 days for a full refund or a different cover.';
  document.title = 'Returns · Fieldnote Supply Co.';
}
function setHeadline(lines) {
  $('hero-title').replaceChildren(...lines.map(text => {
    const line = document.createElement('span');
    const inner = document.createElement('span');
    line.className = 'line';
    inner.textContent = text;
    line.append(inner);
    return line;
  }));
}

let recording = false;
let help;
let moodAllowed = false;
let cursor = null;

// ── Cookie consent ──
// Stored as { analytics, mood, time }. Necessary storage is always on and needs no choice.
const consentKey = 'fieldnote.consent.v1';
const banner = $('consent');
function readConsent() {
  try {
    const value = JSON.parse(localStorage.getItem(consentKey));
    if (value && typeof value.analytics === 'boolean' && typeof value.mood === 'boolean') return value;
  } catch { /* unreadable or blocked storage: ask again */ }
  return null;
}
function saveConsent(choices) {
  const value = { analytics: choices.analytics, mood: choices.mood, time: new Date().toISOString() };
  try { localStorage.setItem(consentKey, JSON.stringify(value)); } catch { /* the choice still applies to this page */ }
  return value;
}

/** Brings Oculus in line with the visitor's choices. Safe to call repeatedly. */
function applyConsent(choices) {
  const analytics = Boolean(choices?.analytics);
  const mood = Boolean(choices?.mood);
  if (analytics && !recording) {
    oculus.consent({ mood });
    oculus.start(pageLabel);
    oculus.trackEvent('release_view', { release: relatedPage ? 'current' : 'baseline' });
  } else if (!analytics && recording) {
    // Withdrawal: stop, drop the unsent queue and forget the pseudonymous IDs.
    oculus.reset();
  }
  recording = analytics;
  oculus.consent({ mood });
  setMoodReader(mood);
  setHelp(mood);
  renderRecording();
}

function openConsent({ focus = true } = {}) {
  const stored = readConsent();
  $('consent-analytics').checked = stored?.analytics ?? false;
  $('consent-mood').checked = stored?.mood ?? false;
  banner.hidden = false;
  if (focus) $('consent-title').focus({ preventScroll: true });
}
let consentOpener;
function closeConsent(choices) {
  applyConsent(saveConsent(choices));
  banner.hidden = true;
  (consentOpener ?? $('main')).focus({ preventScroll: true });
  consentOpener = undefined;
}
$('consent-accept').onclick = () => closeConsent({ analytics: true, mood: true });
$('consent-reject').onclick = () => closeConsent({ analytics: false, mood: false });
$('consent-form').onsubmit = event => {
  event.preventDefault();
  closeConsent({ analytics: $('consent-analytics').checked, mood: $('consent-mood').checked });
};
banner.addEventListener('keydown', event => {
  // Escape keeps the earlier choice; on a first visit a choice is required.
  if (event.key !== 'Escape' || !readConsent()) return;
  banner.hidden = true;
  consentOpener?.focus();
  consentOpener = undefined;
});
$('cookie-settings').onclick = event => {
  consentOpener = event.currentTarget;
  openConsent();
};

function renderRecording() {
  $('rec-indicator').classList.toggle('live', recording);
  $('rec-label').textContent = recording ? 'Rec on' : 'Rec off';
}

// ── Generated art: stacked ridgelines over a hard accent sun ──
function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function drawRidges(ctx, width, height, { lines, seed, sun, top, amplitude, strokeAlpha, lineWidth }) {
  const random = seeded(seed);
  ctx.fillStyle = '#0b0b0b';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#c8ff00';
  ctx.beginPath();
  ctx.arc(sun.x * width, sun.y * height, sun.r * Math.min(width, height), 0, Math.PI * 2);
  ctx.fill();
  const phases = Array.from({ length: 4 }, () => random() * Math.PI * 2);
  const step = (height * (1 - top)) / lines;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'miter';
  for (let line = 0; line < lines; line++) {
    const base = height * top + line * step;
    const lift = amplitude * height * (0.35 + line / lines);
    const peak = 0.25 + random() * 0.5;
    ctx.beginPath();
    ctx.moveTo(0, height + 2);
    for (let x = 0; x <= width + 6; x += 6) {
      const u = x / width;
      const envelope = Math.exp(-((u - peak) ** 2) / 0.05) + 0.35 * Math.exp(-((u - (1 - peak)) ** 2) / 0.02);
      const noise = Math.sin(u * 13 + phases[0] + line * 0.7) * 0.5 + Math.sin(u * 31 + phases[1] - line) * 0.25 +
        Math.sin(u * 71 + phases[2] + line * 1.9) * 0.12;
      ctx.lineTo(x, base - envelope * lift * (0.75 + noise * 0.5) - Math.abs(noise) * lift * 0.08);
    }
    ctx.lineTo(width + 6, height + 2);
    ctx.closePath();
    ctx.fillStyle = '#0b0b0b';
    ctx.fill();
    ctx.strokeStyle = 'rgba(239, 238, 232, ' + strokeAlpha + ')';
    ctx.stroke();
  }
}

// Product cover: a fixed bitmap, shared by the gallery and the dialog.
const art = document.createElement('canvas');
art.width = 800;
art.height = 560;
const artContext = art.getContext('2d');
drawRidges(artContext, 800, 560, {
  lines: 24, seed: 7, sun: { x: 0.68, y: 0.3, r: 0.13 }, top: 0.3, amplitude: 0.2, strokeAlpha: 0.9, lineWidth: 2
});
artContext.fillStyle = '#efeee8';
artContext.font = '600 15px ui-monospace, Menlo, monospace';
artContext.fillText('RIDGELINE — Nº 003', 28, 40);
artContext.fillText('48 PP / DOT-GRID', 28, 62);
artContext.strokeStyle = '#efeee8';
artContext.lineWidth = 2;
artContext.strokeRect(14, 14, 772, 532);
$('landscape').src = $('large-image').src = art.toDataURL();

// Hero: drawn at the element's size and device pixel ratio, redrawn when the box changes.
const heroCanvas = $('hero-art');
let heroSize = '';
function drawHero() {
  const box = heroCanvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(box.width * ratio));
  const height = Math.max(1, Math.round(box.height * ratio));
  if (width + 'x' + height === heroSize) return;
  heroSize = width + 'x' + height;
  heroCanvas.width = width;
  heroCanvas.height = height;
  const narrow = box.width < 700;
  drawRidges(heroCanvas.getContext('2d'), width, height, {
    lines: narrow ? 22 : 34, seed: 3, sun: { x: narrow ? 0.72 : 0.7, y: narrow ? 0.34 : 0.36, r: narrow ? 0.2 : 0.17 },
    top: narrow ? 0.4 : 0.34, amplitude: 0.22, strokeAlpha: 0.42, lineWidth: 1.4 * ratio
  });
}
drawHero();
let heroFrame;
new ResizeObserver(() => {
  cancelAnimationFrame(heroFrame);
  heroFrame = requestAnimationFrame(drawHero);
}).observe(heroCanvas);

$('open-image').onclick = () => {
  $('image-dialog').showModal();
  oculus.track('open', { kind: 'img', id: 'landscape' });
};
$('image-dialog').addEventListener('click', event => {
  // A click on the backdrop closes the preview.
  if (event.target === event.currentTarget) event.currentTarget.close();
});

$('account').onsubmit = event => {
  event.preventDefault();
  oculus.track('account_created', { kind: 'btn', id: 'create-account' });
  $('account-status').textContent = 'Account created for ' + $('alias').value + '.';
  event.currentTarget.reset();
  event.currentTarget.querySelector('button').disabled = true;
};

async function loadHistory(append = false) {
  $('history').disabled = $('more').disabled = true;
  try {
    const result = await oculus.history(append ? cursor : undefined);
    cursor = result.nextCursor;
    if (!append) $('sessions').replaceChildren();
    for (const session of result.sessions) {
      const row = document.createElement('li');
      row.textContent = new Date(session.firstSeen).toLocaleString() + ' · ' + session.eventCount + ' events';
      $('sessions').append(row);
    }
    $('more').hidden = !cursor;
    $('history-status').textContent = result.sessions.length ? '' : 'No sessions recorded yet.';
  } catch (error) {
    $('history-status').textContent = error.message;
  } finally {
    $('history').disabled = $('more').disabled = false;
  }
}
$('history').onclick = () => loadHistory();
$('more').onclick = () => loadHistory(true);

// Dot-grid sketch: purely visual feedback; Oculus captures the pointer events itself.
const pad = document.querySelector('.gesture-pad');
const sketch = pad.querySelector('.sketch');
let stroke;
pad.addEventListener('contextmenu', event => event.preventDefault());
pad.addEventListener('pointerdown', event => {
  const box = pad.getBoundingClientRect();
  sketch.setAttribute('viewBox', '0 0 ' + box.width + ' ' + box.height);
  stroke = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  sketch.append(stroke);
  while (sketch.children.length > 12) sketch.firstChild.remove();
  addPoint(event);
});
pad.addEventListener('pointermove', event => { if (stroke) addPoint(event); });
for (const type of ['pointerup', 'pointercancel', 'pointerleave']) pad.addEventListener(type, () => { stroke = undefined; });
function addPoint(event) {
  const box = pad.getBoundingClientRect();
  const points = stroke.getAttribute('points') ?? '';
  stroke.setAttribute('points', points + ' ' + Math.round(event.clientX - box.left) + ',' + Math.round(event.clientY - box.top));
}

for (const [id, name] of [['feedback-form', 'visitor_feedback'], ['support-form', 'support_request']]) {
  $(id).onsubmit = async event => {
    event.preventDefault();
    if (!recording) {
      $('feedback-status').textContent = 'Accept "Analytics recording" in Cookie settings before sending feedback.';
      return;
    }
    const fields = new FormData(event.currentTarget);
    oculus.trackEvent(name, name === 'support_request'
      ? { topic: fields.get('topic'), share_replay: fields.has('share') }
      : { reason: fields.get('reason') });
    $('feedback-status').textContent = await oculus.flush() ? 'Sent to the local demo.' : 'Saved in the current queue.';
  };
}

// ── Checkout with a mood-adaptive hint ──
// Pay stays disabled until the terms are accepted. With mood consent, a local reader scoped to the
// checkout sets data-mood / --mood on it; the CSS highlights the missing step (colour and outline only).
const checkout = $('checkout');
const terms = $('terms');
const pay = $('pay');
const chip = $('mood-chip');
const hintText = $('pay-hint-text');
const defaultHint = hintText.textContent;
let moodReader;
let moodNow = null;
terms.addEventListener('change', () => {
  pay.disabled = !terms.checked;
  checkout.classList.toggle('terms-ok', terms.checked);
  hintText.textContent = terms.checked ? 'Terms accepted. Ready to pay.' : defaultHint;
});
$('checkout-form').onsubmit = event => {
  event.preventDefault();
  if (!terms.checked) return;
  const order = 'FN-' + Math.floor(1000 + Math.random() * 9000);
  $('checkout-status').textContent = 'Order ' + order + ' placed. Demo only: nothing was charged.';
  pay.disabled = true;
  pay.textContent = 'Paid';
};
$('mood-preview').onclick = event => {
  const on = !checkout.classList.contains('preview');
  checkout.classList.toggle('preview', on);
  event.currentTarget.setAttribute('aria-pressed', String(on));
  showMood(on ? 'frustrated' : moodNow, on);
};

function setMoodReader(enabled) {
  moodAllowed = enabled;
  if (enabled && !moodReader) {
    moodReader = createMoodReader({
      scope: checkout,
      reactTo: ['frustrated', 'confused'],
      onReading: reading => {
        const mood = reading.mood === 'frustrated' || reading.mood === 'confused' ? reading.mood : null;
        if (mood === moodNow) return;
        moodNow = mood;
        showMood(mood);
      }
    });
    // Same weights as the tracker: the demo server's model when it serves one.
    oculus.connectMoodReader?.(moodReader);
    moodReader.start();
  } else if (!enabled && moodReader) {
    moodReader.stop();
    moodReader = undefined;
    moodNow = null;
  }
  showMood(moodNow);
}
/** Updates only on a change of state, so the chip does not churn the DOM every 250 ms. */
function showMood(mood, preview = checkout.classList.contains('preview')) {
  const state = preview ? 'frustrated' : !moodAllowed ? 'off' : mood ?? 'calm';
  chip.dataset.state = state;
  chip.textContent = preview ? 'Mood: frustrated (preview)' : state === 'off' ? 'Mood reader: off' : 'Mood: ' + state;
  if (!terms.checked) {
    hintText.textContent = state === 'frustrated' ? 'Pay is locked. Tick the terms box above to unlock it.'
      : state === 'confused' ? 'One step left: accept the terms above.' : defaultHint;
  }
}

// Apply the stored choice last, once every part of the page is wired up.
const storedConsent = readConsent();
if (storedConsent) applyConsent(storedConsent);
else {
  renderRecording();
  openConsent({ focus: false });
}
window.addEventListener('pageshow', event => {
  // Back/forward cache: another page may have changed the choice meanwhile.
  if (!event.persisted) return;
  const latest = readConsent();
  if (latest) applyConsent(latest);
});

// ── Help component (dist/oculus-help.js): contextual tips when the visitor seems stuck. Needs mood consent. ──
function setHelp(on) {
  // An optional addon that failed to load must not stop the store (or the consent flow) from working.
  if (!window.OculusHelp) return;
  if (on && !help) {
    help = window.OculusHelp.attachHelp({
      oculus,
      tips: {
        'btn/pay': 'Pay unlocks after you tick “I accept the terms” just above the button.',
        'form/signup': 'Use any email address: accounts in this demo stay on your computer.',
        'tag/gesture-pad': 'Draw with your finger or mouse inside the dotted area. Pinch and swipe work too.'
      },
      action: { label: 'Contact support', run: () => $('support-form').scrollIntoView({ block: 'center', behavior: 'smooth' }) },
      // Paying is where a stuck visitor wants to get; one trigger in five gets no offer, as a control group.
      goal: '[oculus-btn="pay"]',
      holdout: 0.2
    });
  } else if (!on && help) {
    help.destroy();
    help = undefined;
  }
}

// ── Oculus debug addon (dist/oculus-debug.js): panel, payload log and debug view, isolated in a shadow root ──
if (!window.OculusDebug) console.warn('Oculus debug addon not loaded: /dist/oculus-debug.js');
else window.OculusDebug.attachDebug({
  oculus,
  info: () => {
    const stored = readConsent();
    return {
      'Consent stored': stored
        ? 'analytics ' + (stored.analytics ? 'yes' : 'no') + ' · mood ' + (stored.mood ? 'yes' : 'no') + ' · ' + new Date(stored.time).toLocaleString()
        : 'no choice yet',
      'Consent key': 'localStorage ' + consentKey
    };
  },
  actions: [{ label: 'Open cookie settings', run: () => openConsent() }]
});
