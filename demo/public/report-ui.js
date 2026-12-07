import { csv, compareCohorts, healthReport, keyboardNavigation, releaseChanges, releaseDeltas, timelineMarkers, funnelReport, pathsAround, retentionReport, segmentReport, trendReport, variants, visitorActivity } from './reports.js';
import { moodByStep } from './mood-analytics.js';
import { mountShell, getRange, onRangeChange, toast } from '/shell.js';

mountShell();

const $ = id => document.getElementById(id);
const form = $('report-form');
const stateKey = 'oculus.reports.query';
let events = [];
let allEvents = [];
let exportRows = [];
let presets = new Map();
try { presets = new Map(JSON.parse(localStorage.getItem('oculus.reports.presets') ?? '[]')); } catch {}
let reportKey;
let noteGeneration = 0;
let tickets = [];

const duration = value => value === null ? '—' : (value / 1000).toFixed(1) + ' s';
const percent = value => Math.round(value * 100) + '%';
const interval = values => values ? values.map(percent).join(' to ') : '—';

function output(query) {
  switch (query.report) {
    case 'retention': {
      const rows = retentionReport(events, query.anchor, [1, 7, 30]);
      return ['Retention cohorts', ['Cohort (UTC)', 'Visitors', 'Day 1', 'Day 7', 'Day 30'],
        rows.map(row => [row.date, row.visitors, ...row.offsets.map(item => item.eligible ? item.returned + '/' + item.eligible : '—')]),
        'Returns count activity on the specified day. Recent cohorts may have incomplete observation windows.'];
    }
    case 'activity':
      return ['Return activity', ['Visitor ID', 'Sessions', 'Days since last seen', 'Feature uses'],
        visitorActivity(events, query.event).sort((a, b) => b.sessions - a.sessions)
          .map(row => [row.visitor, row.sessions, row.daysSinceLastVisit, row.featureUses]), 'Counts from the loaded demo events.'];
    case 'paths':
      return ['Path explorer', ['Path', 'Sessions'], pathsAround(events, query.event, query.direction),
        'Up to three relevant events before or after the selected event.'];
    case 'segments':
      return ['Behavioral segments', ['Observed behavior', 'Sessions'], segmentReport(events),
        'A session can appear in more than one segment.'];
    case 'trends': {
      const markers = timelineMarkers(events);
      return ['Daily trends', ['Date (UTC)', 'Sessions', 'Events', 'Sessions with event', '95% interval', 'First observed markers'],
        trendReport(events, query.event).map(row => [row.date, row.sessions, row.count, row.converted, interval(row.interval), markers.get(row.date)?.join(', ') ?? '']),
        'The interval uses Wilson’s method. Markers show when a release or variant first appears in the loaded events.'];
    }
    case 'cohorts':
      return ['Cohort comparison', ['Cohort', 'Visitors', 'Conversions', '95% interval'],
        compareCohorts(events, query.exposure, query.event).map(row => [row.label, row.visitors, row.conversions, interval(row.interval)]),
        'Descriptive comparison of observed exposure. Each cohort needs at least five visitors.'];
    case 'weekdays': {
      const days = new Map();
      for (const row of trendReport(events, query.event)) {
        const name = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' }).format(new Date(row.date));
        const values = days.get(name) ?? [name, 0, 0, 0];
        values[1]++;
        values[2] += row.sessions;
        values[3] += row.converted;
        days.set(name, values);
      }
      return ['Weekday comparison', ['Weekday (UTC)', 'Observed days', 'Session-days', 'Session-days with event'],
        [...days.values()], 'A session active on different days contributes once per active day.'];
    }
    case 'focus': {
      const { edges } = keyboardNavigation(events);
      return ['Keyboard focus paths', ['Page', 'From', 'To', 'Direction', 'Observations'],
        edges.map(row => [row.page, row.from, row.to, row.direction, row.count]),
        'Transitions show nearby consecutive annotated focus targets during Tab-based navigation.'];
    }
    case 'keyboard': {
      const { checkpoints } = keyboardNavigation(events);
      return ['Keyboard activation', ['Page', 'Target', 'Keyboard focus observations', 'Keyboard activations'],
        checkpoints.map(row => [row.page, row.target, row.focuses, row.activations]),
        'Activations are associated with a matching keyboard action. The counters measure observations rather than unique people.'];
    }
    case 'health':
      return ['Integration health', ['Page', 'Views', 'Unlabelled clicks', 'Clicks', 'Error signals', 'LCP p75', 'INP p75', 'Action p90'],
        healthReport(events).map(row => [row.page, row.views, row.missing, row.points, row.errors, duration(row.lcpP75Ms), duration(row.inpP75Ms), duration(row.actionP90Ms)]),
        'LCP uses observed samples. Error signals contain a category and page label.'];
    case 'regressions':
      return ['Release change analysis', ['Page', 'Section', 'Reported change', 'Baseline views', 'Comparison views', 'Baseline rate', 'Comparison rate', 'Difference', 'Signal'],
        releaseDeltas(events, query.baseline, query.compared, query.event).map(row => [
          row.page, row.section, row.changed ? 'Yes' : 'Unspecified', row.baselineViews, row.comparedViews,
          percent(row.baselineRate), percent(row.comparedRate), (row.delta * 100).toFixed(1) + ' pp', row.signal
        ]),
        'Matches sections across the selected release labels. A rate shift is an association; compare groups and task changes before assigning a cause.'];
    case 'releases':
      return ['Release comparison', ['Release', 'Page', 'Section', 'Views exposed', 'Views completed'],
        releaseChanges(events, query.event).map(row => [row.version, row.page, row.section, row.views, row.converted]),
        'Completion is associated with visible sections on the same recorded page view. Groups below five views are omitted.'];
    case 'support':
      return ['Support requests', ['Event time', 'Topic', 'Session ID', 'Status'],
        tickets.map(ticket => [new Date(ticket.time).toISOString(), ticket.topic, ticket.sessionId, ticket.status]),
        'Each request includes explicit agreement to attach that session. Open its replay or update its triage status.'];
    case 'variants':
      return ['Experiment variants', ['Variant', 'Exposed visitors', 'Conversions', '95% interval'],
        variants(events, query.exposure, query.event).map(row => [row.variant, row.visitors, row.conversions, interval(row.interval)]),
        'Visitors must see exactly one variant in the loaded data. Groups below five visitors are omitted.'];
    case 'mood-steps': {
      const { rows, outcome } = moodByStep(events, funnelSteps(query));
      const rate = group => group.sessions ? percent(group.converted / group.sessions) + ' of ' + group.sessions : '—';
      return ['Mood by funnel step', ['After step', 'Sessions reaching', 'Frustrated', 'Confused', 'Lost'],
        rows.map(row => [row.step, row.reached, row.frustrated, row.confused, row.lost]),
        'A state counts against the last step reached when it began. Completion with frustration: ' + rate(outcome.frustrated) +
        '; without: ' + rate(outcome.calm) + '. Mood capture is consent-gated, so these are sessions that opted in.'];
    }
    default: {
      const steps = query.steps.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
        .map(event => ({ event: event.replace(/\?$/, ''), optional: event.endsWith('?') }));
      const row = funnelReport(events, steps, { scope: query.scope, windowMs: Number(query.minutes) * 60_000 });
      return ['Custom funnel', ['Step', 'Matches'], steps.map((step, index) => [step.event + (step.optional ? ' (optional)' : ''), row.hits[index]]),
        row.conversions + ' conversions across ' + row.units + ' units. Median ' +
        duration(row.medianMs) + ', p90 ' + duration(row.p90Ms) + '. ' + row.recovered + ' of ' + row.abandoned + ' abandoned units recovered.'];
    }
  }
}

