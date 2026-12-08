# Mood recognition

Oculus can recognize a few **behavioural states** from how a visitor moves, presses, scrolls and types: `frustrated`, `confused`, `lost` and `away`. The engine is a transparent set of heuristics written for Oculus. It ships no trained model and loads nothing from a third party. Each reading includes the named measures that produced it.

These are descriptions of observed behaviour. They are not emotions, and they are not evidence about a person. Use them to find interface problems: a disabled pay button that people keep pressing, or a form section people circle around. Do not use them to make decisions about individuals.

## Concepts

| State | Typical evidence |
| --- | --- |
| `frustrated` | Presses on disabled controls. Rapid repeated presses on one spot or on nothing. Near misses next to a control. Pointer shaking. Deleting and retyping in a field after it was invalid. Clicks with no visible effect (dead clicks), a click followed by a frontend error, rage taps and taps that just missed a control. The same activation key (Enter or Space) on one control again and again. |
| `confused` | Circling (orbiting) a spot. Hovering a control for a long time without pressing it. Slowing down and turning back. Pinch-zooming in to read. Backing out with Escape. Tabbing forward and back. |
| `lost` | Returning to the same resting places without pressing. Back-and-forth scrolling. Opening section after section (accordions, disclosures) without completing anything. Coming back by Tab to a control already passed without activating anything. A long time without progress makes these searching signals count more. A long pause alone, such as reading, is not lost. |
| `away` | A rule, not a score: the tab is hidden, the pointer has left the window, or nothing has moved for 10–20 s. `away` never raises `reaction`. |

The engine evaluates every 250 ms (`stepMs`) over an 8 s sliding window (`windowMs`). Recent observations weigh more than older ones, so evidence fades within seconds once behaviour calms down.

- **Class strengths** (L, C, F) are saturating weighted sums of named features. See `defaultMoodClassifier` in [src/mood.ts](../src/mood.ts).
- **Fast signals** (`fast`, 0..1, with `fastKind`) react within a few hundred milliseconds: `disabled` (presses on a disabled control within 1.5 s), `rage` (four or more presses on one spot within 1.2 s; a triple-click to select text stays below this), `shake` (direction reversals at speed within 1 s) and `orbit` (consistent winding of at least ¾ turn within 3 s, in a bounded area, without a press). `rage` also covers a rage tap and four or more presses of Enter or Space on one control within 1.2 s, and `error` fires when a click is followed by a frontend error within a second (0.55, more for repeats within 3 s). All but `orbit` raise `frustrated`; `orbit` raises `confused`.
- **Score.** Each state's score is the larger of its class strength and its fast signals. `score` is the dominant state's score.
- **Mood.** A state is recognized at 0.5. A different state takes over when it is clearly stronger. Once the score falls below 0.4, the state holds for 1 s before it clears. `away` takes precedence once its rule reaches 0.65.
- **Reaction** (`reaction`, 0..1) is a smoothed value suitable for a CSS variable. It starts to rise at a score of 0.30 (`MOOD_REACTION_START`) and is full at the 0.65 alert line (`MOOD_ALERT`). It rises within about 0.1 s and holds for about 1 s once calm, then decays over about 3 s. It is 0 while away or hidden, and it only follows the states in `reactTo`.
- **Input.** Each reading has `input`: the latest kind of input (`pointer`, `touch` or `keyboard`). Keyboard input is focus moved by Tab and the activation and Escape keys; typing does not change it.
- **Pace baseline.** The engine keeps a slow moving average of the visitor's pointer speed, which `paceRatio` compares against. The reader stores it in `localStorage` under `baselineKey`. Set `baselineKey: null` to keep it in memory only.
- **Personal resting levels.** Some people always fidget, open sections at random or circle the pointer while reading. While the visitor is active, the engine slowly learns the resting level of each model (`frustrated`, `confused`, `lost`): halfway in about 10 minutes of activity, capped at 0.3. It then measures scores above that level: `(score − rest) ÷ (1 − rest)`. Strong evidence still reaches the alert threshold, and fast signals (shake, orbit, rage, disabled, error) are not affected. The level is stored with the pace baseline as `{"speed":600,"resting":{...}}`. `reader.baseline()` reads it, `reader.resetBaseline()` forgets it, and the tracker's `reset()` clears it. Pass `personalize: false` to turn learning off; a stored level then still applies.

## API

