# Verification

Run the SDK, contract, reporting, replay and reference backend tests.

```sh
npm ci
npm test
```

The test suite can run with sockets and browsers disabled. It exercises request handlers in-process, uses mocked browser events, and tests persisted data across server restarts. These tests cover scoped access, concurrent replay of a batch, history, gesture recognition, report math and safe CSV export.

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
