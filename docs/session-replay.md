# Page and interaction replay

Oculus can record a simplified page model alongside pointer, scroll and action events. The dashboard renders the saved layout and interaction data as a seekable timeline. Use it to see where users were on a page when they paused, clicked, opened a dialog, scrolled or submitted an annotated form.

## Integrate

When using a script tag, serve the repository build artifact `dist/oculus.min.js` (or the readable `dist/oculus.js`) at a URL you control. The SDK has one browser runtime file. It provides `window.Oculus` for the constructor and `window.OculusSDK` for helpers and contract constants. A package-based app can keep using `import { Oculus } from '@zhenglinlei/oculus'`.

```html
<script src="/vendor/oculus.min.js"></script>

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

## DOM replay

`domReplay` is a second, higher-fidelity mode, independent of `replay`. It records a sanitized copy of the page's DOM and its changes, so the dashboard can rebuild the page in a sandboxed frame. It is off by default and should be enabled only on pages approved for recording, after consent.

```ts
const recorder = new Oculus('/analytics/oculus', {
  domReplay: {
    roots: 'body',              // or 'annotated': only [oculus-replay] subtrees
    maskAllText: true,          // default
    images: 'none',             // default; 'same-origin' keeps same-origin image URLs
    styles: true,               // default: same-origin <link> URLs and inline <style> text
    maxSnapshotBytes: 512 * 1024,
    maxMutationBytesPerMinute: 1024 * 1024
  }
});
```

### What is recorded

- One `dom_snapshot` per page view (start, `pageView()`, route change, back/forward restore): every recordable node with a stable numeric ID, the root `<html>` `class`/`lang`/`dir`/`style`/`data-theme`, viewport, scroll and the page origin. It is split into parts of at most 24 KiB and 1,000 nodes.
- `dom_mutations` every 500 ms while the page changes: added subtrees (positioned before a recorded sibling), removed nodes, attribute and text changes, masked form value lengths, element scroll offsets and newly added style sheets.
- Document scroll is recorded as `replay_scroll`, and the cursor and clicks come from the regular pointer events, so `domReplay` reuses the existing timeline.

### Privacy defaults

| Content | Default |
| --- | --- |
| Text nodes | Every non-space character becomes `*` (length and line breaks are kept). Opt an area in with `oculus-replay-unmask` or `data-oculus-unmask`. `data-oculus-mask` / `oculus-replay-mask` inside it masks again and cannot be undone below. `maskAllText: false` records text everywhere except masked areas. |
| Text-bearing attributes | `alt`, `title`, `placeholder`, `aria-label` and similar follow the text mask. `data-*`, `id` and `aria-*` values have e-mail addresses and long digit runs removed. |
| Form fields | Values are never recorded, only `*` of the same length (capped at 1,024), in every area, unmasked included. Password, `cc-*` and one-time-code fields record nothing. `contenteditable` text is always masked. Checkbox and radio state is recorded only in unmasked areas. `select` choices are not recorded. |
| `oculus-exclude` and `excludedIds` | A placeholder of the element's size with its tag and `class`/`style`; nothing inside. |
| Scripts and handlers | `<script>`, `<noscript>`, `<template>`, `<meta>`, `<base>` and inline `on*` attributes are never recorded, nor are `value`, `srcdoc`, `srcset`, `nonce`, `formaction` and form `action`. Attributes containing `javascript:`, `vbscript:` or `data:text/html` (also when hidden with whitespace, controls or CSS escapes) are dropped. |
| URLs | `href` and similar become absolute HTTP(S) URLs without query, fragment or credentials. In-document fragments such as `#icon-cart` are kept. |
| Images | Sized placeholders unless `images: 'same-origin'`, which keeps same-origin URLs without query. Cross-origin images are always placeholders. |
| Frames, canvas, video, audio, embeds | Sized placeholders; their contents are never read. |
| Style sheets | Same-origin `<link rel=stylesheet>` URLs and inline `<style>` rules (read from `cssRules`, so CSS-in-JS is included at snapshot time). Cross-origin style sheets are skipped. `@import` rules become same-origin URLs or are dropped. |

Open shadow roots, closed shadow roots, constructable (`adoptedStyleSheets`) styles, rules inserted with `insertRule` after the snapshot, `<canvas>` drawing and cross-origin frames are not recorded. Pages that depend on them replay with missing pieces.

**Tradeoff: style sheets.** Replay renders with the site's own CSS rather than inlined computed styles, which keeps payloads small but means the player loads same-origin style sheets (and the fonts and images they reference) from the recorded origin when an analyst opens the replay. If those files change or disappear, old recordings render with the current CSS. Inline `<style>` text is stored in the recording itself. Set `styles: false` to record structure only.

### Limits

- Snapshot: `maxSnapshotBytes` (default 512 KiB, at most 1 MiB) of serialized nodes and styles. Past it, the snapshot stops and part 0 carries `truncated: true`; the player says so.
- Mutations: `maxMutationBytesPerMinute` (default 1 MiB). When exceeded, recording pauses and starts over with a fresh snapshot when the minute ends.
- Each event stays below 24 KiB of payload, so every request stays under the SDK's 48 KiB body cap and the reference server's 64 KiB limit; neither limit had to change. Expect a typical page to cost 50–300 KiB per page view plus its changes; set retention accordingly.

### What a receiver must do

Accept and store `dom_snapshot` and `dom_mutations` like any other event (idempotent by event ID), validate them with `validBatch` from `@zhenglinlei/oculus/contracts` (which rejects script-capable tags, `on*` attributes, script URLs, `@import` and legacy CSS expressions), keep them under the same access controls and retention as other replay data, and return all parts of a snapshot together with the page view's events. The player only plays snapshots whose parts are all present.

### Playing DOM recordings

In `/dashboard`, a page view with DOM data offers **DOM replay (masked)**. The player rebuilds the snapshot with DOM APIs (never `innerHTML`) inside an `<iframe sandbox="allow-same-origin">` without `allow-scripts`, whose Content Security Policy blocks scripts, forms and every resource that is not from the recorded origin. It re-checks tags and attributes, applies mutations up to the playhead, rebuilds from the snapshot when seeking backwards, and overlays the cursor and clicks. Without DOM data it falls back to the page layout or the pointer trajectory.

## Play a recording

Run `npm run demo`, opt into recording, scroll around the demo, move the cursor and use its controls. In `/dashboard`, choose a session and a page view. **Page reconstruction** shows the recorded boxes, current cursor and scroll offset. **Pointer trajectory** shows the movement path across an empty viewport. If no page layout is available, the replay uses the trajectory.

The slider, **Go to second** input, five-second jump buttons and timestamped action tracks support seeking backwards and forwards. The action readout shows the last observed action at the current position. The dashboard uses the last available layout at that time, so moving back before a dialog was recorded returns to the preceding layout.

Use **Generate synthetic sessions** in `/reports` to explore recordings without collecting interactions from a real visitor.

## Interpret movement and decision signals

The replay reports movement samples at or above 500 CSS px/s, pointer pauses, rapid direction changes, completed pauses that led to a click, long hovers without activation and visible sections with an observed click. Each percentage includes its numerator and denominator. An empty denominator displays a dash.

Rates summarize the recorded page view and visible sampling window. The click-after-pause rate uses completed observations only. Hover and pause signals are designed for mouse and pen. Mobile replay uses touch contacts and scroll. Behavioural states such as frustration or confusion come from the separate, consent-gated [mood recognition](mood-recognition.md) heuristics, not from replay. Their weights have not been validated against labelled sessions. These measurements characterize observed behavior.
