// Example: incremental export of Oculus events from the SQLite receiver to newline-delimited JSON,
// one file per UTC day, ready to load into BigQuery, Snowflake, Redshift, ClickHouse or DuckDB.
//
//   node examples/warehouse-export/export.mjs --db oculus.sqlite --out ./export
//
// Run it on a schedule (cron, a queue worker). It remembers the last exported receipt time in
// <out>/.state.json, so each run only writes events received since the previous run.
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

/** Flat warehouse row. The full event stays in `payload` (JSON) for fields not promoted to columns. */
export function warehouseRow(row) {
  const event = JSON.parse(row.payload);
  return {
    event_id: row.event_id,
    visitor_id: row.visitor_id,
    session_id: row.session_id,
    page_view_id: event.pageViewId,
    event_time: new Date(row.time).toISOString(),
    received_time: new Date(row.received_at).toISOString(),
    page: row.page,
    kind: row.kind,
    name: event.kind === 'business' ? event.name : null,
    target_kind: event.target?.kind ?? null,
    target_id: event.target?.id ?? null,
    section_id: event.section?.id ?? null,
    mood: event.kind === 'mood' || event.kind === 'mood_end' ? event.mood : null,
    duration_ms: Number.isFinite(event.durationMs) ? event.durationMs : null,
    payload: row.payload
  };
}

/** BigQuery schema for `warehouseRow`; other warehouses map the same columns. */
export const bigQuerySchema = [
  ['event_id', 'STRING', 'REQUIRED'], ['visitor_id', 'STRING', 'REQUIRED'], ['session_id', 'STRING', 'REQUIRED'],
  ['page_view_id', 'STRING', 'NULLABLE'], ['event_time', 'TIMESTAMP', 'REQUIRED'], ['received_time', 'TIMESTAMP', 'REQUIRED'],
  ['page', 'STRING', 'REQUIRED'], ['kind', 'STRING', 'REQUIRED'], ['name', 'STRING', 'NULLABLE'],
  ['target_kind', 'STRING', 'NULLABLE'], ['target_id', 'STRING', 'NULLABLE'], ['section_id', 'STRING', 'NULLABLE'],
  ['mood', 'STRING', 'NULLABLE'], ['duration_ms', 'INTEGER', 'NULLABLE'], ['payload', 'JSON', 'REQUIRED']
].map(([name, type, mode]) => ({ name, type, mode }));

/**
 * Writes events received after the stored watermark to <out>/events-YYYY-MM-DD.ndjson.
 * @returns {Promise<{ exported: number, files: string[], watermark: number }>}
 */
export async function exportEvents({ db: file, out, batchSize = 5000 }) {
  await mkdir(out, { recursive: true });
  const statePath = join(out, '.state.json');
  let watermark = 0;
  try { watermark = JSON.parse(await readFile(statePath, 'utf8')).watermark; } catch {}
  const db = new DatabaseSync(file, { readOnly: true });
  const page = db.prepare(`SELECT * FROM events WHERE received_at > ? ORDER BY received_at LIMIT ?`);
  const files = new Set();
  let exported = 0;
  try {
    for (;;) {
      const rows = page.all(watermark, batchSize);
      if (!rows.length) break;
      // Events received in the same millisecond must not straddle two pages.
      const last = rows.at(-1).received_at;
      const complete = rows.length < batchSize ? rows : rows.filter(row => row.received_at < last);
      const chunk = complete.length ? complete : db.prepare('SELECT * FROM events WHERE received_at = ?').all(last);
      const byDay = new Map();
      for (const row of chunk) {
        const name = 'events-' + row.day + '.ndjson';
        byDay.set(name, (byDay.get(name) ?? '') + JSON.stringify(warehouseRow(row)) + '\n');
      }
      for (const [name, lines] of byDay) {
        await appendFile(join(out, name), lines);
        files.add(name);
      }
      exported += chunk.length;
      watermark = chunk.at(-1).received_at;
      await writeFile(statePath, JSON.stringify({ watermark }));
    }
  } finally {
    db.close();
  }
  await writeFile(join(out, 'bigquery-schema.json'), JSON.stringify(bigQuerySchema, null, 2));
  return { exported, files: [...files].sort(), watermark };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { db: { type: 'string', default: 'oculus.sqlite' }, out: { type: 'string', default: 'export' } } });
  const result = await exportEvents(values);
  console.log(`Exported ${result.exported} events to ${values.out}: ${result.files.join(', ') || 'no new files'}`);
}
