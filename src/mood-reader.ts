import { MoodEngine, parseResting } from './mood.js';
import type { MoodClassifier, MoodModel, MoodName, MoodObservation, MoodReading, MoodResting, MoodTarget, MoodWeights } from './mood.js';

export interface MoodReaderOptions {
  scope?: Element | Document;
  stepMs?: number;
  windowMs?: number;
  /** Moods that raise `reaction`; default frustrated, confused and lost. */
  reactTo?: MoodName[];
  /**
   * localStorage key for the personal baseline (pointer pace and resting mood levels); null keeps it in memory
   * only.
   */
  baselineKey?: string | null;
  /** Learn this person's resting mood levels and measure scores above them. Default true. */
  personalize?: boolean;
  /** Elements inside matching subtrees are not observed. */
  ignoreSelector?: string;
  /** Write `data-mood` and `--mood` on the scope element. Default true; developer tools pass false. */
  reflect?: boolean;
  /** Optional external model; see docs/mood-recognition.md. */
  classifier?: MoodClassifier;
  /** Weights for the built-in classifier (see `moodWeightTerms`); a model from the receiver wins over them. */
  weights?: MoodWeights;
  /** Label reported with these weights. Default `default`, or `custom` with `weights`. */
  model?: string;
  onReading?: (reading: MoodReading) => void;
  clock?: () => number;
}

export interface MoodReader {
  start(): void;
  stop(): void;
  read(): MoodReading;
  /**
   * Adds an observation the reader cannot see itself, such as a signal the SDK derived (`{ type: 'signal',
   * signal: 'dead_click', time }`). `time` uses the reader's clock (`performance.now()` by default).
   */
  push(observation: MoodObservation): void;
  /** The learned personal baseline: typical pointer pace in px/s and resting level of each mood. */
  baseline(): { speed: number; resting: MoodResting };
  /** Forgets the personal baseline, in memory and in storage. */
  resetBaseline(): void;
  /**
   * Switches to a model from the receiver (its weights win over `weights`); `null` goes back to the front-end
   * weights. The tracker calls it with what `GET /version` returned. Returns whether it was applied.
   */
  useModel(model: MoodModel | null): boolean;
}

const INTERACTIVE = 'button, a[href], input, select, textarea, summary, label, [role="button"], [role="link"], ' +
  '[role="checkbox"], [role="tab"], [role="menuitem"], [contenteditable=""], [contenteditable="true"]';
const FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const MOVE_INTERVAL_MS = 16;
const BASELINE_SAVE_STEPS = 40;
const MAX_LABEL = 60;

const trimmed = (value: string | null | undefined) => value?.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL) || '';

/** An accessible label from attributes, associated labels or a control's own content; never a field's value. */
function labelOf(element: Element): string {
  const labelledBy = element.getAttribute('aria-labelledby');
  const field = FIELDS.has(element.tagName) || element.hasAttribute('contenteditable');
  const labels = (element as HTMLInputElement).labels;
  return trimmed(element.getAttribute('aria-label')) ||
    trimmed(labelledBy ? document.getElementById(labelledBy.split(' ')[0])?.textContent : '') ||
    trimmed(labels?.[0]?.textContent) || trimmed(element.getAttribute('title')) ||
    (field ? trimmed(element.getAttribute('placeholder')) || trimmed(element.getAttribute('name')) : trimmed(element.textContent)) ||
    element.tagName.toLowerCase();
}

function isDisabled(element: Element): boolean {
  return element.matches(':disabled') || element.closest('[aria-disabled="true"]') !== null;
}

function isInvalid(element: Element): boolean {
  return element.matches(':invalid') || element.getAttribute('aria-invalid') === 'true';
}

function describe(element: Element): MoodTarget {
  const rect = element.getBoundingClientRect();
  return {
    label: labelOf(element), tag: element.tagName.toLowerCase(), disabled: isDisabled(element), invalid: isInvalid(element),
    rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
  };
}

/** Reads `{speed, resting}`, or the plain pace number earlier versions stored. */
function readBaseline(key: string | null): { speed?: number; resting?: MoodResting } {
  if (!key) return {};
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const value: unknown = JSON.parse(raw);
    const stored = typeof value === 'number' ? { speed: value } : value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const speed = Number(stored.speed);
    return { speed: Number.isFinite(speed) && speed > 0 ? speed : undefined, resting: stored.resting ? parseResting(stored.resting) : undefined };
  } catch {
    return {};
  }
}

