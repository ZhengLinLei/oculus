import { TouchGestures } from '../gestures.js';
import { annotation, controlKinds, pointerPoint, sectionPosition } from '../targets.js';
import type { ResolvedTarget } from '../targets.js';
import type { CaptureContext } from './context.js';
import type { KeyboardCapture } from './keyboard.js';

const SAMPLE_INTERVAL_MS = 50;
const SPEED_RESET_MS = 500;
const PAUSE_MS = 1200;
const PAUSE_OUTCOME_MS = 2000;
const HOVER_INTENT_MS = 800;
const TAP_CLICK_MS = 800;
const TAP_CLICK_RADIUS = 24;
const REVERSAL_SPEED = 500;
const REVERSAL_WINDOW_MS = 600;
const REVERSALS_REPORTED = 3;
const INTERACTIVE = 'button, a[href], input, select, textarea, label, summary, [contenteditable], [role="button"], [role="link"]';

type Hover = ResolvedTarget & { since: number; clicked: boolean };
type Sample = { pointerId: number; x: number; y: number; time: number; dx: number; dy: number; speed: number };
type PauseOutcome = ResolvedTarget & { deadline: number; timer: number };

/**
 * Pointer movement, presses, clicks, hover, pauses, rapid reversals and touch gestures.
 * Hover and pause observations are mouse/pen only.
 */
export class PointerCapture {
  private readonly gestures: TouchGestures;
  private recentTouch?: { x: number; y: number; until: number };
  private hover?: Hover;
  private sample?: Sample;
  private reversals: number[] = [];
  private pauseTimer?: number;
  private pauseOutcome?: PauseOutcome;

  constructor(private readonly context: CaptureContext, private readonly keyboard: KeyboardCapture) {
    this.gestures = new TouchGestures(context.settings.detailedTouch);
  }

  attach(listen: AddEventListenerOptions): void {
    document.addEventListener('pointermove', this.move, listen);
    document.addEventListener('pointerover', this.over, listen);
    document.addEventListener('pointerout', this.out, listen);
    for (const [type, kind] of [
      ['pointerdown', 'pointer_down'], ['pointerup', 'pointer_up'], ['pointercancel', 'pointer_cancel']
    ] as const) {
      document.addEventListener(type, event => this.press(event, kind), listen);
    }
    document.addEventListener('click', this.click, listen);
  }

  /** Ends hover and pending observations, e.g. when the page is hidden or the pointer leaves the document. */
  clear(): void {
    this.cancelPauseOutcome();
    this.gestures.reset();
    this.recentTouch = undefined;
    this.finishHover();
    window.clearTimeout(this.pauseTimer);
    this.resetMotion();
  }

  cancelPauseOutcome(): void {
    window.clearTimeout(this.pauseOutcome?.timer);
    this.pauseOutcome = undefined;
  }

  private resetMotion(): void {
    this.sample = undefined;
    this.reversals = [];
  }

  private press(event: PointerEvent, kind: 'pointer_down' | 'pointer_up' | 'pointer_cancel'): void {
    const { scope } = this.context;
    const source = scope.source(event);
    if (scope.isExcluded(source)) { this.clear(); return; }
    const touch = event.pointerType === 'touch';
    if (kind === 'pointer_down') {
      this.keyboard.pointerPressed();
      this.recentTouch = undefined;
    }
    if (touch && event.isPrimary && kind === 'pointer_up') {
      this.recentTouch = { x: event.clientX, y: event.clientY, until: performance.now() + TAP_CLICK_MS };
    }
    if (touch) {
      const position = { x: event.clientX, y: event.clientY };
      const now = performance.now();
      if (kind === 'pointer_down') this.gestures.down(event.pointerId, position, now);
      else {
        const result = this.gestures.end(event.pointerId, position, now, kind === 'pointer_cancel');
        if (result) this.context.emit({ kind: 'gesture', ...result }, scope.resolve(source)?.target, sectionPosition(event, source, scope));
      }
    }
    if (!event.isPrimary) return;
    this.context.emit({ kind, ...pointerPoint(event) }, scope.resolve(source)?.target, sectionPosition(event, source, scope));
    if (touch || kind === 'pointer_cancel') {
      this.resetMotion();
      this.cancelPauseOutcome();
      window.clearTimeout(this.pauseTimer);
    }
  }

  private click = (event: MouseEvent): void => {
    const { scope } = this.context;
    const source = scope.source(event);
    if (scope.isExcluded(source)) return;
    const target = scope.resolve(source);
    const location = pointerPoint(event);
    const control = scope.resolve(source, controlKinds);
    const activation = event.detail > 0 ? 'pointer' : 'other';
    const lastTouch = this.recentTouch;
    this.recentTouch = undefined;
    // Browsers synthesize a mouse click after a tap; attribute it to the touch.
    if (activation === 'pointer' && lastTouch && performance.now() <= lastTouch.until &&
        Math.hypot(location.x - lastTouch.x, location.y - lastTouch.y) <= TAP_CLICK_RADIUS) {
      location.pointer = 'touch';
    }
    if (this.pauseOutcome && activation === 'pointer' && location.pointer !== 'touch') {
      this.finishPauseOutcome(control?.element === this.pauseOutcome.element);
    }
    if (this.hover && target?.element === this.hover.element) this.hover.clicked = true;
    const keyboard = this.keyboard.takeActivation(source, activation === 'pointer');
    const interactive = location.pointer === 'touch' && source instanceof Element
      ? !!(control || source.closest(INTERACTIVE)) : undefined;
    this.context.emit({ kind: 'click', activation, keyboard, interactive, control: control?.target, ...location }, target?.target,
      activation === 'pointer' ? sectionPosition(event, source, scope) : undefined);
    const link = source instanceof Element ? source.closest('a[oculus-a]') : null;
    const linkTarget = link ? annotation(link, 'a') : control?.target.kind === 'a' && control.target.source ? control.target : undefined;
    if (linkTarget) this.context.emit({ kind: 'open' }, linkTarget);
  };

