// Injected into the tab being recorded. Reports user interactions to the service
// worker, which decides (based on pause state) whether to capture a step.
// Draws nothing on the page so screenshots stay clean.
(() => {
  const KEY = '__guideRecorder';
  if (window[KEY] && typeof window[KEY].dispose === 'function') window[KEY].dispose();

  const INTERACTIVE = [
    'a[href]', 'button', 'input', 'select', 'textarea', 'label', 'summary', 'option',
    '[role="button"]', '[role="link"]', '[role="menuitem"]', '[role="menuitemcheckbox"]',
    '[role="menuitemradio"]', '[role="tab"]', '[role="option"]', '[role="checkbox"]',
    '[role="radio"]', '[role="switch"]', '[role="combobox"]', '[role="textbox"]',
    '[role="treeitem"]', '[role="gridcell"]', '[contenteditable="true"]', '[onclick]', '[tabindex]'
  ].join(',');

  const MASKED_AUTOCOMPLETE = /password|cc-|one-time-code/i;
  const CLICK_HOLD_MAX_MS = 900;

  let status = 'idle';
  let holdClicks = true;
  let pendingGesture = null;

  function alive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  // Resolves once the service worker has handled the event (after the screenshot for clicks).
  function send(message) {
    if (!alive()) {
      dispose();
      return Promise.resolve(null);
    }
    try {
      return chrome.runtime.sendMessage(message).catch(() => null);
    } catch {
      dispose();
      return Promise.resolve(null);
    }
  }

  function textOf(el) {
    return (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function labelledByText(el) {
    const ids = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    return ids.map((id) => textOf(document.getElementById(id))).filter(Boolean).join(' ');
  }

  function fieldLabel(el) {
    if (el.labels && el.labels.length) {
      const t = textOf(el.labels[0]);
      if (t) return t;
    }
    if (el.id) {
      try {
        const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l && textOf(l)) return textOf(l);
      } catch { /* invalid id */ }
    }
    // Material-style wrappers: look for a nearby label element in the same field container.
    let container = el.parentElement;
    for (let depth = 0; container && depth < 3; depth++, container = container.parentElement) {
      if (container.querySelectorAll('input,select,textarea').length > 1) break;
      const near = container.querySelector('label');
      if (near && textOf(near)) return textOf(near);
    }
    return '';
  }

  function labelFor(el) {
    if (!el) return '';
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim();
    const byId = labelledByText(el);
    if (byId) return byId;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if ((type === 'submit' || type === 'button') && el.value) return el.value;
      return fieldLabel(el) || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '';
    }
    const text = textOf(el);
    if (text) return text.length > 80 ? text.slice(0, 79) + '…' : text;
    const img = el.querySelector && el.querySelector('img[alt]');
    if (img && img.alt) return img.alt;
    const svgTitle = el.querySelector && el.querySelector('svg title');
    if (svgTitle && textOf(svgTitle)) return textOf(svgTitle);
    return el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('name') || '';
  }

  function cssPath(el) {
    if (!(el instanceof Element)) return '';
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 8) {
      if (node.id && /^[A-Za-z][\w-]*$/.test(node.id) && !/\d{4,}/.test(node.id)) {
        parts.unshift(`#${node.id}`);
        break;
      }
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }

  function resolveTarget(raw) {
    let el = raw instanceof Element ? raw : raw?.parentElement;
    if (!el) return null;
    const interactive = el.closest(INTERACTIVE);
    if (interactive && interactive !== document.body && interactive !== document.documentElement) {
      // A <label> wrapping an input should report the input for value tracking.
      if (interactive.tagName === 'LABEL' && interactive.control) return { el: interactive, field: interactive.control };
      return { el: interactive, field: interactive };
    }
    return { el, field: el };
  }

  function rectFor(el, point) {
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // Huge containers make a useless highlight; fall back to a box around the click.
    if (point && (r.width * r.height > vw * vh * 0.35 || r.width === 0 || r.height === 0)) {
      const size = 64;
      return { x: Math.max(0, point.x - size / 2), y: Math.max(0, point.y - size / 2), w: size, h: size };
    }
    const x = Math.max(0, r.left);
    const y = Math.max(0, r.top);
    return {
      x,
      y,
      w: Math.max(1, Math.min(r.right, vw) - x),
      h: Math.max(1, Math.min(r.bottom, vh) - y)
    };
  }

  function isMasked(el) {
    const type = (el.getAttribute('type') || '').toLowerCase();
    return type === 'password' || MASKED_AUTOCOMPLETE.test(el.getAttribute('autocomplete') || '');
  }

  function baseEvent(el, point) {
    return {
      rect: rectFor(el, point),
      point: point || null,
      label: labelFor(el),
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || '',
      inputType: (el.getAttribute('type') || '').toLowerCase(),
      selector: cssPath(el),
      url: location.href,
      pageTitle: document.title,
      viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 }
    };
  }

  const lastValues = new WeakMap();

  function onPointerDown(e) {
    if (!e.isTrusted || e.button !== 0) return;
    // pointerdown fires before the previous field's blur/change, so report its typed
    // value first to keep steps in the order the user performed them.
    const focused = document.activeElement;
    if (focused && focused !== e.target && !(focused.contains && focused.contains(e.target))) reportValue(focused);
    const resolved = resolveTarget(e.target);
    if (!resolved) return;
    const field = resolved.field;
    if (field && ('value' in field) && !lastValues.has(field)) lastValues.set(field, field.value);
    const point = { x: e.clientX, y: e.clientY };
    const evt = baseEvent(resolved.el, point);
    // Report the field's selector so a later change event can merge into this step.
    if (field && field !== resolved.el) evt.selector = cssPath(field);
    const captured = send({ type: 'PAGE_EVENT', event: { kind: 'click', ...evt } });
    if (status === 'recording' && holdClicks) {
      const gesture = { captured, settled: false, at: performance.now() };
      captured.then(() => { gesture.settled = true; });
      pendingGesture = gesture;
    } else {
      pendingGesture = null;
    }
  }

  // Holds the trusted click that follows a recorded pointerdown until the service worker
  // has taken the screenshot, then replays it. Without this, the page often reacts
  // (opens a form, navigates) before the capture and the screenshot shows the result
  // instead of the thing to click.
  function onClick(e) {
    const gesture = pendingGesture;
    pendingGesture = null;
    if (!e.isTrusted || !gesture || gesture.settled) return;
    if (performance.now() - gesture.at > 2000) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const target = e.target;
    const init = {
      bubbles: true, cancelable: true, composed: true, view: window, detail: e.detail,
      screenX: e.screenX, screenY: e.screenY, clientX: e.clientX, clientY: e.clientY,
      ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey,
      button: e.button, buttons: 0
    };
    const replay = () => {
      if (target && target.isConnected) target.dispatchEvent(new MouseEvent('click', init));
    };
    Promise.race([gesture.captured, new Promise((r) => setTimeout(r, CLICK_HOLD_MAX_MS))]).then(replay, replay);
  }

  function valueEvent(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'select') {
      const opt = el.selectedOptions && el.selectedOptions[0];
      return { kind: 'select', value: opt ? textOf(opt) || opt.value : el.value };
    }
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'image'].includes(type)) return null;
    return { kind: 'input', value: el.value, masked: isMasked(el) };
  }

  function reportValue(el) {
    if (!el || !(el instanceof Element)) return;
    const tag = el.tagName.toLowerCase();
    if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return;
    const v = valueEvent(el);
    if (!v) return;
    if (lastValues.get(el) === el.value) return;
    lastValues.set(el, el.value);
    send({ type: 'PAGE_EVENT', event: { ...baseEvent(el, null), ...v } });
  }

  function onChange(e) {
    if (!e.isTrusted) return;
    reportValue(e.target);
  }

  function onKeyDown(e) {
    if (!e.isTrusted || e.key !== 'Enter' || e.isComposing) return;
    const el = e.target;
    if (!(el instanceof Element)) return;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') reportValue(el);
    if (tag === 'textarea' || el.isContentEditable) return;
    if (tag === 'input' || tag === 'select') {
      send({ type: 'PAGE_EVENT', event: { kind: 'key', key: 'Enter', ...baseEvent(el, null) } });
    }
  }

  function onFocusIn(e) {
    const el = e.target;
    if (el instanceof Element && 'value' in el && !lastValues.has(el)) lastValues.set(el, el.value);
  }

  const opts = { capture: true, passive: true };
  const clickOpts = { capture: true };
  window.addEventListener('focusin', onFocusIn, opts);
  window.addEventListener('pointerdown', onPointerDown, opts);
  window.addEventListener('click', onClick, clickOpts);
  window.addEventListener('change', onChange, opts);
  window.addEventListener('keydown', onKeyDown, opts);

  function onStorageChanged(changes, area) {
    if (area !== 'local') return;
    if (changes.recStatus) status = changes.recStatus.newValue || 'idle';
    if (changes.settings) holdClicks = changes.settings.newValue?.holdClicks !== false;
  }
  try {
    chrome.storage.onChanged.addListener(onStorageChanged);
    chrome.storage.local.get(['recStatus', 'settings']).then((v) => {
      status = v.recStatus || 'idle';
      holdClicks = v.settings?.holdClicks !== false;
    }, () => {});
  } catch { /* extension context gone */ }

  function dispose() {
    window.removeEventListener('focusin', onFocusIn, opts);
    window.removeEventListener('pointerdown', onPointerDown, opts);
    window.removeEventListener('click', onClick, clickOpts);
    try { chrome.storage.onChanged.removeListener(onStorageChanged); } catch { /* ignore */ }
    window.removeEventListener('change', onChange, opts);
    window.removeEventListener('keydown', onKeyDown, opts);
    if (window[KEY] && window[KEY].dispose === dispose) delete window[KEY];
  }

  window[KEY] = { dispose };
})();
