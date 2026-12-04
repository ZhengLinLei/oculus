import { supportTickets } from '../server/support.mjs';
import { operationalReport } from '../server/operations.mjs';
import { healthReport } from './public/reports.js';
import { handleNotes, reportNotes } from '../server/notes.mjs';
import { syntheticBatches } from './synthetic.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { MAX_BATCH, MAX_REPLAY_BLOCKS, VERSION, targetKinds, validBusinessEvent, exampleRegistry } from 'oculus/contracts';

const assets = new Map([
  ['/', ['public/demo.html', 'text/html']],
  ['/demo/return', ['public/demo.html', 'text/html']],
  ['/operations', ['public/operations.html', 'text/html']],
  ['/operations.js', ['public/operations.js', 'text/javascript']],
  ['/reports', ['public/reports.html', 'text/html']],
  ['/reports.js', ['public/reports.js', 'text/javascript']],
  ['/report-ui.js', ['public/report-ui.js', 'text/javascript']],
  ['/dashboard', ['public/dashboard.html', 'text/html']],
  ['/demo.js', ['public/demo.js', 'text/javascript']],
  ['/dashboard.js', ['public/dashboard.js', 'text/javascript']],
  ['/insights.js', ['public/insights.js', 'text/javascript']],
  ['/analytics.js', ['public/analytics.js', 'text/javascript']],
  ['/page-replay.js', ['public/page-replay.js', 'text/javascript']],
  ['/replay.js', ['public/replay.js', 'text/javascript']],
  ['/style.css', ['public/style.css', 'text/css']],
  ['/dist/oculus.js', ['../dist/oculus.js', 'text/javascript']]
]);

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const label = value => typeof value === 'string' && /^[a-zA-Z0-9._:/-]{1,80}$/.test(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => Object.keys(value).every(key => keys.includes(key));
const base = ['id', 'time', 'page', 'pageViewId', 'kind', 'target', 'section', 'sampleRate', 'sessionRate'];
const ratio = value => Number.isFinite(value) && value >= 0 && value <= 1;

const replayColor = value => typeof value === 'string' && value.length <= 48 &&
  /^(?:transparent|#[a-f\d]{3,8}|rgba?\([\d.,% /]+\))$/i.test(value);
const replayCoordinate = value => Number.isSafeInteger(value) && Math.abs(value) <= 10_000_000;

function validLayout(layout) {
  return record(layout) && only(layout, ['width', 'height', 'scrollX', 'scrollY', 'background', 'blocks']) &&
    integer(layout.width) && layout.width > 0 && replayCoordinate(layout.width) &&
    integer(layout.height) && layout.height > 0 && replayCoordinate(layout.height) &&
    replayCoordinate(layout.scrollX) && replayCoordinate(layout.scrollY) && replayColor(layout.background) &&
    Array.isArray(layout.blocks) && layout.blocks.length <= MAX_REPLAY_BLOCKS && layout.blocks.every(block =>
      record(block) && only(block, ['x', 'y', 'width', 'height', 'background', 'foreground', 'border', 'fontSize', 'label', 'fixed']) &&
      [block.x, block.y, block.width, block.height].every(replayCoordinate) &&
      block.width > 0 && block.height > 0 && [block.background, block.foreground, block.border].every(replayColor) &&
      integer(block.fontSize) && block.fontSize >= 8 && block.fontSize <= 64 &&
      (block.label === undefined || typeof block.label === 'string' && block.label.length <= 100) &&
      (block.fixed === undefined || block.fixed === true)
    );
}

function validGesture(gesture) {
  if (!record(gesture)) return false;
  switch (gesture.kind) {
    case 'swipe':
      return only(gesture, ['kind', 'direction', 'distance', 'speed', 'pathLength', 'reversals']) && integer(gesture.distance) &&
        ['speed', 'pathLength', 'reversals'].every(key => gesture[key] === undefined || integer(gesture[key])) &&
        ['up', 'down', 'left', 'right'].includes(gesture.direction);
    case 'long_press':
      return only(gesture, ['kind']);
    case 'pinch':
      return only(gesture, ['kind', 'scale', 'rotation']) && Number.isFinite(gesture.scale) && gesture.scale >= 0 &&
        (gesture.rotation === undefined || Number.isFinite(gesture.rotation) && Math.abs(gesture.rotation) <= 180);
    case 'rotate':
      return only(gesture, ['kind', 'degrees']) && Number.isFinite(gesture.degrees) && Math.abs(gesture.degrees) <= 180;
    case 'drag':
      return only(gesture, ['kind', 'distance', 'pathLength', 'reversals']) &&
        [gesture.distance, gesture.pathLength, gesture.reversals].every(integer);
    default:
      return false;
  }
}

function validEvent(event, registry) {
  if (!record(event) || !uuid(event.id) || !uuid(event.pageViewId) || !integer(event.time) || event.time > 8_640_000_000_000_000 || !label(event.page)) return false;
  const { target, section } = event;
  if (event.sessionRate !== undefined && (!ratio(event.sessionRate) || event.sessionRate < 0.000001)) return false;
  if (event.sampleRate !== undefined && (event.kind !== 'pointer' || !ratio(event.sampleRate) || event.sampleRate < 0.000001)) return false;
  if (section !== undefined && (!record(section) || !only(section, ['id', 'x', 'y']) ||
    !label(section.id) || !ratio(section.x) || !ratio(section.y))) return false;
  if (target !== undefined && (!record(target) || !only(target, ['kind', 'id']) ||
      !targetKinds.includes(target.kind) || !label(target.id))) return false;
  switch (event.kind) {
    case 'pointer':
    case 'pointer_down':
    case 'pointer_up':
    case 'pointer_cancel':
    case 'click': {
      const fields = ['x', 'y', 'width', 'height', 'pointer'];
      if (event.kind === 'click') {
        fields.push('activation', 'control', 'keyboard', 'interactive');
        if (event.keyboard !== undefined && (event.keyboard !== true || event.activation !== 'other')) return false;
        if (event.interactive !== undefined && (typeof event.interactive !== 'boolean' || event.pointer !== 'touch')) return false;
        const { control } = event;
        if (control !== undefined && (!record(control) || !only(control, ['kind', 'id']) ||
          !['a', 'btn'].includes(control.kind) || !label(control.id))) return false;
        if (event.activation !== undefined && !['pointer', 'other'].includes(event.activation)) return false;
      }
      if (event.kind === 'pointer') {
        fields.push('speed');
        if (!integer(event.speed)) return false;
      }
      return only(event, [...base, ...fields]) && Number.isSafeInteger(event.x) && Number.isSafeInteger(event.y) &&
        integer(event.width) && integer(event.height) &&
        ['mouse', 'pen', 'touch', 'unknown'].includes(event.pointer);
    }
    case 'page_visible':
    case 'section_visible':
    case 'hover':
    case 'hover_without_click':
    case 'pointer_pause':
      return only(event, [...base, 'durationMs']) && integer(event.durationMs);
    case 'pointer_pause_outcome':
      return only(event, [...base, 'clicked']) && typeof event.clicked === 'boolean' &&
        ['a', 'btn'].includes(target?.kind);
    case 'rapid_reversal':
      return only(event, [...base, 'reversals']) && integer(event.reversals);
    case 'scroll':
      return only(event, [...base, 'depth']) && Number.isFinite(event.depth) && event.depth >= 0 && event.depth <= 1;
    case 'page_view': {
      const { viewport } = event;
      return only(event, [...base, 'viewport']) && (viewport === undefined ||
        (record(viewport) && only(viewport, ['width', 'height']) && integer(viewport.width) && integer(viewport.height)));
    }
    case 'lifecycle':
      return only(event, [...base, 'state']) && ['visible', 'hidden', 'restored'].includes(event.state);
    case 'viewport_change':
      return only(event, [...base, 'width', 'height', 'orientation']) && integer(event.width) && integer(event.height) &&
        ['portrait', 'landscape'].includes(event.orientation);
    case 'business':
      return only(event, [...base, 'name', 'properties']) && typeof event.name === 'string' &&
        validBusinessEvent(registry, event.name, event.properties);
    case 'component':
      return only(event, [...base, 'state']) && !!target && ['open', 'closed'].includes(event.state);
    case 'focus':
      return only(event, [...base, 'input', 'direction']) && !!target && ['keyboard', 'pointer', 'unknown'].includes(event.input) &&
        (event.direction === undefined || event.input === 'keyboard' && ['forward', 'backward'].includes(event.direction));
    case 'action_result':
      return only(event, [...base, 'name', 'outcome', 'durationMs']) && label(event.name) &&
        ['success', 'error'].includes(event.outcome) && integer(event.durationMs);
    case 'performance':
      return only(event, [...base, 'name', 'value']) && ['FCP', 'LCP', 'CLS', 'INP'].includes(event.name) &&
        Number.isFinite(event.value) && event.value >= 0;
    case 'delivery_health':
      return only(event, [...base, 'dropped']) && integer(event.dropped) && event.dropped > 0;
    case 'frontend_error':
      return only(event, [...base, 'source']) && ['script', 'promise'].includes(event.source);
    case 'replay_layout':
      return only(event, [...base, 'layout']) && validLayout(event.layout);
    case 'replay_scroll':
      return only(event, [...base, 'x', 'y']) && replayCoordinate(event.x) && replayCoordinate(event.y);
    case 'gesture':
      return only(event, [...base, 'gesture', 'durationMs']) && integer(event.durationMs) && validGesture(event.gesture);
    case 'form_start':
    case 'form_submit':
    case 'form_abandon':
      return only(event, base) && target?.kind === 'form';
    case 'copy':
    case 'paste':
    case 'open':
    case 'account_created':
      return only(event, base);
    default:
      return false;
  }
}

function validBatch(batch, registry) {
  return record(batch) && only(batch, ['version', 'visitorId', 'sessionId', 'events']) &&
    batch.version === VERSION && uuid(batch.visitorId) && uuid(batch.sessionId) &&
    Array.isArray(batch.events) && batch.events.length > 0 && batch.events.length <= MAX_BATCH &&
    batch.events.every(event => validEvent(event, registry));
}

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

export function demoHandler({ registry = exampleRegistry, initialEvents = [], commit, retentionMs = Infinity, retentionFor, hasRetentionOverrides, minimumAudience = 1, demo = true } = {}) {
  const events = new Map();
  const visitors = new Map();
  const notes = reportNotes();
  const days = new Map();
  const support = supportTickets(snapshot);

  function ingest(batch) {
    const { sessionId, visitorId } = batch;
    const sessions = visitors.get(visitorId) ?? new Map();
    visitors.set(visitorId, sessions);
    let accepted = 0;
    for (const event of batch.events) {
      const key = [visitorId, sessionId, event.id].join('/');
      if (events.has(key)) continue;
      events.set(key, { ...event, sessionId, visitorId });
      const day = Math.floor(event.time / 86_400_000);
      const aggregate = days.get(day) ?? { day, count: 0, kinds: new Map() };
      aggregate.count++;
      aggregate.kinds.set(event.kind, (aggregate.kinds.get(event.kind) ?? 0) + 1);
      days.set(day, aggregate);
      const summary = sessions.get(sessionId) ?? {
        sessionId, firstSeen: event.time, lastSeen: event.time, eventCount: 0
      };
      summary.firstSeen = Math.min(summary.firstSeen, event.time);
      summary.lastSeen = Math.max(summary.lastSeen, event.time);
      summary.eventCount++;
      sessions.set(sessionId, summary);
      accepted++;
    }
    return accepted;
  }

  let writes = Promise.resolve();
  const counters = { requests: 0, rejected: 0, accepted: 0, duplicates: 0, ingestRequests: 0, ingestLatencyMs: 0 };
  for (const event of initialEvents) {
    const { sessionId, visitorId, ...entry } = event;
    ingest({ sessionId, visitorId, events: [entry] });
  }

  function transaction(operation) {
    const task = writes.then(operation);
    writes = task.catch(() => {});
    return task;
  }

  function retained(event, now) {
    return event.time >= now - (retentionFor?.(event.visitorId) ?? retentionMs);
  }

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

  return async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    counters.requests++;
    try {
      if (request.method === 'GET' && url.pathname === '/api/version') {
        return json(response, 200, { versions: [VERSION], maxBatch: MAX_BATCH });
      }
      if (request.method === 'GET' && (url.pathname === '/api/metrics' || demo && url.pathname === '/api/demo/metrics')) {
        const retained = snapshot();
        const droppedSamples = retained.reduce((total, event) => total + (event.kind === 'delivery_health' ? event.dropped : 0), 0);
        return json(response, 200, { ...counters, stored: retained.length, droppedSamples,
          meanIngestMs: counters.ingestRequests ? counters.ingestLatencyMs / counters.ingestRequests : null });
      }
      if (request.method === 'GET' && (url.pathname === '/api/health' || demo && url.pathname === '/api/demo/health')) {
        return json(response, 200, healthReport(snapshot(), minimumAudience));
      }
      if (demo && request.method === 'GET' && url.pathname === '/api/demo/operations') {
        return json(response, 200, operationalReport(snapshot()));
      }
      if (!demo && request.method === 'GET' && url.pathname === '/api/rollups') {
        const previousDays = Number(url.searchParams.get('days') ?? 30);
        if (!Number.isInteger(previousDays) || previousDays < 1 || previousDays > 366) {
          return json(response, 400, { error: 'Invalid day count' });
        }
        const now = Date.now();
        const cutoff = Math.max(now - retentionMs, (Math.floor(now / 86_400_000) - previousDays + 1) * 86_400_000);
        if (minimumAudience > 1 || hasRetentionOverrides?.()) {
          const qualified = new Map();
          for (const event of events.values()) {
            if (event.time < cutoff || !retained(event, now)) continue;
            const day = Math.floor(event.time / 86_400_000);
            const aggregate = qualified.get(day) ?? { day, count: 0, kinds: {}, visitors: new Set() };
            aggregate.count++;
            aggregate.kinds[event.kind] = (aggregate.kinds[event.kind] ?? 0) + 1;
            aggregate.visitors.add(event.visitorId);
            qualified.set(day, aggregate);
          }
          return json(response, 200, [...qualified.values()].filter(row => row.visitors.size >= minimumAudience)
            .map(({ visitors, ...row }) => row).sort((a, b) => a.day - b.day));
        }
        const firstDay = Math.floor(cutoff / 86_400_000);
        const rollups = [...days.values()].filter(row => row.day > firstDay || row.day === firstDay && cutoff % 86_400_000 === 0)
          .map(({ day, count, kinds }) => ({ day, count, kinds: Object.fromEntries(kinds) }));
        if (cutoff % 86_400_000 !== 0) {
          const partial = { day: firstDay, count: 0, kinds: {} };
          for (const event of events.values()) {
            if (event.time < cutoff || Math.floor(event.time / 86_400_000) !== firstDay) continue;
            partial.count++;
            partial.kinds[event.kind] = (partial.kinds[event.kind] ?? 0) + 1;
          }
          if (partial.count) rollups.push(partial);
        }
        return json(response, 200, rollups.sort((a, b) => a.day - b.day));
      }
      if (!demo && request.method === 'POST' && url.pathname === '/api/purge') {
        const removed = await transaction(async () => {
          const retained = snapshot();
          const count = events.size - retained.length;
          if (count > 0) {
            await commit?.(retained, { action: 'retention', count });
            rebuild(retained);
          }
          return count;
        });
        return json(response, 200, { removed });
      }
      if (!demo && url.pathname === '/api/visitor' && ['GET', 'DELETE'].includes(request.method)) {
        const visitorId = url.searchParams.get('visitorId');
        if (!uuid(visitorId)) return json(response, 400, { error: 'Invalid visitor ID' });
        if (request.method === 'GET') {
          const exported = await transaction(async () => {
            const retained = snapshot();
            const own = retained.filter(event => event.visitorId === visitorId);
            await commit?.(retained, { action: 'export_visitor', count: own.length });
            if (retained.length !== events.size) rebuild(retained);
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
      if (request.method === 'POST' && url.pathname === '/api/events') {
        let size = 0;
        const chunks = [];
        for await (const chunk of request) {
          size += chunk.length;
          if (size <= 64 * 1024) chunks.push(chunk);
        }
        if (size > 64 * 1024) return json(response, 413, { error: 'Batch too large' });
        let batch;
        try {
          batch = JSON.parse(Buffer.concat(chunks).toString('utf8'));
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
          const distinct = new Map();
          const cutoff = Date.now() - (retentionFor?.(visitorId) ?? retentionMs);
          for (const event of batch.events) {
            const key = [visitorId, sessionId, event.id].join('/');
            if (event.time >= cutoff && !events.has(key) && !distinct.has(key)) {
              distinct.set(key, { ...event, sessionId, visitorId });
            }
          }
          if (commit && distinct.size) {
            const retained = snapshot();
            const next = [...retained, ...distinct.values()];
            await commit(next);
            if (retained.length !== events.size) rebuild(next);
            else ingest({ ...batch, events: [...distinct.values()] });
          } else if (!commit) ingest({ ...batch, events: [...distinct.values()] });
          counters.accepted += distinct.size;
          counters.duplicates += batch.events.length - distinct.size;
          return distinct.size;
        });
        counters.ingestRequests++;
        counters.ingestLatencyMs += performance.now() - started;
        return json(response, 200, { version: VERSION, accepted });
      }
      if (request.method === 'GET' && url.pathname === '/api/sessions') {
        const visitorId = url.searchParams.get('visitorId');
        const cursor = url.searchParams.get('cursor');
        if (!uuid(visitorId) || (cursor !== null && !uuid(cursor))) {
          return json(response, 400, { error: 'Invalid visitor ID or cursor' });
        }
        const active = commit && Number.isFinite(retentionMs) ? snapshot() : undefined;
        if (active && active.length !== events.size) {
          await transaction(async () => {
            const retained = snapshot();
            await commit(retained, { action: 'retention', count: events.size - retained.length });
            rebuild(retained);
          });
        }
        const all = [...(visitors.get(visitorId)?.values() ?? [])].reverse()
          .sort((a, b) => b.firstSeen - a.firstSeen);
        const index = cursor === null ? -1 : all.findIndex(session => session.sessionId === cursor);
        if (cursor !== null && index < 0) return json(response, 400, { error: 'Unknown cursor' });
        const sessions = all.slice(index + 1, index + 21);
        const nextCursor = index + 1 + sessions.length < all.length ? sessions.at(-1).sessionId : null;
        return json(response, 200, { version: VERSION, visitorId, sessions, nextCursor });
      }
      if (demo && ['GET', 'PUT'].includes(request.method) && url.pathname === '/api/demo/support') {
        return (await support)(request, response, url);
      }
      if (demo && ['GET', 'POST'].includes(request.method) && url.pathname === '/api/demo/notes') {
        return handleNotes(request, response, await notes, url);
      }
      if (demo && request.method === 'POST' && url.pathname === '/api/demo/seed') {
        return json(response, 200, { accepted: syntheticBatches().reduce((sum, batch) => sum + ingest(batch), 0) });
      }
      if (request.method === 'GET' && url.pathname === '/api/demo/events') {
        return json(response, 200, snapshot().slice(-5000));
      }
      const sharedAsset = ['/operations', '/operations.js', '/style.css'].includes(url.pathname);
      const asset = (demo || sharedAsset) && request.method === 'GET' && assets.get(url.pathname);
      if (!asset) return json(response, 404, { error: 'Not found' });
      const contents = await readFile(new URL(asset[0], import.meta.url));
      response.writeHead(200, {
        'Content-Type': asset[1] + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      response.end(contents);
    } catch (error) {
      console.error(error);
      if (!response.headersSent) json(response, 500, { error: 'Internal server error' });
      else response.destroy();
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer(demoHandler()).listen(Number(process.env.PORT ?? 4173), '127.0.0.1', function () {
    console.log('Demo: http://127.0.0.1:' + this.address().port);
    console.log('Dashboard: http://127.0.0.1:' + this.address().port + '/dashboard');
  });
}
