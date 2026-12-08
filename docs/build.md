# Build and packaging

`npm run build` compiles TypeScript (`tsc`) and bundles the SDK with esbuild (`scripts/bundle.mjs`). The browser runtime is one file; pick the format that fits how you load it.

| Output | Size (gzip) | Use it for |
| --- | --- | --- |
| `dist/oculus.min.js` | ~105 KB (~34 KB) | **Production script tag.** Minified classic script. |
| `dist/oculus.js` | ~195 KB (~49 KB) | The same classic script, readable, for development and debugging. Also what `require('@zhenglinlei/oculus')` loads. |
| `dist/oculus.mjs` | ~182 KB (~47 KB) | ES module: `import` in bundlers (Vite, webpack, Next.js, Angular CLI) and `<script type="module">`. Tree-shakable. |
| `dist/oculus-lite.min.js` | ~78 KB (~25 KB) | **Lite core.** The same API without mood recognition and DOM replay. Setting `mood` or `domReplay` logs a warning and records nothing for them; `MoodEngine` and `createMoodReader` throw. Everything else is identical, including pointer replay, heatmaps, click prediction, signals and the help component's error triggers. |
| `dist/oculus-lite.mjs` | ~129 KB (~34 KB) | Lite core as an ES module (`@zhenglinlei/oculus/lite`). |
| `dist/react.mjs` | ~2 KB (<1 KB) | React bindings (`@zhenglinlei/oculus/react`). Imports the core from `./oculus.mjs`, so it adds no second copy. |
| `dist/angular.mjs` | ~4 KB (~1 KB) | Angular bindings (`@zhenglinlei/oculus/angular`). Same approach: no second copy of the core. |
| `dist/oculus-debug.js` | ~25 KB (~10 KB) | [Debug addon](debug.md) as a classic script. Load after `oculus.js`; defines `window.OculusDebug`. Development and staging only. |
| `dist/debug.mjs` | ~35 KB (~11 KB) | Debug addon as an ES module (`@zhenglinlei/oculus/debug`). Imports the core from `./oculus.mjs`. |
| `dist/oculus-help.js` | ~6 KB (~3 KB) | [Help component](help.md) as a classic script. Load after `oculus.js`; defines `window.OculusHelp`. |
| `dist/help.mjs` | ~8 KB (~3 KB) | Help component as an ES module (`@zhenglinlei/oculus/help`). Imports the core from `./oculus.mjs`. |
| `dist/src/*.d.ts`, `dist/contracts/*.d.ts` | | Type declarations. Not loaded at runtime. |
| `dist/package.json` | | Marks `dist/` as CommonJS so `require` of the classic script works. |

Each script is self-contained: no dependencies and no extra chunks. `react`, `@angular/core` and `@angular/router` are optional peer dependencies, used only by `@zhenglinlei/oculus/react` and `@zhenglinlei/oculus/angular`. The debug and help addons are separate files, so pages load them only when you add them.

## Script tag (the usual case)

```html
<script src="/vendor/oculus.min.js"></script>
<script>
  const oculus = new Oculus('/analytics/oculus');
  // after opt-in:
  oculus.start('product-detail');
</script>
```

The classic scripts define `window.Oculus` (the constructor) and `window.OculusSDK` (every export, such as `OculusSDK.createMoodReader`). From a CDN, `unpkg.com/@zhenglinlei/oculus` and `cdn.jsdelivr.net/npm/@zhenglinlei/oculus` serve `oculus.min.js`. As an ES module without a bundler:

```html
<script type="module">
  import { Oculus } from '/vendor/oculus.mjs';
</script>
```

## Package imports

| Import | Resolves to |
| --- | --- |
| `import { Oculus } from '@zhenglinlei/oculus'` | `dist/oculus.mjs` |
| `require('@zhenglinlei/oculus')` | `dist/oculus.js` |
| `import … from '@zhenglinlei/oculus/contracts'` | The same files; contract constants and validators are part of every build. |
| `import … from '@zhenglinlei/oculus/react'` | `dist/react.mjs` (see [React](react.md)) |
| `import … from '@zhenglinlei/oculus/angular'` | `dist/angular.mjs` (see [Angular](angular.md)) |
| `import … from '@zhenglinlei/oculus/debug'` | `dist/debug.mjs` (see [Debug addon](debug.md)) |
| `oculus/debug/browser` | `dist/oculus-debug.js`, the classic debug script. |
| `import … from '@zhenglinlei/oculus/help'` | `dist/help.mjs` (see [Help component](help.md)) |
| `oculus/help/browser` | `dist/oculus-help.js`, the classic help script. |
| `import { Oculus } from '@zhenglinlei/oculus/lite'` | `dist/oculus-lite.mjs`, the lite core. Use one core per page: addons import `@zhenglinlei/oculus`, so pair the lite core with the classic addon scripts, or alias `@zhenglinlei/oculus` to `@zhenglinlei/oculus/lite` in your bundler. |
| `@zhenglinlei/oculus/browser`, `@zhenglinlei/oculus/browser.min`, `@zhenglinlei/oculus/browser.lite` | The classic script files, for tools that copy them into a public folder. |

Exports: `Oculus`, `MoodEngine`, `createMoodReader`, `defaultMoodClassifier`, `MOOD_ALERT`, `MOOD_REACTION_START`, `annotate`, `inspectAnnotations`, `componentAttributes`, `confirmedAction`, `bindRoutes`, `bindReactRouter`, `bindVueRouter`, `bindFrameSession`, `requestFrameSession`, the click predictor (`kinematics`, `predictPoint`, `clickProbabilities`, `predictionTracker`), plus the [contract](../contracts/README.md) constants and validators.

The reference backend (`server/`) and the shared report maths (`analytics/`) are plain ES modules that run from source and are not part of `dist/`.

## Checks

| Command | What it runs |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` over `src/` and `contracts/`, then `analytics/*.js` against its JSDoc (`tsconfig.analytics.json`, `checkJs` without `strict` for now). |
| `npm test` | Build, then every `test/*.test.mjs` with the Node test runner. |
| `npm run demo` | Build, then the demo server on port 4173. |
| `npm run serve` | Build, then the reference backend (`server/start.mjs`). |
| `npm run size` | Minified and gzip size of each browser bundle, the largest sources in the core, and a gzip budget per bundle (`scripts/size.mjs`). Fails when a bundle is over its budget. Run it after `npm run build`. |

The CI workflow (`.github/workflows/ci.yml`) runs typecheck and tests on Node 24 for every push and pull request.
