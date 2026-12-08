import { fastKinds, helpOffers, helpOutcomes, isLabel, isSamplingRate, moodNames, targetKinds, validBusinessEvent } from '../contracts/index.js';
import type { FastKind as FastKindName, HelpOffer, HelpOutcome, PropertyValue, ReceiverKinds, ReportedMood, SectionPosition, SessionHistory, Target } from '../contracts/index.js';
import { AutoCapture, routeLabel, watchLocation } from './auto-capture.js';
import { DomReplayCapture } from './capture/dom-replay.js';
import { FormCapture } from './capture/forms.js';
import { HealthCapture } from './capture/health.js';
import { InsightCapture } from './capture/insight.js';
import type { MoodModel, MoodSignal } from './mood.js';
import type { MoodReader } from './mood-reader.js';

const MOOD_SIGNALS = ['dead_click', 'error_click', 'rage_tap', 'tap_miss', 'zoom'] as const;
import { adjustProbability, calibrationAccuracy } from './intent.js';
import { KeyboardCapture } from './capture/keyboard.js';
import { MoodCapture } from './capture/mood.js';
import { PointerCapture } from './capture/pointer.js';
import { ReplayCapture } from './capture/replay.js';
import { ScrollCapture } from './capture/scroll.js';
import { ViewportCapture } from './capture/viewport.js';
import { VisibilityCapture } from './capture/visibility.js';
import type { CaptureContext, Signal } from './capture/context.js';
import { isFrameSession } from './frames.js';
import type { FrameSession } from './frames.js';
import { Identity } from './identity.js';
import type { OculusOptions } from './options.js';
import { TargetScope } from './targets.js';
import { EventQueue } from './transport.js';
import { randomId } from './uuid.js';

export type { OculusOptions } from './options.js';
export type { QueueMetrics } from './transport.js';

const TICK_MS = 5000;
const MAX_OPEN_ACTIONS = 100;
const MAX_OFFLINE_BUFFER_MS = 86_400_000;

function checkTarget(target: Target | undefined): void {
  if (target && (!targetKinds.includes(target.kind) || !isLabel(target.id))) throw new TypeError('Invalid target');
}

/** Live state for developer tools such as `@zhenglinlei/oculus/debug`. Contains no event payloads. */
export interface OculusInspection {
  started: boolean;
  page: string;
  visitorId: string | null;
  sessionId: string | null;
  endpoint: string;
  pendingEvents: number;
  moodConsent: boolean;
  /** The browser sends Global Privacy Control and the tracker honors it, so `start()` records nothing. */
  privacySignal: boolean;
  /**
   * What the receiver accepts: `all` (negotiation off), `legacy` (the original version 1 contract), the list of
   * kinds it advertised, or `unknown` before it was asked. `unsupportedEvents` counts events left out because of it.
   */
  receiver: 'all' | 'legacy' | 'unknown' | string[];
  /** The mood model the receiver serves: its label, `none` if it serves none, or `unknown` before it was asked. */
  receiverMoodModel: string;
  unsupportedEvents: number;
  features: { mood: boolean; autoCapture: boolean; domReplay: boolean; replay: boolean; focus: boolean; lifecycle: boolean };
}

let latestInstance: Oculus | undefined;

const receiverOf = (kinds: ReceiverKinds | undefined): OculusInspection['receiver'] =>
  kinds === undefined ? 'unknown' : typeof kinds === 'object' ? [...kinds.kinds] : kinds;

const navigationTypes = ['navigate', 'reload', 'back_forward', 'prerender'] as const;
function navigationType(): typeof navigationTypes[number] | undefined {
  try {
    const type = (performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)?.type;
    return navigationTypes.find(known => known === type);
  } catch {
    return undefined;
  }
}

export class Oculus {
  /** The most recently created tracker, so script-tag tools can find it without a reference. */
  static latest(): Oculus | undefined {
    return latestInstance;
  }

