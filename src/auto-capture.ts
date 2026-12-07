import { telemetryLabel } from '../contracts/index.js';
import type { Target } from '../contracts/index.js';

export interface AutoCaptureOptions {
  /** Selectors whose elements (and descendants) never receive an automatic target. */
  ignore?: string | readonly string[];
  /** Derive IDs from the short visible text of buttons and links. Default true. */
  useText?: boolean;
  /** Derive section targets for landmarks and named regions. Default true. */
  sections?: boolean;
  /**
   * Record a page view when the URL path changes through `history.pushState`, `replaceState` or back/forward.
   * `true` labels pages with the normalized path (`/orders/:id`); a function returns the label, or undefined to skip.
   */
  routes?: boolean | ((location: Location) => string | undefined);
}

/** How an automatic ID was derived, from most to least stable. */
export type AutoSource = 'testid' | 'id' | 'name' | 'text' | 'path';
export type AutoTarget = { element: Element; target: Target; via: AutoSource };

type Role = { kind: Target['kind']; prefix: string; text: boolean };

const TEST_IDS = ['data-testid', 'data-test', 'data-cy', 'data-test-id', 'data-qa'];
const MAX_TEXT = 40;
const roleKinds: Record<string, Role> = {
  button: { kind: 'btn', prefix: 'btn', text: true },
  link: { kind: 'a', prefix: 'a', text: true },
  tab: { kind: 'btn', prefix: 'tab', text: true },
  menuitem: { kind: 'btn', prefix: 'menuitem', text: true },
  menuitemcheckbox: { kind: 'btn', prefix: 'menuitem', text: true },
  menuitemradio: { kind: 'btn', prefix: 'menuitem', text: true },
  option: { kind: 'btn', prefix: 'option', text: true },
  checkbox: { kind: 'btn', prefix: 'checkbox', text: false },
  switch: { kind: 'btn', prefix: 'switch', text: false },
  radio: { kind: 'btn', prefix: 'radio', text: false },
  region: { kind: 'section', prefix: 'region', text: false },
  dialog: { kind: 'section', prefix: 'dialog', text: false },
  alertdialog: { kind: 'section', prefix: 'dialog', text: false },
  navigation: { kind: 'section', prefix: 'nav', text: false },
  main: { kind: 'section', prefix: 'main', text: false },
  banner: { kind: 'section', prefix: 'header', text: false },
  contentinfo: { kind: 'section', prefix: 'footer', text: false },
  form: { kind: 'form', prefix: 'form', text: false }
};
const tagKinds: Record<string, Role> = {
  button: roleKinds.button,
  summary: { kind: 'btn', prefix: 'summary', text: true },
  label: { kind: 'btn', prefix: 'label', text: true },
  select: { kind: 'btn', prefix: 'select', text: false },
  form: roleKinds.form,
  main: roleKinds.main,
  nav: roleKinds.navigation,
  header: roleKinds.banner,
  footer: roleKinds.contentinfo,
  section: { kind: 'section', prefix: 'section', text: false },
  dialog: roleKinds.dialog
};
const inputKinds: Record<string, Role> = {
  submit: roleKinds.button, button: roleKinds.button, reset: roleKinds.button, image: roleKinds.button,
  checkbox: roleKinds.checkbox, radio: roleKinds.radio
};
/** Landmarks that are usually unique on a page and may use their tag as the ID when unnamed. */
const landmarks = new Set(['main', 'nav', 'header', 'footer']);
/** Elements whose text is user input or not visible label text. */
const TEXT_EXCLUDED = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'OPTION']);

const lower = (element: Element) => (element.localName ?? element.tagName).toLowerCase();

/** Whether an element holds or labels a password or payment field. */
export function isSensitiveField(element: Element | null | undefined): boolean {
  if (!element) return false;
  const tag = lower(element);
  if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') return false;
  const type = (element.getAttribute('type') ?? '').toLowerCase();
  const autocomplete = (element.getAttribute('autocomplete') ?? '').toLowerCase();
  return type === 'password' || /(?:^|\s)cc-/.test(autocomplete) || autocomplete.includes('one-time-code');
}

/** Removes e-mail addresses, phone-like runs and words with four or more digits, then collapses whitespace. */
export function scrubText(text: string): string {
  return text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, ' ')
    .replace(/\+?\d[\d\s().-]{5,}\d/g, ' ')
    .split(/\s+/)
    .filter(word => (word.match(/\d/g)?.length ?? 0) < 4)
    .join(' ')
    .trim();
}

/** Lowercase ASCII slug of free text, or '' when nothing usable remains. */
export function slugify(text: string, max = 60): string {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/, '');
}

/** An integrator-authored identifier, kept case-sensitive, with characters outside the label pattern replaced. */
const cleanIdentifier = (value: string, max = 60) =>
  value.trim().replace(/[^a-zA-Z0-9._:-]+/g, '-').replace(/^[-.:]+|[-.:]+$/g, '').slice(0, max);

