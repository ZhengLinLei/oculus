import type { PropertyValue } from './business.js';
export * from './business.js';

export const VERSION = 1;
export const MAX_BATCH = 40;

export const targetKinds = ['section', 'img', 'btn', 'header', 'a', 'tag', 'form'] as const;
/** `source: 'auto'` marks an ID the SDK derived for an unannotated element (`autoCapture`). */
export type Target = { kind: typeof targetKinds[number]; id: string; source?: 'auto' };
export type Point = { x: number; y: number; width: number; height: number; pointer: 'mouse' | 'pen' | 'touch' | 'unknown' };

export type ReplayBlock = {
  x: number; y: number; width: number; height: number;
  background: string; foreground: string; border: string;
  fontSize: number; label?: string; fixed?: true;
};
export type ReplayLayout = {
  width: number; height: number; scrollX: number; scrollY: number;
  background: string; blocks: ReplayBlock[];
};
export const MAX_REPLAY_BLOCKS = 60;

/** DOM replay limits. Receivers validate against these; the SDK chunks payloads to stay within them. */
export const MAX_DOM_NODES = 1000;
export const MAX_DOM_MUTATIONS = 500;
export const MAX_DOM_PARTS = 64;
export const MAX_DOM_TEXT = 16_384;
export const MAX_DOM_ATTRIBUTES = 64;
export const MAX_DOM_ATTRIBUTE_LENGTH = 4096;
export const MAX_DOM_VALUE_LENGTH = 1024;

export type DomPlaceholder = 'excluded' | 'frame' | 'media' | 'image';
/**
 * One serialized DOM node. `id` is stable for the life of a snapshot; `parent` 0 is the replay root.
 * Elements carry sanitized attributes, a masked `value` (only `*`) for form fields, and `checked` only in unmasked areas.
 * Placeholders keep the tag (or `div`) and the box size of excluded or unrecordable content.
 */
export type DomNode =
  | { id: number; parent: number; tag: string; attrs?: Record<string, string>; value?: string; checked?: boolean }
  | { id: number; parent: number; text: string }
  | { id: number; parent: number; tag: string; placeholder: DomPlaceholder; width: number; height: number; attrs?: Record<string, string> };
/** A same-origin stylesheet URL or the text of an inline style sheet, in document order. */
export type DomStyle = { href: string } | { text: string };
export type DomMutation =
  | { op: 'add'; nodes: DomNode[]; next?: number }
  | { op: 'remove'; id: number }
  | { op: 'attr'; id: number; name: string; value: string | null }
  | { op: 'text'; id: number; text: string }
  | { op: 'value'; id: number; value: string; checked?: boolean }
  | { op: 'scroll'; id: number; x: number; y: number }
  | { op: 'style'; styles: DomStyle[] };

export type SectionPosition = { id: string; x: number; y: number };

/** Moods that telemetry reports. The SDK's mood reader can also recognize 'away', which is never reported. */
export const moodNames = ['frustrated', 'confused', 'lost'] as const;
export type ReportedMood = typeof moodNames[number];
/** Fast signals that can trigger a mood before the slower window-based estimate catches up. */
export const fastKinds = ['shake', 'orbit', 'rage', 'disabled', 'error'] as const;
export type FastKind = typeof fastKinds[number];
/** How the visitor was interacting when a mood started: mood signals differ, so coverage differs too. */
export const moodInputs = ['pointer', 'touch', 'keyboard'] as const;
export type MoodInput = typeof moodInputs[number];

/**
 * The evidence terms of the built-in mood classifier, per mood. Each weight multiplies one feature term; `scale`
 * multiplies the mood's whole evidence sum (1 by default). Weights can come from the integrator's front-end
 * options or from the receiver (`GET /version` `mood`), which wins, so the server can retune them.
 */
