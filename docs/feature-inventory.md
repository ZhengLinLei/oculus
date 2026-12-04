# Feature inventory

The 60 requested capabilities are tracked below. **Available** links to working functionality. **Partial** identifies the subset that exists. Unmarked entries remain open.

### Instrumentation and integration

1. Add a registry for named business events, validated properties and units. **Available.** [Guide](sdk-reference.md).
2. Expose framework adapters for route lifecycle, element mounting and server-confirmed conversions. **Available.** React Router and Vue Router bindings complement the annotation and confirmed-action helpers. [Guide](sdk-reference.md).
3. Build an attribute inspector that highlights duplicate labels, unresolved targets and missing section tags. **Available.** The demo inspector locates and highlights reported elements. [Guide](sdk-reference.md).
4. Support nested workspaces, sites and environments with project-scoped IDs and configuration. **Available.** [Guide](backend.md).
5. Collect viewport changes, orientation, page restoration and tab visibility as explicit timeline events. **Available.** [Guide](sdk-reference.md).
6. Extend section positions into opted-in open shadow roots and cooperative embedded frames. **Available.** Opted-in shadow roots and cooperative frames capture section coordinates. An exact-origin handshake can share active pseudonymous session context. [Guide](sdk-reference.md).
7. Add per-element sampling rules and annotation presets for common component libraries. **Available.** Per-annotation pointer sampling and prop presets for dialogs, menus, tabs, accordions and forms. [Guide](sdk-reference.md).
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
39. Add an ingestion queue, durable event storage and precomputed dashboard aggregates. **Partial.** Serialized ingestion, durable daily partitions and incremental daily counts are available. An external production queue is open. [Guide](backend.md).
40. Scale query performance with time partitions, incremental rollups and indexed session lookup. **Available.** Persisted daily partitions with incremental in-memory rollups and indexed session lookup. [Guide](backend.md).
41. Publish an observability dashboard for volume, latency, validation failures and dropped samples. **Available.** Operations dashboard shows ingest volume, mean latency, rejected batches, reported queue drops and alert summaries. [Guide](backend.md).
42. Use weighted aggregates when pointer or session sampling is enabled. **Available.** Heatmaps use both inclusion probabilities and session funnels weight sampled sessions. Visitor-level reports are explicitly observational. [Guide](analytics.md).
43. Add load, burst, offline recovery and multi-tab concurrency tests. **Available.** Automated burst, offline reload and concurrent tab-session tests run locally with simulated browser storage. A real-browser multi-tab scenario is also in the hosted matrix. [Guide](verification.md).
44. Run a desktop and mobile browser matrix for pointer, touch, visibility and navigation behavior. **Partial.** Five Playwright desktop and touch scenarios run via GitHub Actions on pull requests or manual dispatch. The matrix has not run in the current environment and real-device verification is open. [Guide](verification.md).

### Data controls and operations

45. Add project-scoped collection, history and reporting permissions. **Available.** [Guide](backend.md).
46. Add configurable retention, export and deletion per visitor or project. **Available.** Project retention, scoped shorter visitor policies, scheduled erasure and scoped export and deletion. [Guide](backend.md).
47. Add per-section exclusion rules and a test mode that shows the exact outgoing payload. **Available.** [Guide](sdk-reference.md).
48. Add scoped event credentials and authentication for history and reporting routes. **Available.** [Guide](backend.md).
49. Document identifier rotation, device resets and visitor matching for integrating applications. **Available.** [Guide](backend.md).
50. Add audit trails for changes to settings, retention, access and exports. **Available.** Authorized history, reporting and admin access is logged by role and route alongside deletion, retention, settings and exports. [Guide](backend.md).
51. Apply audience thresholds before showing small cohorts in aggregate reports. **Available.** Experiment, cohort and release reports use minimum thresholds. Projects can enforce minimum unique visitors in aggregate rollup and health reports. [Guide](analytics.md).
52. Build a self-hostable reference backend with scripted deployment and upgrades. **Available.** [Guide](backend.md).

### Experiments and product operations

53. Compare feature flag and experiment variants using exposure events. **Available.** [Guide](analytics.md).
54. Add alerts for conversion drops, unexpected form abandonment and increases in friction. **Available.** [Guide](backend.md).
55. Record release and experiment markers on historical charts. **Available.** Historical trend charts and their tables mark the first observed event for each release or experiment variant. [Guide](analytics.md).
56. Add scheduled aggregate reports and webhook delivery for selected alerts. **Available.** [Guide](backend.md).
57. Add a consented, pseudonymous support workflow that links an issue to a selected replay. **Available.** Consented support requests appear in a protected ticket queue with a direct replay link in the demo and persisted triage status in the reference backend. [Guide](analytics.md).
58. Build a synthetic data generator for demonstrating dashboards without real visitor data. **Available.** [Guide](analytics.md).
59. Create integration health reports by page, route and project. **Available.** The operations dashboard compares per-route integration health across independently authorized projects. [Guide](analytics.md).
60. Add a release comparison that links regressions in task completion to changed sections. **Available.** Matches sections across two release labels, highlights explicitly declared changes and flags shifts in observed completion. Attribution remains descriptive. [Guide](analytics.md).

