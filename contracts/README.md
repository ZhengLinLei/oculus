# Oculus HTTP contract, version 1

The endpoint passed to `new Oculus(endpoint)` is a base URL, such as `https://example.com/analytics/oculus`. The SDK appends the routes below. Use the same origin when possible. A cross-origin server needs to allow the integrating origin, `GET`, `POST`, and the JSON content type in its CORS policy. The SDK sends same-origin browser credentials. Authorize history against the current caller on an integrating server. The visitor ID is a lookup key, not a credential.

Canonical TypeScript types live in [index.ts](index.ts). All timestamps are Unix milliseconds. Identifiers for visitors, sessions, views and events are UUIDs. Page and target labels match `[a-zA-Z0-9._:/-]{1,80}`. Target kinds are `section`, `img`, `btn`, `header`, `a`, `tag` and `form`.

## POST {endpoint}/events

Content type is `application/json`. A batch contains 1–40 events belonging to one visitor and one session. Store events idempotently by `(visitorId, sessionId, event.id)`. Validate the complete batch before accepting it. Every event includes `id`, `time`, `page`, `pageViewId` and `kind`. If resolved, `target` has `kind` and `id` fields, and `source: "auto"` when the SDK derived the ID for an unannotated element (`autoCapture`). The same applies to `click.control`. Coordinate-bearing events can include `section: { id, x, y }` for the nearest annotated section. The position is normalized to the section's current border box and rounded to three decimal places. Both coordinates are in the range [0, 1].

```json
{
  "version": 1,
  "visitorId": "989b8248-f73d-436d-92ab-d2b8502d6c6d",
  "sessionId": "0bc9de63-9407-4e42-9dc8-7637bc948dce",
  "events": [{
    "kind": "hover_without_click",
    "id": "de2cff45-35e4-492c-ac97-aa3454b97ed1",
    "time": 1780000000000,
    "page": "product-detail",
    "pageViewId": "1de91d46-21ef-4ad2-9fd8-86f91698e183",
    "target": { "kind": "btn", "id": "add-to-cart" },
    "durationMs": 1100
  }]
}
```

Return HTTP 200 with `{"version":1,"accepted":1}`, where `accepted` counts newly stored events. On errors return a non-2xx status and `{"error":"Short description"}`. The SDK flushes every five seconds and attempts a keepalive flush when the page is hidden. Delivery is best effort. The in-memory queue is capped at 25 batches, and failed requests leave events available for retry on the next flush while capture is active. A 4xx response other than 408 or 429 is treated as permanent. The SDK splits that request until it isolates the refused event, then drops that event, so one invalid event cannot block the queue.

`@zhenglinlei/oculus/contracts` exports `validBatch(batch, registry)` and `validEvent(event, registry)`, the validation the reference receiver uses, together with `isUuid`, `isLabel` and `isSamplingRate`. Registries are checked with `validBusinessEvent(registry, name, values)`; `exampleRegistry` is a sample. Constants: `VERSION` (1), `MAX_BATCH` (40), `MAX_REPLAY_BLOCKS` (60), `targetKinds`, `moodNames` (`frustrated`, `confused`, `lost`), `fastKinds` (`shake`, `orbit`, `rage`, `disabled`) and the `telemetryLabel` pattern.

