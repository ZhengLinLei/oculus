// The debug view: a canvas overlay and HUD that show what Oculus "sees" in real time. Cursor trail and
// velocity, predicted position and stopping point, click probability for nearby controls, the live mood
// reading and technical data. Everything runs locally; nothing here is sent anywhere.
import { clickProbabilities, inspectAutoTargets, kinematics, predictPoint, predictionTracker } from '../index.js';
import type { ClickPrediction, Motion, MoodReading } from '../index.js';

const INTERACTIVE = 'a[href], button, input:not([type=hidden]), select, textarea, summary, label[for], [role=button], ' +
  '[role=link], [role=tab], [role=checkbox], [tabindex]:not([tabindex="-1"])';
const TRAIL_MS = 1200;
const KINDS = ['btn', 'a', 'form', 'section', 'tag', 'img', 'header'];
const ACCENT = '#c8ff00';
export const MOOD_COLORS: Record<string, string> = { frustrated: '#ff4d4f', confused: '#ffb000', lost: '#a970ff', away: '#8e9094' };

const pct = (value: number) => Math.round(value * 100) + '%';
const fixed = (value: number, digits = 2) => (value < 0 ? '-' : '') + Math.abs(value).toFixed(digits).replace(/^0(?=\.)/, '');
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => '&#' + char.charCodeAt(0) + ';');

type AutoInfo = { target: { id: string }; via: string };

function oculusLabel(element: Element, auto: Map<Element, AutoInfo>) {
  for (const kind of KINDS) {
    const id = element.getAttribute('oculus-' + kind);
    if (id) return { label: (kind + '.' + id).toUpperCase(), source: 'annotation' };
  }
  const derived = auto.get(element);
  if (derived) return { label: derived.target.id.toUpperCase(), source: 'auto · ' + derived.via };
  const name = element.getAttribute('aria-label') || element.id || element.tagName.toLowerCase();
  return { label: (element.tagName + '-' + name).toUpperCase().slice(0, 40), source: 'unlabeled' };
}

export interface ViewStats {
  recording: boolean;
  batches: number;
  events: number;
  lastKinds: string[];
}

export interface DebugView {
  enable(): void;
  disable(): void;
  readonly enabled: boolean;
}

/** The visitor's click prediction record, from `Oculus.intentAccuracy()`. */
export interface VisitorAccuracy { accuracy: number; mean: number; n: number; adjust(probability: number): number }

