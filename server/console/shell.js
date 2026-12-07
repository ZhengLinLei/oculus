// Shared console shell: top app bar, navigation drawer, date range, icons, snackbar.
// Pages import it as a module; markup is injected so every page stays in sync.

const paths = {
  menu: 'M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z',
  dashboard: 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z',
  reports: 'M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM9 17H7v-7h2v7zm4 0h-2V7h2v10zm4 0h-2v-4h2v4z',
  mood: 'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm3.5-9c.83 0 1.5-.67 1.5-1.5S16.33 8 15.5 8 14 8.67 14 9.5s.67 1.5 1.5 1.5zm-7 0c.83 0 1.5-.67 1.5-1.5S9.33 8 8.5 8 7 8.67 7 9.5 7.67 11 8.5 11zm3.5 6.5c2.33 0 4.31-1.46 5.11-3.5H6.89c.8 2.04 2.78 3.5 5.11 3.5z',
  speed: 'M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44zm-9.79 6.84a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z',
  cart: 'M7 18c-1.1 0-1.99.9-1.99 2S5.9 22 7 22s2-.9 2-2-.9-2-2-2zM1 2v2h2l3.6 7.59-1.35 2.45c-.16.28-.25.61-.25.96 0 1.1.9 2 2 2h12v-2H7.42c-.14 0-.25-.11-.25-.25l.03-.12.9-1.63h7.45c.75 0 1.41-.41 1.75-1.03l3.58-6.49A1.003 1.003 0 0 0 20 4H5.21l-.94-2H1zm16 16c-1.1 0-1.99.9-1.99 2s.89 2 1.99 2 2-.9 2-2-.9-2-2-2z',
  calendar: 'M20 3h-1V1h-2v2H7V1H5v2H4c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 18H4V8h16v13z',
  open: 'M19 19H5V5h7V3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z',
  info: 'M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z',
  up: 'M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z',
  down: 'M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z',
  play: 'M8 5v14l11-7z',
  pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
  rewind: 'M11 18V6l-8.5 6 8.5 6zm.5-6l8.5 6V6l-8.5 6z',
  forward: 'M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z',
  close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  code: 'M9.4 16.6L4.8 12l4.6-4.6L8 6l-6 6 6 6 1.4-1.4zm5.2 0l4.6-4.6-4.6-4.6L16 6l6 6-6 6-1.4-1.4z',
  search: 'M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
  refresh: 'M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
  download: 'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z',
  link: 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z',
  add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  replay: 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z',
  flag: 'M14.4 6L14 4H5v17h2v-7h5.6l.4 2h7V6z',
  touch: 'M9 11.24V7.5a2.5 2.5 0 0 1 5 0v3.74c1.21-.81 2-2.18 2-3.74C16 5.01 13.99 3 11.5 3S7 5.01 7 7.5c0 1.56.79 2.93 2 3.74zm9.84 4.63l-4.54-2.26c-.17-.07-.35-.11-.54-.11H13v-6c0-.83-.67-1.5-1.5-1.5S10 6.67 10 7.5v10.74l-3.43-.72c-.08-.01-.15-.03-.24-.03-.31 0-.59.13-.79.33l-.79.8 4.94 4.94c.27.27.65.44 1.06.44h6.79c.75 0 1.33-.55 1.44-1.28l.75-5.27c.01-.07.02-.14.02-.2 0-.62-.38-1.16-.91-1.38z',
  science: 'M19.8 18.4L14 10.67V6.5l1.35-1.69c.26-.33.03-.81-.39-.81H9.04c-.42 0-.65.48-.39.81L10 6.5v4.17L4.2 18.4c-.49.66-.02 1.6.8 1.6h14c.82 0 1.29-.94.8-1.6z',
  shield: 'M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z',
  history: 'M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z',
  heat: 'M3 3v8h8V3H3zm6 6H5V5h4v4zm-6 4v8h8v-8H3zm6 6H5v-4h4v4zm4-16v8h8V3h-8zm6 6h-4V5h4v4zm-6 4v8h8v-8h-8zm6 6h-4v-4h4v4z'
};

export function icon(name, className = 'icon') {
  return '<svg class="' + className + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="' + (paths[name] ?? '') + '"/></svg>';
}

export function iconNode(name, className) {
  const holder = document.createElement('span');
  holder.innerHTML = icon(name, className);
  return holder.firstChild;
}

const brandMark = '<svg class="brand-mark" viewBox="97.5 96 410 350" aria-hidden="true"><path d="M380.54 127.48A149 149 0 0 0 340.5 122L264.5 122A149 149 0 0 0 225.34 415L267.85 336L264.5 336A65 65 0 0 1 199.5 271A65 65 0 0 1 264.5 206L338.03 206Z" transform="translate(-8 15)" fill="#424649"/><path d="M380.54 127.48A149 149 0 0 0 340.5 122L264.5 122A149 149 0 0 0 225.34 415L267.85 336L264.5 336A65 65 0 0 1 199.5 271A65 65 0 0 1 264.5 206L338.03 206Z" transform="translate(8 -15) rotate(180 302.5 271)" fill="#424649"/></svg>';

const routes = [
  { href: '/dashboard', match: ['/dashboard'], label: 'Dashboard', icon: 'dashboard' },
  { href: '/reports', match: ['/reports'], label: 'Reports', icon: 'reports' },
  { href: '/mood', match: ['/mood'], label: 'Mood lab', icon: 'mood', meta: 'Beta' },
  { href: '/operations?demo', match: ['/operations'], label: 'Operations', icon: 'speed' }
];

