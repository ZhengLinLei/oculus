import type { BusinessRegistry } from '../contracts/index.js';
import type { AutoCaptureOptions } from './auto-capture.js';
import type { DomReplayOptions } from './capture/dom-replay.js';
import type { MoodReaderOptions } from './mood-reader.js';
import type { QueueMetrics } from './transport.js';

export interface OculusOptions {
  /** Separates storage keys when several trackers share an origin. */
  namespace?: string;
  /** Registry that `trackEvent` validates against; the receiver should use the same one. */
  events?: BusinessRegistry;
  lifecycle?: boolean;
  focus?: boolean;
  detailedTouch?: boolean;
  shadow?: boolean;
  replay?: boolean;
  /**
   * Off by default. Derive targets for unannotated buttons, links, form controls, forms and named sections,
   * marked `source: 'auto'`. Annotations always win. `routes` also records SPA page views from the History API.
   */
  autoCapture?: boolean | AutoCaptureOptions;
  /**
   * Off by default. Record a masked, script-free copy of the DOM and its changes for high-fidelity replay.
   * All text and form values are masked unless an area opts in with `oculus-replay-unmask`.
   */
  domReplay?: boolean | DomReplayOptions;
  performance?: boolean;
  errors?: boolean;
  /**
   * Recognize behavioural states (frustrated, confused, lost) and report when they start and end.
   * Off by default. Capture also requires `consent({ mood: true })` after the visitor agrees.
   */
  mood?: boolean | MoodReaderOptions;
  /** Skip all capture when the browser sends a Global Privacy Control signal. Default true. */
  honorGlobalPrivacyControl?: boolean;
  pointerRate?: number;
  sessionRate?: number;
  targetPointerRates?: Readonly<Record<string, number>>;
  excludedIds?: readonly string[];
  inspectBatch?: (body: string) => void;
  queueMetrics?: boolean;
  diagnostics?: (metrics: QueueMetrics) => void;
  credentials?: RequestCredentials;
  eventToken?: string;
  offlineBufferMs?: number;
}
