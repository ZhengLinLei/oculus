import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';

export async function reportNotes(file) {
  let notes = [];
  if (file) {
    try {
      notes = JSON.parse(await readFile(file, 'utf8'));
      if (!Array.isArray(notes)) throw new TypeError('Invalid report notes file');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  let pending = Promise.resolve();
  return {
    list(query) { return notes.filter(note => note.query === query); },
    add(query, text) {
      const operation = pending.then(async () => {
        const note = { id: randomUUID(), query, text, time: Date.now() };
        const next = [...notes, note].slice(-1000);
        if (file) {
          await writeFile(file + '.next', JSON.stringify(next), { mode: 0o600 });
          await rename(file + '.next', file);
        }
        notes = next;
        return note;
      });
      pending = operation.catch(() => {});
      return operation;
    }
  };
}

function result(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

const queryPattern = /^[a-f0-9]{64}$/;

export async function handleNotes(request, response, notes, url) {
  if (request.method === 'GET') {
    const query = url.searchParams.get('query');
    if (!query || !queryPattern.test(query)) return result(response, 400, { error: 'Invalid report key' });
    return result(response, 200, notes.list(query));
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4096) return result(response, 413, { error: 'Note too large' });
    chunks.push(chunk);
  }
  let item;
  try { item = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { return result(response, 400, { error: 'Invalid note JSON' }); }
  if (typeof item?.query !== 'string' || !queryPattern.test(item.query) ||
      typeof item?.text !== 'string' || !item.text.trim() || item.text.trim().length > 500) {
    return result(response, 400, { error: 'Invalid report note' });
  }
  return result(response, 201, await notes.add(item.query, item.text.trim()));
}
