function latestAt(events, time) {
  let left = 0;
  let right = events.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (events[middle].time <= time) left = middle + 1;
    else right = middle;
  }
  return events[left - 1];
}

const isPointerPosition = event => ['pointer', 'pointer_down', 'pointer_up', 'click'].includes(event.kind) &&
  event.activation !== 'other';
export const actionKinds = new Set([
  'click', 'open', 'form_start', 'form_submit', 'form_abandon', 'account_created', 'copy', 'paste',
  'action_result', 'gesture', 'business', 'component', 'replay_scroll'
]);

export function preparePageReplay(events, first) {
  const layouts = [];
  const scrolling = [];
  const positions = [];
  const actions = [];
  let previousScroll;
  for (const event of events) {
    if (event.kind === 'replay_layout') {
      layouts.push(event);
      if (!previousScroll || previousScroll.x !== event.layout.scrollX || previousScroll.y !== event.layout.scrollY) {
        scrolling.push({ time: event.time, x: event.layout.scrollX, y: event.layout.scrollY });
      }
      previousScroll = { x: event.layout.scrollX, y: event.layout.scrollY };
    }
    if (event.kind === 'replay_scroll') {
      scrolling.push(event);
      previousScroll = event;
    }
    if (isPointerPosition(event)) positions.push(event);
    if (actionKinds.has(event.kind)) actions.push(event);
  }
  return { layouts, scrolling, positions, actions, first };
}

export function replayAt(replay, elapsed) {
  const time = replay.first + elapsed;
  return {
    layout: latestAt(replay.layouts, time)?.layout,
    scroll: latestAt(replay.scrolling, time),
    pointer: latestAt(replay.positions, time),
    action: latestAt(replay.actions, time),
    time
  };
}

export function drawPage(canvas, frame) {
  const { layout, scroll, pointer, time, action } = frame;
  if (!layout) return false;
  const { width, height } = canvas.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext('2d');
  const scale = Math.min(width / layout.width, height / layout.height);
  context.setTransform(pixelRatio * scale, 0, 0, pixelRatio * scale,
    (width - layout.width * scale) * pixelRatio / 2, (height - layout.height * scale) * pixelRatio / 2);
  context.beginPath();
  context.rect(0, 0, layout.width, layout.height);
  context.clip();
  context.fillStyle = layout.background;
  context.fillRect(0, 0, layout.width, layout.height);
  const x = scroll?.x ?? layout.scrollX;
  const y = scroll?.y ?? layout.scrollY;
  for (const block of layout.blocks) {
    const left = block.x - (block.fixed ? 0 : x);
    const top = block.y - (block.fixed ? 0 : y);
    if (left > layout.width || top > layout.height || left + block.width < 0 || top + block.height < 0) continue;
    context.fillStyle = block.background;
    context.fillRect(left, top, block.width, block.height);
    context.strokeStyle = block.border;
    context.strokeRect(left, top, block.width, block.height);
    if (block.label && block.width > 8) {
      context.fillStyle = block.foreground;
      context.font = block.fontSize + 'px system-ui, sans-serif';
      context.textBaseline = 'middle';
      context.fillText(block.label, left + 4, top + Math.min(block.height / 2, block.fontSize), block.width - 8);
    }
  }
  if (pointer && pointer.width && pointer.height &&
      (pointer.pointer !== 'touch' || time - pointer.time <= 400)) {
    const px = pointer.x * layout.width / pointer.width;
    const py = pointer.y * layout.height / pointer.height;
    context.beginPath();
    context.arc(px, py, 5 / scale, 0, Math.PI * 2);
    context.fillStyle = pointer.pointer === 'touch' ? '#fac082' : '#9af4d1';
    context.fill();
    context.lineWidth = 2 / scale;
    context.strokeStyle = '#0b1528';
    context.stroke();
  }
  if (action?.kind === 'click' && action.activation !== 'other' && action.width &&
      action.height && time - action.time <= 650) {
    context.beginPath();
    context.arc(action.x * layout.width / action.width, action.y * layout.height / action.height, 11 / scale, 0, Math.PI * 2);
    context.strokeStyle = '#fdd18d';
    context.lineWidth = 2 / scale;
    context.stroke();
  }
  return true;
}

export function actionLabel(event) {
  if (event.kind === 'replay_scroll') return 'Scroll · ' + event.y + ' px down';
  if (event.kind === 'gesture') return 'Touch gesture · ' + event.gesture.kind.replaceAll('_', ' ');
  const action = event.kind === 'click' && event.keyboard ? 'Keyboard activation' : (event.name ?? event.kind).replaceAll('_', ' ');
  const target = event.control ?? event.target;
  return action + (target ? ' · ' + target.id : '');
}

export function movementAnalysis(events) {
  const ratio = (label, matching, observed) => ({
    label, matching, observed, percent: observed ? Math.round(matching / observed * 100) : null
  });
  const motion = events.filter(event => event.kind === 'pointer' && event.speed > 0);
  const completedPauses = events.filter(event => event.kind === 'pointer_pause_outcome');
  const hovers = events.filter(event => event.kind === 'hover' && ['a', 'btn'].includes(event.target?.kind));
  const nonActivating = events.filter(event => event.kind === 'hover_without_click');
  const clicks = events.filter(event => event.kind === 'click');
  const sectionViews = new Set(events.filter(event => event.kind === 'section_visible').map(event => event.target?.id).filter(Boolean));
  const selections = new Set(clicks.map(event => event.section?.id).filter(Boolean));
  return {
    pauses: events.filter(event => event.kind === 'pointer_pause').length,
    reversals: events.filter(event => event.kind === 'rapid_reversal').length,
    rows: [
      ratio('Fast movement at 500 CSS px/s or above', motion.filter(event => event.speed >= 500).length, motion.length),
      ratio('Completed pauses followed by a click', completedPauses.filter(event => event.clicked).length, completedPauses.length),
      ratio('Button or link hovers lasting at least 800 ms without a click', Math.min(hovers.length, nonActivating.length), hovers.length),
      ratio('Visible sections with a click', [...sectionViews].filter(section => selections.has(section)).length, sectionViews.size)
    ]
  };
}
