import { MAX_DOM_MUTATIONS, MAX_DOM_NODES, MAX_DOM_PARTS } from '../../contracts/index.js';
import type { DomMutation, DomNode, DomStyle } from '../../contracts/index.js';
import { DomSerializer, cleanUrl, stateAt, tagOf } from '../dom-serializer.js';
import type { CaptureContext } from './context.js';
import { randomId } from '../uuid.js';

export interface DomReplayOptions {
  /** `body` (default) records the whole page; `annotated` records only `[oculus-replay]` subtrees. */
  roots?: 'body' | 'annotated';
  /** Default true: text is replaced by `*` except inside `oculus-replay-unmask` / `data-oculus-unmask`. */
  maskAllText?: boolean;
  /** `none` (default) records images as sized placeholders; `same-origin` keeps same-origin URLs without query. */
  images?: 'none' | 'same-origin';
  /** Default true: record same-origin style sheet URLs and inline style sheet text so the player can render. */
  styles?: boolean;
  /** Serialized snapshot budget in bytes. Default 512 KiB, at most 1 MiB. Larger pages are truncated. */
  maxSnapshotBytes?: number;
  /** Mutation budget per minute in bytes. Default 1 MiB. Past it, recording pauses until a new snapshot. */
  maxMutationBytesPerMinute?: number;
}

/** Bytes of nodes, styles or mutations per event, keeping each request well under the 48 KiB SDK body limit. */
export const DOM_CHUNK_BYTES = 24 * 1024;
const DEFAULT_SNAPSHOT_BYTES = 512 * 1024;
const MAX_SNAPSHOT_BYTES = 1024 * 1024;
const DEFAULT_MUTATION_BYTES = 1024 * 1024;
const FLUSH_MS = 500;
const WINDOW_MS = 60_000;

type Item = { node: DomNode } | { style: DomStyle };

