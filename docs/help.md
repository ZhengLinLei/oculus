# Help component

`@zhenglinlei/oculus/help` is a ready-to-use callout that offers help when a visitor seems stuck. It watches mood on the device (the same engine as [mood recognition](mood-recognition.md)). When someone looks frustrated or confused, presses a disabled control or rage-clicks, it shows a short tip next to the control they were using. It renders in its own shadow root, so page CSS cannot break it and its CSS does not leak. The only data it reports is what the visitor did with the offer, as `help` events, through your tracker.

```ts
import { Oculus } from '@zhenglinlei/oculus';
import { attachHelp } from '@zhenglinlei/oculus/help';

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
| `triggers` | `frustrated`, `confused`, `disabled`, `rage`, `error` | Signals that may open the callout. `lost` is also accepted. `error` is a click followed by a frontend error. |
| `threshold` | `MOOD_ALERT` (0.65) | Minimum mood score for the mood triggers. |
| `maxPerPage` | 2 | At most this many offers per page load. |
| `cooldownMs` | 30 000 | Quiet time after an offer closes. |
| `requireConsent` | `true` | Only runs while the tracker has mood consent (`inspect().moodConsent`). Set `false` only for purely local use that you have consent for. |
| `scope` | the document | Element to observe. |
| `goal` | none | CSS selector for controls whose use means the visitor moved on (e.g. `[oculus-btn="pay"]`). |
| `holdout` | 0 | Share of triggers, up to 0.5, that get no offer and are only measured: the control group. |
| `outcomeMs` | 60 000 | How long to follow each offer before reporting `timeout`. |
| `theme` | dark callout | `{ background, text, accent, font }`. |

The handle has `show(message, element?)` to open the callout from your own trigger, `dismiss()`, `progress()` to say the visitor got where they were going (for example after a confirmed payment), `open` and `destroy()`.

## What it reports

Each offer produces `help` events with `state` `shown`, `accepted` or `dismissed`. `trigger` is the mood or fast signal that opened it, and `target` is the annotated element when there is one. Tip text, page text and the mood scores themselves are not sent. If you build your own help UI, report the same events with `tracker.trackHelp(state, trigger, target?)`. The dashboard's **Signals → Help component** card shows offers, acceptances and dismissals per trigger.

## Does it help?

After each offer the component follows the visitor for `outcomeMs` and reports one `help_outcome`:

| Field | Values |
| --- | --- |
| `offer` | `accepted`, `dismissed`, `ignored` (left open), or `held_out` (the control group: no offer was shown). |
| `outcome` | `progressed`: a form was submitted, the page navigated (SPA), the visitor used the control the offer pointed at once it worked, a `goal` control, or you called `progress()`. `stuck`: a trigger fired again more than 5 s later. `left`: the page was closed or left. `timeout`: none of these within the window. |
| `durationMs` | Time from the trigger to the outcome. |

Comparing accepted with dismissed is not enough: people who accept may be the ones who would have managed anyway. Set `holdout` (for example 0.2) to keep a random control group that sees nothing. The dashboard then compares the progress rate of visitors who were offered help with the held-out group, once that group has at least 10 outcomes. Held-out triggers count towards `maxPerPage` and the cooldown like real offers, so both groups are paced the same.

The SDK also reads its own derived signals (dead and error clicks, rage and missed taps, zoom) into the component's mood reader through `tracker.onSignal`.

## Behaviour and accessibility

- The callout sits next to the element (or bottom-right without one), stays within the viewport and is excluded from capture (`oculus-exclude`, `data-mood-ignore`).
- It does not take focus. Both buttons are keyboard-reachable with a visible focus ring, and Escape closes it while focus is inside.
- Motion is disabled with `prefers-reduced-motion`.
- The reader runs with `reflect: false`, so it does not add mood attributes to the page.

Bundle size: about 2.7 KB gzip on top of the core.
