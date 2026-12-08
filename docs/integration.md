# Integration guide

## Integration

Build with `npm run build` and import from the package, or serve the standalone `dist/oculus.min.js` using one script tag. React and Angular apps can use [`@zhenglinlei/oculus/react`](react.md) and [`@zhenglinlei/oculus/angular`](angular.md); see [build and packaging](build.md) for every format. See [page replay and script-tag integration](session-replay.md). Serve pages over HTTPS: identifiers use `crypto.randomUUID` there, and fall back to `crypto.getRandomValues` on plain HTTP and in older Safari.

```ts
import { Oculus } from '@zhenglinlei/oculus';

const oculus = new Oculus('/analytics/oculus');

// Call from your opt-in handler.
oculus.start('product-detail');

// Call after an SPA route change.
oculus.pageView('checkout');

// Call after successful application actions.
oculus.track('account_created', { kind: 'btn', id: 'signup-submit' });
oculus.track('open', { kind: 'img', id: 'product-photo' });

// Call while recording is active.
const history = await oculus.history();
if (history.nextCursor) await oculus.history(history.nextCursor);

// Call when the visitor turns recording off.
oculus.stop();
```

Use stable labels for pages and elements. Oculus walks from the event target to the closest annotated ancestor. An element with more than one supported annotation uses the first match in the order shown below. Coordinates, scroll, page views, and visibility timing can be collected even on pages with no annotations. Section timing requires a section annotation.

```html
<header oculus-header="main-nav">...</header>
<section oculus-section="product-details">
  <img oculus-img="product-photo" src="/product.webp" alt="Product">
  <button oculus-btn="add-to-cart">Add to cart</button>
  <a oculus-a="size-guide" href="/size-guide">Size guide</a>
  <p oculus-tag="availability">In stock</p>
  <form oculus-form="signup">...</form>
</section>
```

The SDK stores a random visitor ID in local storage and a session ID in session storage. Sessions resume in the same tab while telemetry is active, with a new ID after 30 minutes without recorded activity. A fresh tab generally starts a separate session. Clearing storage or using another browser changes the visitor identity. Storage failures fall back to memory for that instance. Page views count repeat page loads and explicit SPA route changes. Multiple sessions under one visitor ID indicate browser-level return activity.

The tracker records clipboard action types and app-supplied event labels. It does not take clipboard contents, form values, DOM text, URL parameters, or account details. Choose labels containing no personal information. Stopping capture discards queued events, while requests already received by the server can remain in its records.

Visible time is time with the document visible. Section time additionally requires at least 25% of the annotated element to intersect the viewport. Pointer and hover patterns are observable interaction signals. They do not measure gaze, emotion, age, gender, physical location, or the probability of a future click. Touch uses Pointer Events for primary contact start, sampled movement, release and cancellation. The SDK also records tap activations and document scroll depth. Try swiping on the demo’s gesture pad and scrolling outside it to exercise both paths. Browsers can cancel a gesture when they take over scrolling and the SDK records that cancellation. The gesture recognizer summarizes two-finger pinches, directional swipes, and long presses when it observes the full gesture. Native browser gestures can cancel delivery. Hover and stationary mouse/pen signals have no direct touch equivalent.

For the click rate, a mouse or pen pause qualifies after 1,200 ms without movement over an annotated button or link. An outcome is a click on the same target within two seconds, or no click by departure or expiry. Page or tab changes, touch takeover, keyboard use and stopping capture can interrupt an observation. Interrupted observations are omitted from the rate.

See the [API contract](../contracts/README.md) for routes, events, and response formats.

