// Derived interaction signals: idle time, clicks without effect or with an error, predicted clicks, and touch
// trouble (rage taps, near-miss taps, pinch-zoom). Each is computed on the device; only the outcome is sent.
import { adjustProbability, calibrationAccuracy, clickProbabilities, kinematics, newCalibration, parseCalibration, updateCalibration } from '../intent.js';
import type { Candidate, IntentCalibration, Sample } from '../intent.js';
import { readStorage, removeStorage, writeStorage } from '../identity.js';
import { controlKinds, pointerPoint, sectionPosition } from '../targets.js';
import type { ResolvedTarget } from '../targets.js';
import type { CaptureContext } from './context.js';

export const DEFAULT_IDLE_MS = 60_000;
const IDLE_CHECK_MS = 5_000;
const OUTCOME_WINDOW_MS = 1_000;
const INTENT_THRESHOLD = 0.5;
const INTENT_WINDOW_MS = 1_500;
const INTENT_COOLDOWN_MS = 2_000;
const INTENT_EVALUATE_MS = 100;
const SAMPLE_KEEP_MS = 400;
const CANDIDATE_REFRESH_MS = 1_000;
const RAGE_TAP_GAP_MS = 700;
const RAGE_TAP_RADIUS = 32;
const RAGE_TAPS = 3;
const TAP_CLICK_MS = 800;
const TAP_MISS_RADIUS = 24;
const ZOOM_SETTLE_MS = 400;

const CLICKABLE = 'button, a[href], summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [onclick]';
const FIELDS = 'input, select, textarea, label, [contenteditable]';
const AUTO_CONTROLS = 'button, a[href], [role="button"], [role="link"], input[type="submit"], input[type="button"]';

type Watch = { event: MouseEvent; resolved?: ResolvedTarget; observer?: MutationObserver; timer: number; href: string; done: boolean };
type Intent = { element: Element; target: ResolvedTarget['target']; probability: number; since: number; deadline: number };

export class InsightCapture {
  private lastActivity = 0;
  private idleSince?: number;
  private idleTimer?: number;
  private watch?: Watch;
  private samples: Sample[] = [];
  private candidates: { element: Element; target: ResolvedTarget['target'] }[] = [];
  private candidatesAt = -Infinity;
  private evaluatedAt = -Infinity;
  private hovered?: { element: Element; since: number };
  private intent?: Intent;
  private intentTimer?: number;
  private cooldown = new WeakMap<Element, number>();
  private taps: { x: number; y: number; time: number }[] = [];
  private rageTimer?: number;
  private lastTap?: { x: number; y: number; until: number };
  private zoomTimer?: number;
  private zoomScale = 1;

  private calibration?: IntentCalibration;

  /** `calibrationKey`: localStorage key for this visitor's prediction accuracy. */
  constructor(private readonly context: CaptureContext, private readonly calibrationKey: string) {}

  /** This visitor's prediction record (loaded from storage on first use). */
  intentCalibration(): IntentCalibration {
    this.calibration ??= parseCalibration(readStorage(this.calibrationKey, true)) ?? newCalibration();
    return this.calibration;
  }

  /** Forgets the visitor's prediction record (on `reset()`). */
  clearCalibration(): void {
    this.calibration = newCalibration();
    removeStorage(this.calibrationKey, true);
  }

