// Example Oculus receiver backed by SQLite (node:sqlite, built into Node 22.5+; no dependencies).
// Copy it into your own backend and adapt auth, origins and retention. It implements the HTTP
// contract the SDK expects (contracts/README.md): POST /events, GET /version, GET /sessions.
//
// Why SQLite: every batch is an append (INSERT OR IGNORE) to an indexed table, so ingest cost does
// not grow with stored volume, and history/report queries use indexes instead of scanning files.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { MAX_BATCH, VERSION, eventKinds, validBatch } from '@zhenglinlei/oculus/contracts';

const DAY_MS = 86_400_000;
const PAGE_SIZE = 20;

/**
 * @param {object} options
 * @param {string} [options.file] SQLite file; ':memory:' for tests.
 * @param {object} [options.registry] Business-event registry shared with the SDK (`events` option).
 * @param {string} [options.allowedOrigin] Exact origin allowed for cross-origin SDKs; omit for same-origin.
 * @param {number} [options.maxBodyBytes] Largest accepted request body.
 * @param {number} [options.retentionDays] Events older than this are deleted by `purge()`.
 * @param {() => number} [options.now]
 */
export function createReceiver({ file = 'oculus.sqlite', registry = {}, allowedOrigin, maxBodyBytes = 1_000_000, retentionDays = 90, now = Date.now } = {}) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS events (
      visitor_id  TEXT    NOT NULL,
      session_id  TEXT    NOT NULL,
      event_id    TEXT    NOT NULL,
      time        INTEGER NOT NULL,
      day         TEXT    NOT NULL,
      page        TEXT    NOT NULL,
      kind        TEXT    NOT NULL,
      target      TEXT,
      payload     TEXT    NOT NULL,
      received_at INTEGER NOT NULL,
      PRIMARY KEY (visitor_id, session_id, event_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS events_by_day ON events (day, kind);
    CREATE INDEX IF NOT EXISTS events_by_received ON events (received_at);
  `);
  const insert = db.prepare(`INSERT OR IGNORE INTO events
    (visitor_id, session_id, event_id, time, day, page, kind, target, payload, received_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const sessions = db.prepare(`SELECT session_id AS sessionId, MIN(time) AS firstSeen, MAX(time) AS lastSeen, COUNT(*) AS eventCount
    FROM events WHERE visitor_id = ? GROUP BY session_id ORDER BY firstSeen DESC, sessionId LIMIT ? OFFSET ?`);
  const purgeOld = db.prepare('DELETE FROM events WHERE time < ?');

  function ingest(batch) {
    const received = now();
    let accepted = 0;
    db.exec('BEGIN');
    try {
      for (const event of batch.events) {
        // Client clocks can be wrong; far-future times would never expire.
        const time = event.time > received + DAY_MS ? received : event.time;
        const target = event.target ? event.target.kind + '/' + event.target.id : null;
        const result = insert.run(batch.visitorId, batch.sessionId, event.id, time,
          new Date(time).toISOString().slice(0, 10), event.page, event.kind, target, JSON.stringify(event), received);
        accepted += Number(result.changes);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return accepted;
  }

  function send(response, status, value) {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    if (allowedOrigin) Object.assign(headers, { 'Access-Control-Allow-Origin': allowedOrigin, Vary: 'Origin' });
    response.writeHead(status, headers);
    response.end(JSON.stringify(value));
  }

  async function body(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > maxBodyBytes) return null;
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  async function handle(request, response) {
    const url = new URL(request.url, 'http://localhost');
    const route = request.method + ' ' + url.pathname.replace(/^.*\/(?=events$|version$|sessions$)/, '/');
    if (request.method === 'OPTIONS' && allowedOrigin) {
      response.writeHead(204, {
        'Access-Control-Allow-Origin': allowedOrigin, 'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '600', Vary: 'Origin'
      });
      return response.end();
    }
    if (route === 'GET /version') return send(response, 200, { versions: [VERSION], maxBatch: MAX_BATCH, kinds: eventKinds });
    if (route === 'POST /events') {
      const text = await body(request);
      if (text === null) return send(response, 413, { error: 'Batch too large' });
      let batch;
      try { batch = JSON.parse(text); } catch { return send(response, 400, { error: 'Invalid JSON' }); }
      if (!validBatch(batch, registry)) return send(response, 400, { error: 'Invalid batch' });
      return send(response, 200, { version: VERSION, accepted: ingest(batch) });
    }
    if (route === 'GET /sessions') {
      // Authorize history against the signed-in user in your app: the visitor ID is a lookup key, not a credential.
      const visitorId = url.searchParams.get('visitorId') ?? '';
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      if (!/^[0-9a-f-]{36}$/i.test(visitorId) || !Number.isSafeInteger(offset) || offset < 0) {
        return send(response, 400, { error: 'Invalid history request' });
      }
      const rows = sessions.all(visitorId, PAGE_SIZE + 1, offset);
      return send(response, 200, {
        version: VERSION, visitorId, sessions: rows.slice(0, PAGE_SIZE),
        nextCursor: rows.length > PAGE_SIZE ? String(offset + PAGE_SIZE) : null
      });
    }
    send(response, 404, { error: 'Unknown route' });
  }

  return {
    handle, db,
    /** Deletes events past the retention window; run it daily. */
    purge: () => Number(purgeOld.run(now() - retentionDays * DAY_MS).changes),
    close: () => db.close()
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const receiver = createReceiver({ file: process.env.OCULUS_DB ?? 'oculus.sqlite', allowedOrigin: process.env.OCULUS_ORIGIN });
  setInterval(() => receiver.purge(), 3_600_000).unref();
  const port = Number(process.env.PORT ?? 4180);
  createServer((request, response) => {
    receiver.handle(request, response).catch(error => {
      console.error(error);
      if (!response.headersSent) response.writeHead(500).end();
    });
  }).listen(port, '127.0.0.1', () => console.log('Oculus SQLite receiver on http://127.0.0.1:' + port));
}
