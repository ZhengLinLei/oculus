import { MAX_BATCH, VERSION, eventFor, isUuid, validEvent, validMoodModel } from '../contracts/index.js';
import type { BusinessRegistry, EventBatch, MoodModel, OculusEvent, ReceiverKinds } from '../contracts/index.js';
import { readStorage, writeStorage } from './identity.js';

const MAX_QUEUED_BATCHES = 25;
const MAX_BODY_BYTES = 48 * 1024;
const BUFFER_WRITE_DELAY_MS = 1000;
const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 60_000;
/** A tab asks the receiver again after this long, so a retuned mood model reaches long-lived tabs. */
const RECEIVER_MAX_AGE_MS = 30 * 60_000;

/** `unsupported`: events the receiver does not accept (see `negotiate`), left out instead of sent. */
export type QueueMetrics = { dropped: number; pending: number; retryInMs: number; unsupported: number };

export interface TransportOptions {
  credentials?: RequestCredentials;
  eventToken?: string;
  offlineBufferMs?: number;
  queueMetrics?: boolean;
  inspectBatch?: (body: string) => void;
  diagnostics?: (metrics: QueueMetrics) => void;
  /**
   * Default true: ask the receiver (`GET {endpoint}/version`) which event kinds it accepts before the first send.
   * A receiver that lists `kinds` gets only those; one that does not gets the original version 1 contract, with
   * later kinds and fields left out. false sends everything, for receivers known to accept the current contract.
   */
  negotiate?: boolean;
}

type Delivery = 'sent' | 'rejected' | 'failed';

/** A receiver will never accept this request as sent; retrying would block the queue forever. */
const isPermanentRejection = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;

/**
 * Bounded in-memory queue of batches with ordered delivery, exponential retry backoff and an optional
 * sessionStorage buffer that survives reloads for `offlineBufferMs`.
 */
export class EventQueue {
  /** Set while capture runs; aborting it cancels in-flight requests. */
  signal?: AbortSignal;
  /** Embedded frames that share a parent session never persist the buffer. */
  persist = true;
  private batches: EventBatch[] = [];
  private pending?: Promise<Delivery>;
  private failedAttempts = 0;
  private maxBatch = MAX_BATCH;
  /** After a rejection, smaller requests isolate the event the receiver refuses. */
  private rejectionLimit = Infinity;
  private dropped = 0;
  private reportedDrops = 0;
  private nextRetry = 0;
  private negotiating?: Promise<boolean>;
  private mood?: MoodModel | null;
  private receiverAt = 0;
  private readonly moodListeners = new Set<(model: MoodModel | null) => void>();
  private receiver?: ReceiverKinds;
  private unsupported = 0;
  /** Extra observers of outgoing bodies, such as the debug addon. */
  readonly batchListeners = new Set<(body: string) => void>();
  private bufferTimer?: number;

  constructor(
    private readonly base: URL,
    private readonly options: TransportOptions,
    private readonly bufferKey: string,
    /** Called once the backlog drains after overflow, so the tracker can report delivery health. */
    private readonly onDropsDelivered: (dropped: number) => void
  ) {}

  get pendingEvents(): number {
    return this.batches.reduce((sum, batch) => sum + batch.events.length, 0);
  }

  get retryDue(): boolean {
    return Date.now() >= this.nextRetry;
  }

  get credentials(): RequestCredentials {
    return this.options.credentials ?? 'same-origin';
  }

  append(visitorId: string, sessionId: string, event: OculusEvent): void {
    let batch = this.batches.at(-1);
    if (!batch || batch.sessionId !== sessionId || batch.events.length >= this.maxBatch) {
      batch = { version: VERSION, visitorId, sessionId, events: [] };
      this.batches.push(batch);
      if (this.batches.length > MAX_QUEUED_BATCHES) {
        // Keep the batch that is currently in flight.
        this.dropped += this.batches.splice(this.pending ? 1 : 0, 1)[0].events.length;
        this.notify();
      }
    }
    if (this.persist && this.options.offlineBufferMs && this.bufferTimer === undefined) {
      this.bufferTimer = window.setTimeout(() => this.save(), BUFFER_WRITE_DELAY_MS);
    }
    batch.events.push(event);
  }