/** Whether an `id` attribute looks hand-written rather than generated (UUIDs, hashes, framework counters). */
export function stableId(id: string): boolean {
  if (!id || id.length > 64) return false;
  if (/[0-9a-f]{8}-?[0-9a-f]{4}/i.test(id) || /^[:«]|:r[0-9a-z]+:|«r/i.test(id)) return false;
  if (/^(?:ember|mui-|radix-|headlessui-|react-aria|rc-|ng-|cdk-|mat-|yui_|ext-|gwt-|j_id|__|downshift-|tippy-|popper-|swiper-|uid-|id-|v-)/i.test(id)) return false;
  const digits = id.match(/\d/g)?.length ?? 0;
  if (digits >= 3 || digits / id.length > 0.25) return false;
  // A run of mixed letters and digits, such as a CSS-module or build hash.
  return !(id.match(/[a-z0-9]{6,}/gi) ?? []).some(run => /\d/.test(run) && /[a-z]/i.test(run) && !/^[a-z]+\d{1,2}$/i.test(run));
}

/** Visible label text of an element, skipping form fields, masked and excluded descendants. */
export function visibleText(element: Element, limit = 200): string {
  let text = '';
  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (text.length > limit) return;
      if (child.nodeType === 3) text += (child as Text).data;
      else if (child.nodeType === 1) {
        const item = child as Element;
        if (TEXT_EXCLUDED.has(item.tagName.toUpperCase()) || item.getAttribute('contenteditable') !== null ||
            item.getAttribute('aria-hidden') === 'true' || masked(item)) continue;
        walk(item);
        text += ' ';
      }
    }
  };
  walk(element);
  return text.replace(/\s+/g, ' ').trim();
}

const masked = (element: Element) => element.getAttribute('data-oculus-mask') !== null ||
  element.getAttribute('oculus-replay-mask') !== null || element.getAttribute('oculus-exclude') !== null;

/** FNV-1a hash in base 36: a short, deterministic stand-in for a structural path. */
function hash(text: string): string {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return (value >>> 0).toString(36);
}

/** Derives stable, privacy-safe targets for unannotated interactive elements and named sections. */
export class AutoCapture {
  private cache = new WeakMap<Element, AutoTarget | null>();
  private readonly ignore: string;
  private readonly useText: boolean;
  private readonly sections: boolean;

  constructor(options: AutoCaptureOptions = {}) {
    const ignore = typeof options.ignore === 'string' ? [options.ignore] : options.ignore ?? [];
    this.ignore = ignore.filter(selector => typeof selector === 'string' && selector.trim()).join(',');
    this.useText = options.useText !== false;
    this.sections = options.sections !== false;
  }

  /** Forgets derived IDs, e.g. after a route change re-renders the page. */
  reset(): void {
    this.cache = new WeakMap();
  }

  /** The automatic target of one element, or undefined when it is not a candidate or derivation is not allowed. */
  derive(element: Element): AutoTarget | undefined {
    const cached = this.cache.get(element);
    if (cached !== undefined) return cached ?? undefined;
    let result: AutoTarget | undefined;
    try {
      result = this.compute(element);
    } catch {
      // An invalid ignore selector or an unusual element must not break capture.
    }
    this.cache.set(element, result ?? null);
    return result;
  }

  /** The role an element would be captured as, before privacy and naming rules. */
  role(element: Element): Role | undefined {
    const explicit = (element.getAttribute('role') ?? '').trim().split(/\s+/)[0].toLowerCase();
    if (explicit && Object.hasOwn(roleKinds, explicit)) return roleKinds[explicit];
    const tag = lower(element);
    if (tag === 'a') return element.getAttribute('href') !== null ? roleKinds.link : undefined;
    if (tag === 'input') {
      const type = (element.getAttribute('type') ?? 'text').toLowerCase();
      return Object.hasOwn(inputKinds, type) ? inputKinds[type] : undefined;
    }
    return Object.hasOwn(tagKinds, tag) ? tagKinds[tag] : undefined;
  }

  private compute(element: Element): AutoTarget | undefined {
    const role = this.role(element);
    if (!role || (role.kind === 'section' && !this.sections)) return;
    if (element.closest('[oculus-exclude],[data-oculus-mask],[oculus-replay-mask]')) return;
    if (this.ignore && element.closest(this.ignore)) return;
    if (isSensitiveField(element) || isSensitiveField(this.labelledControl(element))) return;
    const named = this.name(element, role);
    if (!named) return;
    const id = named.slug ? role.prefix + '.' + named.slug : role.prefix;
    if (!telemetryLabel.test(id)) return;
    return { element, target: { kind: role.kind, id, source: 'auto' }, via: named.via };
  }

