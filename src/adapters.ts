import { telemetryLabel } from '../contracts/index.js';

type Tracker = { pageView(page: string): void };
type ReactState = { location: { key: string; pathname: string }; navigation: { state: string } };
type ReactRouter = { state: ReactState; subscribe(listener: (state: ReactState) => void): () => void };
type VueRouter<T> = { afterEach(listener: (route: T, previous: T, failure?: unknown) => void): () => void };

export function bindReactRouter(
  tracker: Tracker,
  router: ReactRouter,
  pageLabel: (location: ReactState['location']) => string | undefined
): () => void {
  let key = router.state.location.key;
  return router.subscribe(({ location, navigation }) => {
    if (navigation.state !== 'idle' || key === location.key) return;
    key = location.key;
    const label = pageLabel(location);
    if (label) tracker.pageView(label);
  });
}

export function bindVueRouter<T>(
  tracker: Tracker,
  router: VueRouter<T>,
  pageLabel: (route: T) => string | undefined
): () => void {
  return router.afterEach((route, _previous, failure) => {
    if (failure) return;
    const label = pageLabel(route);
    if (label) tracker.pageView(label);
  });
}

const componentParts = {
  dialog: { trigger: 'btn', content: 'section', close: 'btn' },
  accordion: { trigger: 'btn', content: 'section' },
  tabs: { trigger: 'btn', panel: 'section' },
  menu: { trigger: 'btn', content: 'section', action: 'btn' },
  form: { root: 'form', submit: 'btn' }
} as const;

export function componentAttributes<T extends keyof typeof componentParts>(
  component: T,
  part: keyof (typeof componentParts)[T],
  id: string
): Record<string, string> {
  const parts: (typeof componentParts)[T] = componentParts[component];
  if (!Object.hasOwn(parts, part) || !telemetryLabel.test(id)) throw new TypeError('Invalid component annotation');
  return { ['oculus-' + String(parts[part])]: id };
}
