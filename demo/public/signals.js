// Signals section of the dashboard: clicks that did not work, click prediction, form fields, presence and help.
import { clickProblems, formFieldReport, helpOutcomeReport, helpReport, intentReport, presenceReport } from './signals-analytics.js';

const $ = id => document.getElementById(id);
const percent = value => value === null || value === undefined ? '—' : Math.round(value * 100) + '%';
const duration = ms => ms >= 60_000 ? Math.floor(ms / 60_000) + 'm ' + String(Math.round(ms % 60_000 / 1000)).padStart(2, '0') + 's'
  : (ms / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' s';
const round = value => typeof value === 'number' ? Math.round(value * 10) / 10 : value;

function rows(bodyId, data, empty, numericFrom = 1) {
  const body = $(bodyId);
  body.replaceChildren();
  if (!data.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = body.closest('table').querySelectorAll('thead th').length;
    cell.className = 'empty';
    cell.textContent = empty;
    return;
  }
  for (const values of data) {
    const row = body.insertRow();
    values.forEach((value, index) => {
      const cell = row.insertCell();
      cell.textContent = round(value);
      cell.className = index >= numericFrom ? 'num' : 'cell-target';
    });
  }
}

export function renderSignals(events) {
  rows('problem-rows', clickProblems(events).slice(0, 15).map(row => [row.target, row.dead, row.error, row.rage, row.miss]),
    'No dead clicks, error clicks or touch trouble in this selection.');

  const intent = intentReport(events);
  $('intent-summary').textContent = intent.predicted
    ? intent.predicted + ' predicted clicks · ' + percent(intent.precision) + ' came true · ' + intent.other + ' went to another control' +
      (intent.decided !== null ? ' (' + percent(intent.decided) + ' right when the visitor acted)' : '') +
      (intent.leadMs ? ' · predicted ' + Math.round(intent.leadMs) + ' ms before the click on average' : '')
    : 'No predictions yet. Turn on clickIntent to predict clicks from cursor motion.';
  rows('intent-rows', intent.targets.slice(0, 12).map(row => [row.target, row.predicted, row.clicked, row.other, percent(row.probability)]),
    'No predicted clicks in this selection.');
  rows('intent-visitors', intent.visitors.slice(0, 8).map(row => [
    row.visitor.slice(0, 8), row.predictions, percent(row.accuracy), percent(row.probability) + ' → ' + percent(row.adjusted)
  ]), 'Per-visitor accuracy appears once the SDK reports it (clickIntent).');
  const calibration = $('intent-calibration');
  calibration.replaceChildren(...intent.buckets.map(bucket => {
    const item = document.createElement('div');
    item.className = 'calibration-row';
    const label = document.createElement('span');
    label.textContent = Math.round(bucket.from * 100) + '–' + Math.round(bucket.to * 100) + '%';
    const bar = document.createElement('span');
    bar.className = 'calibration-bar';
    const actual = document.createElement('b');
    actual.style.width = 100 * bucket.clicked / bucket.predicted + '%';
    const expected = document.createElement('i');
    expected.style.left = 100 * bucket.expected / bucket.predicted + '%';
    expected.title = 'Expected ' + percent(bucket.expected / bucket.predicted);
    bar.append(actual, expected);
    const value = document.createElement('span');
    value.className = 'num';
    value.textContent = percent(bucket.clicked / bucket.predicted) + ' of ' + bucket.predicted;
    item.append(label, bar, value);
    return item;
  }));
  if (!intent.buckets.length) calibration.textContent = 'Calibration appears once predictions are resolved.';

  rows('field-rows', formFieldReport(events).slice(0, 20).map(row => [
    row.form, row.field, row.visits, duration(row.meanMs), row.corrections, percent(row.invalidRate), percent(row.emptyRate), row.abandoned
  ]), 'No form field visits yet. Fields of annotated forms are reported on blur.', 2);

  const presence = presenceReport(events);
  const metrics = [
    ['Reloads', presence.reloads, presence.views ? percent(presence.reloads / presence.views) + ' of page views' : ''],
    ['Back/forward returns', presence.backForward, ''],
    ['Left the page', presence.leaves, ''],
    ['Came back', presence.returns, presence.returns ? 'away ' + duration(presence.awayMs / presence.returns) + ' on average' : ''],
    ['AFK stretches', presence.idleStretches, presence.idleStretches ? duration(presence.idleMs) + ' in total' : ''],
    ['Pinch-zooms', presence.zooms, 'text or targets may be too small']
  ];
  $('presence').replaceChildren(...metrics.map(([label, value, detail]) => {
    const group = document.createElement('div');
    const term = document.createElement('dt');
    term.textContent = label;
    const description = document.createElement('dd');
    description.textContent = value.toLocaleString();
    group.append(term, description);
    if (detail) {
      const small = document.createElement('small');
      small.textContent = detail;
      group.append(small);
    }
    return group;
  }));

  rows('help-rows', helpReport(events).map(row => [row.trigger, row.shown, row.accepted, row.dismissed, row.held_out]),
    'No help offers yet. Add oculus/help to the page.');
  const outcomes = helpOutcomeReport(events);
  const labels = { accepted: 'Accepted', dismissed: 'Dismissed', ignored: 'Left open', held_out: 'Held out (no offer)' };
  rows('help-outcomes', outcomes.rows.map(row => [
    labels[row.offer], row.total, percent(row.progressRate), row.stuck, row.left, row.timeout
  ]), 'No outcomes yet. Each offer is followed for a minute (outcomeMs).');
  $('help-lift').textContent = outcomes.lift !== null
    ? 'Offered help: ' + percent(outcomes.offeredRate) + ' progressed, held out: ' + percent(outcomes.heldOutRate) +
      ' · difference ' + (outcomes.lift >= 0 ? '+' : '') + Math.round(outcomes.lift * 100) + ' points'
    : 'Set holdout (e.g. 0.2) to keep a control group: only offered-versus-held-out says whether offering help changes anything. ' +
      'Accepted versus dismissed compares visitors who chose differently.';
}
