import { isUuid } from '@zhenglinlei/oculus/contracts';
import { readJson, serialQueue, writeAtomic } from './core/files.mjs';

const DAY_MS = 86_400_000;

/** Per-visitor retention overrides that can only shorten the project retention. */
export async function visitorRetention(path, projectDays) {
  let overrides = new Map(await readJson(path, []));
  for (const [visitor, days] of overrides) {
    if (!isUuid(visitor) || !Number.isInteger(days) || days < 1) throw new TypeError('Invalid retention override');
  }
  const serial = serialQueue();
  const daysFor = visitor => Math.min(projectDays, overrides.get(visitor) ?? projectDays);
  return {
    daysFor,
    hasOverrides: () => overrides.size > 0,
    millisecondsFor: visitor => daysFor(visitor) * DAY_MS,
    set(visitor, days) {
      if (!isUuid(visitor) || !Number.isInteger(days) || days < 1 || days > projectDays) {
        throw new RangeError('Visitor retention must be between one day and the project retention limit');
      }
      return serial(async () => {
        const next = new Map(overrides);
        if (days === projectDays) next.delete(visitor);
        else next.set(visitor, days);
        await writeAtomic(path, JSON.stringify([...next]));
        overrides = next;
      });
    }
  };
}
