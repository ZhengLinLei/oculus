import { isSamplingRate, isUuid } from '../contracts/index.js';
import { randomId } from './uuid.js';

export interface FrameSession {
  visitorId: string;
  sessionId: string;
  sessionRate: number;
  included: boolean;
}

export function isFrameSession(value: unknown): value is FrameSession {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<FrameSession>;
  // A session sampled at rate zero can never be included.
  return isUuid(session.visitorId) && isUuid(session.sessionId) && isSamplingRate(session.sessionRate) &&
    typeof session.included === 'boolean' && (session.sessionRate !== 0 || !session.included);
}

function verifyOrigin(value: string): string {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value) {
    throw new TypeError('Expected an exact HTTP(S) frame origin');
  }
  return value;
}

/** Call after both frames agree to share pseudonymous session context. */
export function bindFrameSession(
  frame: HTMLIFrameElement,
  childOrigin: string,
  current: () => FrameSession | undefined
): () => void {
  const origin = verifyOrigin(childOrigin);
  const controller = new AbortController();
  window.addEventListener('message', event => {
    const child = frame.contentWindow;
    if (!child || event.source !== child || event.origin !== origin || event.data?.type !== 'oculus.frame.request' ||
        !isUuid(event.data?.nonce)) return;
    const session = current();
    if (session) child.postMessage({ type: 'oculus.frame.response', nonce: event.data.nonce, session }, origin);
  }, { signal: controller.signal });
  return () => controller.abort();
}

export async function requestFrameSession(parentOrigin: string, timeoutMs = 2000): Promise<FrameSession> {
  const origin = verifyOrigin(parentOrigin);
  if (window.parent === window) throw new Error('Frame session requests require an embedded page');
  const nonce = randomId();
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      controller.abort();
      reject(new Error('No authorized parent session received'));
    }, timeoutMs);
    window.addEventListener('message', event => {
      if (event.source !== window.parent || event.origin !== origin || event.data?.type !== 'oculus.frame.response' ||
          event.data.nonce !== nonce || !isFrameSession(event.data.session)) return;
      window.clearTimeout(timer);
      controller.abort();
      resolve(event.data.session);
    }, { signal: controller.signal });
    try {
      window.parent.postMessage({ type: 'oculus.frame.request', nonce }, origin);
    } catch (error) {
      window.clearTimeout(timer);
      controller.abort();
      reject(error);
    }
  });
}
