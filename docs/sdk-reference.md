# SDK configuration and event reference

## Constructor

```ts
import { Oculus, annotate, bindRoutes, confirmedAction, inspectAnnotations } from 'oculus';
import { exampleRegistry } from 'oculus/contracts';

const tracker = new Oculus('/analytics/oculus', {
  namespace: 'store-production',
  events: exampleRegistry,
  lifecycle: true,
  focus: true,
  detailedTouch: true,
  pointerRate: 0.5,
  targetPointerRates: { 'section/checkout': 1 },
  excludedIds: ['password-reset'],
  offlineBufferMs: 120_000
});
tracker.start('storefront');
```

| Option | What the integrator configures |
| --- | --- |
| `namespace` | Stable project label used for browser identifier storage. Keep it consistent across related pages. |
| `events` | Registry of named business events. Declare allowed enum values, finite numeric ranges, booleans, required fields and numeric units. The SDK and receiver should use the same registry. |
| `lifecycle` | Document visibility, back/forward cache restoration and debounced viewport changes with inferred orientation. |
| `focus` | Focus on annotated targets and the latest input category. The SDK reads no key names or key contents. |
| `performance`, `errors` | Browser performance observations and coarse error categories. Availability depends on browser support. No error messages, stacks or resource URLs are collected. |
| `detailedTouch` | Swipe velocity, approximate path length and direction reversals, drag summaries, and two-finger rotation in surfaces that deliver all pointer events. |
| `shadow` | Capture in open shadow trees whose host has `oculus-shadow`. Apply the attribute after creating the open root, or mount it before starting capture. Non-composed browser events may stay inside their root. |
| `sessionRate` | Probability of capturing a complete new session. The inclusion decision is recorded per tab and reused until a new session starts. |
| `pointerRate`, `targetPointerRates` | Pointer sample probability in [0, 1], optionally keyed by `kind/id`. Density reports weight included samples by the inverse of their probability. A zero rate yields no estimate. |
| `excludedIds` | Annotation IDs to exclude, including activity within those elements. Add `oculus-exclude` to a subtree for a markup-level exclusion. Document-level events still apply. |
| `queueMetrics` | After the backlog is delivered, records how many SDK events were discarded by queue overflow. |
| `diagnostics` | Receives total dropped events, pending events and retry delay after queue changes. |
| `inspectBatch` | Receives the exact outgoing JSON body for development diagnostics. Use with test data. |
| `offlineBufferMs` | Maximum age for restoring unsent events from same-tab session storage, up to 24 hours. Capture must restart before restore. The queue is bounded and periodic retries back off up to a minute. |
| `credentials`, `eventToken` | Fetch credential mode and optional ingest bearer. Keep history/report/admin credentials off the browser. |

Remove `eventToken` when a same-origin proxy adds the scoped ingest credential. Browser-delivered ingest tokens can be seen by visitors and should only be used as restricted write credentials.

## Methods and integration helpers

| API | Use |
| --- | --- |
| `start(page)`, `stop()` | Enable or disable capture. Stop clears the unsent queue and its optional browser buffer. |
| `pageView(page)`, `bindRoutes(tracker, subscribe)` | Tell Oculus when an SPA route has completed. Return the unsubscribe function from your router adapter. |
| `track(kind, target?)` | Record an application-confirmed account creation or an explicit open. |
| `trackEvent(name, props, target?)` | Record a business event after validating it against the registry. Numeric values use the units defined by the integrator. |
| `bindReactRouter()`, `bindVueRouter()` | Record completed route changes using your own stable label resolver. Begin the initial view with `start()` and keep the function returned by the adapter to detach it. |
| `componentAttributes(component, part, id)` | Spread an Oculus attribute into a dialog, accordion, tab, menu or form component part. |
| `recordINP(value)` | Record a Web Vitals interaction latency in milliseconds when performance capture is enabled. Wire this to the collector your site already uses. |
| `component(target, state)` | Record an actual state transition for a dialog, accordion, carousel or menu. |
| `beginAction(name, target?)`, `finishAction(token, outcome)` | Measure activation to known outcome. Finish when success or error becomes visible. |
| `confirmedAction(tracker, name, execute, target?)` | Time a promise-based application operation, and propagate the original result or error. Resolve the supplied promise only after confirmation if the operation depends on the server. |
| `annotate(element, target)` | Assign an Oculus attribute on mount. The returned function restores the previous value on unmount. |
| `inspectAnnotations(root?)` | Find invalid and duplicate annotations, and targets outside annotated sections. Elements remain local to the inspector. Use **Inspect Oculus annotations** in the demo to locate and highlight each finding. |
| `history(cursor?)`, `capabilities()` | Load paginated sessions or inspect the supported ingest versions and apply the advertised batch limit. |
| `flush()` | Attempt to send the pending queue immediately. A false result leaves undelivered data queued while capture remains active. |

## Embedded documents and mobile

For a cooperative iframe, load the SDK inside the framed page and use a stable page label for the embedded surface. Annotate sections inside that page. Positions are normalized within their own document. A same-origin frame can use the same project and storage namespace. A cross-origin frame needs an authorized collection endpoint. To share the parent's session explicitly, use the handshake below after opt-in in both documents:

```ts
// Parent page, after parentTracker.start().
const releaseFrame = bindFrameSession(iframe, 'https://embedded.example', () => parentTracker.frameSession());

// In the embedded page, with the parent's exact origin.
const context = await requestFrameSession('https://parent.example');
childTracker.start('embedded-checkout', context);
```

Import the helpers from `oculus`. Both trackers must deliver to the same project. The parent matches the exact origin and the iframe window; the child validates the parent's origin and the response nonce. The child uses the received pseudonymous IDs in memory. Detach the binding and stop child capture when consent ends. If a parent session is renewed, restart the child with a fresh context. Positions remain relative to each document.

Native scroll and pinch-to-zoom can cancel contact delivery. For an application-controlled surface, set `touch-action` on that surface and enable `detailedTouch`. Keep native scrolling on the surrounding page. The demo gesture pad exercises this distinction.

The [HTTP contract](../contracts/README.md) lists the serialized fields.


## Framework bindings and INP

```ts
import { bindReactRouter, bindVueRouter, componentAttributes } from 'oculus';

// Use the relevant adapter for your router.
const detach = bindReactRouter(tracker, router, location => knownRoutes[location.pathname]);
const detachVue = bindVueRouter(tracker, vueRouter, route =>
  typeof route.name === 'string' ? route.name : undefined
);
const props = componentAttributes('dialog', 'content', 'pricing-dialog');
```

With `focus` enabled, tab moves indicate forward or backward navigation, and clicks can carry a Boolean identifying a recent matching keyboard action. Key contents are excluded. Native touch activation is distinguished from repeated taps outside controls using an annotation and DOM semantics. Custom interactive wrappers should be annotated or declare a supported semantic role.

For INP, install or configure the [Web Vitals collector](https://github.com/GoogleChrome/web-vitals#readme) in the integrating application. Enable `performance`, start capture after opt-in and register `onINP(({ value }) => tracker.recordINP(value))`. The report uses the last available sample for each view. Availability depends on browser and integration.
