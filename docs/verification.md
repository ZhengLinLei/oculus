# Verification

Run the SDK, contract, reporting, replay and reference backend tests.

```sh
npm ci
npm run typecheck
npm test
```

The [CI workflow](../.github/workflows/ci.yml) runs both on Node 24 for every push and pull request, then checks the bundle size budget (`npm run size`).

The test suite can run with sockets and browsers disabled. It exercises request handlers in-process, uses mocked browser events, and tests persisted data across server restarts. These tests cover the mood engine against synthetic pointer traces (rage, disabled presses, shaking, circling, lost scrolling, away), mood telemetry and its validation, scoped access, concurrent replay of a batch, history, gesture recognition, report math and safe CSV export.

## Privacy checks

`test/privacy.test.mjs` fills a page with private values: a password, an e-mail, a card number, a note, an excluded section, a masked paragraph, query strings and clipboard text. Each value carries a marker. The test then runs the SDK with autoCapture, DOM replay, layout replay, mood, focus, lifecycle and touch signals, types, pastes, copies, clicks and submits. It fails if any marker appears in a request body or URL.

The same test records which fields each event kind sends and compares them with `test/fixtures/privacy-fields.json`. A new field fails the test until someone accepts it on purpose:

```sh
OCULUS_UPDATE_FIELDS=1 npm test
```

Review the manifest diff in the pull request like any other change to what leaves the browser.

## Mood lab

Run `npm run demo` and open `/mood` to check mood recognition by eye. Each scenario replays a scripted pointer trace on a sample checkout, and the overlay shows the state, scores and target the reader sees. See [mood recognition](mood-recognition.md#mood-lab). Keep the tab visible: a hidden tab is correctly read as `away`.

## Debug view

The demo store loads the [debug addon](debug.md). Open **Oculus debug** and turn on **Debug view** (or press <kbd>Shift</kbd>+<kbd>D</kbd>). On any other page, load `oculus-debug.js` and open it with `?oculus_debug=1`. An overlay, excluded from capture and never sent, shows:

- the live mood reading (state, `L C A F` scores, intensity, reaction and fast signal);
- the cursor trail, velocity vector, predicted position 250 ms ahead and predicted stopping point;
- for the most likely controls, the probability of the next click (for example `BTN.PAY · 94% · DISABLED`) and the factor that drives it (inside, dwell, heading, landing, braking, proximity);
- prediction accuracy, scoring each real click against the prediction made 300 ms earlier;
- the target under the cursor and whether its ID comes from an annotation or auto-capture, plus viewport, scroll depth, recording state, batches, last event kinds and FPS.

The predictor (`src/debug/intent.ts`) is a transparent heuristic over cursor kinematics, tested in `test/intent.test.mjs`. It ships only in the debug addon, never in the core SDK.

## Browser matrix

The [Browser checks workflow](../.github/workflows/browser-checks.yml) runs five scenarios on pull requests or manual dispatch. The browser smoke test uses Playwright. Install it temporarily in an environment that can download browser binaries.

```sh
npm install --no-save --package-lock=false playwright@1.58.2
npx playwright install chromium firefox webkit
npm run demo
```

With the demo running, run `npm run test:browser` in a second terminal. It runs `test/browser-smoke.mjs`, then `test/browser-mood.mjs`. The test visits the capture page, exercises clipboard and signup, checks the resulting API events, loads reports, and tests touch on mobile viewport presets. Browser emulation is separate from verifying actual phones, pens and assistive input devices.

`test/browser-mood.mjs` starts each scenario in a fresh profile, accepts analytics and mood, and checks both the `data-mood` the reader sets and the `mood` events the demo receiver stored:

| Scenario | Expected |
| --- | --- |
| Calm browsing: moving, pausing and scrolling for about 7 s | No mood at all. |
| Five clicks on dead text | `frustrated` within 1.5 s, sent with trigger `rage` and input `pointer`. |
| Shaking the pointer | `frustrated`. |
| Tab and Shift+Tab back and forth | A mood sent with input `keyboard`. |
| Five taps on dead text (Chromium, Pixel 7) | `frustrated` with input `touch`. |

The benchmark then fills a `MoodEngine` with 8 s of 120 Hz pointer input, presses and scrolls, and times 100 evaluations. It fails if the 95th percentile exceeds 8 ms. It also counts long tasks while the pointer moves at display rate. It prints the numbers, for example `{"evaluateMedianMs":0.2,"evaluateP95Ms":0.8,"longTasks":0}` in Chromium on an M-series Mac. Set `OCULUS_BROWSER=firefox` or `webkit` to run it in another engine. The CI workflow runs it in all three on desktop.

## Publish to npm

Set up [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) for the `@zll/oculus` package using the GitHub owner, repository and workflow filename `publish-npm.yml`. Allow direct publication. This requires access to the package on npm. For a new package, complete its initial publication before configuring the trusted publisher.

The package is published as `@zll/oculus` (the unscoped name `oculus` belongs to an unrelated package). The `@zll` scope must exist on npm as your user or organization, and a scoped package's first publication needs `--access public`, which the workflow passes.

Before tagging, give the version's section in `CHANGELOG.md` its release date. `npm run release:check` fails while the section is missing or, on a tag, still marked Unreleased. Then push a Git tag that matches the version in `package.json`, such as `v0.1.0` for version `0.1.0`. The workflow checks the changelog, compiles and tests the package, then publishes with provenance: stable versions to `latest` and prereleases to `next`.
