const { Oculus, exampleRegistry, inspectAnnotations } = window.OculusSDK;

const $ = id => document.getElementById(id);
const oculus = new Oculus('/api', { events: exampleRegistry, lifecycle: true, focus: true, detailedTouch: true, performance: true, errors: true, queueMetrics: true, replay: true });
const consentKey = 'oculus.demo.recording';
const relatedPage = location.pathname === '/demo/return';
const pageLabel = relatedPage ? 'related-page' : 'field-notes';
if (relatedPage) {
  $('route-link').href = '/';
  $('route-link').textContent = 'Open main page';
}
let recording = false;
let cursor = null;

function setRecording(enabled) {
  recording = enabled;
  if (recording) {
    oculus.start(pageLabel);
    oculus.trackEvent('release_view', { release: relatedPage ? 'current' : 'baseline' });
  }
  else oculus.stop();
  $('toggle').textContent = recording ? 'Stop recording' : 'Start recording';
  $('status').textContent = recording ? 'Recording interactions on this page.' : 'Recording is off.';
}
$('toggle').onclick = () => {
  setRecording(!recording);
  sessionStorage.setItem(consentKey, String(recording));
};
setRecording(sessionStorage.getItem(consentKey) === 'true');
window.addEventListener('pageshow', () => {
  const enabled = sessionStorage.getItem(consentKey) === 'true';
  if (enabled !== recording) setRecording(enabled);
});

const art = document.createElement('canvas');
art.width = 800;
art.height = 320;
const ctx = art.getContext('2d');
const sky = ctx.createLinearGradient(0, 0, 0, 320);
sky.addColorStop(0, '#1e275e');
sky.addColorStop(1, '#e78f91');
ctx.fillStyle = sky;
ctx.fillRect(0, 0, 800, 320);
ctx.fillStyle = '#ffe0ac';
ctx.beginPath();
ctx.arc(573, 113, 42, 0, Math.PI * 2);
ctx.fill();
['#675681', '#43416c', '#23294c', '#151e38'].forEach((color, layer) => {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, 320);
  for (let x = 0; x <= 800; x += 4) {
    ctx.lineTo(x, 168 + layer * 34 + Math.sin(x / 88 + layer) * 29 + Math.cos(x / 51 - layer) * 10);
  }
  ctx.lineTo(800, 320);
  ctx.fill();
});
$('landscape').src = $('large-image').src = art.toDataURL();

$('open-image').onclick = () => {
  $('image-dialog').showModal();
  oculus.track('open', { kind: 'img', id: 'landscape' });
};

$('account').onsubmit = event => {
  event.preventDefault();
  oculus.track('account_created', { kind: 'btn', id: 'create-account' });
  $('account-status').textContent = 'Demo account created for ' + $('alias').value + '.';
  event.currentTarget.reset();
  event.currentTarget.querySelector('button').disabled = true;
};

async function loadHistory(append = false) {
  $('history').disabled = $('more').disabled = true;
  try {
    const result = await oculus.history(append ? cursor : undefined);
    cursor = result.nextCursor;
    if (!append) $('sessions').replaceChildren();
    for (const session of result.sessions) {
      const row = document.createElement('li');
      row.textContent = new Date(session.firstSeen).toLocaleString() + ' · ' + session.eventCount + ' events';
      $('sessions').append(row);
    }
    $('more').hidden = !cursor;
    $('history-status').textContent = result.sessions.length ? '' : 'No sessions recorded yet.';
  } catch (error) {
    $('history-status').textContent = error.message;
  } finally {
    $('history').disabled = $('more').disabled = false;
  }
}
$('history').onclick = () => loadHistory();
$('more').onclick = () => loadHistory(true);

document.querySelector('.gesture-pad').addEventListener('contextmenu', event => event.preventDefault());

for (const [id, name] of [['feedback-form', 'visitor_feedback'], ['support-form', 'support_request']]) {
  $(id).onsubmit = async event => {
    event.preventDefault();
    if (!recording) {
      $('feedback-status').textContent = 'Start recording before sending feedback.';
      return;
    }
    const fields = new FormData(event.currentTarget);
    oculus.trackEvent(name, name === 'support_request'
      ? { topic: fields.get('topic'), share_replay: fields.has('share') }
      : { reason: fields.get('reason') });
    $('feedback-status').textContent = await oculus.flush() ? 'Sent to the local demo.' : 'Saved in the current queue.';
  };
}

let marked;
$('inspect-annotations').onclick = () => {
  const issues = inspectAnnotations();
  const list = $('annotation-issues');
  list.replaceChildren();
  if (!issues.length) list.textContent = 'No annotation issues found.';
  for (const issue of issues) {
    const row = document.createElement('li');
    const locate = document.createElement('button');
    locate.type = 'button';
    locate.className = 'secondary';
    locate.textContent = issue.issue.replaceAll('_', ' ') + ' · ' + issue.target.kind + '/' + issue.target.id;
    locate.onclick = () => {
      marked?.classList.remove('inspector-highlight');
      marked = issue.element;
      marked.classList.add('inspector-highlight');
      marked.scrollIntoView({ block: 'center' });
    };
    row.append(locate);
    list.append(row);
  }
};
$('annotation-inspector').ontoggle = event => {
  if (event.currentTarget.open) return;
  marked?.classList.remove('inspector-highlight');
  marked = undefined;
};
