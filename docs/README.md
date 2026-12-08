# Oculus wiki

| Guide | What it covers |
| --- | --- |
| [Integration](integration.md) | Install the SDK, mark pages and elements, and connect your own API. |
| [SDK reference](sdk-reference.md) | Configure capture, sample pointer input, validate events and bind application callbacks. |
| [Integration recipes](recipes.md) | Instrument checkout, help content, onboarding, account settings and experiments. |
| [Backend examples](../examples/README.md) | Copyable receiver (SQLite, append-only, indexed) and warehouse export (NDJSON for BigQuery or Snowflake). Your backend is yours to build. |
| [Reference backend](backend.md) | Example service: project-scoped ingestion, history, storage, permissions and operations. |
| [Automatic capture](sdk-reference.md#automatic-capture) | Track unannotated controls and SPA routes with derived, privacy-safe IDs (`autoCapture`). |
| [DOM replay](session-replay.md#dom-replay) | Masked-by-default DOM snapshots and mutations, limits, and what receivers store (`domReplay`, [event kinds](../contracts/README.md#dom-replay-events)). |
| [Page replay and script tag](session-replay.md) | Capture approved layout, scroll, cursor and actions, and load Oculus from one JavaScript file. |
| [Mood recognition](mood-recognition.md) | Recognize frustrated, confused, lost and away states from interaction timing, with an explainable heuristic engine, consent-gated telemetry and privacy limits. |
| [Analytics](analytics.md) | Interpret interaction, conversion, friction and replay data. |
| [HTTP contract](../contracts/README.md) | Implement ingestion, validation and session history. |
| [React](react.md) | `OculusProvider`, `useOculus` and `useMood` from `@zhenglinlei/oculus/react`. |
| [Angular](angular.md) | `provideOculus`, `provideOculusRouter`, `injectOculus` and `injectMood` from `@zhenglinlei/oculus/angular`. |
| [Debug addon](debug.md) | `@zhenglinlei/oculus/debug`: a panel (live state, annotation checker, outgoing payloads) and the debug view overlay (mood, cursor and click prediction), isolated in a shadow root. |
| [Help component](help.md) | `@zhenglinlei/oculus/help`: a ready-to-use callout that offers a contextual tip when a visitor seems stuck, and reports what they did with it. |
| [Build and packaging](build.md) | What `npm run build` produces (classic script, minified script, ES module, React and Angular bindings, debug and help addons), how to load each, and the typecheck, test and CI commands. |
| [Verification](verification.md) | Run automated checks and the desktop and mobile browser matrix. |
| [Feature inventory](feature-inventory.md) | Track the requested capabilities and their current status. |

Oculus is a frontend SDK: the backend examples and the demo are starting points for your own integration. The demo is a local integration example. Choose stable labels without personal data, start capture after opt-in, and use your own service for deployed integrations.
