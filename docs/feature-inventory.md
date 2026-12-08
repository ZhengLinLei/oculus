# Feature inventory

The 60 originally requested capabilities are tracked below, followed by later additions. The statuses were reviewed against the code in December 2026. **Available** links to working functionality. **Partial** identifies the subset that exists. Unmarked entries remain open.

### Instrumentation and integration

1. Add a registry for named business events, validated properties and units. **Available.** [Guide](sdk-reference.md).
2. Expose framework adapters for route lifecycle, element mounting and server-confirmed conversions. **Available.** React Router and Vue Router bindings complement the annotation and confirmed-action helpers. [Guide](sdk-reference.md).
3. Build an attribute inspector that highlights duplicate labels, unresolved targets and missing section tags. **Partial.** `inspectAnnotations()` reports invalid and duplicate labels and targets outside a section. Unresolved targets are not detected, and highlighting exists only in the demo page. [Guide](sdk-reference.md).
4. Support nested workspaces, sites and environments with project-scoped IDs and configuration. **Available.** [Guide](backend.md).
5. Collect viewport changes, orientation, page restoration and tab visibility as explicit timeline events. **Available.** [Guide](sdk-reference.md).
6. Extend section positions into opted-in open shadow roots and cooperative embedded frames. **Available.** Opted-in shadow roots and cooperative frames capture section coordinates. An exact-origin handshake can share active pseudonymous session context. [Guide](sdk-reference.md).
7. Add per-element sampling rules and annotation presets for common component libraries. **Partial.** Per-annotation pointer sampling is available. The presets are generic parts for dialogs, menus, tabs, accordions and forms, not presets for specific component libraries. [Guide](sdk-reference.md).
8. Build integration recipes for checkout, documentation, onboarding and account settings. **Available.** [Guide](recipes.md).

### Interaction analytics and mobile

9. Add touch gesture summaries for directional reversals, swipe velocity and drag paths. **Available.** [Guide](sdk-reference.md).
10. Measure zoom and rotation in application-controlled surfaces with opt-in gesture capture. **Available.** [Guide](sdk-reference.md).
11. Track whether a dialog, carousel, accordion or menu was opened and later closed. **Available.** [Guide](sdk-reference.md).
12. Detect same-area taps without an interactive target and repeated taps after slow feedback. **Available.** Same-area taps outside native or annotated controls and repeated activation during measured slow feedback. [Guide](analytics.md).
13. Measure focus order, keyboard activation and navigation effectiveness without recording key contents. **Available.** Forward and backward keyboard focus transitions and associated activations, with no keyboard characters in the payload. [Guide](sdk-reference.md).
14. Report scroll reversals, deep-scroll jumps and return to previously visible sections. **Available.** [Guide](analytics.md).
15. Track interaction latency between activation and visible success or error states. **Available.** [Guide](sdk-reference.md).
16. Compare mouse, touch, pen and keyboard journeys in the same funnel. **Available.** [Guide](analytics.md).

### Funnels, retention and behavior

17. Add a funnel builder with ordered, optional and time-bounded steps. **Available.** [Guide](analytics.md).
18. Compare strict same-session funnels with multi-session conversion windows. **Available.** [Guide](analytics.md).
19. Report time-to-convert distributions, abandonment points and recovery rate. **Available.** [Guide](analytics.md).
20. Build configurable retention cohorts using first observed dates or explicit account events. **Available.** [Guide](analytics.md).
21. Add return-frequency, days-since-last-visit and feature-adoption reports. **Available.** [Guide](analytics.md).
22. Build forward and reverse path explorers around a selected event or target. **Available.** [Guide](analytics.md).
23. Compare onboarding and successful-task cohorts with control cohorts. **Available.** [Guide](analytics.md).
24. Create descriptive behavioral segments such as repeat navigation, rapid interaction and stalled flow, with the defining observations visible. **Available.** [Guide](analytics.md).
25. Allow visitors to give optional feedback about why they stopped or found a task difficult. **Available.** [Guide](analytics.md).
26. Benchmark calibrated conversion models against observed outcomes using consented, labeled cohorts and held-out data. **Available.** [Guide](analytics.md).

### Replay, visualization and collaboration