  private readonly scope: TargetScope;
  private readonly base: URL;
  private readonly identity: Identity;
  private readonly queue: EventQueue;
  private readonly keyboard: KeyboardCapture;
  private readonly pointer: PointerCapture;
  private readonly forms: FormCapture;
  private readonly visibility: VisibilityCapture;
  private readonly scroll: ScrollCapture;
  private readonly replay: ReplayCapture;
  private readonly domReplay: DomReplayCapture;
  private readonly viewport: ViewportCapture;
  private readonly health: HealthCapture;
  private readonly insight: InsightCapture;
  private readonly signalListeners = new Set<(signal: MoodSignal) => void>();
  private navigationReported = false;
  private hiddenAt?: number;
  private readonly mood?: MoodCapture;
  private readonly actions = new Map<string, { name: string; at: number; target?: Target }>();
  private listeners?: AbortController;
  private tick?: number;
  private moodConsent = false;
  private page = 'page';
  private pageViewId = '';
  private routePath = '';

  constructor(endpoint: string, private readonly settings: OculusOptions = {}) {
    this.base = new URL(endpoint, location.href);
    if (!['http:', 'https:'].includes(this.base.protocol) || this.base.search || this.base.hash) {
      throw new TypeError('Expected an HTTP(S) API base URL without a query or fragment');
    }
    this.base.pathname = this.base.pathname.replace(/\/*$/, '/');
    latestInstance = this;
    if (settings.namespace !== undefined && !isLabel(settings.namespace)) throw new TypeError('Invalid namespace');
    const { offlineBufferMs } = settings;
    if (offlineBufferMs !== undefined && (!Number.isFinite(offlineBufferMs) || offlineBufferMs < 0 || offlineBufferMs > MAX_OFFLINE_BUFFER_MS)) {
      throw new RangeError('Invalid offline buffer expiry');
    }
    const rates = [settings.sessionRate ?? 1, settings.pointerRate ?? 1, ...Object.values(settings.targetPointerRates ?? {})];
    if (!rates.every(isSamplingRate)) throw new RangeError('Sampling rates must be zero or between one millionth and one');

    const suffix = settings.namespace ? ':' + settings.namespace : '';
    this.identity = new Identity(settings.namespace, settings.sessionRate ?? 1);
    this.queue = new EventQueue(this.base, settings, 'oculus.buffer.v1:' + this.base.href + suffix,
      dropped => this.emit({ kind: 'delivery_health', dropped }));
    const auto = settings.autoCapture ? new AutoCapture(settings.autoCapture === true ? {} : settings.autoCapture) : undefined;
    this.scope = new TargetScope(!!settings.shadow, new Set(settings.excludedIds), auto);
    const context: CaptureContext = { settings, scope: this.scope, emit: (signal, target, section) => this.emit(signal, target, section) };
    this.keyboard = new KeyboardCapture(context, () => this.pointer.cancelPauseOutcome());
    this.pointer = new PointerCapture(context, this.keyboard);
    this.forms = new FormCapture(context);
    this.visibility = new VisibilityCapture(context);
    this.scroll = new ScrollCapture(context);
    this.replay = new ReplayCapture(context);
    this.domReplay = new DomReplayCapture(context);
    this.viewport = new ViewportCapture(context);
    this.health = new HealthCapture(context);
    this.insight = new InsightCapture(context, 'oculus.intent.v1' + suffix);
    if (settings.mood) {
      this.mood = new MoodCapture(context, settings.mood === true ? {} : settings.mood);
      // The receiver's model (GET /version `mood`) wins over the weights configured here.
      this.queue.onMoodModel(model => this.mood?.useModel(model));
      this.signalListeners.add(signal => this.mood?.signal(signal));
    }
  }

  /**
   * Start after obtaining the visitor's agreement, using a stable page label. Without a label, the page is
   * labelled from the URL path when `autoCapture.routes` is set, and `page` otherwise.
   */
  start(page?: string, frameSession?: FrameSession): void {
    if (this.listeners) return;
    page ??= this.routePage() ?? 'page';
    if (!isLabel(page)) throw new TypeError('Invalid page label');
    if (frameSession && !isFrameSession(frameSession)) throw new TypeError('Invalid shared frame session');
    if (this.settings.honorGlobalPrivacyControl !== false &&
        (globalThis.navigator as { globalPrivacyControl?: boolean } | undefined)?.globalPrivacyControl === true) return;
    this.identity.load(frameSession);
    this.page = page;
    this.queue.persist = !this.identity.joinedFrame;
    if (!this.identity.joinedFrame) this.queue.restore(this.identity.visitorId, this.settings.events ?? {});
    this.listeners = new AbortController();
    this.queue.signal = this.listeners.signal;
    const listen = { signal: this.listeners.signal, passive: true };
    this.keyboard.attach(listen);
    this.pointer.attach(listen);
    this.forms.attach(listen);
    this.scroll.attach(listen);
    this.replay.attach(listen);
    this.domReplay.attach(listen);
    this.viewport.attach(listen);
    this.health.attach(listen);
    this.insight.attach(listen);
    document.addEventListener('copy', this.clipboard, listen);
    document.addEventListener('paste', this.clipboard, listen);
    document.addEventListener('visibilitychange', this.visibilityChange, listen);
    window.addEventListener('pagehide', () => {
      this.forms.abandon();
      this.mood?.end();
      this.insight.flush();
      if (this.settings.lifecycle) this.emit({ kind: 'lifecycle', state: 'leave' });
      this.hiddenAt ??= Date.now();
      this.queue.setLeaving(true);
      this.hide();
    }, listen);
    window.addEventListener('pageshow', event => {
      this.queue.setLeaving(false);
      if (!event.persisted) return this.visibilityChange();
      const awayMs = this.awayMs();
      this.pageView(this.page);
      if (this.settings.lifecycle) this.emit({ kind: 'lifecycle', state: 'restored', ...awayMs });
    }, listen);
    window.addEventListener('online', () => { void this.flush(); }, listen);
    const auto = this.settings.autoCapture;
    if (typeof auto === 'object' && auto.routes) {
      this.routePath = location.pathname;
      watchLocation(() => {
        if (location.pathname === this.routePath) return;
        this.routePath = location.pathname;
        const label = this.routePage();
        if (label && label !== this.page) this.pageView(label);
      }, this.listeners.signal);
    }
    this.beginPage();
    if (this.moodConsent) this.mood?.start();
    // Ask the receiver now rather than at the first batch, so its mood model applies from the start.
    if (this.mood) this.queue.prepare();
    this.tick = window.setInterval(() => {
      // Report visible time in chunks so a crashed tab still contributes most of it.
      if (!document.hidden) {
        this.visibility.close();
        this.visibility.open();
      }
      if (this.queue.retryDue) void this.flush();
    }, TICK_MS);
  }

  /**
   * Records the visitor's choices for optional capture. Mood recognition requires both the `mood`
   * option and `consent({ mood: true })`; withdrawing consent stops it immediately.
   */
  consent(choices: { mood?: boolean }): void {
    if (choices.mood === undefined) return;
    this.moodConsent = choices.mood;
    if (!this.listeners) return;
    if (choices.mood) this.mood?.start();
    else this.mood?.stop();
  }

  /** Stops capture, discards unsent events and forgets the visitor and session IDs, prediction calibration and mood baseline. */
  reset(): void {
    this.stop();
    this.identity.clear();
    this.insight.clearCalibration();
    this.mood?.forget();
    this.moodConsent = false;
  }

  /** Notify the tracker after a single-page application changes routes. */
  pageView(page: string): void {
    if (!isLabel(page)) throw new TypeError('Invalid page label');
    if (!this.listeners) return;
    this.forms.abandon();
    this.mood?.end();
    this.insight.flush();
    this.visibility.close();
    this.pointer.clear();
    this.visibility.disconnect();
    this.page = page;
    this.beginPage();
  }

  track(kind: 'account_created' | 'open', target?: Target): void {
    checkTarget(target);
    this.emit({ kind }, target);
  }

  /** Records what happened to an offer of help, e.g. from `@zhenglinlei/oculus/help`. `trigger` is the mood or fast signal behind it. */
  trackHelp(state: 'shown' | 'accepted' | 'dismissed' | 'held_out', trigger: ReportedMood | FastKindName, target?: Target): void {
    checkTarget(target);
    if (!['shown', 'accepted', 'dismissed', 'held_out'].includes(state) ||
        !(moodNames as readonly string[]).includes(trigger) && !(fastKinds as readonly string[]).includes(trigger)) {
      throw new TypeError('Invalid help event');
    }
    this.emit({ kind: 'help', state, trigger }, target);
  }

  /**
   * Report what followed a help offer: `offer` is what the visitor did with it (`accepted`, `dismissed`, `ignored`,
   * or `held_out` for the control group that saw none) and `outcome` what happened next (`progressed`, `stuck`,
   * `left`, `timeout`). The [help component](../docs/help.md) calls this for you.
   */
  trackHelpOutcome(offer: HelpOffer, outcome: HelpOutcome, trigger: ReportedMood | FastKindName, durationMs: number, target?: Target): void {
    checkTarget(target);
    if (!(helpOffers as readonly string[]).includes(offer) || !(helpOutcomes as readonly string[]).includes(outcome) ||
        !(moodNames as readonly string[]).includes(trigger) && !(fastKinds as readonly string[]).includes(trigger) ||
        !Number.isSafeInteger(durationMs) || durationMs < 0) {
      throw new TypeError('Invalid help outcome');
    }
    this.emit({ kind: 'help_outcome', offer, outcome, trigger, durationMs }, target);
  }

  trackEvent(name: string, properties: Record<string, PropertyValue> = {}, target?: Target): void {
    if (!validBusinessEvent(this.settings.events ?? {}, name, properties)) {
      throw new TypeError('Business event does not match the registry: ' + name);
    }
    checkTarget(target);
    this.emit({ kind: 'business', name, properties: { ...properties } }, target);
  }

  component(target: Target, state: 'open' | 'closed'): void {
    checkTarget(target);
    if (state !== 'open' && state !== 'closed') throw new TypeError('Invalid component state');
    this.emit({ kind: 'component', state }, target);
  }

  beginAction(name: string, target?: Target): string {
    if (!isLabel(name)) throw new TypeError('Invalid action name');
    checkTarget(target);
    if (!this.listeners) return '';
    const token = randomId();
    if (this.actions.size >= MAX_OPEN_ACTIONS) {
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
    this.health.recordINP(value);
  }

  frameSession(): FrameSession | undefined {
    return this.listeners ? this.identity.frameSession() : undefined;
  }

  async history(cursor?: string): Promise<SessionHistory> {
    const signal = this.listeners?.signal;
    if (!signal) throw new Error('Start Oculus before requesting history');
    const url = new URL('sessions', this.base);
    url.searchParams.set('visitorId', this.identity.visitorId);
    if (cursor) url.searchParams.set('cursor', cursor);
    if (!await this.flush()) throw new Error('Could not send pending events before requesting history');
    const response = await fetch(url, { signal, credentials: this.queue.credentials });
    if (!response.ok) throw new Error('History request failed: ' + response.status);
    return response.json();
  }

  /** Stop capture and discard unsent events. A dispatched request may already reach the server. */
  stop(): void {
    this.listeners?.abort();
    this.listeners = undefined;
    this.queue.signal = undefined;
    this.mood?.stop();
    this.replay.stop();
    this.domReplay.stop();
    this.scroll.stop();
    this.viewport.stop();
    this.health.stop();
    this.insight.stop();
    this.visibility.discard();
    this.forms.clear();
    this.actions.clear();
    this.pointer.clear();
    this.keyboard.reset();
    window.clearInterval(this.tick);
    this.queue.clear();
    this.queue.save();
  }

  /**
   * The mood model the receiver serves (`GET /version` `mood`): null when it serves none or has not been asked yet.
   * Its weights win over the ones configured in `options.mood.weights`.
   */
  moodModel(): MoodModel | null {
    return this.queue.moodModel ?? null;
  }

  /**
   * Keeps a standalone mood reader (React `useMood`, Angular `injectMood`, the help component, your own) on the
   * receiver's model, now and whenever it changes, so every reader on the page weighs evidence the same way.
   * Returns a function that stops following it.
   */
  connectMoodReader(reader: Pick<MoodReader, 'useModel'>): () => void {
    if (this.queue.moodModel !== undefined) reader.useModel(this.queue.moodModel);
    return this.queue.onMoodModel(model => reader.useModel(model));
  }

  /**
   * How reliable click prediction (`clickIntent`) has been for this visitor: `accuracy` is the share of predictions
   * that came true (smoothed), `mean` the probability the model gave them, and `n` the (decayed) number of resolved
   * predictions. `adjust(p)` turns a model probability into one fitted to this visitor. Stored per visitor in
   * localStorage and cleared by `reset()`.
   */
  intentAccuracy(): { accuracy: number; mean: number; n: number; adjust(probability: number): number } {
    const state = this.insight.intentCalibration();
    return { ...calibrationAccuracy(state), adjust: probability => adjustProbability(probability, state) };
  }

  /**
   * Observes derived signals (`dead_click`, `error_click`, `rage_tap`, `tap_miss`, `zoom`) as capture produces them,
   * for example to feed your own mood reader with `reader.push({ type: 'signal', signal, time: performance.now() })`.
   * The SDK's own mood capture and the help component already do this. Returns a function that stops observing.
   */
  onSignal(listener: (signal: MoodSignal) => void): () => void {
    this.signalListeners.add(listener);
    return () => { this.signalListeners.delete(listener); };
  }

  /** A snapshot of the tracker's state for debugging. */
  inspect(): OculusInspection {
    const session = this.listeners ? this.identity.frameSession() : undefined;
    const { settings } = this;
    return {
      started: !!this.listeners, page: this.page, visitorId: session?.visitorId ?? null, sessionId: session?.sessionId ?? null,
      endpoint: this.base.href, pendingEvents: this.queue.pendingEvents, moodConsent: this.moodConsent,
      receiver: receiverOf(this.queue.receiverKinds), unsupportedEvents: this.queue.unsupportedEvents,
      receiverMoodModel: this.queue.moodModel === undefined ? 'unknown' : this.queue.moodModel?.model ?? 'none',
      privacySignal: settings.honorGlobalPrivacyControl !== false &&
        (globalThis.navigator as { globalPrivacyControl?: boolean } | undefined)?.globalPrivacyControl === true,
      features: {
        mood: !!settings.mood, autoCapture: !!settings.autoCapture, domReplay: !!settings.domReplay,
        replay: !!settings.replay, focus: !!settings.focus, lifecycle: !!settings.lifecycle
      }
    };
  }

  /** Observes each outgoing batch body (JSON) before it is sent. Returns a function that stops observing. */
  onBatch(listener: (body: string) => void): () => void {
    this.queue.batchListeners.add(listener);
    return () => this.queue.batchListeners.delete(listener);
  }

  capabilities(): Promise<{ versions: number[]; maxBatch: number }> {
    return this.queue.capabilities();
  }

  flush(): Promise<boolean> {
    return this.queue.flush();
  }

  private emit(signal: Signal, target?: Target, section?: SectionPosition): void {
    if (!this.listeners || this.scope.excludesId(target?.id) || this.scope.excludesId(section?.id)) return;
    // Derived signals also feed mood recognition, whether or not this session is sampled for delivery.
    if ((MOOD_SIGNALS as readonly string[]).includes(signal.kind)) {
      for (const listener of this.signalListeners) {
        try {
          listener(signal.kind as MoodSignal);
        } catch {
          // A listener must not stop capture.
        }
      }
    }
    let sampleRate: number | undefined;
    if (signal.kind === 'pointer') {
      const rates = this.settings.targetPointerRates;
      const key = target ? target.kind + '/' + target.id : '';
      const rate = rates && Object.hasOwn(rates, key) ? rates[key] : this.settings.pointerRate ?? 1;
      if (rate === 0 || (rate < 1 && Math.random() >= rate)) return;
      if (rate < 1) sampleRate = rate;
    }
    const time = Date.now();
    const session = this.identity.touch(time, signal.kind === 'page_view');
    if (!session.included) return;
    const sessionRate = session.rate < 1 ? session.rate : undefined;
    this.queue.append(this.identity.visitorId, session.id, {
      ...signal, id: randomId(), time, page: this.page, pageViewId: this.pageViewId, target, section, sampleRate, sessionRate
    });
  }

  private beginPage(): void {
    this.pageViewId = randomId();
    this.scroll.reset();
    this.keyboard.reset();
    const { innerWidth: width, innerHeight: height } = window;
    // The first view of a document says how it was reached, so replays can mark reloads and back/forward returns.
    const navigation = this.navigationReported ? undefined : navigationType();
    this.navigationReported = true;
    this.emit({ kind: 'page_view', viewport: { width, height }, ...(navigation ? { navigation } : {}) });
    this.scope.auto?.reset();
    this.replay.beginPage();
    this.domReplay.beginPage();
    this.visibility.observeSections();
    this.visibility.open();
  }

  /** The page label for the current URL from `autoCapture.routes`, if configured and valid. */
  private routePage(): string | undefined {
    const auto = this.settings.autoCapture;
    const routes = typeof auto === 'object' ? auto.routes : undefined;
    if (!routes || typeof location === 'undefined') return;
    let label: string | undefined;
    try {
      label = typeof routes === 'function' ? routes(location) : routeLabel(location.pathname);
    } catch {
      return;
    }
    return isLabel(label) ? label : undefined;
  }

  private clipboard = (event: Event): void => {
    const source = this.scope.source(event);
    if (!this.scope.isExcluded(source)) this.emit({ kind: event.type as 'copy' | 'paste' }, this.scope.resolve(source)?.target);
  };

  /** Time since the page was hidden or left, as an `awayMs` field; empty when it was not. */
  private awayMs(): { awayMs?: number } {
    const since = this.hiddenAt;
    this.hiddenAt = undefined;
    return since === undefined ? {} : { awayMs: Math.max(0, Date.now() - since) };
  }

  private hide(): void {
    this.insight.flush();
    this.scroll.flush();
    this.domReplay.flush();
    this.visibility.close();
    this.pointer.clear();
    this.queue.save();
    void this.flush();
  }

  private visibilityChange = (): void => {
    if (document.hidden) {
      if (this.settings.lifecycle) this.emit({ kind: 'lifecycle', state: 'hidden' });
      this.hiddenAt ??= Date.now();
      this.hide();
      return;
    }
    const awayMs = this.awayMs();
    if (this.settings.lifecycle) this.emit({ kind: 'lifecycle', state: 'visible', ...awayMs });
    this.insight.resume();
    this.visibility.open();
  };
}

export { annotate, bindRoutes, confirmedAction, inspectAnnotations, inspectAutoTargets } from './integration.js';
export { routeLabel } from './auto-capture.js';
export type { AutoCaptureOptions } from './auto-capture.js';
export type { DomReplayOptions } from './capture/dom-replay.js';
export { bindReactRouter, bindVueRouter, componentAttributes } from './adapters.js';
export { bindFrameSession, requestFrameSession } from './frames.js';
export type { FrameSession } from './frames.js';
export { DEFAULT_MOOD_WEIGHTS, MoodEngine, MOOD_ALERT, MOOD_REACTION_START, defaultMoodClassifier, moodClassifier, resolveMoodWeights } from './mood.js';
export type { FastKind, MoodClassifier, MoodInput, MoodModel, MoodWeights, ResolvedMoodWeights, MoodSignal, MoodEngineOptions, MoodName, MoodObservation, MoodReading, MoodTarget } from './mood.js';
export { createMoodReader } from './mood-reader.js';
export { adjustProbability, calibrationAccuracy, clickProbabilities, kinematics, newCalibration, predictPoint, predictionTracker, updateCalibration } from './intent.js';
export type { Candidate, ClickPrediction, Factors, IntentCalibration, Motion, RankedTarget, Rect, Sample } from './intent.js';
export type { MoodReader, MoodReaderOptions } from './mood-reader.js';
