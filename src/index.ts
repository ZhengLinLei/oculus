import { replayLayout } from './replay-layout.js';
import { isFrameSession } from './frames.js';
import type { FrameSession } from './frames.js';
import { TouchGestures } from './gestures.js';
import { MAX_BATCH, VERSION, targetKinds, validBusinessEvent } from '../contracts/index.js';
import type { BusinessRegistry, PropertyValue, EventBatch, OculusEvent, Point, SectionPosition, SessionHistory, Target } from '../contracts/index.js';

type Signal<T = OculusEvent> = T extends OculusEvent
  ? Omit<T, 'id' | 'time' | 'page' | 'pageViewId' | 'target'> : never;
type Hover = { element: Element; target: Target; since: number; clicked: boolean };
type Sample = { pointerId: number; x: number; y: number; time: number; dx: number; dy: number; speed: number };

const VISITOR_KEY = 'oculus.visitor.v1';
const SESSION_KEY = 'oculus.session.v1';
const SESSION_IDLE_MS = 30 * 60_000;
const identifier = /^[a-zA-Z0-9._:/-]{1,80}$/;
const sectionKinds = ['section'] as const;
const formKinds = ['form'] as const;
const clickableKinds = ['btn', 'a'] as const;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const uuid = () => crypto.randomUUID();

function readStorage(key: string, persistent: boolean): string | null {
  try {
    return (persistent ? localStorage : sessionStorage).getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string, persistent: boolean): void {
  try {
    (persistent ? localStorage : sessionStorage).setItem(key, value);
  } catch {
    // The tracker can run with memory-only identifiers.
  }
}

function attribute(element: Element, kind: Target['kind']): Target | undefined {
  const id = element.getAttribute('oculus-' + kind);
  return id && identifier.test(id) ? { kind, id } : undefined;
}

function ancestor(element: Element): Element | null {
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode?.();
  return typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot &&
    root.host.hasAttribute('oculus-shadow') ? root.host : null;
}

function resolveTarget(element: EventTarget | null, kinds: readonly Target['kind'][] = targetKinds): Omit<Hover, 'since' | 'clicked'> | undefined {
  for (let node = element instanceof Element ? element : null; node; node = ancestor(node)) {
    for (const kind of kinds) {
      const target = attribute(node, kind);
      if (target) return { element: node, target };
    }
  }
}

function sectionPosition(event: MouseEvent, source = event.target): SectionPosition | undefined {
  const section = resolveTarget(source, sectionKinds);
  if (!section) return;
  const rect = section.element.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const normalize = (coordinate: number) => Math.round(coordinate * 1000) / 1000;
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
    return { id: section.target.id, x: normalize(x), y: normalize(y) };
  }
}

function point(event: MouseEvent): Point {
  const pointer = (event as PointerEvent).pointerType;
  return {
    x: Math.round(event.clientX), y: Math.round(event.clientY),
    width: window.innerWidth, height: window.innerHeight,
    pointer: pointer === 'mouse' || pointer === 'touch' || pointer === 'pen' ? pointer : 'unknown'
  };
}

export interface OculusOptions {
  namespace?: string;
  events?: BusinessRegistry;
  lifecycle?: boolean;
  focus?: boolean;
  detailedTouch?: boolean;
  shadow?: boolean;
  replay?: boolean;
  performance?: boolean;
  errors?: boolean;
  pointerRate?: number;
  sessionRate?: number;
  targetPointerRates?: Readonly<Record<string, number>>;
  excludedIds?: readonly string[];
  inspectBatch?: (body: string) => void;
  queueMetrics?: boolean;
  diagnostics?: (metrics: { dropped: number; pending: number; retryInMs: number }) => void;
  credentials?: RequestCredentials;
  eventToken?: string;
  offlineBufferMs?: number;
}


export class Oculus {
  private readonly base: URL;
  private listeners?: AbortController;
  private readonly visitorKey: string;
  private readonly sessionKey: string;
  private readonly excluded: ReadonlySet<string>;
  private input: 'keyboard' | 'pointer' | 'unknown' = 'unknown';
  private tabMove?: { direction: 'forward' | 'backward'; until: number };
  private recentTouch?: { x: number; y: number; until: number };
  private keyboardActivation?: { source: EventTarget; until: number };
  private viewportTimer?: number;
  private performanceObservers: PerformanceObserver[] = [];
  private readonly actions = new Map<string, { name: string; at: number; target?: Target }>();
  private observer?: IntersectionObserver;
  private mutations?: MutationObserver;
  private replayObserver?: MutationObserver;
  private replayTimer?: number;
  private replayScrollTimer?: number;
  private replayScrollPosition?: { x: number; y: number };
  private replaySignature = '';
  private readonly gestures: TouchGestures;
  private forms = new Map<Element, Target>();
  private sections = new Map<Element, { target: Target; since?: number }>();
  private visitorId = '';
  private joinedFrame = false;
  private session = { id: '', last: 0, rate: 1, included: true };
  private page = 'page';
  private pageViewId = '';
  private visibleSince?: number;
  private hover?: Hover;
  private sample?: Sample;
  private reversals: number[] = [];
  private pauseTimer?: number;
  private pauseOutcome?: { element: Element; target: Target; deadline: number; timer: number };
  private tick?: number;
  private lastScroll = 0;
  private queue: EventBatch[] = [];
  private pending?: Promise<boolean>;
  private bufferKey: string;
  private failedAttempts = 0;
  private maxBatch = MAX_BATCH;
  private dropped = 0;
  private reportedDrops = 0;
  private nextRetry = 0;
  private bufferTimer?: number;

