import assert from 'node:assert/strict';
import test from 'node:test';
import { clickProbabilities, kinematics, predictPoint, predictionTracker } from 'oculus/debug';

// A pointer moving right at `speed` px/s, sampled every 16 ms, optionally braking.
function trace({ from = [100, 300], speed = 800, ms = 240, braking = 0 }) {
  const samples = [];
  let [x, y] = from;
  let v = speed;
  for (let t = 0; t <= ms; t += 16) {
    samples.push({ t, x, y });
    x += v * 0.016;
    v = Math.max(0, v - braking * 0.016);
  }
  return samples;
}

const pay = { id: 'pay', rect: { x: 400, y: 280, width: 120, height: 40 } };
const help = { id: 'help', rect: { x: 400, y: 600, width: 120, height: 40 } };
const back = { id: 'back', rect: { x: 0, y: 280, width: 60, height: 40 } };

test('kinematics measure speed, heading and braking', () => {
  const steady = kinematics(trace({ speed: 800 }));
  assert.ok(Math.abs(steady.speed - 800) < 40);
  assert.ok(steady.heading < 1 || steady.heading > 359);
  assert.ok(steady.straightness > 0.99);
  assert.ok(kinematics(trace({ speed: 1200, braking: 3000 })).accel < -1000);
  assert.equal(kinematics([]), null);
});

test('prediction looks ahead along the motion and stops sooner when braking', () => {
  const coasting = kinematics(trace({ speed: 1000 }));
  const braking = kinematics(trace({ speed: 1000, braking: 3000 }));
  const ahead = predictPoint(coasting).ahead;
  assert.ok(ahead.x > coasting.x && Math.abs(ahead.y - coasting.y) < 1);
  assert.ok(predictPoint(braking).stop.x - braking.x < predictPoint(coasting).stop.x - coasting.x);
});

test('a pointer braking towards a button makes it the most likely click', () => {
  const motion = kinematics(trace({ from: [150, 300], speed: 1400, braking: 4000 }));
  const result = clickProbabilities(motion, [pay, help, back]);
  assert.equal(result.ranked[0].id, 'pay');
  assert.ok(result.ranked[0].probability > result.ranked[1].probability * 2);
  assert.ok(result.ranked.find(item => item.id === 'back').probability < 0.1);
  const total = result.none + result.ranked.reduce((sum, item) => sum + item.probability, 0);
  assert.ok(Math.abs(total - 1) < 1e-9);
});

test('resting on a button raises its probability with dwell; fast travel is mostly "no click"', () => {
  const resting = kinematics([{ t: 0, x: 450, y: 300 }, { t: 200, x: 451, y: 300 }]);
  const brief = clickProbabilities(resting, [pay, help], { hoveredId: 'pay', hoverMs: 50 }).ranked[0];
  const long = clickProbabilities(resting, [pay, help], { hoveredId: 'pay', hoverMs: 900 }).ranked[0];
  assert.equal(long.id, 'pay');
  assert.ok(long.probability > brief.probability);
  const flying = kinematics(trace({ from: [0, 450], speed: 3000, ms: 120 }));
  assert.ok(clickProbabilities(flying, [pay, help]).none > 0.5);
});

test('the tracker scores a click against the prediction made 300 ms earlier', () => {
  const tracker = predictionTracker({ leadMs: 300 });
  tracker.record(0, { none: 0.2, ranked: [{ id: 'pay', probability: 0.7 }] });
  tracker.record(400, { none: 0.9, ranked: [{ id: 'pay', probability: 0.05 }] });
  assert.deepEqual(tracker.click(350, 'pay'), { hit: true, assigned: 0.7, predicted: 'pay' });
  assert.equal(tracker.click(100, 'pay'), null);
  assert.deepEqual(tracker.stats, { clicks: 1, top1: 1, probabilitySum: 0.7 });
});
