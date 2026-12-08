import { createHash, timingSafeEqual } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { handleNotes, reportNotes } from './notes.mjs';
import { visitorRetention } from './retention.mjs';
import { supportTickets } from './support.mjs';
import { sectionReferences } from './references.mjs';
import { projectStorage } from './project-storage.mjs';
import { operationalReport, startOperations } from './operations.mjs';
import { isLabel } from '@zhenglinlei/oculus/contracts';
import { sectionMaps, viewportGroup } from '../analytics/analytics.js';
import { moodSummary } from '../analytics/mood-analytics.js';
import { eventApi } from './core/event-api.mjs';
import { readJson, writeAtomic } from './core/files.mjs';
import { json } from './core/http.mjs';

const slug = /^[a-z0-9][a-z0-9-]{0,62}$/;
const routes = new Map([
  ['POST /events', 'ingest'],
  ['GET /version', 'ingest'],
  ['GET /sessions', 'history'],
  ['GET /report-events', 'history'],
  ['GET /mood', 'report'],
  ['GET /mood-model', 'report'],
  ['PUT /mood-model', 'admin'],
  ['DELETE /mood-model', 'admin'],
  ['GET /metrics', 'report'],
  ['GET /health', 'report'],
  ['GET /rollups', 'report'],
  ['GET /notes', 'report'],
  ['GET /support', 'report'],
  ['PUT /support', 'report'],
  ['GET /reference', 'report'],
  ['GET /section-map', 'report'],
  ['PUT /reference', 'admin'],
  ['POST /notes', 'report'],
  ['GET /operations', 'report'],
  ['GET /visitor', 'admin'],
  ['DELETE /visitor', 'admin'],
  ['GET /audit', 'admin'],
  ['POST /purge', 'admin'],
  ['PUT /retention', 'admin']
]);

