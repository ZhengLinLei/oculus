import { build } from 'esbuild';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const base = { absWorkingDir: root, bundle: true, write: false, target: 'es2022', platform: 'browser', legalComments: 'none' };
const text = async options => (await build({ ...base, ...options })).outputFiles[0].text;

// Classic script: an IIFE that defines window.Oculus and window.OculusSDK, and module.exports under CommonJS.
const iife = { entryPoints: ['src/bundle.ts'], format: 'iife', globalName: 'OculusSDK' };
const wrap = code => {
  const names = Object.keys(runInNewContext(code + '\nOculusSDK;', {}));
  const commonJs = names.map(name => 'exports.' + name + '=OculusSDK.' + name + ';').join('');
  return `(function(){${code}
if(typeof exports==='object'&&typeof module==='object'){${commonJs}}else{globalThis.OculusSDK=OculusSDK;globalThis.Oculus=OculusSDK.Oculus;}})();
`;
};
const classic = wrap(await text(iife));
const minified = wrap(await text({ ...iife, minify: true }));
// Lite core: mood recognition and DOM replay are swapped for small stand-ins (src/lite) that warn when their
// option is set. Everything else, including the API, is the same.
const liteModules = {
  name: 'lite-modules',
  setup(build) {
    const swaps = { './capture/mood.js': 'capture-mood.ts', './capture/dom-replay.js': 'capture-dom-replay.ts', './mood.js': 'mood.ts', './mood-reader.js': 'mood-reader.ts' };
    build.onResolve({ filter: /^\.\/(?:capture\/)?(?:mood|mood-reader|dom-replay)\.js$/ }, args =>
      /src[\\/]index\.ts$/.test(args.importer) && swaps[args.path] ? { path: root + 'src/lite/' + swaps[args.path] } : undefined);
  }
};
const lite = wrap(await text({ ...iife, minify: true, plugins: [liteModules] }));
const liteModule = await text({ entryPoints: ['src/bundle.ts'], format: 'esm', plugins: [liteModules] });
// ES module for bundlers and <script type="module">.
const esm = await text({ entryPoints: ['src/bundle.ts'], format: 'esm' });
// Framework bindings import the core ES module next to them, the same file `import '@zhenglinlei/oculus'`
// resolves to, so apps keep one copy of it.
const coreFromPackage = {
  name: 'core-from-package',
  setup(build) {
    build.onResolve({ filter: /^\.\/index\.js$/ }, args =>
      /src[\\/](?:react|angular)\.ts$/.test(args.importer) ? { path: './oculus.mjs', external: true } : undefined);
  }
};
const binding = (entry, external) => text({ entryPoints: [entry], format: 'esm', external, plugins: [coreFromPackage] });
const react = await binding('src/react.ts', ['react']);
const angular = await binding('src/angular.ts', ['@angular/*', 'rxjs']);

// Debug addon. The ES module imports the core like the bindings do; the classic script reads the
// window.OculusSDK that oculus.js defines, so it must load after it.
const coreFromModule = {
  name: 'debug-core-from-module',
  setup(build) {
    build.onResolve({ filter: /^\.\.\/index\.js$/ }, args =>
      /src[\\/](?:debug|help)[\\/]/.test(args.importer) ? { path: './oculus.mjs', external: true } : undefined);
  }
};
const coreFromGlobal = {
  name: 'debug-core-from-global',
  setup(build) {
    build.onResolve({ filter: /^\.\.\/index\.js$/ }, args =>
      /src[\\/](?:debug|help)[\\/]/.test(args.importer) ? { path: 'oculus-global', namespace: 'oculus-global' } : undefined);
    build.onLoad({ filter: /.*/, namespace: 'oculus-global' }, () => ({
      contents: `const SDK = globalThis.OculusSDK;
if (!SDK) throw new Error('This Oculus addon needs oculus.js: load oculus.js first');
export const { Oculus, createMoodReader, inspectAnnotations, inspectAutoTargets, clickProbabilities, kinematics, predictPoint, predictionTracker, MOOD_ALERT } = SDK;`,
      loader: 'js'
    }));
  }
};
const debugModule = await text({ entryPoints: ['src/debug/index.ts'], format: 'esm', plugins: [coreFromModule] });
const debugClassic = await text({ entryPoints: ['src/debug/browser.ts'], format: 'iife', globalName: 'OculusDebug', minify: true, plugins: [coreFromGlobal] });
// Help component: same two shapes as the debug addon.
const helpModule = await text({ entryPoints: ['src/help/index.ts'], format: 'esm', plugins: [coreFromModule] });
const helpClassic = await text({ entryPoints: ['src/help/index.ts'], format: 'iife', globalName: 'OculusHelp', minify: true, plugins: [coreFromGlobal] });

await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
await mkdir(new URL('../dist/', import.meta.url));
await cp(new URL('../.oculus-build/', import.meta.url), new URL('../dist/', import.meta.url), {
  recursive: true,
  filter: path => !/\.js$/.test(path)
});
await writeFile(new URL('../dist/package.json', import.meta.url), '{"type":"commonjs"}\n');
await writeFile(new URL('../dist/oculus.js', import.meta.url), classic);
await writeFile(new URL('../dist/oculus.min.js', import.meta.url), minified);
await writeFile(new URL('../dist/oculus.mjs', import.meta.url), esm);
await writeFile(new URL('../dist/oculus-lite.min.js', import.meta.url), lite);
await writeFile(new URL('../dist/oculus-lite.mjs', import.meta.url), liteModule);
await writeFile(new URL('../dist/react.mjs', import.meta.url), react);
await writeFile(new URL('../dist/angular.mjs', import.meta.url), angular);
await writeFile(new URL('../dist/debug.mjs', import.meta.url), debugModule);
await writeFile(new URL('../dist/oculus-debug.js', import.meta.url), debugClassic);
await writeFile(new URL('../dist/help.mjs', import.meta.url), helpModule);
await writeFile(new URL('../dist/oculus-help.js', import.meta.url), helpClassic);