  private name(element: Element, role: Role): { slug: string; via: AutoSource } | undefined {
    for (const attribute of TEST_IDS) {
      const value = cleanIdentifier(element.getAttribute(attribute) ?? '');
      if (value) return { slug: value, via: 'testid' };
    }
    const id = element.getAttribute('id') ?? '';
    if (stableId(id)) {
      const value = cleanIdentifier(id);
      if (value) return { slug: value, via: 'id' };
    }
    const label = slugify(scrubText(this.accessibleName(element)));
    if (label) return { slug: label, via: 'name' };
    if (role.text && this.useText) {
      const tag = lower(element);
      const raw = tag === 'input' ? element.getAttribute('value') ?? '' : visibleText(element, MAX_TEXT * 2);
      const clean = raw.length <= MAX_TEXT * 2 ? scrubText(raw) : '';
      const text = clean.length <= MAX_TEXT ? slugify(clean) : '';
      if (text) return { slug: text, via: 'text' };
    }
    if (role.kind === 'section') {
      // An unnamed page-level landmark is identified by its role alone ("main", "nav", "header", "footer").
      const pageLevel = role.prefix === 'main' || role.prefix === 'nav' || this.topLevel(element);
      return landmarks.has(role.prefix) && pageLevel ? { slug: '', via: 'path' } : undefined;
    }
    return { slug: 'h' + hash(this.path(element)), via: 'path' };
  }

  /** aria-label, aria-labelledby text, or the text of the label associated with a form control. */
  private accessibleName(element: Element): string {
    const aria = element.getAttribute('aria-label');
    if (aria?.trim()) return aria;
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy && typeof document !== 'undefined') {
      const text = labelledBy.split(/\s+/).map(id => document.getElementById(id))
        .filter((node): node is HTMLElement => !!node && !isSensitiveField(node))
        .map(node => visibleText(node)).join(' ');
      if (text.trim()) return text;
    }
    const tag = lower(element);
    if (tag === 'input' || tag === 'select') {
      const id = element.getAttribute('id');
      const label = (id && typeof document !== 'undefined' ? document.querySelector('label[for="' + id.replace(/["\\]/g, '') + '"]') : null) ??
        element.closest('label');
      if (label) return visibleText(label);
    }
    return '';
  }

  /** The control a label points to, so a label for a password field is not named either. */
  private labelledControl(element: Element): Element | null {
    if (lower(element) !== 'label') return null;
    const target = element.getAttribute('for');
    if (target && typeof document !== 'undefined') return document.getElementById(target);
    return element.querySelector?.('input, select, textarea') ?? null;
  }

  /** Whether a header or footer belongs to the page rather than to an article or section. */
  private topLevel(element: Element): boolean {
    const parent = element.parentElement;
    return !parent?.closest('article, aside, main, nav, section, [role="region"], [role="dialog"]');
  }

  /** Tag, role and position among same-tag siblings up to the nearest stable anchor, at most 12 levels. */
  private path(element: Element): string {
    const parts: string[] = [];
    for (let node: Element | null = element, depth = 0; node && depth < 12; node = node.parentElement, depth++) {
      const tag = lower(node);
      if (tag === 'body' || tag === 'html') break;
      const anchor = node !== element && (node.getAttribute('oculus-section') ?? (stableId(node.getAttribute('id') ?? '') ? node.getAttribute('id') : null));
      if (anchor) { parts.push('#' + anchor); break; }
      let index = 0;
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (lower(sibling) === tag) index++;
      }
      parts.push(tag + (node.getAttribute('role') ? '[' + node.getAttribute('role') + ']' : '') + ':' + index);
    }
    return parts.reverse().join('>');
  }
}

/** The page label for a URL path: numeric, UUID and hash-like segments become `:id`. */
export function routeLabel(pathname: string): string {
  const segments = pathname.split('/').filter(Boolean).map(segment => {
    let decoded = segment;
    try { decoded = decodeURIComponent(segment); } catch { /* keep the raw segment */ }
    if (/^\d+$/.test(decoded) || /[0-9a-f]{8}-?[0-9a-f]{4}/i.test(decoded) || (decoded.match(/\d/g)?.length ?? 0) >= 4 ||
        decoded.includes('@') || /^[0-9a-z_-]{16,}$/i.test(decoded) && /\d/.test(decoded)) return ':id';
    return slugify(decoded, 40) || ':id';
  });
  const label = ('/' + segments.join('/')).slice(0, 80).replace(/\/[^/]*$/, (tail, offset) => offset + tail.length > 80 ? '' : tail);
  return telemetryLabel.test(label) ? label : '/';
}

const LOCATION_EVENT = 'oculus:locationchange';

/** Patches the History API once per window so route changes dispatch one event that trackers can listen to. */
export function watchLocation(listener: () => void, signal: AbortSignal): void {
  const history = window.history as History & { __oculusPatched?: true };
  if (history && !history.__oculusPatched) {
    for (const method of ['pushState', 'replaceState'] as const) {
      const original = history[method];
      history[method] = function (this: History, ...args: Parameters<History['pushState']>) {
        const result = original.apply(this, args);
        window.dispatchEvent(new Event(LOCATION_EVENT));
        return result;
      };
    }
    Object.defineProperty(history, '__oculusPatched', { value: true });
  }
  window.addEventListener(LOCATION_EVENT, listener, { signal });
  window.addEventListener('popstate', listener, { signal });
}
