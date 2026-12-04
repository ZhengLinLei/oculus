import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

const DAY_MS = 86_400_000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function visitorRetention(path, projectDays) {
  let overrides = new Map();
  try {
    overrides = new Map(JSON.parse(await readFile(path, 'utf8')));
    for (const [visitor, days] of overrides) {
      if (!uuid.test(visitor) || !Number.isInteger(days) || days < 1) throw new TypeError('Invalid retention override');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let pending = Promise.resolve();
  const valid = visitor => typeof visitor === 'string' && uuid.test(visitor);
  const daysFor = visitor => Math.min(projectDays, overrides.get(visitor) ?? projectDays);
  return {
    daysFor,
    hasOverrides: () => overrides.size > 0,
    millisecondsFor: visitor => daysFor(visitor) * DAY_MS,
    set(visitor, days) {
      if (!valid(visitor) || !Number.isInteger(days) || days < 1 || days > projectDays) {
        throw new RangeError('Visitor retention must be between one day and the project retention limit');
      }
      const task = pending.then(async () => {
        const next = new Map(overrides);
        if (days === projectDays) next.delete(visitor);
        else next.set(visitor, days);
        const temporary = path + '.' + randomUUID() + '.tmp';
        try {
          await writeFile(temporary, JSON.stringify([...next]), { mode: 0o600, flag: 'wx' });
          await rename(temporary, path);
        } finally {
          await rm(temporary, { force: true });
        }
        overrides = next;
      });
      pending = task.catch(() => {});
      return task;
    }
  };
}
