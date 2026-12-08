# SDK configuration and event reference

## Constructor

```ts
import { Oculus, annotate, bindRoutes, confirmedAction, inspectAnnotations } from '@zhenglinlei/oculus';
import { exampleRegistry } from '@zhenglinlei/oculus/contracts';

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
| `negotiate` | Default `true`. Before the first send the queue asks `GET {endpoint}/version` which event kinds the receiver accepts and remembers the answer for the tab. A receiver that lists `kinds` gets only those. One without the list, or a 4xx, gets the original version 1 contract: later kinds (presence, click intent, dead clicks, help) are left out and later fields are stripped. An unreachable receiver is asked again on the next flush. `false` sends everything and skips the receiver's mood model. `inspect()` reports `receiver`, `receiverMoodModel` and `unsupportedEvents`. |
| `autoCapture` | Off by default. `true` or `{ ignore, useText, sections, routes }`. Derives targets for unannotated controls and named sections; see [automatic capture](#automatic-capture). |
| `domReplay` | Off by default. `true` or `{ roots, maskAllText, images, styles, maxSnapshotBytes, maxMutationBytesPerMinute }`. Records a masked, script-free DOM copy for replay; see [DOM replay](session-replay.md#dom-replay). |
| `mood` | Off by default. `true` or [mood reader options](mood-recognition.md) (including `weights` and `model`, see [weights](mood-recognition.md#weights-page-and-server)) to report recognized behavioural states as `mood` and `mood_end` events. Capture also requires `consent({ mood: true })`. |
| `idleMs` | Default 60 000. Reports `idle` with its duration once input resumes after this long without input while the page is visible (the dashboard shows it as AFK). `false` turns it off. |
| `clickOutcomes` | Default `true`. Reports `dead_click` when a click on something that looks clickable has no visible effect within one second, and `error_click` when a frontend error follows it. See [derived signals](#derived-signals). |
| `clickIntent` | Off by default. Predicts clicks from cursor motion and reports each prediction with whether the click came (`click_intent`). |
| `touchSignals` | Default `true`. Reports `rage_tap`, `tap_miss` (a tap just outside a control) and pinch `zoom`. |
| `formFields` | Default `true`. Reports one `form_field` event per visit to a field of an annotated form, and the last edited field in `form_abandon`. Values are never read. |
| `honorGlobalPrivacyControl` | Default `true`: `start()` captures nothing when the browser sends Global Privacy Control. |
| `credentials`, `eventToken` | Fetch credential mode and optional ingest bearer. Keep history/report/admin credentials off the browser. |

Remove `eventToken` when a same-origin proxy adds the scoped ingest credential. Browser-delivered ingest tokens can be seen by visitors and should only be used as restricted write credentials.

## Methods and integration helpers

| API | Use |
| --- | --- |
| `start(page?)`, `stop()` | Enable or disable capture. Stop clears the unsent queue and its optional browser buffer. Without a label, `start()` uses the route label when `autoCapture.routes` is set, otherwise `page`. |
| `consent({ mood })` | Record the visitor's choice for optional mood recognition. Withdrawing stops it immediately. |
| `reset()` | Stop capture, discard unsent events and forget the stored visitor and session IDs. The next `start()` uses new IDs. |
| `createMoodReader(options)`, `MoodEngine` | Use [mood recognition](mood-recognition.md) without telemetry, for example to offer help in the page. |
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
| `inspectAnnotations(root?)` | Find invalid and duplicate annotations, and targets outside annotated sections. Elements remain local to the inspector. The [debug addon](debug.md)'s **Annotations** tab locates and highlights each finding. |
| `inspectAutoTargets(root?, options?)` | List the targets `autoCapture` would derive under `root`, with how each ID was derived (`testid`, `id`, `name`, `text`, `path`) and a `duplicate` flag. Run it in development to review IDs before enabling capture. |
| `routeLabel(pathname)` | The default route label: `/orders/7c9e…/items/42` becomes `/orders/:id/items/:id`. |
| `history(cursor?)`, `capabilities()` | Load paginated sessions or inspect the supported ingest versions and apply the advertised batch limit. |
| `intentAccuracy()` | This visitor's click prediction record: `accuracy`, the model's `mean` probability, the decayed count `n`, and `adjust(p)` to fit any model probability to them. |
| `moodModel()` | The mood model the receiver serves on `GET /version` (`{ model, weights }`), or null. Its weights win over `options.mood.weights`. |
| `connectMoodReader(reader)` | Keeps a standalone mood reader on the receiver's model, now and when it changes. Returns a function that stops it. React `useMood`, Angular `injectMood`, the help component and the debug panel already do this. |
| `trackHelp(state, trigger, target?)` | Report what a visitor did with a help offer (`shown`, `accepted`, `dismissed`, or `held_out` for the control group) and the mood or fast signal that opened it. The [help component](help.md) calls this for you. |
| `trackHelpOutcome(offer, outcome, trigger, durationMs, target?)` | Report what followed an offer: `progressed`, `stuck`, `left` or `timeout`. See [does it help?](help.md#does-it-help). |
| `onSignal(listener)` | Observe derived signals (`dead_click`, `error_click`, `rage_tap`, `tap_miss`, `zoom`) as they happen, for example to feed your own mood reader. Returns a function that stops observing. The tracker's mood capture already uses them. |
| `inspect()` | The tracker's live state for developer tools: started, page, visitor and session IDs, endpoint, pending events, mood consent, whether Global Privacy Control blocks capture, and enabled features. No event payloads. |
| `onBatch(listener)` | Observe each outgoing batch body (JSON) before it is sent. Returns a function that stops observing. Like the `inspectBatch` option, but attachable at any time and by several tools. |
| `Oculus.latest()` | The most recently created tracker, so script-tag tools such as the [debug addon](debug.md) can find it without a reference. |
| `flush()` | Attempt to send the pending queue immediately. A false result leaves undelivered data queued while capture remains active. If the receiver refuses a request with a 4xx status other than 408 or 429, the SDK splits the request until it isolates the refused event, drops that event and counts it in `diagnostics` and `delivery_health`. Other failures are retried with backoff. |

## Derived signals

These events are computed in the browser from interaction timing. They never carry text or field values. The [HTTP contract](../contracts/README.md#derived-signal-events) lists their wire fields.

| Signal | When it is reported |
| --- | --- |
| Reload, back/forward | The first `page_view` of a document carries `navigation` (`navigate`, `reload`, `back_forward`, `prerender`) from the Navigation Timing API. |
| Left and came back | With `lifecycle`, `pagehide` reports `lifecycle` `leave`. The next `visible` or `restored` carries `awayMs`, the time since the page was hidden or left. Requests made while leaving use `keepalive`, so they outlive the page. |
| AFK | `idle` with `durationMs` after `idleMs` without pointer, key, scroll or touch input while the page is visible. Reported when input resumes or the view ends. |
| Dead click | A click on a link, button, control or `cursor: pointer` element (form fields excluded) followed for one second by no DOM change outside the root element, no focus move, input, change, submit, scroll, navigation or window blur. |
| Error click | A script error or unhandled rejection within that second. |
| Click prediction | With `clickIntent`, every 100 ms the predictor scores annotated and automatically captured controls in view. A prediction of at least 50 % is reported once it resolves: `clicked: true` with `leadMs` when the click comes within 1.5 s, otherwise `false`. Each control has a two-second cooldown. Clicking another control first sets `clickedOther`. The predictor is the same one the [debug view](debug.md) draws. |
| Per-visitor accuracy | Each resolved prediction updates the visitor's record on the device: a click on the predicted control raises it, a click on something else lowers it, no click leaves it as it was. Recent outcomes weigh more (decay 0.95, about the last 20). `click_intent` carries `accuracy` (the record before this prediction) and `adjusted`, the probability fitted to the visitor: scaled by accuracy ÷ the model's mean probability, so 80 % for a visitor at 70 % where the model expected 98 % becomes about 57 %. Stored in localStorage (`oculus.intent.v1`) and cleared by `reset()`. |
| Form fields | One `form_field` per field visit: `field` (from `oculus-field`, `name` or `id`, else `field-N`), time in the field, `corrections` (delete operations), `invalid` and `filled`. |
| Rage tap | Three or more touch taps within 700 ms and 32 px, reported once when the burst ends. |
| Missed tap | A touch tap on nothing interactive within 24 px of a control, reported with that control and the distance. |
| Zoom | A pinch-zoom that changes the visual viewport scale by at least 0.05, reported after 400 ms of settling. Frequent zooms suggest text or targets that are too small. |

The classic script and the ES module also export the predictor functions (`kinematics`, `predictPoint`, `clickProbabilities`, `predictionTracker`) and the per-visitor calibration (`newCalibration`, `updateCalibration`, `calibrationAccuracy`, `adjustProbability`) for your own UI.

## Automatic capture

Annotations (`oculus-btn`, `oculus-section`, …) remain the most stable way to name targets. `autoCapture` fills the gaps so an unannotated page still produces labelled clicks, hovers, focus, forms and section visibility:

```ts
const tracker = new Oculus('/analytics/oculus', {
  autoCapture: {
    ignore: ['.ad-slot', '[data-private]'], // never derive targets inside these
    useText: true,                          // allow short button/link text (default)
    routes: true                            // or: location => myRouteTable[location.pathname]
  }
});
tracker.start(); // page label from the URL path: '/products/:id'
```

**Candidates.** `button`, `a[href]`, `summary`, `label`, `select`, `input` of type submit, button, reset, image, checkbox and radio, and elements with role `button`, `link`, `tab`, `menuitem`, `option`, `checkbox`, `switch` or `radio`, plus `form`. Sections (`sections: true` by default): `main`, `nav`, `header`, `footer`, `section`, `dialog` and roles `region`, `dialog`, `navigation`, `main`, `banner`, `contentinfo`, only when they have a name or ID; unnamed page-level `main`, `nav`, `header` and `footer` use their role alone. Elements with only an `onclick` handler cannot be detected; annotate them or give them a role.

**IDs**, in priority order, prefixed with the role (`btn.`, `a.`, `tab.`, `checkbox.`, `form.`, `nav.`, `section.`, …):

1. `data-testid`, `data-test`, `data-cy`, `data-test-id` or `data-qa`, e.g. `btn.add-to-cart`;
2. `id`, if it looks hand-written (not a UUID, hash, framework counter such as `:r1:`, `ember12`, `radix-…`, or three or more digits);
3. the accessible name: `aria-label`, `aria-labelledby` text, or the associated `<label>` of a control;
4. the visible text of buttons, links, summaries and labels, at most 40 characters after scrubbing (disable with `useText: false`);
5. a hash of the element's tag/role/position path (`btn.h1x9k2a`) as a last resort for controls. These change when the page structure changes.

Text is lowercased, accents removed and slugged into the label pattern. E-mail addresses, phone-like numbers and words with four or more digits are removed first. Nothing is derived from input, textarea or contenteditable contents, from password, `cc-*` or one-time-code fields (or their labels), or from elements inside `oculus-exclude`, `data-oculus-mask`, `oculus-replay-mask` or an `ignore` selector.

**Precedence.** An annotation always wins on the same element. An automatic button, link or form inside an annotated section, header, tag or form refines it (the click reports the button, the section position still uses the annotated section); an annotated button or link is never replaced. Automatic targets carry `source: "auto"` on the wire so analysts can tell them apart. Derived IDs are cached per element and recomputed after each page view.

**Routes.** With `routes`, Oculus patches `history.pushState`/`replaceState` once per window and listens to `popstate`. A page view is recorded when the path changes (query and hash changes are ignored). The default label replaces numeric, UUID, e-mail and long token segments with `:id`. A function receives `location` and returns a label, or `undefined` to skip. Do not also call `pageView()` from a router adapter for the same navigation.

## Embedded documents and mobile

For a cooperative iframe, load the SDK inside the framed page and use a stable page label for the embedded surface. Annotate sections inside that page. Positions are normalized within their own document. A same-origin frame can use the same project and storage namespace. A cross-origin frame needs an authorized collection endpoint. To share the parent's session explicitly, use the handshake below after opt-in in both documents:

```ts
// Parent page, after parentTracker.start().
const releaseFrame = bindFrameSession(iframe, 'https://embedded.example', () => parentTracker.frameSession());

