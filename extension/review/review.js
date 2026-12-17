import { getGuide, updateGuide, putImage, getImage, deleteImage, newId } from '../lib/db.js';
import { buildStep } from '../lib/steps.js';
import { drawAnnotatedStep, drawNoteCard, stepScale, NOTE_SIZE } from '../lib/render.js';
import {
  exportScreenshotsZip, exportMarkdownZip, exportHtml, exportJson, renderVideo, pickVideoMime,
  buildTeamsClipboard, copyRichToClipboard, copyStepImage, teamsChatUrl, postToWebhook, downloadBlob
} from '../lib/exporters.js';
import { toast, h, createImageUrlCache, debounce } from '../lib/ui.js';
import { slugify } from '../lib/steps.js';

const $ = (id) => document.getElementById(id);
const guideId = new URLSearchParams(location.search).get('guide');
const thumbs = createImageUrlCache(getImage);

let guide = null;
let selectedId = null;
let bitmap = null;
let bitmapFor = null;
let drag = null;

const TOOL_HINTS = {
  highlight: 'Drag on the screenshot to draw the highlight box. Click once to move the existing box to that spot.',
  click: 'Click on the screenshot to place the click marker.',
  redact: 'Drag over anything sensitive to pixelate it in every export. Click a redaction to remove it.'
};

// ---------- Load & save ----------

async function load() {
  guide = await getGuide(guideId);
  if (!guide) {
    document.body.replaceChildren(h('p', { class: 'empty', text: 'This guide no longer exists.' }));
    return;
  }
  document.title = `${guide.title} · Guide Recorder`;
  $('guide-title').value = guide.title;
  $('guide-desc').value = guide.description || '';
  autoGrow($('guide-desc'));
  if (!selectedId || !guide.steps.some((s) => s.id === selectedId)) selectedId = guide.steps[0]?.id || null;
  await renderList();
  await renderEditor();
}

function notifyChanged() {
  chrome.runtime.sendMessage({ type: 'GUIDE_UPDATED', guideId }).catch(() => {});
}

async function mutate(fn, { rerenderList = true, rerenderEditor = true } = {}) {
  // Save typed text first so a re-render can't show stale field values.
  await flushTextSaves();
  const saved = await updateGuide(guideId, (g) => {
    fn(g);
    return g;
  });
  if (saved) guide = saved;
  notifyChanged();
  if (rerenderList) await renderList();
  if (rerenderEditor) await renderEditor();
}

function mutateStep(fn, opts) {
  return mutate((g) => {
    const s = g.steps.find((x) => x.id === selectedId);
    if (s) fn(s);
  }, opts);
}

const selectedStep = () => guide?.steps.find((s) => s.id === selectedId) || null;

function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}

// ---------- Step list ----------

