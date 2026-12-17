import { listGuides, getGuide, updateGuide, deleteGuide, deleteImage, getImage } from '../lib/db.js';
import { importJson } from '../lib/exporters.js';
import { send, toast, h, formatDate, createImageUrlCache } from '../lib/ui.js';

const $ = (id) => document.getElementById(id);
const images = createImageUrlCache(getImage);

let rec = { status: 'idle' };
let windowId = null;
let renderToken = 0;

async function init() {
  windowId = (await chrome.windows.getCurrent()).id;
  const { settings } = await chrome.storage.local.get('settings');
  $('mask-all').checked = !!settings?.maskAllValues;
  $('hold-clicks').checked = settings?.holdClicks !== false;
  rec = (await send({ type: 'GET_STATE' })).rec;
  await render();
}

async function render() {
  const recording = rec.status !== 'idle';
  $('idle-view').hidden = recording;
  $('rec-view').hidden = !recording;
  if (recording) await renderRecording();
  else await renderLibrary();
}

// ---------- Library ----------

async function renderLibrary() {
  const guides = await listGuides();
  const list = $('guide-list');
  list.replaceChildren(
    ...guides.map((g) =>
      h('li', { class: 'guide-item' },
        h('h3', { text: g.title }),
        h('div', { class: 'guide-meta', text: `${g.steps.length} step${g.steps.length === 1 ? '' : 's'} · ${formatDate(g.updatedAt)}` }),
        h('div', { class: 'guide-actions' },
          h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => openReview(g.id) }, 'Review & export'),
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => start({ guideId: g.id }) }, 'Continue recording'),
          h('button', { class: 'btn btn-sm btn-ghost btn-danger', type: 'button', onclick: () => removeGuide(g) }, 'Delete')
        )
      )
    )
  );
  $('empty-library').hidden = guides.length > 0;
}

async function openReview(guideId) {
  const url = chrome.runtime.getURL(`review/review.html?guide=${encodeURIComponent(guideId)}`);
  const [current] = await chrome.tabs.query({ active: true, windowId });
  await chrome.tabs.create({ url, windowId, index: current ? current.index + 1 : undefined });
}

async function removeGuide(g) {
  if (!confirm(`Delete "${g.title}" and all of its screenshots?`)) return;
  await deleteGuide(g.id);
  notifyChanged(g.id);
  await renderLibrary();
}

async function start({ title, guideId } = {}) {
  try {
    const res = await send({ type: 'START', windowId, title, guideId });
    rec = res.rec;
    $('guide-title').value = '';
    await render();
  } catch (err) {
    toast(err.message, { error: true, ms: 6000 });
  }
}

$('start-form').addEventListener('submit', (e) => {
  e.preventDefault();
  start({ title: $('guide-title').value.trim() });
});

$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const guide = await importJson(file);
    toast(`Imported "${guide.title}"`);
    await renderLibrary();
  } catch (err) {
    toast(err.message, { error: true });
  }
});

async function saveSetting(key, value) {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...(settings || {}), [key]: value } });
}
$('mask-all').addEventListener('change', (e) => saveSetting('maskAllValues', e.target.checked));
$('hold-clicks').addEventListener('change', (e) => saveSetting('holdClicks', e.target.checked));

// ---------- Recording ----------

function positionLabel(guide) {
  const pos = rec.position || { mode: 'append' };
  if (pos.mode === 'append') return null;
  const idx = guide.steps.findIndex((s) => s.id === pos.stepId);
  if (idx === -1) return null;
  return pos.mode === 'replace'
    ? `Your next action will replace step ${idx + 1}.`
    : `New steps will be inserted after step ${idx + 1}.`;
}

async function renderRecording() {
  const token = ++renderToken;
  const guide = await getGuide(rec.guideId);
  if (!guide || token !== renderToken) return;

  const paused = rec.status === 'paused';
  $('rec-pill').className = `pill ${paused ? 'paused' : 'recording'}`;
  $('rec-pill').textContent = paused ? 'Paused' : 'Recording';
  $('rec-title').textContent = guide.title;
  $('btn-pause').textContent = paused ? 'Resume' : 'Pause';
  $('btn-pause').title = 'Pause or resume capturing clicks (Alt+Shift+P)';

  const label = positionLabel(guide);
  $('position-banner').hidden = !label;
  $('position-text').textContent = label || '';

  const anchorId = rec.position?.mode !== 'append' ? rec.position?.stepId : null;
  const items = await Promise.all(guide.steps.map((s, i) => stepItem(guide, s, i, anchorId)));
  if (token !== renderToken) return;
  $('step-list').replaceChildren(...items);
  $('empty-steps').hidden = guide.steps.length > 0;
  images.prune(new Set(guide.steps.map((s) => s.imageId).filter(Boolean)));

  const focus = anchorId ? $('step-list').querySelector(`[data-id="${CSS.escape(anchorId)}"]`) : $('step-list').lastElementChild;
  focus?.scrollIntoView({ block: 'nearest' });
}

