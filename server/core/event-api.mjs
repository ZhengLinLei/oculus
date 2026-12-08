import { MAX_BATCH, VERSION, eventKinds, exampleRegistry, isUuid, validBatch, validMoodModel } from '@zhenglinlei/oculus/contracts';
import { healthReport } from '../../analytics/reports.js';
import { serialQueue } from './files.mjs';
import { json, readBody, rejectOversized } from './http.mjs';

const DAY_MS = 86_400_000;
const MAX_BODY_BYTES = 64 * 1024;
const SESSION_PAGE = 20;

/**
 * In-memory event store with the ingest, history, rollup, retention and visitor-rights routes.
 * With `commit`, every change is persisted before it becomes visible. `clockSkewMs` bounds client clocks:
 * events dated further in the future are stored at the receipt time. Retention bounds past dates.
 * `management` enables rollups, purge and per-visitor export and deletion, and publishing a mood model.
 * `moodModel` is served on `GET /version` (`mood`): the SDK uses its weights over the front-end's. `saveMoodModel`
 * persists a published model before it is served.
 */
export function eventApi({
  registry = exampleRegistry, initialEvents = [], commit, retentionMs = Infinity, retentionFor, hasRetentionOverrides,
  minimumAudience = 1, clockSkewMs = Infinity, management = true, moodModel = null, saveMoodModel
} = {}) {
  if (moodModel !== null && !validMoodModel(moodModel)) throw new TypeError('Invalid mood model');
  let currentMoodModel = moodModel;
  const events = new Map();
  const visitors = new Map();
  const days = new Map();
  const transaction = serialQueue();
  const counters = { requests: 0, rejected: 0, accepted: 0, duplicates: 0, ingestRequests: 0, ingestLatencyMs: 0 };
  const keyOf = (visitorId, sessionId, event) => visitorId + '/' + sessionId + '/' + event.id;

  function ingest({ visitorId, sessionId, events: batch }) {
    const sessions = visitors.get(visitorId) ?? new Map();
    visitors.set(visitorId, sessions);
    let accepted = 0;
    for (const event of batch) {
      const key = keyOf(visitorId, sessionId, event);
      if (events.has(key)) continue;
      events.set(key, { ...event, sessionId, visitorId });
      const day = Math.floor(event.time / DAY_MS);
      const aggregate = days.get(day) ?? { day, count: 0, kinds: new Map() };
      aggregate.count++;
      aggregate.kinds.set(event.kind, (aggregate.kinds.get(event.kind) ?? 0) + 1);
      days.set(day, aggregate);
      const summary = sessions.get(sessionId) ?? { sessionId, firstSeen: event.time, lastSeen: event.time, eventCount: 0 };
      summary.firstSeen = Math.min(summary.firstSeen, event.time);
      summary.lastSeen = Math.max(summary.lastSeen, event.time);
      summary.eventCount++;
      sessions.set(sessionId, summary);
      accepted++;
    }
    return accepted;
  }

  for (const { sessionId, visitorId, ...event } of initialEvents) ingest({ sessionId, visitorId, events: [event] });

  const retained = (event, now) => event.time >= now - (retentionFor?.(event.visitorId) ?? retentionMs);

  function snapshot() {
    const now = Date.now();
    return [...events.values()].filter(event => retained(event, now));
  }

  function rebuild(remaining) {
    events.clear();
    visitors.clear();
    days.clear();
    for (const { visitorId, sessionId, ...event } of remaining) ingest({ visitorId, sessionId, events: [event] });
  }

  function rollups(previousDays) {
    const now = Date.now();
    const cutoff = Math.max(now - retentionMs, (Math.floor(now / DAY_MS) - previousDays + 1) * DAY_MS);
    if (minimumAudience > 1 || hasRetentionOverrides?.()) {
      const qualified = new Map();
      for (const event of events.values()) {
        if (event.time < cutoff || !retained(event, now)) continue;
        const day = Math.floor(event.time / DAY_MS);
        const aggregate = qualified.get(day) ?? { day, count: 0, kinds: {}, visitors: new Set() };
        aggregate.count++;
        aggregate.kinds[event.kind] = (aggregate.kinds[event.kind] ?? 0) + 1;
        aggregate.visitors.add(event.visitorId);
        qualified.set(day, aggregate);
      }
      return [...qualified.values()].filter(row => row.visitors.size >= minimumAudience)
        .map(({ visitors: _, ...row }) => row).sort((a, b) => a.day - b.day);
    }
    const firstDay = Math.floor(cutoff / DAY_MS);
    const rows = [...days.values()].filter(row => row.day > firstDay || row.day === firstDay && cutoff % DAY_MS === 0)
      .map(({ day, count, kinds }) => ({ day, count, kinds: Object.fromEntries(kinds) }));
    if (cutoff % DAY_MS !== 0) {
      // The first day is only partly inside the range, so count it from the events.
      const partial = { day: firstDay, count: 0, kinds: {} };
      for (const event of events.values()) {
        if (event.time < cutoff || Math.floor(event.time / DAY_MS) !== firstDay) continue;
        partial.count++;
        partial.kinds[event.kind] = (partial.kinds[event.kind] ?? 0) + 1;
      }
      if (partial.count) rows.push(partial);
    }
    return rows.sort((a, b) => a.day - b.day);
  }

  async function purge() {
    return transaction(async () => {
      const kept = snapshot();
      const count = events.size - kept.length;
      if (count > 0) {
        await commit?.(kept, { action: 'retention', count });
        rebuild(kept);
      }
      return count;
    });
  }

  /** Replaces (PUT, body `{ model, weights }`) or removes (DELETE) the mood model served on `GET /version`. */
  async function publishMoodModel(request, response) {
    let next = null;
    if (request.method === 'PUT') {
      const body = await readBody(request, MAX_BODY_BYTES);
      if (body === null) return rejectOversized(request, response, 'Model too large');
      try {
        next = JSON.parse(body.toString('utf8'));
      } catch {
        return json(response, 400, { error: 'Invalid JSON' });
      }
      if (!validMoodModel(next)) return json(response, 400, { error: 'Invalid mood model' });
    }
    await setMoodModel(next);
    return json(response, 200, { mood: currentMoodModel });
  }

  /** Serves `model` (or none, with null) from now on, after `saveMoodModel` has stored it. */
  async function setMoodModel(model) {
    if (model !== null && !validMoodModel(model)) throw new TypeError('Invalid mood model');
    await transaction(async () => {
      await saveMoodModel?.(model);
      currentMoodModel = model;
    });
  }

  async function receive(request, response) {
    const body = await readBody(request, MAX_BODY_BYTES);
    if (body === null) return rejectOversized(request, response, 'Batch too large');
    let batch;
    try {
      batch = JSON.parse(body.toString('utf8'));
    } catch {
      return json(response, 400, { error: 'Invalid JSON' });
    }
    if (!validBatch(batch, registry)) {
      counters.rejected++;
      return json(response, 400, { error: 'Invalid event batch' });
    }
    const started = performance.now();
    const accepted = await transaction(async () => {
      const { visitorId, sessionId } = batch;
      const now = Date.now();
      const cutoff = now - (retentionFor?.(visitorId) ?? retentionMs);
      const distinct = new Map();
      for (const event of batch.events) {
        const time = event.time > now + clockSkewMs ? now : event.time;
        const key = keyOf(visitorId, sessionId, event);
        if (time >= cutoff && !events.has(key) && !distinct.has(key)) distinct.set(key, { ...event, time, sessionId, visitorId });
      }
      const fresh = [...distinct.values()].map(({ sessionId: _s, visitorId: _v, ...event }) => event);
      if (commit && distinct.size) {
        const kept = snapshot();
        const next = [...kept, ...distinct.values()];
        await commit(next);
        if (kept.length !== events.size) rebuild(next);
        else ingest({ visitorId, sessionId, events: fresh });
      } else if (!commit) ingest({ visitorId, sessionId, events: fresh });
      counters.accepted += distinct.size;
      counters.duplicates += batch.events.length - distinct.size;
      return distinct.size;
    });
    counters.ingestRequests++;
    counters.ingestLatencyMs += performance.now() - started;
    return json(response, 200, { version: VERSION, accepted });
  }

  async function history(response, url) {
    const visitorId = url.searchParams.get('visitorId');
    const cursor = url.searchParams.get('cursor');
    if (!isUuid(visitorId) || (cursor !== null && !isUuid(cursor))) {
      return json(response, 400, { error: 'Invalid visitor ID or cursor' });
    }
    if (commit && Number.isFinite(retentionMs) && snapshot().length !== events.size) await purge();
    const all = [...(visitors.get(visitorId)?.values() ?? [])].reverse().sort((a, b) => b.firstSeen - a.firstSeen);
    const index = cursor === null ? -1 : all.findIndex(session => session.sessionId === cursor);
    if (cursor !== null && index < 0) return json(response, 400, { error: 'Unknown cursor' });
    const sessions = all.slice(index + 1, index + 1 + SESSION_PAGE);
    const nextCursor = index + 1 + sessions.length < all.length ? sessions.at(-1).sessionId : null;
    return json(response, 200, { version: VERSION, visitorId, sessions, nextCursor });
  }

  async function visitorRights(request, response, url) {
    const visitorId = url.searchParams.get('visitorId');
    if (!isUuid(visitorId)) return json(response, 400, { error: 'Invalid visitor ID' });
    if (request.method === 'GET') {
      const exported = await transaction(async () => {
        const kept = snapshot();
        const own = kept.filter(event => event.visitorId === visitorId);
        await commit?.(kept, { action: 'export_visitor', count: own.length });
        if (kept.length !== events.size) rebuild(kept);
        return own;
      });
      return json(response, 200, { events: exported });
    }
    const removed = await transaction(async () => {
      const prior = snapshot();
      const remaining = prior.filter(event => event.visitorId !== visitorId);
      await commit?.(remaining, { action: 'delete_visitor', count: prior.length - remaining.length });
      rebuild(remaining);
      return prior.length - remaining.length;
    });
    return json(response, 200, { removed });
  }

  /** Handles a route under /api; resolves false if the route is not one of these. */
  async function handle(request, response, url) {
    counters.requests++;
    const route = request.method + ' ' + url.pathname;
    if (!management && ['GET /api/rollups', 'POST /api/purge', 'GET /api/visitor', 'DELETE /api/visitor'].includes(route)) {
      counters.requests--;
      return false;
    }
    switch (route) {
      case 'GET /api/version':
        json(response, 200, { versions: [VERSION], maxBatch: MAX_BATCH, kinds: eventKinds,
          ...(currentMoodModel ? { mood: currentMoodModel } : {}) });
        return true;
      case 'GET /api/mood-model':
        if (!management) break;
        json(response, 200, { mood: currentMoodModel });
        return true;
      case 'PUT /api/mood-model':
      case 'DELETE /api/mood-model':
        if (!management) break;
        await publishMoodModel(request, response);
        return true;
      case 'GET /api/metrics': {
        const kept = snapshot();
        const droppedSamples = kept.reduce((total, event) => total + (event.kind === 'delivery_health' ? event.dropped : 0), 0);
        json(response, 200, { ...counters, stored: kept.length, droppedSamples,
          meanIngestMs: counters.ingestRequests ? counters.ingestLatencyMs / counters.ingestRequests : null });
        return true;
      }
      case 'GET /api/health':
        json(response, 200, healthReport(snapshot(), minimumAudience));
        return true;
      case 'GET /api/rollups': {
        const previousDays = Number(url.searchParams.get('days') ?? 30);
        if (!Number.isInteger(previousDays) || previousDays < 1 || previousDays > 366) {
          json(response, 400, { error: 'Invalid day count' });
        } else json(response, 200, rollups(previousDays));
        return true;
      }
      case 'POST /api/purge':
        json(response, 200, { removed: await purge() });
        return true;
      case 'GET /api/visitor':
      case 'DELETE /api/visitor':
        await visitorRights(request, response, url);
        return true;
      case 'POST /api/events':
        await receive(request, response);
        return true;
      case 'GET /api/sessions':
        await history(response, url);
        return true;
      case 'GET /api/events':
        json(response, 200, snapshot().slice(-5000));
        return true;
      default:
        counters.requests--;
        return false;
    }
    // A management route while management is off: not one of these routes.
    counters.requests--;
    return false;
  }

  return { handle, ingest, snapshot, purge, setMoodModel, moodModel: () => currentMoodModel };
}
