# Changelog

All notable changes to the SDK, its wire contract and the example backends. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Versioning

The package follows [Semantic Versioning](https://semver.org/). Before 1.0.0, a minor version may break the API; patch versions do not.

The wire contract has its own version (`VERSION` in `contracts/index.ts`, currently 1). New event kinds and optional fields are additive and keep version 1. Receivers advertise the kinds they accept on `GET /version`, and the SDK leaves out the rest (see `negotiate` in the [SDK reference](docs/sdk-reference.md)). A change that an existing receiver could not accept, even after negotiation, needs a new contract version and a major package version.

`npm run release:check` checks that this file has a section for the version in `package.json`. The publish workflow runs it before publishing.

## [0.1.0] - Unreleased

First public version.

### SDK

- Capture of pointer, touch, pen, scroll, focus, forms, visibility, lifecycle and viewport, with consent-first start, Global Privacy Control, sampling, an offline buffer and keepalive delivery when the page is left.
- Replay: layout replay and masked DOM replay (text starred, form values never read, `oculus-exclude` and `data-oculus-mask` honoured).
- Presence signals: reload, back/forward return, leaving the page, coming back (`awayMs`) and AFK after 60 s (`idle`).
- Derived signals: dead clicks, error clicks, rage taps, missed taps, pinch-zoom, form field timings and abandonment.
- Click prediction (`clickIntent`) with per-visitor calibration: `intentAccuracy()` reports how often predictions came true and adjusts probabilities for that visitor.
- Mood recognition on the device: frustrated, confused, lost and away, with fast signals (shake, orbit, rage, disabled, error). Signals from the rest of the SDK and keyboard input (Tab reversals, repeated activation, Escape) feed it. Each `mood` event reports its input (pointer, touch or keyboard).
- Personal mood baselines: pointer pace and resting level per mood, learned slowly and stored locally; cleared by `reset()`.
- Receiver negotiation: the SDK asks `GET /version` which kinds a receiver accepts and adapts batches for receivers that only know the original contract.
- Lite core (`@zll/oculus/lite`, `oculus-lite.min.js`): the same API without mood recognition and DOM replay, about 25 KB gzipped instead of 34 KB.
- Add-ons: debug panel and click-prediction view (`@zll/oculus/debug`), and a help component (`@zll/oculus/help`) that offers help on frustration and reports whether it helped (`help_outcome`, with an optional held-out control group).
- React and Angular bindings.

### Contract and backends

- Version 1 wire contract with strict validation shared by the SDK, the reference backend and the examples.
- `GET /version` lists `kinds`.
- Reference backend with projects, roles, audit, retention, alerts and an operations console; SQLite receiver and warehouse export examples.

### Analytics and dashboards

- Dashboards with heatmaps on the recorded page (3D density and per-section maps shaped by element), attention maps, session replay with presence, friction and mood markers, and signal reports.
- Mood analytics: summary by state, trigger and input coverage; mood by funnel step; help outcomes with lift against the held-out group.
- Mood labelling in the replay, and `moodEvaluation()` for precision and recall per state with a threshold sweep.

### Quality

- Node test suite with a fake DOM, a privacy leak test and a manifest of sent fields.
- Browser scenarios for mood in Chromium, Firefox and WebKit, with a main-thread benchmark.
- Bundle size budgets (`npm run size`) and JSDoc type checking for `analytics/`.

