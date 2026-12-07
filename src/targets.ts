import { isLabel, targetKinds } from '../contracts/index.js';
import type { Point, SectionPosition, Target } from '../contracts/index.js';
import type { AutoCapture } from './auto-capture.js';

export type ResolvedTarget = { element: Element; target: Target };

export const sectionKinds = ['section'] as const;
export const formKinds = ['form'] as const;
export const controlKinds = ['btn', 'a'] as const;

/** Reads a valid `oculus-<kind>` annotation from one element. */
export function annotation(element: Element, kind: Target['kind']): Target | undefined {
  const id = element.getAttribute('oculus-' + kind);
  return isLabel(id) ? { kind, id } : undefined;
}

/** The parent element, crossing from an opted-in (`oculus-shadow`) shadow root to its host. */
export function parentOf(element: Element): Element | null {
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode?.();
  return typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot &&
    root.host.hasAttribute('oculus-shadow') ? root.host : null;
}

/** Annotated targets that automatic controls may refine: a button inside an annotated section resolves to the button. */
const refinable = (annotated: Target['kind'], auto: Target['kind']) =>
  annotated !== 'btn' && annotated !== 'a' && (auto === 'btn' || auto === 'a' || auto === 'form' && annotated !== 'form');

/**
 * The nearest annotated element of one of `kinds`, starting at `start`. With automatic capture, an unannotated
 * control closer than the annotated element is used instead; annotations always win on the same element, and an
 * annotated button or link is never replaced by an automatic target.
 */
export function resolveTarget(start: EventTarget | null, kinds: readonly Target['kind'][] = targetKinds, auto?: AutoCapture): ResolvedTarget | undefined {
  let automatic: ResolvedTarget | undefined;
  for (let node = start instanceof Element ? start : null; node; node = parentOf(node)) {
    for (const kind of kinds) {
      const target = annotation(node, kind);
      if (target) return automatic && refinable(kind, automatic.target.kind) ? automatic : { element: node, target };
    }
    if (auto && !automatic) {
      const derived = auto.derive(node);
      if (derived && kinds.includes(derived.target.kind)) automatic = { element: node, target: derived.target };
    }
  }
  return automatic;
}

/** The event position relative to the nearest annotated (or automatic) section, rounded to 0.001. */
export function sectionPosition(event: MouseEvent, source = event.target, scope?: TargetScope): SectionPosition | undefined {
  const section = resolveTarget(source, sectionKinds, scope?.auto);
  if (!section) return;
  const rect = section.element.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  if (x >= 0 && x <= 1 && y >= 0 && y <= 1) return { id: section.target.id, x: round(x), y: round(y) };
}

export function pointerPoint(event: MouseEvent): Point {
  const pointer = (event as PointerEvent).pointerType;
  return {
    x: Math.round(event.clientX), y: Math.round(event.clientY),
    width: window.innerWidth, height: window.innerHeight,
    pointer: pointer === 'mouse' || pointer === 'touch' || pointer === 'pen' ? pointer : 'unknown'
  };
}

/** Applies the integrator's shadow-root opt-in and exclusion rules to DOM events. */
export class TargetScope {
  constructor(private readonly shadow: boolean, private readonly excludedIds: ReadonlySet<string>, readonly auto?: AutoCapture) {}

  /** The nearest target of one of `kinds`, including automatic targets when `autoCapture` is enabled. */
  resolve(start: EventTarget | null, kinds: readonly Target['kind'][] = targetKinds): ResolvedTarget | undefined {
    return resolveTarget(start, kinds, this.auto);
  }

  /** The event's element, retargeted into opted-in open shadow roots when shadow capture is enabled. */
  source(event: Event): EventTarget | null {
    if (!this.shadow) return event.target;
    let candidate = event.target;
    const path = event.composedPath();
    for (let index = path.indexOf(event.target as EventTarget) - 1; index >= 0; index--) {
      const current = path[index];
      if (typeof ShadowRoot !== 'undefined' && current instanceof ShadowRoot &&
        !current.host.hasAttribute('oculus-shadow')) break;
      if (current instanceof Element) candidate = current;
    }
    return candidate;
  }

  /** Whether the element is inside an `oculus-exclude` subtree or an annotation listed in `excludedIds`. */
  isExcluded(element: EventTarget | null): boolean {
    for (let node = element instanceof Element ? element : null; node; node = parentOf(node)) {
      if (node.getAttribute('oculus-exclude') !== null) return true;
      if (this.excludedIds.size && targetKinds.some(kind => this.excludedIds.has(node!.getAttribute('oculus-' + kind) ?? ''))) {
        return true;
      }
    }
    return false;
  }

  /** Whether this element itself (not an ancestor) carries `oculus-exclude` or an excluded annotation. */
  excludesElement(element: Element): boolean {
    return element.getAttribute('oculus-exclude') !== null ||
      this.excludedIds.size > 0 && targetKinds.some(kind => this.excludedIds.has(element.getAttribute('oculus-' + kind) ?? ''));
  }

  excludesId(id: string | undefined): boolean {
    return id !== undefined && this.excludedIds.has(id);
  }
}