/**
 * Observes pointer, scroll, keyboard and visibility in `scope`, evaluates a MoodEngine every `stepMs`,
 * and exposes the result as `--mood` (reaction) and `data-mood` on the scope element.
 */
export function createMoodReader(options: MoodReaderOptions = {}): MoodReader {
  const scope = options.scope ?? document;
  const scopeIsDocument = !(typeof Element !== 'undefined' && scope instanceof Element);
  const root = (scopeIsDocument ? (scope as Document).documentElement : scope) as HTMLElement;
  const clock = options.clock ?? (() => performance.now());
  const ignoreSelector = options.ignoreSelector ?? '[data-mood-ignore]';
  const reflect = options.reflect !== false;
  const baselineKey = options.baselineKey === undefined ? 'oculus.mood-baseline' : options.baselineKey;
  const stored = readBaseline(baselineKey);
  const engine = new MoodEngine({
    windowMs: options.windowMs, reactTo: options.reactTo, classifier: options.classifier, weights: options.weights, model: options.model,
    baselineSpeed: stored.speed, resting: stored.resting, personalize: options.personalize,
    bounds: () => {
      const rect = root.getBoundingClientRect?.();
      return rect ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : null;
    }
  });
  let listeners: AbortController | undefined;
  let timer: number | undefined;
  let steps = 0;
  let lastMove = -Infinity;
  let hovered: { element: Element; target: MoodTarget } | undefined;
  let last: MoodReading | undefined;
  const scrollPositions = new WeakMap<object, number>();

  const ignored = (node: EventTarget | null) => node instanceof Element && node.closest(ignoreSelector) !== null;
  const interactiveAt = (node: EventTarget | null) => node instanceof Element ? node.closest(INTERACTIVE) : null;
  const push = (observation: MoodObservation) => engine.push(observation);

  function saveBaseline(): void {
    if (!baselineKey) return;
    try {
      const round = (value: number) => Math.round(value * 1000) / 1000;
      const { frustrated, confused, lost } = engine.resting;
      localStorage.setItem(baselineKey, JSON.stringify({
        speed: Math.round(engine.baselineSpeed),
        resting: { frustrated: round(frustrated), confused: round(confused), lost: round(lost) }
      }));
    } catch {
      // Memory-only baseline.
    }
  }

  function apply(reading: MoodReading): void {
    last = reading;
    if (reflect) {
      root.style?.setProperty('--mood', String(reading.reaction));
      if (reading.mood) root.setAttribute('data-mood', reading.mood);
      else root.removeAttribute('data-mood');
    }
    try {
      options.onReading?.(reading);
    } catch {
      // A consumer callback must not stop recognition.
    }
  }

  function step(): void {
    apply(engine.evaluate(clock()));
    if (++steps % BASELINE_SAVE_STEPS === 0) saveBaseline();
  }

  const move = (event: PointerEvent) => {
    const time = clock();
    if (time - lastMove < MOVE_INTERVAL_MS || ignored(event.target)) return;
    lastMove = time;
    const control = interactiveAt(event.target);
    if (!control) hovered = undefined;
    else if (hovered?.element !== control) hovered = { element: control, target: describe(control) };
    push({ type: 'move', time, x: event.clientX, y: event.clientY, target: hovered?.target ?? null });
  };

  let lastTab: { time: number; backward: boolean } | undefined;
  const TEXT_ENTRY = 'textarea, select, [contenteditable=""], [contenteditable="true"], input:not([type]), ' +
    'input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"], input[type="number"]';

  const press = (event: PointerEvent) => {
    if (!event.isPrimary) return;
    // Disabled controls may not receive pointer events, so hit-test the position instead.
    const hit = document.elementFromPoint?.(event.clientX, event.clientY) ?? (event.target instanceof Element ? event.target : null);
    if (ignored(hit) || ignored(event.target)) return;
    const control = interactiveAt(hit);
    const target = control ? describe(control) : null;
    const time = clock();
    const interactive = !!control && !target!.disabled;
    push({ type: 'press', time, x: event.clientX, y: event.clientY, target, interactive, touch: event.pointerType === 'touch' });
    // Disclosures (accordions, menus) open more content rather than complete anything.
    if (interactive && !control!.matches('summary, [aria-expanded], label, input, select, textarea')) push({ type: 'progress', time });
  };

  const scroll = (event: Event) => {
    const source = event.target;
    if (ignored(source)) return;
    const element = source instanceof Element ? source : document.scrollingElement ?? document.documentElement;
    const position = element.scrollTop;
    const previous = scrollPositions.get(element);
    scrollPositions.set(element, position);
    hovered = undefined;
    if (previous !== undefined && position !== previous) push({ type: 'scroll', time: clock(), dy: position - previous });
  };

  const key = (event: KeyboardEvent) => {
    if (ignored(event.target)) return;
    const field = event.target instanceof Element ? event.target : null;
    const time = clock();
    if (event.key === 'Tab') lastTab = { time, backward: event.shiftKey };
    // Only key categories are read (deletes, activates a control, Escape); the key itself is not kept, and
    // Enter or Space while typing in a text field is typing, not activation.
    const control = field && !field.matches(TEXT_ENTRY) ? interactiveAt(field) : null;
    const activation = !!control && (event.key === 'Enter' || event.key === ' ') && !event.repeat;
    push({
      type: 'key', time, deletion: event.key === 'Backspace' || event.key === 'Delete', invalidField: !!field && isInvalid(field),
      activation, escape: event.key === 'Escape', target: activation ? describe(control!) : null
    });
    // A disabled control (aria-disabled, so still focusable) that is activated counts like a disabled press.
    if (activation && isDisabled(control!)) {
      const rect = control!.getBoundingClientRect();
      push({ type: 'press', time, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, target: describe(control!), interactive: false });
    }
  };

  const focus = (event: FocusEvent) => {
    // Keyboard navigation only: focus that follows a Tab press.
    const time = clock();
    if (!lastTab || time - lastTab.time > 200 || ignored(event.target)) return;
    const element = event.target instanceof Element ? event.target : null;
    push({ type: 'focus', time, target: element ? describe(element) : null, backward: lastTab.backward });
    lastTab = undefined;
  };

  const progress = (event: Event) => {
    if (event.type === 'change' && (ignored(event.target) || event.target instanceof Element && isInvalid(event.target))) return;
    push({ type: 'progress', time: clock() });
  };

  const leave = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return;
    if (scopeIsDocument ? !event.relatedTarget : event.target === scope) push({ type: 'leave', time: clock() });
  };

  return {
    start() {
      if (listeners) return;
      listeners = new AbortController();
      const listen = { signal: listeners.signal, passive: true, capture: true };
      scope.addEventListener('pointermove', move as EventListener, listen);
      scope.addEventListener('pointerdown', press as EventListener, listen);
      scope.addEventListener('scroll', scroll, listen);
      scope.addEventListener('keydown', key as EventListener, listen);
      scope.addEventListener('focusin', focus as EventListener, listen);
      scope.addEventListener('submit', progress, listen);
      scope.addEventListener('change', progress, listen);
      scope.addEventListener(scopeIsDocument ? 'pointerout' : 'pointerleave', leave as EventListener, listen);
      window.addEventListener('hashchange', progress, listen);
      window.addEventListener('popstate', progress, listen);
      document.addEventListener('visibilitychange', () => push({ type: 'visibility', time: clock(), hidden: document.hidden }), listen);
      if (document.hidden) push({ type: 'visibility', time: clock(), hidden: true });
      timer = window.setInterval(step, options.stepMs ?? 250);
    },
    stop() {
      if (!listeners) return;
      listeners.abort();
      listeners = undefined;
      window.clearInterval(timer);
      saveBaseline();
      if (reflect) {
        root.style?.removeProperty('--mood');
        root.removeAttribute('data-mood');
      }
    },
    read() {
      return listeners && last ? last : engine.evaluate(clock());
    },
    push(observation) {
      if (listeners) push(observation);
    },
    useModel(model) {
      return engine.useModel(model);
    },
    baseline() {
      return { speed: Math.round(engine.baselineSpeed), resting: { ...engine.resting } };
    },
    resetBaseline() {
      engine.baselineSpeed = 600;
      engine.resting = parseResting(undefined);
      if (!baselineKey) return;
      try {
        localStorage.removeItem(baselineKey);
      } catch {
        // Nothing stored.
      }
    }
  };
}