```ts
import { createMoodReader } from '@zhenglinlei/oculus';

const reader = createMoodReader({
  scope: document.querySelector('#checkout')!,   // default: document
  reactTo: ['frustrated', 'confused'],            // default: frustrated, confused, lost
  onReading: reading => {
    if (reading.mood === 'frustrated' && reading.target?.disabled) showWhyDisabled(reading.target);
  }
});
reader.start();
// ...
reader.stop();
```

The reader sets the CSS variable `--mood` (the reaction) and the attribute `data-mood` (the current state, removed when there is none) on the scope element. For a document scope, it uses `document.documentElement`. Pass `reflect: false` to read without touching the page, as the [debug addon](debug.md) does.

```css
[data-mood="frustrated"] .help-hint { opacity: var(--mood); }
```

Each `MoodReading` contains `time`, `mood`, `score`, `reaction`, `scores` (`lost`, `confused`, `away`, `frustrated`), `fast`, `fastKind`, `pointer` (client pixels and 0..1 within the scope), `target` (the control last pressed within 2 s or under the pointer: label, tag, disabled, invalid and rectangle) and `features`.

| Feature | Meaning |
| --- | --- |
| `speed`, `paceRatio` | Mean pointer speed over the last second (px/s), and the same relative to the personal baseline. |
| `straightness`, `wiggle`, `jerk` | Displacement ÷ path length, share of sharp turns, and relative change in speed between segments. |
| `shake`, `circling`, `orbit`, `turnBacks`, `hoverMs` | Movement patterns described above. `circling` counts turns. |
| `revisits` | Returns to an earlier resting place after resting somewhere at least 200 px away, without a press there. |
| `pressesSameSpot`, `pressesOnNothing`, `disabledPresses`, `nearMisses`, `sectionsOpened` | Press patterns. Counts are recency-weighted. |
| `scrollReversals` | Changes of scroll direction after a leg of at least 80 px. |
| `deletes`, `invalidRetypes` | Deletion keys, and keys typed into a field that is `:invalid` or `aria-invalid`. |
| `msSinceProgress`, `idleMs`, `hidden`, `outside` | Time since the last progress (an enabled, non-disclosure control pressed, a submit, a valid change, or navigation), time since any activity, and the away inputs. |

### Pure engine

`MoodEngine` has no DOM dependency, so it can run in tests, in a worker or over recorded data:

```ts
import { MoodEngine } from '@zhenglinlei/oculus';

const engine = new MoodEngine();
engine.push({ type: 'press', time: 0, x: 450, y: 320, interactive: false,
  target: { label: 'Pay', tag: 'button', disabled: true, invalid: false, rect: { x: 400, y: 300, width: 120, height: 40 } } });
const reading = engine.evaluate(250);
```

Observations are `move` (optionally with the control under the pointer as `target`), `press`, `scroll` (`dy`), `key` (`deletion`, `invalidField`), `progress`, `visibility`, `leave` and `enter`.

## Mood lab

