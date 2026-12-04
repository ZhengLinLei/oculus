import assert from 'node:assert/strict';
import test from 'node:test';
import { operationalReport, publishOperationalReport } from '../server/operations.mjs';

test('operations detects a baseline drop and sends only aggregate data', async () => {
  const events = [];
  for (let index = 0; index < 5; index++) {
    events.push({ kind: 'account_created', visitorId: 'v' + index, sessionId: 'old', time: 50 });
    events.push({ kind: 'page_view', visitorId: 'v' + index, sessionId: 'new', time: 150 });
    events.push({ kind: 'form_abandon', target: { id: 'signup' }, visitorId: 'v' + index, sessionId: 'new', time: 160 });
  }
  const report = operationalReport(events, { now: 200, periodMs: 100 });
  assert.deepEqual(report.findings.map(item => item.kind), ['conversion_drop', 'abandonment_increase', 'friction_increase']);
  let called = false;
  await publishOperationalReport(report, { webhook: 'https://example.test/alert' }, async (url, request) => {
    called = true;
    assert.equal(url.host, 'example.test');
    assert.equal(request.redirect, 'error');
    assert.doesNotMatch(request.body, /visitorId|sessionId/);
    return { ok: true };
  });
  assert.ok(called);
});