  /** Restores unexpired, still-valid events saved by an earlier page load for the same visitor. */
  restore(visitorId: string, registry: BusinessRegistry): void {
    const maxAge = this.options.offlineBufferMs ?? 0;
    if (!maxAge) return;
    try {
      const saved = JSON.parse(readStorage(this.bufferKey, false) ?? '[]');
      if (!Array.isArray(saved)) return;
      const oldest = Date.now() - maxAge;
      this.batches = saved.slice(-MAX_QUEUED_BATCHES)
        .filter(batch => batch?.version === VERSION && batch.visitorId === visitorId && isUuid(batch.sessionId) &&
          Array.isArray(batch.events) && batch.events.length <= MAX_BATCH)
        .map(batch => ({ ...batch, events: batch.events.filter((event: OculusEvent) =>
          event?.time >= oldest && validEvent(event, registry)) }))
        .filter(batch => batch.events.length);
    } catch {
      // Ignore a malformed or obsolete buffer.
    }
  }

  save(): void {
    window.clearTimeout(this.bufferTimer);
    this.bufferTimer = undefined;
    if (this.persist && this.options.offlineBufferMs) writeStorage(this.bufferKey, JSON.stringify(this.batches), false);
  }

  /** Discards everything queued and resets retry state. */
  clear(): void {
    this.batches = [];
    this.failedAttempts = 0;
    this.nextRetry = 0;
    this.dropped = 0;
    this.reportedDrops = 0;
  }

  async capabilities(signal?: AbortSignal): Promise<{ versions: number[]; maxBatch: number; kinds?: string[]; mood?: MoodModel }> {
    const response = await fetch(new URL('version', this.base), { headers: this.authorization(), credentials: this.credentials, signal });
    if (!response.ok) throw new Error('Capabilities request failed: ' + response.status);
    const result = await response.json();
    if (!Array.isArray(result?.versions) || !result.versions.includes(VERSION) ||
        !Number.isSafeInteger(result.maxBatch) || result.maxBatch < 1) {
      throw new Error('Endpoint does not advertise a compatible contract');
    }
    this.maxBatch = Math.min(MAX_BATCH, result.maxBatch);
    const kinds = Array.isArray(result.kinds) && result.kinds.every((kind: unknown) => typeof kind === 'string') ? result.kinds : undefined;
    this.remember(kinds ? { kinds: new Set(kinds) } : 'legacy', this.maxBatch, validMoodModel(result.mood) ? result.mood : null);
    return result;
  }

  /** What the receiver accepts: 'all' (negotiation off), its kinds, 'legacy', or undefined while unknown. */
  get receiverKinds(): ReceiverKinds | undefined {
    return this.options.negotiate === false ? 'all' : this.receiver;
  }

  get unsupportedEvents(): number {
    return this.unsupported;
  }

  /** The receiver's mood model: null when it serves none, undefined until it was asked. */
  get moodModel(): MoodModel | null | undefined {
    return this.mood;
  }

  /** Calls `listener` whenever the receiver's mood model becomes known or changes. Returns a function that stops it. */
  onMoodModel(listener: (model: MoodModel | null) => void): () => void {
    this.moodListeners.add(listener);
    return () => this.moodListeners.delete(listener);
  }

