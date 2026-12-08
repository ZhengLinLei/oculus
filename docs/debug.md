# Debug addon

`@zhenglinlei/oculus/debug` is a developer tool you add to a page while you integrate Oculus. It is a separate file, so it never ships in your production bundle by accident, and it sends nothing anywhere.

It adds:

- **a panel** with three tabs:
  - **Overview**: recording state (including Global Privacy Control blocks), mood consent and the live mood, page label, visitor and session IDs, endpoint, pending events, batches and events sent, and enabled features;
  - **Annotations**: `inspectAnnotations()` findings (invalid, duplicate, outside a section) and the duplicate IDs auto-capture would derive. Click a finding to scroll to the element and outline it;
  - **Payloads**: every outgoing batch as JSON, as it is sent;
- **the debug view**, an overlay over the page (see [verification](verification.md#debug-view)): live mood, cursor trail and velocity, predicted position and stopping point, click probability for the controls near the cursor, prediction accuracy and technical data.

## Isolation

Everything renders inside one `<oculus-debug>` element with an open shadow root. The addon's styles live in that shadow root, start from `all: initial` and use their own palette, so:

- your page's CSS cannot restyle the panel, and the panel's CSS cannot touch your page;
- the host carries `oculus-exclude` and `data-mood-ignore`, so clicks, keys and pointer movement inside the panel are not captured, not replayed and not read as mood;
- its mood reader runs with `reflect: false`, so it never writes `data-mood` or `--mood` on your page.

## Script tag

Load it after `oculus.js` (or `oculus.min.js`); it reads `window.OculusSDK` and defines `window.OculusDebug`.

```html
<script src="/vendor/oculus.min.js"></script>
<script src="/vendor/oculus-debug.js"></script>
<script>
  const oculus = new Oculus('/analytics/oculus');
  OculusDebug.attachDebug({ oculus });
</script>
```

Without a call, the script attaches itself only when the page was opened with `?oculus_debug=1` in this tab (kept in sessionStorage until `?oculus_debug=0`). That lets you include the file on a staging site and turn it on per tab. It then inspects the most recently created tracker, `Oculus.latest()`.

## Modules

```js
import { Oculus } from '@zhenglinlei/oculus';

if (import.meta.env.DEV) {
  const { attachDebug } = await import('@zhenglinlei/oculus/debug');
  attachDebug({ oculus });
}
```

`dist/debug.mjs` imports the core from `./oculus.mjs`, so it shares the tracker module with your app.

## API

`attachDebug(options?)` adds the tools and returns a handle. Calling it again replaces the earlier tools.

| Option | Default | Meaning |
| --- | --- | --- |
| `oculus` | `Oculus.latest()` | The tracker to inspect. Without it the addon looks up the latest tracker on every refresh, so it may be attached before the tracker exists. |
| `launcher` | `true` | Show the floating **Oculus debug** button while the panel is closed. |
| `hotkey` | `true` | <kbd>Shift</kbd>+<kbd>D</kbd> toggles the debug view (ignored while typing in a field). |
| `info` | none | `() => Record<string, string>`: extra Overview rows, for example how your consent banner stored its choice. |
| `actions` | none | `{ label, run }[]`: extra Overview buttons, for example **Open cookie settings**. |
| `storageKey` | `'oculus.debug.v1'` | sessionStorage key that keeps the panel, tab and view state across reloads; `null` keeps nothing. |

| Handle | |
| --- | --- |
| `open()`, `close()` | Show or hide the panel. <kbd>Esc</kbd> also closes it. |
| `setView(on)` | Turn the debug view on or off. |
| `isOpen`, `viewEnabled` | Current state. |
| `destroy()` | Remove everything and stop listening. |

Also exported: `attachedDebug()` (the current handle) and `debugRequested()` (the `?oculus_debug` check). The prediction functions (`kinematics`, `predictPoint`, `clickProbabilities`, `predictionTracker`) live in the core (`@zhenglinlei/oculus`), which also uses them for the `clickIntent` option.

The addon reads the tracker through two core methods you can use directly: `oculus.inspect()` returns its live state, and `oculus.onBatch(listener)` observes each outgoing batch body. See the [SDK reference](sdk-reference.md#methods-and-integration-helpers).

## Click prediction

The predictor is a transparent heuristic, not a trained model. For each control in view it adds weighted factors (pointer inside, dwell time, heading toward it, predicted landing point, braking, proximity) into a score, and a softmax against a "no click" option turns the scores into probabilities. Each real click is scored against the prediction made 300 ms earlier, which the HUD shows as accuracy. With `clickIntent` on, the labels also show the probability fitted to this visitor (`95% → 67% you`) and the HUD's **This visitor** row shows their record: going to the predicted control raises it, going elsewhere lowers it. Tests: `test/intent.test.mjs`.