  attach(listen: AddEventListenerOptions): void {
    const { settings } = this.context;
    const capture = { ...listen, capture: true };
    if (settings.idleMs !== false) {
      this.lastActivity = performance.now();
      for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll', 'touchstart', 'input']) {
        window.addEventListener(type, this.activity, capture);
      }
      this.idleTimer = window.setInterval(this.checkIdle, IDLE_CHECK_MS);
    }
    if (settings.clickOutcomes !== false) {
      document.addEventListener('click', this.click, capture);
      window.addEventListener('error', this.error, listen);
      window.addEventListener('unhandledrejection', this.error, listen);
      for (const type of ['focusin', 'change', 'input', 'submit', 'scroll', 'hashchange', 'popstate', 'blur', 'pagehide']) {
        window.addEventListener(type, this.effect, capture);
      }
    }
    if (settings.clickIntent) {
      document.addEventListener('pointermove', this.move, listen);
      document.addEventListener('click', this.intentClick, capture);
    }
    if (settings.touchSignals !== false) {
      document.addEventListener('pointerup', this.tap, listen);
      document.addEventListener('click', this.tapClick, capture);
      const viewport = window.visualViewport;
      if (viewport) {
        this.zoomScale = viewport.scale;
        viewport.addEventListener('resize', this.zoom, listen);
      }
    }
  }

  /** Reports an idle stretch in progress and ends pending observations, e.g. when the page is hidden. */
  flush(): void {
    this.endIdle(performance.now());
    this.finishWatch();
    this.resolveIntent('none');
    this.finishRageTaps();
  }

  /** Resumes idle tracking when the page is visible again. */
  resume(): void {
    this.lastActivity = performance.now();
    this.idleSince = undefined;
  }

  stop(): void {
    this.flush();
    window.clearInterval(this.idleTimer);
    window.clearTimeout(this.zoomTimer);
    this.idleTimer = undefined;
    this.samples = [];
    this.candidates = [];
  }

  // ── Idle ──

  private activity = (): void => {
    const now = performance.now();
    this.endIdle(now);
    this.lastActivity = now;
  };

  private checkIdle = (): void => {
    const threshold = this.context.settings.idleMs ?? DEFAULT_IDLE_MS;
    if (typeof threshold !== 'number' || document.hidden || this.idleSince !== undefined) return;
    if (performance.now() - this.lastActivity >= threshold) this.idleSince = this.lastActivity;
  };

  private endIdle(now: number): void {
    if (this.idleSince === undefined) return;
    this.context.emit({ kind: 'idle', durationMs: Math.round(now - this.idleSince) });
    this.idleSince = undefined;
  }

  // ── Dead and error clicks ──

  private looksClickable(source: EventTarget | null): source is Element {
    if (!(source instanceof Element)) return false;
    try {
      if (source.closest(FIELDS)) return false;
      if (source.closest(CLICKABLE) || this.context.scope.resolve(source, controlKinds)) return true;
      return getComputedStyle(source).cursor === 'pointer';
    } catch {
      return false;
    }
  }

  private click = (event: MouseEvent): void => {
    if (event.detail === 0) return;
    const { scope } = this.context;
    const source = scope.source(event);
    if (scope.isExcluded(source) || !this.looksClickable(source)) return;
    this.finishWatch();
    const watch: Watch = {
      event, resolved: scope.resolve(source), href: location.href, done: false,
      timer: window.setTimeout(() => this.finishWatch('dead'), OUTCOME_WINDOW_MS)
    };
    if (typeof MutationObserver !== 'undefined') {
      watch.observer = new MutationObserver(records => {
        if (records.some(record => this.counts(record))) this.finishWatch();
      });
      watch.observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    }
    this.watch = watch;
  };

  /** Mutations by tools (mood attributes on the root, excluded subtrees) do not count as an effect. */
  private counts(record: MutationRecord): boolean {
    const node = record.target instanceof Element ? record.target : record.target.parentElement;
    if (!node || this.context.scope.isExcluded(node)) return false;
    if (node === document.documentElement && record.type === 'attributes') return false;
    return true;
  }

  /** A click that scrolls, moves focus elsewhere, navigates, opens a window or changes a control had an effect. */
  private effect = (event: Event): void => {
    const watch = this.watch;
    if (!watch) return;
    const clicked = this.context.scope.source(watch.event);
    // Clicking focuses the clicked control and blurs the previous one; neither is an effect of the click.
    if (event.type === 'focusin' && clicked instanceof Node && event.target instanceof Node &&
        (event.target.contains(clicked) || clicked.contains(event.target))) return;
    if (event.type === 'blur' && event.target !== window) return;
    this.finishWatch();
  };

  private error = (): void => {
    if (this.watch) this.finishWatch('error');
  };

  private finishWatch(outcome?: 'dead' | 'error'): void {
    const watch = this.watch;
    if (!watch || watch.done) return;
    watch.done = true;
    this.watch = undefined;
    window.clearTimeout(watch.timer);
    watch.observer?.disconnect();
    if (outcome === 'dead' && location.href !== watch.href) return;
    if (!outcome) return;
    const { event, resolved } = watch;
    this.context.emit({ kind: outcome === 'dead' ? 'dead_click' : 'error_click', ...pointerPoint(event) }, resolved?.target,
      sectionPosition(event, this.context.scope.source(event), this.context.scope));
  }

  // ── Click intent ──

  private refreshCandidates(now: number): void {
    if (now - this.candidatesAt < CANDIDATE_REFRESH_MS) return;
    this.candidatesAt = now;
    const { scope } = this.context;
    const selector = '[oculus-btn], [oculus-a]' + (scope.auto ? ', ' + AUTO_CONTROLS : '');
    const seen = new Set<Element>();
    this.candidates = [];
    for (const element of document.querySelectorAll(selector)) {
      if (scope.isExcluded(element)) continue;
      const resolved = scope.resolve(element, controlKinds);
      if (!resolved || seen.has(resolved.element)) continue;
      seen.add(resolved.element);
      this.candidates.push(resolved);
    }
  }

  private move = (event: PointerEvent): void => {
    if (!event.isPrimary || event.pointerType === 'touch' || document.hidden) return;
    const { scope } = this.context;
    const source = scope.source(event);
    if (scope.isExcluded(source)) return;
    const now = performance.now();
    this.samples.push({ t: now, x: event.clientX, y: event.clientY });
    while (this.samples.length && now - this.samples[0].t > SAMPLE_KEEP_MS) this.samples.shift();
    const over = scope.resolve(source, controlKinds)?.element;
    if (over !== this.hovered?.element) this.hovered = over ? { element: over, since: now } : undefined;
    if (now - this.evaluatedAt < INTENT_EVALUATE_MS) return;
    this.evaluatedAt = now;
    this.refreshCandidates(now);
    const list: (Candidate<Element> & { target: ResolvedTarget['target'] })[] = [];
    for (const { element, target } of this.candidates) {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;
      list.push({ id: element, target, rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        disabled: (element as HTMLButtonElement).disabled === true || element.getAttribute('aria-disabled') === 'true' });
    }
    const result = clickProbabilities(kinematics(this.samples), list,
      { hoveredId: this.hovered?.element, hoverMs: this.hovered ? now - this.hovered.since : 0 });
    const top = result.ranked[0];
    if (!top || top.disabled || top.probability < INTENT_THRESHOLD || top.probability <= result.none) return;
    if (this.intent?.element === top.id) {
      this.intent.probability = Math.max(this.intent.probability, top.probability);
      this.intent.deadline = now + INTENT_WINDOW_MS;
      return;
    }
    if ((this.cooldown.get(top.id) ?? 0) > now) return;
    // The pointer has moved on to another prediction: the earlier one was not acted on.
    this.resolveIntent('none');
    const target = list.find(item => item.id === top.id)!.target;
    this.intent = { element: top.id, target, probability: top.probability, since: now, deadline: now + INTENT_WINDOW_MS };
    this.scheduleIntent();
  };

  private scheduleIntent(): void {
    window.clearTimeout(this.intentTimer);
    if (!this.intent) return;
    this.intentTimer = window.setTimeout(() => {
      if (this.intent && performance.now() >= this.intent.deadline) this.resolveIntent('none');
      else this.scheduleIntent();
    }, Math.max(50, this.intent.deadline - performance.now()));
  }

  private intentClick = (event: MouseEvent): void => {
    if (!this.intent || event.detail === 0) return;
    const element = this.context.scope.resolve(this.context.scope.source(event), controlKinds)?.element;
    this.resolveIntent(element === this.intent.element ? 'target' : 'other');
  };

  /**
   * `target`: the predicted control was clicked; `other`: something else was clicked first; `none`: no click in
   * the window. Only the first two say whether the prediction was right, so only they update the visitor's record.
   */
  private resolveIntent(result: 'target' | 'other' | 'none'): void {
    const intent = this.intent;
    if (!intent) return;
    this.intent = undefined;
    window.clearTimeout(this.intentTimer);
    const now = performance.now();
    this.cooldown.set(intent.element, now + INTENT_COOLDOWN_MS);
    const before = this.intentCalibration();
    const round = (value: number) => Math.round(value * 100) / 100;
    this.context.emit({
      kind: 'click_intent', probability: round(intent.probability), clicked: result === 'target',
      clickedOther: result === 'other', adjusted: round(adjustProbability(intent.probability, before)),
      accuracy: round(calibrationAccuracy(before).accuracy), leadMs: Math.round(now - intent.since)
    }, intent.target);
    if (result === 'none') return;
    this.calibration = updateCalibration(before, intent.probability, result === 'target');
    writeStorage(this.calibrationKey, JSON.stringify(this.calibration), true);
  }

  // ── Touch ──

  private tap = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' || !event.isPrimary) return;
    const { scope } = this.context;
    if (scope.isExcluded(scope.source(event))) return;
    const now = performance.now();
    this.lastTap = { x: event.clientX, y: event.clientY, until: now + TAP_CLICK_MS };
    this.taps = this.taps.filter(tap => now - tap.time <= RAGE_TAP_GAP_MS * RAGE_TAPS &&
      Math.hypot(tap.x - event.clientX, tap.y - event.clientY) <= RAGE_TAP_RADIUS);
    this.taps.push({ x: event.clientX, y: event.clientY, time: now });
    window.clearTimeout(this.rageTimer);
    if (this.taps.length >= RAGE_TAPS) {
      const point = { ...pointerPoint(event), pointer: 'touch' as const };
      const target = scope.resolve(scope.source(event))?.target;
      this.rage = { point, target };
      this.rageTimer = window.setTimeout(() => this.finishRageTaps(), RAGE_TAP_GAP_MS);
    }
  };

  private rage?: { point: ReturnType<typeof pointerPoint>; target?: ResolvedTarget['target'] };

  /** Reports a finished burst of taps, once, with its final count. */
  private finishRageTaps(): void {
    window.clearTimeout(this.rageTimer);
    const rage = this.rage;
    this.rage = undefined;
    if (rage && this.taps.length >= RAGE_TAPS) this.context.emit({ kind: 'rage_tap', taps: this.taps.length, ...rage.point }, rage.target);
    if (rage) this.taps = [];
  }

  private tapClick = (event: MouseEvent): void => {
    const tap = this.lastTap;
    if (!tap || performance.now() > tap.until || Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > TAP_MISS_RADIUS) return;
    this.lastTap = undefined;
    const { scope } = this.context;
    const source = scope.source(event);
    if (!(source instanceof Element) || typeof source.closest !== 'function' || scope.isExcluded(source) || source.closest(CLICKABLE + ', ' + FIELDS) ||
        scope.resolve(source, controlKinds)) return;
    this.refreshCandidates(performance.now());
    let nearest: { target: ResolvedTarget['target']; distance: number } | undefined;
    for (const { element, target } of this.candidates) {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const dx = Math.max(rect.left - event.clientX, 0, event.clientX - rect.right);
      const dy = Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom);
      const distance = Math.hypot(dx, dy);
      if (distance <= TAP_MISS_RADIUS && (!nearest || distance < nearest.distance)) nearest = { target, distance };
    }
    if (!nearest) return;
    this.context.emit({ kind: 'tap_miss', control: nearest.target, distance: Math.round(nearest.distance), ...pointerPoint(event), pointer: 'touch' },
      scope.resolve(source)?.target, sectionPosition(event, source, scope));
  };

  private zoom = (): void => {
    window.clearTimeout(this.zoomTimer);
    this.zoomTimer = window.setTimeout(() => {
      const scale = window.visualViewport?.scale ?? 1;
      if (Math.abs(scale - this.zoomScale) < 0.05) return;
      this.zoomScale = scale;
      this.context.emit({ kind: 'zoom', scale: Math.round(scale * 100) / 100 });
    }, ZOOM_SETTLE_MS);
  };
}
