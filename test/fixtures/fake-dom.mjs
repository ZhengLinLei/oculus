// A small DOM for Node tests: elements, text, attributes, simple selectors (compound selectors and comma lists)
// and a MutationObserver that reports childList, attribute and text changes.

const observers = new Set();

function notify(target, record) {
  for (const observer of observers) {
    for (const { node, options } of observer.targets) {
      if (node !== target && !(options.subtree && node.contains(target))) continue;
      if (record.type === 'attributes' && !options.attributes) continue;
      if (record.type === 'characterData' && !options.characterData) continue;
      if (record.type === 'childList' && !options.childList) continue;
      observer.records.push({ addedNodes: [], removedNodes: [], ...record, target });
      if (!observer.scheduled) {
        observer.scheduled = true;
        queueMicrotask(() => {
          observer.scheduled = false;
          const records = observer.takeRecords();
          if (records.length && observer.targets.length) observer.callback(records, observer);
        });
      }
      break;
    }
  }
}

export class MutationObserver {
  targets = [];
  records = [];
  scheduled = false;
  constructor(callback) { this.callback = callback; observers.add(this); }
  observe(node, options) { this.targets.push({ node, options }); }
  disconnect() { this.targets = []; this.records = []; }
  takeRecords() { const records = this.records; this.records = []; return records; }
}

export class Node extends EventTarget {
  parentNode = null;
  childNodes = [];
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node.nodeType === 9;
  }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get previousElementSibling() {
    const siblings = this.parentNode?.childNodes ?? [];
    for (let index = siblings.indexOf(this) - 1; index >= 0; index--) if (siblings[index].nodeType === 1) return siblings[index];
    return null;
  }
  get textContent() { return this.childNodes.map(child => child.textContent).join(''); }
  contains(node) {
    for (let current = node; current; current = current.parentNode) if (current === this) return true;
    return false;
  }
  insertBefore(node, before) {
    node.parentNode?.removeChild(node);
    const index = before ? this.childNodes.indexOf(before) : -1;
    if (index < 0) this.childNodes.push(node);
    else this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    notify(this, { type: 'childList', addedNodes: [node] });
    return node;
  }
  appendChild(node) { return this.insertBefore(node, null); }
  append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? new Text(node) : node); }
  removeChild(node) {
    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
    notify(this, { type: 'childList', removedNodes: [node] });
    return node;
  }
  remove() { this.parentNode?.removeChild(this); }
  getRootNode() { let node = this; while (node.parentNode) node = node.parentNode; return node; }
}

export class Text extends Node {
  nodeType = 3;
  constructor(data) { super(); this.value = String(data); }
  get data() { return this.value; }
  set data(value) { this.value = value; notify(this, { type: 'characterData' }); }
  get textContent() { return this.value; }
}

function parseSelector(selector) {
  return selector.split(',').map(part => {
    const text = part.trim();
    const compound = { tag: null, id: null, classes: [], attributes: [], not: [], pseudo: [] };
    const pattern = /^([a-zA-Z*][\w-]*)|#([\w-]+)|\.([\w-]+)|\[\s*([\w:-]+)\s*(?:([~^$*]?=)\s*"?([^"\]]*)"?)?\s*\]|:not\(([^)]*)\)|:(disabled|invalid|checked)/y;
    let match;
    pattern.lastIndex = 0;
    while (pattern.lastIndex < text.length && (match = pattern.exec(text))) {
      if (match[1]) compound.tag = match[1].toLowerCase();
      else if (match[2]) compound.id = match[2];
      else if (match[3]) compound.classes.push(match[3]);
      else if (match[7]) compound.not.push(...parseSelector(match[7]));
      else if (match[8]) compound.pseudo.push(match[8]);
      else compound.attributes.push({ name: match[4], op: match[5], value: match[6] });
    }
    if (pattern.lastIndex !== text.length) throw new SyntaxError('Unsupported selector: ' + text);
    return compound;
  });
}

