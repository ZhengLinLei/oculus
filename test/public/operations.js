const $ = id => document.getElementById(id);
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
  const head = table.createTHead().insertRow();
  for (const header of headers) {
    const cell = node('th', header);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const value of row) line.insertCell().textContent = value;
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
  const controls = document.createElement('form');
  controls.className = 'filters';
  const display = document.createElement('div');
  display.className = 'section-maps';
  for (const [label, name] of [['Page label', 'page'], ['Section label', 'section'], ['Release label', 'release']]) {
    const row = node('label', label);
    const input = document.createElement('input');
    input.name = name;
    input.required = true;
    input.maxLength = 80;
    row.append(input);
    controls.append(row);
  }
  const metricLabel = node('label', 'Metric');
  const metric = document.createElement('select');
  metric.name = 'metric';
  for (const [id, label] of [['click', 'Clicks and taps'], ['pointer', 'Pointer samples'], ['pointer_down', 'Pointer presses']]) {
    metric.add(new Option(label, id));
  }
  metricLabel.append(metric);
  const submit = node('button', 'Overlay heatmap');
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
          context.fillStyle = 'rgba(86, 243, 181, ' + (0.15 + 0.65 * value / peak) + ')';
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
    card.className = 'card content';
    card.append(node('h2', name));
    if (!demo) {
      const remove = node('button', 'Remove project');
      remove.className = 'secondary';
      remove.onclick = () => { sources.delete(name); void refresh(); };
      card.append(remove);
    }
    try {
      const [metrics, health, operations] = await Promise.all(['metrics', 'health', 'operations'].map(route => fetchReport(source, route)));
      const summary = document.createElement('dl');
      summary.className = 'metrics';
      for (const [label, value] of [
        ['Accepted', metrics.accepted], ['Rejected batches', metrics.rejected], ['Duplicates', metrics.duplicates],
        ['Stored', metrics.stored], ['Reported drops', metrics.droppedSamples], ['Mean ingest', formatTime(metrics.meanIngestMs)]
      ]) {
        const entry = document.createElement('div');
        entry.append(node('dt', label), node('dd', value));
        summary.append(entry);
      }
      card.append(summary, node('h3', 'Integration health'));
      if (health.length) {
        table(card, ['Page', 'Views', 'Unlabelled clicks', 'Error signals', 'LCP p75', 'INP p75', 'Action p90'],
          health.map(row => [row.page, row.views, row.missing, row.errors, formatTime(row.lcpP75Ms), formatTime(row.inpP75Ms), formatTime(row.actionP90Ms)]));
      } else card.append(node('p', 'No page observations yet.'));
      card.append(node('h3', 'Current alerts'));
      if (operations.findings.length) {
        const list = document.createElement('ul');
        for (const finding of operations.findings) {
          list.append(node('li', finding.kind.replaceAll('_', ' ') + ' · ' + (finding.delta * 100).toFixed(1) + ' pp'));
        }
        card.append(list);
      } else card.append(node('p', 'No alert from the selected comparison windows.'));
      if (!demo) card.append(referenceViewer(source));
    } catch (error) {
      card.append(node('p', 'Could not load this project. Check its path and credential. ' + error.message));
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
