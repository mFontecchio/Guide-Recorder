// Draws a step's screenshot with its annotations (redactions, highlight, click marker,
// step badge). Annotation coordinates are stored in CSS pixels of the captured viewport;
// the screenshot is in device pixels, so everything is scaled by `stepScale`.

export const ACCENT = '#f97316';
export const NOTE_SIZE = { w: 1600, h: 900 };

export async function loadBitmap(blob) {
  if (!blob) return null;
  return createImageBitmap(blob);
}

export function stepScale(step, imageWidth) {
  const vw = step?.viewport?.w;
  return vw ? imageWidth / vw : 1;
}

export function makeCanvas(w, h) {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

export async function canvasToBlob(canvas, type = 'image/png', quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), type, quality);
  });
}

export function pixelate(ctx, source, rect, scale) {
  const x = Math.round(rect.x * scale);
  const y = Math.round(rect.y * scale);
  const w = Math.max(1, Math.round(rect.w * scale));
  const h = Math.max(1, Math.round(rect.h * scale));
  const block = Math.max(8, Math.round(12 * scale));
  const sw = Math.max(1, Math.ceil(w / block));
  const sh = Math.max(1, Math.ceil(h / block));
  const tmp = makeCanvas(sw, sh);
  const tctx = tmp.getContext('2d');
  tctx.imageSmoothingEnabled = true;
  tctx.drawImage(source, x, y, w, h, 0, 0, sw, sh);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, sw, sh, x, y, w, h);
  ctx.restore();
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function drawHighlight(ctx, rect, scale, { dim = true, alpha = 1, canvasW, canvasH } = {}) {
  const pad = 4 * scale;
  const x = rect.x * scale - pad;
  const y = rect.y * scale - pad;
  const w = rect.w * scale + pad * 2;
  const h = rect.h * scale + pad * 2;
  const r = 8 * scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (dim) {
    ctx.beginPath();
    ctx.rect(0, 0, canvasW, canvasH);
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.38)';
    ctx.fill('evenodd');
  }
  ctx.beginPath();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.lineWidth = 3 * scale;
  ctx.strokeStyle = ACCENT;
  ctx.shadowColor = 'rgba(249, 115, 22, 0.6)';
  ctx.shadowBlur = 10 * scale;
  ctx.stroke();
  ctx.restore();
}

export function drawClickMarker(ctx, point, scale, { alpha = 1, ripple = 0 } = {}) {
  const x = point.x * scale;
  const y = point.y * scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (ripple > 0) {
    ctx.beginPath();
    ctx.arc(x, y, (14 + 26 * ripple) * scale, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(249, 115, 22, ${0.8 * (1 - ripple)})`;
    ctx.lineWidth = 3 * scale;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(x, y, 14 * scale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(249, 115, 22, 0.28)';
  ctx.fill();
  ctx.lineWidth = 2.5 * scale;
  ctx.strokeStyle = ACCENT;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, 4.5 * scale, 0, Math.PI * 2);
  ctx.fillStyle = ACCENT;
  ctx.fill();
  ctx.restore();
}

export function drawBadge(ctx, number, rect, scale, canvasW, { alpha = 1 } = {}) {
  const r = 15 * scale;
  let cx = rect.x * scale - 4 * scale;
  let cy = rect.y * scale - 4 * scale;
  cx = Math.min(Math.max(cx, r + 2), canvasW - r - 2);
  cy = Math.max(cy, r + 2);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = ACCENT;
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 6 * scale;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 2 * scale;
  ctx.strokeStyle = '#fff';
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = `700 ${Math.round(15 * scale)}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), cx, cy + scale);
  ctx.restore();
}

export function wrapText(ctx, text, maxWidth) {
  const lines = [];
  for (const para of String(text || '').split(/\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = test;
      }
    }
    lines.push(line);
  }
  return lines;
}

// Draws screenshot + annotations onto ctx at the bitmap's native size.
// opts: { number, showBadge, highlightAlpha, clickAlpha, ripple }
export function drawAnnotatedStep(ctx, step, bitmap, opts = {}) {
  const W = bitmap.width;
  const H = bitmap.height;
  const scale = stepScale(step, W);
  const a = step.annotations || {};
  ctx.drawImage(bitmap, 0, 0);
  for (const r of a.redactions || []) pixelate(ctx, bitmap, r, scale);
  const target = step.target;
  if (target && a.highlight && target.rect) {
    drawHighlight(ctx, target.rect, scale, { canvasW: W, canvasH: H, alpha: opts.highlightAlpha ?? 1 });
  }
  if (target && a.click && target.point) {
    drawClickMarker(ctx, target.point, scale, { alpha: opts.clickAlpha ?? 1, ripple: opts.ripple || 0 });
  }
  if (opts.showBadge && opts.number && target && target.rect && a.highlight) {
    drawBadge(ctx, opts.number, target.rect, scale, W, { alpha: opts.highlightAlpha ?? 1 });
  }
}

export function drawNoteCard(ctx, step, w, h, { number, total } = {}) {
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = ACCENT;
  ctx.fillRect(0, 0, 14, h);
  const pad = Math.round(w * 0.08);
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 ${Math.round(h * 0.035)}px "Segoe UI", system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  if (number) ctx.fillText(total ? `Step ${number} of ${total}` : `Step ${number}`, pad, pad);
  ctx.fillStyle = '#fff';
  const titleSize = Math.round(h * 0.065);
  ctx.font = `700 ${titleSize}px "Segoe UI", system-ui, sans-serif`;
  let y = pad + h * 0.08;
  for (const line of wrapText(ctx, step.title, w - pad * 2).slice(0, 3)) {
    ctx.fillText(line, pad, y);
    y += titleSize * 1.25;
  }
  y += titleSize * 0.4;
  const bodySize = Math.round(h * 0.038);
  ctx.font = `400 ${bodySize}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = '#cbd5e1';
  for (const line of wrapText(ctx, step.description, w - pad * 2).slice(0, 12)) {
    ctx.fillText(line, pad, y);
    y += bodySize * 1.4;
  }
}

// Returns a canvas with the fully annotated step at native resolution.
export async function renderStep(step, blob, opts = {}) {
  if (!blob) {
    const c = makeCanvas(NOTE_SIZE.w, NOTE_SIZE.h);
    drawNoteCard(c.getContext('2d'), step, NOTE_SIZE.w, NOTE_SIZE.h, opts);
    return c;
  }
  const bitmap = await loadBitmap(blob);
  const c = makeCanvas(bitmap.width, bitmap.height);
  drawAnnotatedStep(c.getContext('2d'), step, bitmap, opts);
  bitmap.close?.();
  return c;
}

// Burns redactions into the image (used when exporting raw images so hidden data never leaves).
export async function bakeRedactions(step, blob) {
  const redactions = step.annotations?.redactions || [];
  if (!blob || !redactions.length) return blob;
  const bitmap = await loadBitmap(blob);
  const c = makeCanvas(bitmap.width, bitmap.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  const scale = stepScale(step, bitmap.width);
  for (const r of redactions) pixelate(ctx, bitmap, r, scale);
  bitmap.close?.();
  return canvasToBlob(c, 'image/png');
}

export async function scaledBlob(canvas, maxWidth, type = 'image/png', quality) {
  if (canvas.width <= maxWidth) return canvasToBlob(canvas, type, quality);
  const ratio = maxWidth / canvas.width;
  const c = makeCanvas(maxWidth, Math.round(canvas.height * ratio));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return canvasToBlob(c, type, quality);
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
