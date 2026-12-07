import assert from 'node:assert/strict';
import test from 'node:test';
import { movementAnalysis, preparePageReplay, replayAt } from '../demo/public/page-replay.js';

test('seeking backward reconstructs the earlier layout, scrolling, actions and pointer', () => {
  const layout = label => ({ width: 390, height: 700, scrollX: 0, scrollY: 0, blocks: [{ label }] });
  const events = [
    { time: 1000, kind: 'replay_layout', layout: layout('Gallery') },
    { time: 1250, kind: 'pointer', x: 30, y: 40 },
    { time: 2000, kind: 'replay_scroll', x: 0, y: 600 },
    { time: 2200, kind: 'click', target: { kind: 'btn', id: 'open-image' } },
    { time: 2300, kind: 'replay_layout', layout: { ...layout('Image dialog'), scrollY: 600 } }
  ];
  const replay = preparePageReplay(events, 1000);
  assert.equal(replayAt(replay, 1400).layout.blocks[0].label, 'Image dialog');
  assert.equal(replayAt(replay, 1400).scroll.y, 600);
  assert.equal(replayAt(replay, 1400).action.target.id, 'open-image');
  assert.equal(replayAt(replay, 300).layout.blocks[0].label, 'Gallery');
  assert.equal(replayAt(replay, 300).scroll.y, 0);
  assert.equal(replayAt(replay, 300).pointer.x, 30);
  assert.equal(replayAt(replay, 300).action, undefined);
});

test('movement percentages use observed denominators and omit empty results', () => {
  const counts = movementAnalysis([
    { kind: 'pointer', speed: 500 },
    { kind: 'pointer', speed: 30 },
    { kind: 'pointer', speed: 0 },
    { kind: 'pointer_pause_outcome', clicked: true },
    { kind: 'pointer_pause_outcome', clicked: false },
    { kind: 'pointer_pause' },
    { kind: 'rapid_reversal' }
  ]);
  assert.equal(counts.pauses, 1);
  assert.equal(counts.reversals, 1);
  assert.deepEqual(counts.rows.map(row => row.percent), [50, 50, null, null]);
});

test('layout capture takes only marked static labels and omits form values and masked elements', async t => {
  const { replayLayout } = await import('../.oculus-build/src/replay-layout.js');
  const css = { display: 'block', visibility: 'visible', opacity: '1', position: 'static',
    backgroundColor: '#112233', color: '#ffffff', borderTopWidth: '0px', fontSize: '16px' };
  const make = ({ label, input, masked, children }) => ({
    value: 'typed email',
    textContent: 'live sensitive text',
    getBoundingClientRect: () => ({ top: 10, left: 20, width: 130, height: 45 }),
    getAttribute: name => name === 'oculus-replay-text' ? label : null,
    querySelectorAll: () => children ?? [],
    matches: selector => selector === 'input, select, textarea' && input,
    closest: selector => masked && selector.includes('[oculus-replay-mask]') ? true : null
  });
  const control = make({ input: true, label: 'ignore text on field' });
  const hidden = make({ label: 'masked label', masked: true });
  const root = make({ label: 'Static heading', children: [control, hidden] });
  const globals = {
    document: { body: root, documentElement: root, querySelectorAll: () => [root] },
    window: { scrollX: 0, scrollY: 100, innerWidth: 390, innerHeight: 700, getComputedStyle: () => css }
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const layout = replayLayout(() => false);
  assert.equal(layout.blocks.length, 2);
  assert.equal(layout.blocks[0].label, 'Static heading');
  assert.equal(layout.blocks[0].y, 110);
  assert.equal(layout.blocks[1].label, undefined);
  assert.doesNotMatch(JSON.stringify(layout), /typed email|live sensitive text|masked label/);
});