async function renderList() {
  $('step-count').textContent = `(${guide.steps.length})`;
  const items = await Promise.all(guide.steps.map(async (s, i) => {
    const url = await thumbs.get(s.imageId);
    const li = h('li', {
      class: `step-item${s.id === selectedId ? ' selected' : ''}`,
      draggable: 'true',
      tabindex: '0',
      dataset: { id: s.id },
      'aria-current': s.id === selectedId ? 'true' : null
    },
      h('span', { class: 'step-num', text: i + 1 }),
      url ? h('img', { src: url, alt: '' }) : h('div', { class: 'note-thumb', text: 'Note' }),
      h('span', { class: 't', text: s.title }),
      h('span', { class: 'move' },
        h('button', { type: 'button', title: 'Move up', 'aria-label': `Move step ${i + 1} up`, disabled: i === 0, onclick: (e) => { e.stopPropagation(); moveStep(i, i - 1); } }, '▲'),
        h('button', { type: 'button', title: 'Move down', 'aria-label': `Move step ${i + 1} down`, disabled: i === guide.steps.length - 1, onclick: (e) => { e.stopPropagation(); moveStep(i, i + 1); } }, '▼')
      )
    );
    li.addEventListener('click', () => select(s.id));
    li.addEventListener('keydown', (e) => {
      if (e.target !== li) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(s.id); }
      if (e.key === 'ArrowDown') { e.preventDefault(); li.nextElementSibling?.focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); li.previousElementSibling?.focus(); }
      if (e.key === 'Delete') { e.preventDefault(); select(s.id).then(deleteSelected); }
    });
    li.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', s.id);
      e.dataTransfer.effectAllowed = 'move';
      li.classList.add('dragging');
    });
    li.addEventListener('dragend', () => li.classList.remove('dragging'));
    li.addEventListener('dragover', (e) => { e.preventDefault(); li.classList.add('drag-over'); });
    li.addEventListener('dragleave', () => li.classList.remove('drag-over'));
    li.addEventListener('drop', (e) => {
      e.preventDefault();
      li.classList.remove('drag-over');
      const from = guide.steps.findIndex((x) => x.id === e.dataTransfer.getData('text/plain'));
      const to = guide.steps.findIndex((x) => x.id === s.id);
      if (from !== -1 && to !== -1 && from !== to) moveStep(from, from < to ? to - 1 : to);
    });
    return li;
  }));
  $('step-list').replaceChildren(...items);
  thumbs.prune(new Set(guide.steps.map((s) => s.imageId).filter(Boolean)));
  $('no-steps').hidden = guide.steps.length > 0;
  $('step-editor').hidden = guide.steps.length === 0;
}

async function select(id) {
  if (id === selectedId) return;
  await flushTextSaves();
  selectedId = id;
  await renderList();
  await renderEditor();
  $('step-list').querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
}

async function moveStep(from, to) {
  if (to < 0 || to >= guide.steps.length) return;
  await mutate((g) => {
    const [s] = g.steps.splice(from, 1);
    g.steps.splice(to, 0, s);
  }, { rerenderEditor: false });
  await renderEditor();
}

// ---------- Editor ----------

async function ensureBitmap(step) {
  if (!step?.imageId) {
    bitmap?.close?.();
    bitmap = null;
    bitmapFor = null;
    return null;
  }
  if (bitmapFor === step.imageId && bitmap) return bitmap;
  const blob = await getImage(step.imageId);
  bitmap?.close?.();
  bitmap = blob ? await createImageBitmap(blob) : null;
  bitmapFor = blob ? step.imageId : null;
  return bitmap;
}

async function renderEditor() {
  const step = selectedStep();
  if (!step) return;
  const index = guide.steps.indexOf(step);
  $('ed-num').textContent = index + 1;
  if (document.activeElement !== $('ed-title')) $('ed-title').value = step.title;
  if (document.activeElement !== $('ed-desc')) {
    $('ed-desc').value = step.description || '';
    autoGrow($('ed-desc'));
  }
  $('ed-url').textContent = step.url && step.type !== 'note' ? `${step.pageTitle ? step.pageTitle + ' · ' : ''}${step.url}` : '';

  const a = step.annotations || {};
  $('show-highlight').checked = !!a.highlight;
  $('show-click').checked = !!a.click;
  const isNote = !step.imageId;
  for (const el of document.querySelectorAll('.tools input, .tools button, #replace-image')) {
    if (el.id === 'btn-delete' || el.id === 'btn-duplicate' || el.id === 'replace-image') continue;
    el.disabled = isNote;
  }
  $('btn-clear-redactions').disabled = isNote || !(a.redactions || []).length;
  $('show-highlight').disabled = isNote || !step.target;
  $('show-click').disabled = isNote || !step.target?.point;
  $('tool-hint').textContent = isNote ? 'Text-only step. Use “Replace image” to attach a screenshot.' : TOOL_HINTS[currentTool()];
  await drawCanvas();
}