export const moodWeightTerms = {
  frustrated: ['scale', 'disabledPresses', 'pressesSameSpot', 'pressesOnNothing', 'nearMisses', 'deletes', 'invalidRetypes',
    'shake', 'deadClicks', 'tapMisses', 'keyRepeats'],
  confused: ['scale', 'circling', 'hoverMs', 'turnBacks', 'zooms', 'escapes', 'focusReversals'],
  lost: ['scale', 'revisits', 'scrollReversals', 'sectionsOpened', 'focusRevisits']
} as const;
/** Largest weight or scale accepted, so a mistyped model cannot make every reading saturate. */
export const MAX_MOOD_WEIGHT = 10;
/** Partial weights per mood; terms left out keep their lower-priority value. */
export type MoodWeights = { [M in keyof typeof moodWeightTerms]?: { [T in typeof moodWeightTerms[M][number]]?: number } };
/** A named set of weights, as a receiver serves it in `GET /version` (`mood`). `model` is reported on mood events. */
export interface MoodModel {
  model: string;
  weights: MoodWeights;
}
/** What happened to a help offer: taken, closed, left open, or held back as a control group. */
export const helpOffers = ['accepted', 'dismissed', 'ignored', 'held_out'] as const;
export type HelpOffer = typeof helpOffers[number];
/** What the visitor did next: moved on, got stuck again, left the page, or nothing within the window. */
export const helpOutcomes = ['progressed', 'stuck', 'left', 'timeout'] as const;
export type HelpOutcome = typeof helpOutcomes[number];
export type Gesture =
  | { kind: 'swipe'; direction: 'left' | 'right' | 'up' | 'down'; distance: number; speed?: number; pathLength?: number; reversals?: number }
  | { kind: 'long_press' }
  | { kind: 'pinch'; scale: number; rotation?: number }
  | { kind: 'drag'; distance: number; pathLength: number; reversals: number }
  | { kind: 'rotate'; degrees: number };

/** `idle`: no input for at least the idle threshold (default 60 s) while the page was visible; reported when it ends. */
type DurationKind = 'page_visible' | 'section_visible' | 'hover' | 'pointer_pause' | 'hover_without_click' | 'idle';

/** How the document was reached, from the Navigation Timing API. Only on the first page view of a document. */
export const navigationTypes = ['navigate', 'reload', 'back_forward', 'prerender'] as const;
export type NavigationType = typeof navigationTypes[number];