  constructor(endpoint: string, private readonly settings: OculusOptions = {}) {
    this.gestures = new TouchGestures(settings.detailedTouch);
    this.base = new URL(endpoint, location.href);
    if (!['http:', 'https:'].includes(this.base.protocol) || this.base.search || this.base.hash) {
      throw new TypeError('Expected an HTTP(S) API base URL without a query or fragment');
    }
    this.base.pathname = this.base.pathname.replace(/\/*$/, '/');
    if (settings.namespace !== undefined && !identifier.test(settings.namespace)) throw new TypeError('Invalid namespace');
    const suffix = settings.namespace ? ':' + settings.namespace : '';
    this.visitorKey = VISITOR_KEY + suffix;
    this.sessionKey = SESSION_KEY + suffix;
    this.bufferKey = 'oculus.buffer.v1:' + this.base.href + suffix;
    if (settings.offlineBufferMs !== undefined && (!Number.isFinite(settings.offlineBufferMs) ||
      settings.offlineBufferMs < 0 || settings.offlineBufferMs > 86_400_000)) throw new RangeError('Invalid offline buffer expiry');
    this.excluded = new Set(settings.excludedIds);
    for (const rate of [settings.sessionRate ?? 1, settings.pointerRate ?? 1, ...Object.values(settings.targetPointerRates ?? {})]) {
      if (!Number.isFinite(rate) || rate < 0 || rate > 1 || (rate > 0 && rate < 0.000001)) {
        throw new RangeError('Sampling rates must be zero or between one millionth and one');
      }
    }
  }

  private source(event: Event): EventTarget | null {
    if (!this.settings.shadow) return event.target;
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

  private isExcluded(element: EventTarget | null): boolean {
    for (let node = element instanceof Element ? element : null; node; node = ancestor(node)) {
      if (node.getAttribute('oculus-exclude') !== null) return true;
      for (const kind of this.excluded.size ? targetKinds : []) {
        const id = node.getAttribute('oculus-' + kind);
        if (id && this.excluded.has(id)) return true;
      }
    }
    return false;
  }

  /** Start after obtaining the visitor's agreement, using a stable page label. */
  start(page = 'page', frameSession?: FrameSession): void {
    if (this.listeners) return;
    if (!identifier.test(page)) throw new TypeError('Invalid page label');
    if (frameSession && !isFrameSession(frameSession)) throw new TypeError('Invalid shared frame session');
    if (frameSession) {
      this.joinedFrame = true;
      this.visitorId = frameSession.visitorId;
      this.session = { id: frameSession.sessionId, last: Date.now(), rate: frameSession.sessionRate, included: frameSession.included };
    } else {
      if (this.joinedFrame) {
        this.visitorId = '';
        this.session = { id: '', last: 0, rate: 1, included: true };
        this.joinedFrame = false;
      }
      const savedVisitor = readStorage(this.visitorKey, true);
      this.visitorId ||= savedVisitor && uuidPattern.test(savedVisitor) ? savedVisitor : uuid();
      writeStorage(this.visitorKey, this.visitorId, true);
      if (!this.session.id) {
        try {
          const previous = JSON.parse(readStorage(this.sessionKey, false) ?? 'null');
          if (typeof previous?.id === 'string' && uuidPattern.test(previous.id) && Number.isFinite(previous.last)) {
            const rate = previous.rate ?? 1;
            const included = previous.included ?? true;
            if (typeof rate === 'number' && rate >= 0 && rate <= 1 && typeof included === 'boolean' &&
                !(rate === 0 && included)) this.session = { id: previous.id, last: previous.last, rate, included };
          }
        } catch {
          // Ignore invalid storage contents.
        }
      }
    }
    this.page = page;
    if (!this.joinedFrame) this.restoreBuffer();
    this.listeners = new AbortController();
    const options = { signal: this.listeners.signal, passive: true };
    document.addEventListener('pointermove', this.move, options);
    document.addEventListener('pointerover', this.over, options);
    document.addEventListener('pointerout', this.out, options);
    document.addEventListener('keydown', event => {
      this.cancelPauseOutcome();
      this.input = 'keyboard';
      if (!this.settings.focus) return;
      const source = this.source(event);
      const until = performance.now() + 1000;
      this.tabMove = event.key === 'Tab' ? { direction: event.shiftKey ? 'backward' : 'forward', until } : undefined;
      this.keyboardActivation = source && !this.isExcluded(source) && (event.key === 'Enter' || event.key === ' ')
        ? { source, until } : undefined;
    }, options);
    if (this.settings.focus) {
      document.addEventListener('focusin', event => {
        const source = this.source(event);
        const target = resolveTarget(source)?.target;
        const move = this.tabMove;
        this.tabMove = undefined;
        if (target && !this.isExcluded(source)) {
          const direction = move && performance.now() <= move.until ? move.direction : undefined;
          this.emit({ kind: 'focus', input: this.input, direction }, target);
        }
      }, options);
    }
    if (this.settings.lifecycle) {
      window.addEventListener('resize', this.viewportChange, options);
    }
    if (this.settings.errors) {
      window.addEventListener('error', () => this.emit({ kind: 'frontend_error', source: 'script' }), options);
      window.addEventListener('unhandledrejection', () => this.emit({ kind: 'frontend_error', source: 'promise' }), options);
    }
    if (this.settings.performance) this.observePerformance();
    for (const [type, kind] of [
      ['pointerdown', 'pointer_down'], ['pointerup', 'pointer_up'], ['pointercancel', 'pointer_cancel']
    ] as const) {
      document.addEventListener(type, event => {
        const source = this.source(event);
        if (this.isExcluded(source)) { this.clearPointer(); return; }
        if (kind === 'pointer_down') {
          this.input = 'pointer';
          this.tabMove = undefined;
          this.keyboardActivation = undefined;
          this.recentTouch = undefined;
        }
        if (event.isPrimary && event.pointerType === 'touch' && kind === 'pointer_up') {
          this.recentTouch = { x: event.clientX, y: event.clientY, until: performance.now() + 800 };
        }
        if (event.pointerType === 'touch') {
          const position = { x: event.clientX, y: event.clientY };
          const now = performance.now();
          if (kind === 'pointer_down') this.gestures.down(event.pointerId, position, now);
          else {
            const result = this.gestures.end(event.pointerId, position, now, kind === 'pointer_cancel');
            if (result) this.emit({ kind: 'gesture', ...result }, resolveTarget(source)?.target, sectionPosition(event, source));
          }
        }
        if (!event.isPrimary) return;
        this.emit({ kind, ...point(event) }, resolveTarget(source)?.target, sectionPosition(event, source));
        if (event.pointerType === 'touch' || kind === 'pointer_cancel') {
          this.sample = undefined;
          this.reversals = [];
          this.cancelPauseOutcome();
          window.clearTimeout(this.pauseTimer);
        }
      }, options);
    }
    document.addEventListener('click', event => {
      const source = this.source(event);
      if (this.isExcluded(source)) return;
      const target = resolveTarget(source);
      const location = point(event);
      const control = resolveTarget(source, clickableKinds);
      const activation = event.detail > 0 ? 'pointer' : 'other';
      const lastTouch = this.recentTouch;
      this.recentTouch = undefined;
      if (activation === 'pointer' && lastTouch && performance.now() <= lastTouch.until &&
          Math.hypot(location.x - lastTouch.x, location.y - lastTouch.y) <= 24) {
        location.pointer = 'touch';
      }
      if (this.pauseOutcome && activation === 'pointer' && location.pointer !== 'touch') {
        this.finishPauseOutcome(control?.element === this.pauseOutcome.element);
      }
      if (this.hover && target?.element === this.hover.element) this.hover.clicked = true;
      const keyActivation = this.keyboardActivation;
      const keyboard = activation === 'other' && keyActivation?.source === source &&
        performance.now() <= keyActivation.until ? true : undefined;
      this.keyboardActivation = undefined;
      const interactive = location.pointer === 'touch' && source instanceof Element
        ? !!(control || source.closest('button, a[href], input, select, textarea, label, summary, [contenteditable], [role="button"], [role="link"]'))
        : undefined;
      this.emit({ kind: 'click', activation, keyboard, interactive, control: control?.target, ...location }, target?.target,
        activation === 'pointer' ? sectionPosition(event, source) : undefined);
      const link = source instanceof Element ? source.closest('a[oculus-a]') : null;
      const linkTarget = link ? attribute(link, 'a') : undefined;
      if (linkTarget) this.emit({ kind: 'open' }, linkTarget);
    }, options);
    for (const kind of ['copy', 'paste'] as const) {
      document.addEventListener(kind, event => {
        const source = this.source(event);
        if (!this.isExcluded(source)) this.emit({ kind }, resolveTarget(source)?.target);
      }, options);
    }
    document.addEventListener('input', this.formInput, options);
    document.addEventListener('submit', this.formSubmit, { ...options, capture: true });
    window.addEventListener('scroll', this.scroll, options);
    if (this.settings.replay && typeof MutationObserver !== 'undefined') {
      this.replayObserver = new MutationObserver(this.scheduleReplayLayout);
      this.replayObserver.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'open', 'oculus-replay', 'oculus-replay-text', 'oculus-replay-mask']
      });
      window.addEventListener('resize', this.scheduleReplayLayout, options);
    }
    document.addEventListener('visibilitychange', this.visibility, options);
    window.addEventListener('pagehide', () => {
      this.abandonForms();
      this.hide();
    }, options);
    window.addEventListener('pageshow', event => {
      if (event.persisted) {
        this.pageView(this.page);
        if (this.settings.lifecycle) this.emit({ kind: 'lifecycle', state: 'restored' });
      }
      else this.visibility();
    }, options);
    this.beginPage();
    this.tick = window.setInterval(() => {
      if (!document.hidden) {
        this.closeVisibility();
        this.openVisibility();
      }
      if (Date.now() >= this.nextRetry) void this.flush();
    }, 5000);
    window.addEventListener('online', () => { void this.flush(); }, options);
  }

  /** Notify the tracker after a single-page application changes routes. */
  pageView(page: string): void {
    if (!identifier.test(page)) throw new TypeError('Invalid page label');
    if (!this.listeners) return;
    this.abandonForms();
    this.closeVisibility();
    this.clearPointer();
    this.observer?.disconnect();
    this.mutations?.disconnect();
    this.sections.clear();
    this.page = page;
    this.beginPage();
  }

  track(kind: 'account_created' | 'open', target?: Target): void {
    if (target && (!targetKinds.includes(target.kind) || !identifier.test(target.id))) {
      throw new TypeError('Invalid target');
    }
    this.emit({ kind }, target);
  }

  trackEvent(name: string, properties: Record<string, PropertyValue> = {}, target?: Target): void {
    if (!validBusinessEvent(this.settings.events ?? {}, name, properties)) {
      throw new TypeError('Business event does not match the registry: ' + name);
    }
    this.emit({ kind: 'business', name, properties: { ...properties } }, target);
  }

  component(target: Target, state: 'open' | 'closed'): void {
    this.emit({ kind: 'component', state }, target);
  }

  beginAction(name: string, target?: Target): string {
    if (!identifier.test(name)) throw new TypeError('Invalid action name');
    if (!this.listeners) return '';
    const token = uuid();
    if (this.actions.size >= 100) {
      const oldest = this.actions.keys().next().value;
      if (oldest) this.actions.delete(oldest);
    }
    this.actions.set(token, { name, target, at: performance.now() });
    return token;
  }

  finishAction(token: string, outcome: 'success' | 'error'): void {
    const action = this.actions.get(token);
    if (!action) return;
    this.actions.delete(token);
    this.emit({ kind: 'action_result', name: action.name, outcome, durationMs: Math.round(performance.now() - action.at) }, action.target);
  }

  /** Bridge reported INP from the application's Web Vitals collector. */
  recordINP(value: number): void {
    if (!Number.isFinite(value) || value < 0) throw new RangeError('INP must be a nonnegative finite duration');
    if (this.settings.performance) this.emit({ kind: 'performance', name: 'INP', value });
  }

  frameSession(): FrameSession | undefined {
    if (!this.listeners || !this.session.id) return;
    return {
      visitorId: this.visitorId, sessionId: this.session.id, sessionRate: this.session.rate,
      included: this.session.included
    };
  }

  async history(cursor?: string): Promise<SessionHistory> {
    const signal = this.listeners?.signal;
    if (!signal) throw new Error('Start Oculus before requesting history');
    const url = new URL('sessions', this.base);
    url.searchParams.set('visitorId', this.visitorId);
    if (cursor) url.searchParams.set('cursor', cursor);
    if (!await this.flush()) throw new Error('Could not send pending events before requesting history');
    const response = await fetch(url, { signal, credentials: this.settings.credentials ?? 'same-origin' });
    if (!response.ok) throw new Error('History request failed: ' + response.status);
    return response.json();
  }

  /** Stop capture and discard unsent events. A dispatched request may already reach the server. */
  stop(): void {
    this.listeners?.abort();
    this.listeners = undefined;
    this.replayObserver?.disconnect();
    window.clearTimeout(this.replayTimer);
    this.replayTimer = undefined;
    window.clearTimeout(this.replayScrollTimer);
    this.replayScrollTimer = undefined;
    this.observer?.disconnect();
    this.mutations?.disconnect();
    this.sections.clear();
    this.forms.clear();
    this.actions.clear();
    window.clearTimeout(this.viewportTimer);
    for (const observer of this.performanceObservers) observer.disconnect();
    this.performanceObservers = [];
    this.visibleSince = undefined;
    this.clearPointer();
    this.tabMove = undefined;
    this.keyboardActivation = undefined;
    window.clearInterval(this.tick);
    this.queue = [];
    this.failedAttempts = 0;
    this.nextRetry = 0;
    this.dropped = 0;
    this.reportedDrops = 0;
    this.saveBuffer();
  }

  private restoreBuffer(): void {
    const age = this.settings.offlineBufferMs ?? 0;
    if (!age) return;
    try {
      const buffered = JSON.parse(readStorage(this.bufferKey, false) ?? '[]');
      if (!Array.isArray(buffered)) return;
      this.queue = buffered.slice(-25).filter(batch => batch?.version === VERSION &&
        batch.visitorId === this.visitorId && uuidPattern.test(batch.sessionId) &&
        Array.isArray(batch.events) && batch.events.length <= MAX_BATCH)
        .map(batch => ({ ...batch, events: batch.events.filter((event: OculusEvent) =>
          event && Number.isFinite(event.time) && event.time >= Date.now() - age) }))
        .filter(batch => batch.events.length);
    } catch {
      // Ignore a malformed or obsolete buffer.
    }
  }

  private saveBuffer(): void {
    window.clearTimeout(this.bufferTimer);
    this.bufferTimer = undefined;
    if (!this.joinedFrame && this.settings.offlineBufferMs) writeStorage(this.bufferKey, JSON.stringify(this.queue), false);
  }

  async capabilities(): Promise<{ versions: number[]; maxBatch: number }> {
    const response = await fetch(new URL('version', this.base), {
      headers: this.settings.eventToken ? { Authorization: 'Bearer ' + this.settings.eventToken } : {},
      credentials: this.settings.credentials ?? 'same-origin'
    });
    if (!response.ok) throw new Error('Capabilities request failed: ' + response.status);
    const result = await response.json();
    if (!Array.isArray(result?.versions) || !result.versions.includes(VERSION) ||
        !Number.isSafeInteger(result.maxBatch) || result.maxBatch < 1) {
      throw new Error('Endpoint does not advertise a compatible contract');
    }
    this.maxBatch = Math.min(MAX_BATCH, result.maxBatch);
    return result;
  }

  private notifyQueue(): void {
    try {
      this.settings.diagnostics?.({
        dropped: this.dropped, pending: this.queue.reduce((sum, batch) => sum + batch.events.length, 0),
        retryInMs: Math.max(0, this.nextRetry - Date.now())
      });
    } catch {
      // A diagnostic callback must not change capture.
    }
  }

  async flush(): Promise<boolean> {
    if (this.pending) {
      if (!await this.pending) return false;
      return this.flush();
    }
    const batch = this.queue[0];
    if (!batch) return true;
    const signal = this.listeners?.signal;
    if (!signal || signal.aborted) return false;
    const sent = batch.events.slice(0, this.maxBatch);
    const encoder = new TextEncoder();
    let body = JSON.stringify({ ...batch, events: sent });
    while (sent.length > 1 && encoder.encode(body).length > 48 * 1024) {
      sent.length = Math.ceil(sent.length / 2);
      body = JSON.stringify({ ...batch, events: sent });
    }
    const sentCount = sent.length;
    this.pending = (async () => {
      try {
        await Promise.resolve();
        if (signal.aborted) return false;
        try {
          this.settings.inspectBatch?.(body);
        } catch {
          // A diagnostic callback must not interrupt delivery.
        }
        const headers = { 'Content-Type': 'application/json', ...(this.settings.eventToken
          ? { Authorization: 'Bearer ' + this.settings.eventToken } : {}) };
        const response = await fetch(new URL('events', this.base), {
          method: 'POST', headers, credentials: this.settings.credentials ?? 'same-origin',
          body, keepalive: true, signal
        });
        if (!response.ok) return false;
        if (this.queue[0] === batch) {
          batch.events.splice(0, sentCount);
          if (!batch.events.length) this.queue.shift();
        }
        return true;
      } catch {
        return false;
      }
    })();
    const succeeded = await this.pending;
    this.pending = undefined;
    if (this.listeners?.signal !== signal) return succeeded;
    if (!succeeded) {
      this.failedAttempts++;
      this.nextRetry = Date.now() + Math.min(60_000, 5000 * 2 ** (this.failedAttempts - 1));
      this.saveBuffer();
      this.notifyQueue();
      return false;
    }
    this.failedAttempts = 0;
    this.nextRetry = 0;
    if (this.settings.queueMetrics && !this.queue.length && this.dropped > this.reportedDrops) {
      const dropped = this.dropped - this.reportedDrops;
      this.reportedDrops = this.dropped;
      this.emit({ kind: 'delivery_health', dropped });
    }
    this.saveBuffer();
    this.notifyQueue();
    return this.flush();
  }

  private emit(signal: Signal, target?: Target, section?: SectionPosition): void {
    if (!this.listeners || (target && this.excluded.has(target.id)) || (section && this.excluded.has(section.id))) return;
    let sampleRate: number | undefined;
    if (signal.kind === 'pointer') {
      const rates = this.settings.targetPointerRates;
      const key = target ? target.kind + '/' + target.id : '';
      const rate = rates && Object.hasOwn(rates, key) ? rates[key] : this.settings.pointerRate ?? 1;
      if (rate === 0 || (rate < 1 && Math.random() >= rate)) return;
      if (rate < 1) sampleRate = rate;
    }
    const time = Date.now();
    if (!this.session.id || (!this.joinedFrame && time - this.session.last >= SESSION_IDLE_MS)) {
      const rate = this.settings.sessionRate ?? 1;
      this.session = { id: uuid(), last: time, rate, included: rate === 1 || (rate > 0 && Math.random() < rate) };
    }
    if (time - this.session.last >= 1000 || signal.kind === 'page_view' || this.session.last === time) {
      this.session.last = time;
      if (!this.joinedFrame) writeStorage(this.sessionKey, JSON.stringify(this.session), false);
    }
    if (!this.session.included) return;
    const sessionRate = this.session.rate < 1 ? this.session.rate : undefined;
    let batch = this.queue.at(-1);
    if (!batch || batch.sessionId !== this.session.id || batch.events.length >= this.maxBatch) {
      batch = { version: VERSION, visitorId: this.visitorId, sessionId: this.session.id, events: [] };
      this.queue.push(batch);
      if (this.queue.length > 25) {
        this.dropped += this.queue.splice(this.pending ? 1 : 0, 1)[0].events.length;
        this.notifyQueue();
      }
    }
    if (!this.joinedFrame && this.settings.offlineBufferMs && this.bufferTimer === undefined) {
      this.bufferTimer = window.setTimeout(() => this.saveBuffer(), 1000);
    }
    batch.events.push({ ...signal, id: uuid(), time, page: this.page, pageViewId: this.pageViewId, target, section, sampleRate, sessionRate });
  }

  private viewportChange = (): void => {
    window.clearTimeout(this.viewportTimer);
    this.viewportTimer = window.setTimeout(() => {
      const { innerWidth: width, innerHeight: height } = window;
      this.emit({ kind: 'viewport_change', width, height, orientation: width > height ? 'landscape' : 'portrait' });
    }, 150);
  };

  private observePerformance(): void {
    if (typeof PerformanceObserver === 'undefined') return;
    for (const [type, name] of [
      ['paint', 'FCP'], ['largest-contentful-paint', 'LCP'], ['layout-shift', 'CLS']
    ] as const) {
      if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
      let shifts = 0;
      let maxShifts = 0;
      let firstShift = 0;
      let lastShift = 0;
      const observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (name === 'FCP' && entry.name !== 'first-contentful-paint') continue;
          if (name === 'CLS') {
            const shift = entry as PerformanceEntry & { hadRecentInput: boolean; value: number };
            if (shift.hadRecentInput) continue;
            if (!shifts || entry.startTime - lastShift > 1000 || entry.startTime - firstShift > 5000) {
              firstShift = entry.startTime;
              shifts = 0;
            }
            lastShift = entry.startTime;
            shifts += shift.value;
            if (shifts <= maxShifts) continue;
            maxShifts = shifts;
          }
          this.emit({ kind: 'performance', name, value: name === 'CLS' ? maxShifts : Math.round(entry.startTime) });
        }
      });
      observer.observe({ type, buffered: true });
      this.performanceObservers.push(observer);
    }
  }

  private scheduleReplayLayout = (): void => {
    if (this.replayTimer !== undefined) return;
    this.replayTimer = window.setTimeout(() => {
      this.replayTimer = undefined;
      this.captureReplayLayout();
    }, 350);
  };

  private captureReplayLayout(): void {
    if (!this.settings.replay || document.hidden) return;
    const layout = replayLayout(element => this.isExcluded(element));
    const signature = JSON.stringify([layout.width, layout.height, layout.background, layout.blocks]);
    if (signature === this.replaySignature) return;
    this.replaySignature = signature;
    this.emit({ kind: 'replay_layout', layout });
  }

  private beginPage(): void {
    this.pageViewId = uuid();
    this.lastScroll = 0;
    this.tabMove = undefined;
    this.keyboardActivation = undefined;
    const { innerWidth: width, innerHeight: height } = window;
    this.emit({ kind: 'page_view', viewport: { width, height } });
    this.replaySignature = '';
    this.replayScrollPosition = undefined;
    window.clearTimeout(this.replayScrollTimer);
    this.replayScrollTimer = undefined;
    this.captureReplayLayout();
    this.observeSections();
    this.openVisibility();
  }

  private observeSections(): void {
    if (!('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const section = this.sections.get(entry.target);
        if (!section) continue;
        this.finishSection(section);
        if (entry.isIntersecting && entry.intersectionRatio >= 0.25 && this.visibleSince !== undefined) {
          section.since = performance.now();
        }
      }
    }, { threshold: 0.25 });
    this.observer = observer;
    const sync = () => {
      const roots: ParentNode[] = [document];
      if (this.settings.shadow) {
        for (const root of roots) {
          for (const host of root.querySelectorAll('[oculus-shadow]')) {
            if (host.shadowRoot) {
              roots.push(host.shadowRoot);
              this.mutations?.observe(host.shadowRoot, mutationOptions);
            }
          }
        }
      }
      const elements = new Set(roots.flatMap(root => Array.from(root.querySelectorAll('[oculus-section]'))));
      for (const [element, section] of this.sections) {
        const target = attribute(element, 'section');
        if (elements.has(element) && target?.id === section.target.id && !this.isExcluded(element)) continue;
        this.finishSection(section);
        observer.unobserve(element);
        this.sections.delete(element);
      }
      for (const element of elements) {
        const target = attribute(element, 'section');
        if (!target || this.sections.has(element) || this.isExcluded(element)) continue;
        this.sections.set(element, { target });
        observer.observe(element);
      }
    };
    const mutationOptions = {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['oculus-section', 'oculus-exclude', 'oculus-shadow']
    };
    this.mutations = new MutationObserver(sync);
    this.mutations.observe(document.documentElement, mutationOptions);
    sync();
  }

  private finishSection(section: { target: Target; since?: number }): void {
    if (section.since === undefined) return;
    this.emit({ kind: 'section_visible', durationMs: Math.round(performance.now() - section.since) }, section.target);
    section.since = undefined;
  }

  private openVisibility(): void {
    if (document.hidden || this.visibleSince !== undefined) return;
    this.visibleSince = performance.now();
    for (const element of this.sections.keys()) {
      this.observer?.unobserve(element);
      this.observer?.observe(element);
    }
  }

  private closeVisibility(): void {
    if (this.visibleSince === undefined) return;
    this.emit({ kind: 'page_visible', durationMs: Math.round(performance.now() - this.visibleSince) });
    this.visibleSince = undefined;
    for (const section of this.sections.values()) this.finishSection(section);
  }

  private hide = (): void => {
    if (this.replayScrollTimer !== undefined) this.recordReplayScroll();
    this.closeVisibility();
    this.clearPointer();
    this.saveBuffer();
    void this.flush();
  };

  private visibility = (): void => {
    if (this.settings.lifecycle) this.emit({ kind: 'lifecycle', state: document.hidden ? 'hidden' : 'visible' });
    if (document.hidden) this.hide();
    else this.openVisibility();
  };

  private formInput = (event: Event): void => {
    const source = this.source(event);
    if (this.isExcluded(source)) return;
    const form = resolveTarget(source, formKinds);
    if (form?.element.tagName !== 'FORM' || this.forms.has(form.element)) return;
    this.forms.set(form.element, form.target);
    this.emit({ kind: 'form_start' }, form.target);
  };

  private formSubmit = (event: Event): void => {
    const source = this.source(event);
    if (!(source instanceof Element) || source.tagName !== 'FORM' || this.isExcluded(source)) return;
    const target = attribute(source, 'form');
    if (!target) return;
    this.forms.delete(source);
    this.emit({ kind: 'form_submit' }, target);
  };

  private abandonForms(): void {
    for (const target of this.forms.values()) this.emit({ kind: 'form_abandon' }, target);
    this.forms.clear();
  }

  private recordReplayScroll = (): void => {
    window.clearTimeout(this.replayScrollTimer);
    this.replayScrollTimer = undefined;
    const position = { x: Math.round(window.scrollX), y: Math.round(window.scrollY) };
    if (this.replayScrollPosition?.x === position.x && this.replayScrollPosition.y === position.y) return;
    this.replayScrollPosition = position;
    this.emit({ kind: 'replay_scroll', ...position });
  };

  private scroll = (): void => {
    const now = performance.now();
    if (now - this.lastScroll < 100) {
      if (this.settings.replay && this.replayScrollTimer === undefined) {
        this.replayScrollTimer = window.setTimeout(this.recordReplayScroll, 100 - (now - this.lastScroll));
      }
      return;
    }
    this.lastScroll = now;
    const available = document.documentElement.scrollHeight - window.innerHeight;
    const depth = available > 0 ? Math.max(0, Math.min(1, window.scrollY / available)) : 0;
    this.emit({ kind: 'scroll', depth });
    if (this.settings.replay) this.recordReplayScroll();
  };

  private over = (event: PointerEvent): void => {
    if (!event.isPrimary || event.pointerType === 'touch') return;
    const source = this.source(event);
    if (this.isExcluded(source)) { this.clearPointer(); return; }
    const target = resolveTarget(source);
    if (this.hover?.element === target?.element) return;
    this.finishHover();
    if (target) this.hover = { ...target, since: performance.now(), clicked: false };
  };

  private out = (event: PointerEvent): void => {
    if (!event.isPrimary || event.pointerType === 'touch') return;
    if (resolveTarget(event.relatedTarget)?.element !== this.hover?.element) this.finishHover();
    if (this.pauseOutcome && event.relatedTarget &&
        resolveTarget(event.relatedTarget, clickableKinds)?.element !== this.pauseOutcome.element) {
      this.finishPauseOutcome(false);
    }
    if (!event.relatedTarget) this.clearPointer();
  };

  private finishHover(): void {
    if (!this.hover) return;
    const durationMs = Math.round(performance.now() - this.hover.since);
    this.emit({ kind: 'hover', durationMs }, this.hover.target);
    if (!this.hover.clicked && durationMs >= 800 && ['a', 'btn'].includes(this.hover.target.kind)) {
      this.emit({ kind: 'hover_without_click', durationMs }, this.hover.target);
    }
    this.hover = undefined;
  }

  private finishPauseOutcome(clicked: boolean): void {
    const outcome = this.pauseOutcome;
    if (!outcome) return;
    this.cancelPauseOutcome();
    this.emit({ kind: 'pointer_pause_outcome', clicked: clicked && performance.now() <= outcome.deadline }, outcome.target);
  }

  private cancelPauseOutcome(): void {
    window.clearTimeout(this.pauseOutcome?.timer);
    this.pauseOutcome = undefined;
  }

  private clearPointer(): void {
    this.cancelPauseOutcome();
    this.gestures.reset();
    this.recentTouch = undefined;
    this.finishHover();
    window.clearTimeout(this.pauseTimer);
    this.sample = undefined;
    this.reversals = [];
  }

  private move = (event: PointerEvent): void => {
    if (document.hidden) return;
    const source = this.source(event);
    if (this.isExcluded(source)) { this.clearPointer(); return; }
    if (event.pointerType === 'touch') {
      this.gestures.move(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    if (!event.isPrimary) return;
    const now = performance.now();
    const target = resolveTarget(source)?.target;
    const clickable = event.pointerType === 'touch' ? undefined : resolveTarget(source, clickableKinds);
    if (this.pauseOutcome && clickable?.element !== this.pauseOutcome.element) this.finishPauseOutcome(false);
    if (event.pointerType !== 'touch') {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = window.setTimeout(() => {
        if (document.hidden) return;
        this.emit({ kind: 'pointer_pause', durationMs: Math.round(performance.now() - now) }, target);
        if (clickable?.element.isConnected && !this.pauseOutcome) {
          this.pauseOutcome = {
            ...clickable, deadline: performance.now() + 2000,
            timer: window.setTimeout(() => this.finishPauseOutcome(false), 2000)
          };
        }
      }, 1200);
    }
    const previous = this.sample?.pointerId === event.pointerId ? this.sample : undefined;
    if (!previous) this.reversals = [];
    const elapsed = previous ? now - previous.time : Infinity;
    if (elapsed < 50) return;
    const current = point(event);
    const dx = previous ? current.x - previous.x : 0;
    const dy = previous ? current.y - previous.y : 0;
    const speed = elapsed <= 500 ? Math.round(Math.hypot(dx, dy) * 1000 / elapsed) : 0;
    if (previous && speed >= 500 && previous.speed >= 500 && dx * previous.dx + dy * previous.dy < 0) {
      this.reversals = this.reversals.filter(time => now - time <= 600);
      this.reversals.push(now);
      if (this.reversals.length >= 3) {
        this.emit({ kind: 'rapid_reversal', reversals: this.reversals.length }, target);
        this.reversals = [];
      }
    }
    this.sample = { pointerId: event.pointerId, x: current.x, y: current.y, time: now, dx, dy, speed };
    this.emit({ kind: 'pointer', ...current, speed }, target, sectionPosition(event, source));
  };
}

export { annotate, bindRoutes, confirmedAction, inspectAnnotations } from './integration.js';

export { bindReactRouter, bindVueRouter, componentAttributes } from './adapters.js';

export { bindFrameSession, requestFrameSession } from './frames.js';
export type { FrameSession } from './frames.js';
