import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { projectHandler } from '../server/projects.mjs';

async function send(handler, method, url, token, body) {
  const request = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
    method, url, headers: token ? { authorization: 'Bearer ' + token } : {}
  });
  let status;
  let result;
  await handler(request, {
    writeHead(code) { status = code; },
    end(data) { result = JSON.parse(data); }
  });
  return { status, result };
}

test('projects isolate data, persist concurrent ingestion, and audit deletion', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'oculus-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const project = environment => ({
    workspace: 'local', site: 'docs', environment,
    tokens: Object.fromEntries(['ingest', 'history', 'report', 'admin'].map(role => [role, randomUUID()]))
  });
  const primary = project('production');
  const secondary = project('staging');
  const config = { directory, projects: [primary, secondary] };
  const path = '/api/projects/local/docs/production';
  const handler = await projectHandler(config);
  const visitorId = randomUUID();
  const sessionId = randomUUID();
  const event = { id: randomUUID(), kind: 'page_view', page: 'docs', pageViewId: randomUUID(), time: Date.now() };
  const batch = { version: 1, visitorId, sessionId, events: [event] };
  assert.equal((await send(handler, 'POST', path + '/events', primary.tokens.report, batch)).status, 403);
  const concurrent = await Promise.all([0, 1, 2].map(() => send(handler, 'POST', path + '/events', primary.tokens.ingest, batch)));
  assert.equal(concurrent.reduce((sum, item) => sum + item.result.accepted, 0), 1);
  const restarted = await projectHandler(config);
  const suffix = '/sessions?visitorId=' + visitorId;
  assert.equal((await send(restarted, 'GET', path + suffix, primary.tokens.history)).result.sessions[0].eventCount, 1);
  assert.deepEqual((await send(restarted, 'GET', '/api/projects/local/docs/staging' + suffix, secondary.tokens.history)).result.sessions, []);
  const rollups = await send(restarted, 'GET', path + '/rollups', primary.tokens.report);
  assert.equal(rollups.result.at(-1).kinds.page_view, 1);
  const noteKey = 'a'.repeat(64);
  assert.equal((await send(restarted, 'POST', path + '/notes', primary.tokens.report,
    { query: noteKey, text: 'Follow up on the aggregate conversion rate' })).status, 201);
  const notedProject = await projectHandler(config);
  const notes = await send(notedProject, 'GET', path + '/notes?query=' + noteKey, primary.tokens.report);
  assert.equal(notes.result.length, 1);
  assert.equal((await send(restarted, 'GET', path + '/visitor?visitorId=' + visitorId, primary.tokens.admin)).result.events.length, 1);
  assert.equal((await send(restarted, 'DELETE', path + '/visitor?visitorId=' + visitorId, primary.tokens.admin)).result.removed, 1);
  assert.equal((await send(restarted, 'GET', path + '/audit', primary.tokens.admin)).result.at(-1).action, 'delete_visitor');
  assert.deepEqual((await send(await projectHandler(config), 'GET', path + suffix, primary.tokens.history)).result.sessions, []);
});