const DAY_MS = 86_400_000;
/** The operations dashboard is the one browser page the reference backend serves. */
const dashboardAssets = new Map([
  ['/operations', ['operations.html', 'text/html']],
  ['/operations.js', ['operations.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
  ['/shell.js', ['shell.js', 'text/javascript']]
]);
const dashboardDirectory = new URL('./console/', import.meta.url);
/** Client clocks may be wrong; event times are clamped to within a day of the server clock. */
const CLOCK_SKEW_MS = DAY_MS;

function authenticated(header, token) {
  if (typeof header !== 'string' || typeof token !== 'string' || !token) return false;
  const expected = Buffer.from('Bearer ' + token);
  const supplied = Buffer.from(header);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

async function accessEntries(path) {
  try {
    const data = await readFile(path, 'utf8');
    return data.split('\n').filter(Boolean).map(line => JSON.parse(line));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export async function projectHandler({ directory, projects, authorizeHistory, schedule = false } = {}) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const mounted = new Map();
  const assignedTokens = new Set();
  for (const project of projects ?? []) {
    const { workspace, site, environment, retentionDays = 30, minimumAudience = 1 } = project;
    if (![workspace, site, environment].every(part => typeof part === 'string' && slug.test(part))) {
      throw new TypeError('Invalid project scope');
    }
    const key = [workspace, site, environment].join('/');
    if (mounted.has(key)) throw new TypeError('Duplicate project scope: ' + key);
    const tokens = [project.tokens?.ingest, project.tokens?.report, project.tokens?.admin];
    if (project.tokens?.history) tokens.push(project.tokens.history);
    if (tokens.some(token => typeof token !== 'string' || token.length < 24) ||
        new Set(tokens).size !== tokens.length || tokens.some(token => assignedTokens.has(token)) || !Number.isInteger(retentionDays) || retentionDays < 1 ||
        (!project.tokens?.history && !authorizeHistory) || !Number.isInteger(minimumAudience) || minimumAudience < 1) throw new TypeError('Invalid project credentials or retention');
    for (const token of tokens) assignedTokens.add(token);
    const folder = join(directory, workspace, site, environment);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const fingerprint = createHash('sha256').update(JSON.stringify({ retentionDays, minimumAudience, registry: project.registry })).digest('hex');
    const storage = await projectStorage(folder, fingerprint);
    const retention = await visitorRetention(join(folder, 'retention.json'), retentionDays);
    const api = eventApi({
      initialEvents: storage.events(), registry: project.registry, retentionMs: retentionDays * DAY_MS,
      retentionFor: retention.millisecondsFor, hasRetentionOverrides: retention.hasOverrides, minimumAudience,
      commit: storage.commit, clockSkewMs: CLOCK_SKEW_MS,
      // The mood model this project serves to the SDK; an admin publishes it with PUT /mood-model.
      moodModel: await readJson(join(folder, 'mood-model.json'), null),
      saveMoodModel: model => writeAtomic(join(folder, 'mood-model.json'), JSON.stringify(model), { sync: true })
    });
    const loadEvents = () => {
      const now = Date.now();
      return storage.events().filter(event => event.time >= now - retention.millisecondsFor(event.visitorId));
    };
    const notes = await reportNotes(join(folder, 'notes.json'));
    const references = await sectionReferences(join(folder, 'references'));
    const accessPath = join(folder, 'access.ndjson');
    const support = await supportTickets(loadEvents, join(folder, 'support.json'));
    mounted.set(key, { api, project, loadEvents, notes, references, support, retention, accessPath, audit: storage.audit });
    if (schedule) {
      const purge = setInterval(() => {
        api.purge().catch(error => console.error('Project retention purge failed:', error.message));
      }, 3600_000);
      purge.unref();
    }
    if (schedule && project.operations?.intervalMs) {
      startOperations({ ...project.operations, minimum: Math.max(minimumAudience, project.operations.minimum ?? 5), loadEvents });
    }
  }

  async function dashboard(response, [file, type]) {
    response.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(await readFile(new URL(file, dashboardDirectory)));
  }
  return async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const parts = url.pathname.split('/');
    const key = parts.slice(3, 6).join('/');
    const local = '/' + parts.slice(6).join('/');
    const entry = parts[1] === 'api' && parts[2] === 'projects' && mounted.get(key);
    const role = routes.get(request.method + ' ' + local);
    if (!entry || !role) {
      const asset = request.method === 'GET' && dashboardAssets.get(url.pathname);
      if (asset) return dashboard(response, asset);
      return json(response, 404, { error: 'Unknown project route' });
    }
    const { project } = entry;
    const allowed = role === 'history' && authorizeHistory
      ? await authorizeHistory({ request, project, visitorId: url.searchParams.get('visitorId') })
      : authenticated(request.headers?.authorization, project.tokens[role]);
    if (!allowed) return json(response, 403, { error: 'Forbidden' });
    if (project.auditAccess !== false && role !== 'ingest' && local !== '/audit') {
      await appendFile(entry.accessPath, JSON.stringify({
        time: Date.now(), action: 'project_access', role, method: request.method, route: local
      }) + '\n', { mode: 0o600 });
    }
    if (local === '/section-map') {
      const [page, section, release] = ['page', 'section', 'release'].map(key => url.searchParams.get(key));
      const metric = url.searchParams.get('metric') ?? 'click';
      if (![page, section, release].every(label => isLabel(label)) ||
          !['pointer', 'pointer_down', 'click'].includes(metric)) {
        return json(response, 400, { error: 'Invalid section map selector' });
      }
      const events = entry.loadEvents();
      const viewKey = event => JSON.stringify([event.visitorId, event.sessionId, event.pageViewId]);
      const matchingViews = new Set(events.filter(event => event.kind === 'business' && event.name === 'release_view' &&
        event.page === page && event.properties?.release === release).map(viewKey));
      const sectionEvents = events.filter(event => event.kind === metric && event.page === page &&
        event.section?.id === section && event.activation !== 'other' && matchingViews.has(viewKey(event)));
      const visitors = new Map();
      for (const event of sectionEvents) {
        const group = viewportGroup(event.width);
        if (!visitors.has(group)) visitors.set(group, new Set());
        visitors.get(group).add(event.visitorId);
      }
      const maps = sectionMaps(sectionEvents, page, section, metric)
        .filter(row => visitors.get(row.group).size >= (project.minimumAudience ?? 1));
      return json(response, 200, { size: 12, maps });
    }
    if (local === '/mood') {
      const minimum = project.minimumAudience ?? 1;
      const moods = entry.loadEvents().filter(event => event.kind === 'mood');
      if (new Set(moods.map(event => event.visitorId)).size < minimum) return json(response, 200, { suppressed: true, minimumAudience: minimum });
      const summary = moodSummary(moods);
      summary.topTargets = summary.topTargets.filter(row => row.count >= minimum);
      return json(response, 200, summary);
    }
    if (local === '/reference') return entry.references(request, response, url);
    if (local === '/support') return entry.support(request, response, url);
    if (local === '/notes') return handleNotes(request, response, entry.notes, url);
    if (local === '/operations') {
      return json(response, 200, operationalReport(entry.loadEvents(), {
        ...project.operations, minimum: Math.max(project.minimumAudience ?? 1, project.operations?.minimum ?? 5)
      }));
    }
    if (local === '/retention') {
      try {
        await entry.retention.set(url.searchParams.get('visitorId'), Number(url.searchParams.get('days')));
      } catch (error) {
        if (error instanceof RangeError) return json(response, 400, { error: error.message });
        throw error;
      }
      return json(response, 200, { removed: await entry.api.purge() });
    }
    if (local === '/audit') {
      const audit = [...await accessEntries(entry.accessPath), ...entry.audit()].sort((a, b) => a.time - b.time);
      return json(response, 200, audit);
    }
    const apiUrl = new URL('/api' + (local === '/report-events' ? '/events' : local) + url.search, 'http://localhost');
    if (!await entry.api.handle(request, response, apiUrl)) json(response, 404, { error: 'Unknown project route' });
  };
}