27. Add event markers, annotations and branching page navigation to replay. **Available.** Replay includes event markers, local notes, route branches and direct links to adjacent views within the session. [Guide](analytics.md).
28. Show scroll depth, visibility, gestures and application events on separate replay tracks. **Available.** [Guide](analytics.md).
29. Add timeline search, adjustable playback speed and jump-to-next-friction controls. **Available.** [Guide](analytics.md).
30. Build synchronized side-by-side replay for two sessions. **Available.** [Guide](analytics.md).
31. Overlay heatmaps on versioned reference screenshots supplied by the integrator. **Available.** Project operations overlays authenticated, versioned screenshots with matching release and section data. The demo also supports a local file. [Guide](analytics.md).
32. Add a shared heatmap scale, percent-of-total mode and sample-size filters. **Available.** [Guide](analytics.md).
33. Add trend charts, confidence intervals and day-of-week comparisons. **Available.** Daily charts, Wilson intervals and weekday tables are available. [Guide](analytics.md).
34. Save dashboard filter presets and enable team notes on aggregate reports. **Available.** Named report presets are local and query-scoped team notes are available through the demo and protected backend. [Guide](analytics.md).
35. Export aggregate charts, CSV reports and reproducible analysis queries. **Available.** CSV, query URLs and daily trend PNG exports are available. [Guide](analytics.md).

### Performance, reliability and scale

36. Add opt-in Web Vitals and frontend error summaries for correlation with friction. **Available.** Browser paint and layout observations, coarse error categories, and opt-in INP reported by an application Web Vitals collector. [Guide](analytics.md).
37. Add schema compatibility fixtures and version negotiation on ingest. **Available.** The server advertises its supported wire version and the SDK negotiates the batch limit. A fixed original v1 fixture verifies additive compatibility, retries and rejection of unsupported versions. [Guide](sdk-reference.md).
38. Add adaptive queues, retry backoff and local buffering with an expiry policy. **Available.** Retry backoff, expiring reload buffer and negotiated batch sizing are available. [Guide](sdk-reference.md).
39. Add an ingestion queue, durable event storage and precomputed dashboard aggregates. **Partial.** Ingestion is serialized in process. Events persist as daily JSON partitions, and each commit rewrites changed partitions. Daily counts are kept in memory and rebuilt at startup. An external queue and a database are open. [Guide](backend.md).
40. Scale query performance with time partitions, incremental rollups and indexed session lookup. **Partial.** Partitions, rollups and the session index exist, but every project's full event set is held in memory and loaded at startup. This does not scale past one process's memory. [Guide](backend.md).
41. Publish an observability dashboard for volume, latency, validation failures and dropped samples. **Partial.** The operations dashboard shows ingest volume, mean latency, rejected batches, reported queue drops and alert summaries. The counters are in memory, reset on restart and are not exported to a metrics system. [Guide](backend.md).
42. Use weighted aggregates when pointer or session sampling is enabled. **Available.** Heatmaps use both inclusion probabilities and session funnels weight sampled sessions. Visitor-level reports are explicitly observational. [Guide](analytics.md).
43. Add load, burst, offline recovery and multi-tab concurrency tests. **Partial.** Burst, offline reload, rejected-event and concurrent tab-session tests run in Node with a simulated browser. A real-browser multi-tab scenario exists in the hosted matrix (see 44). There is no sustained load test. [Guide](verification.md).
44. Run a desktop and mobile browser matrix for pointer, touch, visibility and navigation behavior. **Partial.** Five Playwright desktop and touch scenarios run via GitHub Actions on pull requests or manual dispatch. The matrix has not run in the current environment and real-device verification is open. [Guide](verification.md).

### Data controls and operations

45. Add project-scoped collection, history and reporting permissions. **Available.** [Guide](backend.md).
46. Add configurable retention, export and deletion per visitor or project. **Partial.** Project retention, shorter per-visitor policies, scheduled erasure, and per-visitor export and deletion are available. Whole-project export and deletion are not: they require file access to the data directory. [Guide](backend.md).
47. Add per-section exclusion rules and a test mode that shows the exact outgoing payload. **Available.** [Guide](sdk-reference.md).
48. Add scoped event credentials and authentication for history and reporting routes. **Available.** [Guide](backend.md).
49. Document identifier rotation, device resets and visitor matching for integrating applications. **Available.** [Guide](backend.md).
50. Add audit trails for changes to settings, retention, access and exports. **Partial.** Authorized history, reporting and admin access is logged by role and route alongside deletion, retention purges, settings and exports. Support status changes, report notes and reference uploads have no change entries, and the log has no tamper protection. [Guide](backend.md).
51. Apply audience thresholds before showing small cohorts in aggregate reports. **Partial.** Experiment, cohort and release reports use minimum thresholds. Projects enforce minimum unique visitors in rollup, health, section-map and alert reports. Raw events (`GET /report-events`) now require history credentials; report credentials get thresholded aggregates such as `GET /mood`. [Guide](analytics.md).
52. Build a self-hostable reference backend with scripted deployment and upgrades. **Partial.** A container recipe and the one-time migration from the legacy storage file exist. There is no versioned upgrade or rollback procedure, and the image still bundles report code and the operations page from the demo folder. [Guide](backend.md).