async function drawCanvas() {
  const step = selectedStep();
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const index = guide.steps.indexOf(step);
  const bmp = await ensureBitmap(step);
  if (!bmp) {
    canvas.width = NOTE_SIZE.w;
    canvas.height = NOTE_SIZE.h;
    canvas.classList.add('note');
    drawNoteCard(ctx, step, NOTE_SIZE.w, NOTE_SIZE.h, { number: index + 1, total: guide.steps.length });
    return;
  }
  canvas.classList.remove('note');
  if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
    canvas.width = bmp.width;
    canvas.height = bmp.height;
  }
  drawAnnotatedStep(ctx, step, bmp, { number: index + 1, showBadge: true });
  const s = stepScale(step, bmp.width);
  // Editor-only outline so redactions over plain areas are still visible.
  ctx.save();
  ctx.setLineDash([6 * s, 4 * s]);
  ctx.lineWidth = 1.5 * s;
  ctx.strokeStyle = '#d92d20';
  for (const r of step.annotations?.redactions || []) ctx.strokeRect(r.x * s, r.y * s, r.w * s, r.h * s);
  ctx.restore();
  if (drag && drag.rect) {
    const r = drag.rect;
    ctx.save();
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2 * s;
    ctx.strokeStyle = drag.tool === 'redact' ? '#d92d20' : '#2563eb';
    ctx.fillStyle = drag.tool === 'redact' ? 'rgba(217,45,32,0.15)' : 'rgba(37,99,235,0.12)';
    ctx.fillRect(r.x * s, r.y * s, r.w * s, r.h * s);
    ctx.strokeRect(r.x * s, r.y * s, r.w * s, r.h * s);
    ctx.restore();
  }
}

const currentTool = () => document.querySelector('input[name="tool"]:checked')?.value || 'highlight';

// Converts a pointer event to the step's annotation space (CSS px of the captured viewport).
function toStepCoords(e) {
  const canvas = $('canvas');
  const rect = canvas.getBoundingClientRect();
  const px = ((e.clientX - rect.left) / rect.width) * canvas.width;
  const py = ((e.clientY - rect.top) / rect.height) * canvas.height;
  const s = stepScale(selectedStep(), canvas.width);
  return { x: Math.max(0, px / s), y: Math.max(0, py / s) };
}

