import type { PropertyValue } from './business.js';
export * from './business.js';

export const VERSION = 1;
export const MAX_BATCH = 40;

export const targetKinds = ['section', 'img', 'btn', 'header', 'a', 'tag', 'form'] as const;
export type Target = { kind: typeof targetKinds[number]; id: string };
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

export type SectionPosition = { id: string; x: number; y: number };
export type Gesture =
  | { kind: 'swipe'; direction: 'left' | 'right' | 'up' | 'down'; distance: number; speed?: number; pathLength?: number; reversals?: number }
  | { kind: 'long_press' }
  | { kind: 'pinch'; scale: number; rotation?: number }
  | { kind: 'drag'; distance: number; pathLength: number; reversals: number }
  | { kind: 'rotate'; degrees: number };

type DurationKind = 'page_visible' | 'section_visible' | 'hover' | 'pointer_pause' | 'hover_without_click';

type Signal =
  | { kind: 'page_view'; viewport?: { width: number; height: number } }
  | ({ kind: 'pointer'; speed: number } & Point)
  | ({ kind: 'pointer_down' | 'pointer_up' | 'pointer_cancel' } & Point)
  | ({ kind: 'click'; activation?: 'pointer' | 'other'; keyboard?: true; interactive?: boolean; control?: Target } & Point)
  | { kind: DurationKind; durationMs: number }
  | { kind: 'pointer_pause_outcome'; clicked: boolean }
  | { kind: 'rapid_reversal'; reversals: number }
  | { kind: 'scroll'; depth: number }
  | { kind: 'lifecycle'; state: 'visible' | 'hidden' | 'restored' }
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
  | { kind: 'gesture'; gesture: Gesture; durationMs: number }
  | { kind: 'form_start' | 'form_submit' | 'form_abandon' }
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
