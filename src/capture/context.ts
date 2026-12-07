import type { OculusEvent, SectionPosition, Target } from '../../contracts/index.js';
import type { OculusOptions } from '../options.js';
import type { TargetScope } from '../targets.js';

/** An event before the tracker adds its envelope (id, time, page and view). */
export type Signal<T = OculusEvent> = T extends OculusEvent
  ? Omit<T, 'id' | 'time' | 'page' | 'pageViewId' | 'target'> : never;

/** What each capture concern needs from the tracker. */
export interface CaptureContext {
  readonly settings: OculusOptions;
  readonly scope: TargetScope;
  emit(signal: Signal, target?: Target, section?: SectionPosition): void;
}
