// Builds the files attached to a GitHub release into release/ (run after npm run build):
//   the browser scripts, for <script src> straight from the release page
//   oculus-dist-<version>.zip   the whole dist/, including the ES modules, bindings and type declarations
//   <package>-<version>.tgz     the exact npm package
//   SHA256SUMS.txt              checksums of all of them, for Subresource Integrity or verification
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = fileURLToPath(new URL('../release/', import.meta.url));
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const scripts = ['oculus.min.js', 'oculus.js', 'oculus-lite.min.js', 'oculus-debug.js', 'oculus-help.js'];

await rm(out, { recursive: true, force: true });
await mkdir(out);
for (const name of scripts) await copyFile(new URL('../dist/' + name, import.meta.url), out + name);
execFileSync('zip', ['-qr', out + `oculus-dist-${version}.zip`, 'dist'], { cwd: root });
execFileSync('npm', ['pack', '--pack-destination', out, '--silent'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });

const files = (await readdir(out)).sort();
const sums = [];
for (const name of files) {
  const bytes = await readFile(out + name);
  sums.push(createHash('sha256').update(bytes).digest('hex') + '  ' + name);
  const sri = 'sha384-' + createHash('sha384').update(bytes).digest('base64');
  console.log(name.padEnd(30), String(bytes.length).padStart(9), name.endsWith('.js') ? sri : '');
}
await writeFile(out + 'SHA256SUMS.txt', sums.join('\n') + '\n');
