// Turns a screen recording into a README GIF with a palette made for that clip:
//   node scripts/gif.mjs tmp/demo.mov docs/assets/demo.gif [--width 900] [--fps 10] [--colors 128]
// Needs ffmpeg. Retina recordings are scaled down; lower --width or --fps if the GIF is too large.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { width: { type: 'string', default: '900' }, fps: { type: 'string', default: '10' }, colors: { type: 'string', default: '128' } }
});
const [input, output] = positionals;
if (!input || !output) {
  console.error('Usage: node scripts/gif.mjs <video> <output.gif> [--width 900] [--fps 10] [--colors 128]');
  process.exit(1);
}
const work = await mkdtemp(join(tmpdir(), 'oculus-gif-'));
const palette = join(work, 'palette.png');
const filters = `fps=${Number(values.fps)},scale=${Number(values.width)}:-1:flags=lanczos`;
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', input, '-vf', `${filters},palettegen=max_colors=${Number(values.colors)}:stats_mode=diff`, palette]);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', input, '-i', palette, '-lavfi',
  `${filters} [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`, output]);
await rm(work, { recursive: true, force: true });
console.log(`${output}: ${((await stat(output)).size / 1024 / 1024).toFixed(1)} MB`);