export const ranges = [
  { key: '7d', label: 'Last 7 days', days: 7 },
  { key: '28d', label: 'Last 28 days', days: 28 },
  { key: '90d', label: 'Last 90 days', days: 90 },
  { key: 'all', label: 'All time', days: Infinity }
];
const rangeKey = 'oculus.console.range';
const listeners = new Set();

export function getRange(now = Date.now()) {
  const stored = (() => { try { return localStorage.getItem(rangeKey); } catch { return null; } })();
  const range = ranges.find(item => item.key === stored) ?? ranges[1];
  const from = Number.isFinite(range.days) ? now - range.days * 86_400_000 : -Infinity;
  return { ...range, from, to: now, previousFrom: Number.isFinite(range.days) ? from - range.days * 86_400_000 : -Infinity };
}

export function onRangeChange(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const longDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
function rangeDates(range) {
  if (!Number.isFinite(range.from)) return 'All recorded data';
  return shortDate.format(range.from) + ' – ' + longDate.format(range.to);
}

let snackbar;
let snackTimer;
export function toast(message) {
  if (!snackbar) {
    snackbar = document.createElement('div');
    snackbar.className = 'snackbar';
    snackbar.setAttribute('role', 'status');
    document.body.append(snackbar);
  }
  snackbar.textContent = message;
  snackbar.classList.add('show');
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => snackbar.classList.remove('show'), 3200);
}

export function emptyState(title, text, iconName = 'info') {
  const box = document.createElement('div');
  box.className = 'empty-state';
  box.innerHTML = '<span class="empty-icon">' + icon(iconName) + '</span><strong></strong><p></p>';
  box.querySelector('strong').textContent = title;
  box.querySelector('p').textContent = text;
  return box;
}

export const formatNumber = value => typeof value === 'number' ? value.toLocaleString(undefined, { maximumFractionDigits: 1 }) : value;

export function mountShell({ range = true } = {}) {
  if (document.body.classList.contains('has-shell')) return;
  const path = location.pathname;
  const topbar = document.createElement('header');
  topbar.className = 'topbar';
  topbar.innerHTML =
    '<button class="icon-btn nav-toggle" type="button" aria-label="Open navigation" aria-controls="console-nav" aria-expanded="false">' + icon('menu') + '</button>' +
    '<a class="brand" href="/dashboard">' + brandMark + '<span>Oculus <b>Analytics</b></span></a>' +
    '<span class="topbar-divider" aria-hidden="true"></span>' +
    '<label class="context-picker"><small>Property</small>' +
      '<select id="shell-property" aria-label="Property"><option value="demo">Demo store · local</option></select></label>' +
    '<span class="topbar-spacer"></span>' +
    (range ? '<label class="date-range" title="Date range">' + icon('calendar', 'icon s') +
      '<span class="range-dates" id="shell-range-dates"></span>' +
      '<select id="shell-range" aria-label="Date range">' + ranges.map(item => '<option value="' + item.key + '">' + item.label + '</option>').join('') + '</select></label>' : '') +
    '<a class="icon-btn hide-compact" href="/" target="_blank" rel="noopener" aria-label="Open demo store" data-tooltip="Open demo store" data-tooltip-pos="left">' + icon('open') + '</a>';

  const nav = document.createElement('nav');
  nav.className = 'rail';
  nav.id = 'console-nav';
  nav.setAttribute('aria-label', 'Primary');
  const items = routes.map(route => {
    const current = route.match.includes(path);
    return '<a href="' + route.href + '"' + (current ? ' aria-current="page"' : '') + '>' + icon(route.icon) +
      '<span>' + route.label + '</span>' + (route.meta ? '<span class="rail-meta">' + route.meta + '</span>' : '') + '</a>';
  }).join('');
  nav.innerHTML =
    '<div class="rail-mobile-head"><button class="icon-btn nav-close" type="button" aria-label="Close navigation">' + icon('close') + '</button>' +
      '<span class="brand">' + brandMark + '<span>Oculus</span></span></div>' +
    '<div class="rail-group">' + items + '</div>' +
    '<div class="rail-label">Instrumented site</div>' +
    '<div class="rail-group"><a href="/" target="_blank" rel="noopener">' + icon('cart') + '<span>Demo store</span>' + icon('open', 'icon xs rail-meta') + '</a></div>' +
    '<p class="rail-foot">Local demo server. Events stay on this machine.</p>';
  const scrim = document.createElement('div');
  scrim.className = 'rail-scrim';

  document.body.prepend(topbar, nav, scrim);
  document.body.classList.add('has-shell');

  const toggle = topbar.querySelector('.nav-toggle');
  const setOpen = open => {
    document.body.classList.toggle('nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    if (open) nav.querySelector('a')?.focus();
  };
  toggle.onclick = () => setOpen(!document.body.classList.contains('nav-open'));
  nav.querySelector('.nav-close').onclick = () => { setOpen(false); toggle.focus(); };
  scrim.onclick = () => setOpen(false);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('nav-open')) { setOpen(false); toggle.focus(); }
  });

  const select = topbar.querySelector('#shell-range');
  if (select) {
    const paint = () => {
      const current = getRange();
      select.value = current.key;
      topbar.querySelector('#shell-range-dates').textContent = rangeDates(current);
    };
    paint();
    select.onchange = () => {
      try { localStorage.setItem(rangeKey, select.value); } catch {}
      paint();
      for (const listener of listeners) listener(getRange());
    };
  }
}
