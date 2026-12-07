import assert from 'node:assert/strict';
import test from 'node:test';
import { csv, funnelReport, retentionReport, variants } from '../analytics/reports.js';
import { syntheticBatches } from '../demo/synthetic.mjs';

const day = 86_400_000;
const event = (kind, time, sessionId = '1', extra = {}) => ({ kind, time, sessionId, visitorId: 'v', ...extra });

test('a configured visitor funnel crosses sessions and preserves progress with optional steps', () => {
  const events = [event('page_view', day), event('form_start', day + 100), event('account_created', day * 2, '2')];
  const steps = ['page_view', 'click?', 'form_start', 'account_created']
    .map(name => ({ event: name.replace('?', ''), optional: name.endsWith('?') }));
  assert.equal(funnelReport(events, steps).conversions, 0);
  assert.deepEqual(funnelReport(events, steps, { scope: 'visitor', windowMs: day }).hits, [1, 0, 1, 1]);
  assert.equal(funnelReport(events, steps, { scope: 'visitor', windowMs: day - 1 }).conversions, 0);
});

test('an optional step cannot consume the only matching required event', () => {
  const steps = [{ event: 'page_view' }, { event: 'click', optional: true }, { event: 'click' }];
  const result = funnelReport([event('page_view', 100), event('click', 120)], steps);
  assert.equal(result.conversions, 1);
  assert.deepEqual(result.hits, [1, 0, 1]);
});

test('retention omits open windows and reporting supports synthetic exposure data', () => {
  const rows = retentionReport([event('page_view', day), event('open', 2 * day)], 'first_seen', [1, 7], day * 3);
  assert.deepEqual(rows[0].offsets, [{ eligible: 1, returned: 1 }, { eligible: 0, returned: 0 }]);
  const events = syntheticBatches().flatMap(batch => batch.events.map(event => ({ ...event, visitorId: batch.visitorId, sessionId: batch.sessionId })));
  const result = variants(events, 'business/experiment_exposure', 'account_created');
  assert.equal(result.length, 2);
  assert.ok(result.every(row => row.visitors >= 5 && row.interval.length === 2));
});

test('CSV escapes cells and neutralizes spreadsheet formulas', () => {
  assert.equal(csv([['"a"', '=0', -1]]), '"""a""","\'=0","-1"\r\n');
});

test('keyboard transitions stay within a page view and count associated activations', async () => {
  const { keyboardNavigation } = await import('../analytics/reports.js');
  const focus = (id, time, direction, view = 'same') => event('focus', time, '1', {
    page: 'checkout', pageViewId: view, target: { kind: 'btn', id }, input: 'keyboard', direction
  });
  const activation = event('click', 120, '1', {
    page: 'checkout', pageViewId: 'same', target: { kind: 'btn', id: 'pay' }, keyboard: true
  });
  const report = keyboardNavigation([
    focus('back', 100, 'forward'), focus('pay', 110, 'forward'), activation, focus('back', 200, 'backward', 'other')
  ]);
  assert.deepEqual(report.edges, [{ page: 'checkout', from: 'btn/back', to: 'btn/pay', direction: 'forward', count: 1 }]);
  assert.equal(report.checkpoints.find(row => row.target === 'btn/pay').activations, 1);
});

test('release analysis matches declared changed sections and keeps first-observed historical markers', async () => {
  const { releaseDeltas, timelineMarkers } = await import('../analytics/reports.js');
  const all = [];
  for (const [release, converted] of [['baseline', true], ['current', false]]) {
    for (let index = 0; index < 10; index++) {
      const sessionId = release + index;
      const base = { page: 'product', pageViewId: sessionId };
      const target = { kind: 'section', id: 'hero' };
      const time = release === 'baseline' ? 100 : 86_400_000;
      all.push(event('business', time, sessionId, { ...base, name: 'release_view', properties: { release } }));
      all.push(event('section_visible', time + 10, sessionId, { ...base, durationMs: 8, target }));
      if (converted) all.push(event('account_created', time + 20, sessionId, base));
      else all.push(event('business', time + 11, sessionId, { ...base, name: 'release_change', properties: { release }, target }));
    }
  }
  assert.deepEqual([...timelineMarkers(all).values()], [['Release baseline'], ['Release current']]);
  const [comparison] = releaseDeltas(all, 'baseline', 'current', 'account_created');
  assert.equal(comparison.changed, true);
  assert.equal(comparison.signal, 'Lower observed completion');
  assert.equal(comparison.delta, -1);
});

test('weights session funnels and point density by their inclusion probabilities', async () => {
  const { eventWeight, sectionMaps } = await import('../analytics/analytics.js');
  const first = [
    event('page_view', 100, 'a', { sessionRate: .25 }),
    event('account_created', 120, 'a', { sessionRate: .25 })
  ];
  const second = [event('page_view', 130, 'b')];
  const result = funnelReport([...first, ...second], [{ event: 'page_view' }, { event: 'account_created' }]);
  assert.deepEqual(result.hits, [5, 4]);
  assert.equal(result.conversions, 4);
  const point = event('pointer', 140, 'a', {
    page: 'home', width: 400, section: { id: 'hero', x: .2, y: .2 }, sessionRate: .25, sampleRate: .5
  });
  assert.equal(eventWeight(point), 8);
  assert.deepEqual(sectionMaps([point], 'home', 'hero', 'pointer', 2)[0].cells, [8, 0, 0, 0]);
});