  /**
   * Asks the receiver now, without waiting for the first batch, so its mood model applies from the start, and
   * asks again in the background once the answer is older than 30 minutes. Does nothing when negotiation is off,
   * the answer is fresh, or a request is under way.
   */
  prepare(): void {
    if (this.options.negotiate === false || this.negotiating) return;
    if (!this.receiverKinds) this.recall();
    const signal = this.signal;
    const fresh = this.receiverKinds && Date.now() - this.receiverAt < RECEIVER_MAX_AGE_MS;
    if (fresh || !signal || signal.aborted) return;
    this.negotiating = this.negotiate(signal).finally(() => { this.negotiating = undefined; });
  }

  /** Keeps the receiver's answer for this tab, so later pages do not ask again. */
  private remember(receiver: ReceiverKinds, maxBatch: number, mood: MoodModel | null = null): void {
    this.receiver = receiver;
    this.receiverAt = Date.now();
    this.setMood(mood);
    const kinds = typeof receiver === 'object' ? [...receiver.kinds] : receiver;
    writeStorage(this.receiverKey, JSON.stringify({ kinds, maxBatch, mood, at: Date.now() }), false);
  }

  private setMood(mood: MoodModel | null): void {
    if (this.mood !== undefined && JSON.stringify(this.mood) === JSON.stringify(mood)) return;
    this.mood = mood;
    for (const listener of this.moodListeners) {
      try {
        listener(mood);
      } catch {
        // A listener must not stop delivery.
      }
    }
  }

  private recall(): void {
    try {
      const saved = JSON.parse(readStorage(this.receiverKey, false) ?? 'null');
      if (!saved || !Number.isSafeInteger(saved.maxBatch) || saved.maxBatch < 1) return;
      if (!(Date.now() - saved.at < RECEIVER_MAX_AGE_MS)) return;
      if (saved.kinds === 'legacy') this.receiver = 'legacy';
      else if (Array.isArray(saved.kinds) && saved.kinds.every((kind: unknown) => typeof kind === 'string')) this.receiver = { kinds: new Set(saved.kinds) };
      else return;
      this.maxBatch = Math.min(MAX_BATCH, saved.maxBatch);
      this.receiverAt = saved.at;
      this.setMood(validMoodModel(saved.mood) ? saved.mood : null);
    } catch {
      // Ask again.
    }
  }

  private get receiverKey(): string {
    return 'oculus.receiver.v1:' + this.base.href;
  }

  /** Learns what the receiver accepts. False when it could not be reached (retry later). */
  private async negotiate(signal: AbortSignal): Promise<boolean> {
    try {
      await this.capabilities(signal);
    } catch (error) {
      if (signal.aborted) return false;
      // Reached, but no usable answer (an older or stricter receiver): assume the original contract.
      const answered = error instanceof SyntaxError ||
        (error instanceof Error && /^(Capabilities request failed: 4|Endpoint does not)/.test(error.message));
      if (!answered) return false;
      this.remember('legacy', this.maxBatch);
    }
    return true;
  }

  private leaving = false;

  /**
   * Marks the page as being left (pagehide), so requests use keepalive even when the page is still visible, as it is
   * during a same-tab navigation. Cleared when the page is shown again.
   */
  setLeaving(leaving: boolean): void {
    this.leaving = leaving;
  }