function normRect(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

$('canvas').addEventListener('pointerdown', (e) => {
  const step = selectedStep();
  if (!step || !step.imageId || e.button !== 0) return;
  $('canvas').setPointerCapture(e.pointerId);
  const p = toStepCoords(e);
  drag = { tool: currentTool(), start: p, rect: null };
});

$('canvas').addEventListener('pointermove', (e) => {
  if (!drag || drag.tool === 'click') return;
  drag.rect = normRect(drag.start, toStepCoords(e));
  drawCanvas();
});

$('canvas').addEventListener('pointerup', async (e) => {
  if (!drag) return;
  const d = drag;
  drag = null;
  const end = toStepCoords(e);
  const rect = normRect(d.start, end);
  const isClick = rect.w < 6 && rect.h < 6;

  if (d.tool === 'click') {
    await mutateStep((s) => {
      s.target = s.target || { rect: { x: end.x - 32, y: end.y - 32, w: 64, h: 64 }, label: '', tag: '', role: '', inputType: '', selector: '' };
      s.target.point = end;
      s.annotations.click = true;
    }, { rerenderList: false });
  } else if (d.tool === 'highlight') {
    await mutateStep((s) => {
      if (isClick) {
        const old = s.target?.rect || { w: 120, h: 40 };
        const r = { x: Math.max(0, end.x - old.w / 2), y: Math.max(0, end.y - old.h / 2), w: old.w, h: old.h };
        s.target = { ...(s.target || {}), rect: r, point: s.target?.point || end };
      } else {
        s.target = { ...(s.target || {}), rect, point: s.target?.point || { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 } };
      }
      s.annotations.highlight = true;
    }, { rerenderList: false });
  } else if (d.tool === 'redact') {
    await mutateStep((s) => {
      const list = s.annotations.redactions || [];
      if (isClick) {
        const hit = list.findIndex((r) => end.x >= r.x && end.x <= r.x + r.w && end.y >= r.y && end.y <= r.y + r.h);
        if (hit !== -1) list.splice(hit, 1);
      } else {
        list.push(rect);
      }
      s.annotations.redactions = list;
    }, { rerenderList: false });
  }
  await drawCanvas();
});

$('canvas').addEventListener('pointercancel', () => { drag = null; drawCanvas(); });

for (const radio of document.querySelectorAll('input[name="tool"]')) {
  radio.addEventListener('change', () => { $('tool-hint').textContent = TOOL_HINTS[currentTool()]; });
}

$('show-highlight').addEventListener('change', (e) => mutateStep((s) => { s.annotations.highlight = e.target.checked; }, { rerenderList: false }));
$('show-click').addEventListener('change', (e) => mutateStep((s) => { s.annotations.click = e.target.checked; }, { rerenderList: false }));
$('btn-clear-redactions').addEventListener('click', () => mutateStep((s) => { s.annotations.redactions = []; }, { rerenderList: false }));

// Text fields save as you type.
const saveTitle = debounce((id, value) => mutate((g) => {
  const s = g.steps.find((x) => x.id === id);
  if (s) { s.title = value; s.titleEdited = true; }
}, { rerenderEditor: false }), 400);
const saveDesc = debounce((id, value) => mutate((g) => {
  const s = g.steps.find((x) => x.id === id);
  if (s) s.description = value;
}, { rerenderList: false, rerenderEditor: false }).then(() => { if (!selectedStep()?.imageId) drawCanvas(); }), 400);
const saveGuideMeta = debounce(() => mutate((g) => {
  g.title = $('guide-title').value.trim() || 'Untitled guide';
  g.description = $('guide-desc').value;
}, { rerenderList: false, rerenderEditor: false }).then(() => { document.title = `${guide.title} · Guide Recorder`; }), 400);

async function flushTextSaves() {
  await Promise.all([saveTitle.flush(), saveDesc.flush(), saveGuideMeta.flush()]);
}

$('ed-title').addEventListener('input', (e) => saveTitle(selectedId, e.target.value));
$('ed-desc').addEventListener('input', (e) => { autoGrow(e.target); saveDesc(selectedId, e.target.value); });
$('guide-title').addEventListener('input', saveGuideMeta);
$('guide-desc').addEventListener('input', (e) => { autoGrow(e.target); saveGuideMeta(); });

async function deleteSelected() {
  const step = selectedStep();
  if (!step) return;
  if (!confirm(`Delete step ${guide.steps.indexOf(step) + 1}: "${step.title}"?`)) return;
  const idx = guide.steps.indexOf(step);
  await mutate((g) => { g.steps = g.steps.filter((s) => s.id !== step.id); }, { rerenderList: false, rerenderEditor: false });
  if (step.imageId && !guide.steps.some((s) => s.imageId === step.imageId)) await deleteImage(step.imageId);
  selectedId = guide.steps[Math.min(idx, guide.steps.length - 1)]?.id || null;
  await renderList();
  await renderEditor();
}

$('btn-delete').addEventListener('click', deleteSelected);

$('btn-duplicate').addEventListener('click', async () => {
  const step = selectedStep();
  if (!step) return;
  const copy = structuredClone(step);
  copy.id = newId('step-');
  if (step.imageId) {
    const blob = await getImage(step.imageId);
    copy.imageId = blob ? await putImage(blob) : null;
  }
  await mutate((g) => {
    const idx = g.steps.findIndex((s) => s.id === step.id);
    g.steps.splice(idx + 1, 0, copy);
  }, { rerenderList: false, rerenderEditor: false });
  selectedId = copy.id;
  await renderList();
  await renderEditor();
});

async function imageStepFromFile(file) {
  const imageId = await putImage(file);
  const bmp = await createImageBitmap(file);
  const viewport = { w: bmp.width, h: bmp.height, dpr: 1 };
  bmp.close();
  return { imageId, viewport };
}

$('replace-image').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const step = selectedStep();
  const { imageId, viewport } = await imageStepFromFile(file);
  const old = step.imageId;
  await mutateStep((s) => {
    s.imageId = imageId;
    s.viewport = viewport;
    s.annotations = { ...s.annotations, redactions: [], highlight: false, click: false };
    if (s.type === 'note') s.type = 'snapshot';
  });
  if (old && !guide.steps.some((s) => s.imageId === old)) await deleteImage(old);
});

