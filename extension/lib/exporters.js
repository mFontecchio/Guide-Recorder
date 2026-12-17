import { getImage, putImage, putGuide, newId } from './db.js';
import { createZip } from './zip.js';
import { slugify, pad2 } from './steps.js';
import {
  renderStep, canvasToBlob, scaledBlob, blobToDataUrl, bakeRedactions, makeCanvas,
  stepScale, pixelate, drawHighlight, drawClickMarker, drawBadge, drawNoteCard, wrapText, ACCENT
} from './render.js';

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function escapeMd(s) {
  return String(s ?? '').replace(/([\\`*_[\]<>#|])/g, '\\$1');
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function annotatedBlobs(guide, { onProgress, maxWidth, type = 'image/png', quality } = {}) {
  const out = [];
  const total = guide.steps.length;
  for (let i = 0; i < total; i++) {
    const step = guide.steps[i];
    const blob = await getImage(step.imageId);
    const canvas = await renderStep(step, blob, { number: i + 1, total, showBadge: true });
    out.push(maxWidth ? await scaledBlob(canvas, maxWidth, type, quality) : await canvasToBlob(canvas, type, quality));
    onProgress?.((i + 1) / total);
  }
  return out;
}

function stepsAsText(guide) {
  const lines = [guide.title, ''.padEnd(Math.min(guide.title.length, 80), '='), ''];
  if (guide.description) lines.push(guide.description, '');
  guide.steps.forEach((s, i) => {
    lines.push(`${i + 1}. ${s.title}`);
    if (s.description) lines.push(...s.description.split('\n').map((l) => `   ${l}`));
    if (s.url) lines.push(`   (${s.url})`);
    lines.push('');
  });
  return lines.join('\n');
}

export async function exportScreenshotsZip(guide, { onProgress } = {}) {
  const blobs = await annotatedBlobs(guide, { onProgress });
  const entries = blobs.map((b, i) => ({
    name: `${pad2(i + 1)} - ${slugify(guide.steps[i].title, 'step')}.png`,
    data: b
  }));
  entries.push({ name: 'steps.txt', data: stepsAsText(guide) });
  const bytes = await createZip(entries);
  downloadBlob(new Blob([bytes], { type: 'application/zip' }), `${slugify(guide.title)}-screenshots.zip`);
}

export function buildMarkdown(guide, imagePath = (i) => `images/step-${pad2(i + 1)}.png`) {
  const md = [`# ${escapeMd(guide.title)}`, ''];
  if (guide.description) md.push(guide.description, '');
  guide.steps.forEach((s, i) => {
    md.push(`## Step ${i + 1}: ${escapeMd(s.title)}`, '');
    if (s.description) md.push(s.description, '');
    if (s.imageId) md.push(`![Step ${i + 1}](${imagePath(i)})`, '');
    if (s.url && s.type !== 'note') md.push(`Page: <${s.url}>`, '');
  });
  return md.join('\n');
}

export async function exportMarkdownZip(guide, { onProgress } = {}) {
  const blobs = await annotatedBlobs(guide, { onProgress });
  const entries = [{ name: 'guide.md', data: buildMarkdown(guide) }];
  guide.steps.forEach((s, i) => {
    if (s.imageId) entries.push({ name: `images/step-${pad2(i + 1)}.png`, data: blobs[i] });
  });
  const bytes = await createZip(entries);
  downloadBlob(new Blob([bytes], { type: 'application/zip' }), `${slugify(guide.title)}-markdown.zip`);
}

export async function buildStandaloneHtml(guide, { onProgress } = {}) {
  const blobs = await annotatedBlobs(guide, { onProgress });
  const images = await Promise.all(blobs.map((b, i) => (guide.steps[i].imageId ? blobToDataUrl(b) : null)));
  const stepsHtml = guide.steps
    .map((s, i) => `
    <section class="step" data-index="${i}">
      <div class="step-head"><span class="num">${i + 1}</span><h2>${escapeHtml(s.title)}</h2></div>
      ${s.description ? `<p class="desc">${escapeHtml(s.description).replace(/\n/g, '<br>')}</p>` : ''}
      ${images[i] ? `<img src="${images[i]}" alt="Step ${i + 1}: ${escapeHtml(s.title)}">` : ''}
      ${s.url && s.type !== 'note' ? `<p class="url"><a href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.pageTitle || s.url)}</a></p>` : ''}
    </section>`)
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(guide.title)}</title>
<style>
  :root { --accent: ${ACCENT}; --ink: #0f172a; --muted: #64748b; --line: #e2e8f0; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.5 "Segoe UI", system-ui, sans-serif; color: var(--ink); background: #f8fafc; }
  header { background: #fff; border-bottom: 1px solid var(--line); padding: 24px 32px; position: sticky; top: 0; z-index: 2; }
  header h1 { margin: 0 0 4px; font-size: 26px; }
  header p { margin: 0; color: var(--muted); }
  .modes { margin-top: 12px; display: flex; gap: 8px; }
  .modes button, .nav button { border: 1px solid var(--line); background: #fff; padding: 6px 14px; border-radius: 6px; cursor: pointer; font: inherit; }
  .modes button[aria-pressed="true"] { background: var(--ink); color: #fff; border-color: var(--ink); }
  main { max-width: 1200px; margin: 0 auto; padding: 24px 32px 64px; }
  .step { background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 20px 24px; margin-bottom: 24px; }
  .step-head { display: flex; align-items: center; gap: 12px; }
  .step-head h2 { margin: 0; font-size: 19px; }
  .num { flex: none; width: 32px; height: 32px; border-radius: 50%; background: var(--accent); color: #fff; display: grid; place-items: center; font-weight: 700; }
  .desc { margin: 10px 0 0 44px; color: #334155; }
  .step img { display: block; max-width: 100%; margin-top: 14px; border: 1px solid var(--line); border-radius: 6px; }
  .url { margin: 8px 0 0; font-size: 13px; }
  .url a { color: var(--muted); }
  .nav { display: none; justify-content: space-between; align-items: center; margin-bottom: 16px; }
  body.tour .nav { display: flex; }
  body.tour .step { display: none; }
  body.tour .step.active { display: block; }
  @media print { header { position: static; } .modes, .nav { display: none !important; } .step { break-inside: avoid; display: block !important; } }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(guide.title)}</h1>
  ${guide.description ? `<p>${escapeHtml(guide.description)}</p>` : ''}
  <div class="modes" role="group" aria-label="View mode">
    <button type="button" data-mode="doc" aria-pressed="true">All steps</button>
    <button type="button" data-mode="tour" aria-pressed="false">Step by step</button>
  </div>
</header>
<main>
  <div class="nav"><button type="button" id="prev">&larr; Previous</button><span id="pos"></span><button type="button" id="next">Next &rarr;</button></div>
  ${stepsHtml}
</main>
<script>
(function () {
  var steps = Array.prototype.slice.call(document.querySelectorAll('.step'));
  var i = 0;
  function show() {
    steps.forEach(function (s, n) { s.classList.toggle('active', n === i); });
    document.getElementById('pos').textContent = 'Step ' + (i + 1) + ' of ' + steps.length;
  }
  document.querySelectorAll('.modes button').forEach(function (b) {
    b.addEventListener('click', function () {
      var tour = b.dataset.mode === 'tour';
      document.body.classList.toggle('tour', tour);
      document.querySelectorAll('.modes button').forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
      if (tour) show();
    });
  });
  document.getElementById('prev').addEventListener('click', function () { i = Math.max(0, i - 1); show(); });
  document.getElementById('next').addEventListener('click', function () { i = Math.min(steps.length - 1, i + 1); show(); });
  document.addEventListener('keydown', function (e) {
    if (!document.body.classList.contains('tour')) return;
    if (e.key === 'ArrowRight') { i = Math.min(steps.length - 1, i + 1); show(); }
    if (e.key === 'ArrowLeft') { i = Math.max(0, i - 1); show(); }
  });
})();
</script>
</body>
</html>`;
}

export async function exportHtml(guide, opts) {
  const html = await buildStandaloneHtml(guide, opts);
  downloadBlob(new Blob([html], { type: 'text/html' }), `${slugify(guide.title)}.html`);
}

// JSON project export. Redactions are burned into the images so hidden data never leaves.
export async function exportJson(guide, { onProgress } = {}) {
  const steps = [];
  for (let i = 0; i < guide.steps.length; i++) {
    const s = guide.steps[i];
    const raw = await getImage(s.imageId);
    const baked = await bakeRedactions(s, raw);
    const { imageId, ...rest } = s;
    steps.push({
      ...rest,
      annotations: { ...s.annotations, redactions: [] },
      image: baked ? await blobToDataUrl(baked) : null
    });
    onProgress?.((i + 1) / guide.steps.length);
  }
  const { steps: _ignored, ...meta } = guide;
  const doc = { format: 'guide-recorder', version: 1, exportedAt: new Date().toISOString(), guide: { ...meta, steps } };
  downloadBlob(new Blob([JSON.stringify(doc)], { type: 'application/json' }), `${slugify(guide.title)}.guide.json`);
}

export async function importJson(file) {
  const doc = JSON.parse(await file.text());
  if (doc?.format !== 'guide-recorder' || !doc.guide || !Array.isArray(doc.guide.steps)) {
    throw new Error('This is not a Guide Recorder export file.');
  }
  const steps = [];
  for (const s of doc.guide.steps) {
    const { image, ...rest } = s;
    let imageId = null;
    if (typeof image === 'string' && image.startsWith('data:image/')) {
      imageId = await putImage(await (await fetch(image)).blob());
    }
    steps.push({ ...rest, id: newId('step-'), imageId });
  }
  const guide = {
    ...doc.guide,
    id: newId('guide-'),
    title: doc.guide.title || 'Imported guide',
    createdAt: Date.now(),
    steps
  };
  await putGuide(guide);
  return guide;
}

// ---------- Teams ----------

export async function buildTeamsClipboard(guide, { onProgress } = {}) {
  const blobs = await annotatedBlobs(guide, { onProgress, maxWidth: 1100, type: 'image/jpeg', quality: 0.88 });
  const parts = [`<h2>${escapeHtml(guide.title)}</h2>`];
  if (guide.description) parts.push(`<p>${escapeHtml(guide.description)}</p>`);
  for (let i = 0; i < guide.steps.length; i++) {
    const s = guide.steps[i];
    parts.push(`<p><b>${i + 1}. ${escapeHtml(s.title)}</b>${s.description ? `<br>${escapeHtml(s.description).replace(/\n/g, '<br>')}` : ''}</p>`);
    if (s.imageId) parts.push(`<p><img src="${await blobToDataUrl(blobs[i])}" alt="Step ${i + 1}" style="max-width:100%"></p>`);
  }
  return { html: parts.join('\n'), text: stepsAsText(guide) };
}

export async function copyRichToClipboard({ html, text }) {
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' })
    })
  ]);
}

export async function copyStepImage(step, index, total) {
  const blob = await getImage(step.imageId);
  const canvas = await renderStep(step, blob, { number: index + 1, total, showBadge: true });
  const png = await canvasToBlob(canvas, 'image/png');
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

export function teamsChatUrl(recipients, message) {
  const users = String(recipients || '').split(/[;,\s]+/).filter(Boolean).join(',');
  const params = new URLSearchParams();
  if (users) params.set('users', users);
  if (message) params.set('message', message);
  return `https://teams.microsoft.com/l/chat/0/0?${params.toString()}`;
}

// Teams messages are capped at roughly 28 KB, so the card carries text only.
export function buildAdaptiveCard(guide, { link } = {}) {
  const body = [
    { type: 'TextBlock', text: guide.title, weight: 'Bolder', size: 'Large', wrap: true }
  ];
  if (guide.description) body.push({ type: 'TextBlock', text: guide.description, wrap: true, isSubtle: true });
  guide.steps.forEach((s, i) => {
    body.push({ type: 'TextBlock', text: `**${i + 1}.** ${s.title}`, wrap: true, spacing: 'Medium' });
    if (s.description) body.push({ type: 'TextBlock', text: s.description, wrap: true, isSubtle: true, spacing: 'None' });
  });
  const card = {
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    type: 'AdaptiveCard',
    version: '1.4',
    msteams: { width: 'Full' },
    body
  };
  if (link) card.actions = [{ type: 'Action.OpenUrl', title: 'Open full guide', url: link }];
  return {
    type: 'message',
    attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: card }]
  };
}

export async function postToWebhook(url, guide, { link } = {}) {
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(url || '');
  if (!/^https:\/\//i.test(url || '') && !isLocal) throw new Error('Enter an https:// webhook URL.');
  const payload = buildAdaptiveCard(guide, { link });
  const size = new Blob([JSON.stringify(payload)]).size;
  if (size > 27000) throw new Error(`The guide text is too large for a Teams message (${Math.round(size / 1024)} KB). Shorten descriptions or use the clipboard option.`);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`Webhook returned ${res.status} ${res.statusText}`);
}

// ---------- Video ----------

export function pickVideoMime() {
  const candidates = [
    'video/mp4;codecs=avc1.640028',
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm'
  ];
  return candidates.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) || '';
}

const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const phase = (t, start, end) => ease((t - start) / (end - start));

function drawCursor(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 19);
  ctx.lineTo(4.5, 14.8);
  ctx.lineTo(8, 22.5);
  ctx.lineTo(11.3, 21);
  ctx.lineTo(7.9, 13.5);
  ctx.lineTo(14, 13.5);
  ctx.closePath();
  ctx.fillStyle = '#111';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.6;
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 4;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.stroke();
  ctx.restore();
}

// Prepares a reduced-size base image (screenshot + redactions) for one step.
async function prepareVideoStep(step, maxW, maxH) {
  const blob = await getImage(step.imageId);
  if (!blob) return { step, base: null };
  const bmp = await createImageBitmap(blob);
  const ratio = Math.min(1, maxW / bmp.width, maxH / bmp.height);
  const w = Math.round(bmp.width * ratio);
  const h = Math.round(bmp.height * ratio);
  const full = makeCanvas(bmp.width, bmp.height);
  const fctx = full.getContext('2d');
  fctx.drawImage(bmp, 0, 0);
  const s = stepScale(step, bmp.width);
  for (const r of step.annotations?.redactions || []) pixelate(fctx, bmp, r, s);
  bmp.close?.();
  const base = makeCanvas(w, h);
  const bctx = base.getContext('2d');
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(full, 0, 0, w, h);
  return { step, base, annScale: s * ratio };
}

// Renders the guide as an animated walkthrough and returns { blob, mime, ext }.
// Rendering runs in real time, so a 10-step guide at 4 s per step takes about 45 s.
export async function renderVideo(guide, { width = 1920, height = 1080, stepSeconds = 4, zoom = true, onProgress, signal } = {}) {
  const mime = pickVideoMime();
  if (!mime) throw new Error('This browser cannot record video.');
  const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';

  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const steps = guide.steps;
  const total = steps.length;
  const captionH = Math.round(height * 0.14);
  const viewH = height - captionH;
  const INTRO = 3;
  const OUTRO = 2.5;
  const D = stepSeconds;
  const duration = INTRO + total * D + OUTRO;

  const cache = new Map();
  const prepare = (i) => {
    if (i < 0 || i >= total) return null;
    if (!cache.has(i)) cache.set(i, prepareVideoStep(steps[i], width * (zoom ? 1.5 : 1), viewH * (zoom ? 1.5 : 1)));
    return cache.get(i);
  };
  await prepare(0);
  prepare(1);

  // Layout for step i at zoom progress z (0..1). Returns transform from base-canvas pixels to output pixels.
  function layout(item, z) {
    const base = item.base;
    const fit = Math.min(width / base.width, viewH / base.height);
    const target = item.step.target?.point || (item.step.target?.rect && {
      x: item.step.target.rect.x + item.step.target.rect.w / 2,
      y: item.step.target.rect.y + item.step.target.rect.h / 2
    });
    const zoomFactor = zoom && target ? 1 + 0.35 * z : 1;
    const k = fit * zoomFactor;
    const dw = base.width * k;
    const dh = base.height * k;
    let ox = (width - dw) / 2;
    let oy = (viewH - dh) / 2;
    if (zoom && target && z > 0) {
      const tx = target.x * item.annScale * k;
      const ty = target.y * item.annScale * k;
      const wantX = width / 2 - tx;
      const wantY = viewH / 2 - ty;
      const clampX = dw > width ? Math.min(0, Math.max(width - dw, wantX)) : ox;
      const clampY = dh > viewH ? Math.min(0, Math.max(viewH - dh, wantY)) : oy;
      ox = ox + (clampX - ox) * z;
      oy = oy + (clampY - oy) * z;
    }
    return { k, ox, oy };
  }

  function toScreen(item, L, p) {
    return { x: L.ox + p.x * item.annScale * L.k, y: L.oy + p.y * item.annScale * L.k };
  }

  function drawStepFrame(item, i, t, cursorFrom) {
    const step = item.step;
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, width, height);
    if (!item.base) {
      drawNoteCard(ctx, step, width, height, { number: i + 1, total });
      return null;
    }
    const z = phase(t, 0.3, 1.3);
    const L = layout(item, z);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, viewH);
    ctx.clip();
    ctx.setTransform(L.k, 0, 0, L.k, L.ox, L.oy);
    ctx.drawImage(item.base, 0, 0);
    const a = step.annotations || {};
    const tgt = step.target;
    const hlAlpha = phase(t, 1.1, 1.5);
    if (tgt?.rect && a.highlight && hlAlpha > 0) {
      drawHighlight(ctx, tgt.rect, item.annScale, { canvasW: item.base.width, canvasH: item.base.height, alpha: hlAlpha });
      drawBadge(ctx, i + 1, tgt.rect, item.annScale, item.base.width, { alpha: hlAlpha });
    }
    const clickT = (t - 1.25) / 0.6;
    if (tgt?.point && a.click && t >= 1.25) {
      drawClickMarker(ctx, tgt.point, item.annScale, { alpha: 1, ripple: clickT < 1 ? clickT : 0 });
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.restore();

    let cursor = null;
    const point = tgt?.point && a.click ? tgt.point : null;
    if (point) {
      const dest = toScreen(item, L, point);
      const from = cursorFrom || { x: width * 0.5, y: viewH * 0.85 };
      const m = phase(t, 0.2, 1.15);
      cursor = { x: from.x + (dest.x - from.x) * m, y: from.y + (dest.y - from.y) * m };
      const press = t > 1.2 && t < 1.4 ? 0.85 : 1;
      drawCursor(ctx, cursor.x, cursor.y, 30 * press * (height / 1080));
    }
    return cursor;
  }

  function drawCaption(i, alpha) {
    const step = steps[i];
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.96)';
    ctx.fillRect(0, viewH, width, captionH);
    ctx.fillStyle = ACCENT;
    ctx.fillRect(0, viewH, width, 4);
    const pad = Math.round(width * 0.03);
    const s = height / 1080;
    ctx.textBaseline = 'top';
    ctx.fillStyle = ACCENT;
    ctx.font = `700 ${Math.round(22 * s)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(`STEP ${i + 1} OF ${total}`, pad, viewH + 18 * s);
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${Math.round(36 * s)}px "Segoe UI", system-ui, sans-serif`;
    const title = wrapText(ctx, step.title, width - pad * 2)[0] || '';
    ctx.fillText(title, pad, viewH + 48 * s);
    if (step.description && step.imageId) {
      ctx.fillStyle = '#cbd5e1';
      ctx.font = `400 ${Math.round(24 * s)}px "Segoe UI", system-ui, sans-serif`;
      const line = wrapText(ctx, step.description.replace(/\n/g, ' '), width - pad * 2)[0] || '';
      ctx.fillText(line, pad, viewH + 96 * s);
    }
    ctx.restore();
  }

  function drawTitleCard(title, subtitle, alpha) {
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    ctx.globalAlpha = alpha;
    const s = height / 1080;
    ctx.fillStyle = ACCENT;
    ctx.fillRect(width * 0.1, height * 0.38, 90 * s, 8 * s);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'top';
    ctx.font = `700 ${Math.round(64 * s)}px "Segoe UI", system-ui, sans-serif`;
    let y = height * 0.42;
    for (const line of wrapText(ctx, title, width * 0.8).slice(0, 2)) {
      ctx.fillText(line, width * 0.1, y);
      y += 78 * s;
    }
    ctx.fillStyle = '#94a3b8';
    ctx.font = `400 ${Math.round(30 * s)}px "Segoe UI", system-ui, sans-serif`;
    for (const line of wrapText(ctx, subtitle, width * 0.8).slice(0, 3)) {
      ctx.fillText(line, width * 0.1, y + 12 * s);
      y += 40 * s;
    }
    ctx.restore();
  }

  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = (e) => reject(e.error || new Error('Recording failed'));
  });

  const prepared = [];
  let currentIndex = -1;
  let lastCursor = null;
  let stepCursorStart = null;
  let prevFrame = null;

  drawTitleCard(guide.title, guide.description || `${total} steps`, 0);
  recorder.start(1000);
  const start = performance.now();

  await new Promise((resolve, reject) => {
    const frame = async () => {
      try {
        if (signal?.aborted) throw new DOMException('Video export cancelled', 'AbortError');
        const t = (performance.now() - start) / 1000;
        onProgress?.(Math.min(1, t / duration));
        if (t >= duration) return resolve();

        if (t < INTRO) {
          drawTitleCard(guide.title, guide.description || `${total} steps`, Math.min(1, t / 0.6));
        } else if (t < INTRO + total * D) {
          const i = Math.min(total - 1, Math.floor((t - INTRO) / D));
          const local = t - INTRO - i * D;
          if (i !== currentIndex) {
            if (currentIndex >= 0) {
              prevFrame = makeCanvas(width, height);
              prevFrame.getContext('2d').drawImage(canvas, 0, 0);
              cache.delete(currentIndex - 1);
            }
            prepared[i] = await prepare(i);
            prepare(i + 1);
            currentIndex = i;
            stepCursorStart = lastCursor;
          }
          const c = drawStepFrame(prepared[i], i, local, stepCursorStart);
          if (c) lastCursor = c;
          drawCaption(i, 1);
          if (prevFrame && local < 0.4) {
            ctx.save();
            ctx.globalAlpha = 1 - local / 0.4;
            ctx.drawImage(prevFrame, 0, 0);
            ctx.restore();
          }
        } else {
          drawTitleCard('All done', guide.title, Math.min(1, (t - INTRO - total * D) / 0.5));
        }
        if (document.hidden) setTimeout(frame, 33);
        else requestAnimationFrame(frame);
      } catch (err) {
        reject(err);
      }
    };
    requestAnimationFrame(frame);
  }).finally(() => {
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((tr) => tr.stop());
  });

  await stopped;
  return { blob: new Blob(chunks, { type: mime.split(';')[0] }), mime, ext };
}
