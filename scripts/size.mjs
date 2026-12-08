// Reports the minified and gzipped size of each browser bundle, and the source files that weigh most in the
// core. `--budget` fails when a bundle grows past its budget (gzipped bytes), for CI.
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const budgets = { 'oculus.min.js': 36_000, 'oculus-lite.min.js': 26_500, 'oculus-debug.js': 10_000, 'oculus-help.js': 3_600 };
const kb = bytes => (bytes / 1024).toFixed(1) + ' KB';

let failed = false;
console.log('bundle'.padEnd(22), 'minified'.padStart(10), 'gzip'.padStart(10), 'budget'.padStart(10));
for (const [name, budget] of Object.entries(budgets)) {
  let bytes;
  try {
    bytes = await readFile(new URL('../dist/' + name, import.meta.url));
  } catch {
    console.log(name.padEnd(22), 'missing: run npm run build');
    failed = true;
    continue;
  }
  const gzip = gzipSync(bytes, { level: 9 }).length;
  const over = gzip > budget;
  failed ||= over;
  console.log(name.padEnd(22), kb(bytes.length).padStart(10), kb(gzip).padStart(10), kb(budget).padStart(10), over ? 'OVER' : '');
}

const result = await build({
  absWorkingDir: root, entryPoints: ['src/bundle.ts'], bundle: true, write: false, minify: true, format: 'iife',
  target: 'es2022', metafile: true, logLevel: 'silent'
});
const inputs = Object.values(result.metafile.outputs)[0].inputs;
const rows = Object.entries(inputs).map(([file, { bytesInOutput }]) => [file, bytesInOutput]).sort((a, b) => b[1] - a[1]);
console.log('\nLargest sources in the full core (minified, before gzip):');
for (const [file, bytes] of rows.slice(0, 15)) console.log(kb(bytes).padStart(10), file);

if (process.argv.includes('--budget') && failed) {
  console.error('\nA bundle is over its gzip budget.');
  process.exit(1);
}
