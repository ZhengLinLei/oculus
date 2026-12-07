import type { Target } from '../contracts/index.js';
import { targetKinds, telemetryLabel } from '../contracts/index.js';
import { AutoCapture } from './auto-capture.js';
import type { AutoCaptureOptions, AutoSource } from './auto-capture.js';
import type { Oculus } from './index.js';

export function annotate(element: Element, target: Target): () => void {
  if (!targetKinds.includes(target.kind) || !telemetryLabel.test(target.id)) throw new TypeError('Invalid annotation');
  const attribute = 'oculus-' + target.kind;
  const previous = element.getAttribute(attribute);
  element.setAttribute(attribute, target.id);
  return () => {
    if (element.getAttribute(attribute) !== target.id) return;
    if (previous === null) element.removeAttribute(attribute);
    else element.setAttribute(attribute, previous);
  };
}

export function inspectAnnotations(root: ParentNode = document) {
  const selector = targetKinds.map(kind => '[oculus-' + kind + ']').join(',');
  const ids = new Set<string>();
  const issues: { issue: 'invalid' | 'duplicate' | 'outside_section'; target: Target; element: Element }[] = [];
  for (const element of root.querySelectorAll(selector)) {
    for (const kind of targetKinds) {
      const id = element.getAttribute('oculus-' + kind);
      if (id === null) continue;
      const target = { kind, id };
      const key = kind + '/' + id;
      if (!telemetryLabel.test(id)) issues.push({ issue: 'invalid', target, element });
      else if (ids.has(key)) issues.push({ issue: 'duplicate', target, element });
      ids.add(key);
      if (kind !== 'section' && !element.closest('[oculus-section]')) issues.push({ issue: 'outside_section', target, element });
    }
  }
  return issues;
}

export function bindRoutes(oculus: Oculus, subscribe: (onRoute: (page: string) => void) => () => void): () => void {
  return subscribe(page => oculus.pageView(page));
}

export async function confirmedAction<T>(
  oculus: Oculus,
  name: string,
  execute: () => Promise<T>,
  target?: Target
): Promise<T> {
  const action = oculus.beginAction(name, target);
  try {
    const result = await execute();
    oculus.finishAction(action, 'success');
    return result;
  } catch (error) {
    oculus.finishAction(action, 'error');
    throw error;
  }
}

/**
 * Lists the automatic targets `autoCapture` would derive under `root`, with how each ID was derived, so integrators
 * can review them before enabling capture. Annotated elements are skipped; repeated IDs are reported as duplicates.
 */
export function inspectAutoTargets(root: ParentNode = document, options: AutoCaptureOptions = {}) {
  const auto = new AutoCapture(options);
  const seen = new Set<string>();
  const annotated = targetKinds.map(kind => '[oculus-' + kind + ']').join(',');
  const results: { target: Target; via: AutoSource; duplicate: boolean; element: Element }[] = [];
  for (const element of root.querySelectorAll('*')) {
    if (element.matches(annotated)) continue;
    const derived = auto.derive(element);
    if (!derived) continue;
    const key = derived.target.kind + '/' + derived.target.id;
    results.push({ target: derived.target, via: derived.via, duplicate: seen.has(key), element });
    seen.add(key);
  }
  return results;
}
