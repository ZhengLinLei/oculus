import type { Target } from '../../contracts/index.js';
import { annotation } from '../targets.js';
import type { CaptureContext } from './context.js';

const SECTION_THRESHOLD = 0.25;
const watchedAttributes = { childList: true, subtree: true, attributes: true, attributeFilter: ['oculus-section', 'oculus-exclude', 'oculus-shadow'] };

const AUTO_SECTIONS = 'main, nav, header, footer, section, dialog, [role="region"], [role="dialog"], [role="alertdialog"], ' +
  '[role="navigation"], [role="main"], [role="banner"], [role="contentinfo"]';

type Section = { target: Target; since?: number };

/** Time the document is visible, and time each annotated section is at least 25% in view while it is. */
export class VisibilityCapture {
  private visibleSince?: number;
  private readonly sections = new Map<Element, Section>();
  private intersections?: IntersectionObserver;
  private mutations?: MutationObserver;

  constructor(private readonly context: CaptureContext) {}

  /** Starts a visible interval if the document is visible and none is open. */
  open(): void {
    if (document.hidden || this.visibleSince !== undefined) return;
    this.visibleSince = performance.now();
    // Re-observing produces a fresh intersection entry for each section.
    for (const element of this.sections.keys()) {
      this.intersections?.unobserve(element);
      this.intersections?.observe(element);
    }
  }

  /** Reports the open page interval and every open section interval. */
  close(): void {
    if (this.visibleSince === undefined) return;
    this.context.emit({ kind: 'page_visible', durationMs: Math.round(performance.now() - this.visibleSince) });
    this.visibleSince = undefined;
    for (const section of this.sections.values()) this.finishSection(section);
  }

  /** Tracks annotated sections in the document and opted-in shadow roots, following DOM changes. */
  observeSections(): void {
    if (!('IntersectionObserver' in window)) return;
    const intersections = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const section = this.sections.get(entry.target);
        if (!section) continue;
        this.finishSection(section);
        if (entry.isIntersecting && entry.intersectionRatio >= SECTION_THRESHOLD && this.visibleSince !== undefined) {
          section.since = performance.now();
        }
      }
    }, { threshold: SECTION_THRESHOLD });
    this.intersections = intersections;
    const mutations = new MutationObserver(() => this.syncSections(intersections, mutations));
    this.mutations = mutations;
    mutations.observe(document.documentElement, watchedAttributes);
    this.syncSections(intersections, mutations);
  }

  /** Stops observing without reporting open section intervals. */
  disconnect(): void {
    this.intersections?.disconnect();
    this.mutations?.disconnect();
    this.sections.clear();
  }

  /** Forgets the open page interval without reporting it. */
  discard(): void {
    this.disconnect();
    this.visibleSince = undefined;
  }

  private syncSections(intersections: IntersectionObserver, mutations: MutationObserver): void {
    const { scope, settings } = this.context;
    const roots: ParentNode[] = [document];
    if (settings.shadow) {
      for (const root of roots) {
        for (const host of root.querySelectorAll('[oculus-shadow]')) {
          if (!host.shadowRoot) continue;
          roots.push(host.shadowRoot);
          mutations.observe(host.shadowRoot, watchedAttributes);
        }
      }
    }
    const auto = scope.auto;
    const selector = auto ? '[oculus-section],' + AUTO_SECTIONS : '[oculus-section]';
    const targetOf = (element: Element) => annotation(element, 'section') ??
      (auto && element.getAttribute('oculus-section') === null ? auto.derive(element)?.target : undefined);
    const elements = new Set(roots.flatMap(root => Array.from(root.querySelectorAll(selector))));
    for (const [element, section] of this.sections) {
      if (elements.has(element) && targetOf(element)?.id === section.target.id && !scope.isExcluded(element)) continue;
      this.finishSection(section);
      intersections.unobserve(element);
      this.sections.delete(element);
    }
    for (const element of elements) {
      if (this.sections.has(element)) continue;
      const target = targetOf(element);
      if (!target || target.kind !== 'section' || scope.isExcluded(element)) continue;
      this.sections.set(element, { target });
      intersections.observe(element);
    }
  }

  private finishSection(section: Section): void {
    if (section.since === undefined) return;
    this.context.emit({ kind: 'section_visible', durationMs: Math.round(performance.now() - section.since) }, section.target);
    section.since = undefined;
  }
}