function funnelSteps(query) {
  return query.steps.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    .map(event => ({ event: event.replace(/\?$/, ''), optional: event.endsWith('?') }));
}

function queryValues() {
  return Object.fromEntries(new FormData(form));
}

function drawTrend(rows) {
  const chart = $('trend-chart');
  const data = rows.slice(-45);
  chart.hidden = !data.length;
  $('export-chart').hidden = !data.length;
  if (!data.length) return;
  const context = chart.getContext('2d');
  const width = chart.width = 1000;
  const height = chart.height = 320;
  const pad = { top: 40, right: 16, bottom: 40, left: 48 };
  const maximum = Math.max(1, ...data.map(row => row[2]));
  const innerWidth = width - pad.left - pad.right;
  const innerHeight = height - pad.top - pad.bottom;
  const barWidth = innerWidth / data.length;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.font = '500 15px Roboto, system-ui, sans-serif';
  context.fillStyle = '#202124';
  context.fillText('Observed events by UTC day', pad.left, 24);
  context.font = '12px Roboto, system-ui, sans-serif';
  context.textAlign = 'right';
  for (let tick = 0; tick <= 4; tick++) {
    const y = pad.top + innerHeight - innerHeight * tick / 4;
    context.strokeStyle = tick ? '#e8eaed' : '#dadce0';
    context.beginPath();
    context.moveTo(pad.left, y);
    context.lineTo(width - pad.right, y);
    context.stroke();
    context.fillStyle = '#5f6368';
    context.fillText(String(Math.round(maximum * tick / 4)), pad.left - 8, y + 4);
  }
  context.textAlign = 'left';
  data.forEach((row, index) => {
    const x = pad.left + index * barWidth;
    const barHeight = innerHeight * row[2] / maximum;
    context.fillStyle = '#1a73e8';
    context.fillRect(x + barWidth * .15, pad.top + innerHeight - barHeight, Math.max(1, barWidth * .7), barHeight);
    if (row[5]) {
      context.fillStyle = '#e8710a';
      context.fillRect(x + Math.floor(barWidth / 2) - 1, pad.top, 2, innerHeight);
    }
  });
  context.fillStyle = '#5f6368';
  context.fillText(data[0][0], pad.left, height - 14);
  context.textAlign = 'right';
  if (data.length > 1) context.fillText(data.at(-1)[0], width - pad.right, height - 14);
  context.textAlign = 'left';
}

