import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { projectHandler } from './projects.mjs';

const file = process.env.OCULUS_CONFIG;
if (!file) throw new Error('Set OCULUS_CONFIG to the path to your project configuration');
const config = JSON.parse(await readFile(file, 'utf8'));
const handler = await projectHandler({ ...config, schedule: true });
createServer((request, response) => {
  handler(request, response).catch(error => {
    console.error(error);
    if (response.headersSent) return response.destroy();
    response.writeHead(500, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: 'Internal server error' }));
  });
}).listen(Number(process.env.PORT ?? 4174), process.env.OCULUS_HOST ?? '127.0.0.1');