| Event | Extra fields | Meaning |
| --- | --- | --- |
| `page_view` | optional `viewport: { width, height }` | Recording started, the application reported a route change, or the document was restored from the back/forward cache. Viewport dimensions are in CSS pixels. |
| `pointer` | `x`, `y`, `width`, `height`, `pointer`, `speed` | Primary pointer movement sampled at up to 20 Hz. Speed uses CSS pixels per second and resets to zero after gaps longer than 500 ms. |
| `pointer_down`, `pointer_up`, `pointer_cancel` | `x`, `y`, `width`, `height`, `pointer` | Primary pointer press, release or browser cancellation. |
| `click` | `x`, `y`, `width`, `height`, `pointer`, optional `activation`, optional `control` | DOM activation. The control identifies the nearest annotated button or link even when a nested child is the event target. Current SDKs mark pointer clicks and taps as `pointer`, and activations without a pointer click count as `other`. Older batches may omit `activation`. |
| `page_visible` | `durationMs` | An interval with the document visible. |
| `section_visible` | `durationMs` | An interval with the document visible and at least 25% of the section in the viewport. Overlapping sections can accrue time concurrently. |
| `hover` | `durationMs` | A completed hover over an annotated element. |
| `pointer_pause` | `durationMs` | A mouse/pen pointer reached 1,200 ms without movement. Duration is measured when the threshold fires. |
| `pointer_pause_outcome` | `clicked` | A completed mouse/pen pause observation for an annotated button or link. `true` means a pointer click on that target within 2,000 ms of the pause threshold. `false` means the window expired or the pointer went to another target first. Interrupted observations can be omitted. |
| `hover_without_click` | `durationMs` | At least 800 ms over an annotated button or link, followed by leaving the hover without clicking it. |
| `rapid_reversal` | `reversals` | Three direction changes greater than 90° within 600 ms, with sampled speeds on each side of the change of at least 500 CSS px/s. |
| `scroll` | `depth` | Vertical progress through the scrollable document, from 0 to 1. |
| `copy`, `paste` | — | Clipboard action type. |
| `open` | — | Activation of an annotated link, or an app-reported open such as an image modal. |
| `gesture` | `gesture`, `durationMs` | Completed touch gesture. `gesture` is `{ kind: "swipe", direction, distance }`, `{ kind: "long_press" }`, or `{ kind: "pinch", scale }`. Directions are left, right, up or down. Distance is CSS pixels and scale is the greatest observed change as a ratio to initial spacing. |
| `form_start` | — | First edit of an annotated form in the current attempt. The target kind is `form`. |
| `form_submit` | — | Submit event for an annotated form. Server success is application-reported. |
| `form_abandon` | — | The document or SPA view was left with an edited annotated form that had no submit event. |
| `account_created` | — | Application-reported completion of signup. |

Position fields use viewport-relative CSS pixels. `width` and `height` are viewport dimensions at capture. `pointer` is `mouse`, `pen`, `touch` or `unknown`.

## GET {endpoint}/sessions?visitorId={uuid}&cursor={opaque}

Returns up to 20 summaries per page, most recently created first. Omit `cursor` on the first request. For more results send the prior response's `nextCursor`. Return an empty array and `nextCursor: null` if no history exists for the visitor. Each summary counts distinct accepted events and reports the earliest and latest event times.

```json
{
  "version": 1,
  "visitorId": "989b8248-f73d-436d-92ab-d2b8502d6c6d",
  "sessions": [{
    "sessionId": "0bc9de63-9407-4e42-9dc8-7637bc948dce",
    "firstSeen": 1779999998900,
    "lastSeen": 1780000000000,
    "eventCount": 17
  }],
  "nextCursor": null
}
```

## Optional capture extensions

These additive fields and event kinds use the existing version 1 envelope. Receivers advertise compatibility with `GET {endpoint}/version`, which returns `{"versions":[1],"maxBatch":40,"kinds":[...]}`. `kinds` lists every event kind the receiver validates (`eventKinds` from `contracts/index.ts`). The SDK sends only those kinds. When a receiver answers without `kinds`, the SDK falls back to the original version 1 set (`baselineKinds`). It drops later kinds and strips later fields (`legacyEvent`), so an older receiver keeps accepting batches instead of rejecting them. Older batches can omit optional fields.

