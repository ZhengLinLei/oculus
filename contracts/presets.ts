import type { BusinessRegistry } from './business.js';

/** These examples can be replaced with project-specific vocabularies. */
export const exampleRegistry = {
  experiment_exposure: {
    experiment: { type: 'enum', values: ['signup'], required: true },
    variant: { type: 'enum', values: ['control', 'treatment'], required: true }
  },
  release_view: {
    release: { type: 'enum', values: ['baseline', 'current'], required: true }
  },
  release_change: {
    release: { type: 'enum', values: ['baseline', 'current'], required: true }
  },
  visitor_feedback: {
    reason: { type: 'enum', values: ['confusing', 'slow', 'error', 'missing_information', 'other'], required: true }
  },
  support_request: {
    topic: { type: 'enum', values: ['signup', 'navigation', 'performance', 'other'], required: true },
    share_replay: { type: 'boolean', required: true }
  }
} as const satisfies BusinessRegistry;