$('add-image').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const { imageId, viewport } = await imageStepFromFile(file);
  const step = { ...buildStep({ kind: 'snapshot', viewport }, { id: newId('step-'), imageId }), title: file.name.replace(/\.[^.]+$/, ''), titleEdited: true };
  await insertAfterSelected(step);
});

$('btn-add-note').addEventListener('click', () => {
  $('note-title').value = '';
  $('note-desc').value = '';
  $('note-dialog').showModal();
});

$('note-dialog').addEventListener('close', async () => {
  if ($('note-dialog').returnValue !== 'ok') return;
  const step = {
    ...buildStep({ kind: 'note' }, { id: newId('step-') }),
    title: $('note-title').value.trim() || 'Note',
    description: $('note-desc').value.trim(),
    titleEdited: true
  };
  await insertAfterSelected(step);
});

async function insertAfterSelected(step) {
  await mutate((g) => {
    const idx = g.steps.findIndex((s) => s.id === selectedId);
    g.steps.splice(idx === -1 ? g.steps.length : idx + 1, 0, step);
  }, { rerenderList: false, rerenderEditor: false });
  selectedId = step.id;
  await renderList();
  await renderEditor();
}

// ---------- Exports ----------

let abortController = null;

function showProgress(title, { cancellable = false, note = '' } = {}) {
  $('progress-title').textContent = title;
  $('progress-bar').value = 0;
  $('progress-note').textContent = note;
  $('progress-cancel').hidden = !cancellable;
  $('progress-dialog').showModal();
  return (v) => { $('progress-bar').value = v; };
}

function hideProgress() {
  if ($('progress-dialog').open) $('progress-dialog').close();
}

$('progress-dialog').addEventListener('cancel', (e) => {
  // Escape only cancels when the export supports it.
  if ($('progress-cancel').hidden) e.preventDefault();
  else abortController?.abort();
});
$('progress-cancel').addEventListener('click', () => abortController?.abort());

async function runExport(title, fn) {
  if (!guide.steps.length) {
    toast('Add at least one step first.', { error: true });
    return;
  }
  const onProgress = showProgress(title);
  try {
    await fn(onProgress);
    toast('Export finished');
  } catch (err) {
    console.error(err);
    toast(`Export failed: ${err.message}`, { error: true, ms: 6000 });
  } finally {
    hideProgress();
  }
}

const exporters = {
  zip: () => runExport('Creating screenshots ZIP…', (p) => exportScreenshotsZip(guide, { onProgress: p })),
  md: () => runExport('Creating Markdown export…', (p) => exportMarkdownZip(guide, { onProgress: p })),
  html: () => runExport('Creating HTML guide…', (p) => exportHtml(guide, { onProgress: p })),
  json: () => runExport('Creating project file…', (p) => exportJson(guide, { onProgress: p })),
  pdf: async () => {
    if (!guide.steps.length) return toast('Add at least one step first.', { error: true });
    const self = await chrome.tabs.getCurrent();
    await chrome.tabs.create({
      url: chrome.runtime.getURL(`print/print.html?guide=${encodeURIComponent(guideId)}`),
      windowId: self?.windowId,
      index: self ? self.index + 1 : undefined
    });
  },
  video: () => {
    if (!guide.steps.length) return toast('Add at least one step first.', { error: true });
    const mime = pickVideoMime();
    $('video-format').textContent = mime ? `Format: ${mime.startsWith('video/mp4') ? 'MP4' : 'WebM'}` : 'This browser cannot record video.';
    $('video-dialog').showModal();
  },
  teams: () => openTeamsDialog()
};

for (const btn of document.querySelectorAll('[data-export]')) {
  btn.addEventListener('click', () => exporters[btn.dataset.export]());
}

