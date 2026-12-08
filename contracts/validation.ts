import { telemetryLabel, validBusinessEvent } from './business.js';
import type { BusinessRegistry } from './business.js';
import {
  MAX_BATCH, MAX_DOM_ATTRIBUTES, MAX_DOM_ATTRIBUTE_LENGTH, MAX_DOM_MUTATIONS, MAX_DOM_NODES, MAX_DOM_PARTS, MAX_DOM_TEXT,
  MAX_DOM_VALUE_LENGTH, MAX_MOOD_WEIGHT, MAX_REPLAY_BLOCKS, VERSION, fastKinds, helpOffers, helpOutcomes, moodInputs, moodNames, moodWeightTerms, navigationTypes, targetKinds
} from './index.js';
import type { EventBatch, MoodModel, MoodWeights } from './index.js';

// Receivers parse untrusted JSON, so these checks take `unknown` and inspect fields loosely.
type Fields = Record<string, any>;

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const colorPattern = /^(?:transparent|#[a-f\d]{3,8}|rgba?\([\d.,% /]+\))$/i;
const MAX_TIME = 8_640_000_000_000_000;
const MIN_RATE = 0.000001;

export const isUuid = (value: unknown): value is string => typeof value === 'string' && uuidPattern.test(value);
export const isLabel = (value: unknown): value is string => typeof value === 'string' && telemetryLabel.test(value);
/** A sampling probability: zero (never) or between one millionth and one. */
export const isSamplingRate = (value: unknown): value is number =>
  typeof value === 'number' && (value === 0 || value >= MIN_RATE && value <= 1);

const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const ratio = (value: unknown): value is number => Number.isFinite(value) && (value as number) >= 0 && (value as number) <= 1;
const isRecord = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value: Fields, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));
const oneOf = <T>(values: readonly T[], value: unknown) => values.includes(value as T);
const isColor = (value: unknown) => typeof value === 'string' && value.length <= 48 && colorPattern.test(value);
const isCoordinate = (value: unknown) => Number.isSafeInteger(value) && Math.abs(value as number) <= 10_000_000;
const isTarget = (value: unknown, kinds: readonly string[] = targetKinds) =>
  isRecord(value) && only(value, ['kind', 'id', 'source']) && oneOf(kinds, value.kind) && isLabel(value.id) &&
  (value.source === undefined || value.source === 'auto');

const envelope = ['id', 'time', 'page', 'pageViewId', 'kind', 'target', 'section', 'sampleRate', 'sessionRate'];
const pointFields = ['x', 'y', 'width', 'height', 'pointer'];

function validLayout(layout: unknown): boolean {
  return isRecord(layout) && only(layout, ['width', 'height', 'scrollX', 'scrollY', 'background', 'blocks']) &&
    count(layout.width) && layout.width > 0 && isCoordinate(layout.width) &&
    count(layout.height) && layout.height > 0 && isCoordinate(layout.height) &&
    isCoordinate(layout.scrollX) && isCoordinate(layout.scrollY) && isColor(layout.background) &&
    Array.isArray(layout.blocks) && layout.blocks.length <= MAX_REPLAY_BLOCKS && layout.blocks.every((block: unknown) =>
      isRecord(block) && only(block, ['x', 'y', 'width', 'height', 'background', 'foreground', 'border', 'fontSize', 'label', 'fixed']) &&
      [block.x, block.y, block.width, block.height].every(isCoordinate) && block.width > 0 && block.height > 0 &&
      [block.background, block.foreground, block.border].every(isColor) &&
      count(block.fontSize) && block.fontSize >= 8 && block.fontSize <= 64 &&
      (block.label === undefined || typeof block.label === 'string' && block.label.length <= 100) &&
      (block.fixed === undefined || block.fixed === true));
}

// DOM replay. Payloads are rebuilt into a document by a player, so nothing executable may pass:
// no script-capable elements, no event-handler attributes and no script URLs, in any field.
const forbiddenTags = new Set(['script', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base',
  'meta', 'link', 'style', 'template', 'portal', 'param', 'title', 'head', 'html']);