The answer may also include `mood`: `{ "model": "<label>", "weights": { "<mood>": { "<term>": <0..10> } } }`. `validMoodModel` checks it. It sets the weights of the SDK's mood classifier, and they win over the page's (see [weights](../docs/mood-recognition.md#weights-page-and-server)). Receivers that leave it out keep the page's weights.

| Event or field | Wire fields and constraints |
| --- | --- |
| `business` | `name`, `properties`. The client and receiver validate the same registry. Up to 16 enum, boolean or bounded numeric properties. Numeric units are declared in the registry. |
| `lifecycle` | `state` is `visible`, `hidden`, `restored` or `leave` (pagehide). `visible` and `restored` may carry integer `awayMs`, the time since the page was hidden or left. |
| `page_view.navigation` | Optional on the first view of a document: `navigate`, `reload`, `back_forward` or `prerender`. |
| `viewport_change` | `width`, `height` in CSS pixels and `orientation` as `portrait` or `landscape`. |
| `focus` | Required annotated target. `input` is `keyboard`, `pointer` or `unknown`. |
| `component` | Required annotated target and `state` of `open` or `closed`. |
| `action_result` | `name`, `outcome` of `success` or `error`, and integer `durationMs`. |
| `performance` | `name` of `FCP`, `LCP` or `CLS`. `value` uses milliseconds for paint timing and a unitless score for layout shift. Updates are observations available from the browser, which can arrive more than once per document. |
| `frontend_error` | `source` of `script` or `promise`. |
| `mood` | A recognized behavioural state started. `mood` is `frustrated`, `confused` or `lost`. `score` is in [0, 1] with two decimals. `trigger` is an optional fast signal: `shake`, `orbit`, `rage`, `disabled` or `error`. Optional `input` is `pointer`, `touch` or `keyboard`, the kind of input at the time. Optional `model` is a label for the weights that produced it (`default`, the page's label or the receiver's model). The optional target is the annotated element at that spot. Opt-in and consent-gated; see [mood recognition](../docs/mood-recognition.md). |
| `mood_end` | The state ended, changed, or the page view ended. `mood` as above and integer `durationMs`. |
| Detailed `gesture` | Optional swipe `speed`, `pathLength` and `reversals`. A `drag` carries `distance`, `pathLength` and `reversals`. A `rotate` carries signed `degrees`; a `pinch` may include signed `rotation`. Distances are CSS pixels, speeds are CSS pixels per second. |
| `pointer.sampleRate` | Optional inclusion probability greater than zero and at most one. Consumers may weight samples by `1 / sampleRate`. |

For protected project APIs, see the [backend guide](../docs/backend.md).

## Derived signal events

Additive kinds in the version 1 envelope (see [derived signals](../docs/sdk-reference.md#derived-signals) for when the SDK sends them). Point events carry the usual `x`, `y`, `width`, `height`, `pointer` and optional `section`.

| Event | Fields |
| --- | --- |
| `idle` | Integer `durationMs`: time without input while the page was visible. |
| `dead_click`, `error_click` | Point fields and the clicked target, if resolved. |
| `click_intent` | Required `btn` or `a` target, `probability` in [0, 1] (the SDK reports from 0.5), `clicked` boolean, integer `leadMs` (0 when not clicked). Optional `clickedOther` (another control was clicked first; never with `clicked: true`), and `accuracy` and `adjusted` in [0, 1]: the visitor's prediction record before this one and the probability fitted to it. |
| `form_field` | Required `form` target, `field` label, integer `durationMs` and `corrections`, `invalid` and `filled` booleans. |
| `form_abandon.field` | Optional: the last edited field. |
| `rage_tap` | Point fields with `pointer: "touch"` and integer `taps` (3 or more). |
| `tap_miss` | Point fields with `pointer: "touch"`, the nearby `btn` or `a` as `control`, and integer `distance` in CSS pixels. |
| `zoom` | `scale`, the visual viewport scale after the pinch, greater than 0 and at most 20. |
| `help` | `state` of `shown`, `accepted`, `dismissed` or `held_out` (a trigger in the control group: nothing was shown), and `trigger`: a mood (`frustrated`, `confused`, `lost`) or a fast signal (`shake`, `orbit`, `rage`, `disabled`, `error`). Optional target. |
| `help_outcome` | `trigger` as above, `offer` (`accepted`, `dismissed`, `ignored`, `held_out`), `outcome` (`progressed`, `stuck`, `left`, `timeout`) and integer `durationMs` from the trigger. Optional target. |

## Keyboard, touch and delivery metadata

- `focus.direction` can be `forward` or `backward` for nearby keyboard tab navigation.
- `click.keyboard` may be `true` for an `other` activation associated with a recent matching keyboard action. `click.interactive` may indicate whether a touch activation was on an annotated control or recognized interactive element.
- `performance.name` can also be `INP` when the integrator supplies an interaction latency in milliseconds.
- `delivery_health.dropped` is a positive integer reporting queue-overflow events after the SDK successfully delivers its backlog. This does not count events that never reach a reporting cycle.

- `sessionRate` may be present on captured events and gives the inclusion probability for the session. Heatmaps use the inverse product of the session and pointer inclusion probabilities when both are supplied.

## Page replay events

Opt-in page replay uses the existing version 1 envelope. A receiver must understand these events before capture is enabled.

| Event | Fields |
| --- | --- |
| `replay_layout` | `layout` with integer viewport `width` and `height`, integer `scrollX` and `scrollY`, a `background` color and up to 60 `blocks`. Each block has integer CSS pixel `x`, `y`, `width` and `height`, `background`, `foreground`, `border`, integer `fontSize`, optional static `label` of up to 100 characters and optional `fixed: true`. Colors are RGB/RGBA, hexadecimal or transparent. Normal blocks are relative to the document and fixed ones are relative to the viewport. |
| `replay_scroll` | Integer document scroll offsets `x`, `y` in CSS pixels. |

Replay combines these records with the existing pointer and action events in the same `pageViewId`.

## DOM replay events

Opt-in DOM replay (`domReplay`) records a sanitized DOM copy. Constants: `MAX_DOM_NODES` (1,000 nodes or styles per event), `MAX_DOM_MUTATIONS` (500), `MAX_DOM_PARTS` (64), `MAX_DOM_TEXT` (16,384 characters per text node or style text), `MAX_DOM_ATTRIBUTES` (64 per element), `MAX_DOM_ATTRIBUTE_LENGTH` (4,096) and `MAX_DOM_VALUE_LENGTH` (1,024). `validDomNode`, `validDomMutation`, `safeDomTag`, `safeDomAttribute`, `safeDomStyle` and `safeDomValue` are exported for receivers that store or render nodes separately.

| Event | Fields |
| --- | --- |
| `dom_snapshot` | `snapshot` (UUID shared by all parts), integer `part` and `parts` (1–64), optional `nodes` and `styles`. Part 0 adds `viewport: { width, height }`, `scroll: { x, y }`, `origin` (an HTTP(S) origin), optional `html` attributes and `truncated: true` when the size budget cut the snapshot. |
| `dom_mutations` | `snapshot` and 1–500 `mutations`, applied in order. |

A node is `{ id, parent, tag, attrs?, value?, checked? }` (element), `{ id, parent, text }` (text) or `{ id, parent, tag, placeholder, width, height, attrs? }` where `placeholder` is `excluded`, `frame`, `media` or `image`. IDs are positive integers; `parent` 0 is the replay root. Nodes come in document order, each after its parent. `value` contains only `*`. A style is `{ href }` (absolute HTTP(S) URL) or `{ text }`.

Mutations: `{ op: "add", nodes, next? }` inserts `nodes[0]` before node `next` (or appends) and the rest under their parents; `{ op: "remove", id }`; `{ op: "attr", id, name, value }` (`null` removes); `{ op: "text", id, text }`; `{ op: "value", id, value, checked? }`; `{ op: "scroll", id, x, y }`; `{ op: "style", styles }`.

Validation refuses anything executable: tags `script`, `noscript`, `iframe`, `frame`, `frameset`, `object`, `embed`, `applet`, `base`, `meta`, `link`, `style`, `template`, `portal`, `param`, `title`, `head` and `html`; attributes starting with `on`, and `srcdoc`, `value`, `srcset`, `formaction`, `action`, `http-equiv`, `ping`, `nonce`, `integrity`; any string containing `javascript:`, `vbscript:`, `data:text/html` (ignoring case, whitespace and control characters) or `<script`/`</style`; URL attributes other than absolute HTTP(S) URLs or `#fragment`; CSS with `expression(`, `-moz-binding`, `behavior:` or `@import`, also after decoding CSS escapes. Render recorded text only with DOM text APIs. Render labels as text and use the schema's bounded geometry and color fields. The SDK splits large batches so replay layout events and regular telemetry can share the ingest endpoint.
