// Mood recognition in a real browser, against the running demo (npm run demo). Each scenario starts in a fresh
// profile, accepts analytics and mood, acts like a person would and checks what the reader recognized and what
// reached the receiver. Then a benchmark measures the engine and the SDK on the main thread.
//
//   OCULUS_DEMO_URL=http://127.0.0.1:4173 node test/browser-mood.mjs
//   OCULUS_BROWSER=firefox|webkit picks another engine (default chromium).
import assert from 'node:assert/strict';
import { chromium, devices, firefox, webkit } from 'playwright';

const url = process.env.OCULUS_DEMO_URL ?? 'http://127.0.0.1:4173';
const engine = { chromium, firefox, webkit }[process.env.OCULUS_BROWSER ?? 'chromium'];
assert.ok(engine, 'Unknown OCULUS_BROWSER');
const browser = await engine.launch();
const results = [];

/** A fresh visitor on the demo with consent given; records every `data-mood` the reader sets. */
async function visit(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.__moods = [];
    new MutationObserver(() => {
      const mood = document.documentElement.getAttribute('data-mood');
      if (mood && window.__moods.at(-1)?.mood !== mood) window.__moods.push({ mood, at: performance.now() });
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-mood'] });
  });
  await page.goto(url);
  await page.locator('#consent-accept').click();
  await page.waitForFunction(() => document.querySelector('#consent')?.hidden !== false);
  await page.waitForTimeout(300);
  const visitor = await page.evaluate(() => localStorage.getItem('oculus.visitor.v1'));
  return {
    page, context, errors,
    moods: () => page.evaluate(() => window.__moods),
    /** Mood events this visitor sent, after flushing. */
    async sent() {
      await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      await page.waitForTimeout(600);
      const events = await (await page.request.get(url + '/api/demo/events')).json();
      return events.filter(event => event.visitorId === visitor && event.kind === 'mood');
    }
  };
}

async function scenario(name, run) {
  const started = Date.now();
  try {
    await run();
    results.push({ name, ok: true, ms: Date.now() - started });
  } catch (error) {
    results.push({ name, ok: false, error: error.message.split('\n')[0] });
  }
}

// Text that does nothing when clicked: the hero heading.
const heading = page => page.locator('h1').first();

await scenario('calm browsing stays without a mood', async () => {
  const { page, context, moods, errors } = await visit();
  for (let index = 0; index < 6; index++) {
    await page.mouse.move(200 + index * 120, 300 + (index % 2) * 80, { steps: 12 });
    await page.waitForTimeout(350);
    await page.mouse.wheel(0, 220);
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(1000);
  assert.deepEqual(await moods(), []);
  assert.deepEqual(errors, []);
  await context.close();
});

await scenario('rage clicks on dead text are frustration within a second', async () => {
  const { page, context, moods, sent } = await visit();
  const box = await heading(page).boundingBox();
  const started = await page.evaluate(() => performance.now());
  for (let index = 0; index < 5; index++) await page.mouse.click(box.x + 40, box.y + 20, { delay: 20 });
  await page.waitForFunction(() => window.__moods.some(entry => entry.mood === 'frustrated'), null, { timeout: 2000 });
  const first = (await moods()).find(entry => entry.mood === 'frustrated');
  assert.ok(first.at - started < 1500, `recognized after ${Math.round(first.at - started)} ms`);
  const events = await sent();
  assert.ok(events.some(event => event.mood === 'frustrated' && event.trigger === 'rage' && event.input === 'pointer'), JSON.stringify(events));
  await context.close();
});

await scenario('a shaking pointer is frustration', async () => {
  const { page, context } = await visit();
  await page.mouse.move(600, 400);
  for (let index = 0; index < 24; index++) {
    await page.mouse.move(index % 2 ? 660 : 540, 400, { steps: 2 });
    await page.waitForTimeout(16);
  }
  await page.waitForFunction(() => window.__moods.some(entry => entry.mood === 'frustrated'), null, { timeout: 2000 });
  await context.close();
});

await scenario('tabbing back and forth is recognized from the keyboard', async () => {
  const { page, context, sent } = await visit();
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  for (let round = 0; round < 6; round++) {
    for (let step = 0; step < 4; step++) { await page.keyboard.press('Tab'); await page.waitForTimeout(60); }
    for (let step = 0; step < 4; step++) { await page.keyboard.press('Shift+Tab'); await page.waitForTimeout(60); }
  }
  await page.waitForFunction(() => window.__moods.length > 0, null, { timeout: 4000 });
  const events = await sent();
  assert.ok(events.some(event => event.input === 'keyboard'), JSON.stringify(events));
  await context.close();
});

if (engine === chromium) {
  await scenario('rage taps on a phone are frustration', async () => {
    const { page, context, sent } = await visit({ ...devices['Pixel 7'] });
    const box = await heading(page).boundingBox();
    for (let index = 0; index < 5; index++) {
      await page.touchscreen.tap(box.x + 40, box.y + 20);
      await page.waitForTimeout(90);
    }
    await page.waitForFunction(() => window.__moods.some(entry => entry.mood === 'frustrated'), null, { timeout: 3000 });
    const events = await sent();
    assert.ok(events.some(event => event.mood === 'frustrated' && event.input === 'touch'), JSON.stringify(events));
    await context.close();
  });
}

// Benchmark: the engine on a dense window, and the SDK while the pointer moves at display rate.
const bench = {};
await scenario('benchmark', async () => {
  const { page, context } = await visit();
  Object.assign(bench, await page.evaluate(() => {
    const engine = new window.OculusSDK.MoodEngine();
    const control = { label: 'A', tag: 'button', disabled: false, invalid: false, rect: { x: 0, y: 0, width: 100, height: 40 } };
    for (let time = 0; time < 8000; time += 8) {
      engine.push({ type: 'move', time, x: 400 + 300 * Math.sin(time / 90), y: 300 + 200 * Math.cos(time / 130), target: time % 400 < 200 ? control : null });
      if (time % 160 === 0) engine.push({ type: 'press', time, x: 400, y: 300, target: control, interactive: time % 320 === 0 });
      if (time % 96 === 0) engine.push({ type: 'scroll', time, dy: time % 192 ? 40 : -40 });
    }
    const times = [];
    for (let index = 0; index < 100; index++) {
      const started = performance.now();
      engine.evaluate(8000 + index);
      times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    return { evaluateMedianMs: +times[50].toFixed(3), evaluateP95Ms: +times[95].toFixed(3) };
  }));
  await page.evaluate(() => {
    window.__long = [];
    try {
      new PerformanceObserver(list => window.__long.push(...list.getEntries().map(entry => entry.duration)))
        .observe({ type: 'longtask', buffered: false });
    } catch { /* not supported in this engine */ }
  });
  const started = Date.now();
  for (let index = 0; index < 240; index++) await page.mouse.move(300 + (index * 7) % 600, 250 + (index * 13) % 300);
  bench.pointerMovesPerSecond = Math.round(240 / ((Date.now() - started) / 1000));
  bench.longTasks = await page.evaluate(() => window.__long.length);
  bench.longestTaskMs = await page.evaluate(() => Math.max(0, ...window.__long));
  assert.ok(bench.evaluateP95Ms < 8, `evaluate p95 ${bench.evaluateP95Ms} ms`);
  await context.close();
});

await browser.close();
for (const result of results) console.log(result.ok ? 'ok  ' : 'FAIL', result.name, result.ok ? `(${result.ms} ms)` : '· ' + result.error);
console.log('benchmark', JSON.stringify(bench));
if (results.some(result => !result.ok)) process.exit(1);
