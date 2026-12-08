import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isLabel } from '@zhenglinlei/oculus/contracts';
import { readJson, writeAtomic } from './core/files.mjs';
import { json, readBody, rejectOversized } from './core/http.mjs';

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const imageTypes = new Map([
  ['image/png', data => data.subarray(0, 8).equals(png)],
  ['image/jpeg', data => data.length >= 4 && data[0] === 255 && data[1] === 216 && data[2] === 255],
  ['image/webp', data => data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP']
]);

export async function sectionReferences(folder) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  return async (request, response, url) => {
    const labels = ['page', 'section', 'release'].map(key => url.searchParams.get(key));
    if (!labels.every(label => isLabel(label))) {
      return json(response, 400, { error: 'Supply valid page, section and release labels' });
    }
    const key = createHash('sha256').update(JSON.stringify(labels)).digest('hex');
    const path = join(folder, key + '.json');
    if (request.method === 'GET') {
      const reference = await readJson(path);
      if (!reference) return json(response, 404, { error: 'Reference screenshot not found' });
      response.writeHead(200, {
        'Content-Type': reference.type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'
      });
      return response.end(Buffer.from(reference.data, 'base64'));
    }

    const type = request.headers?.['content-type'];
    const valid = imageTypes.get(type);
    if (!valid) return json(response, 415, { error: 'Upload a PNG, JPEG or WebP screenshot' });
    const body = await readBody(request, MAX_IMAGE_BYTES);
    if (body === null) return rejectOversized(request, response, 'Screenshot exceeds 4 MiB');
    if (!valid(body)) return json(response, 415, { error: 'Screenshot does not match the given image type' });
    await writeAtomic(path, JSON.stringify({ type, data: body.toString('base64') }));
    return json(response, 200, { page: labels[0], section: labels[1], release: labels[2] });
  };
}
