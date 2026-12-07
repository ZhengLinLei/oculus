import type { Target } from '../../contracts/index.js';
import { annotation, formKinds } from '../targets.js';
import type { CaptureContext } from './context.js';

/** Start, submit and abandonment of annotated forms. Field values are never read. */
export class FormCapture {
  private readonly started = new Map<Element, Target>();

  constructor(private readonly context: CaptureContext) {}

  attach(listen: AddEventListenerOptions): void {
    document.addEventListener('input', this.input, listen);
    document.addEventListener('submit', this.submit, { ...listen, capture: true });
  }

  /** Reports every edited form without a submit as abandoned. */
  abandon(): void {
    for (const target of this.started.values()) this.context.emit({ kind: 'form_abandon' }, target);
    this.started.clear();
  }

  clear(): void {
    this.started.clear();
  }

  private input = (event: Event): void => {
    const { scope } = this.context;
    const source = scope.source(event);
    if (scope.isExcluded(source)) return;
    const form = scope.resolve(source, formKinds);
    if (form?.element.tagName !== 'FORM' || this.started.has(form.element)) return;
    this.started.set(form.element, form.target);
    this.context.emit({ kind: 'form_start' }, form.target);
  };

  private submit = (event: Event): void => {
    const { scope } = this.context;
    const source = scope.source(event);
    if (!(source instanceof Element) || source.tagName !== 'FORM' || scope.isExcluded(source)) return;
    const target = annotation(source, 'form') ?? scope.auto?.derive(source)?.target;
    if (!target) return;
    this.started.delete(source);
    this.context.emit({ kind: 'form_submit' }, target);
  };
}
