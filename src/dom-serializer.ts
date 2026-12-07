import { MAX_DOM_ATTRIBUTES, MAX_DOM_ATTRIBUTE_LENGTH, MAX_DOM_TEXT, MAX_DOM_VALUE_LENGTH, safeDomAttribute, safeDomStyle, safeDomTag, safeDomValue } from '../contracts/index.js';
import type { DomNode, DomPlaceholder, DomStyle } from '../contracts/index.js';
import { isSensitiveField, scrubText } from './auto-capture.js';

export interface SerializerOptions {
  /** Replace text with `*` outside `oculus-replay-unmask` areas. Default true. */
  maskAllText: boolean;
  /** Keep same-origin image URLs instead of sized placeholders. */
  images: boolean;
  /** Whether this element itself is excluded (`oculus-exclude` or an excluded annotation). */
  excluded: (element: Element) => boolean;
}

/** Text masking state inherited down the tree. `locked` comes from an explicit mask and cannot be undone. */
export type MaskState = { masked: boolean; locked: boolean };

/** Elements never recorded, not even as placeholders: they are invisible or executable. */
const SKIPPED = new Set(['script', 'noscript', 'template', 'style', 'link', 'meta', 'base', 'title', 'head', 'slot']);
const FRAMES = new Set(['iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal']);
const MEDIA = new Set(['canvas', 'video', 'audio']);
const FIELDS = new Set(['input', 'textarea', 'select']);
/** Attributes that carry human-readable text and are masked like text nodes. */
const TEXT_ATTRIBUTES = new Set(['alt', 'title', 'placeholder', 'aria-label', 'aria-description', 'aria-valuetext',
  'aria-placeholder', 'aria-roledescription', 'label', 'summary', 'abbr', 'content', 'datetime', 'download', 'name']);
const URL_ATTRIBUTES = new Set(['href', 'src', 'xlink:href', 'poster', 'background', 'cite', 'longdesc', 'data', 'action']);
const IMAGE_URL_ATTRIBUTES = new Set(['src', 'poster', 'background', 'data']);
const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'submit', 'button', 'reset', 'image', 'file', 'range', 'color', 'hidden']);

const MASK = ['data-oculus-mask', 'oculus-replay-mask'];
const UNMASK = ['oculus-replay-unmask', 'data-oculus-unmask'];
const hasAny = (element: Element, names: string[]) => names.some(name => element.getAttribute(name) !== null);

export const maskText = (text: string) => text.replace(/\S/g, '*');
const maskValue = (length: number) => '*'.repeat(Math.min(length, MAX_DOM_VALUE_LENGTH));
export const tagOf = (element: Element) => {
  const name = element.localName ?? element.tagName;
  // HTML names are case-insensitive; SVG names such as linearGradient keep their case.
  return element.namespaceURI && element.namespaceURI !== 'http://www.w3.org/1999/xhtml' ? name : name.toLowerCase();
};

/** The masking state for children of `element`, given the state of its parent. */
export function childState(element: Element, parent: MaskState, options: SerializerOptions): MaskState {
  if (parent.locked || hasAny(element, MASK) || element.getAttribute('contenteditable') !== null && element.getAttribute('contenteditable') !== 'false') {
    return { masked: true, locked: true };
  }
  return hasAny(element, UNMASK) ? { masked: false, locked: false } : parent;
}

/** The masking state inside `element`, computed from its ancestors. */
export function stateAt(element: Element | null, options: SerializerOptions): MaskState {
  const chain: Element[] = [];
  for (let node = element; node; node = node.parentElement) chain.unshift(node);
  return chain.reduce((state, node) => childState(node, state, options), { masked: options.maskAllText, locked: false } as MaskState);
}

