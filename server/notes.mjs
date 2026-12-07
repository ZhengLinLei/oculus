import { randomUUID } from 'node:crypto';
import { readJson, serialQueue, writeAtomic } from './core/files.mjs';
import { json as result, readBody, rejectOversized } from './core/http.mjs';

const MAX_NOTES = 1000;
const MAX_NOTE_BYTES = 4096;

/** Query-scoped notes on aggregate reports, optionally persisted to `file`. */
export async function reportNotes(file) {
  let notes = file ? await readJson(file, []) : [];
  if (!Array.isArray(notes)) throw new TypeError('Invalid report notes file');
  const serial = serialQueue();
  return {
    list(query) { return notes.filter(note => note.query === query); },
    add(query, text) {
      return serial(async () => {
        const note = { id: randomUUID(), query, text, time: Date.now() };
        const next = [...notes, note].slice(-MAX_NOTES);
        if (file) await writeAtomic(file, JSON.stringify(next));
        notes = next;
        return note;
      });
    }
  };
}

const queryPattern = /^[a-f0-9]{64}$/;

export async function handleNotes(request, response, notes, url) {
  if (request.method === 'GET') {
    const query = url.searchParams.get('query');
    if (!query || !queryPattern.test(query)) return result(response, 400, { error: 'Invalid report key' });
    return result(response, 200, notes.list(query));
  }
  const body = await readBody(request, MAX_NOTE_BYTES);
  if (body === null) return rejectOversized(request, response, 'Note too large');
  let item;
  try { item = JSON.parse(body.toString('utf8')); }
  catch { return result(response, 400, { error: 'Invalid note JSON' }); }
  if (typeof item?.query !== 'string' || !queryPattern.test(item.query) ||
      typeof item?.text !== 'string' || !item.text.trim() || item.text.trim().length > 500) {
    return result(response, 400, { error: 'Invalid report note' });
  }
  return result(response, 201, await notes.add(item.query, item.text.trim()));
}
