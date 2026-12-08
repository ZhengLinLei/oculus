// Event kinds and fields across contract revisions. Version 1 grew by adding kinds and optional fields; receivers
// validate strictly (unknown kinds and fields are refused), so a receiver built before an addition rejects it.
// Receivers advertise what they accept with `kinds` in `GET {endpoint}/version`; the SDK sends a receiver that does
// not advertise kinds only what the original version 1 contract had (`legacyEvent`).
import type { OculusEvent } from './index.js';

/** Every event kind of the current contract. Receivers built on it advertise this list. */
export const eventKinds = [
  'page_view', 'pointer', 'pointer_down', 'pointer_up', 'pointer_cancel', 'click',
  'page_visible', 'section_visible', 'hover', 'pointer_pause', 'hover_without_click', 'idle',
  'pointer_pause_outcome', 'rapid_reversal', 'scroll', 'lifecycle', 'viewport_change', 'business', 'component',
  'focus', 'action_result', 'performance', 'delivery_health', 'frontend_error', 'replay_layout', 'replay_scroll',
  'dom_snapshot', 'dom_mutations', 'gesture', 'mood', 'mood_end', 'form_start', 'form_submit', 'form_abandon',
  'form_field', 'click_intent', 'dead_click', 'error_click', 'rage_tap', 'tap_miss', 'zoom', 'help', 'help_outcome',
  'copy', 'paste', 'open', 'account_created'
] as const;
export type EventKind = typeof eventKinds[number];

/** The kinds of the original version 1 contract, accepted by every version 1 receiver. */
export const baselineKinds: readonly EventKind[] = [
  'page_view', 'pointer', 'pointer_down', 'pointer_up', 'pointer_cancel', 'click',
  'page_visible', 'section_visible', 'hover', 'pointer_pause', 'hover_without_click',
  'pointer_pause_outcome', 'rapid_reversal', 'scroll', 'lifecycle', 'viewport_change', 'business', 'component',
  'focus', 'action_result', 'performance', 'delivery_health', 'frontend_error', 'replay_layout', 'replay_scroll',
  'dom_snapshot', 'dom_mutations', 'gesture', 'mood', 'mood_end', 'form_start', 'form_submit', 'form_abandon',
  'copy', 'paste', 'open', 'account_created'
];

const BASELINE = new Set<string>(baselineKinds);
const BASELINE_FAST = new Set(['shake', 'orbit', 'rage', 'disabled']);

/**
 * `event` as an original version 1 receiver accepts it: fields added later are removed, and events that have no
 * equivalent (new kinds, `lifecycle` `leave`) are dropped (null).
 */
export function legacyEvent(event: OculusEvent): OculusEvent | null {
  if (!BASELINE.has(event.kind)) return null;
  const copy: Record<string, unknown> = { ...event };
  switch (event.kind) {
    case 'page_view':
      delete copy.navigation;
      break;
    case 'lifecycle':
      if (event.state === 'leave') return null;
      delete copy.awayMs;
      break;
    case 'form_abandon':
      delete copy.field;
      break;
    case 'mood':
      delete copy.input;
      delete copy.model;
      if (event.trigger !== undefined && !BASELINE_FAST.has(event.trigger)) delete copy.trigger;
      break;
  }
  return copy as OculusEvent;
}

/** What a receiver accepts, from its `GET /version` answer: a set of kinds, or the original version 1 contract. */
export type ReceiverKinds = { kinds: ReadonlySet<string> } | 'legacy' | 'all';

/** Adapts `event` to a receiver; null when it cannot take it at all. */
export function eventFor(receiver: ReceiverKinds, event: OculusEvent): OculusEvent | null {
  if (receiver === 'all') return event;
  if (receiver === 'legacy') return legacyEvent(event);
  return receiver.kinds.has(event.kind) ? event : null;
}