// In the embedded page, with the parent's exact origin.
const context = await requestFrameSession('https://parent.example');
childTracker.start('embedded-checkout', context);
```

Import the helpers from `@zhenglinlei/oculus`. Both trackers must deliver to the same project. The parent matches the exact origin and the iframe window; the child validates the parent's origin and the response nonce. The child uses the received pseudonymous IDs in memory. Detach the binding and stop child capture when consent ends. If a parent session is renewed, restart the child with a fresh context. Positions remain relative to each document.

Native scroll and pinch-to-zoom can cancel contact delivery. For an application-controlled surface, set `touch-action` on that surface and enable `detailedTouch`. Keep native scrolling on the surrounding page. The demo gesture pad exercises this distinction.

The [HTTP contract](../contracts/README.md) lists the serialized fields.


## Framework bindings and INP

```ts
import { bindReactRouter, bindVueRouter, componentAttributes } from '@zhenglinlei/oculus';

// Use the relevant adapter for your router.
const detach = bindReactRouter(tracker, router, location => knownRoutes[location.pathname]);
const detachVue = bindVueRouter(tracker, vueRouter, route =>
  typeof route.name === 'string' ? route.name : undefined
);
const props = componentAttributes('dialog', 'content', 'pricing-dialog');
```

With `focus` enabled, tab moves indicate forward or backward navigation, and clicks can carry a Boolean identifying a recent matching keyboard action. Key contents are excluded. Native touch activation is distinguished from repeated taps outside controls using an annotation and DOM semantics. Custom interactive wrappers should be annotated or declare a supported semantic role.

For INP, install or configure the [Web Vitals collector](https://github.com/GoogleChrome/web-vitals#readme) in the integrating application. Enable `performance`, start capture after opt-in and register `onINP(({ value }) => tracker.recordINP(value))`. The report uses the last available sample for each view. Availability depends on browser and integration.
