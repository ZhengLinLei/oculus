import { build } from 'esbuild';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const options = {
  absWorkingDir: root,
  entryPoints: ['src/bundle.ts'],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'OculusSDK',
  target: 'es2022',
  platform: 'browser'
};
const result = await build(options);
const code = result.outputFiles[0].text;
const names = Object.keys(runInNewContext(code + '\nOculusSDK;', {}));
const commonJs = names.map(name => '    exports.' + name + ' = OculusSDK.' + name + ';').join('\n');

await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
await mkdir(new URL('../dist/', import.meta.url));
await cp(new URL('../.oculus-build/', import.meta.url), new URL('../dist/', import.meta.url), {
  recursive: true,
  filter: path => !/\.js$/.test(path)
});
await writeFile(new URL('../dist/package.json', import.meta.url), '{"type":"commonjs"}\n');
await writeFile(new URL('../dist/oculus.js', import.meta.url), `(function () {
${code}
  if (typeof exports === 'object' && typeof module === 'object') {
${commonJs}
  } else {
    globalThis.OculusSDK = OculusSDK;
    globalThis.Oculus = OculusSDK.Oculus;
  }
})();
`);