type Signal =
  | { kind: 'page_view'; viewport?: { width: number; height: number }; navigation?: NavigationType }
  | ({ kind: 'pointer'; speed: number } & Point)
  | ({ kind: 'pointer_down' | 'pointer_up' | 'pointer_cancel' } & Point)
  | ({ kind: 'click'; activation?: 'pointer' | 'other'; keyboard?: true; interactive?: boolean; control?: Target } & Point)
  | { kind: DurationKind; durationMs: number }
  | { kind: 'pointer_pause_outcome'; clicked: boolean }
  | { kind: 'rapid_reversal'; reversals: number }
  | { kind: 'scroll'; depth: number }
  /** `leave`: the document is being unloaded or put in the back/forward cache. `awayMs` on return: time hidden or away. */
  | { kind: 'lifecycle'; state: 'visible' | 'hidden' | 'restored' | 'leave'; awayMs?: number }
  | { kind: 'viewport_change'; width: number; height: number; orientation: 'portrait' | 'landscape' }
  | { kind: 'business'; name: string; properties: Record<string, PropertyValue> }
  | { kind: 'component'; state: 'open' | 'closed' }
  | { kind: 'focus'; input: 'keyboard' | 'pointer' | 'unknown'; direction?: 'forward' | 'backward' }
  | { kind: 'action_result'; name: string; outcome: 'success' | 'error'; durationMs: number }
  | { kind: 'performance'; name: 'FCP' | 'LCP' | 'CLS' | 'INP'; value: number }
  | { kind: 'delivery_health'; dropped: number }
  | { kind: 'frontend_error'; source: 'script' | 'promise' }
  | { kind: 'replay_layout'; layout: ReplayLayout }
  | { kind: 'replay_scroll'; x: number; y: number }
  | {
      kind: 'dom_snapshot'; snapshot: string; part: number; parts: number;
      nodes?: DomNode[]; styles?: DomStyle[];
      viewport?: { width: number; height: number }; scroll?: { x: number; y: number };
      origin?: string; html?: Record<string, string>; truncated?: true;
    }
  | { kind: 'dom_mutations'; snapshot: string; mutations: DomMutation[] }
  | { kind: 'gesture'; gesture: Gesture; durationMs: number }
  /** `model`: the weights that produced it: `default`, the front-end's label, or the receiver's model. */
  | { kind: 'mood'; mood: ReportedMood; score: number; trigger?: FastKind; input?: MoodInput; model?: string }
  | { kind: 'mood_end'; mood: ReportedMood; durationMs: number }
  | { kind: 'form_start' | 'form_submit' }
  /** `field`: the last field the visitor edited before leaving. */
  | { kind: 'form_abandon'; field?: string }
  /** One visit to a form field, reported on blur. Values are never read; `filled` says only whether it is empty. */
  | { kind: 'form_field'; field: string; durationMs: number; corrections: number; invalid: boolean; filled: boolean }
  /**
   * A predicted click: the SDK expected a click on the target with `probability`; `clicked` says whether it came,
   * `clickedOther` whether something else was clicked instead. `accuracy` is how often predictions came true for
   * this visitor before this one, and `adjusted` the probability fitted to that record.
   */
  | { kind: 'click_intent'; probability: number; clicked: boolean; clickedOther?: boolean; adjusted?: number; accuracy?: number; leadMs: number }
  /** A click on something that looks clickable with no visible effect within a second. */
  | ({ kind: 'dead_click' } & Point)
  /** A click followed by a frontend error within a second. */
  | ({ kind: 'error_click' } & Point)
  /** Three or more taps in quick succession on the same spot. */
  | ({ kind: 'rage_tap'; taps: number } & Point)
  /** A tap that missed a nearby control by `distance` pixels. */
  | ({ kind: 'tap_miss'; control: Target; distance: number } & Point)
  /** Browser pinch-zoom settled at `scale` (visual viewport). */
  | { kind: 'zoom'; scale: number }
  /** The help component offered help, and what the visitor did with it. */
  | { kind: 'help'; state: 'shown' | 'accepted' | 'dismissed' | 'held_out'; trigger: ReportedMood | FastKind }
  /**
   * What followed a help offer (or a held-out trigger, the control group): `offer` says what the visitor did with
   * it, `outcome` what happened next, `durationMs` how long after the trigger that was known.
   */
  | { kind: 'help_outcome'; trigger: ReportedMood | FastKind; offer: HelpOffer; outcome: HelpOutcome; durationMs: number }
  | { kind: 'copy' | 'paste' | 'open' | 'account_created' };

export type OculusEvent = Signal & {
  id: string;
  time: number;
  page: string;
  pageViewId: string;
  target?: Target;
  section?: SectionPosition;
  sampleRate?: number;
  sessionRate?: number;
};

export interface EventBatch {
  version: typeof VERSION;
  visitorId: string;
  sessionId: string;
  events: OculusEvent[];
}

export interface SessionSummary {
  sessionId: string;
  firstSeen: number;
  lastSeen: number;
  eventCount: number;
}

export interface SessionHistory {
  version: typeof VERSION;
  visitorId: string;
  sessions: SessionSummary[];
  nextCursor: string | null;
}

export interface IngestReceipt {
  version: typeof VERSION;
  accepted: number;
}

export interface ApiError {
  error: string;
}

export { exampleRegistry } from './presets.js';
export {
  isLabel, isSamplingRate, isUuid, safeDomAttribute, safeDomStyle, safeDomTag, safeDomValue, validBatch, validDomMutation, validDomNode, validEvent, validMoodModel, validMoodWeights
} from './validation.js';
export { baselineKinds, eventFor, eventKinds, legacyEvent } from './compat.js';
export type { EventKind, ReceiverKinds } from './compat.js';