/** Splits items into consecutive parts of at most `bytes` and `MAX_DOM_NODES` entries. */
export function chunk<T>(items: T[], size: (item: T) => number, bytes = DOM_CHUNK_BYTES, max = MAX_DOM_NODES): T[][] {
  const parts: T[][] = [];
  let current: T[] = [];
  let used = 0;
  for (const item of items) {
    const cost = size(item);
    if (current.length && (used + cost > bytes || current.length >= max)) {
      parts.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += cost;
  }
  if (current.length) parts.push(current);
  return parts;
}

/**
 * DOM recording: one chunked `dom_snapshot` per page view, then batched `dom_mutations`.
 * See docs/session-replay.md for what is and is not recorded.
 */
export class DomReplayCapture {
  private readonly options: DomReplayOptions;
  private serializer?: DomSerializer;
  private observer?: MutationObserver;
  private snapshot = '';
  private roots: Element[] = [];
  private timer?: number;
  private resumeTimer?: number;
  private removals: DomMutation[] = [];
  private added = new Set<Node>();
  private attributes = new Map<Element, Set<string>>();
  private texts = new Set<Node>();
  private values = new Set<Element>();
  private scrolls = new Set<Element>();
  private windowStart = 0;
  private windowBytes = 0;
  private listen?: AddEventListenerOptions;

  constructor(private readonly context: CaptureContext) {
    const setting = context.settings.domReplay;
    this.options = typeof setting === 'object' ? setting : {};
  }

  private get enabled(): boolean {
    return !!this.context.settings.domReplay && typeof MutationObserver !== 'undefined' && typeof document !== 'undefined';
  }

  attach(listen: AddEventListenerOptions): void {
    if (!this.enabled) return;
    this.listen = listen;
    document.addEventListener('input', this.input, { ...listen, capture: true });
    document.addEventListener('change', this.input, { ...listen, capture: true });
    document.addEventListener('scroll', this.scroll, { ...listen, capture: true });
  }

  /** Records a full snapshot for a new page view and starts observing changes. */
  beginPage(): void {
    if (!this.enabled || !this.listen) return;
    this.disconnect();
    this.takeSnapshot();
  }

  /** Sends pending changes now, e.g. when the page is hidden. */
  flush = (): void => {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.serializer || !this.observer) return;
    this.collect(this.observer.takeRecords());
    const mutations = this.pending();
    if (!mutations.length) return;
    const size = this.serializer.size(mutations);
    const now = Date.now();
    if (now - this.windowStart >= WINDOW_MS) {
      this.windowStart = now;
      this.windowBytes = 0;
    }
    const limit = this.options.maxMutationBytesPerMinute ?? DEFAULT_MUTATION_BYTES;
    if (this.windowBytes + size > limit) {
      // Too many changes: stop until the window ends, then start over from a fresh snapshot.
      this.disconnect();
      this.resumeTimer = window.setTimeout(() => this.beginPage(), Math.max(0, this.windowStart + WINDOW_MS - now));
      return;
    }
    this.windowBytes += size;
    const serializer = this.serializer;
    const split = mutations.flatMap(mutation => mutation.op !== 'add' ? [mutation]
      : chunk(mutation.nodes, node => serializer.size(node)).map((nodes, index): DomMutation =>
        index === 0 && mutation.next !== undefined ? { op: 'add', nodes, next: mutation.next } : { op: 'add', nodes }));
    for (const part of chunk(split, mutation => serializer.size(mutation), DOM_CHUNK_BYTES, MAX_DOM_MUTATIONS)) {
      this.context.emit({ kind: 'dom_mutations', snapshot: this.snapshot, mutations: part });
    }
  };

  stop(): void {
    this.disconnect();
    this.listen = undefined;
  }

  private disconnect(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    window.clearTimeout(this.timer);
    window.clearTimeout(this.resumeTimer);
    this.timer = this.resumeTimer = undefined;
    this.clearPending();
  }

  private clearPending(): void {
    this.removals = [];
    this.added.clear();
    this.attributes.clear();
    this.texts.clear();
    this.values.clear();
    this.scrolls.clear();
  }

  private takeSnapshot(): void {
    if (!document.body) return;
    const { scope } = this.context;
    const serializer = new DomSerializer({
      maskAllText: this.options.maskAllText !== false,
      images: this.options.images === 'same-origin',
      excluded: element => scope.excludesElement(element)
    });
    this.serializer = serializer;
    this.snapshot = randomId();
    const roots = this.options.roots === 'annotated'
      ? Array.from(document.querySelectorAll('[oculus-replay]')).filter(root => !scope.isExcluded(root) &&
        !Array.from(document.querySelectorAll('[oculus-replay]')).some(other => other !== root && other.contains(root)))
      : [document.body];
    this.roots = roots;
    const budget = { left: Math.min(MAX_SNAPSHOT_BYTES, Math.max(1024, this.options.maxSnapshotBytes ?? DEFAULT_SNAPSHOT_BYTES)) };
    const styles = this.options.styles === false ? [] : serializer.styles();
    const keptStyles: DomStyle[] = [];
    for (const style of styles) {
      const cost = serializer.size(style);
      if (cost > budget.left) break;
      budget.left -= cost;
      keptStyles.push(style);
    }
    const nodes: DomNode[] = [];
    let complete = keptStyles.length === styles.length;
    for (const root of roots) {
      if (!complete) break;
      // An `oculus-replay` root inside a masked area keeps the mask.
      const state = stateAt(root.parentElement, serializer.options);
      complete = serializer.serialize(root, 0, state, nodes, budget);
    }
    const items: Item[] = [...keptStyles.map(style => ({ style })), ...nodes.map(node => ({ node }))];
    const parts = chunk(items, item => serializer.size(item)).slice(0, MAX_DOM_PARTS);
    if (!parts.length) parts.push([]);
    const html = serializer.attributes(document.documentElement, { masked: true, locked: true }, ['class', 'lang', 'dir', 'style', 'data-theme']);
    parts.forEach((part, index) => {
      const partNodes = part.flatMap(item => 'node' in item ? [item.node] : []);
      const partStyles = part.flatMap(item => 'style' in item ? [item.style] : []);
      this.context.emit({
        kind: 'dom_snapshot', snapshot: this.snapshot, part: index, parts: parts.length,
        ...(partNodes.length ? { nodes: partNodes } : {}), ...(partStyles.length ? { styles: partStyles } : {}),
        ...(index === 0 ? {
          viewport: { width: window.innerWidth, height: window.innerHeight },
          scroll: { x: Math.round(window.scrollX ?? 0), y: Math.round(window.scrollY ?? 0) },
          origin: location.origin, ...(html ? { html } : {}), ...(complete ? {} : { truncated: true as const })
        } : {})
      });
    });
    this.observer = new MutationObserver(records => {
      this.collect(records);
      this.schedule();
    });
    for (const root of roots) {
      this.observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    }
    if (this.options.styles !== false && document.head) this.observer.observe(document.head, { childList: true });
  }

  private schedule(): void {
    if (this.timer === undefined && this.observer) this.timer = window.setTimeout(this.flush, FLUSH_MS);
  }

  private collect(records: MutationRecord[]): void {
    const serializer = this.serializer;
    if (!serializer) return;
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of Array.from(record.removedNodes)) {
          this.added.delete(node);
          const id = serializer.idOf(node);
          if (id !== undefined && serializer.idOf(record.target) !== undefined) {
            this.removals.push({ op: 'remove', id });
            serializer.ids.delete(node);
          }
        }
        for (const node of Array.from(record.addedNodes)) this.added.add(node);
      } else if (record.type === 'attributes' && record.attributeName) {
        const element = record.target as Element;
        const names = this.attributes.get(element) ?? new Set();
        names.add(record.attributeName);
        this.attributes.set(element, names);
      } else if (record.type === 'characterData') {
        this.texts.add(record.target);
      }
    }
  }

  /** Turns collected changes into mutations, reading the DOM as it is now. */
  private pending(): DomMutation[] {
    const serializer = this.serializer!;
    const { scope } = this.context;
    const mutations: DomMutation[] = this.removals;
    const styles: DomStyle[] = [];
    const added = [...this.added].filter(node => node.isConnected);
    const addedSet = new Set(added);
    const covered = (node: Node) => {
      for (let parent = node.parentNode; parent; parent = parent.parentNode) if (addedSet.has(parent)) return true;
      return false;
    };
    for (const node of added) {
      const parent = node.parentNode;
      const parentId = parent ? serializer.idOf(parent) : undefined;
      if (node.nodeType === 1 && ['style', 'link'].includes(tagOf(node as Element)) && this.options.styles !== false) {
        if (covered(node)) continue;
        if (tagOf(node as Element) === 'style') serializer.styleText(node as HTMLStyleElement, styles);
        else {
          const href = (node as Element).getAttribute('href');
          const rel = ((node as Element).getAttribute('rel') ?? '').toLowerCase();
          const url = href && rel.includes('stylesheet') ? cleanUrl(href, true, true) : undefined;
          if (url) styles.push({ href: url });
        }
        continue;
      }
      if (parentId === undefined || covered(node) || serializer.placeholders.has(parent!) ||
          scope.isExcluded(parent)) continue;
      let next: number | undefined;
      for (let sibling = node.nextSibling; sibling; sibling = sibling.nextSibling) {
        const id = addedSet.has(sibling) ? undefined : serializer.idOf(sibling);
        if (id !== undefined) { next = id; break; }
      }
      const nodes: DomNode[] = [];
      serializer.serialize(node, parentId, stateAt(parent as Element, serializer.options), nodes, { left: MAX_SNAPSHOT_BYTES });
      // Once serialized, the node is no longer "new": later siblings can use it as their anchor.
      addedSet.delete(node);
      if (nodes.length) mutations.push(next === undefined ? { op: 'add', nodes } : { op: 'add', nodes, next });
    }
    if (styles.length) mutations.push({ op: 'style', styles });
    for (const [element, names] of this.attributes) {
      const id = serializer.idOf(element);
      if (id === undefined || !element.isConnected || serializer.placeholders.has(element)) continue;
      const state = stateAt(element, serializer.options);
      for (const name of names) {
        const value = serializer.attribute(element, name, state);
        if (value !== undefined) mutations.push({ op: 'attr', id, name, value });
        else if (element.getAttribute(name) === null && /^[a-zA-Z_:][-a-zA-Z0-9_:.]{0,63}$/.test(name) && !/^on/i.test(name)) {
          mutations.push({ op: 'attr', id, name, value: null });
        }
      }
    }
    for (const node of this.texts) {
      const id = serializer.idOf(node);
      if (id === undefined || !node.isConnected) continue;
      const nodes: DomNode[] = [];
      serializer.serialize(node, 0, stateAt(node.parentElement, serializer.options), nodes, { left: MAX_SNAPSHOT_BYTES });
      const text = nodes[0] && 'text' in nodes[0] ? nodes[0].text : undefined;
      if (text !== undefined) mutations.push({ op: 'text', id, text });
    }
    for (const element of this.values) {
      const id = serializer.idOf(element);
      if (id === undefined || !element.isConnected) continue;
      const field = serializer.field(element, stateAt(element, serializer.options));
      if (field.value !== undefined || field.checked !== undefined) {
        mutations.push({ op: 'value', id, value: field.value ?? '', ...(field.checked !== undefined ? { checked: field.checked } : {}) });
      }
    }
    for (const element of this.scrolls) {
      const id = serializer.idOf(element);
      if (id === undefined || !element.isConnected) continue;
      mutations.push({ op: 'scroll', id, x: Math.round(element.scrollLeft), y: Math.round(element.scrollTop) });
    }
    this.clearPending();
    return mutations;
  }

  private input = (event: Event): void => {
    const element = event.target;
    if (!(element instanceof Element) || !this.serializer?.idOf(element)) return;
    this.values.add(element);
    this.schedule();
  };

  private scroll = (event: Event): void => {
    const element = event.target;
    if (!(element instanceof Element) || !this.serializer?.idOf(element)) return;
    this.scrolls.add(element);
    this.schedule();
  };
}
