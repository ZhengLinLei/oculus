<p align="center">
  <img src="docs/assets/oculus-banner.svg" alt="Oculus: see every interaction" width="100%">
</p>

# Oculus

Oculus is a frontend SDK for website interaction analytics. One script (`<script src="oculus.min.js">`) records how people use a page: pointer, touch, scroll, focus, forms, visibility, replay and optional behavioural states (mood recognition). It does not record what they type. Capture starts only when you call `start()`, typically after cookie consent.

**What Oculus is, and what it is not.** The product is the browser SDK (`src/`, built to `dist/`) and its wire contract (`contracts/`). Receiving, storing and analysing events is the integrating application's job: send them to your own endpoint that implements the [HTTP contract](contracts/README.md). This repository includes example code for that side:

- [`examples/`](examples/README.md): a SQLite receiver and a warehouse (BigQuery/Snowflake) export, small enough to copy.
- `server/`: a larger reference backend with projects, roles, audit, alerts and an operations console.
- `demo/`: a local demo store, dashboards, reports and the Mood lab (`npm run demo`).

## See it

**[Try the demo store](https://zhenglinlei.github.io/oculus/)** in your browser. It is `docs/index.html`, generated from `demo/public/demo.html` on every `npm run build`, and loads the SDK from jsDelivr. There is no backend: an in-page receiver answers the SDK, so events stay in your browser. Open the debug panel (bottom right) to watch them.

**Demo store.** A visitor browses with the debug panel open: live click prediction, the locked Pay button, the mood reader turning to frustrated, and the help component explaining what is missing.

<p align="center"><img src="docs/assets/demo.gif" alt="Demo store with the Oculus debug panel: click prediction while browsing, rage clicks on the disabled Pay button, mood turning to frustrated and the help component offering a hint" width="800"></p>

**Dashboard.** Funnel and friction, heatmaps drawn on the recorded page (3D density and per section), the attention map, signals and the session replay.

<p align="center"><img src="docs/assets/dashboard.gif" alt="Dashboard: signup funnel and friction, 3D and section heatmaps on the recorded page, attention map and session replay" width="800"></p>

**Mood lab.** Scripted scenarios (rage clicks on a disabled button, a shaking pointer, circling, wandering) with the live reading, scores and features the classifier sees.

<p align="center"><img src="docs/assets/mood.gif" alt="Mood lab: scenarios move the live reading between neutral, frustrated and confused, with the feature values behind each score" width="800"></p>

The GIFs come from screen recordings converted with `node scripts/gif.mjs <video> docs/assets/<name>.gif` (ffmpeg).

## Building a service on Oculus

Companies that want to offer hosted analytics on top of Oculus are welcome to, for example a SaaS where customers paste one script tag, as with Google Analytics' gtag, and your servers receive the events through the [Oculus contract](contracts/README.md). The only requirement is to credit the project and state the version you build on, for example "Built on [Oculus](https://github.com/ZhengLinLei/oculus) 1.0.0", in your documentation or product page.


## Quick start

```sh
npm ci
npm test        # build, then run the Node test suite
npm run demo    # store at http://127.0.0.1:4173, plus /dashboard, /reports and /mood (Mood lab)
```

```ts
import { Oculus } from '@zhenglinlei/oculus';

const oculus = new Oculus('/analytics/oculus');
oculus.start('product-detail'); // only after the visitor opts in
```

Install it with `npm install @zhenglinlei/oculus`. For a script tag, download `oculus.min.js` from a [release](https://github.com/ZhengLinLei/oculus/releases) (or build `dist/` with `npm run build`) and serve it yourself. It defines `window.Oculus` and `window.OculusSDK`:

```html
<script src="/vendor/oculus.min.js"></script>
<script>new Oculus('/analytics/oculus').start('home');</script>
```

Or load it from jsDelivr, which serves every version published to npm. Pin the exact version: the file never changes, so the browser can check it with `integrity` (each release prints the `sha384-…` hashes):

```html
<script src="https://cdn.jsdelivr.net/npm/@zhenglinlei/oculus@1.0.0/dist/oculus.min.js"
        integrity="sha384-…" crossorigin="anonymous"></script>
<script>new Oculus('/analytics/oculus').start('home');</script>
```

The other scripts load the same way: `dist/oculus-lite.min.js`, `dist/oculus-debug.js` and `dist/oculus-help.js`. A range such as `@1` follows new 1.x releases, but cannot use `integrity`, and jsDelivr caches it for up to a week. `unpkg.com/@zhenglinlei/oculus@1.0.0` serves the same files.

A typical setup: start after consent, opt in to mood recognition separately, and offer help when someone is stuck.

```ts
import { Oculus } from '@zhenglinlei/oculus';
import { attachHelp } from '@zhenglinlei/oculus/help';

const oculus = new Oculus('/analytics/oculus', { autoCapture: true, domReplay: true, mood: true });

onConsent(choices => {                 // your cookie banner
  oculus.consent({ mood: choices.mood });
  if (choices.analytics) oculus.start(location.pathname === '/' ? 'home' : 'page');
});

attachHelp({ oculus, holdout: 0.2 }); // offers help when someone is stuck; 20% held out to measure whether it helps
```

Your endpoint receives JSON batches at `POST /analytics/oculus/events` and answers `GET /analytics/oculus/version`. The [SQLite receiver](examples/receiver-sqlite/receiver.mjs) is about 150 lines. Without mood and DOM replay, the lite core (`@zhenglinlei/oculus/lite`, `oculus-lite.min.js`) is about 25 KB gzipped instead of 34 KB.

The build also produces an ES module (`dist/oculus.mjs`) React bindings (`@zhenglinlei/oculus/react`: `OculusProvider`, `useOculus`, `useMood`) and Angular bindings (`@zhenglinlei/oculus/angular`: `provideOculus`, `provideOculusRouter`, `injectOculus`, `injectMood`), plus a development-only [debug addon](docs/debug.md) (`@zhenglinlei/oculus/debug` or `oculus-debug.js`). See [build and packaging](docs/build.md), [React](docs/react.md) and [Angular](docs/angular.md).

## Architecture

```
contracts/          Wire contract shared by SDK and receivers
  index.ts          Event and batch types, constants
  validation.ts     validBatch / validEvent: the receiver's validation
  business.ts       Business-event registry and its validation
src/                Browser SDK (bundled to dist/oculus.js, .min.js, .mjs)
  index.ts          Oculus: lifecycle, page views and the event envelope; composes the parts below
  identity.ts       Visitor and session IDs in browser storage
  targets.ts        Annotation lookup, shadow-root retargeting, exclusion rules
  transport.ts      Batch queue, delivery, retry backoff, offline buffer
  capture/          One module per concern: pointer, keyboard, forms, visibility, scroll, replay,
                    viewport, health (Web Vitals and errors) and mood telemetry
  mood.ts           MoodEngine: DOM-free behavioural-state recognition
  mood-reader.ts    createMoodReader: feeds the engine from the DOM and sets --mood and data-mood
  react.ts          oculus/react: OculusProvider, useOculus, useMood
  angular.ts        oculus/angular: provideOculus, provideOculusRouter, injectOculus, injectMood
  debug/            oculus/debug: debug panel and debug view (click prediction), in a shadow root
  gestures.ts, replay-layout.ts, frames.ts, integration.ts, adapters.ts
server/             Reference backend (npm run serve)
  core/             Event API (ingest, history, rollups, retention, visitor rights) plus HTTP and file helpers
  projects.mjs      Project scopes, role tokens, access audit, project routes
  project-storage.mjs, retention.mjs, notes.mjs, support.mjs, references.mjs, operations.mjs
  console/          Operations console page, plus the shared stylesheet and navigation shell
analytics/          Report maths shared by the reference backend and the browser dashboards
examples/           Copyable backend examples: SQLite receiver, warehouse export
demo/               Local demo (npm run demo): server.mjs, synthetic.mjs and the pages in demo/public
                    (store, dashboard, reports, Mood lab)
test/               Node tests (*.test.mjs) and the Playwright browser smoke test
```

The SDK validates what it emits, and the receivers in `server/` and `demo/server.mjs` validate batches with the same `validBatch` from `@zhenglinlei/oculus/contracts`. The demo server wraps the same event API that the reference backend uses, and adds demo-only routes and pages.

Report calculations (`friction`, `healthReport`, `moodSummary`, funnels, retention) live in `analytics/`: plain, DOM-free ES modules that the backend imports and the dashboards load in the browser.

## Documentation

See the [documentation wiki](docs/README.md). It covers integration, the SDK reference, [mood recognition](docs/mood-recognition.md), the reference backend, the HTTP contract and a feature inventory with current status.

## License

[Apache 2.0](LICENSE)
