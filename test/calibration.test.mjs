import assert from 'node:assert/strict';
import test from 'node:test';
import { calibrate } from '../server/calibration.mjs';

test('benchmarks consented examples against a held-out baseline', () => {
  const records = Array.from({ length: 200 }, (_, index) => ({
    consent: true, visitor: 'example-' + index, segment: index % 2 ? 'returned' : 'first', converted: index % 2 === 1
  }));
  const result = calibrate([...records, { consent: false, visitor: 'excluded', segment: 'first', converted: true }]);
  assert.equal(result.trainingCount + result.heldOutCount, 200);
  assert.ok(result.brier < result.baselineBrier);
});
