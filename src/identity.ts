import { isSamplingRate, isUuid } from '../contracts/index.js';
import { randomId } from './uuid.js';
import type { FrameSession } from './frames.js';

const VISITOR_KEY = 'oculus.visitor.v1';
const SESSION_KEY = 'oculus.session.v1';
const SESSION_IDLE_MS = 30 * 60_000;
/** Session activity is persisted at most once per second. */
const SESSION_WRITE_MS = 1000;

export type SessionState = { id: string; last: number; rate: number; included: boolean };

const emptySession = (): SessionState => ({ id: '', last: 0, rate: 1, included: true });

export function readStorage(key: string, persistent: boolean): string | null {
  try {
    return (persistent ? localStorage : sessionStorage).getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string, persistent: boolean): void {
  try {
    (persistent ? localStorage : sessionStorage).setItem(key, value);
  } catch {
    // The tracker can run with memory-only identifiers.
  }
}

export function removeStorage(key: string, persistent: boolean): void {
  try {
    (persistent ? localStorage : sessionStorage).removeItem(key);
  } catch {
    // Nothing was stored.
  }
}

/**
 * Pseudonymous visitor and session identifiers. The visitor ID lives in localStorage, the session in
 * sessionStorage (one per tab). A cooperating embedded frame can instead adopt its parent's identifiers,
 * which are then never persisted by the child.
 */
export class Identity {
  visitorId = '';
  session = emptySession();
  joinedFrame = false;
  private readonly visitorKey: string;
  private readonly sessionKey: string;

  constructor(namespace: string | undefined, private readonly sessionRate: number) {
    const suffix = namespace ? ':' + namespace : '';
    this.visitorKey = VISITOR_KEY + suffix;
    this.sessionKey = SESSION_KEY + suffix;
  }

  /** Loads identifiers from storage, or adopts a parent frame's session. */
  load(frame?: FrameSession): void {
    if (frame) {
      this.joinedFrame = true;
      this.visitorId = frame.visitorId;
      this.session = { id: frame.sessionId, last: Date.now(), rate: frame.sessionRate, included: frame.included };
      return;
    }
    if (this.joinedFrame) {
      this.visitorId = '';
      this.session = emptySession();
      this.joinedFrame = false;
    }
    const saved = readStorage(this.visitorKey, true);
    this.visitorId ||= isUuid(saved) ? saved : randomId();
    writeStorage(this.visitorKey, this.visitorId, true);
    if (!this.session.id) this.session = this.storedSession() ?? this.session;
  }

  /** Forgets both identifiers, in memory and in storage. */
  clear(): void {
    if (!this.joinedFrame) {
      removeStorage(this.visitorKey, true);
      removeStorage(this.sessionKey, false);
    }
    this.visitorId = '';
    this.session = emptySession();
    this.joinedFrame = false;
  }

  /** Records activity at `time` and returns the current session, starting a new one after 30 idle minutes. */
  touch(time: number, forcePersist: boolean): SessionState {
    let started = false;
    if (!this.session.id || (!this.joinedFrame && time - this.session.last >= SESSION_IDLE_MS)) {
      const rate = this.sessionRate;
      this.session = { id: randomId(), last: time, rate, included: rate === 1 || (rate > 0 && Math.random() < rate) };
      started = true;
    }
    if (started || forcePersist || time - this.session.last >= SESSION_WRITE_MS) {
      this.session.last = time;
      if (!this.joinedFrame) writeStorage(this.sessionKey, JSON.stringify(this.session), false);
    }
    return this.session;
  }

  frameSession(): FrameSession | undefined {
    if (!this.session.id) return;
    const { id: sessionId, rate: sessionRate, included } = this.session;
    return { visitorId: this.visitorId, sessionId, sessionRate, included };
  }

  private storedSession(): SessionState | undefined {
    try {
      const saved = JSON.parse(readStorage(this.sessionKey, false) ?? 'null');
      if (!isUuid(saved?.id) || !Number.isFinite(saved.last)) return;
      const rate = saved.rate ?? 1;
      const included = saved.included ?? true;
      // A zero-rate session must have been excluded; anything else is corrupt.
      if (isSamplingRate(rate) && typeof included === 'boolean' && !(rate === 0 && included)) {
        return { id: saved.id, last: saved.last, rate, included };
      }
    } catch {
      // Ignore invalid storage contents.
    }
  }
}
