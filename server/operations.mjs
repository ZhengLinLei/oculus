import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { friction, moodSignals, sessionsOf } from '../analytics/analytics.js';
import { accepts, csv } from '../analytics/reports.js';

const day = 86_400_000;
// Mood states have their own alert, so they are left out of the generic friction count.
const moodSignalNames = new Set(Object.values(moodSignals));

function windowMetrics(events, from, until, goal) {
  const relevant = events.filter(event => event.time >= from && event.time < until);
  const sessions = sessionsOf(relevant);
  const sessionsWith = test => sessions.filter(group => group.some(test)).length;
  return {
    sessions: sessions.length,
    conversions: sessionsWith(event => accepts(event, goal)),
    abandonment: sessionsWith(event => event.kind === 'form_abandon'),
    signals: friction(relevant).reduce((sum, item) => sum + (moodSignalNames.has(item.signal) ? 0 : item.count), 0),
    frustrated: sessionsWith(event => event.kind === 'mood' && event.mood === 'frustrated')
  };
}

const alerts = [
  ['conversions', 'conversion_drop', -1],
  ['abandonment', 'abandonment_increase', 1],
  ['signals', 'friction_increase', 1],
  ['frustrated', 'frustration_increase', 1]
];

export function operationalReport(events, { now = Date.now(), periodMs = day, goal = 'account_created', minimum = 5, threshold = .15 } = {}) {
  const previous = windowMetrics(events, now - 2 * periodMs, now - periodMs, goal);
  const current = windowMetrics(events, now - periodMs, now, goal);
  const findings = [];
  if (current.sessions >= minimum && previous.sessions >= minimum) {
    for (const [field, label, direction] of alerts) {
      const delta = current[field] / current.sessions - previous[field] / previous.sessions;
      if (delta * direction >= threshold) findings.push({ kind: label, delta });
    }
  }
  return { time: now, periodMs, goal, previous, current, findings };
}

export async function publishOperationalReport(report, options, deliver = fetch) {
  if (options.directory) {
    await mkdir(options.directory, { recursive: true, mode: 0o700 });
    const data = [['window', 'sessions', 'conversions', 'abandonment', 'friction', 'frustrated']];
    for (const window of ['previous', 'current']) {
      const row = report[window];
      data.push([window, row.sessions, row.conversions, row.abandonment, row.signals, row.frustrated]);
    }
    const path = join(options.directory, String(report.time) + '.csv');
    await writeFile(path + '.next', csv(data), { mode: 0o600 });
    await rename(path + '.next', path);
  }
  if (options.webhook && report.findings.length) {
    const url = new URL(options.webhook);
    if (url.protocol !== 'https:' || url.username || url.password) throw new TypeError('Expected an HTTPS webhook URL');
    const response = await deliver(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report)
    });
    if (!response.ok) throw new Error('Webhook request failed with status ' + response.status);
  }
}

/**
 * Suppresses a finding kind that was already delivered within `cooldownMs`, so a persisting
 * regression alerts once per cooldown instead of on every scheduled report.
 */
export function alertCooldown(cooldownMs = day) {
  const delivered = new Map();
  return {
    fresh: (report) => ({ ...report, findings: report.findings.filter(finding =>
      report.time - (delivered.get(finding.kind) ?? -Infinity) >= cooldownMs) }),
    delivered(report) {
      for (const finding of report.findings) delivered.set(finding.kind, report.time);
    }
  };
}

export function startOperations({ loadEvents, ...options }) {
  const interval = options.intervalMs ?? day;
  if (!Number.isSafeInteger(interval) || interval < 60_000 || interval > 2_147_483_647) {
    throw new RangeError('Operational report interval must be between one minute and 24.8 days');
  }
  const cooldown = alertCooldown(options.alertCooldownMs ?? day);
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const report = cooldown.fresh(operationalReport(await loadEvents(), options));
      await publishOperationalReport(report, options);
      cooldown.delivered(report);
    } catch (error) {
      console.error('Operational report failed:', error.message);
    } finally {
      running = false;
    }
  }, interval);
  timer.unref();
  return () => clearInterval(timer);
}
