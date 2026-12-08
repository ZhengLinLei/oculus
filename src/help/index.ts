// Ready-to-use help component. Shipped as `@zhenglinlei/oculus/help` (dist/help.mjs) and as a classic script
// (dist/oculus-help.js, load it after oculus.js). It watches the visitor's mood on the device and, when someone
// looks frustrated or confused (or presses a disabled control, or rage-clicks), offers a short contextual tip
// next to the control they were working on. It renders in its own shadow root and reports only what the
// visitor did with the offer (`help` events), through the tracker you pass.
import { MOOD_ALERT, Oculus, createMoodReader } from '../index.js';
import type { MoodReader, MoodReading } from '../index.js';

type Trigger = 'frustrated' | 'confused' | 'lost' | 'disabled' | 'rage' | 'error';
type Offer = 'accepted' | 'dismissed' | 'ignored' | 'held_out';
type Outcome = 'progressed' | 'stuck' | 'left' | 'timeout';
type TargetLike = { kind: 'section' | 'img' | 'btn' | 'header' | 'a' | 'tag' | 'form'; id: string };

export interface HelpOptions {
  /** Tracker that receives `help` events and whose mood consent gates the component. Default `Oculus.latest()`. */
  oculus?: Oculus;
  /**
   * Tips by target, as `kind/id` of an `oculus-*` annotation (for example `btn/pay`) or as a CSS selector.
   * The first matching key wins. Without a match the component shows `fallback`.
   */
  tips?: Record<string, string>;
  /** Shown when no tip matches. Default: a generic offer. `null` shows nothing without a matching tip. */
  fallback?: string | null;
  /** What happens on "Get help": a link to open, or a function (open chat, show docs). Without it the button only closes. */
  action?: { label?: string; href?: string; run?: (context: HelpContext) => void };
  /** Signals that may open the help. Default: frustrated, confused, disabled and rage. */
  triggers?: Trigger[];
  /** Minimum mood score. Default `MOOD_ALERT` (0.65). */
  threshold?: number;
  /** At most this many offers per page load. Default 2. */
  maxPerPage?: number;
  /** Quiet time after an offer is closed. Default 30 s. */
  cooldownMs?: number;
  /** Only run while the tracker has mood consent. Default true; set false only for purely local use you have consent for. */
  requireConsent?: boolean;
  /** Element to observe. Default the document. */
  scope?: Element;
  /**
   * Share of triggers, from 0 to 0.5, that get no offer and are only measured (`held_out`): the control group that
   * says whether offering help changes what happens next. Default 0.
   */
  holdout?: number;
  /** How long after a trigger to wait for progress before reporting `timeout`. Default 60 s. */
  outcomeMs?: number;
  /**
   * CSS selector for controls whose use means the visitor moved on (for example `[oculus-btn="pay"]`). Submitting a
   * form, an SPA navigation, using the control the offer pointed at once it works, and `progress()` also count.
   */
  goal?: string;
  /** Colours of the callout. */
  theme?: { background?: string; text?: string; accent?: string; font?: string };
}

export interface HelpContext {
  trigger: Trigger;
  target?: TargetLike;
  element?: Element;
  message: string;
}

export interface HelpHandle {
  /** Opens the callout now, e.g. from your own trigger. */
  show(message: string, element?: Element): void;
  dismiss(): void;
  /** Tell the component the visitor got where they were going (e.g. after a confirmed payment). */
  progress(): void;
  readonly open: boolean;
  destroy(): void;
}

const css = `
:host { all: initial; }
.callout {
  position: fixed; z-index: 2147483000; max-width: min(320px, calc(100vw - 24px)); box-sizing: border-box; padding: 14px 16px;
  background: var(--bg); color: var(--text); font: 14px/1.45 var(--font); border-left: 3px solid var(--accent);
  box-shadow: 0 8px 28px rgba(0,0,0,.28); animation: in .18s ease-out;
}
.callout[hidden] { display: none; }
p { margin: 0 0 12px; }
.title { margin: 0 0 4px; font-weight: 700; font-size: 13px; letter-spacing: .02em; text-transform: uppercase; color: var(--accent); }
.actions { display: flex; gap: 8px; flex-wrap: wrap; }
button { font: inherit; font-size: 13px; padding: 7px 12px; cursor: pointer; border: 1px solid var(--accent); }
.primary { background: var(--accent); color: var(--bg); font-weight: 700; }
.secondary { background: transparent; color: var(--text); border-color: rgba(127,127,127,.5); }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@keyframes in { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { .callout { animation: none; } }
`;

const KINDS: TargetLike['kind'][] = ['btn', 'a', 'form', 'section', 'tag', 'img', 'header'];

function annotationOf(element: Element | null | undefined): TargetLike | undefined {
  for (let node = element ?? null; node; node = node.parentElement) {
    for (const kind of KINDS) {
      const id = node.getAttribute('oculus-' + kind);
      if (id && /^[a-zA-Z0-9._:/-]{1,80}$/.test(id)) return { kind, id };
    }
  }
}