### Experiments and product operations

53. Compare feature flag and experiment variants using exposure events. **Available.** [Guide](analytics.md).
54. Add alerts for conversion drops, unexpected form abandonment and increases in friction. **Available.** Alerts also cover increases in recognized frustration, apply the minimum audience and repeat at most once per cooldown. [Guide](backend.md).
55. Record release and experiment markers on historical charts. **Available.** Historical trend charts and their tables mark the first observed event for each release or experiment variant. [Guide](analytics.md).
56. Add scheduled aggregate reports and webhook delivery for selected alerts. **Partial.** Scheduled reports write one fixed CSV summary to a local directory. Alerts go to one HTTPS webhook with a per-kind cooldown. Report content and alert kinds cannot be selected. [Guide](backend.md).
57. Add a consented, pseudonymous support workflow that links an issue to a selected replay. **Available.** Consented support requests appear in a protected ticket queue with a direct replay link in the demo and persisted triage status in the reference backend. [Guide](analytics.md).
58. Build a synthetic data generator for demonstrating dashboards without real visitor data. **Available.** [Guide](analytics.md).
59. Create integration health reports by page, route and project. **Available.** The operations dashboard compares per-route integration health across independently authorized projects. [Guide](analytics.md).
60. Add a release comparison that links regressions in task completion to changed sections. **Available.** Matches sections across two release labels, highlights explicitly declared changes and flags shifts in observed completion. Attribution remains descriptive. [Guide](analytics.md).

### Later additions

