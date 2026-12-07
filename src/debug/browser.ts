// Classic-script entry (dist/oculus-debug.js): defines window.OculusDebug and, when the page was opened
// with ?oculus_debug=1 earlier in this tab, attaches the panel to the latest tracker on its own.
import { attachDebug, attachedDebug, debugRequested } from './index.js';

export * from './index.js';

if (typeof document !== 'undefined' && debugRequested()) {
  const run = () => { if (!attachedDebug()) attachDebug(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
  else run();
}
