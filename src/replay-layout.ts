import { MAX_REPLAY_BLOCKS } from '../contracts/index.js';
import type { ReplayBlock, ReplayLayout } from '../contracts/index.js';

const replayable = 'header, main, nav, section, article, aside, footer, h1, h2, h3, ' +
  'p, img, button, a, input, select, textarea, dialog, [oculus-replay-text], [oculus-replay-box]';
const mask = 'iframe, canvas, video, audio, object, embed, script, style, [contenteditable], [oculus-replay-mask]';
const colors = /^(?:transparent|#[a-f\d]{3,8}|rgba?\([\d.,% /]+\))$/i;
const color = (value: string) => colors.test(value) && value.length <= 48 ? value : 'transparent';

export function replayLayout(excluded: (element: Element) => boolean): ReplayLayout {
  const { scrollX, scrollY, innerWidth, innerHeight } = window;
  const blocks: ReplayBlock[] = [];
  const seen = new Set<Element>();
  for (const root of document.querySelectorAll('[oculus-replay]')) {
    if (excluded(root) || root.closest(mask)) continue;
    for (const element of [root, ...root.querySelectorAll(replayable)]) {
      if (seen.has(element) || excluded(element) || element.closest(mask)) continue;
      seen.add(element);
      const rect = element.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      const style = window.getComputedStyle(element);
      if (style.visibility !== 'visible' || style.display === 'none' || Number(style.opacity) === 0) continue;
      const fixed = style.position === 'fixed' || element.closest('[oculus-replay-fixed]') !== null;
      const label = element.matches('input, select, textarea') ? undefined :
        element.getAttribute('oculus-replay-text')?.trim().slice(0, 100) || undefined;
      const background = color(style.backgroundColor);
      const border = parseFloat(style.borderTopWidth) > 0 ? color(style.borderTopColor) : 'transparent';
      if (background === 'transparent' || background === 'rgba(0, 0, 0, 0)') {
        if (border === 'transparent' && !label && element !== root) continue;
      }
      blocks.push({
        x: Math.round(rect.left + (fixed ? 0 : scrollX)),
        y: Math.round(rect.top + (fixed ? 0 : scrollY)),
        width: Math.round(rect.width), height: Math.round(rect.height),
        background, foreground: color(style.color), border,
        fontSize: Math.min(64, Math.max(8, Math.round(parseFloat(style.fontSize)) || 16)),
        label, ...(fixed ? { fixed: true as const } : {})
      });
      if (blocks.length === MAX_REPLAY_BLOCKS) break;
    }
    if (blocks.length === MAX_REPLAY_BLOCKS) break;
  }
  const bodyBackground = document.body ? color(window.getComputedStyle(document.body).backgroundColor) : 'transparent';
  const fallback = color(window.getComputedStyle(document.documentElement).backgroundColor);
  return {
    width: innerWidth, height: innerHeight, scrollX: Math.round(scrollX), scrollY: Math.round(scrollY),
    background: bodyBackground === 'transparent' || bodyBackground === 'rgba(0, 0, 0, 0)' ? fallback : bodyBackground,
    blocks
  };
}
