const $ = id => document.getElementById(id);
// The shell is optional: production servers expose only this page and the stylesheet.
import('/shell.js').then(shell => shell.mountShell({ range: false })).catch(() => {});
const demo = new URLSearchParams(location.search).has('demo');
const sources = new Map();
const slug = /^[a-z0-9][a-z0-9-]{0,62}$/;
const formatTime = value => value == null ? '—' : Math.round(value) + ' ms';

if (demo) {
  $('demo-dashboard').hidden = false;
  $('project-form').hidden = true;
  sources.set('Local demo', { endpoint: '/api/demo' });
}

function node(tag, label) {
  const element = document.createElement(tag);
  element.textContent = label;
  return element;
}

function table(container, headers, rows) {
  const wrapper = document.createElement('div');
  wrapper.className = 'table-wrap';
  const table = document.createElement('table');
  table.className = 'data-table';
  const head = table.createTHead().insertRow();
  for (const header of headers) {
    const cell = node('th', header);
    cell.scope = 'col';
    if (headers.indexOf(header) > 0) cell.className = 'num';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    row.forEach((value, index) => {
      const cell = line.insertCell();
      cell.textContent = value;
      if (index) cell.className = 'num';
    });
  }
  wrapper.append(table);
  container.append(wrapper);
}

async function fetchReport(source, route) {
  const headers = source.token ? { Authorization: 'Bearer ' + source.token } : {};
  const response = await fetch(source.endpoint + '/' + route, { headers, cache: 'no-store' });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

function referenceViewer(source) {
  const panel = document.createElement('details');
  panel.className = 'reference';
  const controls = document.createElement('form');
  controls.className = 'filter-bar';
  const display = document.createElement('div');
  display.className = 'section-maps';
  for (const [label, name] of [['Page label', 'page'], ['Section label', 'section'], ['Release label', 'release']]) {
    const row = document.createElement('label');
    row.className = 'field';
    row.append(node('span', label));
    const input = document.createElement('input');
    input.name = name;
    input.required = true;
    input.maxLength = 80;
    row.append(input);
    controls.append(row);
  }
  const metricLabel = document.createElement('label');
  metricLabel.className = 'field';
  metricLabel.append(node('span', 'Metric'));
  const metric = document.createElement('select');
  metric.name = 'metric';
  for (const [id, label] of [['click', 'Clicks and taps'], ['pointer', 'Pointer samples'], ['pointer_down', 'Pointer presses']]) {
    metric.add(new Option(label, id));
  }
  metricLabel.append(metric);
  const submit = node('button', 'Overlay heatmap');
  submit.className = 'btn-tonal';
  controls.append(metricLabel, submit);
  panel.append(node('summary', 'Versioned section heatmap'), controls, display);
  controls.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    const query = '?' + new URLSearchParams(new FormData(controls));
    let image;
    try {
      const [reference, heat] = await Promise.all([
        fetch(source.endpoint + '/reference' + query, {
          headers: { Authorization: 'Bearer ' + source.token }, cache: 'no-store'
        }),
        fetchReport(source, 'section-map' + query)
      ]);
      if (!reference.ok) throw new Error('No matching reference screenshot.');
      image = await createImageBitmap(await reference.blob());
      display.replaceChildren();
      for (const { group, count, cells } of heat.maps) {
        const figure = document.createElement('figure');
        const canvas = document.createElement('canvas');
        const ratio = Math.min(1, 720 / Math.max(image.width, image.height));
        canvas.width = Math.max(1, Math.round(image.width * ratio));
        canvas.height = Math.max(1, Math.round(image.height * ratio));
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const peak = Math.max(1, ...cells);
        cells.forEach((value, index) => {
          if (!value) return;
          const width = canvas.width / heat.size;
          const height = canvas.height / heat.size;
          context.fillStyle = 'rgba(26, 115, 232, ' + (0.15 + 0.65 * value / peak) + ')';
          context.fillRect(index % heat.size * width, Math.floor(index / heat.size) * height, width, height);
        });
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', group + ' interaction heatmap');
        figure.append(node('figcaption', group + ' · ' + count + ' samples'), canvas);
        display.append(figure);
      }
      if (!heat.maps.length) display.textContent = 'No eligible interaction samples for this section and release.';
    } catch (error) {
      display.textContent = error.message;
    } finally {
      image?.close();
      submit.disabled = false;
    }
  };
  return panel;
}

