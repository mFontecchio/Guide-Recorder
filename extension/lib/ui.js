// Small UI helpers shared by extension pages.

export async function send(message) {
  const res = await chrome.runtime.sendMessage(message);
  if (!res || !res.ok) throw new Error(res?.error || 'The extension did not respond.');
  return res;
}

let toastTimer = null;
export function toast(message, { error = false, ms = 3500 } = {}) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('error', error);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function formatDate(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

// Caches object URLs for screenshot blobs keyed by image id.
export function createImageUrlCache(getImage) {
  const urls = new Map();
  return {
    async get(id) {
      if (!id) return null;
      if (urls.has(id)) return urls.get(id);
      const blob = await getImage(id);
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      urls.set(id, url);
      return url;
    },
    prune(keepIds) {
      for (const [id, url] of urls) {
        if (!keepIds.has(id)) {
          URL.revokeObjectURL(url);
          urls.delete(id);
        }
      }
    }
  };
}

export function debounce(fn, ms) {
  let t = null;
  let pending = null;
  const wrapped = (...args) => {
    pending = args;
    clearTimeout(t);
    t = setTimeout(() => wrapped.flush(), ms);
  };
  // Runs the pending call now, if there is one.
  wrapped.flush = () => {
    clearTimeout(t);
    if (!pending) return undefined;
    const args = pending;
    pending = null;
    return fn(...args);
  };
  return wrapped;
}