const forbiddenAttributes = new Set(['srcdoc', 'value', 'formaction', 'action', 'http-equiv', 'srcset', 'ping', 'nonce', 'integrity']);
const urlAttributes = new Set(['href', 'src', 'xlink:href', 'poster', 'background', 'cite', 'longdesc', 'data']);
const tagPattern = /^[a-zA-Z][a-zA-Z0-9-]{0,63}$/;
const attributeNamePattern = /^[a-zA-Z_:][-a-zA-Z0-9_:.]{0,63}$/;
const scriptScheme = /(?:java|vb|live)script:|data:text\/html/i;
const scriptMarkup = /<\s*\/?\s*script|<\s*\/\s*style/i;
const cssExecutable = /(?<![-\w])expression\s*\(|-moz-binding|(?<![-\w])behavior\s*:|@import/i;
const domId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= 2 ** 31;
const domParent = (value: unknown) => value === 0 || domId(value);
const isHttpUrl = (value: unknown) => typeof value === 'string' && value.length <= 2048 && /^https?:\/\/[^\s"'<>\\]+$/i.test(value);
const isOrigin = (value: unknown) => typeof value === 'string' &&
  /^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::\d{1,5})?$/i.test(value);
// eslint-disable-next-line no-control-regex
const ignoredInSchemes = new RegExp('[\\x00-\\x20\\x7f-\\xa0' + String.fromCharCode(0x200b) + '-' +
  String.fromCharCode(0x200f, 0x2028, 0x2029, 0xfeff) + ']', 'g');

/**
 * Whether a string is free of script URLs and script markup. Scheme checks ignore case, whitespace and control
 * characters, which browsers drop inside URL schemes ("java\tscript:").
 */
export function safeDomValue(value: unknown, max = MAX_DOM_ATTRIBUTE_LENGTH): value is string {
  return typeof value === 'string' && value.length <= max && !scriptMarkup.test(value) &&
    !scriptScheme.test(value.replace(ignoredInSchemes, ''));
}

/** Decodes CSS escapes so `\6a avascript:` cannot hide a scheme or a keyword. */
const unescapeCss = (value: string) => value.replace(/\\([0-9a-f]{1,6})\s?|\\([^\n0-9a-f])/gi, (_, hex: string, char: string) => {
  if (char) return char;
  const code = parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : String.fromCharCode(0xfffd);
});

/** Style sheet text or a `style` attribute: also no legacy script-capable CSS and no `@import`. */
function safeCss(value: unknown, max?: number): value is string {
  if (!safeDomValue(value, max) || cssExecutable.test(value)) return false;
  const decoded = unescapeCss(value);
  return decoded === value || safeDomValue(decoded, Infinity) && !cssExecutable.test(decoded);
}

/** Whether one attribute may appear in a DOM replay payload: no handlers, no script URLs, URLs only as absolute HTTP(S). */
export function safeDomAttribute(name: string, value: unknown): boolean {
  const lower = name.toLowerCase();
  if (!attributeNamePattern.test(name) || lower.startsWith('on') || forbiddenAttributes.has(lower) || !safeDomValue(value)) return false;
  if (lower === 'style') return safeCss(value);
  return !urlAttributes.has(lower) || value === '' || /^#[\w.:-]{0,100}$/.test(value) || isHttpUrl(value) && !/&#|&colon;/i.test(value);
}

/** Whether style sheet text may appear in a DOM replay payload. */
export const safeDomStyle = (text: unknown): text is string => safeCss(text, MAX_DOM_TEXT);

function validAttributes(attrs: unknown): boolean {
  if (!isRecord(attrs)) return false;
  const entries = Object.entries(attrs);
  return entries.length <= MAX_DOM_ATTRIBUTES && entries.every(([name, value]) => safeDomAttribute(name, value));
}

/** Whether a DOM replay payload may contain this element name. Script-capable and document-level elements are refused. */
export const safeDomTag = (tag: unknown): tag is string => typeof tag === 'string' && tagPattern.test(tag) && !forbiddenTags.has(tag.toLowerCase());
const masked = (value: unknown) => typeof value === 'string' && value.length <= MAX_DOM_VALUE_LENGTH && /^\**$/.test(value);

/** Validates one serialized DOM node: element, text or sized placeholder. */
export function validDomNode(node: unknown): boolean {
  if (!isRecord(node) || !domId(node.id) || !domParent(node.parent) || node.id === node.parent) return false;
  if (node.text !== undefined) return only(node, ['id', 'parent', 'text']) && safeDomValue(node.text, MAX_DOM_TEXT);
  if (!safeDomTag(node.tag) || (node.attrs !== undefined && !validAttributes(node.attrs))) return false;
  if (node.placeholder !== undefined) {
    return only(node, ['id', 'parent', 'tag', 'placeholder', 'width', 'height', 'attrs']) &&
      oneOf(['excluded', 'frame', 'media', 'image'], node.placeholder) &&
      count(node.width) && isCoordinate(node.width) && count(node.height) && isCoordinate(node.height);
  }
  return only(node, ['id', 'parent', 'tag', 'attrs', 'value', 'checked']) &&
    (node.value === undefined || masked(node.value)) && (node.checked === undefined || typeof node.checked === 'boolean');
}

const validStyle = (style: unknown) => isRecord(style) && (
  only(style, ['href']) && isHttpUrl(style.href) && safeDomValue(style.href) ||
  only(style, ['text']) && safeCss(style.text, MAX_DOM_TEXT));
const validStyles = (styles: unknown) => Array.isArray(styles) && styles.length > 0 && styles.length <= MAX_DOM_NODES && styles.every(validStyle);
const validNodes = (nodes: unknown) => Array.isArray(nodes) && nodes.length > 0 && nodes.length <= MAX_DOM_NODES && nodes.every(validDomNode);

/** Validates one incremental DOM change. */
export function validDomMutation(mutation: unknown): boolean {
  if (!isRecord(mutation)) return false;
  switch (mutation.op) {
    case 'add':
      return only(mutation, ['op', 'nodes', 'next']) && validNodes(mutation.nodes) && (mutation.next === undefined || domId(mutation.next));
    case 'remove':
      return only(mutation, ['op', 'id']) && domId(mutation.id);
    case 'attr': {
      const name = typeof mutation.name === 'string' ? mutation.name : '';
      return only(mutation, ['op', 'id', 'name', 'value']) && domId(mutation.id) &&
        (mutation.value === null ? attributeNamePattern.test(name) : validAttributes({ [name]: mutation.value }));
    }
    case 'text':
      return only(mutation, ['op', 'id', 'text']) && domId(mutation.id) && safeDomValue(mutation.text, MAX_DOM_TEXT);
    case 'value':
      return only(mutation, ['op', 'id', 'value', 'checked']) && domId(mutation.id) && masked(mutation.value) &&
        (mutation.checked === undefined || typeof mutation.checked === 'boolean');
    case 'scroll':
      return only(mutation, ['op', 'id', 'x', 'y']) && (mutation.id === 0 || domId(mutation.id)) &&
        isCoordinate(mutation.x) && isCoordinate(mutation.y);
    case 'style':
      return only(mutation, ['op', 'styles']) && validStyles(mutation.styles);
    default:
      return false;
  }
}

function validDomSnapshot(event: Fields): boolean {
  const { viewport, scroll } = event;
  return isUuid(event.snapshot) && count(event.parts) && event.parts >= 1 && event.parts <= MAX_DOM_PARTS &&
    count(event.part) && event.part < event.parts &&
    (event.nodes !== undefined || event.styles !== undefined || event.part === 0) &&
    (event.nodes === undefined || validNodes(event.nodes)) && (event.styles === undefined || validStyles(event.styles)) &&
    (viewport === undefined || isRecord(viewport) && only(viewport, ['width', 'height']) && count(viewport.width) && count(viewport.height)) &&
    (scroll === undefined || isRecord(scroll) && only(scroll, ['x', 'y']) && isCoordinate(scroll.x) && isCoordinate(scroll.y)) &&
    (event.origin === undefined || isOrigin(event.origin)) &&
    (event.html === undefined || validAttributes(event.html)) && (event.truncated === undefined || event.truncated === true);
}

function validGesture(gesture: unknown): boolean {
  if (!isRecord(gesture)) return false;
  switch (gesture.kind) {
    case 'swipe':
      return only(gesture, ['kind', 'direction', 'distance', 'speed', 'pathLength', 'reversals']) && count(gesture.distance) &&
        ['speed', 'pathLength', 'reversals'].every(key => gesture[key] === undefined || count(gesture[key])) &&
        oneOf(['up', 'down', 'left', 'right'], gesture.direction);
    case 'long_press':
      return only(gesture, ['kind']);
    case 'pinch':
      return only(gesture, ['kind', 'scale', 'rotation']) && Number.isFinite(gesture.scale) && gesture.scale >= 0 &&
        (gesture.rotation === undefined || Number.isFinite(gesture.rotation) && Math.abs(gesture.rotation) <= 180);
    case 'rotate':
      return only(gesture, ['kind', 'degrees']) && Number.isFinite(gesture.degrees) && Math.abs(gesture.degrees) <= 180;
    case 'drag':
      return only(gesture, ['kind', 'distance', 'pathLength', 'reversals']) &&
        [gesture.distance, gesture.pathLength, gesture.reversals].every(count);
    default:
      return false;
  }
}

function validPointEvent(event: Fields): boolean {
  const fields = [...envelope, ...pointFields];
  if (event.kind === 'click') {
    fields.push('activation', 'control', 'keyboard', 'interactive');
    if (event.activation !== undefined && !oneOf(['pointer', 'other'], event.activation)) return false;
    if (event.keyboard !== undefined && (event.keyboard !== true || event.activation !== 'other')) return false;
    if (event.interactive !== undefined && (typeof event.interactive !== 'boolean' || event.pointer !== 'touch')) return false;
    if (event.control !== undefined && !isTarget(event.control, ['a', 'btn'])) return false;
  }
  if (event.kind === 'pointer') {
    fields.push('speed');
    if (!count(event.speed)) return false;
  }
  if (event.kind === 'rage_tap') {
    fields.push('taps');
    if (!count(event.taps) || event.taps < 3 || event.pointer !== 'touch') return false;
  }
  if (event.kind === 'tap_miss') {
    fields.push('control', 'distance');
    if (!isTarget(event.control, ['a', 'btn']) || !count(event.distance) || event.pointer !== 'touch') return false;
  }
  return only(event, fields) && Number.isSafeInteger(event.x) && Number.isSafeInteger(event.y) &&
    count(event.width) && count(event.height) && oneOf(['mouse', 'pen', 'touch', 'unknown'], event.pointer);
}

/** Validates one event as a receiver should, including kind-specific fields and the business registry. */
/** Partial mood weights: known moods and terms only, each a finite number from 0 to MAX_MOOD_WEIGHT. */
export function validMoodWeights(value: unknown): value is MoodWeights {
  if (!isRecord(value) || !only(value, Object.keys(moodWeightTerms))) return false;
  return Object.entries(value).every(([mood, terms]) => isRecord(terms) &&
    only(terms, moodWeightTerms[mood as keyof typeof moodWeightTerms]) &&
    Object.values(terms).every(weight => typeof weight === 'number' && Number.isFinite(weight) && weight >= 0 && weight <= MAX_MOOD_WEIGHT));
}

/** A receiver's mood model: a label for reports and its weights. */
export function validMoodModel(value: unknown): value is MoodModel {
  return isRecord(value) && only(value, ['model', 'weights']) && isLabel(value.model) && validMoodWeights(value.weights);
}

export function validEvent(value: unknown, registry: BusinessRegistry = {}): boolean {
  if (!isRecord(value)) return false;
  const event = value;
  if (!isUuid(event.id) || !isUuid(event.pageViewId) || !count(event.time) || event.time > MAX_TIME || !isLabel(event.page)) return false;
  const { target, section } = event;
  if (event.sessionRate !== undefined && (!ratio(event.sessionRate) || event.sessionRate < MIN_RATE)) return false;
  if (event.sampleRate !== undefined && (event.kind !== 'pointer' || !ratio(event.sampleRate) || event.sampleRate < MIN_RATE)) return false;
  if (section !== undefined && (!isRecord(section) || !only(section, ['id', 'x', 'y']) ||
    !isLabel(section.id) || !ratio(section.x) || !ratio(section.y))) return false;
  if (target !== undefined && !isTarget(target)) return false;
  const has = (...fields: string[]) => only(event, [...envelope, ...fields]);
  switch (event.kind) {
    case 'pointer':
    case 'pointer_down':
    case 'pointer_up':
    case 'pointer_cancel':
    case 'click':
    case 'dead_click':
    case 'error_click':
    case 'rage_tap':
    case 'tap_miss':
      return validPointEvent(event);
    case 'idle':
    case 'page_visible':
    case 'section_visible':
    case 'hover':
    case 'hover_without_click':
    case 'pointer_pause':
      return has('durationMs') && count(event.durationMs);
    case 'pointer_pause_outcome':
      return has('clicked') && typeof event.clicked === 'boolean' && oneOf(['a', 'btn'], target?.kind);
    case 'rapid_reversal':
      return has('reversals') && count(event.reversals);
    case 'scroll':
      return has('depth') && ratio(event.depth);
    case 'page_view': {
      const { viewport } = event;
      return has('viewport', 'navigation') && (event.navigation === undefined || oneOf(navigationTypes, event.navigation)) &&
        (viewport === undefined ||
        isRecord(viewport) && only(viewport, ['width', 'height']) && count(viewport.width) && count(viewport.height));
    }
    case 'lifecycle':
      return has('state', 'awayMs') && oneOf(['visible', 'hidden', 'restored', 'leave'], event.state) &&
        (event.awayMs === undefined || oneOf(['visible', 'restored'], event.state) && count(event.awayMs));
    case 'viewport_change':
      return has('width', 'height', 'orientation') && count(event.width) && count(event.height) &&
        oneOf(['portrait', 'landscape'], event.orientation);
    case 'business':
      return has('name', 'properties') && typeof event.name === 'string' &&
        validBusinessEvent(registry, event.name, event.properties);
    case 'component':
      return has('state') && !!target && oneOf(['open', 'closed'], event.state);
    case 'focus':
      return has('input', 'direction') && !!target && oneOf(['keyboard', 'pointer', 'unknown'], event.input) &&
        (event.direction === undefined || event.input === 'keyboard' && oneOf(['forward', 'backward'], event.direction));
    case 'action_result':
      return has('name', 'outcome', 'durationMs') && isLabel(event.name) &&
        oneOf(['success', 'error'], event.outcome) && count(event.durationMs);
    case 'performance':
      return has('name', 'value') && oneOf(['FCP', 'LCP', 'CLS', 'INP'], event.name) &&
        Number.isFinite(event.value) && event.value >= 0;
    case 'delivery_health':
      return has('dropped') && count(event.dropped) && event.dropped > 0;
    case 'frontend_error':
      return has('source') && oneOf(['script', 'promise'], event.source);
    case 'replay_layout':
      return has('layout') && validLayout(event.layout);
    case 'replay_scroll':
      return has('x', 'y') && isCoordinate(event.x) && isCoordinate(event.y);
    case 'dom_snapshot':
      return has('snapshot', 'part', 'parts', 'nodes', 'styles', 'viewport', 'scroll', 'origin', 'html', 'truncated') &&
        validDomSnapshot(event);
    case 'dom_mutations':
      return has('snapshot', 'mutations') && isUuid(event.snapshot) && Array.isArray(event.mutations) &&
        event.mutations.length > 0 && event.mutations.length <= MAX_DOM_MUTATIONS && event.mutations.every(validDomMutation);
    case 'gesture':
      return has('gesture', 'durationMs') && count(event.durationMs) && validGesture(event.gesture);
    case 'mood':
      return has('mood', 'score', 'trigger', 'input', 'model') && oneOf(moodNames, event.mood) && ratio(event.score) &&
        (event.trigger === undefined || oneOf(fastKinds, event.trigger)) && (event.input === undefined || oneOf(moodInputs, event.input)) &&
        (event.model === undefined || isLabel(event.model));
    case 'mood_end':
      return has('mood', 'durationMs') && oneOf(moodNames, event.mood) && count(event.durationMs);
    case 'form_start':
    case 'form_submit':
      return has() && target?.kind === 'form';
    case 'form_abandon':
      return has('field') && target?.kind === 'form' && (event.field === undefined || isLabel(event.field));
    case 'form_field':
      return has('field', 'durationMs', 'corrections', 'invalid', 'filled') && target?.kind === 'form' && isLabel(event.field) &&
        count(event.durationMs) && count(event.corrections) && typeof event.invalid === 'boolean' && typeof event.filled === 'boolean';
    case 'click_intent':
      return has('probability', 'clicked', 'leadMs', 'clickedOther', 'adjusted', 'accuracy') && oneOf(['a', 'btn'], target?.kind) &&
        ratio(event.probability) && typeof event.clicked === 'boolean' && count(event.leadMs) &&
        (event.clickedOther === undefined || (typeof event.clickedOther === 'boolean' && !(event.clickedOther && event.clicked))) &&
        (event.adjusted === undefined || ratio(event.adjusted)) && (event.accuracy === undefined || ratio(event.accuracy));
    case 'zoom':
      return has('scale') && Number.isFinite(event.scale) && event.scale > 0 && event.scale <= 20;
    case 'help':
      return has('state', 'trigger') && oneOf(['shown', 'accepted', 'dismissed', 'held_out'], event.state) &&
        (oneOf(moodNames, event.trigger) || oneOf(fastKinds, event.trigger));
    case 'help_outcome':
      return has('trigger', 'offer', 'outcome', 'durationMs') && (oneOf(moodNames, event.trigger) || oneOf(fastKinds, event.trigger)) &&
        oneOf(helpOffers, event.offer) && oneOf(helpOutcomes, event.outcome) && count(event.durationMs);
    case 'copy':
    case 'paste':
    case 'open':
    case 'account_created':
      return has();
    default:
      return false;
  }
}

/** Validates a complete ingest batch. A receiver should reject the whole batch if any event is invalid. */
export function validBatch(value: unknown, registry: BusinessRegistry = {}): value is EventBatch {
  return isRecord(value) && only(value, ['version', 'visitorId', 'sessionId', 'events']) &&
    value.version === VERSION && isUuid(value.visitorId) && isUuid(value.sessionId) &&
    Array.isArray(value.events) && value.events.length > 0 && value.events.length <= MAX_BATCH &&
    value.events.every(event => validEvent(event, registry));
}
