import type { Target } from '../../contracts/index.js';
import { isLabel } from '../../contracts/index.js';
import { annotation, formKinds } from '../targets.js';
import type { CaptureContext } from './context.js';

const FIELD = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea';

type Field = { element: HTMLInputElement; form: Target; field: string; since: number; corrections: number; invalid: boolean };

/**
 * Start, submit and abandonment of annotated forms, and one `form_field` event per visit to a field: time in the
 * field, corrections (deletions), whether it failed validation and whether it was left filled. Values are never read;
 * `filled` only checks whether the field is empty.
 */
export class FormCapture {
  private readonly started = new Map<Element, Target>();
  private readonly lastField = new Map<Element, string>();
  private field?: Field;

  constructor(private readonly context: CaptureContext) {}

  attach(listen: AddEventListenerOptions): void {
    const capture = { ...listen, capture: true };
    document.addEventListener('input', this.input, listen);
    document.addEventListener('submit', this.submit, capture);
    if (this.context.settings.formFields === false) return;
    document.addEventListener('focusin', this.focus, capture);
    document.addEventListener('focusout', this.blur, capture);
    document.addEventListener('invalid', this.invalid, capture);
  }

  /** Reports every edited form without a submit as abandoned, with the last field edited. */
  abandon(): void {
    this.finishField();
    for (const [element, target] of this.started) {
      const field = this.lastField.get(element);
      this.context.emit(field ? { kind: 'form_abandon', field } : { kind: 'form_abandon' }, target);
    }
    this.started.clear();
    this.lastField.clear();
  }

  clear(): void {
    this.started.clear();
    this.lastField.clear();
    this.field = undefined;
  }

  /** A stable, value-free label: `oculus-field`, then `name`, then `id`, then the field's position in its form. */
  private label(element: HTMLInputElement, form: Element): string {
    for (const candidate of [element.getAttribute('oculus-field'), element.name, element.id]) {
      const clean = candidate?.trim().replace(/[^a-zA-Z0-9._:/-]+/g, '-').slice(0, 80);
      if (clean && isLabel(clean)) return clean;
    }
    return 'field-' + (Array.from(form.querySelectorAll(FIELD)).indexOf(element) + 1);
  }

  private resolveField(event: Event): { element: HTMLInputElement; form: { element: Element; target: Target } } | undefined {
    const { scope } = this.context;
    const source = scope.source(event);
    if (!(source instanceof Element) || typeof source.matches !== 'function' || !source.matches(FIELD) || scope.isExcluded(source)) return;
    const form = scope.resolve(source, formKinds);
    if (!form) return;
    return { element: source as HTMLInputElement, form };
  }

  private focus = (event: Event): void => {
    const resolved = this.resolveField(event);
    if (!resolved) return;
    if (this.field?.element === resolved.element) return;
    this.finishField();
    this.field = {
      element: resolved.element, form: resolved.form.target, field: this.label(resolved.element, resolved.form.element),
      since: performance.now(), corrections: 0, invalid: false
    };
  };

  private blur = (event: Event): void => {
    if (this.field && this.context.scope.source(event) === this.field.element) this.finishField();
  };

  private invalid = (event: Event): void => {
    const resolved = this.resolveField(event);
    if (!resolved) return;
    if (this.field?.element === resolved.element) {
      this.field.invalid = true;
      return;
    }
    // Validation on submit flags fields the visitor never focused.
    this.context.emit({
      kind: 'form_field', field: this.label(resolved.element, resolved.form.element), durationMs: 0, corrections: 0,
      invalid: true, filled: this.filled(resolved.element)
    }, resolved.form.target);
  };

  private filled(element: HTMLInputElement): boolean {
    if (element.type === 'checkbox' || element.type === 'radio') return element.checked;
    return (element.value?.length ?? 0) > 0;
  }

  private finishField(): void {
    const field = this.field;
    if (!field) return;
    this.field = undefined;
    this.context.emit({
      kind: 'form_field', field: field.field, durationMs: Math.round(performance.now() - field.since),
      corrections: field.corrections, invalid: field.invalid, filled: this.filled(field.element)
    }, field.form);
  }

  private input = (event: Event): void => {
    const { scope } = this.context;
    const source = scope.source(event);
    if (scope.isExcluded(source)) return;
    if (this.field && source === this.field.element && (event as InputEvent).inputType?.startsWith('delete')) this.field.corrections++;
    const form = scope.resolve(source, formKinds);
    if (form?.element.tagName !== 'FORM') return;
    if (this.field && source === this.field.element) this.lastField.set(form.element, this.field.field);
    if (this.started.has(form.element)) return;
    this.started.set(form.element, form.target);
    this.context.emit({ kind: 'form_start' }, form.target);
  };

  private submit = (event: Event): void => {
    const { scope } = this.context;
    const source = scope.source(event);
    if (!(source instanceof Element) || source.tagName !== 'FORM' || scope.isExcluded(source)) return;
    const target = annotation(source, 'form') ?? scope.auto?.derive(source)?.target;
    if (!target) return;
    this.finishField();
    this.started.delete(source);
    this.lastField.delete(source);
    this.context.emit({ kind: 'form_submit' }, target);
  };
}
