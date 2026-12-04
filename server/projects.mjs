import { createHash, timingSafeEqual } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { handleNotes, reportNotes } from './notes.mjs';
import { visitorRetention } from './retention.mjs';
import { supportTickets } from './support.mjs';
import { sectionReferences } from './references.mjs';
import { projectStorage } from './project-storage.mjs';
import { operationalReport, startOperations } from './operations.mjs';
import { telemetryLabel } from 'oculus/contracts';
import { sectionMaps, viewportGroup } from '../test/public/analytics.js';
import { demoHandler } from '../test/server.mjs';

const slug = /^[a-z0-9][a-z0-9-]{0,62}$/;
const routes = new Map([
  ['POST /events', 'ingest'],
  ['GET /version', 'ingest'],
  ['GET /sessions', 'history'],
  ['GET /report-events', 'report'],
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

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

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
    const handler = demoHandler({
      demo: false, initialEvents: storage.events(), registry: project.registry,
      retentionMs: retentionDays * 86400_000, retentionFor: retention.millisecondsFor, hasRetentionOverrides: retention.hasOverrides, minimumAudience, commit: storage.commit
    });
    const loadEvents = () => {
      const now = Date.now();
      return storage.events().filter(event => event.time >= now - retention.millisecondsFor(event.visitorId));
    };
    const notes = await reportNotes(join(folder, 'notes.json'));
    const references = await sectionReferences(join(folder, 'references'));
    const accessPath = join(folder, 'access.ndjson');
    const support = await supportTickets(loadEvents, join(folder, 'support.json'));
    mounted.set(key, { handler, project, loadEvents, notes, references, support, retention, accessPath, audit: storage.audit });
    if (schedule) {
      const purge = setInterval(() => {
        handler({ method: 'POST', url: '/api/purge' }, {
          writeHead(code) { if (code !== 200) console.error('Project retention purge failed:', code); },
          end() {}, destroy() {}
        }).catch(error => console.error('Project retention purge failed:', error.message));
      }, 3600_000);
      purge.unref();
    }
    if (schedule && project.operations?.intervalMs) {
      startOperations({ ...project.operations, minimum: Math.max(minimumAudience, project.operations.minimum ?? 5), loadEvents });
    }
  }

  const dashboard = demoHandler({ demo: false });
  return async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const parts = url.pathname.split('/');
    const key = parts.slice(3, 6).join('/');
    const local = '/' + parts.slice(6).join('/');
    const entry = parts[1] === 'api' && parts[2] === 'projects' && mounted.get(key);
    const role = routes.get(request.method + ' ' + local);
    if (!entry || !role) {
      if (request.method === 'GET' && ['/operations', '/operations.js', '/style.css'].includes(url.pathname)) {
        return dashboard(request, response);
      }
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
      if (![page, section, release].every(label => label !== null && telemetryLabel.test(label)) ||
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
      request.method = 'POST';
      request.url = '/api/purge';
      return entry.handler(request, response);
    }
    if (local === '/audit') {
      const audit = [...await accessEntries(entry.accessPath), ...entry.audit()].sort((a, b) => a.time - b.time);
      return json(response, 200, audit);
    }
    request.url = '/api' + (local === '/report-events' ? '/demo/events' : local) + url.search;
    return entry.handler(request, response);
  };
}
