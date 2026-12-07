# Help component

`oculus/help` is a ready-to-use callout that offers help when a visitor seems stuck. It watches mood on the device (the same engine as [mood recognition](mood-recognition.md)). When someone looks frustrated or confused, presses a disabled control or rage-clicks, it shows a short tip next to the control they were using. It renders in its own shadow root, so page CSS cannot break it and its CSS does not leak. The only data it reports is what the visitor did with the offer, as `help` events, through your tracker.

```ts
import { Oculus } from 'oculus';
import { attachHelp } from 'oculus/help';

const tracker = new Oculus('/analytics/oculus', { mood: true });
tracker.start('checkout');
tracker.consent({ mood: true }); // after the visitor agrees

const help = attachHelp({
  oculus: tracker,
  tips: {
    'btn/pay': 'Pay unlocks after you tick the terms checkbox above.',
    'form/signup': 'Your alias needs 3–20 letters or numbers.',
    '.coupon-field': 'Codes are case-sensitive.'
  },
  action: { label: 'Contact support', href: '/support' }
});
// help.destroy() removes it again.
```

Without a bundler, load `oculus-help.js` after `oculus.js`. It defines `window.OculusHelp`:

```html
<script src="/vendor/oculus.min.js"></script>
<script src="/vendor/oculus-help.js"></script>
<script>
  OculusHelp.attachHelp({ tips: { 'btn/pay': 'Tick the terms first.' } });
</script>
```

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `oculus` | `Oculus.latest()` | Tracker that receives `help` events and whose mood consent gates the component. |
| `tips` | `{}` | Tips keyed by `kind/id` of an `oculus-*` annotation (`btn/pay`) or by CSS selector. The innermost annotated ancestor is matched first, then selectors in order. |
| `fallback` | a generic offer | Shown when no tip matches. `null` shows nothing without a matching tip. |
| `action` | none | `{ label, href }` opens a link, `{ label, run(context) }` runs your code (open chat, show docs). Without it, "Get help" only closes the callout. |
| `triggers` | `frustrated`, `confused`, `disabled`, `rage` | Signals that may open the callout. `lost` is also accepted. |
| `threshold` | `MOOD_ALERT` (0.65) | Minimum mood score for the mood triggers. |
| `maxPerPage` | 2 | At most this many offers per page load. |
| `cooldownMs` | 30 000 | Quiet time after an offer closes. |
| `requireConsent` | `true` | Only runs while the tracker has mood consent (`inspect().moodConsent`). Set `false` only for purely local use that you have consent for. |
| `scope` | the document | Element to observe. |
| `theme` | dark callout | `{ background, text, accent, font }`. |

The handle has `show(message, element?)` to open the callout from your own trigger, `dismiss()`, `open` and `destroy()`.

## What it reports

Each offer produces `help` events with `state` `shown`, `accepted` or `dismissed`. `trigger` is the mood or fast signal that opened it, and `target` is the annotated element when there is one. Tip text, page text and the mood scores themselves are not sent. If you build your own help UI, report the same events with `tracker.trackHelp(state, trigger, target?)`. The dashboard's **Signals → Help component** card shows offers, acceptances and dismissals per trigger.

## Behaviour and accessibility

- The callout sits next to the element (or bottom-right without one), stays within the viewport and is excluded from capture (`oculus-exclude`, `data-mood-ignore`).
- It does not take focus. Both buttons are keyboard-reachable with a visible focus ring, and Escape closes it while focus is inside.
- Motion is disabled with `prefers-reduced-motion`.
- The reader runs with `reflect: false`, so it does not add mood attributes to the page.

Bundle size: about 2.7 KB gzip on top of the core.