The demo includes a visual test bench at `/mood` (`npm run demo`, then open http://127.0.0.1:4173/mood). Its stage is a sample checkout with an order list, an FAQ, validated fields, a terms checkbox and a **Pay $97.54** button that stays disabled until the terms are accepted.

- **Overlay.** Corner brackets and a crosshair follow the pointer. A chip shows the state and score (`FRUSTRATED-0.95`). Below it are the normalized pointer position (`X.524 Y.453`) and the scores `L` lost, `C` confused, `A` away and `F` frustrated, plus `I`, the reaction. A leader line points to the target with its tag, label and flags (`▸ BUTTON-PAY-$97.54 · DISABLED`). The overlay carries `data-mood-ignore`, so the reader ignores it.
- **UI state.** 1 Neutral, 2 Confused and 3 Frustrated follow the live reading (Auto), or you can pin one with keys 1–3 (0 returns to Auto). The checkout reacts the way an integration might: when confused it dims the disabled Pay button and draws attention to the terms; when frustrated it highlights the checkbox and shows *Accept the terms to enable payment*. Reactions change only colour, opacity and outline, so nothing moves under the pointer.
- **Scenarios.** *Rage-click disabled Pay*, *Shake pointer*, *Circle the button*, *Wander & scroll (lost)* and *Calm checkout* replay scripted traces with real pointer, mouse, click and scroll events and an animated cursor.
- **Side panel.** The live reading, a 30-second chart of the reaction and each score, the feature values the classifier saw, and a log of state transitions.
- **Telemetry.** The *Send readings to Oculus* switch creates `new Oculus('/api', { mood: { scope: stage } })` and grants mood consent, so recognized states appear in the dashboard's Mood section.

Keep the tab visible while testing. A hidden tab is correctly read as `away`, and browsers throttle its timers.

## Telemetry

Mood telemetry is **off by default**. It needs both the constructor option and a separate consent call:

```ts
const tracker = new Oculus('/analytics/oculus', { mood: true }); // or MoodReaderOptions
tracker.start('checkout');
tracker.consent({ mood: true });  // only after the visitor has agreed to this specific processing
tracker.consent({ mood: false }); // withdraw: recognition stops at once
```

When a reported state (`frustrated`, `confused` or `lost`, limited by `reactTo`) starts, the SDK emits a `mood` event with `mood`, `score` (two decimals), an optional `trigger` (the fast signal) and the annotated Oculus target at that spot, if any. When the state ends, changes, or the page view ends, it emits `mood_end` with the same `mood` and `durationMs`. `away` is never reported. The `mood` event also carries `input`, so reports can tell how much of the traffic the reader actually covers. The receiver validates both event kinds. See the [HTTP contract](../contracts/README.md).

### Signals from the rest of the SDK

Inside the tracker, the derived signals of [`clickOutcomes` and `touchSignals`](sdk-reference.md#derived-signals) (`dead_click`, `error_click`, `rage_tap`, `tap_miss`, `zoom`) also feed the mood reader. A standalone reader can take them too: `tracker.onSignal(signal => reader.push({ type: 'signal', signal, time: performance.now() }))`. The [help component](help.md) does this for its own reader.

The demo's `analytics/mood-analytics.js` exports `moodSummary(events)`, which returns totals by state and trigger, the top targets, affected sessions, a daily timeline and `coverage`: for pointer, touch and keyboard, the page views that used that input and the moods recognized there, per 100 views. The reference backend's operations report adds a `frustration_increase` alert when the share of sessions with frustration rises. That alert uses the same minimum audience and alert cooldown as the other alerts.

## Privacy

- Only positions, timings and element facts are read: tag, `disabled`, `aria-disabled`, `:invalid`/`aria-invalid` and an accessible label (`aria-label`, `aria-labelledby`, an associated `<label>`, `title`, a field's `placeholder` or `name`, or a control's own text). Field values and keystroke contents are never read. For keys, only the category is recorded: deletes, Tab (and whether Shift was held), Escape, and Enter or Space on a control. Enter and Space while typing in a text field are not counted.
- The labels and rectangles stay in the browser. Telemetry sends only the state, score, trigger and the integrator's own Oculus annotation.
- Exclude any subtree with `data-mood-ignore` (configurable with `ignoreSelector`). The SDK's `oculus-exclude` and `excludedIds` also apply to reported targets.
- Inferring a visitor's state can be regulated processing. For example, emotion recognition is restricted in some workplace and education settings under the EU AI Act. The consent step is separate for that reason. Describe the processing in your privacy notice, keep it optional, and do not use it to profile individuals.
- `start()` does nothing when the browser sends Global Privacy Control. Set `honorGlobalPrivacyControl: false` only if you have another lawful basis.

## Weights: page and server

The built-in classifier is a weighted sum per mood, and its weights are data: one number per evidence term, plus a `scale` that multiplies the mood's whole sum. The terms are listed in `moodWeightTerms` (`@zhenglinlei/oculus/contracts`), and the built-in values are in `DEFAULT_MOOD_WEIGHTS`. Mood is always computed in the browser. Only the weights can come from elsewhere, in this order of priority:

1. **The server.** The receiver can add a model to its `GET {endpoint}/version` answer: `"mood": { "model": "labels-v2", "weights": { "frustrated": { "scale": 0.8 } } }`. It wins over the page, term by term, so the server can retune recognition as it analyses behaviour without a new deploy.
2. **The page.** `new Oculus(endpoint, { mood: { weights, model } })`, or `createMoodReader({ weights, model })`. `model` is the label to report, default `custom`.
3. **The built-in defaults** for every term neither sets.

```ts
const oculus = new Oculus('/analytics/oculus', {
  mood: { weights: { frustrated: { deadClicks: 0.6 }, lost: { scale: 0.9 } }, model: 'shop-2026-12' }
});
```

Weights are partial: terms left out keep the lower-priority value. Each value must be a finite number from 0 to 10, and only known moods and terms are accepted. An invalid layer is ignored as a whole and the next one applies, so a bad server model cannot break recognition. A `scale` of 0 turns a model off; fast signals still apply.

How it reaches the browser:

- When mood is enabled, the tracker asks `GET /version` as soon as it starts, before the first batch. It keeps the answer for the tab and asks again in the background after 30 minutes, so a retuned model reaches long-lived tabs. `negotiate: false` turns the request off, and the page weights then apply.
- Every `mood` event carries `model`: `default`, the page's label, or the server's. Reports can then compare models, and evaluate a new one before keeping it.
- `oculus.moodModel()` returns the server's model. `oculus.connectMoodReader(reader)` keeps a standalone reader on it. React `useMood`, Angular `injectMood`, the help component and the debug panel do this already. A reader without a tracker can call `reader.useModel(model)` with the server's answer itself, as the Mood lab does.
- A custom `classifier` function is your own model: it ignores weights and server models, and readings report `custom`.

The reference backend serves a model per project. `PUT /mood-model` (admin) publishes `{ model, weights }`, `DELETE /mood-model` removes it, and `GET /mood-model` (report) reads it. The model is stored in the project folder. The demo server has the same routes under `/api/demo/mood-model`, kept in memory.

## Evaluating against labels

The weights are hand-tuned, so measure them on your own sessions before trusting a threshold:

1. Open a session in the dashboard replay. Under **Label what you see**, pick a state, press **Start at playhead**, seek to where it ends and press **End at playhead**. Label calm stretches too, as `None`. Labels stay in this browser (`localStorage` key `oculus.replay.labels`), and **Download labels (JSON)** exports them.
2. Every labelled page view is evaluated. Time in it that you did not label counts as calm. The table below the replay shows precision and recall per state for each score threshold from 0.50 to 0.95, and marks the best row by F1.
3. To run the same evaluation elsewhere, call `moodEvaluation(events, labels, { thresholds, toleranceMs })` from `analytics/mood-analytics.js`. It is pure and runs in Node. Each label is `{ pageViewId, start, end, mood }` with times in event time. A recognized state counts as correct when a label of the same state covers it, ± `toleranceMs` (default 2 s). The result also has `best` per state and `confusion[recognized][labelled]`.

Only states at or above the recognition threshold are reported as `mood` events, so the sweep can raise the threshold but not lower it below 0.5. Label at least a few dozen stretches of each state before you read the numbers.

From the evaluation to the server: `suggestMoodModel(evaluation, current, { minLabels })` turns each state's best threshold into a stricter `scale`. With score = 1 − e^(−scale × evidence), the factor ln(0.5) ÷ ln(1 − best) makes a score at the best threshold land at 0.5. Other weights of the current model are kept. Under the table, the demo dashboard shows the served model and the suggestion, with buttons to publish it or remove it. New page views use it at once.

Because states below 0.5 are never reported, labels can only make recognition stricter. A state with low recall needs its term weights raised by hand, then a new evaluation.

## Limits

- The weights are hand-tuned and have not been validated against a public labelled dataset; use the evaluation above on your own sessions. Treat scores as relative indicators, and compare them across releases or pages rather than reading them as absolutes.
- Touch input has no hover, so hover-based confusion and pointer-leave rules apply to mouse and pen only. Rage taps, missed taps and zooms make up part of the difference, but only while the tracker runs with `touchSignals`.
- Disabled controls often receive no pointer events. The reader hit-tests the press position with `elementFromPoint`, which can fail under overlays.
- Keyboard users are covered by focus and key signals, which are fewer and weaker than pointer ones. Screen reader browse modes move a virtual cursor without focus or key events reaching the page, so those users still produce almost nothing. Read the coverage table before concluding that any group is fine.
- Personal levels adapt to a person over visits, but they also adapt to a page that is confusing every time. Compare pages with `personalize: false` or in a fresh profile when you evaluate the design itself.
- `lost` needs several seconds of evidence. `frustrated` and `confused` can be recognized within about 0.5 s from fast signals.

## Plugging in an external classifier

Pass `classifier` to replace the built-in class strengths. It receives the `features` record and returns strengths or probabilities from 0 to 1 for `none`, `lost`, `confused` and `frustrated`. Missing classes count as 0. Fast signals, the `away` rule, mood selection and the reaction smoothing still apply. If the classifier throws, the built-in strengths are used for that step.

```ts
import { createMoodReader, defaultMoodClassifier } from '@zhenglinlei/oculus';

const reader = createMoodReader({
  classifier: features => {
    const scores = myModel.predict(features); // e.g. a small logistic regression trained on consented, labelled sessions
    return { ...defaultMoodClassifier(features), lost: scores.lost };
  }
});
```

Train and validate any model on consented, labelled data with a held-out set (see `server/calibration.mjs` for the calibration approach Oculus uses for conversion models). Keep the model small and synchronous, because it runs every `stepMs`.
