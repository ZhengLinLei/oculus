# Backend examples

Oculus is a frontend SDK. Where events go after the browser sends them is up to the integrating application: these examples are starting points to copy and adapt, not services Oculus runs or supports in production.

| Example | What it shows |
| --- | --- |
| [SQLite receiver](receiver-sqlite/receiver.mjs) | A complete receiver for the [HTTP contract](../contracts/README.md): `POST /events`, `GET /version`, `GET /sessions`. Validation with `validBatch` from `@zhenglinlei/oculus/contracts`, idempotent append-only storage, indexes, clock-skew clamping, retention and optional CORS. Uses `node:sqlite` (Node 22.5+), no dependencies. |
| [Warehouse export](warehouse-export/export.mjs) | Incremental export from that database to daily NDJSON files with flat columns and a BigQuery schema, for BigQuery, Snowflake, Redshift, ClickHouse or DuckDB. |

The [reference backend](../docs/backend.md) in `server/` is a larger example with projects, role tokens, audit, alerts and the operations console. The demo server in `demo/` is for local development only.

## SQLite receiver

```sh
npm run build                                   # the receiver imports oculus/contracts
OCULUS_DB=oculus.sqlite PORT=4180 node examples/receiver-sqlite/receiver.mjs
```

Point the SDK at it, ideally through your own origin (`/analytics/oculus` proxied to the receiver). For a cross-origin receiver set `OCULUS_ORIGIN=https://www.example.com` to send CORS headers for that exact origin.

```js
const oculus = new Oculus('/analytics/oculus');
```

Each batch is one transaction of `INSERT OR IGNORE` on the primary key `(visitor_id, session_id, event_id)`, so retries never duplicate events and ingest cost does not depend on how much is stored. Indexes cover per-day/kind reporting and receipt-time export. `purge()` runs hourly and deletes events older than `retentionDays`.

Before production, add what your application needs: authentication for `GET /sessions` (the visitor ID is a lookup key, not a credential), rate limiting per IP or token, a body-size limit that matches your largest replay payloads, backups, and visitor export and deletion for privacy requests. Pass the same business-event registry to `createReceiver({ registry })` that the SDK uses in its `events` option.

## Warehouse export

```sh
node examples/warehouse-export/export.mjs --db oculus.sqlite --out ./export
```

Each run appends events received since the last run to `export/events-YYYY-MM-DD.ndjson` and records the watermark in `export/.state.json`. Schedule it with cron or a worker. Columns: `event_id`, `visitor_id`, `session_id`, `page_view_id`, `event_time`, `received_time`, `page`, `kind`, `name`, `target_kind`, `target_id`, `section_id`, `mood`, `duration_ms`, and the full event as `payload` JSON.

Load the files:

```sh
# BigQuery
bq load --source_format=NEWLINE_DELIMITED_JSON --time_partitioning_field=event_time \
  analytics.oculus_events 'export/events-*.ndjson' export/bigquery-schema.json

# Snowflake (after PUT to a stage)
COPY INTO oculus_events FROM @oculus_stage FILE_FORMAT = (TYPE = JSON) MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE;

# DuckDB, locally
SELECT kind, count(*) FROM read_json_auto('export/events-*.ndjson') GROUP BY kind;
```

If a run is interrupted after writing a file but before saving the watermark, the next run repeats those events: deduplicate on `event_id` when merging into the warehouse table.
