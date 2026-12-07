import { randomUUID } from 'node:crypto';

/** A deterministic mix of recognized behavioural states, so mood dashboards have data. */
function syntheticMood(index, visit) {
  const signup = { kind: 'btn', id: 'signup' };
  const form = { kind: 'form', id: 'signup' };
  switch ((index + visit) % 6) {
    case 1: return { mood: 'frustrated', score: 0.82, trigger: index % 2 ? 'disabled' : 'rage', target: signup, durationMs: 2400 };
    case 2: return { mood: 'confused', score: 0.71, trigger: 'orbit', target: form, durationMs: 1800 };
    case 4: return { mood: 'lost', score: 0.66, durationMs: 3100 };
    case 5: return index % 2 ? { mood: 'frustrated', score: 0.68, trigger: 'shake', target: form, durationMs: 1500 } : undefined;
    default: return undefined;
  }
}

export function syntheticBatches(now = Date.now()) {
  const batches = [];
  const day = 86_400_000;
  for (let index = 0; index < 24; index++) {
    const visitorId = randomUUID();
    const variant = index % 2 ? 'treatment' : 'control';
    const initial = now - (index % 8 + 2) * day;
    const touch = index % 3 === 0;
    const width = touch ? 390 : 1280;
    const height = touch ? 844 : 720;
    for (const visit of index % 3 === 0 ? [0, 1, 2] : [0]) {
      const sessionId = randomUUID();
      const pageViewId = randomUUID();
      const start = initial + (visit ? (visit * 2 - 1) * day : 0);
      if (start + 5000 > now) continue;
      const events = [];
      const add = (kind, offset, extra = {}) => {
        events.push({ id: randomUUID(), kind, time: start + offset, page: 'synthetic-signup', pageViewId, ...extra });
      };
      add('page_view', 0, { viewport: { width, height } });
      const block = (x, y, blockWidth, blockHeight, label, background = '#172642') => ({
        x, y, width: blockWidth, height: blockHeight, background,
        foreground: '#eaf2ff', border: 'transparent', fontSize: 16, ...(label ? { label } : {})
      });
      add('replay_layout', 5, { layout: {
        width, height, scrollX: 0, scrollY: 0, background: '#0d192c',
        blocks: [
          block(0, 0, width, 54, 'Oculus signup'),
          block(18, 82, width - 36, 235, 'Start your account'),
          block(30, 156, 164, 44, 'Create account', '#315082'),
          block(18, 480, width - 36, 350, 'Account details'),
          block(32, 542, width - 64, 40, undefined, '#0f1c33')
        ]
      } });
      for (let point = 0; point < 8; point++) {
        add('pointer', 550 + point * 75, { width, height, x: 30 + point * 12, y: 145 + point * 4,
          speed: 169, pointer: touch ? 'touch' : 'mouse' });
      }
      add('replay_scroll', 1350, { x: 0, y: 360 });
      add('business', 10, { name: 'experiment_exposure', properties: { experiment: 'signup', variant } });
      add('business', 12, { name: 'release_view', properties: { release: visit ? 'current' : 'baseline' } });
      if (visit) add('business', 15, { name: 'release_change', properties: { release: 'current' },
        target: { kind: 'section', id: 'hero' } });
      add('section_visible', 1100, { durationMs: 1080, target: { kind: 'section', id: 'hero' } });
      add('click', 1200, { x: 120, y: 180, width, height, activation: 'pointer', pointer: touch ? 'touch' : 'mouse',
        target: { kind: 'btn', id: 'signup' }, section: { id: 'hero', x: .6, y: .5 } });
      const mood = syntheticMood(index, visit);
      if (mood) {
        add('mood', 1300, { mood: mood.mood, score: mood.score, ...(mood.trigger ? { trigger: mood.trigger } : {}),
          ...(mood.target ? { target: mood.target } : {}) });
        add('mood_end', 1300 + mood.durationMs, { mood: mood.mood, durationMs: mood.durationMs, ...(mood.target ? { target: mood.target } : {}) });
      }
      if (index % 4 !== 0 || visit) {
        add('form_start', 1400, { target: { kind: 'form', id: 'signup' } });
        if (index % 4 === 3 || index % 5 === 0 || visit > 1) add('account_created', 4500);
        else add('form_abandon', 4800, { target: { kind: 'form', id: 'signup' } });
      }
      events.sort((a, b) => a.time - b.time);
      batches.push({ version: 1, visitorId, sessionId, events });
    }
  }
  return batches;
}