let lastVideo = null;
$('video-dialog').addEventListener('close', async () => {
  if ($('video-dialog').returnValue !== 'ok') return;
  const [width, height] = $('video-size').value.split('x').map(Number);
  const stepSeconds = Math.min(15, Math.max(2, Number($('video-seconds').value) || 4));
  abortController = new AbortController();
  const onProgress = showProgress('Rendering video…', { cancellable: true, note: 'Keep this tab visible while the video renders.' });
  try {
    const result = await renderVideo(guide, { width, height, stepSeconds, zoom: $('video-zoom').checked, onProgress, signal: abortController.signal });
    hideProgress();
    if (lastVideo) URL.revokeObjectURL(lastVideo.url);
    lastVideo = { ...result, url: URL.createObjectURL(result.blob) };
    $('video-preview').src = lastVideo.url;
    $('video-result').showModal();
  } catch (err) {
    hideProgress();
    if (err.name !== 'AbortError') toast(`Video failed: ${err.message}`, { error: true, ms: 6000 });
  } finally {
    abortController = null;
  }
});

$('video-download').addEventListener('click', () => {
  if (lastVideo) downloadBlob(lastVideo.blob, `${slugify(guide.title)}.${lastVideo.ext}`);
});
$('video-close').addEventListener('click', () => {
  $('video-preview').pause();
  $('video-result').close();
});

// ---------- Teams ----------

async function openTeamsDialog() {
  if (!guide.steps.length) return toast('Add at least one step first.', { error: true });
  const { teams } = await chrome.storage.local.get('teams');
  $('teams-webhook').value = teams?.webhook || '';
  $('teams-users').value = teams?.users || '';
  $('teams-steps').replaceChildren(...guide.steps.map((s, i) =>
    h('li', {},
      h('span', { text: s.title }),
      s.imageId
        ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
            try {
              await copyStepImage(s, i, guide.steps.length);
              toast(`Step ${i + 1} image copied. Paste it in Teams.`);
            } catch (err) {
              toast(err.message, { error: true });
            }
          } }, 'Copy image')
        : h('span', { class: 'muted', text: 'text only' })
    )
  ));
  $('teams-dialog').showModal();
}

async function saveTeamsSettings() {
  await chrome.storage.local.set({ teams: { webhook: $('teams-webhook').value.trim(), users: $('teams-users').value.trim() } });
}

$('teams-copy').addEventListener('click', async () => {
  const btn = $('teams-copy');
  btn.disabled = true;
  btn.textContent = 'Copying…';
  try {
    await copyRichToClipboard(await buildTeamsClipboard(guide));
    toast('Guide copied. Open a Teams chat and press Ctrl+V.');
  } catch (err) {
    toast(`Copy failed: ${err.message}`, { error: true });
  } finally {
    btn.disabled = false;
    btn.textContent = 'Copy guide';
  }
});

$('teams-open').addEventListener('click', async () => {
  await saveTeamsSettings();
  window.open(teamsChatUrl($('teams-users').value, ''), '_blank', 'noopener');
});

$('teams-post').addEventListener('click', async () => {
  const btn = $('teams-post');
  btn.disabled = true;
  try {
    await saveTeamsSettings();
    await postToWebhook($('teams-webhook').value.trim(), guide, { link: $('teams-link').value.trim() || undefined });
    toast('Posted to Teams.');
  } catch (err) {
    toast(err.message, { error: true, ms: 7000 });
  } finally {
    btn.disabled = false;
  }
});

$('teams-close').addEventListener('click', () => $('teams-dialog').close());

// ---------- Live updates from the recorder ----------

const reloadFromRecorder = debounce(async () => {
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') && active.closest('.top, .step-fields')) return;
  await load();
}, 250);

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'GUIDE_UPDATED' && msg.guideId === guideId) reloadFromRecorder();
  return false;
});

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || !guide || e.target.closest('input, textarea, select, dialog, .step-item')) return;
  const idx = guide?.steps.findIndex((s) => s.id === selectedId) ?? -1;
  if (e.key === 'ArrowDown' && idx < guide.steps.length - 1) { e.preventDefault(); select(guide.steps[idx + 1].id); }
  if (e.key === 'ArrowUp' && idx > 0) { e.preventDefault(); select(guide.steps[idx - 1].id); }
});

load().catch((err) => toast(err.message, { error: true }));
