// Styles for the debug addon. They live in its shadow root, so the host page cannot restyle the tool and
// the tool cannot leak into the page. `:host { all: initial }` also stops inherited page styles (font,
// colour, letter-spacing) from reaching in. One fixed palette, no host CSS variables.
export const css = `
:host { all: initial; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.root {
  --bg: #0e0f10; --bg-2: #17181a; --line: #2b2d30; --text: #ecece6; --muted: #8e9094;
  --accent: #c8ff00; --amber: #ffb000; --red: #ff4d4f; --green: #3ddc84; --violet: #a970ff;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: var(--text); font: 400 13px/1.45 var(--sans); -webkit-font-smoothing: antialiased;
}
button, input { font: inherit; color: inherit; margin: 0; }
button { cursor: pointer; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
code, .mono { font-family: var(--mono); }
code { color: var(--accent); }

.launcher {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483001; display: inline-flex; align-items: center; gap: 8px;
  height: 36px; padding: 0 12px; background: var(--bg); color: var(--text); border: 1px solid var(--line);
  font: 600 11px/1 var(--mono); letter-spacing: .08em; text-transform: uppercase; box-shadow: 0 2px 10px rgba(0,0,0,.35);
}
.launcher:hover { border-color: var(--accent); }
.dot { width: 8px; height: 8px; border: 1.5px solid var(--muted); flex: none; }
.dot.live { background: var(--accent); border-color: var(--accent); }
.dot.blocked { background: var(--amber); border-color: var(--amber); }

.panel {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483002; width: min(440px, calc(100vw - 32px));
  height: min(600px, calc(100vh - 32px)); display: flex; flex-direction: column; background: var(--bg);
  border: 1px solid var(--line); border-top: 2px solid var(--accent); box-shadow: 0 8px 32px rgba(0,0,0,.45);
}
.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 14px; border-bottom: 1px solid var(--line); }
.head strong { display: block; font: 700 13px/1.2 var(--mono); letter-spacing: .1em; text-transform: uppercase; }
.caption { display: block; color: var(--muted); font: 400 11px/1.45 var(--mono); }
.icon { width: 32px; height: 32px; display: grid; place-items: center; background: none; border: 1px solid var(--line); font: 400 18px/1 var(--mono); }
.icon:hover { border-color: var(--accent); color: var(--accent); }

.tabs { display: grid; grid-template-columns: repeat(3, 1fr); border-bottom: 1px solid var(--line); }
.tabs button {
  height: 38px; background: none; border: 0; border-right: 1px solid var(--line); color: var(--muted);
  font: 600 11px/1 var(--mono); letter-spacing: .08em; text-transform: uppercase;
}
.tabs button:last-child { border-right: 0; }
.tabs button:hover { color: var(--text); background: var(--bg-2); }
.tabs button[aria-selected="true"] { color: var(--text); box-shadow: inset 0 -2px 0 var(--accent); }
.tabs button:focus-visible { outline-offset: -3px; }
.tabs .badge { margin-left: 4px; }

.body { flex: 1; min-height: 0; overflow-y: auto; padding: 14px; display: grid; gap: 14px; align-content: start; }
.kv { margin: 0; display: grid; border-top: 1px solid var(--line); }
.kv div { display: grid; grid-template-columns: 120px 1fr; gap: 10px; padding: 6px 0; border-bottom: 1px solid var(--line); }
.kv dt { color: var(--muted); font: 500 10px/1.8 var(--mono); text-transform: uppercase; letter-spacing: .08em; }
.kv dd { margin: 0; min-width: 0; overflow-wrap: anywhere; font: 12px/1.5 var(--mono); }
.badge { display: inline-block; padding: 1px 6px; border: 1px solid currentColor; font: 600 10px/1.4 var(--mono); letter-spacing: .06em; text-transform: uppercase; }
.badge.green { color: var(--bg); background: var(--accent); border-color: var(--accent); }
.badge.amber { color: var(--bg); background: var(--amber); border-color: var(--amber); }
.badge.blue { color: var(--accent); }
.row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.row.between { justify-content: space-between; }
.btn { height: 30px; padding: 0 10px; background: none; border: 1px solid var(--line); font: 600 11px/1 var(--mono); letter-spacing: .06em; text-transform: uppercase; }
.btn:hover { border-color: var(--accent); color: var(--accent); }
.switch { display: inline-flex; align-items: center; gap: 8px; font: 600 11px/1.3 var(--mono); text-transform: uppercase; letter-spacing: .06em; cursor: pointer; }
.switch input { appearance: none; width: 30px; height: 16px; border: 1px solid var(--muted); position: relative; cursor: pointer; flex: none; }
.switch input::after { content: ""; position: absolute; top: 2px; left: 2px; width: 10px; height: 10px; background: var(--muted); transition: transform .12s; }
.switch input:checked { border-color: var(--accent); }
.switch input:checked::after { background: var(--accent); transform: translateX(14px); }
kbd { font: 10px var(--mono); border: 1px solid var(--line); padding: 0 4px; }

.list { margin: 0; padding: 0; list-style: none; display: grid; border-top: 1px solid var(--line); }
.list li { border-bottom: 1px solid var(--line); padding: 6px 0; font-size: 12px; }
.list .empty { color: var(--muted); font-family: var(--mono); }
.locate { display: flex; gap: 8px; align-items: center; width: 100%; padding: 4px; background: none; border: 0; text-align: left; }
.locate:hover { background: var(--bg-2); }
.section-title { margin: 0; font: 700 10px/1 var(--mono); letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
.log summary { display: flex; align-items: center; gap: 8px; cursor: pointer; list-style: none; }
.log summary::-webkit-details-marker { display: none; }
.log summary:hover { color: var(--accent); }
.log .grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); }
.log pre { max-height: 260px; overflow: auto; margin: 8px 0 0; padding: 10px; background: var(--bg-2); border: 1px solid var(--line); font: 11px/1.45 var(--mono); white-space: pre; }

.highlight { position: fixed; z-index: 2147483000; pointer-events: none; outline: 2px solid var(--accent); box-shadow: 0 0 0 9999px rgba(0,0,0,.35); }

.canvas { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 2147482998; }
.hud {
  position: fixed; left: 12px; top: 12px; z-index: 2147482999; width: 300px; max-height: calc(100vh - 24px); overflow: hidden;
  pointer-events: none; background: rgba(14,15,16,.92); border: 1px solid var(--line); border-left: 2px solid var(--accent);
  font: 11px/1.45 var(--mono); padding: 8px 10px;
}
.hud.dock-right { left: auto; right: 12px; }
.hud .title { margin: 0 0 4px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); }
.hud .title span { color: var(--bg); padding: 1px 6px; margin-right: 6px; font-weight: 700; }
.hud h3 { margin: 6px 0 2px; padding-top: 5px; border-top: 1px solid var(--line); font: 700 10px/1 var(--mono); letter-spacing: .12em; text-transform: uppercase; color: var(--accent); }
.hud dl { margin: 0; }
.hud dl > div { display: grid; grid-template-columns: 128px 1fr; gap: 6px; }
.hud dt { color: var(--muted); }
.hud dd { margin: 0; overflow-wrap: anywhere; }
.hud b { color: var(--accent); font-weight: 700; }

@media (max-width: 720px) {
  .panel { right: 0; left: 0; bottom: 0; width: auto; height: min(70vh, 560px); border-left: 0; border-right: 0; }
  .launcher { right: 10px; bottom: 10px; }
  .kv div { grid-template-columns: 100px 1fr; }
  .hud { top: 8px; left: 8px; right: 8px; width: auto; max-height: 24vh; font-size: 10px; }
  .hud.dock-right { left: 8px; right: 8px; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;
