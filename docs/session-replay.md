# Page and interaction replay

Oculus can record a simplified page model alongside pointer, scroll and action events. The dashboard renders the saved layout and interaction data as a seekable timeline. Use it to see where users were on a page when they paused, clicked, opened a dialog, scrolled or submitted an annotated form.

## Integrate

When using a script tag, serve the repository build artifact `dist/oculus.js` at a URL you control. The SDK has one browser runtime file. It provides `window.Oculus` for the constructor and `window.OculusSDK` for helpers and contract constants. A package-based app can keep using `import { Oculus } from 'oculus'`.

```html
<script src="/vendor/oculus.js"></script>

<main oculus-replay>
  <section oculus-section="checkout">
    <h1 oculus-replay-text="Checkout">Checkout</h1>
    <button oculus-btn="confirm" oculus-replay-text="Confirm">Confirm</button>
    <div oculus-replay-mask>
      <!-- Account, address and payment details -->
    </div>
  </section>
</main>

<button id="start-capture" type="button">Start recording</button>
<script>
  const recorder = new Oculus('/analytics/oculus', { replay: true });
  document.getElementById('start-capture').onclick = () => recorder.start('checkout');
</script>
```

- Enable `replay: true` only after deciding which pages are suitable for recording. Run `start(pageLabel)` when the user has opted in, `pageView(pageLabel)` after a committed SPA route change and `stop()` when consent ends.
- Put `oculus-replay` on approved areas. The SDK records up to 60 eligible boxes per layout change. Use `oculus-replay-box` on an additional element when its box and color are useful.
- Use `oculus-replay-text` only for static labels explicitly approved for replay. The SDK reads that attribute, not rendered page text. Input values, HTML, external image URLs, clipboard contents and embedded media are omitted.
- Use `oculus-replay-mask` to omit a subtree's layout. Use `oculus-exclude` where the subtree should also be excluded from standard target-level interaction capture. Use these on account details, payment widgets or other private areas. A text mask does not suppress page-level scroll.
- Use `oculus-replay-fixed` for boxes or descendants that should stay attached to the viewport during playback. Page reconstruction approximates layout from bounding boxes, colors and static labels. Video, CSS visual effects, nested scrolling surfaces and activity inside unrelated frames need separate instrumentation.
- Update the receiver to support `replay_layout` and `replay_scroll`. See the [HTTP contract](../contracts/README.md#page-replay-events). Keep access scoped to authorized operators and configure retention for recorded sessions.

## Play a recording

Run `npm run demo`, opt into recording, scroll around the demo, move the cursor and use its controls. In `/dashboard`, choose a session and a page view. **Page reconstruction** shows the recorded boxes, current cursor and scroll offset. **Pointer trajectory** shows the movement path across an empty viewport. If no page layout is available, the replay uses the trajectory.

The slider, **Go to second** input, five-second jump buttons and timestamped action tracks support seeking backwards and forwards. The action readout shows the last observed action at the current position. The dashboard uses the last available layout at that time, so moving back before a dialog was recorded returns to the preceding layout.

Use **Generate synthetic sessions** in `/reports` to explore recordings without collecting interactions from a real visitor.

## Interpret movement and decision signals

The replay reports movement samples at or above 500 CSS px/s, pointer pauses, rapid direction changes, completed pauses that led to a click, long hovers without activation and visible sections with an observed click. Each percentage includes its numerator and denominator. An empty denominator displays a dash.

Rates summarize the recorded page view and visible sampling window. The click-after-pause rate uses completed observations only. Hover and pause signals are designed for mouse and pen. Mobile replay uses touch contacts and scroll. A mood classifier would require separately supplied, consented reference labels and validation. These measurements characterize observed behavior.
