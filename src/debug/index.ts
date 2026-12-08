// Oculus debug addon. Shipped as `@zhenglinlei/oculus/debug` (dist/debug.mjs) and as a classic script
// (dist/oculus-debug.js, load it after oculus.js). A developer tool: a panel with the tracker's live state,
// an annotation checker and the outgoing payloads, plus the debug view overlay. All of it renders in one
// shadow root with its own styles, is excluded from capture and mood reading, and sends nothing.
import { Oculus, createMoodReader, inspectAnnotations, inspectAutoTargets } from '../index.js';
import type { MoodReader, MoodReading } from '../index.js';
import { css } from './styles.js';
import { createDebugView } from './view.js';


export interface DebugOptions {
  /** The tracker to inspect. Default: the most recently created one, looked up on every refresh. */
  oculus?: Oculus;
  /** Show the floating launcher button while the panel is closed. Default true. */
  launcher?: boolean;
  /** Shift+D toggles the debug view. Default true. */
  hotkey?: boolean;
  /** Extra Overview rows, read on every refresh, e.g. how your consent banner stored its choice. */
  info?: () => Record<string, string>;
  /** Extra Overview buttons, e.g. "Open cookie settings". */
  actions?: { label: string; run: () => void }[];
  /** sessionStorage key that keeps the panel, tab and view state across reloads; null keeps nothing. */
  storageKey?: string | null;
}

export interface DebugHandle {
  open(): void;
  close(): void;
  /** Turns the debug view overlay on or off. */
  setView(on: boolean): void;
  readonly isOpen: boolean;
  readonly viewEnabled: boolean;
  /** Removes everything the addon added and stops its listeners. */
  destroy(): void;
}

type Tab = 'overview' | 'annotations' | 'payloads';
const TABS: Tab[] = ['overview', 'annotations', 'payloads'];
const REQUEST_KEY = 'oculus.debug.requested';
let active: DebugHandle | undefined;

/** The handle of the attached debug tools, if any. */
export function attachedDebug(): DebugHandle | undefined {
  return active;
}

function storage(): Storage | undefined {
  try { return sessionStorage; } catch { return undefined; }
}

/**
 * Whether the page asked for the debug tools: `?oculus_debug=1` turns the request on for this tab
 * (sessionStorage), `?oculus_debug=0` turns it off.
 */
export function debugRequested(): boolean {
  const store = storage();
  const flag = new URLSearchParams(location.search).get('oculus_debug');
  if (flag !== null) {
    if (flag === '0' || flag === 'false') store?.removeItem(REQUEST_KEY);
    else store?.setItem(REQUEST_KEY, '1');
  }
  return store?.getItem(REQUEST_KEY) === '1';
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {},
  ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('aria-') || key === 'role' || key.startsWith('data-')) element.setAttribute(key, String(value));
    else (element as unknown as Record<string, unknown>)[key] = value;
  }
  element.append(...children);
  return element;
}

const badge = (text: string, tone = '') => el('span', { className: 'badge' + (tone ? ' ' + tone : '') }, text);

