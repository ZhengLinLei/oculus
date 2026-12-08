# React

`@zhenglinlei/oculus/react` wraps the SDK for React 18 and later. It is optional: the core has no React dependency, and a plain [script tag](build.md#script-tag-the-usual-case) works in any site, React or not.

```sh
npm install @zhenglinlei/oculus
```

```tsx
import { OculusProvider, useMood, useOculus } from '@zhenglinlei/oculus/react';

export function App({ route, consent }) {
  return (
    <OculusProvider
      endpoint="/analytics/oculus"
      page={route.label}                // a stable label; a change records an SPA page view
      enabled={consent.analytics}       // capture only after opt-in
      moodConsent={consent.mood}        // separate consent for mood recognition
      options={{ mood: true, focus: true }}
    >
      <Checkout />
    </OculusProvider>
  );
}
```

## `OculusProvider`

| Prop | Meaning |
| --- | --- |
| `endpoint` | Base URL of the ingestion API, as for `new Oculus(endpoint)`. Changing it creates a new tracker. |
| `options` | [SDK options](sdk-reference.md), read once when the tracker is created. |
| `page` | Stable label of the current page or route. The first value starts capture; later values record page views, so you do not need `bindReactRouter` as well. |
| `enabled` | Capture runs only while true. Default `true`; pass the visitor's analytics consent. Setting it to false calls `stop()`. |
| `moodConsent` | Consent for mood recognition. Telemetry also needs `options.mood`. Default `false`. |

The tracker is created after mount, so the provider is safe in server rendering, and it stops on unmount.

## `useOculus()`

Returns the provider's `Oculus` instance, or `null` before mount, during server rendering or outside a provider. Use it for business events and measured actions:

```tsx
const oculus = useOculus();
const pay = async () => {
  const token = oculus?.beginAction('pay', { kind: 'btn', id: 'pay' });
  const ok = await submitPayment();
  if (token) oculus?.finishAction(token, ok ? 'success' : 'error');
};
```

## `useMood(options?)`

Runs an on-device [mood reader](mood-recognition.md) and returns the latest `MoodReading`, or `null` until the first one. The component re-renders only when the state, the fast signal or the reaction (in steps of 0.05) changes. The hook sends nothing; telemetry comes from the provider's `options.mood`.

```tsx
function Checkout() {
  const scope = useRef<HTMLFormElement>(null);
  const reading = useMood({ scope, reactTo: ['frustrated', 'confused'] });
  const blocked = reading?.mood === 'frustrated' && reading.target?.disabled;
  return (
    <form ref={scope} oculus-form="checkout">
      …
      <p className="hint" style={{ opacity: blocked ? reading.reaction : 0 }}>
        Accept the terms to enable payment
      </p>
    </form>
  );
}
```

| Option | Meaning |
| --- | --- |
| `scope` | A ref to the element to observe. Omit it to observe the whole document. |
| `enabled` | Set `false` to pause the reader. |
| `reactTo`, `stepMs`, `windowMs`, `baselineKey`, `ignoreSelector`, `classifier`, `clock` | As for [`createMoodReader`](mood-recognition.md#api). |

The reader also sets `--mood` and `data-mood` on the scope element, so CSS can react without re-rendering.

Keep reactions small and reversible, and never move content under the pointer. Do not show mood-based help to people who have not consented to mood recognition.

## Other frameworks

Use the core directly: create one `Oculus` instance, call `start(label)` after opt-in, `pageView(label)` on route changes and `stop()` on teardown. Angular has its own [bindings](angular.md). `bindVueRouter` and `bindRoutes` cover Vue Router and custom routers ([SDK reference](sdk-reference.md)). `createMoodReader` returns `start()` and `stop()` for any lifecycle.
