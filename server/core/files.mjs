import { randomUUID } from 'node:crypto';
import { open, readFile, rename, rm } from 'node:fs/promises';

/** Parses a JSON file, or returns `missing` if it does not exist. */
export async function readJson(path, missing = undefined) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return missing;
    throw error;
  }
}

/** Replaces a private (0600) file atomically through a unique temporary file, optionally fsyncing it first. */
export async function writeAtomic(path, contents, { sync = false } = {}) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    const file = await open(temporary, 'wx', 0o600);
    try {
      await file.writeFile(contents);
      if (sync) await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** Serializes asynchronous operations so each sees the state left by the previous one. */
export function serialQueue() {
  let tail = Promise.resolve();
  return operation => {
    const task = tail.then(operation);
    tail = task.catch(() => {});
    return task;
  };
}
