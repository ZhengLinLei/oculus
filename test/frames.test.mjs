import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { bindFrameSession } from '@zhenglinlei/oculus';

test('frame binding only answers the configured frame and exact origin, then detaches', t => {
  const mockWindow = new EventTarget();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true });
  t.after(() => original ? Object.defineProperty(globalThis, 'window', original) : delete globalThis.window);
  const responses = [];
  const child = { postMessage: (data, origin) => responses.push({ data, origin }) };
  const frame = { contentWindow: child };
  const session = { visitorId: randomUUID(), sessionId: randomUUID(), sessionRate: 1, included: true };
  const origin = 'https://embedded.example';
  const nonce = randomUUID();
  const send = (source, senderOrigin) => mockWindow.dispatchEvent(Object.assign(new Event('message'), {
    source, origin: senderOrigin, data: { type: 'oculus.frame.request', nonce }
  }));
  const stop = bindFrameSession(frame, origin, () => session);
  send(child, 'https://unexpected.example');
  send({ postMessage() {} }, origin);
  assert.deepEqual(responses, []);
  send(child, origin);
  assert.deepEqual(responses, [{ origin, data: { type: 'oculus.frame.response', nonce, session } }]);
  stop();
  send(child, origin);
  assert.equal(responses.length, 1);
});