function render() {
  try {
    const query = queryValues();
    const [title, headers, rows, summary] = output(query);
    void loadNotes(query);
    $('report-title').textContent = title;
    $('report-summary').textContent = (rows.length ? '' : 'No matching data. ') + summary;
    $('report-head').replaceChildren();
    $('report-body').replaceChildren();
    const head = $('report-head').insertRow();
    for (const header of headers) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = header;
      head.append(cell);
    }
    for (const [rowIndex, row] of rows.entries()) {
      const element = $('report-body').insertRow();
      for (const [column, value] of row.entries()) {
        const cell = element.insertCell();
        if (column && typeof value === 'number') cell.className = 'num';
        if (query.report === 'support' && column === 2) {
          const link = document.createElement('a');
          const ticket = tickets[rowIndex];
          link.href = '/dashboard?' + new URLSearchParams({ session: ticket.sessionId, view: ticket.pageViewId });
          link.textContent = 'Open replay';
          cell.append(link);
        } else if (query.report === 'support' && column === 3) {
          const ticket = tickets[rowIndex];
          const select = document.createElement('select');
          select.setAttribute('aria-label', 'Support status');
          for (const status of ['open', 'in_review', 'resolved']) select.append(new Option(status.replaceAll('_', ' '), status));
          select.value = ticket.status;
          select.onchange = () => updateSupport(ticket, select);
          cell.append(select);
        } else cell.textContent = value;
      }
    }
    if (!rows.length) {
      const cell = $('report-body').insertRow().insertCell();
      cell.colSpan = headers.length;
      cell.className = 'empty';
      cell.textContent = 'No matching data for this configuration and date range.';
    }
    exportRows = [headers, ...rows];
    drawTrend(query.report === 'trends' ? rows : []);
    $('export').disabled = rows.length === 0;
  } catch (error) {
    $('report-summary').textContent = error.message;
    reportKey = undefined;
    noteGeneration++;
    $('report-note-list').replaceChildren();
    $('report-head').replaceChildren();
    $('report-body').replaceChildren();
    $('export').disabled = true;
    drawTrend([]);
  }
}

function chooseFields() {
  for (const group of form.querySelectorAll('[data-fields]')) {
    group.hidden = !group.dataset.fields.split(' ').includes(form.elements.report.value);
  }
}

const supplied = new URLSearchParams(location.search);
const saved = new URLSearchParams(localStorage.getItem(stateKey) ?? '');
for (const field of form.elements) {
  const value = supplied.get(field.name) ?? saved.get(field.name);
  if (field.name && value !== null) field.value = value;
}
chooseFields();

