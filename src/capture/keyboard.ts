import type { CaptureContext } from './context.js';

/** How long a Tab or Enter/Space stays associated with the focus change or click that follows it. */
const KEY_ASSOCIATION_MS = 1000;

/** Input modality, keyboard focus order and keyboard activation. Key contents are never recorded. */
export class KeyboardCapture {
  input: 'keyboard' | 'pointer' | 'unknown' = 'unknown';
  private tabMove?: { direction: 'forward' | 'backward'; until: number };
  private activation?: { source: EventTarget; until: number };

  constructor(private readonly context: CaptureContext, private readonly onKey: () => void) {}

  attach(listen: AddEventListenerOptions): void {
    document.addEventListener('keydown', this.keydown, listen);
    if (this.context.settings.focus) document.addEventListener('focusin', this.focusin, listen);
  }

  /** A pointer press ends any keyboard sequence. */
  pointerPressed(): void {
    this.input = 'pointer';
    this.reset();
  }

  /** Whether an activation of `source` without a pointer click follows Enter/Space on it. Consumes the record. */
  takeActivation(source: EventTarget | null, pointerClick: boolean): true | undefined {
    const activation = this.activation;
    this.activation = undefined;
    return !pointerClick && activation?.source === source && performance.now() <= activation.until ? true : undefined;
  }

  reset(): void {
    this.tabMove = undefined;
    this.activation = undefined;
  }

  private keydown = (event: KeyboardEvent): void => {
    this.onKey();
    this.input = 'keyboard';
    if (!this.context.settings.focus) return;
    const source = this.context.scope.source(event);
    const until = performance.now() + KEY_ASSOCIATION_MS;
    this.tabMove = event.key === 'Tab' ? { direction: event.shiftKey ? 'backward' : 'forward', until } : undefined;
    this.activation = source && !this.context.scope.isExcluded(source) && (event.key === 'Enter' || event.key === ' ')
      ? { source, until } : undefined;
  };

  private focusin = (event: FocusEvent): void => {
    const source = this.context.scope.source(event);
    const target = this.context.scope.resolve(source)?.target;
    const move = this.tabMove;
    this.tabMove = undefined;
    if (!target || this.context.scope.isExcluded(source)) return;
    const direction = move && performance.now() <= move.until ? move.direction : undefined;
    this.context.emit({ kind: 'focus', input: this.input, direction }, target);
  };
}
