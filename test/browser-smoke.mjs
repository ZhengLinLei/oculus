import assert from 'node:assert/strict';
import { chromium, devices, firefox, webkit } from 'playwright';

const url = process.env.OCULUS_DEMO_URL ?? 'http://127.0.0.1:4173';
const scenarios = [
  ['chromium-desktop', chromium, {}],
  ['firefox-desktop', firefox, {}],
  ['webkit-desktop', webkit, {}],
  ['chromium-touch', chromium, devices['Pixel 7']],
  ['webkit-touch', webkit, devices['iPhone 13']]
];
const requested = process.env.OCULUS_BROWSER_SCENARIO;
const selected = scenarios.filter(([name]) => !requested || requested === name);
assert.ok(selected.length, 'Unknown browser scenario: ' + requested);
for (const [name, engine, viewport] of selected) {
  const browser = await engine.launch();
  try {
    // A context, not browser.newPage(): the test opens a second tab in the same profile.
    const context = await browser.newContext(viewport);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    // First visit: the cookie banner asks; accepting analytics starts recording and persists the choice.
    await page.getByRole('button', { name: 'Accept all' }).click();
    await page.locator('.gesture-pad').scrollIntoViewIfNeeded();
    if (viewport.hasTouch) {
      await page.locator('.gesture-pad').tap({ position: { x: 25, y: 25 } });
      await page.locator('.gesture-pad').tap({ position: { x: 28, y: 25 } });
    } else {
      const area = await page.locator('.gesture-pad').boundingBox();
      await page.mouse.move(area.x + 10, area.y + 10);
      await page.mouse.move(area.x + 100, area.y + 25, { steps: 4 });
    }
    await page.locator('#notes').focus();
    await page.locator('#notes').dispatchEvent('paste');
    await page.locator('#alias').fill('Browser Smoke');
    if (viewport.hasTouch) await page.locator('#account button').tap();
    else await page.locator('#account button').click();
    await page.getByRole('button', { name: 'Load history' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#sessions li').length > 0);
    const visitor = await page.evaluate(() => localStorage.getItem('oculus.visitor.v1'));
    const secondTab = await page.context().newPage();
    await secondTab.goto(url);
    // The stored consent starts recording without showing the banner again.
    assert.ok(await secondTab.locator('#consent').isHidden(), 'Consent banner stays closed after a choice');
    await secondTab.getByRole('button', { name: 'Load history' }).click();
    await secondTab.waitForFunction(() => document.querySelectorAll('#sessions li').length > 0);
    const secondVisitor = await secondTab.evaluate(() => localStorage.getItem('oculus.visitor.v1'));
    assert.equal(secondVisitor, visitor, 'Tabs on the same origin share the visitor ID');
    const sessionKey = 'oculus.session.v1';
    const firstSession = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)).id, sessionKey);
    const secondSession = await secondTab.evaluate(key => JSON.parse(sessionStorage.getItem(key)).id, sessionKey);
    assert.notEqual(firstSession, secondSession, 'Independent tabs start separate sessions');
    await secondTab.close();
    const response = await page.request.get(url + '/api/demo/events');
    const events = (await response.json()).filter(event => event.visitorId === visitor);
    for (const kind of ['page_view', 'paste', 'form_start', 'form_submit', 'account_created']) {
      assert.ok(events.some(event => event.kind === kind), name + ' expected ' + kind);
    }
    if (viewport.hasTouch) {
      assert.ok(events.some(event => event.kind === 'click' && event.pointer === 'touch' && event.interactive === false));
    } else assert.ok(events.some(event => event.kind === 'pointer'));
    await page.locator('#route-link').click();
    await page.waitForURL('**/demo/return');
    await page.getByRole('button', { name: 'Load history' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#sessions li').length > 0);
    await page.goBack();
    await page.getByRole('button', { name: 'Load history' }).click();
    const recorded = (await (await page.request.get(url + '/api/demo/events')).json()).filter(event => event.visitorId === visitor);
    assert.ok(recorded.some(event => event.kind === 'page_view' && event.page === 'related-page'));
    assert.ok(recorded.some(event => event.kind === 'page_visible' && event.page === 'field-notes'));
    assert.ok(recorded.some(event => event.kind === 'replay_layout' && event.layout.blocks.length > 0));
    assert.ok(recorded.some(event => event.kind === 'replay_scroll'));
    await page.goto(url + '/dashboard?session=' + firstSession);
    // The demo records masked DOM replay, so the player opens in that mode; page reconstruction is the fallback.
    await page.waitForFunction(() => ['dom', 'page'].includes(document.getElementById('replay-mode').value) &&
      !document.getElementById('replay-second').disabled);
    await page.getByLabel('Go to second').fill('0.2');
    await page.getByLabel('Go to second').press('Enter');
    await page.getByRole('button', { name: 'Back 5 s' }).click();
    assert.equal(await page.getByLabel('Go to second').inputValue(), '0.00');
    await page.goto(url + '/reports');
    await page.getByRole('heading', { name: 'Custom funnel' }).waitFor();
    await page.goto(url + '/operations?demo');
    await page.getByRole('heading', { name: 'Integration health' }).waitFor();
    assert.deepEqual(errors, [], name);
    console.log(name + ' passed');
  } finally {
    await browser.close();
  }
}
