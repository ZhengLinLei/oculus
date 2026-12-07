import { readJson, serialQueue, writeAtomic } from './core/files.mjs';
import { json } from './core/http.mjs';

const statuses = new Set(['open', 'in_review', 'resolved']);

/** Triage of consented support requests (business event `support_request` with `share_replay`). */
export async function supportTickets(loadEvents, file) {
  const states = file ? await readJson(file, {}) : {};
  if (!states || Array.isArray(states) || typeof states !== 'object') throw new TypeError('Invalid support state file');
  let current = states;
  const serial = serialQueue();
  const consented = () => loadEvents().filter(event => event.kind === 'business' && event.name === 'support_request' &&
    event.properties?.share_replay === true);

  return async (request, response, url) => {
    if (request.method === 'GET') {
      return json(response, 200, consented().slice(-200).reverse().map(event => ({
        id: event.id, time: event.time, page: event.page, topic: event.properties.topic,
        sessionId: event.sessionId, pageViewId: event.pageViewId,
        status: Object.hasOwn(current, event.id) ? current[event.id] : 'open'
      })));
    }
    const id = url.searchParams.get('id');
    const status = url.searchParams.get('status');
    if (!statuses.has(status)) return json(response, 400, { error: 'Invalid ticket status' });
    const result = await serial(async () => {
      const tickets = consented();
      if (!tickets.some(event => event.id === id)) return null;
      // Drop states of tickets that retention or deletion removed.
      const available = new Set(tickets.map(event => event.id));
      const next = Object.fromEntries(Object.entries(current).filter(([ticket]) => available.has(ticket)));
      next[id] = status;
      if (file) await writeAtomic(file, JSON.stringify(next));
      current = next;
      return { id, status };
    });
    return result ? json(response, 200, result) : json(response, 404, { error: 'Support request not found' });
  };
}