  /** Sends queued batches in order. Resolves true once the queue is empty, false if delivery must wait. */
  async flush(): Promise<boolean> {
    if (this.pending) {
      if (await this.pending === 'failed') return false;
      return this.flush();
    }
    const batch = this.batches[0];
    if (!batch) return true;
    const signal = this.signal;
    if (!signal || signal.aborted) return false;
    if (!this.receiverKinds) this.recall();
    // A known but old answer is refreshed in the background; this batch goes out under the old one.
    else this.prepare();
    if (!this.receiverKinds) {
      if (!this.negotiating) {
        this.negotiating = this.negotiate(signal).finally(() => { this.negotiating = undefined; });
      }
      if (!await this.negotiating) {
        if (this.signal !== signal) return false;
        this.failedAttempts++;
        this.nextRetry = Date.now() + Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (this.failedAttempts - 1));
        this.notify();
        return false;
      }
      // Stopped or restarted while asking.
      if (this.signal !== signal) return false;
      return this.flush();
    }
    // Leave out what this receiver cannot take, instead of having every request refused.
    const receiver = this.receiverKinds;
    if (receiver !== 'all') {
      const adapted = batch.events.map(event => eventFor(receiver, event)).filter((event): event is OculusEvent => event !== null);
      if (adapted.length !== batch.events.length) {
        this.unsupported += batch.events.length - adapted.length;
        batch.events = adapted;
        this.notify();
      }
      if (!batch.events.length) {
        this.batches.shift();
        return this.flush();
      }
    }
    const sent = batch.events.slice(0, Math.min(this.maxBatch, this.rejectionLimit));
    const encoder = new TextEncoder();
    let body = JSON.stringify({ ...batch, events: sent });
    while (sent.length > 1 && encoder.encode(body).length > MAX_BODY_BYTES) {
      sent.length = Math.ceil(sent.length / 2);
      body = JSON.stringify({ ...batch, events: sent });
    }
    this.pending = this.send(body, signal);
    const delivery = await this.pending;
    this.pending = undefined;
    if (delivery === 'rejected' && sent.length > 1) {
      this.rejectionLimit = Math.ceil(sent.length / 2);
      return this.signal === signal ? this.flush() : false;
    }
    this.rejectionLimit = Infinity;
    if (delivery !== 'failed' && this.batches[0] === batch) {
      batch.events.splice(0, sent.length);
      if (!batch.events.length) this.batches.shift();
    }
    if (delivery === 'rejected') this.dropped++;
    // Stopped or restarted while the request was in flight.
    if (this.signal !== signal) return delivery !== 'failed';
    if (delivery === 'failed') {
      this.failedAttempts++;
      this.nextRetry = Date.now() + Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (this.failedAttempts - 1));
      this.save();
      this.notify();
      return false;
    }
    this.failedAttempts = 0;
    this.nextRetry = 0;
    if (this.options.queueMetrics && !this.batches.length && this.dropped > this.reportedDrops) {
      const dropped = this.dropped - this.reportedDrops;
      this.reportedDrops = this.dropped;
      this.onDropsDelivered(dropped);
    }
    this.save();
    this.notify();
    return this.flush();
  }

  private async send(body: string, signal: AbortSignal): Promise<Delivery> {
    try {
      await Promise.resolve();
      if (signal.aborted) return 'failed';
      try {
        this.options.inspectBatch?.(body);
        for (const listener of this.batchListeners) listener(body);
      } catch {
        // A diagnostic callback must not interrupt delivery.
      }
      // keepalive lets a request outlive the page, but browsers cap in-flight keepalive bodies (64 KiB in Chrome),
      // so use it only while the page is being hidden or left, and retry without it if the browser refuses.
      const request = (keepalive: boolean) => fetch(new URL('events', this.base), {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...this.authorization() },
        credentials: this.credentials, body, keepalive, signal
      });
      const hidden = this.leaving || (typeof document !== 'undefined' && document.visibilityState === 'hidden');
      let response: Response;
      try {
        response = await request(hidden);
      } catch (error) {
        if (!hidden || signal.aborted) throw error;
        response = await request(false);
      }
      if (response.ok) return 'sent';
      return isPermanentRejection(response.status) ? 'rejected' : 'failed';
    } catch {
      return 'failed';
    }
  }

  private authorization(): Record<string, string> {
    return this.options.eventToken ? { Authorization: 'Bearer ' + this.options.eventToken } : {};
  }

  private notify(): void {
    try {
      this.options.diagnostics?.({
        dropped: this.dropped, pending: this.batches.reduce((sum, batch) => sum + batch.events.length, 0),
        retryInMs: Math.max(0, this.nextRetry - Date.now()), unsupported: this.unsupported
      });
    } catch {
      // A diagnostic callback must not change capture.
    }
  }
}