  private over = (event: PointerEvent): void => {
    if (!event.isPrimary || event.pointerType === 'touch') return;
    const source = this.context.scope.source(event);
    if (this.context.scope.isExcluded(source)) { this.clear(); return; }
    const target = this.context.scope.resolve(source);
    if (this.hover?.element === target?.element) return;
    this.finishHover();
    if (target) this.hover = { ...target, since: performance.now(), clicked: false };
  };

  private out = (event: PointerEvent): void => {
    if (!event.isPrimary || event.pointerType === 'touch') return;
    if (this.context.scope.resolve(event.relatedTarget)?.element !== this.hover?.element) this.finishHover();
    if (this.pauseOutcome && event.relatedTarget &&
        this.context.scope.resolve(event.relatedTarget, controlKinds)?.element !== this.pauseOutcome.element) {
      this.finishPauseOutcome(false);
    }
    if (!event.relatedTarget) this.clear();
  };

  private finishHover(): void {
    if (!this.hover) return;
    const { target, since, clicked } = this.hover;
    this.hover = undefined;
    const durationMs = Math.round(performance.now() - since);
    this.context.emit({ kind: 'hover', durationMs }, target);
    if (!clicked && durationMs >= HOVER_INTENT_MS && (target.kind === 'a' || target.kind === 'btn')) {
      this.context.emit({ kind: 'hover_without_click', durationMs }, target);
    }
  }

  private finishPauseOutcome(clicked: boolean): void {
    const outcome = this.pauseOutcome;
    if (!outcome) return;
    this.cancelPauseOutcome();
    this.context.emit({ kind: 'pointer_pause_outcome', clicked: clicked && performance.now() <= outcome.deadline }, outcome.target);
  }

  private schedulePause(start: number, target: ResolvedTarget['target'] | undefined, control: ResolvedTarget | undefined): void {
    window.clearTimeout(this.pauseTimer);
    this.pauseTimer = window.setTimeout(() => {
      if (document.hidden) return;
      this.context.emit({ kind: 'pointer_pause', durationMs: Math.round(performance.now() - start) }, target);
      if (control?.element.isConnected && !this.pauseOutcome) {
        this.pauseOutcome = {
          ...control, deadline: performance.now() + PAUSE_OUTCOME_MS,
          timer: window.setTimeout(() => this.finishPauseOutcome(false), PAUSE_OUTCOME_MS)
        };
      }
    }, PAUSE_MS);
  }

  private move = (event: PointerEvent): void => {
    if (document.hidden) return;
    const { scope } = this.context;
    const source = scope.source(event);
    if (scope.isExcluded(source)) { this.clear(); return; }
    const touch = event.pointerType === 'touch';
    if (touch) this.gestures.move(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!event.isPrimary) return;
    const now = performance.now();
    const target = scope.resolve(source)?.target;
    const control = touch ? undefined : scope.resolve(source, controlKinds);
    if (this.pauseOutcome && control?.element !== this.pauseOutcome.element) this.finishPauseOutcome(false);
    if (!touch) this.schedulePause(now, target, control);
    const previous = this.sample?.pointerId === event.pointerId ? this.sample : undefined;
    if (!previous) this.reversals = [];
    const elapsed = previous ? now - previous.time : Infinity;
    if (elapsed < SAMPLE_INTERVAL_MS) return;
    const current = pointerPoint(event);
    const dx = previous ? current.x - previous.x : 0;
    const dy = previous ? current.y - previous.y : 0;
    const speed = elapsed <= SPEED_RESET_MS ? Math.round(Math.hypot(dx, dy) * 1000 / elapsed) : 0;
    if (previous && speed >= REVERSAL_SPEED && previous.speed >= REVERSAL_SPEED && dx * previous.dx + dy * previous.dy < 0) {
      this.reversals = this.reversals.filter(time => now - time <= REVERSAL_WINDOW_MS);
      this.reversals.push(now);
      if (this.reversals.length >= REVERSALS_REPORTED) {
        this.context.emit({ kind: 'rapid_reversal', reversals: this.reversals.length }, target);
        this.reversals = [];
      }
    }
    this.sample = { pointerId: event.pointerId, x: current.x, y: current.y, time: now, dx, dy, speed };
    this.context.emit({ kind: 'pointer', ...current, speed }, target, sectionPosition(event, source, scope));
  };
}