function tipFor(tips: Record<string, string>, element: Element | undefined): string | undefined {
  if (!element) return;
  for (let node: Element | null = element; node; node = node.parentElement) {
    for (const kind of KINDS) {
      const id = node.getAttribute('oculus-' + kind);
      if (id && tips[kind + '/' + id] !== undefined) return tips[kind + '/' + id];
    }
  }
  for (const [key, tip] of Object.entries(tips)) {
    if (key.includes('/') && !/[\s.#[\]:>]/.test(key)) continue;
    try {
      if (element.closest(key)) return tip;
    } catch {
      // Not a selector.
    }
  }
}

/** Adds the help component to the page. The handle removes it again. */
export function attachHelp(options: HelpOptions = {}): HelpHandle {
  const triggers = new Set<Trigger>(options.triggers ?? ['frustrated', 'confused', 'disabled', 'rage', 'error']);
  const threshold = options.threshold ?? MOOD_ALERT;
  const maxPerPage = options.maxPerPage ?? 2;
  const cooldownMs = options.cooldownMs ?? 30_000;
  const fallback = options.fallback === undefined ? 'Something not working as expected? We can help you finish.' : options.fallback;
  const tracker = () => options.oculus ?? Oculus.latest();

  const host = document.createElement('oculus-help');
  host.setAttribute('oculus-exclude', '');
  host.setAttribute('data-mood-ignore', '');
  const shadow = host.attachShadow({ mode: 'open' });
  const theme = options.theme ?? {};
  const style = document.createElement('style');
  style.textContent = css;
  const callout = document.createElement('div');
  callout.className = 'callout';
  callout.setAttribute('role', 'dialog');
  callout.setAttribute('aria-live', 'polite');
  callout.setAttribute('aria-label', 'Help');
  callout.hidden = true;
  callout.style.setProperty('--bg', theme.background ?? '#111214');
  callout.style.setProperty('--text', theme.text ?? '#f4f4f0');
  callout.style.setProperty('--accent', theme.accent ?? '#c8ff00');
  callout.style.setProperty('--font', theme.font ?? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif');
  const title = document.createElement('p');
  title.className = 'title';
  title.textContent = 'Need a hand?';
  const text = document.createElement('p');
  const actions = document.createElement('div');
  actions.className = 'actions';
  const accept = document.createElement('button');
  accept.type = 'button';
  accept.className = 'primary';
  accept.textContent = options.action?.label ?? (options.action ? 'Get help' : 'Thanks');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'secondary';
  close.textContent = 'Dismiss';
  actions.append(accept, close);
  callout.append(title, text, actions);
  shadow.append(style, callout);

  let shown = 0;
  let quietUntil = 0;
  let current: HelpContext | undefined;
  let reader: MoodReader | undefined;
  let signals: { tracker: Oculus; stop: () => void } | undefined;
  const listeners = new AbortController();
  const holdout = Math.min(0.5, Math.max(0, options.holdout ?? 0));
  const outcomeMs = options.outcomeMs ?? 60_000;
  // The offer being followed up: what the visitor did with it, and what happened next.
  let pending: { context: HelpContext; offer: Offer; since: number; timer: number } | undefined;

  function report(state: 'shown' | 'accepted' | 'dismissed' | 'held_out', context: HelpContext) {
    const trigger = context.trigger;
    try {
      tracker()?.trackHelp(state, trigger, context.target);
    } catch {
      // A tracker that is stopped or a target the tracker refuses: the help itself still works.
    }
  }

  function follow(context: HelpContext, offer: Offer) {
    settle('timeout');
    pending = { context, offer, since: performance.now(), timer: window.setTimeout(() => settle('timeout'), outcomeMs) };
  }

  function settle(outcome: Outcome) {
    const followed = pending;
    if (!followed) return;
    pending = undefined;
    window.clearTimeout(followed.timer);
    const oculus = tracker();
    try {
      oculus?.trackHelpOutcome(followed.offer, outcome, followed.context.trigger, Math.round(performance.now() - followed.since),
        followed.context.target);
      // Leaving: send now, while the page can still use keepalive.
      if (outcome === 'left') void oculus?.flush();
    } catch {
      // As above.
    }
  }

  const works = (element: Element) => !element.matches(':disabled') && element.closest('[aria-disabled="true"]') === null;
  function progressed(element: Element | null) {
    if (!pending || !element || host.contains(element)) return;
    const offered = pending.context.element;
    const control = element.closest('button, a[href], [role="button"], input[type="submit"]');
    const onGoal = options.goal ? element.closest(options.goal) : null;
    const onOffered = control && offered && (control === offered || control.contains(offered) || offered.contains(control));
    if ((onGoal && works(onGoal)) || (onOffered && works(control))) settle('progressed');
  }
  const listen = { capture: true, signal: listeners.signal };
  document.addEventListener('click', event => progressed(event.target instanceof Element ? event.target : null), listen);
  document.addEventListener('submit', () => settle('progressed'), listen);
  addEventListener('hashchange', () => settle('progressed'), listen);
  addEventListener('popstate', () => settle('progressed'), listen);
  // beforeunload runs before the tracker's own pagehide flush; pagehide covers pages without it (bfcache, mobile).
  addEventListener('beforeunload', () => settle('left'), listen);
  addEventListener('pagehide', () => settle('left'), listen);

  function place(element?: Element) {
    callout.style.left = callout.style.top = callout.style.right = callout.style.bottom = '';
    const rect = element?.getBoundingClientRect();
    if (!rect || !rect.width) {
      callout.style.right = '16px';
      callout.style.bottom = '16px';
      return;
    }
    const width = Math.min(320, innerWidth - 24);
    const left = Math.min(Math.max(12, rect.left), innerWidth - width - 12);
    const below = rect.bottom + 12;
    callout.style.left = left + 'px';
    if (below + 160 < innerHeight) callout.style.top = below + 'px';
    else callout.style.bottom = Math.max(12, innerHeight - rect.top + 12) + 'px';
  }

  function open(context: HelpContext) {
    current = context;
    shown++;
    text.textContent = context.message;
    place(context.element);
    callout.hidden = false;
    report('shown', context);
  }

  function finish(state: 'accepted' | 'dismissed') {
    const context = current;
    if (!context) return;
    current = undefined;
    callout.hidden = true;
    quietUntil = performance.now() + cooldownMs;
    report(state, context);
    if (pending?.context === context) pending.offer = state;
    if (state !== 'accepted' || !options.action) return;
    if (options.action.run) options.action.run(context);
    else if (options.action.href) window.open(options.action.href, '_blank', 'noopener');
  }

  accept.addEventListener('click', () => finish('accepted'));
  close.addEventListener('click', () => finish('dismissed'));
  callout.addEventListener('keydown', event => { if (event.key === 'Escape') finish('dismissed'); });
  addEventListener('scroll', () => { if (current) place(current.element); }, { passive: true, signal: listeners.signal });

  function triggerOf(reading: MoodReading): Trigger | undefined {
    if (reading.fastKind === 'disabled' && triggers.has('disabled')) return 'disabled';
    if (reading.fastKind === 'rage' && triggers.has('rage')) return 'rage';
    if (reading.fastKind === 'error' && triggers.has('error')) return 'error';
    if (reading.mood && reading.mood !== 'away' && triggers.has(reading.mood) && reading.score >= threshold) return reading.mood;
  }

  /** Feeds the SDK's derived signals (dead and error clicks, rage and missed taps, zoom) into this reader too. */
  function connectSignals() {
    const oculus = tracker();
    if (!oculus || signals?.tracker === oculus) return;
    signals?.stop();
    signals = { tracker: oculus, stop: oculus.onSignal(signal => reader?.push({ type: 'signal', signal, time: performance.now() })) };
  }

  function onReading(reading: MoodReading) {
    connectSignals();
    const trigger = triggerOf(reading);
    // Stuck again after the offer (or the held-out trigger): give the visitor a few seconds first.
    if (pending && trigger && !current && performance.now() - pending.since > 5000) settle('stuck');
    if (current || shown >= maxPerPage || performance.now() < quietUntil) return;
    if (options.requireConsent !== false && !tracker()?.inspect().moodConsent) return;
    if (!trigger) return;
    const rect = reading.target?.rect;
    const hit = rect ? document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) : null;
    const element = hit && !host.contains(hit) ? hit : undefined;
    const message = tipFor(options.tips ?? {}, element) ?? fallback;
    if (!message) return;
    const context = { trigger, message, element, target: annotationOf(element) };
    if (Math.random() < holdout) {
      // Control group: counts like an offer for pacing, but nothing is shown.
      shown++;
      quietUntil = performance.now() + cooldownMs;
      report('held_out', context);
      follow(context, 'held_out');
      return;
    }
    open(context);
    follow(context, 'ignored');
  }

  reader = createMoodReader({
    scope: options.scope, reflect: false, baselineKey: null, onReading,
    ignoreSelector: '[data-mood-ignore], oculus-help'
  });
  const disconnectModel = tracker()?.connectMoodReader(reader);
  reader.start();
  (document.body ?? document.documentElement).append(host);

  return {
    show(message, element) {
      if (current) finish('dismissed');
      open({ trigger: 'confused', message, element, target: annotationOf(element) });
    },
    dismiss: () => finish('dismissed'),
    progress: () => settle('progressed'),
    get open() { return !!current; },
    destroy() {
      settle('timeout');
      signals?.stop();
      disconnectModel?.();
      reader?.stop();
      reader = undefined;
      listeners.abort();
      host.remove();
    }
  };
}