form.elements.report.onchange = () => { chooseFields(); render(); };
form.onsubmit = event => { event.preventDefault(); render(); };
function listPresets() {
  $('preset-list').replaceChildren(new Option('Select a preset', ''), ...[...presets.keys()].map(name => new Option(name, name)));
}
listPresets();
$('preset-list').onchange = () => {
  const name = $('preset-list').value;
  if (!presets.has(name)) return;
  for (const [key, value] of Object.entries(presets.get(name))) {
    if (form.elements[key]) form.elements[key].value = value;
  }
  $('preset-name').value = name;
  chooseFields();
  render();
};
$('save-query').onclick = () => {
  const name = $('preset-name').value.trim();
  if (!name) {
    $('preset-name').focus();
    return;
  }
  const query = queryValues();
  presets.set(name, query);
  while (presets.size > 20) presets.delete(presets.keys().next().value);
  localStorage.setItem('oculus.reports.presets', JSON.stringify([...presets]));
  localStorage.setItem(stateKey, new URLSearchParams(query).toString());
  listPresets();
  $('preset-list').value = name;
  toast('Preset saved in this browser.');
};

async function loadNotes(query) {
  const generation = ++noteGeneration;
  reportKey = undefined;
  try {
    const bytes = new TextEncoder().encode(new URLSearchParams(query).toString());
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const key = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    const response = await fetch('/api/demo/notes?query=' + key);
    if (!response.ok) throw new Error();
    const notes = await response.json();
    if (generation !== noteGeneration) return;
    reportKey = key;
    $('report-note-list').replaceChildren(...notes.map(note => {
      const item = document.createElement('li');
      item.textContent = note.text;
      return item;
    }));
  } catch {
    if (generation === noteGeneration) $('report-note-list').textContent = 'Report notes are unavailable.';
  }
}
$('report-notes').onsubmit = async event => {
  event.preventDefault();
  const text = $('report-note').value.trim();
  if (!reportKey || !text) return;
  try {
    const response = await fetch('/api/demo/notes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: reportKey, text })
    });
    if (!response.ok) throw new Error();
    $('report-note').value = '';
    await loadNotes(queryValues());
  } catch {
    $('reports-status').textContent = 'Could not save report note.';
  }
};
$('copy-query').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.origin + location.pathname + '?' + new URLSearchParams(queryValues()));
    toast('Report link copied.');
  } catch {
    $('reports-status').textContent = 'Clipboard unavailable.';
  }
};
$('export').onclick = () => {
  const url = URL.createObjectURL(new Blob([csv(exportRows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'oculus-report.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

$('export-chart').onclick = () => {
  const link = document.createElement('a');
  link.href = $('trend-chart').toDataURL('image/png');
  link.download = 'oculus-trends.png';
  link.click();
};

async function updateSupport(ticket, select) {
  select.disabled = true;
  try {
    const response = await fetch('/api/demo/support?' + new URLSearchParams({ id: ticket.id, status: select.value }), { method: 'PUT' });
    if (!response.ok) throw new Error();
    ticket.status = select.value;
    render();
  } catch {
    select.value = ticket.status;
    select.disabled = false;
    $('reports-status').textContent = 'Could not update the support request.';
  }
}

async function load() {
  const [response, support] = await Promise.all([fetch('/api/demo/events'), fetch('/api/demo/support')]);
  if (!response.ok) throw new Error('Could not load events.');
  allEvents = await response.json();
  tickets = support.ok ? await support.json() : [];
  applyRange();
}
function applyRange() {
  const range = getRange();
  events = allEvents.filter(event => event.time >= range.from);
  $('reports-status').textContent = events.length.toLocaleString() + ' events · ' + range.label.toLowerCase();
  render();
}
$('generate').onclick = async () => {
  $('generate').disabled = true;
  try {
    const response = await fetch('/api/demo/seed', { method: 'POST' });
    if (!response.ok) throw new Error('Could not generate sessions.');
    await load();
  } catch (error) {
    $('reports-status').textContent = error.message;
  } finally {
    $('generate').disabled = false;
  }
};
onRangeChange(applyRange);
load().catch(error => { $('reports-status').textContent = error.message; });