let refreshNumber = 0;
async function refresh() {
  const id = ++refreshNumber;
  $('operations-status').textContent = sources.size ? 'Loading project metrics…' : 'Add a project to view its metrics.';
  const cards = await Promise.all([...sources].map(async ([name, source]) => {
    const card = document.createElement('section');
    card.className = 'card project-card';
    const header = document.createElement('div');
    header.className = 'card-header';
    const titles = document.createElement('div');
    titles.className = 'titles';
    titles.append(node('h2', name), node('p', demo ? 'Local demo ingest endpoint' : source.endpoint));
    header.append(titles);
    card.append(header);
    if (!demo) {
      const remove = node('button', 'Remove project');
      remove.className = 'btn-small btn-text btn-danger';
      remove.onclick = () => { sources.delete(name); void refresh(); };
      const tools = document.createElement('div');
      tools.className = 'card-tools';
      tools.append(remove);
      header.append(tools);
    }
    try {
      const [metrics, health, operations] = await Promise.all(['metrics', 'health', 'operations'].map(route => fetchReport(source, route)));
      const summary = document.createElement('dl');
      summary.className = 'scorecards';
      summary.style.marginTop = '8px';
      for (const [label, value, tone] of [
        ['Accepted', metrics.accepted], ['Rejected batches', metrics.rejected, metrics.rejected ? 'red' : ''], ['Duplicates', metrics.duplicates],
        ['Stored', metrics.stored], ['Reported drops', metrics.droppedSamples, metrics.droppedSamples ? 'amber' : ''], ['Mean ingest', formatTime(metrics.meanIngestMs)]
      ]) {
        const entry = document.createElement('div');
        entry.className = 'scorecard';
        const shown = typeof value === 'number' ? value.toLocaleString() : value ?? '—';
        entry.append(node('dt', label), node('dd', shown));
        if (tone) entry.lastChild.style.color = tone === 'red' ? 'var(--red-text)' : 'var(--amber-text)';
        summary.append(entry);
      }
      card.append(summary);
      const healthBlock = document.createElement('div');
      healthBlock.className = 'block';
      healthBlock.append(node('h3', 'Integration health'));
      if (health.length) {
        table(healthBlock, ['Page', 'Views', 'Unlabelled clicks', 'Error signals', 'LCP p75', 'INP p75', 'Action p90'],
          health.map(row => [row.page, row.views, row.missing, row.errors, formatTime(row.lcpP75Ms), formatTime(row.inpP75Ms), formatTime(row.actionP90Ms)]));
      } else healthBlock.append(node('p', 'No page observations yet.'));
      const alerts = document.createElement('div');
      alerts.className = 'block';
      alerts.append(node('h3', 'Current alerts'));
      if (operations.findings.length) {
        const list = document.createElement('ul');
        list.className = 'alert-list';
        for (const finding of operations.findings) {
          const item = document.createElement('li');
          const badge = node('span', (finding.delta > 0 ? '+' : '') + (finding.delta * 100).toFixed(1) + ' pp');
          badge.className = 'badge ' + (finding.delta > 0 ? 'red' : 'amber');
          item.append(badge, finding.kind.replaceAll('_', ' '));
          list.append(item);
        }
        alerts.append(list);
      } else alerts.append(node('p', 'No alert from the selected comparison windows.'));
      card.append(healthBlock, alerts);
      if (!demo) card.append(referenceViewer(source));
    } catch (error) {
      const message = document.createElement('div');
      message.className = 'card-body';
      const notice = node('div', 'Could not load this project. Check its path and credential. ' + error.message);
      notice.className = 'notice error';
      message.append(notice);
      card.append(message);
    }
    return card;
  }));
  if (id !== refreshNumber) return;
  $('operations-results').replaceChildren(...cards);
  if (sources.size) $('operations-status').textContent = 'Metrics refreshed.';
}

$('project-form').onsubmit = event => {
  event.preventDefault();
  const path = $('project-path').value.trim().split('/');
  if (path.length !== 3 || !path.every(part => slug.test(part))) {
    $('operations-status').textContent = 'Use a workspace/site/environment path.';
    return;
  }
  const name = path.join('/');
  sources.set(name, { endpoint: '/api/projects/' + name, token: $('project-token').value });
  event.currentTarget.reset();
  void refresh();
};
$('refresh-operations').onclick = refresh;
void refresh();