61. Recognize behavioural states (frustrated, confused, lost, away) in the browser with an explainable engine, and report them with consent. **Available.** Heuristic engine with fast signals, a DOM reader with CSS hooks, opt-in and consent-gated `mood`/`mood_end` telemetry, receiver validation, synthetic data, dashboard and replay views, friction and segment signals, a mood-by-funnel-step report, a thresholded `GET /mood` aggregate, a frustration alert and a visual Mood lab. The weights have not been validated against labelled sessions. [Guide](mood-recognition.md).
62. Drop events a receiver refuses instead of retrying them forever. **Available.** Refused requests are split to isolate the refused event, which is then dropped and reported. [Guide](sdk-reference.md).
63. Respect Global Privacy Control and allow a full identity reset. **Available.** [Guide](sdk-reference.md).
64. Capture unannotated interactive elements and sections, and SPA route changes, without annotations. **Available (opt-in).** `autoCapture` derives privacy-scrubbed IDs from test IDs, stable `id`s, accessible names, short button/link text or a structural hash, marks them `source: "auto"`, lets annotations win, and `routes` records History API navigations with `:id`-normalized labels. `inspectAutoTargets()` lists what would be sent. Elements with only script click handlers are not detected, and hash fallback IDs change with page structure. Verified with a simulated DOM and one manual Chromium check; not yet in the Playwright matrix. [Guide](sdk-reference.md#automatic-capture).
65. Record a masked DOM replay and play it in the dashboard. **Partial.** `domReplay` records chunked snapshots and mutations with text and values masked by default, scripts, handlers and script URLs removed in the SDK and again by contract validation, and placeholders for excluded areas, frames, media and images; the dashboard rebuilds it in a script-less sandboxed frame. Not recorded: shadow DOM, `adoptedStyleSheets` and later `insertRule` changes, cross-origin style sheets, canvas and frame contents. The demo store enables it and the browser smoke test opens its replay; the lite core leaves it out. [Guide](session-replay.md#dom-replay).
66. Report reloads, departures, returns with time away and AFK stretches, and mark them in replay. **Available.** `page_view.navigation`, `lifecycle` `leave` and `awayMs`, `idle` (`idleMs`, default one minute). Replay shows flags and striped away/AFK segments. Reload, leave and return verified in Chromium; the AFK path (a minute without input) is covered by the report and replay tests but not yet by an SDK test or a browser run. [Guide](sdk-reference.md#derived-signals).
67. Dead clicks and error clicks. **Available.** One-second effect window over DOM mutations, focus, input, scroll and navigation. A click whose only effect is outside the observed document (a download, a new window) can be counted as dead. [Guide](sdk-reference.md#derived-signals).
68. Click prediction as a reported signal. **Available (opt-in).** `clickIntent` reports predictions of at least 50 % and whether the click came; the dashboard shows precision and calibration. Heuristic weights are not trained. [Guide](sdk-reference.md#derived-signals).
69. Form field analytics. **Available.** Time, corrections, validation failures and emptiness per field, and the field where a form was abandoned. No values are read. [Guide](sdk-reference.md#derived-signals).
70. Touch signals. **Available.** `rage_tap`, `tap_miss` and pinch `zoom`. Not yet verified on a physical device. [Guide](sdk-reference.md#derived-signals).
71. Attention map and heatmaps over the recorded page. **Available in the demo dashboard.** Needs `domReplay` for the render and `replay`/`domReplay` scroll offsets for attention. Cross-origin style sheets cannot be inlined, so such pages may render unstyled. [Guide](analytics.md).
72. Ready-to-use help component. **Available.** `@zhenglinlei/oculus/help`, consent-gated, shadow DOM, reports `help` events. [Guide](help.md).
73. Feed derived signals into mood. **Available.** Dead clicks, rage taps and missed taps add frustration, zooms add confusion, and an error after a click is the `error` fast signal. Inside the tracker and in the help component; standalone readers via `onSignal`. Weights are hand-set, like the rest of the engine. [Guide](mood-recognition.md#signals-from-the-rest-of-the-sdk).
74. Mood for keyboard users. **Partial.** Keyboard rage, Tab back-and-forth, Tab revisits and Escape feed the engine, and `mood.input` with the dashboard's coverage table shows how much traffic each input gets. Screen reader browse modes remain invisible to the page. [Guide](mood-recognition.md).
75. Measure whether help helps. **Available.** `help_outcome` per offer, optional random `holdout` control group, offered-versus-held-out comparison in the dashboard. Verified in Chromium (error click → mood → offer → dismissed → progressed). [Guide](help.md#does-it-help).
76. Work with receivers that only know the original contract. **Available.** The SDK reads `kinds` from `GET /version`, sends only those kinds, and downgrades batches for receivers without the list (later kinds left out, later fields stripped). `negotiate: false` turns it off; `inspect()` reports `receiver` and `unsupportedEvents`. Covered by Node tests with stubbed receivers. [Guide](sdk-reference.md).
77. Personal mood baselines. **Available.** Resting level per modelled mood, learned slowly while the visitor is active, capped at 0.3 and stored with the pace baseline; fast signals are not affected. Old stored baselines are migrated (verified in Chromium). [Guide](mood-recognition.md#concepts).
78. Evaluate mood recognition against human labels. **Available in the demo dashboard.** Label stretches in the replay, see precision and recall per state for thresholds 0.50 to 0.95, export labels; `moodEvaluation()` runs the same in Node. Only thresholds at or above the reporting threshold can be evaluated. [Guide](mood-recognition.md#evaluating-against-labels).
79. Lite core without mood and DOM replay. **Available.** `@zhenglinlei/oculus/lite` and `oculus-lite.min.js`, about 25 KB gzipped instead of 34 KB, same API; mood and DOM replay options warn. Size budgets per bundle in CI (`npm run size`). [Guide](build.md).
80. Privacy leak test and manifest of sent fields. **Available.** Node test with every capture feature on and private values in fields, URL, clipboard and excluded or masked areas; any new sent field must be accepted in `test/fixtures/privacy-fields.json`. [Guide](verification.md#privacy-checks).
81. Mood scenarios and benchmark in real browsers. **Available.** Calm, rage, shake, keyboard and touch scenarios with a main-thread benchmark, passing in Chromium, Firefox and WebKit locally; added to the browser checks workflow, which has not run in CI yet. [Guide](verification.md#browser-matrix).
82. Mood weights from the page or the server. **Available.** Weights per evidence term and a scale per mood; the receiver's model (`GET /version` `mood`) wins over the page's, term by term; `mood.model` on events; reference backend `PUT /mood-model` per project; demo dashboard suggests a stricter scale from labels and publishes it. Suggestions can only make recognition stricter, because states below 0.5 are not reported. [Guide](mood-recognition.md#weights-page-and-server).