/** An absolute HTTP(S) URL without query or fragment, or undefined. `sameOrigin` also requires the page's origin. */
export function cleanUrl(value: string, sameOrigin: boolean, keepQuery = false): string | undefined {
  try {
    const url = new URL(value, location.href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    if (sameOrigin && url.origin !== location.origin) return;
    url.hash = '';
    if (!keepQuery) url.search = '';
    url.username = url.password = '';
    return url.href;
  } catch {
    return undefined;
  }
}

/**
 * Turns live DOM into replay nodes with stable IDs. Never records scripts, handlers, script URLs, frame or media
 * contents, form values (only their masked length), or text outside unmasked areas.
 */
export class DomSerializer {
  ids = new WeakMap<Node, number>();
  /** Excluded and unrecordable elements whose subtree is a placeholder. */
  placeholders = new WeakSet<Node>();
  private nextId = 1;
  private readonly encoder = new TextEncoder();

  constructor(readonly options: SerializerOptions) {}

  idOf(node: Node): number | undefined {
    return this.ids.get(node);
  }

  private assign(node: Node): number {
    let id = this.ids.get(node);
    if (id === undefined) this.ids.set(node, id = this.nextId++);
    return id;
  }

  size(value: unknown): number {
    return this.encoder.encode(JSON.stringify(value)).length;
  }

  /**
   * Appends `node` and its recordable descendants to `out` in document order, spending at most `budget.left` bytes.
   * Returns false once the budget is exhausted.
   */
  serialize(node: Node, parent: number, state: MaskState, out: DomNode[], budget: { left: number }): boolean {
    let record: DomNode | undefined;
    let children: MaskState | undefined;
    if (node.nodeType === 3) {
      const element = node.parentElement;
      if (element && (SKIPPED.has(tagOf(element)) || tagOf(element) === 'textarea')) return true;
      const data = (node as Text).data;
      let text = state.masked ? maskText(data) : data;
      if (!safeDomValue(text, Infinity)) text = maskText(text);
      record = { id: this.assign(node), parent, text: text.slice(0, MAX_DOM_TEXT) };
    } else if (node.nodeType === 1) {
      const element = node as Element;
      const tag = tagOf(element);
      if (SKIPPED.has(tag.toLowerCase())) return true;
      const placeholder: DomPlaceholder | undefined = this.options.excluded(element) ? 'excluded'
        : FRAMES.has(tag) ? 'frame' : MEDIA.has(tag) ? 'media'
          : tag === 'img' && !this.imageUrl(element) ? 'image' : undefined;
      if (placeholder) {
        const rect = element.getBoundingClientRect();
        const attrs = this.attributes(element, { masked: true, locked: true }, ['class', 'style', 'width', 'height']);
        record = {
          id: this.assign(element), parent, tag: safeDomTag(tag) ? tag : 'div', placeholder,
          width: Math.max(0, Math.round(rect.width)), height: Math.max(0, Math.round(rect.height)),
          ...(attrs ? { attrs } : {})
        };
        this.placeholders.add(element);
      } else {
        if (!safeDomTag(tag)) return true;
        children = childState(element, state, this.options);
        const attrs = this.attributes(element, children);
        const field = this.field(element, children);
        record = { id: this.assign(element), parent, tag, ...(attrs ? { attrs } : {}), ...field };
      }
    } else return true;
    const cost = this.size(record);
    if (cost > budget.left) return false;
    budget.left -= cost;
    out.push(record);
    if (!children || tagOf(node as Element) === 'textarea') return true;
    for (const child of Array.from(node.childNodes)) {
      if (!this.serialize(child, record.id, children, out, budget)) return false;
    }
    return true;
  }

  /** Sanitized attributes, or undefined when none remain. `only` limits the names considered. */
  attributes(element: Element, state: MaskState, only?: string[]): Record<string, string> | undefined {
    const result: Record<string, string> = {};
    let count = 0;
    for (const name of only ?? element.getAttributeNames()) {
      if (count >= MAX_DOM_ATTRIBUTES) break;
      const value = this.attribute(element, name, state);
      if (value === undefined) continue;
      result[name] = value;
      count++;
    }
    return count ? result : undefined;
  }

  /** One sanitized attribute value, or undefined when the attribute must not be recorded. */
  attribute(element: Element, name: string, state: MaskState): string | undefined {
    const raw = element.getAttribute(name);
    if (raw === null) return;
    const lower = name.toLowerCase();
    if (lower.startsWith('on') || lower === 'value' || lower === 'srcdoc' || lower === 'srcset' || lower === 'nonce') return;
    if ((lower === 'checked' || lower === 'selected') && state.masked) return;
    let value = raw;
    if (URL_ATTRIBUTES.has(lower)) {
      if (/^#[\w.:-]{0,100}$/.test(raw)) value = raw;
      else if (lower === 'action') return;
      else if (IMAGE_URL_ATTRIBUTES.has(lower) || tagOf(element) === 'image' || tagOf(element) === 'use') {
        const url = this.options.images ? cleanUrl(raw, true) : undefined;
        if (!url) return;
        value = url;
      } else {
        const url = cleanUrl(raw, false);
        if (!url) return;
        value = url;
      }
    } else if (TEXT_ATTRIBUTES.has(lower)) {
      value = state.masked ? maskText(raw) : raw;
    } else if (lower.startsWith('data-') || lower === 'id' || lower === 'for' || lower.startsWith('aria-')) {
      value = scrubText(raw) === raw.trim() ? raw : scrubText(raw);
    }
    if (value.length > MAX_DOM_ATTRIBUTE_LENGTH || !safeDomAttribute(name, value)) return;
    return value;
  }

  private imageUrl(element: Element): string | undefined {
    const src = element.getAttribute('src');
    return this.options.images && src ? cleanUrl(src, true) : undefined;
  }

  /** The masked value length of a form field, plus `checked` for checkboxes in unmasked areas. */
  field(element: Element, state: MaskState): { value?: string; checked?: boolean } {
    const tag = tagOf(element);
    if (!FIELDS.has(tag) || isSensitiveField(element)) return {};
    const input = element as HTMLInputElement;
    const type = (element.getAttribute('type') ?? 'text').toLowerCase();
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
      return state.masked || typeof input.checked !== 'boolean' ? {} : { checked: input.checked };
    }
    if (tag === 'input' && NON_TEXT_INPUTS.has(type)) return {};
    if (tag === 'select') return {};
    const length = typeof input.value === 'string' ? input.value.length : 0;
    return { value: maskValue(length) };
  }

  /** Same-origin style sheet URLs and inline style sheet text, in document order, in pieces of at most `MAX_DOM_TEXT`. */
  styles(): DomStyle[] {
    const styles: DomStyle[] = [];
    for (const element of Array.from(document.querySelectorAll('style, link'))) {
      if (tagOf(element) === 'link') {
        const rel = (element.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
        const href = rel.includes('stylesheet') && element.getAttribute('href');
        const url = href ? cleanUrl(href, true, true) : undefined;
        if (url && safeDomValue(url)) styles.push({ href: url });
        continue;
      }
      this.styleText(element as HTMLStyleElement, styles);
    }
    return styles;
  }

  /** Appends one inline style sheet, preferring its rules so CSS-in-JS insertions are included. */
  styleText(element: HTMLStyleElement, styles: DomStyle[]): void {
    let rules: string[];
    try {
      rules = Array.from(element.sheet?.cssRules ?? []).flatMap(rule => {
        const imported = (rule as CSSImportRule).href;
        if (typeof imported === 'string' && (rule as CSSImportRule).styleSheet !== undefined) {
          const url = cleanUrl(imported, true, true);
          if (url) styles.push({ href: url });
          return [];
        }
        return [rule.cssText];
      });
      if (!element.sheet) rules = [element.textContent ?? ''];
    } catch {
      rules = [element.textContent ?? ''];
    }
    let chunk = '';
    const push = () => { if (chunk && safeDomStyle(chunk)) styles.push({ text: chunk }); chunk = ''; };
    for (const rule of rules) {
      if (rule.length > MAX_DOM_TEXT || !safeDomStyle(rule)) continue;
      if (chunk.length + rule.length + 1 > MAX_DOM_TEXT) push();
      chunk += (chunk ? '\n' : '') + rule;
    }
    push();
  }
}
