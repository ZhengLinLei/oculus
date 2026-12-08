import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { eventApi } from '../server/core/event-api.mjs';
import { json, readBody, rejectOversized } from '../server/core/http.mjs';
import { validMoodModel } from '@zhenglinlei/oculus/contracts';
import { handleNotes, reportNotes } from '../server/notes.mjs';
import { operationalReport } from '../server/operations.mjs';
import { supportTickets } from '../server/support.mjs';
import { syntheticBatches } from './synthetic.mjs';

const assets = new Map([
  ['/', ['public/demo.html', 'text/html']],
  ['/demo/return', ['public/demo.html', 'text/html']],
  ['/operations', ['../server/console/operations.html', 'text/html']],
  ['/operations.js', ['../server/console/operations.js', 'text/javascript']],
  ['/reports', ['public/reports.html', 'text/html']],
  ['/reports.js', ['../analytics/reports.js', 'text/javascript']],
  ['/report-ui.js', ['public/report-ui.js', 'text/javascript']],
  ['/dashboard', ['public/dashboard.html', 'text/html']],
  ['/demo.js', ['public/demo.js', 'text/javascript']],
  ['/dashboard.js', ['public/dashboard.js', 'text/javascript']],
  ['/insights.js', ['public/insights.js', 'text/javascript']],
  ['/analytics.js', ['../analytics/analytics.js', 'text/javascript']],
  ['/page-replay.js', ['public/page-replay.js', 'text/javascript']],
  ['/replay.js', ['public/replay.js', 'text/javascript']],
  ['/style.css', ['../server/console/style.css', 'text/css']],
  ['/shell.js', ['../server/console/shell.js', 'text/javascript']],
  ['/charts.js', ['public/charts.js', 'text/javascript']],
  ['/dashboard.css', ['public/dashboard.css', 'text/css']],
  ['/demo.css', ['public/demo.css', 'text/css']],
  ['/mood', ['public/mood.html', 'text/html']],
  ['/mood.js', ['public/mood.js', 'text/javascript']],
  ['/mood.css', ['public/mood.css', 'text/css']],
  ['/mood-analytics.js', ['../analytics/mood-analytics.js', 'text/javascript']],
  ['/signals-analytics.js', ['../analytics/signals.js', 'text/javascript']],
  ['/page-heatmap.js', ['public/page-heatmap.js', 'text/javascript']],
  ['/heatmaps.js', ['public/heatmaps.js', 'text/javascript']],
  ['/signals.js', ['public/signals.js', 'text/javascript']],
  ['/dist/oculus-help.js', ['../dist/oculus-help.js', 'text/javascript']],
  ['/dist/oculus.js', ['../dist/oculus.js', 'text/javascript']],
  ['/dist/oculus-debug.js', ['../dist/oculus-debug.js', 'text/javascript']]
]);

/** Assets served outside the demo, for the operations dashboard of the reference backend. */
const sharedAssets = new Set(['/operations', '/operations.js', '/style.css', '/shell.js']);

/**
 * The local demo: the reference event API plus demo-only routes (support queue, notes, synthetic seed,
 * operations report) and the browser pages. With `demo: false` only shared dashboard assets are served.
 */
export function demoHandler({ demo = true, ...options } = {}) {
  const api = eventApi({ ...options, management: !demo });
  const notes = reportNotes();
  const support = supportTickets(api.snapshot);

  async function demoRoute(request, response, url) {
    const route = request.method + ' ' + url.pathname;
    switch (route) {
      case 'GET /api/demo/metrics':
      case 'GET /api/demo/health':
      case 'GET /api/demo/events':
        url.pathname = url.pathname.replace('/demo', '');
        return api.handle(request, response, url);
      case 'GET /api/demo/operations':
        json(response, 200, operationalReport(api.snapshot()));
        return true;
      case 'GET /api/demo/support':
      case 'PUT /api/demo/support':
        await (await support)(request, response, url);
        return true;
      case 'GET /api/demo/notes':
      case 'POST /api/demo/notes':
        await handleNotes(request, response, await notes, url);
        return true;
      // The mood model the demo serves on GET /api/version, kept in memory. The dashboard publishes one from labels.
      case 'GET /api/demo/mood-model':
        json(response, 200, { mood: api.moodModel() });
        return true;
      case 'PUT /api/demo/mood-model':
      case 'DELETE /api/demo/mood-model': {
        let model = null;
        if (request.method === 'PUT') {
          const body = await readBody(request, 16 * 1024);
          if (body === null) return rejectOversized(request, response, 'Model too large'), true;
          try {
            model = JSON.parse(body.toString('utf8'));
          } catch {
            model = undefined;
          }
          if (!validMoodModel(model)) return json(response, 400, { error: 'Invalid mood model' }), true;
        }
        await api.setMoodModel(model);
        json(response, 200, { mood: api.moodModel() });
        return true;
      }
      case 'POST /api/demo/seed':
        json(response, 200, { accepted: syntheticBatches().reduce((sum, batch) => sum + api.ingest(batch), 0) });
        return true;
      default:
        return false;
    }
  }

  return async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    try {
      if (await api.handle(request, response, url)) return;
      if (demo && await demoRoute(request, response, url)) return;
      if (!demo && request.method === 'GET' && url.pathname === '/api/demo/events') {
        url.pathname = '/api/events';
        if (await api.handle(request, response, url)) return;
      }
      const asset = (demo || sharedAssets.has(url.pathname)) && request.method === 'GET' && assets.get(url.pathname);
      if (!asset) return json(response, 404, { error: 'Not found' });
      const contents = await readFile(new URL(asset[0], import.meta.url));
      response.writeHead(200, {
        'Content-Type': asset[1] + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      response.end(contents);
    } catch (error) {
      console.error(error);
      if (!response.headersSent) json(response, 500, { error: 'Internal server error' });
      else response.destroy();
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer(demoHandler()).listen(Number(process.env.PORT ?? 4173), '127.0.0.1', function () {
    console.log('Demo: http://127.0.0.1:' + this.address().port);
    console.log('Dashboard: http://127.0.0.1:' + this.address().port + '/dashboard');
  });
}