async function stepItem(guide, step, index, anchorId) {
  const url = await images.get(step.imageId);
  const thumb = url
    ? h('img', { class: 'step-thumb', src: url, alt: '' })
    : h('div', { class: 'step-thumb step-note-thumb', text: step.description || 'Text-only step' });

  const title = h('input', {
    class: 'step-title-input',
    type: 'text',
    value: step.title,
    'aria-label': `Step ${index + 1} title`
  });
  title.addEventListener('change', async () => {
    await updateGuide(guide.id, (g) => {
      const s = g.steps.find((x) => x.id === step.id);
      if (s) { s.title = title.value; s.titleEdited = true; }
      return g;
    });
    notifyChanged(guide.id);
  });

  const hasImage = !!step.imageId;
  return h('li', { class: `step-item${step.id === anchorId ? ' anchor' : ''}`, dataset: { id: step.id } },
    thumb,
    h('div', { class: 'step-body' },
      h('div', { class: 'step-row' }, h('span', { class: 'step-num', text: index + 1 }), title),
      h('div', { class: 'step-tools' },
        hasImage && h('button', { class: 'btn btn-sm', type: 'button', title: 'Replace the screenshot with the page as it looks right now', onclick: () => retake(step.id) }, 'Retake'),
        h('button', { class: 'btn btn-sm', type: 'button', title: 'Your next click or entry replaces this step', onclick: () => setPosition({ mode: 'replace', stepId: step.id }) }, 'Re-record'),
        h('button', { class: 'btn btn-sm', type: 'button', title: 'Record new steps directly after this one', onclick: () => setPosition({ mode: 'insertAfter', stepId: step.id }) }, 'Insert after'),
        h('button', { class: 'btn btn-sm btn-ghost btn-danger', type: 'button', onclick: () => removeStep(guide.id, step) }, 'Delete')
      )
    )
  );
}

async function setPosition(position) {
  try {
    rec = (await send({ type: 'SET_POSITION', position })).rec;
    await render();
  } catch (err) {
    toast(err.message, { error: true });
  }
}

async function retake(stepId) {
  try {
    await send({ type: 'RETAKE', stepId });
    toast('Screenshot replaced');
  } catch (err) {
    toast(err.message, { error: true });
  }
}

async function removeStep(guideId, step) {
  await updateGuide(guideId, (g) => {
    g.steps = g.steps.filter((s) => s.id !== step.id);
    return g;
  });
  if (step.imageId) await deleteImage(step.imageId);
  if (rec.position?.stepId === step.id) await setPosition({ mode: 'append' });
  notifyChanged(guideId);
  await render();
}

function notifyChanged(guideId) {
  chrome.runtime.sendMessage({ type: 'GUIDE_UPDATED', guideId }).catch(() => {});
}

$('btn-pause').addEventListener('click', async () => {
  try {
    rec = (await send({ type: rec.status === 'paused' ? 'RESUME' : 'PAUSE' })).rec;
    await render();
  } catch (err) {
    toast(err.message, { error: true });
  }
});

$('btn-snapshot').addEventListener('click', async () => {
  try {
    await send({ type: 'SNAPSHOT' });
  } catch (err) {
    toast(err.message, { error: true });
  }
});

$('btn-note').addEventListener('click', () => {
  $('note-title').value = '';
  $('note-desc').value = '';
  $('note-dialog').showModal();
});

$('note-dialog').addEventListener('close', async () => {
  if ($('note-dialog').returnValue !== 'ok') return;
  try {
    await send({ type: 'ADD_NOTE', title: $('note-title').value.trim(), description: $('note-desc').value.trim() });
  } catch (err) {
    toast(err.message, { error: true });
  }
});

$('btn-stop').addEventListener('click', async () => {
  try {
    rec = (await send({ type: 'STOP', openReview: true })).rec;
    await render();
  } catch (err) {
    toast(err.message, { error: true });
  }
});

$('btn-position-cancel').addEventListener('click', () => setPosition({ mode: 'append' }));

let pendingRender = false;
function scheduleRender() {
  if (document.activeElement?.classList.contains('step-title-input')) {
    pendingRender = true;
    return;
  }
  render();
}
$('step-list').addEventListener('focusout', () => {
  if (!pendingRender) return;
  pendingRender = false;
  setTimeout(scheduleRender, 0);
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'REC_STATE') {
    rec = msg.rec;
    scheduleRender();
  } else if (msg?.type === 'GUIDE_UPDATED') {
    scheduleRender();
  } else if (msg?.type === 'REC_ERROR') {
    toast(msg.message, { error: true });
  }
  return false;
});

init().catch((err) => toast(err.message, { error: true }));