export function createDebugView(root: ShadowRoot | HTMLElement, { stats, mood, accuracy = () => null }: {
  stats: () => ViewStats;
  /** Latest local mood reading; the panel owns the reader. */
  mood: () => MoodReading | null;
  /** This visitor's prediction record, to show probabilities fitted to them. */
  accuracy?: () => VisitorAccuracy | null;
}): DebugView {
  let enabled = false;
  let controller: AbortController | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let context: CanvasRenderingContext2D | null = null;
  let hud: HTMLElement | undefined;
  let samples: { t: number; x: number; y: number }[] = [];
  let elements: Element[] = [];
  let auto = new Map<Element, AutoInfo>();
  let lastScan = 0;
  let hovered: Element | null = null;
  let hoverSince = 0;
  let fps = 60;
  let frame = 0;
  let lastFrame = performance.now();
  let flashes: { x: number; y: number; t: number; hit?: boolean }[] = [];
  let lastClick: { result: ReturnType<typeof tracker.click> } | null = null;
  const tracker = predictionTracker<Element>();

  function scan(now: number) {
    if (now - lastScan < 1500) return;
    lastScan = now;
    elements = [...document.querySelectorAll(INTERACTIVE)].filter(element => !element.closest('[oculus-exclude]'));
    auto = new Map();
    try {
      for (const item of inspectAutoTargets(document)) auto.set(item.element, item);
    } catch {
      // Labels fall back to tag names.
    }
  }

  function candidates() {
    const list = [];
    for (const element of elements) {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;
      list.push({ id: element, rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        disabled: (element as HTMLButtonElement).disabled === true || element.getAttribute('aria-disabled') === 'true' });
    }
    return list;
  }

  const controlOf = (target: EventTarget | null) =>
    target instanceof Element ? elements.find(element => element.contains(target)) ?? null : null;

  function onMove(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    const t = performance.now();
    samples.push({ t, x: event.clientX, y: event.clientY });
    while (samples.length && t - samples[0].t > TRAIL_MS) samples.shift();
    const target = controlOf(event.target);
    if (target !== hovered) {
      hovered = target;
      hoverSince = t;
    }
  }

  function onDown(event: PointerEvent) {
    // Clicks inside the debug panel are not page clicks.
    if (event.composedPath().some(node => node instanceof Element && node.hasAttribute('data-oculus-debug'))) return;
    const t = performance.now();
    const result = tracker.click(t, controlOf(event.target));
    lastClick = { result };
    flashes.push({ x: event.clientX, y: event.clientY, t, hit: result?.hit });
  }

  function resize() {
    if (!canvas || !context) return;
    const ratio = devicePixelRatio || 1;
    canvas.width = innerWidth * ratio;
    canvas.height = innerHeight * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function stroke(path: () => void, color: string, width: number) {
    const c = context!;
    c.lineWidth = width + 2;
    c.strokeStyle = 'rgba(0,0,0,.85)';
    path();
    c.stroke();
    c.lineWidth = width;
    c.strokeStyle = color;
    path();
    c.stroke();
  }

  function tag(x: number, y: number, lines: string[], color: string) {
    const c = context!;
    c.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const width = Math.max(...lines.map(line => c.measureText(line).width)) + 12;
    const height = lines.length * 14 + 6;
    const left = Math.min(Math.max(4, x), innerWidth - width - 4);
    const top = Math.max(4, y - height);
    c.fillStyle = color;
    c.fillRect(left, top, width, height);
    c.fillStyle = '#0e0f10';
    lines.forEach((line, index) => c.fillText(line, left + 6, top + 15 + index * 14));
  }

  function draw(now: number) {
    const c = context!;
    c.clearRect(0, 0, innerWidth, innerHeight);
    const motion = kinematics(samples);
    const list = candidates();
    const result = clickProbabilities(motion, list, { hoveredId: hovered, hoverMs: hovered ? now - hoverSince : 0 });
    tracker.record(now, result);
    const prediction = predictPoint(motion);
    const reading = mood();
    const moodColor = (reading?.mood && MOOD_COLORS[reading.mood]) || ACCENT;

    // Every control in view, faintly.
    c.setLineDash([3, 4]);
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(128,128,128,.55)';
    for (const item of list) c.strokeRect(item.rect.x + .5, item.rect.y + .5, item.rect.width - 1, item.rect.height - 1);
    c.setLineDash([]);

    // Most likely targets, with their probability (and, once this visitor has a record, the fitted one) and strongest factor.
    const visitor = accuracy();
    const fitted = (p: number) => visitor && visitor.n >= 1 ? ' → ' + pct(visitor.adjust(p)) + ' you' : '';
    for (const item of result.ranked.filter((entry, index) => index < 3 && entry.probability >= 0.05)) {
      const rect = list.find(candidate => candidate.id === item.id)!.rect;
      const strength = Math.min(1, item.probability * 1.4);
      stroke(() => { c.beginPath(); c.rect(rect.x - 3, rect.y - 3, rect.width + 6, rect.height + 6); }, `rgba(200,255,0,${0.35 + strength * 0.65})`, 1 + strength * 3);
      const top = Object.entries(item.factors).sort((a, b) => b[1] - a[1])[0];
      tag(rect.x - 3, rect.y - 6, [
        `${oculusLabel(item.id, auto).label} · ${pct(item.probability)}${fitted(item.probability)}${item.disabled ? ' · DISABLED' : ''}`,
        `click intent · ${top[0]} ${fixed(top[1])}`
      ], item.disabled ? '#ffb000' : ACCENT);
    }

    if (motion) drawPointer(now, motion, prediction, moodColor);

    // Click markers: green when the top prediction 300 ms earlier was right.
    flashes = flashes.filter(flash => now - flash.t < 900);
    for (const flash of flashes) {
      const age = (now - flash.t) / 900;
      c.globalAlpha = 1 - age;
      stroke(() => { c.beginPath(); c.arc(flash.x, flash.y, 10 + age * 30, 0, Math.PI * 2); },
        flash.hit ? '#3ddc84' : flash.hit === false ? '#ff4d4f' : '#ffffff', 2);
      c.globalAlpha = 1;
    }

    if (frame % 6 === 0) renderHud(now, motion, result, list.length, reading);
  }

  function drawPointer(now: number, motion: Motion, prediction: ReturnType<typeof predictPoint>, moodColor: string) {
    const c = context!;
    // Trail, fading with age.
    for (let index = 1; index < samples.length; index++) {
      const a = samples[index - 1];
      const b = samples[index];
      c.lineWidth = 2;
      c.strokeStyle = `rgba(200,255,0,${Math.max(0, 1 - (now - b.t) / TRAIL_MS)})`;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    }
    // Velocity vector.
    const length = Math.min(160, motion.speed * 0.12);
    if (length > 4) {
      const ux = motion.vx / motion.speed;
      const uy = motion.vy / motion.speed;
      const tipX = motion.x + ux * length;
      const tipY = motion.y + uy * length;
      stroke(() => {
        c.beginPath();
        c.moveTo(motion.x, motion.y);
        c.lineTo(tipX, tipY);
        c.lineTo(tipX - ux * 8 - uy * 5, tipY - uy * 8 + ux * 5);
        c.moveTo(tipX, tipY);
        c.lineTo(tipX - ux * 8 + uy * 5, tipY - uy * 8 - ux * 5);
      }, '#ffffff', 1.5);
    }
    // Predicted position (+250 ms) and stopping point.
    if (prediction && motion.speed > 30) {
      c.setLineDash([4, 4]);
      stroke(() => { c.beginPath(); c.moveTo(motion.x, motion.y); c.lineTo(prediction.stop.x, prediction.stop.y); }, 'rgba(255,255,255,.8)', 1);
      c.setLineDash([]);
      stroke(() => { c.beginPath(); c.arc(prediction.ahead.x, prediction.ahead.y, 9, 0, Math.PI * 2); }, moodColor, 2);
      const s = prediction.stop;
      stroke(() => { c.beginPath(); c.moveTo(s.x - 7, s.y - 7); c.lineTo(s.x + 7, s.y + 7); c.moveTo(s.x + 7, s.y - 7); c.lineTo(s.x - 7, s.y + 7); }, '#ffffff', 2);
    }
    // Cursor brackets in the mood colour.
    const r = 16;
    stroke(() => {
      c.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        c.moveTo(motion.x + sx * r, motion.y + sy * (r - 6));
        c.lineTo(motion.x + sx * r, motion.y + sy * r);
        c.lineTo(motion.x + sx * (r - 6), motion.y + sy * r);
      }
    }, moodColor, 2);
  }

  const row = (label: string, value: string, tone?: string) =>
    `<div><dt>${label}</dt><dd${tone ? ` style="color:${tone}"` : ''}>${value}</dd></div>`;

  function visitorRow(): string {
    const visitor = accuracy();
    if (!visitor) return 'tracker not found';
    if (visitor.n < 0.5) return 'no resolved predictions yet (needs clickIntent)';
    const trend = visitor.accuracy >= visitor.mean ? '▲ more predictable' : '▼ less predictable';
    return `${pct(visitor.accuracy)} right · model said ${pct(visitor.mean)} · ${trend} (n ${visitor.n.toFixed(1)})`;
  }

  function renderHud(now: number, motion: Motion | null, result: ClickPrediction<Element>, inView: number, reading: MoodReading | null) {
    const s = stats();
    const depth = Math.max(0, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight));
    const scores = reading?.scores ?? { lost: 0, confused: 0, away: 0, frustrated: 0 };
    const mood = reading?.mood ?? 'neutral';
    const t = tracker.stats;
    const under = hovered ? oculusLabel(hovered, auto) : null;
    const top = result.ranked.slice(0, 3)
      .map(item => `${escapeHtml(oculusLabel(item.id, auto).label.slice(0, 22))} <b>${pct(item.probability)}</b>`).join('<br>') || '—';
    const scored = lastClick?.result;
    hud!.innerHTML = `
      <p class="title"><span style="background:${(reading?.mood && MOOD_COLORS[reading.mood]) || ACCENT}">${mood.toUpperCase()}-${fixed(reading?.score ?? 0)}</span>debug view</p>
      <dl>
        <h3>Mood</h3>
        ${row('L C A F', `${fixed(scores.lost)} ${fixed(scores.confused)} ${fixed(scores.away)} ${fixed(scores.frustrated)}`)}
        ${row('Intensity / reaction', `${fixed(reading?.score ?? 0)} / ${fixed(reading?.reaction ?? 0)}`)}
        ${row('Fast signal', reading?.fastKind ? `${reading.fastKind} ${fixed(reading.fast)}` : '—')}
        <h3>Pointer</h3>
        ${row('X Y', motion ? `${Math.round(motion.x)}, ${Math.round(motion.y)} · ${fixed(motion.x / innerWidth, 3)} ${fixed(motion.y / innerHeight, 3)}` : '—')}
        ${row('Speed', motion ? `${Math.round(motion.speed)} px/s` : '—')}
        ${row('Accel', motion ? `${Math.round(motion.accel)} px/s²${motion.accel < -300 ? ' · braking' : ''}` : '—')}
        ${row('Heading / straight', motion ? `${Math.round(motion.heading)}° / ${fixed(motion.straightness)}` : '—')}
        <h3>Click prediction</h3>
        ${matchMedia('(pointer: coarse)').matches ? row('Input', 'touch · no cursor to predict') : ''}
        ${row('Top targets', top)}
        ${row('No click', pct(result.none))}
        ${row('Accuracy (300 ms)', t.clicks ? `${t.top1}/${t.clicks} top-1 · ${pct(t.probabilitySum / t.clicks)} avg p` : 'click to score')}
        ${row('This visitor', visitorRow())}
        ${row('Last click', lastClick ? (scored ? (scored.hit ? 'predicted ✓' : 'missed ✗') + ' · p ' + pct(scored.assigned) : 'too early to score') : '—')}
        <h3>Under cursor</h3>
        ${row('Target', under ? escapeHtml(under.label) : '—')}
        ${row('Source', under ? escapeHtml(under.source) : '—')}
        ${row('Hover', hovered ? `${Math.round((now - hoverSince) / 100) / 10} s` : '—')}
        <h3>Page &amp; SDK</h3>
        ${row('Viewport', `${innerWidth}×${innerHeight} @${devicePixelRatio}x`)}
        ${row('Scroll depth', pct(depth))}
        ${row('Controls in view', String(inView))}
        ${row('Recording', s.recording ? 'on' : 'off', s.recording ? ACCENT : '#8e9094')}
        ${row('Batches / events', `${s.batches} / ${s.events}`)}
        ${row('Last events', escapeHtml(s.lastKinds.join(' ')) || '—')}
        ${row('FPS', String(Math.round(fps)))}
      </dl>`;
    // Dock away from the pointer so the HUD never covers what the visitor is doing.
    if (motion) hud!.classList.toggle('dock-right', motion.x < innerWidth / 2);
  }

  function loop(now: number) {
    if (!enabled) return;
    frame++;
    fps = fps * 0.9 + (1000 / Math.max(1, now - lastFrame)) * 0.1;
    lastFrame = now;
    scan(now);
    draw(now);
    requestAnimationFrame(loop);
  }

  return {
    enable() {
      if (enabled) return;
      enabled = true;
      controller = new AbortController();
      canvas = document.createElement('canvas');
      canvas.className = 'canvas';
      hud = document.createElement('div');
      hud.className = 'hud';
      hud.setAttribute('aria-hidden', 'true');
      root.append(canvas, hud);
      context = canvas.getContext('2d');
      resize();
      const options = { signal: controller.signal, passive: true, capture: true };
      addEventListener('resize', resize, options);
      addEventListener('pointermove', onMove, options);
      addEventListener('pointerdown', onDown, options);
      lastScan = 0;
      requestAnimationFrame(loop);
    },
    disable() {
      if (!enabled) return;
      enabled = false;
      controller?.abort();
      canvas?.remove();
      hud?.remove();
      samples = [];
      hovered = null;
    },
    get enabled() { return enabled; }
  };
}
