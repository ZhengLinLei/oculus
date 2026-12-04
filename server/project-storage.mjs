import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

const DAY_MS = 86_400_000;
const partitionName = /^day-\d+-[a-f0-9]{64}\.json$/;

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function syncedWrite(path, contents) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    const file = await open(temporary, 'wx', 0o600);
    try {
      await file.writeFile(contents);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function syncDirectory(folder) {
  const directory = await open(folder, 'r');
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

export async function projectStorage(folder, settings) {
  const manifestPath = join(folder, 'manifest.json');
  const legacyPath = join(folder, 'events.json');
  const loaded = await readJson(manifestPath);
  const legacy = loaded === undefined ? await readJson(legacyPath) : undefined;
  let manifest = loaded ?? { format: 2, partitions: [], audit: [], settings: undefined };
  if (manifest?.format !== 2 || !Array.isArray(manifest.audit) || !Array.isArray(manifest.partitions) ||
      !manifest.partitions.every(name => typeof name === 'string' && partitionName.test(name)) ||
      new Set(manifest.partitions).size !== manifest.partitions.length) {
    throw new Error('Unsupported project storage manifest');
  }
  if (legacy !== undefined && (legacy?.format !== 1 || !Array.isArray(legacy.events) || !Array.isArray(legacy.audit))) {
    throw new Error('Unsupported legacy project storage format');
  }

  let rows = legacy?.events ?? [];
  if (loaded) {
    for (const name of manifest.partitions) {
      const partition = await readJson(join(folder, name));
      if (!Array.isArray(partition)) throw new Error('Missing or invalid event partition: ' + name);
      for (const row of partition) rows.push(row);
    }
  }

  async function cleanup(previous) {
    const current = new Set(manifest.partitions);
    await Promise.all(previous.filter(name => partitionName.test(name) && !current.has(name))
      .map(name => rm(join(folder, name), { force: true })));
  }

  async function commit(events, note) {
    const days = new Map();
    for (const row of events) {
      const day = Math.floor(row.time / DAY_MS);
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(row);
    }
    const previous = manifest.partitions;
    const known = new Set(previous);
    const partitions = [];
    for (const day of [...days.keys()].sort((a, b) => a - b)) {
      const data = JSON.stringify(days.get(day));
      const digest = createHash('sha256').update(data).digest('hex');
      const name = 'day-' + day + '-' + digest + '.json';
      if (!known.has(name)) await syncedWrite(join(folder, name), data);
      partitions.push(name);
    }
    await syncDirectory(folder);
    const audit = note ? [...manifest.audit, { time: Date.now(), ...note }] : manifest.audit;
    const next = { format: 2, settings, partitions, audit };
    await syncedWrite(manifestPath, JSON.stringify(next));
    await syncDirectory(folder);
    manifest = next;
    rows = events;
    try {
      await cleanup(previous);
    } catch (error) {
      console.error('Partition cleanup will retry on startup:', error.code);
    }
  }

  if (legacy) manifest = { ...manifest, audit: legacy.audit, settings: legacy.settings };
  if (!loaded || manifest.settings !== settings) {
    await commit(rows, manifest.settings === settings ? undefined : { action: 'settings_configured' });
  }
  await cleanup(await readdir(folder));
  await rm(legacyPath, { force: true });
  await syncDirectory(folder);

  return { commit, events: () => rows, audit: () => manifest.audit };
}