test('visitor retention purges aged events, audience thresholds hide small groups, and only consented tickets are exposed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'oculus-policy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tokens = Object.fromEntries(['ingest', 'history', 'report', 'admin'].map(role => [role, randomUUID()]));
  const project = { workspace: 'local', site: 'docs', environment: 'test', tokens, minimumAudience: 2 };
  const path = '/api/projects/local/docs/test';
  const config = { directory, projects: [project] };
  const handler = await projectHandler(config);
  const visitorId = randomUUID();
  const sessionId = randomUUID();
  const now = Date.now();
  const makeEvent = (time, extras) => ({ id: randomUUID(), kind: 'page_view', page: 'docs', pageViewId: randomUUID(), time, ...extras });
  const support = share_replay => makeEvent(now, { kind: 'business', name: 'support_request', properties: { topic: 'navigation', share_replay } });
  const consented = support(true);
  const privateTicket = support(false);
  const events = [makeEvent(now - 2 * 86_400_000), makeEvent(now), consented, privateTicket];
  const receipt = await send(handler, 'POST', path + '/events', tokens.ingest, { version: 1, visitorId, sessionId, events });
  assert.equal(receipt.result.accepted, events.length);
  assert.deepEqual((await send(handler, 'GET', path + '/health', tokens.report)).result, []);
  assert.deepEqual((await send(handler, 'GET', path + '/rollups', tokens.report)).result, []);
  assert.deepEqual((await send(handler, 'GET', path + '/mood', tokens.report)).result, { suppressed: true, minimumAudience: 2 });
  assert.equal((await send(handler, 'GET', path + '/report-events', tokens.report)).status, 403);
  assert.equal((await send(handler, 'GET', path + '/report-events', tokens.history)).status, 200);
  assert.deepEqual((await send(handler, 'GET', path + '/section-map?page=docs&release=current&section=hero', tokens.report)).result,
    { size: 12, maps: [] });
  assert.equal((await send(handler, 'PUT', path + '/support?status=resolved&id=' + privateTicket.id, tokens.report)).status, 404);
  assert.equal((await send(handler, 'PUT', path + '/support?status=resolved&id=' + consented.id, tokens.report)).status, 200);
  assert.equal((await send(handler, 'PUT', path + '/retention?days=1&visitorId=' + visitorId, tokens.admin)).result.removed, 1);
  const restarted = await projectHandler(config);
  assert.equal((await send(restarted, 'GET', path + '/support', tokens.report)).result[0].status, 'resolved');
  assert.equal((await send(restarted, 'GET', path + '/support', tokens.report)).result.length, 1);
  const old = await send(restarted, 'POST', path + '/events', tokens.ingest, { version: 1, visitorId, sessionId, events: [events[0]] });
  assert.equal(old.result.accepted, 0);
});

test('the reference backend serves the operations console from server/console', async () => {
  const handler = await projectHandler({ directory: await mkdtemp(join(tmpdir(), 'oculus-console-')), projects: [] });
  for (const path of ['/operations', '/operations.js', '/style.css', '/shell.js']) {
    let status;
    await handler({ method: 'GET', url: path, headers: {} }, { writeHead(code) { status = code; }, end() {} });
    assert.equal(status, 200, path);
  }
});

test('an admin publishes the mood model a project serves on /version, and it survives a restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'oculus-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tokens = Object.fromEntries(['ingest', 'history', 'report', 'admin'].map(role => [role, randomUUID()]));
  const config = { directory, projects: [{ workspace: 'local', site: 'docs', environment: 'production', tokens }] };
  const path = '/api/projects/local/docs/production';
  const handler = await projectHandler(config);
  const model = { model: 'labels-v2', weights: { frustrated: { scale: 0.8 }, lost: { revisits: 0.5 } } };
  assert.equal((await send(handler, 'GET', path + '/version', tokens.ingest)).result.mood, undefined);
  assert.equal((await send(handler, 'PUT', path + '/mood-model', tokens.report, model)).status, 403);
  assert.equal((await send(handler, 'PUT', path + '/mood-model', tokens.admin, { model: 'v3', weights: { lost: { nope: 1 } } })).status, 400);
  assert.equal((await send(handler, 'PUT', path + '/mood-model', tokens.admin, model)).status, 200);
  assert.deepEqual((await send(handler, 'GET', path + '/version', tokens.ingest)).result.mood, model);
  const restarted = await projectHandler(config);
  assert.deepEqual((await send(restarted, 'GET', path + '/mood-model', tokens.report)).result.mood, model);
  assert.equal((await send(restarted, 'DELETE', path + '/mood-model', tokens.admin)).status, 200);
  assert.equal((await send(await projectHandler(config), 'GET', path + '/version', tokens.ingest)).result.mood, undefined);
});