function matchesCompound(element, compound) {
  if (compound.tag && compound.tag !== '*' && compound.tag !== element.localName.toLowerCase()) return false;
  if (compound.id && element.getAttribute('id') !== compound.id) return false;
  const classes = (element.getAttribute('class') ?? '').split(/\s+/);
  if (!compound.classes.every(name => classes.includes(name))) return false;
  if (compound.not.some(inner => matchesCompound(element, inner))) return false;
  // Minimal pseudo-classes: disabled and checked follow the attribute; nothing is invalid.
  if (compound.pseudo.some(name => name === 'invalid' || !(element.hasAttribute?.(name) || element[name] === true))) return false;
  return compound.attributes.every(({ name, op, value }) => {
    const actual = element.getAttribute(name);
    if (actual === null) return false;
    if (!op) return true;
    if (op === '=') return actual === value;
    if (op === '~=') return actual.split(/\s+/).includes(value);
    if (op === '^=') return actual.startsWith(value);
    if (op === '$=') return actual.endsWith(value);
    return actual.includes(value);
  });
}

export class Element extends Node {
  nodeType = 1;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  scrollTop = 0;
  scrollLeft = 0;
  constructor(tag, attributes = {}) {
    super();
    this.localName = tag;
    this.tagName = tag.toUpperCase();
    this.attributeMap = new Map(Object.entries(attributes).map(([key, value]) => [key, String(value)]));
  }
  get id() { return this.getAttribute('id') ?? ''; }
  getAttribute(name) { return this.attributeMap.get(name) ?? null; }
  hasAttribute(name) { return this.attributeMap.has(name); }
  getAttributeNames() { return [...this.attributeMap.keys()]; }
  setAttribute(name, value) { this.attributeMap.set(name, String(value)); notify(this, { type: 'attributes', attributeName: name }); }
  removeAttribute(name) { this.attributeMap.delete(name); notify(this, { type: 'attributes', attributeName: name }); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 120, height: 40 }; }
  matches(selector) { return parseSelector(selector).some(compound => matchesCompound(this, compound)); }
  closest(selector) {
    for (let node = this; node?.nodeType === 1; node = node.parentNode) if (node.matches(selector)) return node;
    return null;
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

export class Document extends Node {
  nodeType = 9;
  hidden = false;
  constructor() {
    super();
    this.documentElement = new Element('html');
    this.head = new Element('head');
    this.body = new Element('body');
    this.documentElement.append(this.head, this.body);
    this.childNodes = [this.documentElement];
    this.documentElement.parentNode = this;
  }
  querySelectorAll(selector) { return [this.documentElement, ...this.documentElement.querySelectorAll(selector)].filter(node => node.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  getElementById(id) { return this.querySelector('#' + id); }
}

/** Builds an element: h('button', { id: 'buy' }, 'Buy', h('span', {}, 'now')). */
export function h(tag, attributes = {}, ...children) {
  const element = new Element(tag, attributes);
  element.append(...children);
  return element;
}

/** Installs a fresh document and its classes as globals for the duration of a test. */
export function installDom(t, extra = {}) {
  const document = new Document();
  const timers = new Map();
  let nextTimer = 0;
  const window = Object.assign(new EventTarget(), {
    innerWidth: 1280, innerHeight: 720, scrollX: 0, scrollY: 0,
    history: {
      state: null,
      pushState(state, title, url) { location.href = new URL(url, location.href).href; },
      replaceState(state, title, url) { location.href = new URL(url, location.href).href; }
    },
    setInterval: () => 1,
    clearInterval() {},
    setTimeout(callback, ms) { timers.set(++nextTimer, { callback, ms }); return nextTimer; },
    clearTimeout(id) { timers.delete(id); }
  });
  const location = {
    href: 'http://localhost/products/1234',
    get origin() { return new URL(this.href).origin; },
    get pathname() { return new URL(this.href).pathname; }
  };
  const globals = { document, window, location, Element, Node, Text, MutationObserver, ...extra };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  t.after(() => observers.clear());
  return {
    document, window, location,
    runTimers() {
      const due = [...timers.values()];
      timers.clear();
      for (const timer of due) timer.callback();
    }
  };
}