/** Adds the debug panel and view to the page, replacing tools attached earlier. The handle removes them again. */
export function attachDebug(options: DebugOptions = {}): DebugHandle {
  active?.destroy();
  const storageKey = options.storageKey === undefined ? 'oculus.debug.v1' : options.storageKey;
  const saved = (() => {
    try { return JSON.parse((storageKey && storage()?.getItem(storageKey)) || '{}') as { open?: boolean; view?: boolean; tab?: Tab }; }
    catch { return {}; }
  })();
  const state = { open: false, view: false, tab: (TABS.includes(saved.tab!) ? saved.tab : 'overview') as Tab, logPayloads: true };
  const payloads = { batches: 0, events: 0, lastKinds: [] as string[] };
  const listeners = new AbortController();
  const tracker = () => options.oculus ?? Oculus.latest();

  // One host element; everything else lives in its shadow root.
  const host = document.createElement('oculus-debug');
  host.setAttribute('oculus-exclude', '');
  host.setAttribute('data-mood-ignore', '');
  host.setAttribute('data-oculus-debug', '');
  const shadow = host.attachShadow({ mode: 'open' });
  const root = el('div', { className: 'root' });
  shadow.append(el('style', {}, css), root);

  // Mood: a local, non-reflecting reader so the page's own data-mood and --mood stay untouched.
  let reading: MoodReading | null = null;
  let reader: MoodReader | undefined;
  let disconnectModel: (() => void) | undefined;
  const syncReader = () => {
    const needed = state.open || state.view;
    if (needed && !reader) {
      reader = createMoodReader({ reflect: false, baselineKey: null, onReading: next => { reading = next; } });
      disconnectModel = tracker()?.connectMoodReader(reader);
      reader.start();
    } else if (!needed && reader) {
      disconnectModel?.();
      disconnectModel = undefined;
      reader.stop();
      reader = undefined;
      reading = null;
    }
  };

  const view = createDebugView(root, {
    mood: () => reading,
    stats: () => ({ recording: isRecording(), ...payloads }),
    accuracy: () => tracker()?.intentAccuracy() ?? null
  });

  // Launcher.
  const dot = el('span', { className: 'dot', 'aria-hidden': 'true' });
  const launcher = el('button', { className: 'launcher', type: 'button', 'aria-expanded': 'false' }, dot, 'Oculus debug');
  if (options.launcher === false) launcher.hidden = true;

  // Panel.
  const summary = el('span', { className: 'caption' }, 'Recording off');
  const closeButton = el('button', { className: 'icon', type: 'button', 'aria-label': 'Close debug panel' }, '×');
  const panel = el('section', { className: 'panel', role: 'dialog', 'aria-label': 'Oculus debug', hidden: true },
    el('header', { className: 'head' }, el('div', {}, el('strong', {}, 'Oculus / debug'), summary), closeButton));
  const payloadCount = badge('0');
  const tabButtons = new Map<Tab, HTMLButtonElement>();
  const tabPanels = new Map<Tab, HTMLElement>();
  const tablist = el('div', { className: 'tabs', role: 'tablist', 'aria-label': 'Debug sections' });
  for (const tab of TABS) {
    const id = 'oculus-debug-' + tab;
    const button = el('button', { type: 'button', role: 'tab', id: id + '-tab', 'aria-controls': id }, tab[0].toUpperCase() + tab.slice(1));
    if (tab === 'payloads') button.append(payloadCount);
    const body = el('div', { className: 'body', role: 'tabpanel', id, 'aria-labelledby': id + '-tab' });
    tabButtons.set(tab, button);
    tabPanels.set(tab, body);
    tablist.append(button);
  }
  panel.append(tablist, ...tabPanels.values());
  const highlight = el('div', { className: 'highlight', hidden: true });
  root.append(launcher, panel, highlight);

  // Overview.
  const kv = el('dl', { className: 'kv' });
  const viewSwitch = el('input', { type: 'checkbox' });
  tabPanels.get('overview')!.append(
    kv,
    el('div', { className: 'row between' },
      el('label', { className: 'switch' }, viewSwitch, 'Debug view'),
      el('span', { className: 'caption' }, 'Mood, cursor prediction, click intent. ', el('kbd', {}, 'Shift'), '+', el('kbd', {}, 'D'))),
    ...(options.actions?.length
      ? [el('div', { className: 'row' }, ...options.actions.map(action => {
        const button = el('button', { className: 'btn', type: 'button' }, action.label);
        button.addEventListener('click', () => action.run());
        return button;
      }))]
      : []),
    el('p', { className: 'caption' }, 'Local developer tool: nothing shown here is sent anywhere.'));

  function isRecording() {
    const info = tracker()?.inspect();
    return !!info?.started;
  }

  function renderOverview() {
    const oculus = tracker();
    const info = oculus?.inspect();
    const moodNow = reading?.mood ? `${reading.mood} ${reading.score.toFixed(2)}` : reading ? 'neutral' : '—';
    const rows: [string, Node | string][] = info ? [
      ['Recording', info.started ? badge('On', 'green') : info.privacySignal ? badge('Blocked · GPC', 'amber') : badge('Off')],
      ['Mood', info.features.mood ? (info.moodConsent ? badge(info.started ? 'On · reported' : 'Consented', 'green') : badge('No consent')) : badge('Disabled')],
      ['Mood now', moodNow],
      ['Page', info.page || '—'],
      ['Visitor', info.visitorId ?? '—'],
      ['Session', info.sessionId ?? '—'],
      ['Endpoint', info.endpoint],
      ['Pending', String(info.pendingEvents)],
      ['Receiver', Array.isArray(info.receiver) ? info.receiver.length + ' kinds' : info.receiver ?? 'unknown'],
      ['Mood model', ['none', 'unknown', undefined].includes(info.receiverMoodModel) ? 'front-end weights' : info.receiverMoodModel + ' (server)'],
      ...(info.unsupportedEvents ? [['Left out', String(info.unsupportedEvents)] as [string, string]] : []),
      ['Sent', `${payloads.batches} batches · ${payloads.events} events`],
      ['Features', Object.entries(info.features).filter(([, on]) => on).map(([name]) => name).join(' ') || '—']
    ] : [['Tracker', 'No Oculus instance yet']];
    for (const [label, value] of Object.entries(options.info?.() ?? {})) rows.push([label, value]);
    kv.replaceChildren(...rows.map(([label, value]) => el('div', {}, el('dt', {}, label), el('dd', {}, value))));
    summary.textContent = (info?.started ? 'Recording' : info?.privacySignal ? 'GPC blocks capture' : 'Recording off') +
      ' · ' + payloads.batches + ' batches sent';
    dot.className = 'dot' + (info?.started ? ' live' : info?.privacySignal ? ' blocked' : '');
    payloadCount.textContent = String(payloads.batches);
  }

  // Annotations.
  const issueList = el('ul', { className: 'list', 'aria-live': 'polite' });
  const autoList = el('ul', { className: 'list' });
  const scanButton = el('button', { className: 'btn', type: 'button' }, 'Scan page');
  tabPanels.get('annotations')!.append(
    el('div', { className: 'row between' },
      el('span', { className: 'caption' }, 'Checks ', el('code', {}, 'oculus-*'), ' attributes for invalid, duplicate or unsectioned labels.'),
      scanButton),
    issueList,
    el('p', { className: 'section-title' }, 'Auto-captured targets'),
    autoList);
  let marked: Element | undefined;
  function locate(element: Element) {
    marked = element;
    element.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    highlight.hidden = false;
    const follow = () => {
      if (marked !== element || highlight.hidden) return;
      const rect = element.getBoundingClientRect();
      Object.assign(highlight.style, { left: rect.left - 4 + 'px', top: rect.top - 4 + 'px', width: rect.width + 8 + 'px', height: rect.height + 8 + 'px' });
      requestAnimationFrame(follow);
    };
    follow();
  }
  function clearHighlight() {
    marked = undefined;
    highlight.hidden = true;
  }
  const issueRow = (label: string, text: string, tone: string, element: Element) => {
    const button = el('button', { className: 'locate', type: 'button', title: 'Scroll to the element' }, badge(label, tone), el('span', { className: 'mono' }, text));
    button.addEventListener('click', () => locate(element));
    return el('li', {}, button);
  };
  function scanPage() {
    clearHighlight();
    const issues = inspectAnnotations(document).filter(issue => !host.contains(issue.element));
    issueList.replaceChildren(...(issues.length
      ? issues.map(issue => issueRow(issue.issue.replaceAll('_', ' '), issue.target.kind + '/' + issue.target.id, 'amber', issue.element))
      : [el('li', {}, badge('Pass', 'green'), ' No annotation issues found.')]));
    const derived = inspectAutoTargets(document).filter(item => !item.element.closest('[oculus-exclude]'));
    const duplicates = derived.filter(item => item.duplicate);
    const enabled = tracker()?.inspect().features.autoCapture;
    autoList.replaceChildren(
      el('li', { className: 'empty' }, `${derived.length} unannotated elements would get derived IDs` +
        (enabled ? '' : ' (autoCapture is off, so they are not recorded)') + '.'),
      ...duplicates.slice(0, 30).map(item => issueRow('duplicate', item.target.kind + '/' + item.target.id, 'blue', item.element)));
  }
  scanButton.addEventListener('click', scanPage);

  // Payloads.
  const logSwitch = el('input', { type: 'checkbox', checked: true });
  const clearButton = el('button', { className: 'btn', type: 'button' }, 'Clear');
  const log = el('ol', { className: 'list log' });
  tabPanels.get('payloads')!.append(
    el('div', { className: 'row between' }, el('label', { className: 'switch' }, logSwitch, 'Log outgoing payloads'), clearButton), log);
  const emptyLog = () => log.replaceChildren(el('li', { className: 'empty' }, 'No payloads yet. Start recording and interact with the page.'));
  emptyLog();
  logSwitch.addEventListener('change', () => { state.logPayloads = logSwitch.checked; });
  clearButton.addEventListener('click', emptyLog);

  function onBatch(body: string) {
    let batch: { events?: { kind: string }[] };
    try { batch = JSON.parse(body); } catch { return; }
    const events = batch.events ?? [];
    payloads.batches++;
    payloads.events += events.length;
    payloads.lastKinds = [...new Set(events.map(event => event.kind))].slice(0, 4);
    if (state.open) queueMicrotask(renderOverview);
    if (!state.logPayloads) return;
    log.querySelector('.empty')?.remove();
    const kinds = new Map<string, number>();
    for (const event of events) kinds.set(event.kind, (kinds.get(event.kind) ?? 0) + 1);
    const pre = el('pre', {}, JSON.stringify(batch, null, 2));
    log.prepend(el('li', {}, el('details', {},
      el('summary', {}, badge(events.length + ' events', 'blue'),
        el('span', { className: 'grow' }, [...kinds].map(([kind, count]) => kind + (count > 1 ? ' ×' + count : '')).join(', ')),
        el('span', { className: 'caption' }, new Date().toLocaleTimeString() + ' · ' + (body.length / 1024).toFixed(1) + ' kB')),
      pre)));
    while (log.children.length > 30) log.lastChild!.remove();
  }
  // The tracker may be created after the addon; bind to whichever one is current.
  let bound: Oculus | undefined;
  let unbind: (() => void) | undefined;
  function bind() {
    const current = tracker();
    if (current === bound) return;
    unbind?.();
    bound = current;
    unbind = current?.onBatch(onBatch);
  }

  // State.
  function save() {
    if (!storageKey) return;
    try { storage()?.setItem(storageKey, JSON.stringify({ open: state.open, view: state.view, tab: state.tab })); } catch { /* not kept */ }
  }
  function selectTab(tab: Tab) {
    state.tab = tab;
    for (const [name, button] of tabButtons) {
      const selected = name === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      tabPanels.get(name)!.hidden = !selected;
    }
    if (tab !== 'annotations') clearHighlight();
    if (tab === 'annotations' && !issueList.childElementCount) scanPage();
    save();
  }
  TABS.forEach((tab, index) => {
    const button = tabButtons.get(tab)!;
    button.addEventListener('click', () => selectTab(tab));
    button.addEventListener('keydown', event => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      const next = TABS[(index + step + TABS.length) % TABS.length];
      selectTab(next);
      tabButtons.get(next)!.focus();
    });
  });

  let refresh: number | undefined;
  function setOpen(open: boolean) {
    state.open = open;
    panel.hidden = !open;
    launcher.hidden = open || options.launcher === false;
    launcher.setAttribute('aria-expanded', String(open));
    if (!open) clearHighlight();
    window.clearInterval(refresh);
    if (open) {
      bind();
      renderOverview();
      refresh = window.setInterval(() => { bind(); renderOverview(); }, 1000);
    }
    syncReader();
    save();
  }
  function setView(on: boolean) {
    state.view = on;
    viewSwitch.checked = on;
    if (on) view.enable();
    else view.disable();
    syncReader();
    save();
  }

  launcher.addEventListener('click', () => { setOpen(true); closeButton.focus(); });
  closeButton.addEventListener('click', () => { setOpen(false); if (!launcher.hidden) launcher.focus(); });
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    setOpen(false);
    if (!launcher.hidden) launcher.focus();
  });
  viewSwitch.addEventListener('change', () => setView(viewSwitch.checked));
  if (options.hotkey !== false) {
    addEventListener('keydown', event => {
      const target = event.composedPath()[0];
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]')) return;
      if (event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'd') setView(!state.view);
    }, { signal: listeners.signal });
  }
  // Batches flow even while the panel is closed, so the counters and log stay complete.
  const binder = window.setInterval(bind, 1000);
  bind();

  (document.body ?? document.documentElement).append(host);
  selectTab(state.tab);
  setOpen(!!saved.open);
  setView(!!saved.view);

  const handle: DebugHandle = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    setView,
    get isOpen() { return state.open; },
    get viewEnabled() { return state.view; },
    destroy() {
      view.disable();
      reader?.stop();
      reader = undefined;
      window.clearInterval(refresh);
      window.clearInterval(binder);
      unbind?.();
      listeners.abort();
      host.remove();
      if (active === handle) active = undefined;
    }
  };
  active = handle;
  return handle;
}

