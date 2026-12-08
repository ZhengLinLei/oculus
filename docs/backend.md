# Reference backend

Oculus is a frontend SDK; storage and reporting belong to the integrating application. This reference backend is example code showing one complete way to do it. For a smaller starting point, see the [SQLite receiver and warehouse export examples](../examples/README.md).

The local demo runs entirely in memory. The reference service persists project events on disk and serves separate credentials for ingestion, history, reporting and administration.

## Start a project

Create a private JSON configuration file outside version control. Replace the illustrative values with independent random tokens of at least 24 characters.

```json
{
  "directory": "/path/to/oculus-data",
  "projects": [{
    "workspace": "team",
    "site": "store",
    "environment": "production",
    "retentionDays": 30,
    "tokens": {
      "ingest": "replace-with-a-random-ingest-token",
      "history": "replace-with-a-random-history-token",
      "report": "replace-with-a-random-report-token",
      "admin": "replace-with-a-random-admin-token"
    }
  }]
}
```

```sh
OCULUS_CONFIG=/path/to/private-config.json npm run serve
```

The service defaults to loopback port 4174. Its project endpoint is `/api/projects/team/store/production`. Put your same-origin integration proxy in front of the service for browser use. The proxy should bind history to the signed-in caller or the caller’s authorized visitor record. A custom Node integration can also provide an `authorizeHistory` function to the project handler. Never deliver a shared history, report or administrative token to the browser.

| Scope | Methods and suffixes |
| --- | --- |
| Ingest | `POST /events`, `GET /version` |
| History | `GET /sessions?visitorId=…`, `GET /report-events` (raw events) |
| Report | `GET /mood`, `GET /mood-model`, `GET /metrics`, `GET /rollups?days=30`, `GET /operations`, `GET /health`, `GET /support`, `PUT /support?id=…&status=…`, `GET /notes?query=…`, `POST /notes`, `GET /reference`, `GET /section-map` |
| Admin | `GET /visitor?visitorId=…`, `DELETE /visitor?visitorId=…`, `GET /audit`, `POST /purge`, `PUT /retention?visitorId=…&days=…`, `PUT /reference`, `PUT /mood-model` (body `{ model, weights }`), `DELETE /mood-model` |

`GET /version` includes the project's mood model when an admin has published one. The SDK then computes mood with those weights, which win over the page's. See [weights](mood-recognition.md#weights-page-and-server).

Send the role token as `Authorization: Bearer …`. All storage is isolated by workspace, site and environment. The support queue includes consented replay attachments and supports open, in-review and resolved states. Report notes use a SHA-256 query key and a short text note. They persist separately from visitor events and should describe aggregate results. Supply a project-specific registry under `registry` when you extend the business event vocabulary.

## Retention and deletion

An admin can shorten a visitor's retention, from one day to the project default. Setting it back to the default removes the override. Changes trigger an immediate purge and apply to events received after the change. The project still purges expired data on its hourly schedule.

Set `minimumAudience` in the project configuration to hide daily aggregate rows and per-route health rows with fewer unique visitors than the configured value. It also sets a floor for comparison alerts. Metrics for ingest operations and authorized event, export and history routes remain available to their respective roles.

The project excludes events older than its retention period from reports and removes expired data when the snapshot is rewritten. The standalone server also runs an hourly purge. Accessing history can trigger a retention rewrite. Deletion removes the specified visitor’s project events and adds a count and timestamp to the audit log. The audit log also records visitor exports and changes to the configured registry or retention fingerprint. Authorized history, report and admin requests are logged by role and route in `access.ndjson`. Query values, credentials and response content are excluded. Set `auditAccess: false` on a project if you supply your own access logging. Visit matching is scoped by a random browser ID. Clear the project’s local and session storage to reset its browser identity, then start a new SDK instance. For a stable account-to-visitor link, keep an authorized mapping on your server and follow your retention rules for that mapping.

## Persistence and deployment

The backend serializes commits and checks duplicate event IDs. Event times more than 24 hours ahead of the server clock are stored at the receipt time. Request bodies over the route limit are refused with 413 and the connection is closed without reading the rest. It publishes an atomic manifest that points to per-UTC-day partitions and rewrites only changed partitions. An older `events.json` is migrated on startup. Back up the data directory before downgrading or upgrading, and use one process per directory. The reference service keeps session indexes and daily aggregates in memory, and large ingest workloads may still require an external queue and database.

The repository’s container recipe builds the SDK and serves the project API.

```sh
docker build -t oculus-reference -f server/Dockerfile .
```

Mount the private config and a writable data directory. Set `OCULUS_CONFIG` to the config mount. Keep the data directory across upgrades and back it up before replacing the running image. This reference server binds to all interfaces in the container; expose it through your own TLS and authorization infrastructure.

## Operations

Add an optional `operations` object to a project with an `intervalMs`, `directory`, `periodMs`, `minimum` session count and `threshold` rate change. The backend compares recent and prior windows for conversion, form abandonment, friction and the share of sessions with a recognized frustration state (`frustration_increase`, from [mood events](mood-recognition.md)). If you configure a `webhook`, supply an HTTPS endpoint controlled by your organization. The scheduler sends only aggregate alerts and leaves the delivery path inactive by default. A finding kind is delivered at most once per `alertCooldownMs`, which defaults to 24 hours. Read the current comparison from `GET /operations` or read scheduled CSV files from the configured directory.


## Operations dashboard and screenshot references

Open `/operations` on the reference service. Add each project using its scope and report credential. Credentials stay in the current tab's memory. The page shows ingest counters, mean ingest time, reported SDK losses, alert windows and per-route health. To exercise the page without project credentials, use `/operations?demo` on the local demo.

Use `PUT /reference?page=product&section=hero&release=v2` under the project prefix with an admin credential and a PNG, JPEG or WebP request body of up to 4 MiB. Use the same query on `GET /reference` with a report credential. Store a cropped, approved section reference without visitor data. The local demo heatmap accepts a file as an overlay. The project operations dashboard can overlay a stored reference with heatmap data for the exact release, area and metric. Emit the registered release label on the same page view as the interactions.
