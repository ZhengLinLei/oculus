import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const statuses = new Set(['open', 'in_review', 'resolved']);

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

export async function supportTickets(loadEvents, file) {
  let states = {};
  if (file) {
    try {
      states = JSON.parse(await readFile(file, 'utf8'));
      if (!states || Array.isArray(states) || typeof states !== 'object') throw new TypeError('Invalid support state file');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  let pending = Promise.resolve();
  const consented = () => loadEvents().filter(event => event.kind === 'business' && event.name === 'support_request' &&
    event.properties?.share_replay === true);

  return async (request, response, url) => {
    if (request.method === 'GET') {
      return json(response, 200, consented().slice(-200).reverse().map(event => ({
        id: event.id, time: event.time, page: event.page, topic: event.properties.topic,
        sessionId: event.sessionId, pageViewId: event.pageViewId,
        status: Object.hasOwn(states, event.id) ? states[event.id] : 'open'
      })));
    }
    const id = url.searchParams.get('id');
    const status = url.searchParams.get('status');
    if (!statuses.has(status)) return json(response, 400, { error: 'Invalid ticket status' });
    const operation = pending.then(async () => {
      const current = consented();
      if (!current.some(event => event.id === id)) return null;
      const available = new Set(current.map(event => event.id));
      const next = Object.fromEntries(Object.entries(states).filter(([id]) => available.has(id)));
      next[id] = status;
      if (file) {
        const temporary = file + '.' + randomUUID() + '.tmp';
        try {
          await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
          await rename(temporary, file);
        } finally {
          await rm(temporary, { force: true });
        }
      }
      states = next;
      return { id, status };
    });
    pending = operation.catch(() => {});
    const result = await operation;
    return result ? json(response, 200, result) : json(response, 404, { error: 'Support request not found' });
  };
}
