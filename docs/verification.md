# Verification

Run the SDK, contract, reporting, replay and reference backend tests.

```sh
npm ci
npm run typecheck
npm test
```

The [CI workflow](../.github/workflows/ci.yml) runs both on Node 24 for every push and pull request.

The test suite can run with sockets and browsers disabled. It exercises request handlers in-process, uses mocked browser events, and tests persisted data across server restarts. These tests cover the mood engine against synthetic pointer traces (rage, disabled presses, shaking, circling, lost scrolling, away), mood telemetry and its validation, scoped access, concurrent replay of a batch, history, gesture recognition, report math and safe CSV export.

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

With the demo running, run `node test/browser-smoke.mjs` in a second terminal. The test visits the capture page, exercises clipboard and signup, checks the resulting API events, loads reports, and tests touch on mobile viewport presets. Browser emulation is separate from verifying actual phones, pens and assistive input devices.

## Publish to npm

Set up [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) for the `oculus` package using the GitHub owner, repository and workflow filename `publish-npm.yml`. Allow direct publication. This requires access to the package on npm. For a new package, complete its initial publication before configuring the trusted publisher.

Push a Git tag that matches the version in `package.json`, such as `v0.1.0` for version `0.1.0`. The workflow compiles and tests the package before publishing stable versions to `latest` and prereleases to `next`.
